// Funde der angemeldeten Person (gefunden vom Benachrichtigungsdienst).
//   GET /api/funde                 -> { funde: [...] }   (räumt dabei Abgelaufenes auf)
//   PUT /api/funde?ref=<refnr>     Body { status }       -> { fund }
// Status: neu | vielleicht | erledigt | papierkorb. Papierkorb wird 30 Tage nach dem Verschieben gelöscht,
// alle Funde spätestens 60 Tage nach dem Fund.
const { getRedis } = require('./_lib/deps');
const { accounts, bearer } = require('./_lib/accounts');
const { FUND_TTL } = require('./_lib/notifier');

const STATUSES = ['neu', 'vielleicht', 'erledigt', 'papierkorb'];
const TRASH_TTL = 30 * 24 * 3600;
const REF_RE = /^[A-Za-z0-9._-]{1,60}$/;   // BA-Referenznummern enthalten auch Punkte (z. B. 13181-WIR-21902.3-S)

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method Not Allowed' });
  const ref = req.query && typeof req.query.ref === 'string' ? req.query.ref : '';
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Ungültige Daten.' }); } }
  if (req.method === 'PUT') {
    if (!REF_RE.test(ref)) return res.status(400).json({ error: 'Ungültige Referenznummer.' });
    if (!body || !STATUSES.includes(body.status)) return res.status(400).json({ error: `Status muss einer von: ${STATUSES.join(', ')} sein.` });
  }
  try {
    const redis = getRedis();
    const user = await accounts(redis).sessionUser(bearer(req));
    if (!user) return res.status(401).json({ error: 'Nicht angemeldet.' });
    const key = `funde:${user.uid}`;
    const now = Math.floor(Date.now() / 1000);

    if (req.method === 'PUT') {
      const raw = await redis.cmd('HGET', key, ref);
      if (!raw) return res.status(404).json({ error: 'Fund nicht gefunden (evtl. schon gelöscht).' });
      const f = JSON.parse(raw);
      f.status = body.status;
      f.statusAt = now;
      if (body.status === 'papierkorb') f.trashedAt = now; else delete f.trashedAt;
      await redis.cmd('HSET', key, ref, JSON.stringify(f));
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
module.exports.TRASH_TTL = TRASH_TTL;
