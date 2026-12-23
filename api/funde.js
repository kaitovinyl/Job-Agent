// Funde der angemeldeten Person (gefunden vom Benachrichtigungsdienst).
//   GET /api/funde                 -> { funde: [...] }   (räumt dabei Abgelaufenes auf)
//   PUT /api/funde?ref=<refnr>     Body { status }       -> { fund }
//   POST /api/funde?ref=<refnr>    Body { status, distanceKm? } -> { fund }   Treffer der manuellen Suche merken:
//        Die Stellendaten holt der Server selbst bei der BA (nichts vom Browser übernommen außer der Entfernung).
//        Gibt es den Fund schon, wird nur der Status gesetzt.
//   DELETE /api/funde?ref=<refnr>  nur selbst gemerkte Funde (für „Rückgängig“ direkt nach dem Merken)
// Status: neu | vielleicht | erledigt | papierkorb. Papierkorb wird 30 Tage nach dem Verschieben gelöscht,
// alle Funde spätestens 60 Tage nach dem Fund.
const { getRedis } = require('./_lib/deps');
const { denied } = require('./_lib/guard');
const { accounts, bearer } = require('./_lib/accounts');
const { FUND_TTL, berlinDate } = require('./_lib/notifier');
const { fetchDetail, detailInfo } = require('./_lib/ba');
const { mapBAJobToLocalFormat, fundDetails } = require('../filters.js');

const STATUSES = ['neu', 'vielleicht', 'erledigt', 'papierkorb'];
const TRASH_TTL = 30 * 24 * 3600;
const REF_RE = /^[A-Za-z0-9._-]{1,60}$/;   // BA-Referenznummern enthalten auch Punkte (z. B. 13181-WIR-21902.3-S)

let fetchOverride = null;   // nur für Tests
function setStatus(f, status, now) {
  f.status = status;
  f.statusAt = now;
  if (status === 'papierkorb') f.trashedAt = now; else delete f.trashedAt;
  return f;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'PUT', 'POST', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Method Not Allowed' });
  const ref = req.query && typeof req.query.ref === 'string' ? req.query.ref : '';
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Ungültige Daten.' }); } }
  if (req.method !== 'GET') {
    if (!REF_RE.test(ref)) return res.status(400).json({ error: 'Ungültige Referenznummer.' });
  }
  if (req.method === 'PUT' || req.method === 'POST') {
    if (!body || !STATUSES.includes(body.status)) return res.status(400).json({ error: `Status muss einer von: ${STATUSES.join(', ')} sein.` });
  }
  try {
    const redis = getRedis();
    const user = await accounts(redis).sessionUser(bearer(req));
    if (!user) return denied(req, res);
    const key = `funde:${user.uid}`;
    const now = Math.floor(Date.now() / 1000);

    if (req.method === 'PUT') {
      const raw = await redis.cmd('HGET', key, ref);
      if (!raw) return res.status(404).json({ error: 'Fund nicht gefunden (evtl. schon gelöscht).' });
      const f = setStatus(JSON.parse(raw), body.status, now);
      await redis.cmd('HSET', key, ref, JSON.stringify(f));
      return res.status(200).json({ fund: f });
    }

    if (req.method === 'DELETE') {
      const raw = await redis.cmd('HGET', key, ref);
      if (!raw) return res.status(404).json({ error: 'Fund nicht gefunden.' });
      if (!JSON.parse(raw).manual) return res.status(409).json({ error: 'Nur selbst gemerkte Funde lassen sich löschen.' });
      await redis.pipeline([['HDEL', key, ref], ['ZREM', `fundidx:${user.uid}`, ref]]);
      return res.status(200).json({ deleted: ref });
    }

    if (req.method === 'POST') {
      const raw = await redis.cmd('HGET', key, ref);
      if (raw) {   // schon vorhanden (z. B. von der automatischen Suche): nur Status setzen
        const f = setStatus(JSON.parse(raw), body.status, now);
        await redis.cmd('HSET', key, ref, JSON.stringify(f));
        return res.status(200).json({ fund: f });
      }
      let d;
      try { d = await fetchDetail(ref, fetchOverride ? { fetchImpl: fetchOverride } : {}); } catch (e) {
        return res.status(e.status === 404 ? 404 : 502).json({ error: e.message });
      }
      const job = mapBAJobToLocalFormat({ ...d, referenznummer: ref }, 0);
      const km = Number(body.distanceKm);
      const today = berlinDate(new Date(now * 1000));
      const f = setStatus({ refnr: ref, title: job.title, company: job.company, location: job.location,
        distanceKm: Number.isFinite(km) && km >= 0 && km <= 1000 ? Math.round(km) : null, publishedAt: job.publishedAt, link: job.sourceUrl,
        searchIds: [], searchNames: ['Manuelle Suche'], highlights: [], wishHits: [], hl: false, manual: true,
        foundAt: now, day: today, ...fundDetails(d, job.title, today), ...detailInfo(d), geo: job.geo }, body.status, now);
      await redis.pipeline([['HSET', key, ref, JSON.stringify(f)], ['ZADD', `fundidx:${user.uid}`, String(now), ref]]);
      return res.status(200).json({ fund: f });
    }

    const flat = (await redis.cmd('HGETALL', key)) || [];
    const funde = [], expired = [];
    for (let i = 0; i < flat.length; i += 2) {
      let f; try { f = JSON.parse(flat[i + 1]); } catch { expired.push(flat[i]); continue; }
      const gone = (f.foundAt && f.foundAt < now - FUND_TTL) || (f.status === 'papierkorb' && f.trashedAt && f.trashedAt < now - TRASH_TTL);
      if (gone) expired.push(flat[i]); else funde.push(f);
    }
    if (expired.length) await redis.pipeline([['HDEL', key, ...expired], ['ZREM', `fundidx:${user.uid}`, ...expired]]);
    funde.sort((a, b) => (b.foundAt - a.foundAt) || (b.hl - a.hl));
    return res.status(200).json({ funde });
  } catch (err) {
    console.error('Funde-Fehler:', err && err.message);
    return res.status(503).json({ error: 'Funde derzeit nicht abrufbar (Speicher nicht erreichbar).' });
  }
};
module.exports.STATUSES = STATUSES;
module.exports.setFetchForTests = fn => { fetchOverride = fn; };
module.exports.TRASH_TTL = TRASH_TTL;
