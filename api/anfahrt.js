// Anfahrt (Auto + Öffis) und Abfahrtsort.
//   GET    /api/anfahrt?q=<Adresse>   -> { places: [{ label, lat, lon }] }     Abfahrtsort suchen
//   POST   /api/anfahrt  { from: {lat,lon}, to: [{ref,lat,lon,prec}] } -> { commutes: { ref: { car:{min,km}, pt:{min}, prec } } }
//   GET    /api/anfahrt               -> { home }     gespeicherter Abfahrtsort
//   PUT    /api/anfahrt  { label, lat, lon } -> { home }     speichern (für die automatische Suche)
//   DELETE /api/anfahrt               -> { home: null }
// Alles nur mit Anmeldung. Adressen werden nie protokolliert.
const { getRedis } = require('./_lib/deps');
const { denied } = require('./_lib/guard');
const { accounts, bearer } = require('./_lib/accounts');
const { findPlaces, commutes, validPoint, homeKey, getHome, MAX_TARGETS } = require('./_lib/anfahrt');

let fetchOverride = null;   // nur für Tests
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Method Not Allowed' });
  let redis, user;   // nur mit Anmeldung: sonst könnten Fremde das Kontingent der Dienste verbrauchen
  try {
    redis = getRedis();
    user = await accounts(redis).sessionUser(bearer(req));
  } catch { return res.status(503).json({ error: 'Anfahrt derzeit nicht verfügbar (Speicher nicht erreichbar).' }); }
  if (!user) return denied(req, res);
  const opt = fetchOverride ? { fetchImpl: fetchOverride } : {};
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }

  const q = req.query && typeof req.query.q === 'string' ? req.query.q.trim() : null;
  if (req.method === 'GET' && q !== null) {
    if (q.length < 3 || q.length > 120) return res.status(400).json({ error: 'Bitte Straße und Ort oder eine Haltestelle eingeben.' });
    try { return res.status(200).json({ places: await findPlaces(q, opt) }); } catch {
      return res.status(502).json({ error: 'Adresssuche gerade nicht erreichbar. Bitte später erneut versuchen.' });
    }
  }
  if (req.method === 'POST') {
    const to = body && Array.isArray(body.to) ? body.to : [];
    if (!body || !validPoint(body.from) || !to.length || to.length > MAX_TARGETS ||
        !to.every(t => validPoint(t) && typeof t.ref === 'string' && t.ref.length <= 60 && ['strasse', 'plz', 'ort'].includes(t.prec))) {
      return res.status(400).json({ error: 'Ungültige Daten.' });
    }
    return res.status(200).json({ commutes: Object.fromEntries(await commutes(body.from, to, opt)) });
  }

  try {
    if (req.method === 'PUT') {
      const label = body && typeof body.label === 'string' ? body.label.trim().slice(0, 120) : '';
      if (!label || !validPoint(body)) return res.status(400).json({ error: 'Ungültiger Abfahrtsort.' });
      const home = { label, lat: body.lat, lon: body.lon };
      await redis.cmd('SET', homeKey(user.uid), JSON.stringify(home));
      return res.status(200).json({ home });
    }
    if (req.method === 'DELETE') { await redis.cmd('DEL', homeKey(user.uid)); return res.status(200).json({ home: null }); }
    return res.status(200).json({ home: await getHome(redis, user.uid) });
  } catch {
    return res.status(503).json({ error: 'Abfahrtsort derzeit nicht verfügbar (Speicher nicht erreichbar).' });
  }
};
module.exports.setFetchForTests = f => { fetchOverride = f; };
