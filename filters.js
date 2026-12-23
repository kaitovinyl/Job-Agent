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
  // Lage der Stelle: { lat, lon, prec }. prec = wie genau die BA den Ort kennt: 'strasse' | 'plz' | 'ort' (nur Ortsmitte)
  function geoOf(s) {
    const lok = Array.isArray(s.stellenlokationen) ? s.stellenlokationen[0] : s.stellenlokationen;
    if (!lok || typeof lok.breite !== 'number' || typeof lok.laenge !== 'number' || !lok.breite || !lok.laenge) return null;
    const a = lok.adresse || {};
    return { lat: lok.breite, lon: lok.laenge, prec: a.strasse ? 'strasse' : a.plz ? 'plz' : 'ort' };
  }
  function distanceKm(a, b) {   // Luftlinie
    const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  // „Kurze Anfahrt“ (Highlight): BVG oder Auto unter der Grenze. Auto strenger, weil ohne Stau und Parkplatzsuche gerechnet.
  // Kennt die BA nur den Ort (Mitte von Berlin), ist die Zeit Zufall → zählt nicht.
  const NEAR_PT_MIN = 35, NEAR_CAR_MIN = 15;
  function commuteNear(c) {
    const ok = !!c && c.prec !== 'ort';
    const pt = ok && !!c.pt && c.pt.min <= NEAR_PT_MIN, car = ok && !!c.car && c.car.min <= NEAR_CAR_MIN;
    return { pt, car, any: pt || car };
  }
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
      geo: geoOf(s),           // für die Anfahrt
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

  // Alter in Kalendertagen (Berliner Datum): heute = 0, gestern = 1. Kein ISO-Datum → null.
  function ageDays(published, today = berlinToday()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(published || ''));
    const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(today || ''));
    if (!m || !t) return null;
    return Math.round((Date.UTC(t[1], t[2] - 1, t[3]) - Date.UTC(m[1], m[2] - 1, m[3])) / 86400000);
  }
  // Kleinster BA-Wert für „veröffentlicht seit“ (1, 7, 14, 28 Tage), der n Tage abdeckt; 0 → kein Parameter.
  const baDaysFor = n => (n > 0 ? [1, 7, 14, 28].find(d => d >= n) || 28 : 0);
  const AGE_OPTIONS = [0, 14, 7, 3, 1];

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

      // — Alter: nur Stellen, die höchstens maxAgeDays Kalendertage alt sind (0 = alle).
      //   Unbekanntes Datum → bleibt sichtbar (lieber zeigen als still verlieren).
      if (state.maxAgeDays > 0) {
        const a = ageDays(job.publishedAt, state.today);
        if (a !== null && a > state.maxAgeDays) return false;
      }

      // — Ausschlusswörter —
      if (excl.length && excludeHit(job, excl)) return false;

      return true;
    });
  }

  // ---------- Anzeigentext aufbereiten (nur Darstellung, ändert keine Filterung) ----------
  // Zerlegt den (bereits von Markdown befreiten) Text in Abschnitte. Erkannt werden typische Überschriften
  // („Ihre Aufgaben“, „Dein Profil“, „Wir bieten“ …) und Aufzählungen. Unbekannter Aufbau → ein Abschnitt „text“.
  const DESC_KINDS = [   // Reihenfolge = Prüfreihenfolge (spezielle zuerst)
    ['angebot',   /wir bieten|unser angebot|vorteil|benefits|we offer|darauf (kannst|können|dürfen)|freu(e|t|en)? (dich|sie|euch) auf|\bbieten\b|erwartet (dich|sie|euch) bei uns|bei uns erwartet|gute gründe|unsere leistungen|zusatzleistung|warum (wir|du|sie|uns)|(deine|ihre|unsere) perspektive|das bekommst du|wir schätzen|vergütung|gehalt|work-life|weiterentwicklung|entwicklungsmöglich/],
    ['aufgaben',  /aufgabe|tätigkeit|responsibilit|your role|tasks|was (dich|sie|euch) erwartet|(deine|ihre) rolle|stellenbeschreibung|(dein|ihr) job|was du (tust|machst)|das (machst|tust) du|deine mission/],
    ['profil',    /profil|anforderung|requirement|qualifikation|qualification|mitbring|bring(st|en|t)? (du |sie |ihr )?mit|voraussetzung|erwarten wir|was wir (von (dir|ihnen) )?erwarten|wünschen wir uns|du bringst|sie bringen|kenntnisse|zeichnet (dich|sie) aus|wen wir suchen|was du (kannst|hast)|das solltest du|ist uns wichtig|(dein|ihr) können|überzeugst du|überzeugen sie/],
    ['bewerbung', /bewerb|kontakt|ansprechp|interesse|so geht|noch fragen|klingt gut|neugierig|haben wir (dich|sie|dein|ihr)/],
    ['firma',     /über uns|wer wir sind|unternehmen|über die|über das|beschreibung|wir sind|wir über uns|arbeitgeber|unser team|das sind wir/],
  ];
  const BULLET = /^(?:[-–—•*·▪●◦■□✓✔✅►▶➤➔→+]|\d{1,2}[.)])\s+/;
  const APPLY_LINE = /^(haben wir|interesse|wir freuen uns|freuen wir uns|bewirb|bewerben sie|sende|senden sie|schick|ihre bewerbung|deine bewerbung|jetzt bewerben|bei fragen|fragen\?|für fragen|ansprechpartner|ihr ansprechpartner|dein ansprechpartner)/i;
  const APPLY_ANY = /bewerben sie sich|bewirb dich|freuen uns auf (ihre|deine|eure) bewerbung|senden sie (uns )?ihre|schick(e|t)? uns (deine|eure)|ihre aussagekräftige bewerbung|deine aussagekräftige bewerbung/i;
  const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
  // Zeilen des Anzeigentexts als { text, head, gap }:
  //  head = Zeile war als Überschrift ausgezeichnet (Markdown „### …“ oder ganz fett „**…**“) – starkes Signal
  //  gap  = hier beginnt eine neue Aufzählung (nur bei „•A•B“-Zeilen: neue Zeile bzw. zwei Leerzeichen vor „•“)
  // Aufbereitet wird: Markdown-Reste, „nbsp;“, Aufzählungszeichen allein in einer Zeile („*“, darunter der Punkt),
  // und „•A•B•C“ in einer Zeile (so liefern manche Autohäuser ihre Listen) → einzelne Punkte.
  const LONE_BULLET = /^[-–—•*·▪●◦■□✓✔✅►▶➤➔→+]$/;
  function descRows(text) {
    const rows = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const r0 = raw.replace(/&?nbsp;/g, ' ').replace(/&?amp;/g, '&');
      const head = /^\s{0,3}#{1,6}\s+\S/.test(r0) || /^\s*\*\*[^*]+\*\*\s*:?\s*$/.test(r0);
      const l = r0.replace(/\*\*|__/g, '').replace(/^\s{0,3}#{1,6}\s+/, '').trim();
      if (!l) continue;
      const prev = rows[rows.length - 1];
      if (prev && LONE_BULLET.test(prev.text) && !LONE_BULLET.test(l)) { prev.text = '- ' + l; continue; }
      const dots = (l.match(/•/g) || []).length;
      if (!head && (dots >= 2 || /^•/.test(l))) {
        const parts = l.split(/\s*•\s*/);
        if (parts[0].trim()) rows.push({ text: parts[0].trim(), head: false, gap: false });
        // zwei Leerzeichen vor „•“ trennen bei manchen Anzeigen zwei Listen („…Arbeitsweise  •Dynamisches …“)
        const chunks = l.slice(parts[0].length).split(/\s{2,}(?=•)/);
        chunks.forEach((c, ci) => c.split(/\s*•\s*/).filter(x => x.trim()).forEach((x, xi) =>
          rows.push({ text: '• ' + x.trim(), head: false, gap: xi === 0 && (ci > 0 || dots >= 3) })));
      } else rows.push({ text: l, head, gap: false });
    }
    return rows.filter(r => !LONE_BULLET.test(r.text));
  }
  const descLines = text => descRows(text).map(r => r.text);
  // Keine Überschriften: Stellentitel („… (m/w/d)“) und BA-Metadaten
  const NOT_HEADING = /\(\s*[mwdfi]\s*\/|\b[mwd]\/[mwd]\/[mwd]\b|tätigkeits-?id|tätigkeitskategorie|tätigkeitsinfo|kennziffer|referenznummer/i;
  function headingKind(line, strong = false) {
    const l = line.toLowerCase().replace(/[:!?.]+$/, '').trim();
    const words = l.split(/\s+/).filter(w => /[\wäöüß]/.test(w)).length;   // „-“ zählt nicht als Wort
    if (!l || NOT_HEADING.test(line) || line.length > (strong ? 90 : 70) || words > (strong ? 12 : 9)) return null;
    let kind = null;
    for (const [k, re] of DESC_KINDS) if (re.test(l)) { kind = k; break; }
    // Ganze Sätze sind keine Überschrift („Du verfügst über Deutschkenntnisse …“) – außer beim Bewerbungsteil
    // oder wenn die Zeile ausdrücklich als Überschrift ausgezeichnet ist
    if (kind && !strong && kind !== 'bewerbung' && !line.includes(':') && (words > 6 || (/[.!]$/.test(line) && words > 3))) return null;
    if (kind) return kind;
    if (strong) return words <= 6 && !/\d|www\.|@|\b(gmbh|ag|kg|se|e\.v)\b/i.test(line) ? 'sonst' : null;
    return /:\s*$/.test(line) && line.length <= 50 && !/\d/.test(line) ? 'sonst' : null;
  }
  // Aufzählungen ohne Überschrift: Punkt für Punkt am Inhalt einordnen (nur wenn die Anzeige gar keine
  // Abschnittsüberschriften hat). Starke Wörter zählen dreifach. Ergebnis wird als „vermutet“ gekennzeichnet.
  const GUESS = {
    profil:   [/ausbildung|abschluss|abgeschlossen|studium|erfahrung|kenntnis|führerschein|fahrerlaubnis|wünschenswert|von vorteil|idealerweise|qualifikation|einsatzfähig/,
               /wissen|teamf|zuverlässig|arbeitsweise|engagement|bereitschaft|deutsch|englisch|sprach|motivat|belastbar|flexib|sorgfält|gewissenhaft|selbstständiges arbeiten|freude an|spaß an|verständnis|kommunikationsstärk|orientierung|lernbereit/],
    angebot:  [/urlaub|vergütung|gehalt|bezahlung|entlohnung|zuschuss|altersvorsorge|benefit|rabatt|prämie|tarif|dienstrad|jobrad|leasing/,
               /weiterbildung|fortbildung|schulung|betriebliche|unbefristet|bonus|kantine|parkpl|arbeitsplatz|arbeitszeit|gleitzeit|work-life|familiär|betriebsklima|kolleg|unternehmen|portfolio|karriere|entwicklungsmöglich|perspektive|einarbeitung|ausstattung|fitness|gesundheit|ticket|team/],
    aufgaben: [/durchführung|reparatur|wartung|instandsetzung|instandhaltung|montage|diagnose|fehlersuche|inspektion/,
               /ausführ|prüfung|prüfen|dokumentation|fehler|betreuung|bearbeit|unterstützung|einbau|austausch|umrüst|nachrüst|beurteilung|bedienung|kontrolle|pflege|erstellung|planung|koordination|beratung|annahme|übernahme|zuständig|verantwortlich für/],
  };
  function guessItem(text) {
    const t = text.toLowerCase();
    if (GUESS.profil[0].test(t)) return 'profil';   // Ausbildung, Erfahrung, Kenntnisse … sind fast immer Anforderungen
    const sc = Object.entries(GUESS).map(([k, [strong, weak]]) => [k, (t.match(new RegExp(strong.source, 'g')) || []).length * 3 + (t.match(new RegExp(weak.source, 'g')) || []).length]);
    sc.sort((a, b) => b[1] - a[1]);
    return sc[0][1] > 0 && sc[0][1] > sc[1][1] ? sc[0][0] : null;
  }
  function guessSections(sections) {
    const out = [];
    let guessed = 0, total = 0;
    for (const x of sections) {
      if (x.kind !== 'intro' && x.kind !== 'sonst') { out.push(x); continue; }
      let cur = { ...x, blocks: [] };
      for (const b of x.blocks) {
        if (b.type !== 'list' || b.items.length < 2) { cur.blocks.push(b); continue; }
        // Punkte einordnen; Unklare übernehmen die Einordnung davor (am Anfang: danach)
        const ks = b.items.map(guessItem);
        total += ks.length; guessed += ks.filter(Boolean).length;
        for (let i = 0; i < ks.length; i++) if (!ks[i]) ks[i] = ks[i - 1] || ks.slice(i + 1).find(Boolean) || null;
        // Einzelne Ausreißer („Top motivierte Kollegen“ zwischen den Vorteilen) gehören zum Block davor
        for (let i = 1; i < ks.length; i++) if (ks[i] !== ks[i - 1] && ks[i + 1] !== ks[i]) ks[i] = ks[i - 1];
        let i = 0;
        while (i < ks.length) {
          let j = i; while (j < ks.length && ks[j] === ks[i]) j++;
          const items = b.items.slice(i, j);
          if (ks[i] && ks[i] !== cur.kind) {
            if (cur.blocks.length) out.push(cur);
            cur = { kind: ks[i], title: '', blocks: [{ type: 'list', items }], guess: true };
          } else {
            const last = cur.blocks[cur.blocks.length - 1];
            if (last && last.type === 'list' && i > 0) last.items.push(...items); else cur.blocks.push({ type: 'list', items });
          }
          i = j;
        }
      }
      if (cur.blocks.length) out.push(cur);
    }
    const found = new Set(out.filter(x => x.guess).map(x => x.kind));
    // nur übernehmen, wenn klar genug: mind. 3 Punkte eingeordnet, mind. die Hälfte, und mind. 2 verschiedene Abschnitte
    return guessed >= 3 && guessed * 2 >= total && found.size >= 2 ? out : null;
  }
  function structureDesc(text) {
    const rows = descRows(text);
    const sections = [];
    let cur = { kind: 'intro', title: '', blocks: [] };
    const push = () => { if (cur.blocks.length) sections.push(cur); };
    for (const { text: line, head, gap } of rows) {
      const bullet = BULLET.test(line);
      const kind = bullet ? null : headingKind(line, head);
      // ausgezeichnete Zwischenüberschrift ohne eigenes Thema („Geld & Finanzen“ unter „Benefits“) bleibt im Abschnitt
      if (kind === 'sonst' && head && cur.kind !== 'intro' && !headingKind(line)) { cur.blocks.push({ type: 'sub', text: line.replace(/[:\s]+$/, '') }); continue; }
      if (kind) {
        push();
        // „Gehalt: 52.000 € …“ – Überschrift mit Inhalt in derselben Zeile: Zeile bleibt vollständig als Text erhalten
        const kv = line.match(/^([^:]+):\s*\S/);
        cur = { kind, title: (kv ? kv[1] : line).replace(/[:\s]+$/, '').trim(), blocks: kv ? [{ type: 'p', text: line }] : [], kv: !!kv };
        continue;
      }
      if (!bullet && cur.kind !== 'bewerbung' && (APPLY_LINE.test(line) || APPLY_ANY.test(line) || (EMAIL.test(line) && cur.kind !== 'intro'))) {
        push(); cur = { kind: 'bewerbung', title: '', blocks: [] };
      }
      if (bullet) {
        const item = line.replace(BULLET, '').trim();
        const last = cur.blocks[cur.blocks.length - 1];
        if (last && last.type === 'list' && !gap) last.items.push(item); else cur.blocks.push({ type: 'list', items: [item] });
      } else cur.blocks.push({ type: 'p', text: line });
    }
    push();
    const main = sections.some(x => /^(aufgaben|profil|angebot)$/.test(x.kind));
    if (main) return { structured: true, sections };
    const guessed = guessSections(sections);
    if (guessed) return { structured: true, guessed: true, sections: guessed };
    // Ohne erkennbare Hauptabschnitte: Text bleibt vorn (er kann die Aufgaben enthalten), nur Bewerbung/Unternehmen
    // mit eigener Überschrift kommen nach hinten.
    const out = [];
    for (const x of sections) {
      const back = x.kind === 'bewerbung' || (x.kind === 'firma' && x.title);
      const kind = back ? x.kind : 'text';
      const blocks = (!back && x.title && !x.kv ? [{ type: 'p', text: x.title }] : []).concat(x.blocks);
      const last = out[out.length - 1];
      if (last && last.kind === kind) last.blocks.push(...blocks); else out.push({ kind, title: back ? x.title : '', blocks });
    }
    return { structured: false, sections: out };
  }
  // Schlüsselinfos „auf einen Blick“: je Thema die erste Fundstelle als kurzer Ausschnitt aus dem Text
  // (keine eigene Deutung – der Ausschnitt zeigt, was dort steht, inkl. „keine …“).
  const NO_SHIFT = /geschicht|vielschicht|schichtig|beschicht|oberschicht|deckschicht|schutzschicht|zielgruppe/i;
  const FACTS = [   // [Symbol, Thema, Muster, Pflicht-Umfeld in derselben Zeile, ausschließen]
    ['💶', 'Gehalt',       /\b\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s?(?:-|–|bis)?\s?(?:\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s?)?(?:€|euro|eur)(?![a-zäöü])|€\s?\d/i, /gehalt|lohn|vergüt|verdien|brutto|einkommen|entgelt|stunde|std|monat|jahr/i, /zuschuss|steuerfrei|gutschein|rabatt|sachbezug|bonus|prämie|zulage|zuschlag|jobrad|fahrrad|ticket/i],
    ['📄', 'Tarif',        /\b(tvöd|tv-?l|tv-?v|tv-?n|ig ?metall|tarifvertrag\w*|tarifgebunden\w*|tarifbindung|tariflich\w*|übertariflich\w*|nach tarif|entgeltgruppe\s?\d*)/i],
    ['⏱', 'Stunden',      /\b\d{2}(?:[,.]\d{1,2})?\s?(?:h|std\.?|stunden)(?:[\s/-]*|\s+pro\s+|\s+in der\s+)(?:woche|wochenstunden)|\b\d{2}(?:[,.]\d)?-stunden-woche/i],
    ['🏖', 'Urlaub',       /\b\d{2}\s?(?:arbeits|urlaubs)?tage?\b[^.\n]{0,15}urlaub|urlaub\w*[^.\n]{0,12}\b\d{2}\s?(?:arbeits)?tage|\b\d{2}\s?urlaubstage/i],
    ['🔄', 'Schicht',      /[\wäöüß-]*schicht[\wäöüß-]*/i, null, NO_SHIFT],
    ['📟', 'Bereitschaft', /[\wäöüß-]*(rufbereitschaft|bereitschaftsdienst)[\wäöüß-]*/i],
    ['🧳', 'Reisen',       /reisetätigkeit\w*|reisebereitschaft|montage(?:einsätze|einsatz|tätigkeit)\w*|montagebereitschaft|auswärtstätigkeit\w*|bundesweit\w*|deutschlandweit\w*/i],
    ['🚗', 'Führerschein', /[\wäöüß-]*führerschein\w*(?:\s*(?:der\s*)?klassen?)?(?:\s*[a-z]{1,2}e?\b(?:\s*(?:\/|,|und|oder)\s*[a-z]{1,2}e?\b)*)?/i],
  ];
  // Kurzer Ausschnitt um die Fundstelle: bis zu 2 Wörter davor, 3 danach, nie über ein Satz- oder Aufzählungsende hinweg
  function snippet(line, start, end) {
    const toks = [];
    line.replace(/\S+/g, (w, i) => { toks.push({ w, i, e: i + w.length }); return w; });
    const ends = w => /[.;!?:]$/.test(w) && !/^\d[\d.,]*$/.test(w) && !/^(z\.?b|ca|bzw|u\.a|inkl|ggf|evtl|std|nr|max|min)\.?$/i.test(w);
    const sep = w => /^[✓✔✅•·▪●◦■□►▶➤➔→|]+$|^[-–—]$/.test(w);
    let a = toks.findIndex(t => t.e > start), b = a;
    while (b + 1 < toks.length && toks[b + 1].i < end) b++;
    for (let n = 0; n < 2 && a > 0 && !ends(toks[a - 1].w) && !sep(toks[a - 1].w) && !/[✓✔•]/.test(toks[a - 1].w); n++) a--;
    for (let n = 0; n < 3 && b + 1 < toks.length && !ends(toks[b].w) && !sep(toks[b + 1].w) && !/[✓✔•]/.test(toks[b + 1].w); n++) b++;
    let out = line.slice(toks[a].i, toks[b].e).replace(BULLET, '').trim();
    if ((out.match(/\(/g) || []).length > (out.match(/\)/g) || []).length) out = out.slice(0, out.lastIndexOf('(')).trim();
    if ((out.match(/\)/g) || []).length > (out.match(/\(/g) || []).length && out.startsWith('(') === false) out = out.replace(/\)+$/, '');
    out = out.replace(/^\(([^()]*)\)$/, '$1').replace(/[,;:.\s-]+$/, '').replace(/^[/\s]+/, '').trim();
    if (out.length > 60) out = out.slice(0, 59).replace(/\s+\S*$/, '') + ' …';
    return out;
  }
  function descFacts(text) {
    const lines = descLines(text);
    const out = [];
    for (const [icon, label, re, ctx, not] of FACTS) {
      const g = new RegExp(re.source, 'gi');
      found: for (const line of lines) {
        if (ctx && !ctx.test(line)) continue;
        for (const m of line.matchAll(g)) {
          if (not && not.test(not === NO_SHIFT ? m[0] : line)) continue;
          out.push({ icon, label, text: snippet(line, m.index, m.index + m[0].length) });
          break found;
        }
      }
    }
    return out;
  }

  // ---------- Lesehilfe: Schlagwörter im Anzeigentext (nur Darstellung) ----------
  // Fett hervorgehoben werden Stellen, an denen man beim Überfliegen hängen bleiben soll: Schicht, Arbeitstage, Bereitschaft,
  // Führerschein, Urlaub, Gehalt/Lohn, Tarif, Arbeitszeit, Befristung, Reisen, Zeitarbeit, Sprachkenntnisse.
  // Ein vorangestelltes „kein/keine/ohne“ wird mit hervorgehoben („keine Schichtarbeit“).
  const LT = 'A-Za-zÄÖÜäöüß';
  const W0 = `(?<![${LT}])`, WE = `(?![${LT}])`;
  const MONEY = '\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?';
  const KEYWORDS = [
    [`[${LT}-]*(?:schicht|nachtarbeit|wochenendarbeit|wochenenddienst|feiertagsarbeit)[${LT}-]*`, NO_SHIFT],
    // Arbeitstage: Samstag, Sonntag, Wochenende, Feiertage, „Montag bis Freitag“, Früh-/Spät-/Nachtdienst
    [`${W0}sonn-\\s?und\\s?feiertag[${LT}]*|${W0}(?:samstag|sonntag|sonn-|wochenend|feiertag|nachtdienst|spätdienst|frühdienst|nachtarbeit)[${LT}-]*|${W0}montags? bis freitags?${WE}|${W0}mo\\.?\\s?(?:-|–|bis)\\s?(?:fr|sa)\\.?${WE}`],
    [`[${LT}-]*(?:rufbereitschaft|bereitschaftsdienst)[${LT}-]*`],
    [`${W0}(?:[${LT}-]*führerschein[${LT}]*(?:\\s*(?:der\\s*)?klassen?\\s*[A-Z]{1,2}1?E?(?![${LT}])(?:\\s*(?:\\/|,|und|oder)\\s*[A-Z]{1,2}1?E?(?![${LT}]))*)?|fahrerlaubnis[${LT}]*)`],
    [`${W0}\\d{2}\\s?(?:arbeits|urlaubs)?tage?\\s+(?:jahres)?urlaub[${LT}]*|${W0}\\d{2}\\s?urlaubstage|${W0}[${LT}-]*urlaub[${LT}]*`],
    [`${MONEY}\\s?(?:-|–|bis)\\s?${MONEY}\\s?(?:€|euro|eur)${WE}|${MONEY}\\s?(?:€|euro|eur)${WE}|€\\s?${MONEY}`],
    [`${W0}[${LT}-]*(?:gehalt|vergütung|entgelt|entlohnung|bezahlung)[${LT}]*|${W0}(?:stunden|monats|brutto|grund|mindest)?lohn(?:es|s)?${WE}|${W0}löhne${WE}|${W0}weihnachtsgeld${WE}|${W0}[${LT}]*zuschläge${WE}`],
    [`${W0}(?:über)?tarif[${LT}]*|${W0}(?:tvöd|tv-?l|tv-?v|tv-?n|ig metall)${WE}`],
    [`${W0}\\d{2}(?:[,.]\\d{1,2})?(?:\\s?|-)(?:stunden|std\\.?|h)(?:-woche|\\s?\\/\\s?woche|\\s+pro\\s+woche|\\s+in\\s+der\\s+woche|-wochen)?${WE}|${W0}[${LT}]*wochenstunden${WE}|${W0}(?:vollzeit|teilzeit|gleitzeit|homeoffice|home-office|mobiles arbeiten)${WE}`],
    [`${W0}(?:un)?befristet[${LT}]*`],
    [`${W0}(?:reisetätigkeit[${LT}]*|reisebereitschaft|montage(?:einsätze|einsatz|tätigkeit)[${LT}]*|auswärtstätigkeit[${LT}]*|bundesweit[${LT}]*|deutschlandweit[${LT}]*)`],   // nicht „weltweit“: meist „weltweit führend“
    [`${W0}(?:zeitarbeit[${LT}]*|arbeitnehmerüberlassung|personaldienstleist[${LT}]*)`],
    [`${W0}[${LT}]*(?:deutsch|englisch|sprach)kenntniss[${LT}]*|${W0}niveau\\s?[ABC][12]${WE}|${W0}[ABC][12][- ]niveau`],
  ].map(([src, not]) => [new RegExp(src, 'gi'), not]);
  function descKeywords(text) {
    const t = String(text || '');
    const out = [];
    for (const [re, not] of KEYWORDS) for (const m of t.matchAll(re)) {
      if (!m[0].trim() || (not && not.test(m[0]))) continue;
      let start = m.index;
      const neg = t.slice(Math.max(0, start - 12), start).match(/(?:^|[^A-Za-zÄÖÜäöüß])((?:kein(?:e|en|er|es)?|ohne)\s+)$/i);
      if (neg) start -= neg[1].length;
      out.push({ start, end: m.index + m[0].length });
    }
    out.sort((a, b) => a.start - b.start || b.end - a.end);
    return out.filter((x, i, a) => !a.slice(0, i).some(y => x.start < y.end && y.start < x.end));   // keine Überlappung
  }

  const api = { mapBAJobToLocalFormat, filterJobs, excludeHit, excludeMatches, parseWords, fundDetails, professionMismatch, structureDesc, descFacts, descRows, descKey: t => String(t || '').replace(BULLET, '').trim(), descKeywords, ageDays, baDaysFor, AGE_OPTIONS, geoOf, distanceKm, commuteNear, NEAR_PT_MIN, NEAR_CAR_MIN };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
