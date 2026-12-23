// Simuliert: /api/funde (Funde lesen, Status ändern, Aufräumen nach 30/60 Tagen).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');
const funde = require('../api/funde.js');
const baDetail = require('../api/ba-detail.js');
const notifier = require('../api/_lib/notifier');

const DAY = 24 * 3600;
const now = () => Math.floor(Date.now() / 1000);
const fund = (ref, o = {}) => ({ refnr: ref, title: 'T ' + ref, company: 'F', location: 'O', distanceKm: 3, link: 'https://www.arbeitsagentur.de/jobsuche/jobdetail/' + ref,
  searchNames: ['S'], highlights: [], wishHits: [], hl: false, foundAt: now(), day: '2026-12-11', status: 'neu', ...o });

async function world() {
  const redis = fakeRedis();
  setDepsForTests({ redis, telegram: {}, env: {} });
  const acc = accounts(redis);
  await acc.createUser('1001', 'Kai', true); await acc.createUser('2002', 'Freund', false);
  const s1 = await acc.createSession('1001'), s2 = await acc.createSession('2002');
  const put = (uid, list) => redis.pipeline([['HSET', `funde:${uid}`, ...list.flatMap(f => [f.refnr, JSON.stringify(f)])],
    ['ZADD', `fundidx:${uid}`, ...list.flatMap(f => [String(f.foundAt), f.refnr])]]);
  return { redis, s1, s2, put };
}
async function call({ method = 'GET', query = {}, session, body } = {}) {
  const out = {};
  const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader() {} };
  await funde({ method, query, body, headers: session ? { authorization: `Bearer ${session}` } : {} }, res);
  return out;
}
test.after(() => { setDepsForTests(null); funde.setFetchForTests(null); baDetail.setFetchForTests(null); });

test('[simuliert] Funde: ohne Sitzung 401, falsche Methode 405', async () => {
  await world();
  assert.equal((await call()).code, 401);
  assert.equal((await call({ method: 'PATCH' })).code, 405);
});

test('[simuliert] Funde: jede Person sieht nur ihre eigenen, neueste zuerst', async () => {
  const w = await world();
  await w.put('1001', [fund('A-1', { foundAt: now() - 100 }), fund('A-2')]);
  await w.put('2002', [fund('B-1')]);
  const r = await call({ session: w.s1 });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.funde.map(f => f.refnr), ['A-2', 'A-1']);
  assert.deepEqual((await call({ session: w.s2 })).body.funde.map(f => f.refnr), ['B-1']);
});

test('[simuliert] Funde: Status ändern (PUT), nur erlaubte Werte, nur eigene Funde', async () => {
  const w = await world();
  await w.put('1001', [fund('A-1')]); await w.put('2002', [fund('B-1')]);
  const r = await call({ method: 'PUT', query: { ref: 'A-1' }, body: { status: 'vielleicht' }, session: w.s1 });
  assert.equal(r.code, 200); assert.equal(r.body.fund.status, 'vielleicht');
  assert.equal((await call({ session: w.s1 })).body.funde[0].status, 'vielleicht');
  assert.equal((await call({ method: 'PUT', query: { ref: 'A-1' }, body: { status: 'weg' }, session: w.s1 })).code, 400);
  assert.equal((await call({ method: 'PUT', query: { ref: 'A 1;x' }, body: { status: 'neu' }, session: w.s1 })).code, 400);
  assert.equal((await call({ method: 'PUT', query: { ref: 'B-1' }, body: { status: 'erledigt' }, session: w.s1 })).code, 404, 'fremder Fund');
  assert.equal(JSON.parse(await w.redis.cmd('HGET', 'funde:2002', 'B-1')).status, 'neu');
  assert.equal((await call({ method: 'PUT', query: { ref: 'A-1' }, body: { status: 'neu' } })).code, 401);
});

test('[simuliert] Funde: Papierkorb setzt Zeitpunkt, Wiederherstellen entfernt ihn; nach 30 Tagen Papierkorb gelöscht', async () => {
  const w = await world();
  await w.put('1001', [fund('A-1'), fund('A-2', { status: 'papierkorb', trashedAt: now() - 31 * DAY }), fund('A-3', { status: 'papierkorb', trashedAt: now() - 29 * DAY })]);
  const r = await call({ method: 'PUT', query: { ref: 'A-1' }, body: { status: 'papierkorb' }, session: w.s1 });
  assert.ok(r.body.fund.trashedAt >= now() - 2);
  const back = await call({ method: 'PUT', query: { ref: 'A-1' }, body: { status: 'neu' }, session: w.s1 });
  assert.equal(back.body.fund.trashedAt, undefined);
  const list = (await call({ session: w.s1 })).body.funde.map(f => f.refnr).sort();
  assert.deepEqual(list, ['A-1', 'A-3']);
  assert.equal(await w.redis.cmd('HGET', 'funde:1001', 'A-2'), null, 'aus dem Speicher gelöscht');
});

test('[simuliert] Funde: älter als 60 Tage wird beim Abruf gelöscht (unabhängig vom Status)', async () => {
  const w = await world();
  await w.put('1001', [fund('A-1', { foundAt: now() - 61 * DAY, status: 'vielleicht' }), fund('A-2', { foundAt: now() - 59 * DAY })]);
  assert.deepEqual((await call({ session: w.s1 })).body.funde.map(f => f.refnr), ['A-2']);
  assert.equal(await w.redis.cmd('HGET', 'funde:1001', 'A-1'), null);
});

test('[simuliert] Funde: Speicher nicht erreichbar -> 503', async () => {
  setDepsForTests({ redis: { cmd: async () => { throw new Error('down'); }, pipeline: async () => { throw new Error('down'); } }, env: {} });
  assert.equal((await call({ session: 'x'.repeat(40) })).code, 503);
});

test('[simuliert] Funde: echte BA-Referenznummern mit Punkt lassen sich verschieben (z. B. 13181-WIR-21902.3-S)', async () => {
  const w = await world();
  await w.put('1001', [fund('13181-WIR-21902.3-S'), fund('15937-k55805.129962-S')]);
  for (const ref of ['13181-WIR-21902.3-S', '15937-k55805.129962-S']) {
    const r = await call({ method: 'PUT', query: { ref }, body: { status: 'papierkorb' }, session: w.s1 });
    assert.equal(r.code, 200, ref); assert.equal(r.body.fund.status, 'papierkorb');
  }
});

const DETAIL = { stellenangebotsTitel: 'Mechatroniker (m/w/d)', hauptberuf: 'Mechatroniker/in', firma: 'Werk AG', stellenlokationen: [{ adresse: { ort: 'Dachau' } }],
  vertragsdauer: 'UNBEFRISTET', arbeitszeitVollzeit: true, verguetungsangabe: 'JAHRESGEHALT', gehaltsspanneVon: 48000, gehaltsspanneBis: 55000,
  datumErsteVeroeffentlichung: '2026-12-01', stellenangebotsBeschreibung: 'Anzeigentext', istArbeitnehmerUeberlassung: false, istPrivateArbeitsvermittlung: true };
const fakeBA = (body, status = 200) => { const calls = []; const fn = async u => { calls.push(u); return { ok: status === 200, status, json: async () => body }; }; fn.calls = calls; return fn; };

test('[simuliert] Merken aus der manuellen Suche (POST): Server holt die Stelle selbst bei der BA', async () => {
  const w = await world();
  const ba = fakeBA(DETAIL); funde.setFetchForTests(ba);
  const r = await call({ method: 'POST', query: { ref: 'M-1.2' }, body: { status: 'vielleicht', distanceKm: 12.4, title: '<b>gefälscht</b>' }, session: w.s1 });
  assert.equal(r.code, 200);
  const f = r.body.fund;
  assert.equal(ba.calls.length, 1);
  assert.equal(f.title, 'Mechatroniker (m/w/d)', 'Titel von der BA, nicht aus dem Browser');
  assert.deepEqual([f.status, f.company, f.location, f.distanceKm, f.pay, f.contract, f.description, f.temp, f.agency, f.manual, f.searchNames[0]],
    ['vielleicht', 'Werk AG', 'Dachau', 12, '48.000–55.000 €/Jahr', 'unbefristet', 'Anzeigentext', false, true, true, 'Manuelle Suche']);
  assert.equal(f.link, 'https://www.arbeitsagentur.de/jobsuche/jobdetail/M-1.2');
  const list = (await call({ session: w.s1 })).body.funde;
  assert.deepEqual(list.map(x => x.refnr), ['M-1.2']);
  assert.equal((await call({ session: w.s2 })).body.funde.length, 0, 'andere Person sieht ihn nicht');
  // In den Papierkorb, dann wieder merken: nur Status, keine neue BA-Abfrage
  const p = await call({ method: 'POST', query: { ref: 'M-1.2' }, body: { status: 'papierkorb' }, session: w.s1 });
  assert.equal(p.body.fund.status, 'papierkorb'); assert.ok(p.body.fund.trashedAt);
  assert.equal(ba.calls.length, 1);
});

test('[simuliert] Merken: Fehlerfälle (ungültig, BA weg, BA-Fehler, ohne Anmeldung); Entfernung nur plausible Zahl', async () => {
  const w = await world();
  funde.setFetchForTests(fakeBA(DETAIL));
  assert.equal((await call({ method: 'POST', query: { ref: 'M 1' }, body: { status: 'neu' }, session: w.s1 })).code, 400);
  assert.equal((await call({ method: 'POST', query: { ref: 'M-1' }, body: { status: 'weg' }, session: w.s1 })).code, 400);
  assert.equal((await call({ method: 'POST', query: { ref: 'M-1' }, body: { status: 'neu' } })).code, 401);
  const r = await call({ method: 'POST', query: { ref: 'M-9' }, body: { status: 'neu', distanceKm: 'x' }, session: w.s1 });
  assert.equal(r.body.fund.distanceKm, null);
  funde.setFetchForTests(fakeBA({}, 404));
  assert.equal((await call({ method: 'POST', query: { ref: 'M-2' }, body: { status: 'neu' }, session: w.s1 })).code, 404);
  funde.setFetchForTests(fakeBA({}, 500));
  assert.equal((await call({ method: 'POST', query: { ref: 'M-3' }, body: { status: 'neu' }, session: w.s1 })).code, 502);
  assert.deepEqual((await call({ session: w.s1 })).body.funde.map(f => f.refnr), ['M-9'], 'bei Fehler nichts gespeichert');
});

test('[simuliert] Gemerkte Stelle wird von der automatischen Suche nicht noch einmal gemeldet und behält ihren Status', async () => {
  const w = await world();
  funde.setFetchForTests(fakeBA(DETAIL));
  await call({ method: 'POST', query: { ref: 'M-5' }, body: { status: 'papierkorb' }, session: w.s1 });
  const s = { id: 'b'.repeat(16), name: 'Auto', query: 'x', location: 'y', radius: 30, filters: { ...require('../api/_lib/searches').FILTER_DEFAULTS },
    wishWords: [], active: true, criteriaChangedAt: '2026-01-01T00:00:00.000Z' };
  const raw = { ...DETAIL, referenznummer: 'M-5', entfernung: 3, stellenangebotsart: 'ARBEIT', arbeitszeitSchichtNachtWochenende: false };
  const sent = [];
  const run = jobs => notifier.runForUser({ redis: w.redis, telegram: { send: async (c, t) => sent.push(t) }, fetchBA: async () => ({ jobs, total: jobs.length }),
    user: { uid: '1001', name: 'Kai' }, searches: [s], sleep: async () => {} });
  await run([]);                // Ausgangsstand (leer)
  const r = await run([raw]);   // Stelle taucht in der automatischen Suche auf
  assert.equal(r.found, 0);
  assert.equal(sent.length, 1, 'nur die Ausgangsstand-Bestätigung');
  assert.equal(JSON.parse(await w.redis.cmd('HGET', 'funde:1001', 'M-5')).status, 'papierkorb');
});

test('[simuliert] /api/ba-detail: Text + Kennzeichen, Fehler werden weitergegeben, nur mit Anmeldung', async () => {
  const w = await world(); let session = w.s1, cache = null;
  const call2 = async ref => { const out = {}; const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader(k, v) { cache = v; } };
    await baDetail({ method: 'GET', query: { ref }, headers: session ? { authorization: `Bearer ${session}` } : {} }, res); return out; };
  baDetail.setFetchForTests(fakeBA(DETAIL));
  assert.deepEqual((await call2('M-1')).body, { ref: 'M-1', description: 'Anzeigentext', temp: false, agency: true });
  assert.match(cache, /^private/, 'nie im öffentlichen Zwischenspeicher');
  assert.equal((await call2('<x>')).code, 400);
  session = null; assert.equal((await call2('M-1')).code, 401); session = w.s1;
  baDetail.setFetchForTests(fakeBA({}, 404));
  assert.equal((await call2('M-1')).code, 404);
  baDetail.setFetchForTests(fakeBA({}, 503));
  assert.equal((await call2('M-1')).code, 502);
});

test('[simuliert] Löschen (DELETE) nur für selbst gemerkte, eigene Funde', async () => {
  const w = await world();
  funde.setFetchForTests(fakeBA(DETAIL));
  await call({ method: 'POST', query: { ref: 'M-1' }, body: { status: 'vielleicht' }, session: w.s1 });
  await w.put('1001', [fund('A-1')]);
  await w.put('2002', [{ ...fund('M-2'), manual: true }]);
  assert.equal((await call({ method: 'DELETE', query: { ref: 'A-1' }, session: w.s1 })).code, 409, 'automatischer Fund');
  assert.equal((await call({ method: 'DELETE', query: { ref: 'M-2' }, session: w.s1 })).code, 404, 'fremder Fund');
  assert.equal((await call({ method: 'DELETE', query: { ref: 'M-1' } })).code, 401);
  assert.equal((await call({ method: 'DELETE', query: { ref: 'M-1' }, session: w.s1 })).code, 200);
  assert.deepEqual((await call({ session: w.s1 })).body.funde.map(f => f.refnr), ['A-1']);
  assert.ok(!(await w.redis.cmd('ZRANGEBYSCORE', 'fundidx:1001', '0', '99999999999')).includes('M-1'), 'auch aus dem Index');
});
