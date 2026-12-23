// Benachrichtigungslauf.
//   GET  /api/notify        Header "Authorization: Bearer <CRON_SECRET>" (so ruft Vercel Cron auf) -> alle Personen
//   POST /api/notify        Header "Authorization: Bearer <Sitzung>" -> nur die eigenen Suchen (Knopf in der App)
//   Zeitplan (vercel.json): 05:00 und 15:00 UTC = 6/16 Uhr Winter, 7/17 Uhr Sommer (Berlin), Start bis 59 Min. später
//   ?dry=1                  Probelauf: nichts speichern, nichts senden, nur Bericht mit Nachrichtentext
const { getRedis, getTelegram, getEnv } = require('./_lib/deps');
const { accounts, bearer, baseUrl, safeEqual } = require('./_lib/accounts');
const { denied, alertAdmin } = require('./_lib/guard');
const { searchStore } = require('./_lib/searches');
const { fetchAllForSearch, fetchDetail } = require('./_lib/ba');
const { runForUser } = require('./_lib/notifier');
const { commutes, getHome } = require('./_lib/anfahrt');

const USER_COOLDOWN = 60;     // Sekunden zwischen zwei Läufen aus der App
const LOCK_TTL = 290;         // ein Zeitplan-Lauf gleichzeitig (Funktion läuft max. 300 s)

let fetchBAOverride = null, fetchDetailOverride = null, commuteOverride = null;
// Tests: BA-Suche ersetzen; Detailabfrage nur, wenn ausdrücklich mitgegeben (sonst kein Netzzugriff)
function setFetchBAForTests(f, detail = null, ways = null) { fetchBAOverride = f; fetchDetailOverride = detail; commuteOverride = ways; }

// „Letzter automatischer Lauf“ je Person (zeigt die App an; ohne neue Stellen gibt es sonst kein Lebenszeichen)
const LASTRUN_TTL = 14 * 24 * 3600;
function saveLastRun(redis, uid, info) {
  return redis.cmd('SET', `lastrun:${uid}`, JSON.stringify({ at: Math.floor(Date.now() / 1000), ...info }), 'EX', String(LASTRUN_TTL));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const env = getEnv();
  const dry = req.query && (req.query.dry === '1' || req.query.dry === 'true');
  const token = bearer(req);
  const fetchBA = fetchBAOverride || (s => fetchAllForSearch(s));
  const fetchDet = fetchBAOverride ? fetchDetailOverride : (ref => fetchDetail(ref));
  const fetchCommutes = fetchBAOverride ? commuteOverride : commutes;
  // Link in den Nachrichten: feste Adresse der echten Seite (Vercel setzt VERCEL_PROJECT_PRODUCTION_URL selbst),
  // sonst die aufgerufene Adresse (Vorschau)
  const prodHost = env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL;
  const appUrl = (env.APP_URL || (prodHost ? `https://${prodHost}` : baseUrl(req))).replace(/\/+$/, '');

  try {
    const redis = getRedis();
    const acc = accounts(redis);
    const store = searchStore(redis);

    // Zeitplan: nur mit CRON_SECRET, nur GET
    if (req.method === 'GET') {
      if (!env.CRON_SECRET || !safeEqual(token || '', env.CRON_SECRET)) { await alertAdmin('secret', req); return res.status(401).json({ error: 'Nicht berechtigt.' }); }
      if (!dry && (await redis.cmd('SET', 'lock:notify', '1', 'NX', 'EX', String(LOCK_TTL))) !== 'OK') {
        return res.status(409).json({ error: 'Ein Lauf ist bereits aktiv.' });
      }
      const telegram = dry ? null : getTelegram();
      const uids = (await redis.cmd('SMEMBERS', 'users')) || [];
      const results = [];
      for (const uid of uids) {
        try {
          const user = await acc.getUser(uid);
          if (!user) continue;
          const r = await runForUser({ redis, telegram, fetchBA, fetchDetail: fetchDet, home: await getHome(redis, uid), fetchCommutes, statusMessage: true, user, searches: await store.list(uid), dry, appUrl });
          results.push({ uid, found: r.found, highlights: r.highlights, sent: r.sent, errors: r.errors, searches: r.searches });
          if (!dry) await saveLastRun(redis, uid, { found: r.found || 0, errors: (r.errors || []).length });
        } catch (e) {
          console.error('Lauf-Fehler', uid, e && e.message);
          results.push({ uid, errors: [String(e && e.message)] });
          if (!dry) await saveLastRun(redis, uid, { found: 0, errors: 1 }).catch(() => {});
        }
      }
      if (!dry) await redis.cmd('DEL', 'lock:notify');
      return res.status(200).json({ ok: true, dry, users: results.length, results });
    }

    // App: eigene Suchen, mit Sitzung
    const user = await acc.sessionUser(token);
    if (!user) return denied(req, res);
    if ((await redis.cmd('SET', `rl:notify:${user.uid}`, '1', 'NX', 'EX', String(USER_COOLDOWN))) !== 'OK') {
      return res.status(429).json({ error: 'Bitte eine Minute warten, dann erneut prüfen.' });
    }
    const telegram = dry ? null : getTelegram();
    const report = await runForUser({ redis, telegram, fetchBA, fetchDetail: fetchDet, home: await getHome(redis, user.uid), fetchCommutes, user, searches: await store.list(user.uid), dry, appUrl });
    return res.status(200).json(report);
  } catch (err) {
    console.error('Benachrichtigung-Fehler:', err && err.message);
    return res.status(503).json({ error: 'Lauf derzeit nicht möglich (Speicher oder Bot nicht erreichbar).' });
  }
};
module.exports.setFetchBAForTests = setFetchBAForTests;
