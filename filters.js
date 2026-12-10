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
      isRecruiter: /(personalberatung|personalvermittlung|personalvermittler|recruiting|recruitment|headhunter|headhunting|executive search|hays|michael page|page personnel|robert half|amadeus fire|kienbaum)/i.test(s.firma || ''),
      isTrainingOrInternship: s.stellenangebotsart === 'AUSBILDUNG' || s.stellenangebotsart === 'PRAKTIKUM_TRAINEE',
      shiftWork: s.arbeitszeitSchichtNachtWochenende === true ? 'required' : (s.arbeitszeitSchichtNachtWochenende === false ? 'not_required' : 'unknown'),
      nightWeekendWork: s.arbeitszeitSchichtNachtWochenende === true ? 'required' : (s.arbeitszeitSchichtNachtWochenende === false ? 'not_required' : 'unknown'),
    };
  }

  function filterJobs(jobs, state) {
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

      return true;
    });
  }

  const api = { mapBAJobToLocalFormat, filterJobs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
