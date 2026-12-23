// Zugangsschutz: nur mit Anmeldung, Meldungen an den Admin. Telegram, Speicher und Netz nachgebaut.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const guard = require('../api/_lib/guard');
const { fakeRedis } = require('./fake-redis');
const ADMIN = '1001', SECRET = 'webhook-geheim-123456';
const api = n => require(`../api/${n}.js`);

function world(env = {}) {
  guard.resetForTests();
  const redis = fakeRedis(), sent = []; const w = { redis, sent, fail: false };
  setDepsForTests({ redis, telegram: { async send(to, text) { if (w.fail) throw new Error('aus'); sent.push({ to: String(to), text }); }, async getMe() { return { username: 'B' }; } },
    env: { VERCEL_ENV: 'production', ADMIN_TELEGRAM_ID: ADMIN, TELEGRAM_WEBHOOK_SECRET: SECRET, CRON_SECRET: 'cron-geheim-123456', ...env } });
  return w;
}
async function call(name, { method = 'GET', query = {}, headers = {}, body } = {}) {
  const out = {}; const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, send(b) { out.body = b; return this; }, setHeader() {} };
  await api(name)({ method, query, headers: { host: 'app.example', 'x-vercel-ip-country': 'FR', 'x-forwarded-for': '203.0.113.7', ...headers }, body }, res); return out;
}
const tg = (id, text) => call('telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: { message: { chat: { id: Number(id), type: 'private' }, from: { id: Number(id), first_name: '<b>Eva', username: 'eva_x' }, text } } });
test.after(() => { setDepsForTests(null); guard.resetForTests(); });

const OPEN = ['auth', 'telegram', 'telegram-setup'];   // eigene Prüfung (Anmeldelink bzw. Geheimwort)
test('[simuliert] Zugang: JEDE Schnittstelle in api/ weist ohne und mit falscher Sitzung ab, ohne fremde Dienste zu fragen', async () => {
  const names = fs.readdirSync(path.join(__dirname, '..', 'api')).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)).filter(n => !OPEN.includes(n));
  assert.ok(names.length >= 6 && !names.includes('jobs'), names.join());
  const orig = global.fetch; let net = 0; global.fetch = async () => { net++; throw new Error('x'); };
  try {
    for (const n of names) for (const headers of [{}, { authorization: 'Bearer ' + 'a'.repeat(64) }]) {
      world(); assert.equal((await call(n, { headers, query: { was: 'x', ref: 'A-1', q: 'Turmstr' } })).code, 401, n);
    }
  } finally { global.fetch = orig; }
  assert.equal(net, 0);
});

test('[simuliert] Meldung: Admin erfährt es sofort, dann 6 Stunden Ruhe je Art; ohne IP-Adresse; nur auf der echten Seite', async () => {
  const w = world();
  for (let i = 0; i < 5; i++) await call('ba-jobs', { query: { was: 'x' } });
  await call('funde');
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, ADMIN);
  assert.match(w.sent[0].text, /ohne Anmeldung abgewiesen[\s\S]*Land: FR/); assert.doesNotMatch(w.sent[0].text, /203\.0\.113/);
  assert.equal(JSON.stringify([...w.redis.data]).includes('203.0.113'), false);
  await call('auth', { method: 'POST', query: { action: 'login' }, body: { token: 'x'.repeat(32) } });
  await call('telegram', { method: 'POST' }); await call('telegram-setup'); await call('notify');
  assert.deepEqual(w.sent.slice(1).map(m => /<b>(.*?)<\/b>/.exec(m.text)[1]), ['Ungültiger Anmeldelink', 'Falsches Geheimwort']);
  guard.resetForTests(); await call('ba-jobs'); assert.equal(w.sent.length, 3, 'andere Server-Instanz: Speicher bremst');
  guard.resetForTests(); w.redis.advance(6 * 3600 + 1); await call('ba-jobs'); assert.equal(w.sent.length, 4);
  const p = world({ VERCEL_ENV: 'preview' }); assert.equal((await call('ba-jobs')).code, 401); assert.equal(p.sent.length, 0);
});

test('[simuliert] Meldung: abgelaufene eigene Sitzung (me) und normale Nutzung lösen nichts aus; Telegram-Ausfall stört nicht und wird nachgeholt', async () => {
  const w = world(); const a = accounts(w.redis); await a.createUser(ADMIN, 'A', true);
  const headers = { authorization: 'Bearer ' + await a.createSession(ADMIN) };
  assert.equal((await call('searches', { headers })).code, 200); assert.equal((await call('auth', { query: { action: 'me' } })).code, 401);
  assert.equal((await call('notify', { headers: { authorization: 'Bearer cron-geheim-123456' }, query: { dry: '1' } })).code, 200);
  assert.equal(w.sent.length, 0);
  w.fail = true; assert.equal((await call('ba-jobs')).code, 401);
  w.fail = false; await call('ba-jobs'); assert.equal(w.sent.length, 1);
});

test('[simuliert] Meldung: Unbekannte im Bot (Name entschärft, je Person einmal am Tag), neue Person, neue Anmeldung', async () => {
  const w = world(); await tg(ADMIN, '/start'); w.sent.length = 0;
  await tg('2002', '/start'); await tg('2002', '/login'); await tg('3003', 'hallo');
  const al = w.sent.filter(m => /Unbekannte Person/.test(m.text));
  assert.deepEqual(al.map(m => m.to), [ADMIN, ADMIN]); assert.match(al[0].text, /&lt;b&gt;Eva \(@eva_x\), Kennung 2002: ohne Einladung/);
  assert.equal(w.sent.filter(m => m.to === '2002').length, 2, 'Antworten kommen weiter an');
  await tg('4004', '/start ' + await accounts(w.redis).createInvite());
  assert.ok(w.sent.some(m => m.to === ADMIN && /Neue Person registriert[\s\S]*4004/.test(m.text)));
  w.sent.length = 0;
  const r = await call('auth', { method: 'POST', query: { action: 'login' }, body: { token: await accounts(w.redis).createLoginToken('4004') } });
  assert.equal(r.code, 200); assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, '4004'); assert.match(w.sent[0].text, /Neue Anmeldung/);
});

const me = async s => (await call('auth', { query: { action: 'me' }, headers: { authorization: 'Bearer ' + s } })).code;
async function two() {
  const w = world(), a = accounts(w.redis); await a.createUser(ADMIN, 'Kai', true); await a.createUser('2002', 'Eva <x>', false);
  w.a = a; w.s = [await a.createSession(ADMIN), await a.createSession(ADMIN), await a.createSession('2002')];
  w.codes = async () => Promise.all(w.s.map(me)); w.last = () => w.sent.at(-1).text; return w;
}
test('[simuliert] /abmelden: alle eigenen Geräte und offene Anmeldelinks, andere Personen und Daten bleiben; neu anmelden geht', async () => {
  const w = await two(); await w.redis.cmd('SET', 'searches:2002', '[]');
  const link = await w.a.createLoginToken('2002'), other = await w.a.createSession('2002');
  await tg('2002', '/abmelden');
  assert.deepEqual(await w.codes(), [200, 200, 401]); assert.equal(await me(other), 401);
  assert.equal(await w.a.consumeLoginToken(link), null, 'alter Link gilt nicht mehr');
  assert.ok(w.redis.data.has('searches:2002')); assert.ok(await w.a.getUser('2002'));
  assert.equal(await me(await w.a.createSession(await w.a.consumeLoginToken(await w.a.createLoginToken('2002')))), 200);
});

test('[simuliert] Bestehende Anmeldungen von vor der Umstellung gelten weiter, bis man sich überall abmeldet', async () => {
  const w = world(), { sha256 } = require('../api/_lib/accounts'), a = accounts(w.redis);
  await w.redis.cmd('SET', `user:${ADMIN}`, JSON.stringify({ uid: ADMIN, name: 'Kai', isAdmin: true, createdAt: '2026-12-01T00:00:00Z' })); await w.redis.cmd('SADD', 'users', ADMIN);
  await w.redis.cmd('SET', `session:${sha256('alt'.repeat(10))}`, ADMIN);
  assert.equal(await me('alt'.repeat(10)), 200); const neu = await a.createSession(ADMIN); assert.equal(await me(neu), 200);
  await tg(ADMIN, '/abmelden'); assert.equal(await me('alt'.repeat(10)), 401); assert.equal(await me(neu), 401);
});

test('[simuliert] Verwaltung: /personen, Entfernen erst nach Bestätigung, sperrt sofort und löscht nur die Daten dieser Person', async () => {
  const w = await two(), id = 'a'.repeat(16), r = w.redis;
  for (const u of [ADMIN, '2002']) {
    await r.cmd('SET', `searches:${u}`, JSON.stringify([{ id }])); await r.cmd('HSET', `funde:${u}`, 'X', '{}'); await r.cmd('ZADD', `fundidx:${u}`, '1', 'X');
    for (const k of ['home', 'lastrun', 'rl:notify']) await r.cmd('SET', `${k}:${u}`, '1');
    await r.cmd('HSET', `seen:${u}:${id}`, 'X', '1'); await r.cmd('SET', `base:${u}:${id}`, '1');
  }
  const keys = u => [...r.data.keys()].filter(k => k.includes(u) && !k.startsWith('alert:')); const adminKeys = keys(ADMIN).length;
  await tg(ADMIN, '/personen');
  assert.match(w.last(), /2 von höchstens 5[\s\S]*Kai \(Admin\)[\s\S]*Eva &lt;x&gt;[\s\S]*\/entfernen_2002$/); assert.doesNotMatch(w.last(), new RegExp('entfernen_' + ADMIN));
  await tg(ADMIN, '/entfernen_2002'); assert.match(w.last(), /wirklich entfernen[\s\S]*\/entfernen_2002_ja/);
  assert.deepEqual(await w.codes(), [200, 200, 200], 'ohne Bestätigung passiert nichts');
  await tg(ADMIN, '/entfernen_2002_ja');
  assert.deepEqual(await w.codes(), [200, 200, 401]); assert.deepEqual(keys('2002'), []); assert.equal(keys(ADMIN).length, adminKeys);
  assert.deepEqual(await r.cmd('SMEMBERS', 'users'), [ADMIN]);
  await tg('2002', '/login'); assert.match(w.last(), /nicht registriert/);
  await w.a.createUser('2002', 'Eva', false); assert.deepEqual(await w.codes(), [200, 200, 401], 'nach neuer Einladung gelten alte Anmeldungen nicht wieder');
  await tg(ADMIN, `/entfernen_${ADMIN}_ja`); assert.match(w.last(), /Dich selbst/); assert.ok(await w.a.getUser(ADMIN));
  await tg(ADMIN, '/entfernen_999_ja'); assert.match(w.last(), /keinen Zugriff/);
});

test('[simuliert] Verwaltung nur für den Admin; /alle_abmelden meldet alle ab, löscht nichts', async () => {
  const w = await two();
  for (const c of ['/personen', '/alle_abmelden', `/entfernen_${ADMIN}_ja`, '/entfernen_2002_ja']) { await tg('2002', c); assert.equal(w.last(), 'Das kann nur der Admin.', c); }
  assert.deepEqual(await w.codes(), [200, 200, 200]);
  await tg('5005', '/alle_abmelden'); assert.deepEqual(await w.codes(), [200, 200, 200], 'Unbekannte');
  await tg(ADMIN, '/alle_abmelden'); assert.match(w.last(), /2 Personen/);
  assert.deepEqual(await w.codes(), [401, 401, 401]); assert.equal((await w.a.listUsers()).length, 2);
});
