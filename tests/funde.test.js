// Simuliert: /api/funde (Funde lesen, Status ändern, Aufräumen nach 30/60 Tagen).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');
const funde = require('../api/funde.js');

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
test.after(() => setDepsForTests(null));

test('[simuliert] Funde: ohne Sitzung 401, falsche Methode 405', async () => {
  await world();
  assert.equal((await call()).code, 401);
  assert.equal((await call({ method: 'DELETE' })).code, 405);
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
