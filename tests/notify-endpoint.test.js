// Simuliert: Endpunkt /api/notify (Zeitplan-Aufruf mit CRON_SECRET, App-Aufruf mit Sitzung, Probelauf).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { searchStore } = require('../api/_lib/searches');
const { fakeRedis } = require('./fake-redis');
const notify = require('../api/notify.js');

const CRON = 'cron_secret_1234567890abcdef';

async function world({ env = { CRON_SECRET: CRON } } = {}) {
  const redis = fakeRedis();
  const sent = [];
  const telegram = { async send(chatId, text) { sent.push({ chatId: String(chatId), text }); } };
  setDepsForTests({ redis, telegram, env });
  const baCalls = [];
  notify.setFetchBAForTests(async s => { baCalls.push(s.id); return { jobs: [], total: 0, capped: false }; });
  const acc = accounts(redis), store = searchStore(redis);
  await acc.createUser('1001', 'Kai', true); await acc.createUser('2002', 'Freund', false);
  const s1 = await store.create('1001', { query: 'Mechaniker', location: 'München', radius: 25 });
  const s2 = await store.create('2002', { query: 'Koch', location: 'Ulm', radius: 10 });
  const session = await acc.createSession('1001');
  return { redis, sent, baCalls, s1, s2, session };
}
async function call({ method = 'GET', query = {}, headers = {} } = {}) {
  const out = { headers: {} };
  const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader(k, v) { out.headers[k] = v; } };
  await notify({ method, query, headers: { host: 'job-agent.example', ...headers } }, res);
  return out;
}
const cron = (q = {}, h = {}) => call({ query: q, headers: { authorization: `Bearer ${CRON}`, ...h } });

test.after(() => { setDepsForTests(null); notify.setFetchBAForTests(null); });

test('[simuliert] Notify: Zeitplan-Aufruf ohne/mit falschem CRON_SECRET -> 401, nichts abgerufen; falsche Methode 405', async () => {
  const w = await world();
  assert.equal((await call()).code, 401);
  assert.equal((await call({ headers: { authorization: 'Bearer falsch' } })).code, 401);
  assert.equal((await call({ method: 'DELETE' })).code, 405);
  assert.deepEqual(w.baCalls, []);
  assert.equal(w.sent.length, 0);
});

test('[simuliert] Notify: ohne gesetztes CRON_SECRET ist der Zeitplan-Aufruf immer gesperrt', async () => {
  const w = await world({ env: {} });
  assert.equal((await call({ headers: { authorization: 'Bearer ' } })).code, 401);
  assert.equal((await call({ headers: { authorization: 'Bearer undefined' } })).code, 401);
  assert.deepEqual(w.baCalls, []);
});

test('[simuliert] Notify: Zeitplan läuft für alle Personen, jede bekommt nur ihre eigene Nachricht', async () => {
  const w = await world();
  const r = await cron();
  assert.equal(r.code, 200);
  assert.equal(r.body.users, 2);
  assert.deepEqual(w.baCalls.sort(), [w.s1.id, w.s2.id].sort());
  assert.deepEqual(w.sent.map(m => m.chatId).sort(), ['1001', '2002']);
  assert.match(w.sent.find(m => m.chatId === '2002').text, /Koch – Ulm/);
  assert.equal(w.redis.data.has('lock:notify'), false, 'Sperre wieder freigegeben');
});

test('[simuliert] Notify: zweiter Zeitplan-Lauf während eines aktiven -> 409, kein Abruf', async () => {
  const w = await world();
  await w.redis.cmd('SET', 'lock:notify', '1', 'NX', 'EX', '290');
  assert.equal((await cron()).code, 409);
  assert.deepEqual(w.baCalls, []);
});

test('[simuliert] Notify aus der App: ohne Sitzung 401; mit Sitzung nur eigene Suchen; zweiter Aufruf innerhalb 1 Min. -> 429', async () => {
  const w = await world();
  assert.equal((await call({ method: 'POST' })).code, 401);
  const r = await call({ method: 'POST', headers: { authorization: `Bearer ${w.session}` } });
  assert.equal(r.code, 200);
  assert.deepEqual(w.baCalls, [w.s1.id]);
  assert.deepEqual(w.sent.map(m => m.chatId), ['1001']);
  assert.equal((await call({ method: 'POST', headers: { authorization: `Bearer ${w.session}` } })).code, 429);
  w.redis.advance(61);
  assert.equal((await call({ method: 'POST', query: { dry: '1' }, headers: { authorization: `Bearer ${w.session}` } })).code, 200);
});

test('[simuliert] Notify-Probelauf aus der App: Nachrichtentext im Bericht, nichts gesendet, kein Ausgangsstand gespeichert', async () => {
  const w = await world();
  const r = await call({ method: 'POST', query: { dry: '1' }, headers: { authorization: `Bearer ${w.session}` } });
  assert.equal(r.code, 200);
  assert.equal(r.body.dry, true);
  assert.match(r.body.messages[0].text, /Ausgangsstand gespeichert/);
  assert.equal(w.sent.length, 0);
  assert.equal(w.redis.data.has(`base:1001:${w.s1.id}`), false);
});

test('[simuliert] Notify: App-Link in Nachrichten zeigt auf APP_URL, sonst auf die aufgerufene Adresse', async () => {
  const w = await world({ env: { CRON_SECRET: CRON } });
  // Ausgangsstand, dann eine neue Stelle, damit eine Fundnachricht mit Link entsteht
  await cron();
  notify.setFetchBAForTests(async s => ({ jobs: s.id === w.s1.id ? [{ referenznummer: 'N-1', stellenangebotsTitel: 'Mechaniker', firma: 'F', entfernung: 3,
    vertragsdauer: 'UNBEFRISTET', arbeitszeitVollzeit: true, arbeitszeitSchichtNachtWochenende: false, stellenangebotsart: 'ARBEIT' }] : [], total: 1, capped: false }));
  await cron();
  assert.match(w.sent.filter(m => m.chatId === '1001').at(-1).text, /App: https:\/\/job-agent\.example/);
});

test('[simuliert] Notify: auf der echten Seite (Production) zeigt der Link auf deren feste Adresse, nicht auf die Aufruf-Adresse', async () => {
  for (const [env, want] of [
    [{ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'jobagent-echt.vercel.app' }, /App: https:\/\/jobagent-echt\.vercel\.app\/#funde/],
    [{ VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'jobagent-echt.vercel.app' }, /App: https:\/\/job-agent-abc123\.vercel\.app\/#funde/],
    [{ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'jobagent-echt.vercel.app', APP_URL: 'https://eigene.example/' }, /App: https:\/\/eigene\.example\/#funde/],
  ]) {
    const w = await world({ env: { CRON_SECRET: CRON, ...env } });
    await cron();
    notify.setFetchBAForTests(async s => ({ jobs: s.id === w.s1.id ? [{ referenznummer: 'N-1', stellenangebotsTitel: 'Mechaniker', firma: 'F', entfernung: 3,
      vertragsdauer: 'UNBEFRISTET', arbeitszeitVollzeit: true, arbeitszeitSchichtNachtWochenende: false, stellenangebotsart: 'ARBEIT' }] : [], total: 1, capped: false }));
    await cron({}, { host: 'job-agent-abc123.vercel.app' });
    assert.match(w.sent.filter(m => m.chatId === '1001').at(-1).text, want, JSON.stringify(env));
  }
});

test('[lokal] Zeitplan (vercel.json): Mo–Fr 5 und 15 Uhr UTC, Sa nur 15 Uhr, So nichts; je Job höchstens 1× pro Tag (Hobby-Tarif)', () => {
  const cfg = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'vercel.json'), 'utf8'));
  assert.equal(cfg.crons.length, 2);
  const days = d => d === '*' ? [0, 1, 2, 3, 4, 5, 6] : d.split(',').flatMap(p => { const [a, b = a] = p.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
  const runs = {};   // Wochentag (0 = So) -> Stunden UTC
  for (const c of cfg.crons) {
    assert.equal(c.path, '/api/notify');
    const [min, hour, dom, mon, dow] = c.schedule.split(' ');
    assert.ok(/^\d+$/.test(min) && /^\d+$/.test(hour), `genau eine feste Uhrzeit: ${c.schedule}`);
    assert.deepEqual([dom, mon], ['*', '*']);
    assert.match(dow, /^(\*|[0-6](-[0-6])?(,[0-6](-[0-6])?)*)$/, `Wochentage nur als Zahlen 0–6: ${c.schedule}`);
    for (const d of days(dow)) (runs[d] ||= []).push(Number(hour));
  }
  for (const d of Object.keys(runs)) runs[d].sort((a, b) => a - b);
  // 5/15 Uhr UTC = 6/16 Uhr Winterzeit, 7/17 Uhr Sommerzeit (Berlin) – gleicher Kalendertag
  assert.deepEqual(runs, { 1: [5, 15], 2: [5, 15], 3: [5, 15], 4: [5, 15], 5: [5, 15], 6: [15] });
});

test('[simuliert] Notify: Speicher nicht erreichbar -> 503', async () => {
  setDepsForTests({ redis: { cmd: async () => { throw new Error('down'); }, pipeline: async () => { throw new Error('down'); } }, telegram: {}, env: { CRON_SECRET: CRON } });
  assert.equal((await cron()).code, 503);
});

test('[simuliert] Notify: Zeitplan-Lauf merkt sich je Person „letzter Lauf“ (Zeit, neue Stellen, Fehler); Probelauf nicht; /api/searches liefert ihn', async () => {
  const w = await world();
  await cron({ dry: '1' });
  assert.equal(await w.redis.cmd('GET', 'lastrun:1001'), null, 'Probelauf speichert nichts');
  const before = Math.floor(Date.now() / 1000);
  await cron();
  const r = JSON.parse(await w.redis.cmd('GET', 'lastrun:1001'));
  assert.ok(r.at >= before); assert.equal(r.found, 0); assert.equal(r.errors, 0);
  assert.ok(await w.redis.cmd('GET', 'lastrun:2002'), 'auch für die zweite Person');
  const searches = require('../api/searches.js');
  const out = {};
  await searches({ method: 'GET', query: {}, headers: { authorization: `Bearer ${w.session}` } },
    { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader() {} });
  assert.equal(out.code, 200); assert.deepEqual(out.body.lastRun, r);
  // BA-Fehler wird als Fehler gezählt
  notify.setFetchBAForTests(async () => { throw new Error('BA antwortet mit 502'); });
  await cron();
  assert.equal(JSON.parse(await w.redis.cmd('GET', 'lastrun:1001')).errors, 1);
});

test('[simuliert] Notify: Zeitplan schickt das Lebenszeichen („keine neuen Stellen“), der App-Knopf nicht', async () => {
  const w = await world();
  await cron();                                   // Ausgangsstand
  const n = w.sent.length;
  await cron();                                   // nichts Neues
  const quiet = w.sent.slice(n).filter(m => m.chatId === '1001');
  assert.equal(quiet.length, 1); assert.match(quiet[0].text, /keine neuen Stellen/);
  const m = w.sent.length;
  await call({ method: 'POST', headers: { authorization: `Bearer ${w.session}` } });
  assert.equal(w.sent.length, m, 'App-Knopf: kein Lebenszeichen');
});
