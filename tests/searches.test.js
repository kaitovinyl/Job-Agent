// Simuliert: Automatische Suchen anlegen/ändern/löschen (Speicher nachgebaut).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');
const handler = require('../api/searches.js');

async function call({ method = 'GET', query = {}, session, body } = {}) {
  const out = {};
  const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader() {} };
  await handler({ method, query, headers: session ? { authorization: `Bearer ${session}` } : {}, body }, res);
  return out;
}
async function world() {
  const redis = fakeRedis();
  setDepsForTests({ redis });
  const acc = accounts(redis);
  await acc.createUser('1001', 'Anna', true); await acc.createUser('2002', 'Ben', false);
  return { redis, a: await acc.createSession('1001'), b: await acc.createSession('2002') };
}
const sample = (o = {}) => ({ name: 'Mechaniker MUC', query: 'Industriemechaniker', location: 'München', radius: 25,
  filters: { hideTemp: true, hideTraining: true, contract: 'permanent' }, wishWords: 'SPS, Hydraulik', ...o });

test.after(() => setDepsForTests(null));

test('[simuliert] Suchen: ohne Anmeldung -> 401; falsche Methode -> 405; ungültige ID -> 400', async () => {
  await world();
  assert.equal((await call()).code, 401);
  assert.equal((await call({ method: 'POST', body: sample() })).code, 401);
  assert.equal((await call({ method: 'PATCH' })).code, 405);
  assert.equal((await call({ method: 'DELETE', query: { id: '../x' }, session: 'x' })).code, 400);
});

test('[simuliert] Suchen: anlegen, auflisten, Standardwerte und Wunschwörter werden sauber gespeichert', async () => {
  const w = await world();
  const r = await call({ method: 'POST', session: w.a, body: sample() });
  assert.equal(r.code, 201);
  const s = r.body.search;
  assert.match(s.id, /^[0-9a-f]{16}$/);
  assert.deepEqual(s.filters, { contract: 'permanent', fullTime: true, partTime: false, showShift: false,   // partTime fehlt im Beispiel → Standard (nur Vollzeit)
    hideTemp: true, hideRecruiter: true, hideTraining: true, strictQuery: false, maxAgeDays: 0, excludeWords: [] });   // hideRecruiter/maxAgeDays fehlen → Standard
  assert.deepEqual(s.wishWords, ['SPS', 'Hydraulik']);
  assert.equal(s.active, true);
  const l = await call({ session: w.a });
  assert.equal(l.body.searches.length, 1);
  assert.equal(l.body.max, 3);
});

test('[simuliert] Suchen: jede Person sieht und ändert nur ihre eigenen', async () => {
  const w = await world();
  const id = (await call({ method: 'POST', session: w.a, body: sample() })).body.search.id;
  assert.equal((await call({ session: w.b })).body.searches.length, 0);
  assert.equal((await call({ method: 'PUT', query: { id }, session: w.b, body: { name: 'gekapert' } })).code, 404);
  assert.equal((await call({ method: 'DELETE', query: { id }, session: w.b })).code, 404);
  assert.equal((await call({ session: w.a })).body.searches[0].name, 'Mechaniker MUC');
});

test('[simuliert] Suchen: höchstens 3 pro Person (4. -> 409), andere Person unabhängig', async () => {
  const w = await world();
  for (let i = 0; i < 3; i++) assert.equal((await call({ method: 'POST', session: w.a, body: sample({ name: 'S' + i }) })).code, 201);
  const r = await call({ method: 'POST', session: w.a, body: sample() });
  assert.equal(r.code, 409);
  assert.match(r.body.error, /Höchstens 3/);
  assert.equal((await call({ method: 'POST', session: w.b, body: sample() })).code, 201);
});

test('[simuliert] Suchen: Prüfregeln (Suchbegriff/Ort Pflicht, Umkreis, Vertrag, Arbeitszeit, Wunschwörter, Längen)', async () => {
  const w = await world();
  const bad = async (o, re) => { const r = await call({ method: 'POST', session: w.a, body: sample(o) }); assert.equal(r.code, 400, JSON.stringify(o)); assert.match(r.body.error, re); };
  await bad({ query: '  ' }, /Suchbegriff fehlt/);
  await bad({ location: '' }, /Ort fehlt/);
  await bad({ radius: 500 }, /Umkreis/);
  await bad({ radius: 'zehn' }, /Umkreis/);
  await bad({ filters: { contract: 'immer' } }, /Arbeitsvertrag/);
  await bad({ filters: { fullTime: false, partTime: false } }, /Vollzeit oder Teilzeit/);
  await bad({ filters: { hideTemp: 'ja' } }, /Filter hideTemp/);
  await bad({ wishWords: Array.from({ length: 11 }, (_, i) => 'w' + i) }, /Höchstens 10/);
  await bad({ wishWords: ['x'.repeat(41)] }, /zu lang/);
  await bad({ name: 'n'.repeat(41) }, /Name ist zu lang/);
  assert.equal((await call({ session: w.a })).body.searches.length, 0);   // nichts gespeichert
  // Name leer -> automatisch aus Suchbegriff und Ort
  const r = await call({ method: 'POST', session: w.a, body: sample({ name: '' }) });
  assert.equal(r.body.search.name, 'Industriemechaniker – München');
  // unbekannte Filter werden ignoriert, doppelte Wunschwörter entfernt
  const r2 = await call({ method: 'POST', session: w.a, body: sample({ filters: { evil: true }, wishWords: ['SPS', 'sps', ' ', 'Hydraulik'] }) });
  assert.equal('evil' in r2.body.search.filters, false);
  assert.deepEqual(r2.body.search.wishWords, ['SPS', 'Hydraulik']);
});

test('[simuliert] Suchen: Ändern – nur Name/Status/Wunschwörter lassen den Ausgangsstand stehen, Suchkriterien setzen ihn neu', async () => {
  const w = await world();
  const s0 = (await call({ method: 'POST', session: w.a, body: sample() })).body.search;
  await new Promise(r => setTimeout(r, 5));
  const s1 = (await call({ method: 'PUT', query: { id: s0.id }, session: w.a, body: { name: 'Neu', active: false, wishWords: 'Pneumatik' } })).body.search;
  assert.equal(s1.name, 'Neu'); assert.equal(s1.active, false); assert.deepEqual(s1.wishWords, ['Pneumatik']);
  assert.equal(s1.query, 'Industriemechaniker');            // Rest bleibt erhalten
  assert.equal(s1.criteriaChangedAt, s0.criteriaChangedAt);
  await new Promise(r => setTimeout(r, 5));
  const s2 = (await call({ method: 'PUT', query: { id: s0.id }, session: w.a, body: { filters: { ...s1.filters, showShift: true } } })).body.search;
  assert.notEqual(s2.criteriaChangedAt, s0.criteriaChangedAt);
  assert.equal(s2.filters.showShift, true);
  assert.equal(s2.filters.hideTemp, true);
  const bad = await call({ method: 'PUT', query: { id: s0.id }, session: w.a, body: { radius: -1 } });
  assert.equal(bad.code, 400);
  assert.equal((await call({ session: w.a })).body.searches[0].radius, 25);   // ungültige Änderung nicht gespeichert
});

test('[simuliert] Suchen: Löschen; zweites Löschen -> 404', async () => {
  const w = await world();
  const id = (await call({ method: 'POST', session: w.a, body: sample() })).body.search.id;
  assert.equal((await call({ method: 'DELETE', query: { id }, session: w.a })).code, 200);
  assert.equal((await call({ method: 'DELETE', query: { id }, session: w.a })).code, 404);
  assert.equal((await call({ session: w.a })).body.searches.length, 0);
});

test('[simuliert] Suchen: Speicher nicht erreichbar -> 503 mit Hinweis', async () => {
  setDepsForTests({ redis: { async cmd() { throw new Error('weg'); }, async pipeline() { throw new Error('weg'); } } });
  const r = await call({ session: 'x'.repeat(43) });
  assert.equal(r.code, 503);
  assert.match(r.body.error, /Speicher/);
});

test('[simuliert] Suchen: Ausschlusswörter werden geprüft (max. 10, je ≤ 40 Zeichen, doppelt/leer entfernt) und ändern die Kriterien', async () => {
  const w = await world();
  const ok = await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { excludeWords: ' Vertrieb, vertrieb, , Lager* ,*' } } });
  assert.equal(ok.code, 201);
  assert.deepEqual(ok.body.search.filters.excludeWords, ['Vertrieb', 'Lager*']);
  assert.equal((await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { excludeWords: Array.from({ length: 11 }, (_, i) => 'w' + i) } } })).code, 400);
  assert.equal((await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { excludeWords: ['x'.repeat(41)] } } })).code, 400);
  assert.equal((await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { excludeWords: [3] } } })).code, 400);
  const before = ok.body.search.criteriaChangedAt;
  await new Promise(r => setTimeout(r, 5));
  const up = await call({ method: 'PUT', session: w.a, query: { id: ok.body.search.id }, body: { filters: { ...ok.body.search.filters, excludeWords: ['Vertrieb'] } } });
  assert.notEqual(up.body.search.criteriaChangedAt, before, 'Ausschlusswörter ändern -> neuer Ausgangsstand');
});

test('[simuliert] Suchen: „Veröffentlicht“ nur 0/1/3/7/14 Tage, wird gespeichert', async () => {
  const w = await world();
  for (const bad of [2, 28, -1, '7', null, 7.5]) {
    const r = await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { ...sample().filters, maxAgeDays: bad } } });
    assert.equal(r.code, 400, `maxAgeDays ${JSON.stringify(bad)} muss abgelehnt werden`);
    assert.match(r.body.error, /Veröffentlicht/);
  }
  const ok = await call({ method: 'POST', session: w.a, body: { ...sample(), filters: { ...sample().filters, maxAgeDays: 3 } } });
  assert.equal(ok.code, 201);
  assert.equal(ok.body.search.filters.maxAgeDays, 3);
});
