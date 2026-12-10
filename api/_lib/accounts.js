// Konten, Einladungen, Einmal-Anmeldelinks und Sitzungen. Alle Daten je Nutzer getrennt.
// Schlüssel im Speicher:
//   user:<uid>         JSON { uid, name, isAdmin, createdAt }      (uid = Telegram-Nutzerkennung)
//   users              Menge aller uids
//   invite:<code>      "1", läuft nach 7 Tagen ab, einmal nutzbar
//   login:<token>      uid, läuft nach 10 Minuten ab, einmal nutzbar
//   session:<sha256>   uid, läuft nach 90 Tagen ab (gespeichert wird nur der Hash, nie der Klartext)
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
    const user = { uid: String(uid), name: String(name || '').slice(0, 64), isAdmin: !!isAdmin, createdAt: new Date().toISOString() };
    await redis.pipeline([['SET', `user:${uid}`, JSON.stringify(user)], ['SADD', 'users', String(uid)]]);
    return user;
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
    await redis.cmd('SET', `login:${token}`, String(uid), 'EX', LOGIN_TTL);
    return token;
  }
  async function consumeLoginToken(token) {
    if (!validToken(token)) return null;
    const [uid, deleted] = await redis.pipeline([['GET', `login:${token}`], ['DEL', `login:${token}`]]);
    return uid && Number(deleted) === 1 ? uid : null;
  }

  async function createSession(uid) {
    const token = randomToken(32);
    await redis.cmd('SET', `session:${sha256(token)}`, String(uid), 'EX', SESSION_TTL);
    return token;
  }
  async function sessionUser(token) {
    if (!token || typeof token !== 'string' || token.length > 100) return null;
    const uid = await redis.cmd('GET', `session:${sha256(token)}`);
    return uid ? getUser(uid) : null;
  }
  async function deleteSession(token) {
    if (!token || typeof token !== 'string' || token.length > 100) return;
    await redis.cmd('DEL', `session:${sha256(token)}`);
  }

  return { getUser, countUsers, createUser, createInvite, consumeInvite, createLoginToken, consumeLoginToken,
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
