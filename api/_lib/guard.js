// Zugangsschutz: alles nur mit Anmeldung, und der Admin erfährt per Telegram von abgewiesenen Zugriffen.
// Gemeldet wird je Art höchstens alle 6 Stunden (Bot: je Person einmal am Tag), damit niemand den Admin zuspammen
// oder das Speicher-Kontingent verbrauchen kann. Es wird keine IP-Adresse gespeichert oder gesendet, nur das Land laut Vercel.
const { getRedis, getTelegram, getEnv } = require('./deps');
const { accounts, bearer } = require('./accounts');
const { escapeHtml } = require('./telegram');

const QUIET_S = { api: 6 * 3600, login: 6 * 3600, secret: 6 * 3600, bot: 24 * 3600 };
const MEMORY_MS = 10 * 60 * 1000;   // je Server-Instanz: so lange nicht einmal den Speicher fragen
const SEND_TIMEOUT_MS = 4000;
const recent = new Map();

const TEXT = {
  api: '🚫 <b>Zugriff ohne Anmeldung abgewiesen</b>\nJemand hat eine Schnittstelle des Job-Agenten direkt aufgerufen.',
  login: '🚫 <b>Ungültiger Anmeldelink</b>\nJemand wollte sich mit einem falschen, abgelaufenen oder schon benutzten Link anmelden. Warst du das selbst, ist alles in Ordnung.',
  secret: '🚫 <b>Falsches Geheimwort</b>\nJemand hat eine interne Adresse des Job-Agenten (Zeitplan oder Telegram-Anbindung) aufgerufen.',
  bot: '🚫 <b>Unbekannte Person schreibt deinem Bot</b>',
};
const berlinTime = () => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
function origin(req) {
  const c = String((req && req.headers && req.headers['x-vercel-ip-country']) || '');
  return `${berlinTime()} Uhr${/^[A-Z]{2}$/.test(c) ? ` · Land: ${c}` : ''}`;
}
async function send(chatId, text) {
  let timer;
  try { await Promise.race([getTelegram().send(chatId, text), new Promise((_, no) => { timer = setTimeout(() => no(new Error('Zeitüberschreitung')), SEND_TIMEOUT_MS); })]); } finally { clearTimeout(timer); }
}

// Meldung an den Admin. Fehler dürfen die eigentliche Antwort nie verhindern.
// Aufrufe der Schnittstellen zählen nur auf der echten Seite (die Tests rufen die Vorschau absichtlich ohne Anmeldung auf).
async function alertAdmin(kind, req, { id = '', detail = '' } = {}) {
  try {
    const env = getEnv(), admin = String(env.ADMIN_TELEGRAM_ID || '').trim();
    if (!admin || (kind !== 'bot' && env.VERCEL_ENV !== 'production')) return;
    const key = `alert:${kind}${id ? ':' + id : ''}`;
    if ((recent.get(key) || 0) > Date.now()) return;
    if (recent.size > 200) recent.clear();
    recent.set(key, Date.now() + MEMORY_MS);
    const redis = getRedis();
    if ((await redis.cmd('SET', key, '1', 'NX', 'EX', String(QUIET_S[kind]))) !== 'OK') return;
    try {
      await send(admin, `${TEXT[kind]}\n${detail ? escapeHtml(detail) + '\n' : ''}${origin(req)}\n\nEs wurden keine Daten herausgegeben. Weitere Versuche dieser Art melde ich erst in ${QUIET_S[kind] / 3600} Stunden wieder.`);
    } catch (e) { recent.delete(key); await redis.cmd('DEL', key); throw e; }
  } catch (e) { console.warn('Zugriffsmeldung nicht gesendet:', e && e.message); }
}
// Hinweis ohne Begrenzung (nur nach echter Anmeldung bzw. Einladung möglich)
async function notice(chatId, text, req) {
  try { if (chatId) await send(chatId, `${text}\n${origin(req)}`); } catch (e) { console.warn('Hinweis nicht gesendet:', e && e.message); }
}

async function denied(req, res) {
  await alertAdmin('api', req);
  return res.status(401).json({ error: 'Nicht angemeldet.' });
}
// Angemeldete Person oder null – dann ist die Antwort (401/503) schon gesendet
async function requireUser(req, res, { quiet = false } = {}) {
  let user;
  try { user = await accounts(getRedis()).sessionUser(bearer(req)); } catch {
    res.status(503).json({ error: 'Anmeldung derzeit nicht prüfbar (Speicher nicht erreichbar).' });
    return null;
  }
  if (!user) { if (quiet) res.status(401).json({ error: 'Nicht angemeldet.' }); else await denied(req, res); return null; }
  return user;
}

module.exports = { requireUser, denied, alertAdmin, notice, resetForTests: () => recent.clear() };
