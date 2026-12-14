// filters.js – gemeinsame Logik für die App (Browser) und den Benachrichtigungsdienst (Server).
// Enthält: Umwandlung einer BA-Stelle ins App-Format und die Filterlogik.
// Im Browser verfügbar als window.JobFilters, in Node per require('./filters.js').
// ACHTUNG: Verhalten ist durch tests/fixtures/filter-golden.json abgesichert (Vergleichstest).
(function (root) {
  'use strict';

  // Wandelt ein BA-Stellenangebot in unser vorhandenes Job-Datenformat um.
  // Alle Felder, die die BA-API nicht liefert, werden bewusst auf
  // 'unknown' bzw. auf "nicht ausblendend" gesetzt, damit die
  // Filterlogik solche Jobs NIE automatisch versteckt.
  const berlinToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  function mapBAJobToLocalFormat(s, index) {
    const lok         = Array.isArray(s.stellenlokationen) ? s.stellenlokationen[0] : s.stellenlokationen;
    const ort         = (lok && lok.adresse && lok.adresse.ort) || (lok && lok.ort) || 'Ort unbekannt';
    const entfernung   = (typeof s.entfernung === 'number') ? s.entfernung : 0;
    const extUrl       = (typeof s.externeURL === 'string' && /^https?:\/\//i.test(s.externeURL)) ? s.externeURL : null;
    const link         = extUrl || (s.referenznummer ? `https://www.arbeitsagentur.de/jobsuche/jobdetail/${s.referenznummer}` : 'https://www.arbeitsagentur.de/jobsuche/');
    const empTypes = [];
    if (s.arbeitszeitVollzeit === true) empTypes.push('full_time');
    if (s.arbeitszeitTeilzeitVormittag === true || s.arbeitszeitTeilzeitNachmittag === true ||
        s.arbeitszeitTeilzeitAbend === true || s.arbeitszeitTeilzeitFlexibel === true) empTypes.push('part_time');
    if (empTypes.length === 0) empTypes.push('full_time', 'part_time');

    return {
      id: `ba-${s.referenznummer || index}`,
      emoji: '🏢',
      title: s.stellenangebotsTitel || s.hauptberuf || 'Stellenbezeichnung unbekannt',
      profession: s.hauptberuf || '',   // Beruf laut BA (für Ausschlusswörter)
      details: fundDetails(s, s.stellenangebotsTitel || s.hauptberuf || 'Stellenbezeichnung unbekannt', berlinToday()),   // Lohn, Vertrag, Arbeitszeit, Eintritt (Karten)
      company: s.firma || 'Arbeitgeber unbekannt',
      location: ort,
      distanceKm: entfernung,
      publishedAt: s.datumErsteVeroeffentlichung || 'unbekannt',
      source: 'Bundesagentur für Arbeit',
      sourceUrl: link,
      description: s.hauptberuf
        ? `Beruf laut BA-Jobsuche: ${s.hauptberuf}`
        : 'Keine weiteren Angaben von der BA-Jobsuche verfügbar.',
      contractType: s.vertragsdauer === 'UNBEFRISTET' ? 'permanent' : (s.vertragsdauer === 'BEFRISTET' ? 'fixed_term' : 'unknown'),
      employmentTypes: empTypes,
      // Nur Kennzeichnung (Heuristik nach Firmenname) – blendet NICHT aus.
      // Ausblenden erfolgt serverseitig über zeitarbeit=false (siehe fetchBAJobs).
      fromBA: true,            // Ort/Umkreis wurde bereits von der BA geprüft
      tempIsHeuristic: true,
      isTemporaryWork: /(personal|personaldienstleistung|personalservice|zeitarbeit|leiharbeit|randstad|adecco|walter-fach-kraft|manpower|dekra)/i.test(s.firma || ''),
      isRecruiter: /(personalberatung|personalvermittlung|personalvermittler|arbeitsvermittlung|arbeitsvermittler|recruiting|recruitment|headhunter|headhunting|executive search|hays|michael page|page personnel|robert half|amadeus fire|kienbaum)/i.test(s.firma || ''),
      isTrainingOrInternship: s.stellenangebotsart === 'AUSBILDUNG' || s.stellenangebotsart === 'PRAKTIKUM_TRAINEE',
      shiftWork: s.arbeitszeitSchichtNachtWochenende === true ? 'required' : (s.arbeitszeitSchichtNachtWochenende === false ? 'not_required' : 'unknown'),
      nightWeekendWork: s.arbeitszeitSchichtNachtWochenende === true ? 'required' : (s.arbeitszeitSchichtNachtWochenende === false ? 'not_required' : 'unknown'),
    };
  }

  // ---------- Zusatzinfos für die Fundkarte (schnelle Entscheidung) ----------
  const num = v => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null);
  const fmtMoney = v => v.toLocaleString('de-DE', { minimumFractionDigits: v < 100 && v % 1 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 });
  const PAY_UNIT = { STUNDENLOHN: '€/Std.', MONATSGEHALT: '€/Monat', JAHRESGEHALT: '€/Jahr' };
  function payText(raw) {
    const unit = PAY_UNIT[raw.verguetungsangabe] || '€';
    const von = num(raw.gehaltsspanneVon), bis = num(raw.gehaltsspanneBis), fest = num(raw.festgehalt);
    if (von && bis && bis !== von) return `${fmtMoney(von)}–${fmtMoney(bis)} ${unit}`;
    if (von || fest) return `${fmtMoney(von || fest)} ${unit}`;
    return null;
  }
  function contractText(raw) {
    if (raw.vertragsdauer === 'UNBEFRISTET') return 'unbefristet';
    if (raw.vertragsdauer === 'BEFRISTET') return num(raw.befristungInMonaten) ? `befristet ${raw.befristungInMonaten} Mon.` : 'befristet';
    return 'Vertrag k. A.';
  }
  function workTimeText(raw) {
    const voll = raw.arbeitszeitVollzeit === true;
    const teil = ['arbeitszeitTeilzeitVormittag', 'arbeitszeitTeilzeitNachmittag', 'arbeitszeitTeilzeitAbend', 'arbeitszeitTeilzeitFlexibel'].some(k => raw[k] === true);
    return voll && teil ? 'Voll-/Teilzeit' : voll ? 'Vollzeit' : teil ? 'Teilzeit' : null;
  }
  function startText(raw, today) {
    const von = raw.eintrittszeitraum && typeof raw.eintrittszeitraum.von === 'string' ? raw.eintrittszeitraum.von.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(von)) return null;
    if (von <= today) return 'ab sofort';
    const [y, m, d] = von.split('-');
    return `ab ${d}.${m}.${y === today.slice(0, 4) ? '' : y}`;
  }
  // Passt der Beruf laut BA zum Titel? (gemeinsamer Wortstamm ab 5 Buchstaben). Nur ein Hinweis, kein Filter.
  const STOP = new Set(['mitarbeiter', 'fachkraft', 'helfer', 'gesucht', 'bereich', 'service', 'super', 'team', 'gmbh', 'teilzeit', 'vollzeit']);
  const fold = t => String(t || '').toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss');
  const stems = t => fold(t).split(/[^a-z]+/).filter(w => w.length >= 4 && !STOP.has(w));
  function professionMismatch(title, profession) {
    const a = stems(title), b = stems(profession);
    if (!a.length || !b.length) return false;
    const pre = (x, y) => { let i = 0; while (i < x.length && x[i] === y[i]) i++; return i; };
    const suf = (x, y) => pre([...x].reverse().join(''), [...y].reverse().join(''));
    // verwandt: enthalten, gleicher Anfang (≥ 6, „Elektro…“) oder gleiches Ende (≥ 8, „…mechaniker“)
    return !a.some(x => b.some(y => x.includes(y) || y.includes(x) || pre(x, y) >= 6 || suf(x, y) >= 8));
  }
  function fundDetails(raw, title, today) {
    return { pay: payText(raw), contract: contractText(raw), workTime: workTimeText(raw), start: startText(raw, today),
      profession: raw.hauptberuf || null, professionMismatch: professionMismatch(title, raw.hauptberuf) };
  }

  // ---------- Ausschlusswörter ----------
  // Ganze Wörter, Groß-/Kleinschreibung egal; "Lager*" trifft auch "Lagerist". Geprüft in Titel, Firma, Beruf laut BA
  // (die BA liefert keinen Anzeigentext). Steht direkt davor kein/keine/ohne/nicht (z. B. "– keine Zeitarbeit"),
  // zählt der Treffer nicht.
  const NEGATION = /(?:^|[^\p{L}\p{N}])(?:kein|keine|keinen|keinem|keiner|keines|ohne|nicht)[\s\-–—:]*$/iu;
  const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function parseWords(v) {
    const list = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(',') : []);
    return list.map(w => String(w).trim().replace(/\s+/g, ' ')).filter(w => w && w !== '*');
  }
  // Alle Fundstellen der Wörter in einem Text: [{ start, end, word, negated }], sortiert, ohne Überlappung.
  // negated = „kein/ohne/nicht …“ steht direkt davor → zählt nicht als Ausschluss (wird nur anders markiert).
  function excludeMatches(text, words) {
    const t = typeof text === 'string' ? text : '';
    const out = [];
    for (const w of words) {
      const prefix = w.endsWith('*');
      const stem = prefix ? w.slice(0, -1).trim() : w;
      if (!stem) continue;
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escRe(stem)}${prefix ? '[\\p{L}\\p{N}]*' : ''})${prefix ? '' : '(?=$|[^\\p{L}\\p{N}])'}`, 'giu');
      let m;
      while ((m = re.exec(t))) {
        const start = m.index + m[1].length, end = start + m[2].length;
        out.push({ start, end, word: w, negated: NEGATION.test(t.slice(0, start)) });
        if (re.lastIndex === m.index) re.lastIndex++;
      }
    }
    out.sort((a, b) => a.start - b.start || b.end - a.end);
    return out.filter((x, i, a) => !a.slice(0, i).some(y => x.start < y.end));
  }
  // Liefert das erste passende Ausschlusswort oder null (Reihenfolge der Wörter zählt)
  function excludeHit(job, words) {
    const texts = [job.title, job.company, job.profession].filter(t => typeof t === 'string' && t);
    for (const w of words) {
      for (const t of texts) if (excludeMatches(t, [w]).some(x => !x.negated)) return w;
    }
    return null;
  }

  function filterJobs(jobs, state) {
    const excl    = parseWords(state.excludeWords);
    const q       = state.query.trim().toLowerCase();
    const locQ    = state.location.trim().toLowerCase();
    const hasLoc  = locQ.length > 0;

    return jobs.filter(job => {

      // — Suchbegriff: Titel, Firma, Beschreibung (Groß-/Kleinschreibung egal) —
      //   BA-Jobs: nur mit 'Suchwort streng prüfen'; Testdaten werden immer geprüft.
      if (q && (state.strictQuery || !job.fromBA) &&
          ![job.title, job.company, job.description].some(f => f.toLowerCase().includes(q))) {
        return false;
      }

      // — Ort: Nur filtern wenn das Ortsfeld nicht leer ist —
      //   BA-Jobs: nicht lokal prüfen, die BA hat den Umkreis schon berücksichtigt (z. B. Gilching bei München).
      if (hasLoc && !job.fromBA && !job.location.toLowerCase().includes(locQ)) {
        return false;
      }

      // — Radius: Nur anwenden wenn Ort eingegeben, sonst Demo zeigt alle —
      if (hasLoc && job.distanceKm > state.radius) {
        return false;
      }

      // — Vertragsart —
      //   'Nur unbefristet': nur eindeutig befristete ausblenden; 'unknown' (KEINE_ANGABE) bleibt sichtbar.
      if (state.contract === 'permanent'  && job.contractType === 'fixed_term') return false;
      if (state.contract === 'fixed_term' && job.contractType !== 'fixed_term') return false;

      // — Arbeitszeit: Mind. eine gewählte Zeit muss passen —
      //   Beide deaktiviert → Warnung, kein Ergebnis (wird in renderResults behandelt)
      if (!state.fullTime && !state.partTime) return false;
      const wantedTimes = [];
      if (state.fullTime) wantedTimes.push('full_time');
      if (state.partTime) wantedTimes.push('part_time');
      if (!wantedTimes.some(t => job.employmentTypes.includes(t))) return false;

      // — Arbeitsbedingungen —
      //   showXxx = false (Toggle AUS, Standard):
      //     Nur Jobs ausblenden, bei denen die Bedingung 'required' ist.
      //     Jobs mit 'not_required' oder 'unknown' bleiben IMMER sichtbar.
      if (!state.showShift  && job.shiftWork         === 'required') return false;
      if (!state.showNight  && job.nightWeekendWork   === 'required') return false;

      // — Stellenart ausblenden —
      // BA-Jobs: Zeitarbeit wird serverseitig gefiltert; Namens-Heuristik blendet nie aus.
      if (state.hideTemp      && job.isTemporaryWork && !job.tempIsHeuristic) return false;
      if (state.hideRecruiter && job.isRecruiter)           return false;
      if (state.hideTraining  && job.isTrainingOrInternship) return false;

      // — Ausschlusswörter —
      if (excl.length && excludeHit(job, excl)) return false;

      return true;
    });
  }

  const api = { mapBAJobToLocalFormat, filterJobs, excludeHit, excludeMatches, parseWords, fundDetails, professionMismatch };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
