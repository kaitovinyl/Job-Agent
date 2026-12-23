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
