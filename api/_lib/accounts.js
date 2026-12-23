// Konten, Einladungen, Einmal-Anmeldelinks und Sitzungen. Alle Daten je Nutzer getrennt.
// Schlüssel im Speicher:
//   user:<uid>         JSON { uid, name, isAdmin, createdAt, gen } (uid = Telegram-Nutzerkennung)
//                      gen = Kennung der gültigen Anmeldungen; neue gen → alle bisherigen Sitzungen und Links sind ungültig
//   users              Menge aller uids
//   invite:<code>      "1", läuft nach 7 Tagen ab, einmal nutzbar
//   login:<token>      "uid:gen", läuft nach 10 Minuten ab, einmal nutzbar
//   session:<sha256>   "uid:gen" (vor dem 23.12.26 nur uid), läuft nach 90 Tagen ab (gespeichert wird nur der Hash, nie der Klartext)
const crypto = require('crypto');

const MAX_USERS = 5;
const INVITE_TTL = 7 * 24 * 3600;
const LOGIN_TTL = 10 * 60;
const SESSION_TTL = 90 * 24 * 3600;

const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url'); // A-Z a-z 0-9 _ -
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const validToken = t => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);

function accounts(redis) {
  async function getUser(uid) {
    const raw = await redis.cmd('GET', `user:${uid}`);
    return raw ? JSON.parse(raw) : null;
  }
  async function countUsers() { return Number(await redis.cmd('SCARD', 'users')) || 0; }

  async function createUser(uid, name, isAdmin) {
    const user = { uid: String(uid), name: String(name || '').slice(0, 64), isAdmin: !!isAdmin, createdAt: new Date().toISOString(), gen: randomToken(6) };
    await redis.pipeline([['SET', `user:${uid}`, JSON.stringify(user)], ['SADD', 'users', String(uid)]]);
    return user;
  }

  async function listUsers() {
    const all = await Promise.all(((await redis.cmd('SMEMBERS', 'users')) || []).map(getUser));
    return all.filter(Boolean).sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.name.localeCompare(b.name, 'de'));
  }
  // Auf allen Geräten abmelden (auch noch offene Anmeldelinks)
  async function logoutAll(uid) {
    const user = await getUser(uid);
    if (!user) return false;
    await redis.cmd('SET', `user:${uid}`, JSON.stringify({ ...user, gen: randomToken(6) }));
    return true;
  }
  // Zugriff entziehen: zuerst das Konto (sperrt sofort), dann alle Daten der Person
  async function removeUser(uid) {
    if (!(await getUser(uid))) return false;
    await redis.pipeline([['DEL', `user:${uid}`], ['SREM', 'users', String(uid)]]);
    let ids = [];
    try { ids = (JSON.parse(await redis.cmd('GET', `searches:${uid}`)) || []).map(s => s.id); } catch { /* unlesbar: Rest trotzdem löschen */ }
    await redis.cmd('DEL', ...['searches', 'funde', 'fundidx', 'home', 'lastrun', 'rl:notify'].map(k => `${k}:${uid}`), ...ids.flatMap(id => [`seen:${uid}:${id}`, `base:${uid}:${id}`]));
    return true;
  }
  const ticket = u => `${u.uid}:${u.gen || ''}`;
  async function fromTicket(v) {   // gespeicherter Wert → Person, wenn die Anmeldung noch gilt
    if (!v) return null;
    const [uid, gen = ''] = String(v).split(':');
    const user = await getUser(uid);
    return user && (user.gen || '') === gen ? user : null;
  }

  async function createInvite() {
    const code = randomToken(16);
    await redis.cmd('SET', `invite:${code}`, '1', 'EX', INVITE_TTL);
    return code;
  }
  // DEL liefert 1 nur beim ersten Aufruf -> Einladung kann nicht doppelt genutzt werden
  async function consumeInvite(code) {
    if (!validToken(code)) return false;
    return Number(await redis.cmd('DEL', `invite:${code}`)) === 1;
  }

  async function createLoginToken(uid) {
    const token = randomToken(24);
    await redis.cmd('SET', `login:${token}`, ticket(await getUser(uid)), 'EX', LOGIN_TTL);
    return token;
  }
  async function consumeLoginToken(token) {
    if (!validToken(token)) return null;
    const [v, deleted] = await redis.pipeline([['GET', `login:${token}`], ['DEL', `login:${token}`]]);
    const user = Number(deleted) === 1 ? await fromTicket(v) : null;
    return user && user.uid;
  }

  async function createSession(uid) {
    const token = randomToken(32);
    await redis.cmd('SET', `session:${sha256(token)}`, ticket(await getUser(uid)), 'EX', SESSION_TTL);
    return token;
  }
  async function sessionUser(token) {
    if (!token || typeof token !== 'string' || token.length > 100) return null;
    return fromTicket(await redis.cmd('GET', `session:${sha256(token)}`));
  }
  async function deleteSession(token) {
    if (!token || typeof token !== 'string' || token.length > 100) return;
    await redis.cmd('DEL', `session:${sha256(token)}`);
  }

  return { getUser, listUsers, logoutAll, removeUser, countUsers, createUser, createInvite, consumeInvite, createLoginToken, consumeLoginToken,
    createSession, sessionUser, deleteSession };
}

// Vergleich in konstanter Zeit (für Geheimwörter)
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(sha256(a)), y = Buffer.from(sha256(b));
  return crypto.timingSafeEqual(x, y) && a === b;
}

function bearer(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  return m ? m[1].trim() : null;
}

function baseUrl(req) {
  const host = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  return `https://${String(host).split(',')[0].trim()}`;
}

module.exports = { accounts, safeEqual, bearer, baseUrl, MAX_USERS, INVITE_TTL, LOGIN_TTL, SESSION_TTL, sha256 };
