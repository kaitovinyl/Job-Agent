// BA-Abruf für den Benachrichtigungsdienst (serverseitig, ohne Umweg über /api/ba-jobs).
// Holt ALLE Seiten einer Suche. Schlägt eine Seite fehl, gilt die ganze Suche als fehlgeschlagen
// (sonst würden fehlende Stellen später fälschlich als „neu“ gemeldet).
const BA_API_BASE = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs';
const BA_API_KEY = 'jobboerse-jobsuche';
const PAGE_SIZE = 100;
const MAX_PAGES = 100;          // BA liefert höchstens 10.000 Treffer
const TIMEOUT_MS = 10000;
// Nur 0/1/7/14/28 wirken, andere Werte ignoriert die BA stillschweigend (live geprüft 11.12.26).
// 28 Tage: deckt Stellen ab, die verspätet auftauchen, und spart Seiten.
const DAYS = 28;

async function fetchPage(params, page, fetchImpl) {
  const qs = new URLSearchParams({ ...params, size: String(PAGE_SIZE), page: String(page) });
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {      // ein Wiederholungsversuch
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(`${BA_API_BASE}?${qs}`, {
        headers: { 'X-API-Key': BA_API_KEY, Accept: 'application/json' }, signal: ctrl.signal,
      });
      if (!r.ok) throw new Error(`BA antwortet mit ${r.status}`);
      const j = await r.json();
      if (!j || typeof j !== 'object') throw new Error('BA-Antwort unlesbar');
      return j;
    } catch (e) { lastErr = e; } finally { clearTimeout(t); }
  }
  throw lastErr;
}

// search: { query, location, radius, filters: { hideTemp, hideTraining, hideRecruiter } }
async function fetchAllForSearch(search, { fetchImpl = fetch, days = DAYS } = {}) {
  const params = { was: search.query, wo: search.location, umkreis: String(search.radius), veroeffentlichtseit: String(days) };
  if (search.filters && search.filters.hideTemp) params.zeitarbeit = 'false';
  if (search.filters && search.filters.hideTraining) params.angebotsart = '1';
  if (search.filters && search.filters.hideRecruiter) params.pav = 'false';   // private Arbeitsvermittlung (BA-Kennzeichen)
  const jobs = [];
  const seen = new Set();
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const j = await fetchPage(params, page, fetchImpl);
    total = Number(j.maxErgebnisse) || 0;
    const list = Array.isArray(j.ergebnisliste) ? j.ergebnisliste : [];
    for (const s of list) {
      if (!s || !s.referenznummer || seen.has(s.referenznummer)) continue;
      seen.add(s.referenznummer); jobs.push(s);
    }
    if (list.length < PAGE_SIZE || page * PAGE_SIZE >= total) break;
  }
  return { jobs, total, capped: total > MAX_PAGES * PAGE_SIZE };
}

// ---------- Detailabfrage einer Stelle (live geprüft 11.12.26: nur v4 antwortet, v3/v2 → 403) ----------
// Liefert u. a. den Anzeigentext und amtliche Kennzeichen für Zeitarbeit und private Arbeitsvermittlung.
const DETAIL_BASE = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v4/jobdetails/';
const DETAIL_TIMEOUT_MS = 8000;
const MAX_DESCRIPTION = 6000;   // Zeichen; längere Texte werden gekürzt (Speicherplatz)
const REF_RE = /^[A-Za-z0-9._-]{1,60}$/;   // BA-Referenznummern enthalten auch Punkte

async function fetchDetail(ref, { fetchImpl = fetch } = {}) {
  if (!REF_RE.test(String(ref))) { const e = new Error('Ungültige Referenznummer.'); e.status = 400; throw e; }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), DETAIL_TIMEOUT_MS);
  try {
    const r = await fetchImpl(DETAIL_BASE + encodeURIComponent(Buffer.from(String(ref)).toString('base64')), {
      headers: { 'X-API-Key': BA_API_KEY, Accept: 'application/json' }, signal: ctrl.signal,
    });
    if (r.status === 404) { const e = new Error('Stelle bei der BA nicht (mehr) vorhanden.'); e.status = 404; throw e; }
    if (!r.ok) { const e = new Error(`BA antwortet mit ${r.status}`); e.status = 502; throw e; }
    const j = await r.json();
    if (!j || typeof j !== 'object') { const e = new Error('BA-Antwort unlesbar'); e.status = 502; throw e; }
    return j;
  } catch (e) {
    if (!e.status) { e.status = 502; if (e.name === 'AbortError') e.message = 'BA antwortet nicht (Zeitüberschreitung)'; }
    throw e;
  } finally { clearTimeout(t); }
}

// Das Wichtigste aus der Detailantwort (nur Text, nie HTML ausgeben)
function detailInfo(d) {
  let text = typeof d.stellenangebotsBeschreibung === 'string' ? d.stellenangebotsBeschreibung.trim() : '';
  if (text.length > MAX_DESCRIPTION) text = text.slice(0, MAX_DESCRIPTION).trimEnd() + ' …';
  return { description: text, temp: d.istArbeitnehmerUeberlassung === true, agency: d.istPrivateArbeitsvermittlung === true };
}

module.exports = { fetchAllForSearch, fetchDetail, detailInfo, DAYS, PAGE_SIZE, MAX_PAGES, MAX_DESCRIPTION };
