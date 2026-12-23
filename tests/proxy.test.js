const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/ba-jobs.js');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');

// Alle Aufrufe mit gültiger Sitzung; ohne Sitzung prüft guard.test.js
const redis = fakeRedis();
setDepsForTests({ redis, env: {} });
const auth = (async () => { const a = accounts(redis); await a.createUser('1', 'A', true); return { authorization: 'Bearer ' + await a.createSession('1') }; })();

// Simuliert: fetch zur BA wird gemockt, es geht kein Netzwerkverkehr raus.
async function call(query, method = 'GET', fetchImpl) {
  let upstream = null;
  const orig = global.fetch;
  global.fetch = fetchImpl || (async (u) => { upstream = String(u); return { status: 200, text: async () => '{"ok":1}' }; });
  const out = {};
  const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, send(b) { out.body = b; return this; }, setHeader() {} };
  try { await handler({ method, query, headers: await auth }, res); } finally { global.fetch = orig; }
  return { code: out.code, body: out.body, upstream };
}
const qs = u => new URL(u).searchParams;

test('[simuliert] Proxy: zeitarbeit=false/true wird an die BA durchgereicht', async () => {
  for (const v of ['false', 'true']) {
    const r = await call({ was: 'a', zeitarbeit: v });
    assert.equal(r.code, 200);
    assert.equal(qs(r.upstream).get('zeitarbeit'), v);
  }
});

test('[simuliert] Proxy: zeitarbeit wird normalisiert (FALSE -> false), leer wird weggelassen', async () => {
  assert.equal(qs((await call({ zeitarbeit: 'FALSE' })).upstream).get('zeitarbeit'), 'false');
  assert.equal(qs((await call({ zeitarbeit: '' })).upstream).has('zeitarbeit'), false);
});

test('[simuliert] Proxy: ungültiges zeitarbeit -> 400, kein BA-Aufruf', async () => {
  for (const v of ['1', 'yes', 'null', ['true', 'false'], 'true;x']) {
    const r = await call({ zeitarbeit: v });
    assert.equal(r.code, 400, JSON.stringify(v));
    assert.equal(r.upstream, null);
  }
});

test('[simuliert] Proxy: nicht erlaubte Parameter werden nicht weitergegeben', async () => {
  const r = await call({ was: 'a', arbeitszeit: 'vz', evil: 'x' });
  assert.equal(qs(r.upstream).has('arbeitszeit'), false);
  assert.equal(qs(r.upstream).has('evil'), false);
});

test('[simuliert] Proxy: pav (private Arbeitsvermittlung) nur true/false', async () => {
  assert.equal(qs((await call({ was: 'a', pav: 'false' })).upstream).get('pav'), 'false');
  assert.equal((await call({ was: 'a', pav: 'x' })).code, 400);
});

test('[simuliert] Proxy: Standard size=25, Zahlenbereiche und Längen werden geprüft', async () => {
  assert.equal(qs((await call({ was: 'a' })).upstream).get('size'), '25');
  assert.equal((await call({ umkreis: '999' })).code, 400);
  assert.equal((await call({ size: '0' })).code, 400);
  assert.equal((await call({ was: 'x'.repeat(201) })).code, 400);
});

test('[simuliert] Proxy: nur GET erlaubt', async () => {
  assert.equal((await call({}, 'POST')).code, 405);
});

test('[simuliert] Proxy: BA nicht erreichbar -> 502, Timeout -> 504', async () => {
  assert.equal((await call({}, 'GET', async () => { throw new Error('boom'); })).code, 502);
  assert.equal((await call({}, 'GET', async () => { const e = new Error('t'); e.name = 'AbortError'; throw e; })).code, 504);
});

test('[simuliert] Proxy: page beginnt bei 1 (page=0 -> 400, page=2 wird durchgereicht)', async () => {
  assert.equal((await call({ page: '0' })).code, 400);
  const r = await call({ page: '2' });
  assert.equal(r.code, 200);
  assert.equal(qs(r.upstream).get('page'), '2');
});

test('[simuliert] Proxy: angebotsart 1/2/4/34 wird durchgereicht, andere Werte -> 400 ohne BA-Aufruf', async () => {
  for (const v of ['1', '2', '4', '34']) {
    const r = await call({ was: 'a', angebotsart: v });
    assert.equal(r.code, 200);
    assert.equal(qs(r.upstream).get('angebotsart'), v);
  }
  for (const v of ['0', '3', 'x', '1;2', ['1', '4']]) {
    const r = await call({ angebotsart: v });
    assert.equal(r.code, 400, JSON.stringify(v));
    assert.equal(r.upstream, null);
  }
});

test('[simuliert] Proxy: veroeffentlichtseit nur 0/1/7/14/28 (andere ignoriert die BA stillschweigend) -> sonst 400', async () => {
  for (const v of ['0', '1', '7', '14', '28']) {
    const r = await call({ was: 'a', veroeffentlichtseit: v });
    assert.equal(r.code, 200);
    assert.equal(qs(r.upstream).get('veroeffentlichtseit'), v);
  }
  for (const v of ['-1', '2', '30', '100', 'x']) {
    const r = await call({ veroeffentlichtseit: v });
    assert.equal(r.code, 400, v);
    assert.equal(r.upstream, null);
  }
});
