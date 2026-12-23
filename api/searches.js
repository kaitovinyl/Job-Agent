// Automatische Suchen der angemeldeten Person (Header "Authorization: Bearer <Sitzung>").
//   GET    /api/searches            -> { searches: [...], max }
//   POST   /api/searches            Body: Suche            -> 201 { search }
//   PUT    /api/searches?id=<id>    Body: (Teil-)Suche     -> { search }
//   DELETE /api/searches?id=<id>                          -> { ok: true }
const { getRedis } = require('./_lib/deps');
const { accounts, bearer } = require('./_lib/accounts');
const { denied } = require('./_lib/guard');
const { searchStore, ValidationError, MAX_SEARCHES } = require('./_lib/searches');

const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!METHODS.includes(req.method)) return res.status(405).json({ error: 'Method Not Allowed' });
  const id = req.query && typeof req.query.id === 'string' ? req.query.id : '';
  if ((req.method === 'PUT' || req.method === 'DELETE') && !/^[0-9a-f]{16}$/.test(id)) return res.status(400).json({ error: 'Ungültige Such-ID.' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Ungültige Daten.' }); } }
  try {
    const redis = getRedis();
    const user = await accounts(redis).sessionUser(bearer(req));
    if (!user) return denied(req, res);
    const store = searchStore(redis);
    if (req.method === 'GET') {
      let lastRun = null;   // letzter automatischer Lauf (Zeitplan), gespeichert von /api/notify
      try { lastRun = JSON.parse(await redis.cmd('GET', `lastrun:${user.uid}`) || 'null'); } catch { lastRun = null; }
      return res.status(200).json({ searches: await store.list(user.uid), max: MAX_SEARCHES, lastRun });
    }
    if (req.method === 'POST') return res.status(201).json({ search: await store.create(user.uid, body) });
    if (req.method === 'PUT') {
      const s = await store.update(user.uid, id, body || {});
      return s ? res.status(200).json({ search: s }) : res.status(404).json({ error: 'Suche nicht gefunden.' });
    }
    return (await store.remove(user.uid, id)) ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Suche nicht gefunden.' });
  } catch (err) {
    if (err instanceof ValidationError) return res.status(err.status || 400).json({ error: err.message });
    console.error('Suchen-Fehler:', err && err.message);
    return res.status(503).json({ error: 'Speichern derzeit nicht möglich (Speicher nicht erreichbar oder nicht eingerichtet).' });
  }
};
