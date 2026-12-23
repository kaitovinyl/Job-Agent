// api/ba-detail.js
// Anzeigentext und amtliche Kennzeichen einer BA-Stelle (für „Beschreibung“ auf den Karten).
//   GET /api/ba-detail?ref=<referenznummer> -> { ref, description, temp, agency }
//   temp = Arbeitnehmerüberlassung (Zeitarbeit), agency = private Arbeitsvermittlung – beides laut BA.
// Nur mit Anmeldung (wie /api/ba-jobs).
const { requireUser } = require('./_lib/guard');
const { fetchDetail, detailInfo } = require('./_lib/ba');

let fetchOverride = null;   // nur für Tests
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!(await requireUser(req, res))) return;
  const ref = String((req.query && req.query.ref) || '');
  try {
    const d = await fetchDetail(ref, fetchOverride ? { fetchImpl: fetchOverride } : {});
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).json({ ref, ...detailInfo(d) });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(e.status || 502).json({ error: e.message });
  }
};
module.exports.setFetchForTests = f => { fetchOverride = f; };
