// Einmalige Einrichtung: verbindet den Telegram-Bot mit dieser Seite (setzt den Webhook).
// Aufruf im Browser:  https://<diese-Seite>/api/telegram-setup?key=<TELEGRAM_WEBHOOK_SECRET>
const { getTelegram, getEnv } = require('./_lib/deps');
const { alertAdmin } = require('./_lib/guard');
const { safeEqual, baseUrl } = require('./_lib/accounts');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const env = getEnv();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '');
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) {
    return res.status(500).json({ error: 'TELEGRAM_WEBHOOK_SECRET fehlt oder ist ungültig (16–256 Zeichen, nur A–Z a–z 0–9 _ -).' });
  }
  if (!safeEqual(String((req.query && req.query.key) || ''), secret)) { await alertAdmin('secret', req); return res.status(401).json({ error: 'Unauthorized' }); }
  try {
    const tg = getTelegram();
    const url = `${baseUrl(req)}/api/telegram`;
    await tg.setWebhook(url, secret);
    const me = await tg.getMe();
    return res.status(200).json({ ok: true, webhook: url, bot: me.username,
      hinweis: `Fertig. Öffne Telegram und schreibe @${me.username} „/start".` });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
};
