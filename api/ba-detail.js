// api/ba-detail.js
// PRÜF-FUNKTION (vorläufig): Liefert die BA-Detailabfrage zu einer Referenznummer eine Stellenbeschreibung?
// GET /api/ba-detail?ref=10001-1002716922-S → Status je Version, Feldnamen, Länge und Anfang der Beschreibung.
// Nur öffentliche BA-Daten, keine Anmeldung nötig. Wird wieder entfernt oder zu einem echten Abruf ausgebaut.

const BASE = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc';
const TIMEOUT_MS = 8000;

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  const ref = String(req.query.ref || '');
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(ref)) return res.status(400).json({ error: 'ref ungültig' });
  const code = Buffer.from(ref).toString('base64');
  const out = { ref };
  for (const v of ['v4', 'v3', 'v2']) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(`${BASE}/${v}/jobdetails/${encodeURIComponent(code)}`,
        { headers: { 'X-API-Key': 'jobboerse-jobsuche', Accept: 'application/json' }, signal: ctl.signal });
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch { /* keine JSON-Antwort */ }
      const desc = j && (j.stellenangebotsBeschreibung || j.stellenbeschreibung || j.beschreibung);
      out[v] = { status: r.status, keys: j && typeof j === 'object' ? Object.keys(j).slice(0, 60) : null,
        descriptionLength: typeof desc === 'string' ? desc.length : 0,
        descriptionStart: typeof desc === 'string' ? desc.slice(0, 300) : null,
        bodyStart: j ? null : text.slice(0, 200) };
    } catch (e) {
      out[v] = { error: e.name === 'AbortError' ? 'timeout' : e.message };
    } finally { clearTimeout(timer); }
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(out);
};
