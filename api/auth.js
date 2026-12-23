// Anmeldung in der App.
//   POST /api/auth?action=login   Body {"token": "<aus dem Telegram-Link>"} -> {"session": "...", "user": {...}}
//   GET  /api/auth?action=me      Header "Authorization: Bearer <session>"  -> {"user": {...}}
//   POST /api/auth?action=logout  Header "Authorization: Bearer <session>"  -> {"ok": true}
// Der Link aus Telegram wird absichtlich NICHT per GET eingelöst (Link-Vorschauen würden ihn sonst verbrauchen).
const { getRedis } = require('./_lib/deps');
const { accounts, bearer } = require('./_lib/accounts');

const { alertAdmin, notice } = require('./_lib/guard');

const publicUser = u => ({ uid: u.uid, name: u.name, isAdmin: !!u.isAdmin });

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const action = req.query && req.query.action;
  try {
    const acc = () => accounts(getRedis());   // Speicher erst nach der Methodenprüfung ansprechen
    if (action === 'login') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
      const uid = await acc().consumeLoginToken(body && body.token);
      const user = uid && await acc().getUser(uid);
      if (!user) { await alertAdmin('login', req); return res.status(401).json({ error: 'Anmeldelink ungültig, abgelaufen oder schon benutzt. Bitte fordere einen neuen an.' }); }
      const session = await acc().createSession(user.uid);
      await notice(user.uid, '🔑 <b>Neue Anmeldung in deinem Job-Agenten</b>\nWarst du das nicht, tippe auf /abmelden – das meldet alle Geräte ab.', req);
      return res.status(200).json({ session, user: publicUser(user) });
    }
    if (action === 'me') {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
      const user = await acc().sessionUser(bearer(req));
      if (!user) return res.status(401).json({ error: 'Nicht angemeldet.' });
      return res.status(200).json({ user: publicUser(user) });
    }
    if (action === 'logout') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
      await acc().deleteSession(bearer(req));
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Unbekannte Aktion.' });
  } catch (err) {
    console.error('Auth-Fehler:', err && err.message);
    return res.status(503).json({ error: 'Anmeldung derzeit nicht möglich (Speicher nicht erreichbar oder nicht eingerichtet).' });
  }
};
