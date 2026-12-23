// Simuliert: Konten, Einladungen, Telegram-Login und Sitzungen.
// Speicher und Telegram sind nachgebaut, es geht kein Netzwerkverkehr raus.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { createRedis } = require('../api/_lib/redis');
const { createTelegram } = require('../api/_lib/telegram');
const { fakeRedis } = require('./fake-redis');
const webhook = require('../api/telegram.js');
const auth = require('../api/auth.js');
const setup = require('../api/telegram-setup.js');

const SECRET = 'geheim_webhook_1234567890';
const ADMIN = '1001';

function world() {
  const redis = fakeRedis();
  const sent = [];
  const telegram = {
    async send(chatId, text) { sent.push({ chatId: String(chatId), text }); return {}; },
    async getMe() { return { username: 'JobAgentTestBot' }; },
    async setWebhook(url, secret) { sent.push({ webhook: url, secret }); return true; },
  };
  setDepsForTests({ redis, telegram, env: { TELEGRAM_WEBHOOK_SECRET: SECRET, ADMIN_TELEGRAM_ID: ADMIN } });
  const last = () => sent.at(-1);
  return { redis, sent, last };
}

async function call(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  const out = { headers: {} };
  const res = {
    status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; },
    send(b) { out.body = b; return this; }, setHeader(k, v) { out.headers[k] = v; },
  };
  await handler({ method, query, headers: { host: 'job-agent.example', ...headers }, body }, res);
  return out;
}

const tgMsg = (from, text, chatType = 'private') => call(webhook, {
  method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET },
  body: { update_id: 1, message: { message_id: 1, text, chat: { id: Number(from), type: chatType }, from: { id: Number(from), first_name: 'Name' + from } } },
});
const loginLink = text => (text.match(/\?login=([A-Za-z0-9_-]+)/) || [])[1];
const inviteCode = text => (text.match(/\?start=([A-Za-z0-9_-]+)/) || [])[1];

test.after(() => setDepsForTests(null));

test('[simuliert] Telegram-Webhook: ohne/mit falschem Geheimwort -> 401, GET -> 405, nichts gespeichert', async () => {
  const w = world();
  assert.equal((await call(webhook, { method: 'POST', body: {} })).code, 401);
  assert.equal((await call(webhook, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'falsch' }, body: {} })).code, 401);
  assert.equal((await call(webhook, { method: 'GET' })).code, 405);
  assert.equal(w.redis.calls.length, 0);
  assert.equal(w.sent.length, 0);
});

test('[simuliert] Admin: /start legt Admin-Konto an, /login liefert Einmal-Link auf diese Seite', async () => {
  const w = world();
  assert.equal((await tgMsg(ADMIN, '/start')).code, 200);
  assert.match(w.last().text, /Admin/);
  await tgMsg(ADMIN, '/login');
  assert.equal(w.last().chatId, ADMIN);
  assert.match(w.last().text, /https:\/\/job-agent\.example\/\?login=[A-Za-z0-9_-]{20,}/);
});

test('[simuliert] Fremde: /start ohne oder mit falscher Einladung -> kein Konto; /login -> abgelehnt', async () => {
  const w = world();
  await tgMsg('2002', '/start');
  assert.match(w.last().text, /nur mit Einladung/);
  assert.match(w.last().text, /Deine Telegram-Kennung: 2002/);  // hilft dem Admin bei der Einrichtung
  await tgMsg('2002', '/start abcdefghijklmnopqrstuv');
  assert.match(w.last().text, /ungültig/);
  await tgMsg('2002', '/login');
  assert.match(w.last().text, /noch nicht registriert/);
  assert.equal(w.redis.data.has('user:2002'), false);
});

test('[simuliert] Einladung: Admin lädt ein, Freund wird registriert; Link nur einmal nutzbar; Nicht-Admin darf nicht einladen', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start');
  await tgMsg(ADMIN, '/einladen');
  assert.match(w.last().text, /https:\/\/t\.me\/JobAgentTestBot\?start=/);
  const code = inviteCode(w.last().text);
  await tgMsg('3003', `/start ${code}`);
  assert.match(w.last().text, /registriert/);
  await tgMsg('4004', `/start ${code}`);               // zweite Person mit demselben Link
  assert.match(w.last().text, /ungültig|schon benutzt/);
  assert.equal(w.redis.data.has('user:4004'), false);
  await tgMsg('3003', '/einladen');
  assert.match(w.last().text, /Nur der Admin/);
});

test('[simuliert] Einladung läuft nach 7 Tagen ab', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start');
  await tgMsg(ADMIN, '/einladen');
  const code = inviteCode(w.last().text);
  w.redis.advance(7 * 24 * 3600 + 1);
  await tgMsg('3003', `/start ${code}`);
  assert.match(w.last().text, /ungültig|abgelaufen/);
});

test('[simuliert] Höchstzahl 5 Nutzer: 6. Person wird abgelehnt, Einladung bleibt dabei unverbraucht', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start');
  for (const id of ['11', '12', '13', '14']) {
    await tgMsg(ADMIN, '/einladen'); await tgMsg(id, `/start ${inviteCode(w.last().text)}`);
  }
  assert.equal(w.redis.data.get('users').v.size, 5);
  await tgMsg(ADMIN, '/einladen');
  assert.match(w.last().text, /Höchstzahl/);
});

test('[simuliert] Login: Link einlösen (POST) -> Sitzung; zweites Einlösen scheitert; GET löst NICHT ein', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start'); await tgMsg(ADMIN, '/login');
  const token = loginLink(w.last().text);
  assert.equal((await call(auth, { method: 'GET', query: { action: 'login', token } })).code, 405);
  const r = await call(auth, { method: 'POST', query: { action: 'login' }, body: { token } });
  assert.equal(r.code, 200);
  assert.equal(r.body.user.uid, ADMIN);
  assert.equal(r.body.user.isAdmin, true);
  assert.ok(r.body.session.length >= 40);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  const again = await call(auth, { method: 'POST', query: { action: 'login' }, body: { token } });
  assert.equal(again.code, 401);
});

test('[simuliert] Login-Link läuft nach 10 Minuten ab', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start'); await tgMsg(ADMIN, '/login');
  const token = loginLink(w.last().text);
  w.redis.advance(10 * 60 + 1);
  assert.equal((await call(auth, { method: 'POST', query: { action: 'login' }, body: { token } })).code, 401);
});

test('[simuliert] Sitzung: /me mit gültiger Sitzung, ohne/mit falscher -> 401; Abmelden beendet sie; Ablauf nach 90 Tagen', async () => {
  const w = world();
  await tgMsg(ADMIN, '/start'); await tgMsg(ADMIN, '/login');
  const { session } = (await call(auth, { method: 'POST', query: { action: 'login' }, body: { token: loginLink(w.last().text) } })).body;
  const me = s => call(auth, { query: { action: 'me' }, headers: s ? { authorization: `Bearer ${s}` } : {} });
  assert.equal((await me(session)).body.user.name, 'Name1001');
  assert.equal((await me()).code, 401);
  assert.equal((await me('x'.repeat(43))).code, 401);
  // Klartext der Sitzung steht nirgends im Speicher (nur Hash)
  assert.equal([...w.redis.data.keys()].some(k => k.includes(session)), false);
  assert.equal((await call(auth, { method: 'POST', query: { action: 'logout' }, headers: { authorization: `Bearer ${session}` } })).code, 200);
  assert.equal((await me(session)).code, 401);
  // neue Sitzung, dann 90 Tage später abgelaufen
  await tgMsg(ADMIN, '/login');
  const s2 = (await call(auth, { method: 'POST', query: { action: 'login' }, body: { token: loginLink(w.last().text) } })).body.session;
  w.redis.advance(90 * 24 * 3600 - 10); assert.equal((await me(s2)).code, 200);
  w.redis.advance(20); assert.equal((await me(s2)).code, 401);
});

test('[simuliert] Webhook: Gruppen-Nachrichten und Nicht-Text werden ignoriert; Fehler im Ablauf -> trotzdem 200', async () => {
  const w = world();
  assert.equal((await tgMsg(ADMIN, '/start', 'group')).code, 200);
  assert.equal(w.sent.length, 0);
  assert.equal(w.redis.data.has(`user:${ADMIN}`), false);
  setDepsForTests({ redis: { async cmd() { throw new Error('weg'); }, async pipeline() { throw new Error('weg'); } },
    telegram: { async send() {} }, env: { TELEGRAM_WEBHOOK_SECRET: SECRET, ADMIN_TELEGRAM_ID: ADMIN } });
  assert.equal((await tgMsg(ADMIN, '/login')).code, 200);
});

test('[simuliert] Auth ohne eingerichteten Speicher -> 503 mit verständlichem Hinweis', async () => {
  setDepsForTests({ redis: { async cmd() { throw new Error('Speicher (Redis) ist nicht eingerichtet.'); }, async pipeline() { throw new Error('x'); } } });
  const r = await call(auth, { method: 'POST', query: { action: 'login' }, body: { token: 'a'.repeat(32) } });
  assert.equal(r.code, 503);
  assert.match(r.body.error, /Speicher/);
});

test('[simuliert] Einrichtung: nur mit richtigem Schlüssel; setzt Webhook auf <diese Seite>/api/telegram mit Geheimwort', async () => {
  const w = world();
  assert.equal((await call(setup, { query: { key: 'falsch' } })).code, 401);
  assert.equal((await call(setup, { query: {} })).code, 401);
  const r = await call(setup, { query: { key: SECRET } });
  assert.equal(r.code, 200);
  assert.deepEqual(w.sent.at(-1), { webhook: 'https://job-agent.example/api/telegram', secret: SECRET });
  assert.equal(r.body.bot, 'JobAgentTestBot');
  setDepsForTests({ telegram: {}, env: { TELEGRAM_WEBHOOK_SECRET: 'kurz' } });
  assert.equal((await call(setup, { query: { key: 'kurz' } })).code, 500);
});

test('[simuliert] Speicher-Anbindung: sendet Befehle im Upstash-Format (POST, Bearer, JSON-Liste, /pipeline)', async () => {
  const reqs = [];
  const fetchImpl = async (url, o) => {
    reqs.push({ url, auth: o.headers.Authorization, body: JSON.parse(o.body) });
    const b = JSON.parse(o.body);
    return { ok: true, status: 200, json: async () => Array.isArray(b[0]) ? b.map(() => ({ result: 'OK' })) : { result: 'OK' } };
  };
  const r = createRedis({ url: 'https://x.upstash.io/', token: 'T', fetchImpl });
  assert.equal(await r.cmd('SET', 'a', 1, 'EX', 10), 'OK');
  assert.deepEqual(await r.pipeline([['GET', 'a'], ['DEL', 'a']]), ['OK', 'OK']);
  assert.deepEqual(reqs[0], { url: 'https://x.upstash.io', auth: 'Bearer T', body: ['SET', 'a', '1', 'EX', '10'] });
  assert.equal(reqs[1].url, 'https://x.upstash.io/pipeline');
  assert.deepEqual(reqs[1].body, [['GET', 'a'], ['DEL', 'a']]);
  const bad = createRedis({ url: 'https://x', token: 'T', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ error: 'WRONGTYPE' }) }) });
  await assert.rejects(bad.cmd('GET', 'a'), /WRONGTYPE/);
});

test('[simuliert] Telegram-Anbindung: sendMessage mit HTML und ausgeschalteter Link-Vorschau; Fehler werden gemeldet', async () => {
  const reqs = [];
  const tg = createTelegram({ token: 'TOK', fetchImpl: async (url, o) => { reqs.push({ url, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }) }; } });
  await tg.send(5, 'Hallo');
  assert.equal(reqs[0].url, 'https://api.telegram.org/botTOK/sendMessage');
  assert.deepEqual(reqs[0].body, { chat_id: 5, text: 'Hallo', parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  await tg.send(5, 'Leise', { silent: true });   // Lebenszeichen ohne Ton
  assert.equal(reqs[1].body.disable_notification, true);
  const bad = createTelegram({ token: 'T', fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }) }) });
  await assert.rejects(bad.send(1, 'x'), e => e.code === 403 && /blocked/.test(e.message));
});

test('[simuliert] Namen aus Telegram werden für HTML entschärft', async () => {
  const w = world();
  await call(webhook, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET },
    body: { message: { text: '/start', chat: { id: 1001, type: 'private' }, from: { id: 1001, first_name: '<b>Evil</b>' } } } });
  assert.match(w.last().text, /&lt;b&gt;Evil&lt;\/b&gt;/);
});

test('[simuliert] Login-Link gleichzeitig zweimal eingelöst: nur der Aufruf, der ihn wirklich gelöscht hat, gewinnt', async () => {
  const { accounts } = require('../api/_lib/accounts');
  // Nachstellung eines Wettlaufs: beide lesen noch die uid, aber nur einer löscht (DEL = 1), der andere bekommt DEL = 0
  const racing = { async cmd() { return JSON.stringify({ uid: '1001', name: 'A' }); }, async pipeline() { return ['1001', 0]; } };
  assert.equal(await accounts(racing).consumeLoginToken('a'.repeat(32)), null);
  const winner = { async cmd() { return JSON.stringify({ uid: '1001', name: 'A' }); }, async pipeline() { return ['1001', 1]; } };
  assert.equal(await accounts(winner).consumeLoginToken('a'.repeat(32)), '1001');
});

test('[simuliert] Auth: falsche Methode -> 405 auch ohne eingerichteten Speicher (Methode wird zuerst geprüft)', async () => {
  setDepsForTests({ redis: { async cmd() { throw new Error('nicht eingerichtet'); }, async pipeline() { throw new Error('x'); } } });
  assert.equal((await call(auth, { method: 'GET', query: { action: 'login', token: 'x' } })).code, 405);
  assert.equal((await call(auth, { method: 'POST', query: { action: 'me' } })).code, 405);
  assert.equal((await call(auth, { method: 'GET', query: { action: 'logout' } })).code, 405);
  assert.equal((await call(auth, { method: 'GET', query: { action: 'quatsch' } })).code, 400);
});
