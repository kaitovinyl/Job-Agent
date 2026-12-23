// Anfahrt vom Abfahrtsort zur Stelle: Auto (OSRM, OpenStreetMap, ohne Verkehrslage) und BVG (Fahrplanauskunft).
// Beide Dienste sind kostenlos und ohne Schlüssel, aber ohne Garantie: fällt einer aus, fehlt nur seine Angabe.
// BVG: höchstens 100 Anfragen pro Minute. OSRM: nur sparsam nutzen → alle Ziele in EINER Anfrage.
const { distanceKm } = require('../../filters.js');

const PT_HOST = 'https://v6.bvg.transport.rest';   // die VBB-Variante antwortete am 23.12.26 gar nicht → kein Ersatz
const CAR_HOST = 'https://router.project-osrm.org';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'job-agent-pwa/1.0' };
const TIMEOUT_MS = 8000;
const PT_TIMEOUT_MS = 6000;   // gemessen 23.12.26: 0,3–4,5 s
const PT_TRIES = 3;
const RETRY_MS = 400;
const LIMIT_WAIT_MS = 15000;    // Limit erreicht: Pause für alle Abfragen dieses Laufs (oder so lange, wie der Dienst verlangt)
const LIMIT_WAIT_MAX_MS = 30000;
const PT_PARALLEL = 4;
const PT_MAX_KM = 100;        // Luftlinie; weiter weg fragt niemand die BVG
const MAX_TARGETS = 10;       // je Anfrage aus der App

async function getJson(url, fetchImpl, timeout = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetchImpl(url, { headers: HEADERS, signal: ctrl.signal });
    if (!r.ok) {
      const e = new Error(`Antwort ${r.status}`); e.status = r.status;
      e.retryAfter = Number(r.headers && r.headers.get && r.headers.get('retry-after')) || 0;
      throw e;
    }
    return await r.json();
  } finally { clearTimeout(t); }
}
const wait = ms => new Promise(r => setTimeout(r, ms));
async function ptJson(path, fetchImpl) {   // einzelne Abfragen bleiben hängen, ein neuer Versuch geht meist sofort durch
  for (let n = 1; ; n++) {
    try { return await getJson(PT_HOST + path, fetchImpl, PT_TIMEOUT_MS); } catch (e) { if (n >= PT_TRIES || e.status === 429) throw e; }   // 429 = Limit: nie sofort nachfragen
    await wait(RETRY_MS);
  }
}

const validPoint = p => !!p && typeof p.lat === 'number' && typeof p.lon === 'number' && p.lat >= 47 && p.lat <= 55.2 && p.lon >= 5.5 && p.lon <= 15.5;   // Deutschland

// Adresse oder Haltestelle suchen → [{ label, lat, lon }]
async function findPlaces(q, { fetchImpl = fetch } = {}) {
  const list = await ptJson(`/locations?${new URLSearchParams({ query: q, results: '5', stops: 'true', addresses: 'true', poi: 'false', linesOfStops: 'false' })}`, fetchImpl);
  return (Array.isArray(list) ? list : []).map(x => {
    const g = x.location || x;
    return { label: String(x.address || x.name || '').slice(0, 120), lat: g.latitude, lon: g.longitude };
  }).filter(p => p.label && validPoint(p));
}

// Vergleichbarer Zeitpunkt für alle Stellen: Ankunft 8 Uhr am nächsten Dienstag oder Mittwoch ohne festen Feiertag
// (bewegliche Feiertage fallen nie auf Di/Mi). So hängt die Zeit nicht davon ab, wann man gerade schaut.
const FIXED_HOLIDAYS = ['01-01', '05-01', '10-03', '12-24', '12-25', '12-26', '12-31', '03-08'];
function referenceArrival(now = new Date()) {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const d = new Date(ymd + 'T12:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1); while (![2, 3].includes(d.getUTCDay()) || FIXED_HOLIDAYS.includes(d.toISOString().slice(5, 10)));
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).format(d));   // 12 Uhr UTC = 13 (Winter) / 14 (Sommer)
  return `${d.toISOString().slice(0, 10)}T08:00:00+0${hour - 12}:00`;
}

async function carTimes(from, targets, fetchImpl) {
  const pts = [from, ...targets].map(p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const j = await getJson(`${CAR_HOST}/table/v1/driving/${pts}?sources=0&annotations=duration,distance`, fetchImpl);
  return targets.map((_, i) => {
    const s = j.durations && j.durations[0] && j.durations[0][i + 1], m = j.distances && j.distances[0] && j.distances[0][i + 1];
    return typeof s === 'number' && typeof m === 'number' ? { min: Math.max(1, Math.round(s / 60)), km: Math.round(m / 100) / 10 } : null;
  });
}

async function ptTime(from, to, arrival, fetchImpl) {
  const qs = new URLSearchParams({ 'from.latitude': from.lat, 'from.longitude': from.lon, 'from.address': 'Start',
    'to.latitude': to.lat, 'to.longitude': to.lon, 'to.address': 'Ziel', arrival, results: '3', stopovers: 'false', remarks: 'false', language: 'de' });
  const j = await ptJson(`/journeys?${qs}`, fetchImpl);
  const mins = (j.journeys || []).map(x => {
    const l = x.legs || [], a = l[0], b = l.at(-1);
    // geplante Zeiten: Tür zu Tür inkl. Fußwege, ohne zufällige Verspätungen
    return a && b ? Math.round((Date.parse(b.plannedArrival || b.arrival) - Date.parse(a.plannedDeparture || a.departure)) / 60000) : NaN;
  }).filter(n => n >= 0);
  return mins.length ? { min: Math.max(1, Math.min(...mins)) } : null;
}

// targets: [{ ref, lat, lon, prec }] → Map ref -> { car, pt, prec }; carErr/ptErr = Dienst fiel aus (App bietet neuen Versuch an)
async function commutes(from, targets, { fetchImpl = fetch, now = new Date(), sleep = wait } = {}) {
  const out = new Map(targets.map(t => [t.ref, { car: null, pt: null, prec: t.prec || 'ort' }]));
  if (!targets.length) return out;
  const arrival = referenceArrival(now);
  const near = targets.filter(t => distanceKm(from, t) <= PT_MAX_KM);
  let next = 0, pause = null, stop = false;   // gemeinsame Pause bei 429; danach erneut 429 → Rest dieses Laufs auslassen
  await Promise.all([
    carTimes(from, targets, fetchImpl).then(l => l.forEach((c, i) => { out.get(targets[i].ref).car = c; })).catch(e => { console.warn('Auto-Fahrzeit:', e.message); for (const c of out.values()) c.carErr = true; }),
    ...Array.from({ length: Math.min(PT_PARALLEL, near.length) }, async () => {
      while (next < near.length) {
        const t = near[next++];
        for (let again = false; ; again = true) {
          await pause;
          if (stop) { out.get(t.ref).ptErr = true; break; }
          try { out.get(t.ref).pt = await ptTime(from, t, arrival, fetchImpl); break; } catch (e) {
            if (e.status === 429 && !again) { pause = pause || sleep(Math.min(LIMIT_WAIT_MAX_MS, Math.max(LIMIT_WAIT_MS, e.retryAfter * 1000))); continue; }
            if (e.status === 429) stop = true;
            console.warn('BVG-Fahrzeit:', e.message); out.get(t.ref).ptErr = true; break;
          }
        }
      }
    }),
  ]);
  return out;
}

const homeKey = uid => `home:${uid}`;
async function getHome(redis, uid) {
  try { const h = JSON.parse(await redis.cmd('GET', homeKey(uid))); return validPoint(h) ? h : null; } catch { return null; }
}

module.exports = { findPlaces, commutes, referenceArrival, validPoint, homeKey, getHome, MAX_TARGETS };
