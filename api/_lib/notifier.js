// Benachrichtigungsdienst: holt je Suche die BA-Stellen, filtert sie mit filters.js (wie die App),
// erkennt neue Stellen über die Merkliste, markiert Highlights, speichert Funde und schickt Telegram-Nachrichten.
//
// Schlüssel im Speicher (je Nutzer getrennt):
//   seen:<uid>:<sid>   Hash referenznummer -> zuletzt gesehen (Unix-Sek.); gelöscht 30 Tage nach dem letzten Auftauchen
//   base:<uid>:<sid>   Zeitpunkt des Ausgangsstands (Unix-Sek.); fehlt er oder sind die Kriterien neuer -> neuer Ausgangsstand
//   funde:<uid>        Hash referenznummer -> Fund (JSON); 60 Tage lang
//   fundidx:<uid>      Sorted Set (Fundzeit -> referenznummer), zum Aufräumen nach 60 Tagen
const { mapBAJobToLocalFormat, filterJobs, fundDetails, professionMismatch, commuteNear } = require('../../filters.js');   // dieselbe Datei wie in der App
const { escapeHtml } = require('./telegram');
const { DAYS, detailInfo } = require('./ba');

const DAY = 24 * 3600;
const SEEN_TTL = 30 * DAY;
const FUND_TTL = 60 * DAY;
const MAX_IN_MESSAGE = 10;
const MAX_DETAILS = 40;          // Anzeigentexte je Lauf und Person (je 1 BA-Anfrage); Rest lädt die App auf Antippen
const DETAIL_PARALLEL = 4;
const MAX_COMMUTES = 40;         // Anfahrten je Lauf und Person (BVG: höchstens 100 Anfragen pro Minute)
const HIGHLIGHT_MIN = 2;          // mindestens 2 von 3 Kriterien (Test, ggf. nachjustieren)
const TZ = 'Europe/Berlin';

const berlinDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); // YYYY-MM-DD
const berlinStamp = d => new Intl.DateTimeFormat('de-DE', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
const addDays = (ymd, n) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Wunschwort: Treffer am Wortanfang, Groß-/Kleinschreibung egal ("SPS" trifft "SPS-Programmierer", nicht "Ersps")
function wishMatches(words, texts) {
  const hay = texts.filter(Boolean).join(' \n ');
  return (words || []).filter(w => w && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(w)}`, 'iu').test(hay));
}

// Highlights: neu (heute/gestern erstveröffentlicht), nah (inneres Drittel des Umkreises), Wunschwort (Titel/Beruf).
// Ist die Anfahrt vom Abfahrtsort bekannt, tritt „kurze Anfahrt“ an die Stelle von „nah“ – sonst zählte Nähe doppelt.
function highlightsFor(raw, search, today, commute = null) {
  const h = [];
  const pub = typeof raw.datumErsteVeroeffentlichung === 'string' ? raw.datumErsteVeroeffentlichung.slice(0, 10) : '';
  if (pub && pub >= addDays(today, -1)) h.push('neu');
  if (commute && (commute.pt || commute.car)) { if (commuteNear(commute).any) h.push('anfahrt'); }
  else if (typeof raw.entfernung === 'number' && raw.entfernung <= search.radius / 3) h.push('nah');
  const words = wishMatches(search.wishWords, [raw.stellenangebotsTitel, raw.hauptberuf]);
  if (words.length) h.push('wunschwort');
  return { list: h, words, isHighlight: h.length >= HIGHLIGHT_MIN };
}

function stateFor(search) {
  const f = search.filters || {};
  return { query: search.query, location: search.location, radius: search.radius, contract: f.contract || 'egal',
    fullTime: f.fullTime !== false, partTime: f.partTime !== false, showShift: !!f.showShift, showNight: !!f.showShift,
    hideTemp: !!f.hideTemp, hideRecruiter: !!f.hideRecruiter, hideTraining: !!f.hideTraining, strictQuery: !!f.strictQuery,
    maxAgeDays: Number(f.maxAgeDays) || 0, excludeWords: Array.isArray(f.excludeWords) ? f.excludeWords : [] };
}

// Wendet dieselben Filter an wie die App. Liefert [{ raw, job }]
// now: Zeitpunkt des Laufs → „heute“ (Berliner Datum) für den Filter „Veröffentlicht“
function matchSearch(rawJobs, search, now = new Date()) {
  const pairs = rawJobs.map((raw, i) => ({ raw, job: mapBAJobToLocalFormat(raw, i) }));
  const kept = new Set(filterJobs(pairs.map(p => p.job), { ...stateFor(search), today: berlinDate(now) }));
  return pairs.filter(p => kept.has(p.job));
}

const HL_LABEL = { neu: 'neu', nah: 'nah', anfahrt: 'kurze Anfahrt', wunschwort: 'Wunschwort' };
// Sortierung innerhalb der Highlights: je kürzer der Weg, desto weiter oben (unbekannt/nur Ortsmitte ans Ende)
const commuteMin = c => (c && c.prec !== 'ort' ? (c.pt || c.car || { min: Infinity }).min : Infinity);
const byCommute = (a, b) => { const x = commuteMin(a.commute), y = commuteMin(b.commute); return x === y ? 0 : x - y; };
const commuteText = c => (c ? [c.car && `🚗 ${c.car.min} min (${String(c.car.km).replace('.', ',')} km)`, c.pt && `🚇 ${c.pt.min} min`].filter(Boolean).join(' · ') : '');

function buildMessage(search, funde, { appUrl, now, otherNames = {} }) {
  const sorted = [...funde].sort((a, b) => (b.hl - a.hl) || (a.hl ? byCommute(a, b) : 0) || String(b.publishedAt).localeCompare(String(a.publishedAt)));
  const shown = sorted.slice(0, MAX_IN_MESSAGE);
  const nHl = funde.filter(f => f.hl).length;
  const lines = [`🔔 <b>${escapeHtml(search.name)}</b>: ${funde.length} neue Stelle${funde.length === 1 ? '' : 'n'}` + (nHl ? ` (⭐ ${nHl} Highlight${nHl === 1 ? '' : 's'})` : ''), ''];
  for (const f of shown) {
    const way = commuteText(f.commute);   // mit Anfahrt entfällt die BA-Entfernung (die zählt ab Suchort)
    const km = !way && typeof f.distanceKm === 'number' ? ` · ${f.distanceKm} km` : '';
    lines.push(`${f.hl ? '⭐ ' : ''}<b><a href="${escapeHtml(f.link)}">${escapeHtml(String(f.title).slice(0, 120))}</a></b>`);
    lines.push(`${escapeHtml(String(f.company).slice(0, 80))} · ${escapeHtml(f.location)}${km}${f.pay ? ` · 💶 ${escapeHtml(tgPay(f.pay))}` : ''}`);
    if (way) lines.push(`${way}${f.commute.prec === 'strasse' ? '' : ' (Lage ungefähr)'}`);
    const extra = [];
    if (f.highlights.length) extra.push(f.highlights.map(h => HL_LABEL[h]).join(' · ') + (f.wishHits.length ? ` (${escapeHtml(f.wishHits.join(', '))})` : ''));
    if (otherNames[f.refnr]) extra.push(`auch in: ${escapeHtml(otherNames[f.refnr].join(', '))}`);
    if (extra.length) lines.push(`<i>${extra.join(' – ')}</i>`);
    lines.push('');
  }
  if (sorted.length > shown.length) lines.push(`+${sorted.length - shown.length} weitere`, '');
  if (appUrl) lines.push(`📱 Alle Funde in der App: ${escapeHtml(appUrl)}/#funde`);
  lines.push(`🕖 ${berlinStamp(now)}`);
  return lines.join('\n');
}

// Zeitraum der Ausgangsstand-Zählung: BA liefert 28 Tage, der Filter „Veröffentlicht“ grenzt ggf. weiter ein
const spanText = search => {
  const n = (search.filters && search.filters.maxAgeDays) || DAYS;
  return n === 1 ? 'von heute und gestern' : `der letzten ${n} Tage`;
};

function baselineMessage(search, count, changed) {
  const head = changed ? `🔄 <b>${escapeHtml(search.name)}</b>: Kriterien geändert, neuer Ausgangsstand gespeichert`
                       : `✅ <b>${escapeHtml(search.name)}</b>: Ausgangsstand gespeichert`;
  return `${head} (${count} passende Stelle${count === 1 ? '' : 'n'} ${spanText(search)}).\nAb jetzt melde ich nur neue Stellen.`;
}

// Telegram macht aus „/Std“ einen antippbaren Bot-Befehl → in Nachrichten „pro Std.“ statt „/Std.“
const tgPay = p => String(p).replace(/€\//g, '€ pro ');

// Lebenszeichen nach jedem Zeitplan-Lauf: still (ohne Ton), wenn nichts Neues; mit Ton, wenn etwas schiefging.
function quietStatusMessage(report, now) {
  const lines = [`✅ Automatischer Lauf ${berlinStamp(now)}: keine neuen Stellen.`];
  for (const r of report.searches) {
    if (r.status === 'pausiert') lines.push(`• ${escapeHtml(r.name)}: pausiert`);
    else lines.push(`• ${escapeHtml(r.name)}: ${r.loaded} geprüft, ${r.matched} passend`);
  }
  return lines.join('\n');
}
function errorStatusMessage(report, now) {
  return [`⚠️ Automatischer Lauf ${berlinStamp(now)}: Problem`, ...report.errors.map(e => `• ${escapeHtml(e)}`),
    'Ich versuche es beim nächsten Lauf erneut. Neue Stellen gehen dabei nicht verloren.'].join('\n');
}

// Ein Lauf für eine Person. dry=true: nichts speichern, nichts senden, nur Bericht.
async function runForUser({ redis, telegram, fetchBA, fetchDetail = null, home = null, fetchCommutes = null, statusMessage = false, user, searches, now = new Date(), dry = false, appUrl = '', sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const nowSec = Math.floor(now.getTime() / 1000);
  const today = berlinDate(now);
  const report = { uid: user.uid, dry, searches: [], messages: [], errors: [] };
  const fresh = [];   // { search, matched: [{raw, job, hl}] } für Suchen im Normalbetrieb

  for (const search of searches) {
    const r = { id: search.id, name: search.name };
    report.searches.push(r);
    if (!search.active) { r.status = 'pausiert'; continue; }
    let res;
    try { res = await fetchBA(search); } catch (e) {
      r.status = 'fehler'; r.error = `BA-Abruf fehlgeschlagen: ${e.message}`; report.errors.push(`${search.name}: ${r.error}`);
      continue;   // Merkliste unverändert lassen
    }
    const matched = matchSearch(res.jobs, search, now);
    const excluded = (search.filters && (search.filters.excludeWords || []).length)
      ? matchSearch(res.jobs, { ...search, filters: { ...search.filters, excludeWords: [] } }, now).length - matched.length : 0;
    Object.assign(r, { loaded: res.jobs.length, total: res.total, matched: matched.length, excluded, capped: res.capped });

    const baseAt = Number(await redis.cmd('GET', `base:${user.uid}:${search.id}`)) || 0;
    const criteriaAt = Math.floor(Date.parse(search.criteriaChangedAt || 0) / 1000) || 0;
    const seenKey = `seen:${user.uid}:${search.id}`;
    if (!baseAt || baseAt < criteriaAt) {
      r.status = 'ausgangsstand';
      const text = baselineMessage(search, matched.length, !!baseAt);
      report.messages.push({ search: search.name, text });
      if (!dry) {
        const cmds = [['DEL', seenKey]];
        if (matched.length) cmds.push(['HSET', seenKey, ...matched.flatMap(m => [m.raw.referenznummer, String(nowSec)])]);
        cmds.push(['SET', `base:${user.uid}:${search.id}`, String(nowSec)]);
        await redis.pipeline(cmds);
      }
      continue;
    }
    const seenFlat = await redis.cmd('HGETALL', seenKey) || [];
    const seen = new Map();
    for (let i = 0; i < seenFlat.length; i += 2) seen.set(seenFlat[i], Number(seenFlat[i + 1]));
    const newOnes = matched.filter(m => !seen.has(m.raw.referenznummer));
    r.status = 'ok'; r.new = newOnes.length;
    if (!dry) {
      const current = new Set(matched.map(m => m.raw.referenznummer));
      const stale = [...seen].filter(([ref, t]) => !current.has(ref) && t < nowSec - SEEN_TTL).map(([ref]) => ref);
      const cmds = [];
      if (matched.length) cmds.push(['HSET', seenKey, ...matched.flatMap(m => [m.raw.referenznummer, String(nowSec)])]);
      if (stale.length) cmds.push(['HDEL', seenKey, ...stale]);
      if (cmds.length) await redis.pipeline(cmds);
    }
    fresh.push({ search, newOnes });
  }

  // Eine Stelle, die zu mehreren Suchen passt, nur einmal melden (bei der ersten Suche, mit „auch in: …“)
  const allRefs = [...new Set(fresh.flatMap(f => f.newOnes.map(m => m.raw.referenznummer)))];
  const already = new Set();
  if (allRefs.length) {
    const got = await redis.cmd('HMGET', `funde:${user.uid}`, ...allRefs) || [];
    allRefs.forEach((ref, i) => { if (got[i]) already.add(ref); });   // früher schon gemeldet
  }
  const owner = new Map(), names = new Map();
  for (const { search, newOnes } of fresh) for (const m of newOnes) {
    const ref = m.raw.referenznummer;
    if (already.has(ref)) continue;
    if (!owner.has(ref)) { owner.set(ref, { search, m }); names.set(ref, []); } else names.get(ref).push(search.name);
  }
  // Anfahrt vor den Highlights berechnen; ein Ausfall der Routendienste darf den Lauf nie stoppen
  let ways = new Map();
  if (home && fetchCommutes) {
    const targets = [...owner].filter(([, { m }]) => m.job.geo).slice(0, MAX_COMMUTES).map(([ref, { m }]) => ({ ref, ...m.job.geo }));
    if (targets.length) try { ways = await fetchCommutes(home, targets); } catch { /* dann ohne Anfahrt */ }
  }
  const funde = [];
  const perSearch = new Map();
  for (const [ref, { search, m }] of owner) {
    const way = ways.get(ref);
    const commute = way && (way.car || way.pt) ? { ...way, from: `${home.lat},${home.lon}` } : null;
    const hl = highlightsFor(m.raw, search, today, commute);
    const allIds = [search.id, ...fresh.filter(f => f.search !== search && f.newOnes.some(x => x.raw.referenznummer === ref)).map(f => f.search.id)];
    const f = { refnr: ref, title: m.job.title, company: m.job.company, location: m.job.location,
      distanceKm: typeof m.raw.entfernung === 'number' ? m.raw.entfernung : null, publishedAt: m.job.publishedAt, link: m.job.sourceUrl,
      searchIds: allIds, searchNames: [search.name, ...names.get(ref)], highlights: hl.list, wishHits: hl.words, hl: hl.isHighlight,
      foundAt: nowSec, day: today, status: 'neu', ...fundDetails(m.raw, m.job.title, today), geo: m.job.geo, ...(commute ? { commute } : {}) };
    funde.push(f);
    if (!perSearch.has(search.id)) perSearch.set(search.id, { search, list: [] });
    perSearch.get(search.id).list.push(f);
  }
  const other = Object.fromEntries([...names].filter(([, n]) => n.length));
  for (const { search, list } of perSearch.values()) {
    report.messages.push({ search: search.name, text: buildMessage(search, list, { appUrl, now, otherNames: other }), count: list.length });
  }
  report.found = funde.length;
  report.highlights = funde.filter(f => f.hl).length;
  // Nur beim Zeitplan (statusMessage): Lebenszeichen, damit man sieht, dass der Bot läuft
  if (statusMessage && searches.some(s => s.active)) {
    // Lauf mit neuen Stellen: unten anhängen, welche Suchen nichts Neues hatten (sonst sieht man nicht, ob sie liefen)
    const lastNew = report.messages.filter(m => m.count).at(-1);
    if (lastNew) {
      const withNew = new Set(funde.flatMap(f => f.searchIds));
      const rest = report.searches.filter(r => (r.status === 'ok' && !withNew.has(r.id)) || r.status === 'pausiert')
        .map(r => r.status === 'pausiert' ? `• ${escapeHtml(r.name)}: pausiert` : `• ${escapeHtml(r.name)}: ${r.loaded} geprüft, ${r.matched} passend`);
      if (rest.length) lastNew.text += `\n\nOhne neue Stellen:\n${rest.join('\n')}`;
    }
    if (report.errors.length) report.messages.push({ text: errorStatusMessage(report, now), status: true });
    else if (!report.messages.length) report.messages.push({ text: quietStatusMessage(report, now), status: true, silent: true });
  }
  if (dry) return report;

  // Anzeigentext + amtliche Kennzeichen (Zeitarbeit, private Vermittlung) holen. Fehler sind kein Abbruchgrund:
  // dann fehlt nur der Text, die App lädt ihn auf Antippen nach.
  if (fetchDetail && funde.length) {
    const todo = funde.slice(0, MAX_DETAILS);
    let next = 0, failed = 0;
    await Promise.all(Array.from({ length: Math.min(DETAIL_PARALLEL, todo.length) }, async () => {
      while (next < todo.length) {
        const f = todo[next++];
        try { Object.assign(f, detailInfo(await fetchDetail(f.refnr))); } catch { failed++; }
      }
    }));
    report.details = { loaded: todo.length - failed, failed, skipped: funde.length - todo.length };
  }

  // Erst speichern, dann senden: bricht der Lauf ab, wird nichts doppelt gemeldet
  const cmds = [];
  if (funde.length) {
    cmds.push(['HSET', `funde:${user.uid}`, ...funde.flatMap(f => [f.refnr, JSON.stringify(f)])]);
    cmds.push(['ZADD', `fundidx:${user.uid}`, ...funde.flatMap(f => [String(f.foundAt), f.refnr])]);
  }
  const old = await redis.cmd('ZRANGEBYSCORE', `fundidx:${user.uid}`, '0', String(nowSec - FUND_TTL)) || [];
  if (old.length) cmds.push(['HDEL', `funde:${user.uid}`, ...old], ['ZREM', `fundidx:${user.uid}`, ...old]);
  if (cmds.length) await redis.pipeline(cmds);

  report.sent = 0;
  for (let i = 0; i < report.messages.length; i++) {
    if (i > 0) await sleep(1100);   // Telegram: höchstens ca. 1 Nachricht pro Sekunde je Chat
    try { await telegram.send(user.uid, report.messages[i].text, { silent: !!report.messages[i].silent }); report.sent++; } catch (e) {
      report.errors.push(`Telegram: ${e.message}`);
      if (e.code === 403) break;   // Bot blockiert -> weitere Versuche sinnlos
    }
  }
  return report;
}

module.exports = { MAX_DETAILS, fundDetails, professionMismatch, runForUser, buildMessage, highlightsFor, wishMatches, matchSearch, stateFor, berlinDate, HIGHLIGHT_MIN, MAX_IN_MESSAGE, SEEN_TTL, FUND_TTL };
