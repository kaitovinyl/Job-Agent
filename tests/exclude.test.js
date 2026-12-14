// Lokal: Ausschlusswörter (filters.js) – ganze Wörter, Wortanfang mit *, Verneinungsschutz.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../filters.js');

const job = (title, company = 'Firma GmbH', profession = '') => ({ title, company, profession });
const hit = (title, words, o = {}) => F.excludeHit(job(title, o.company, o.profession), F.parseWords(words));

test('[lokal] Ausschlusswörter: ganze Wörter, Groß-/Kleinschreibung egal, * für Wortanfang', () => {
  assert.equal(hit('Mitarbeiter Vertrieb (m/w/d)', 'vertrieb'), 'vertrieb');
  assert.equal(hit('Vertriebsmitarbeiter (m/w/d)', 'Vertrieb'), null, 'Teilwort zählt nicht');
  assert.equal(hit('Vertriebsmitarbeiter (m/w/d)', 'Vertrieb*'), 'Vertrieb*');
  assert.equal(hit('Lagerist', 'Lager'), null);
  assert.equal(hit('Lagerist', 'Lager*'), 'Lager*');
  assert.equal(hit('Außendienst-Techniker', 'außendienst'), 'außendienst');
  assert.equal(hit('SPS-Techniker', 'SPS'), 'SPS');
  assert.equal(hit('C++ Entwickler', 'C++'), 'C++', 'Sonderzeichen werden nicht als Muster gelesen');
  assert.equal(hit('Mechaniker', 'Randstad', { company: 'Randstad Deutschland' }), 'Randstad', 'Firma wird geprüft');
  assert.equal(hit('Mechaniker (m/w/d)', 'Lager*', { profession: 'Lagerist/in' }), 'Lager*', 'Beruf laut BA wird geprüft');
});

test('[lokal] Ausschlusswörter: kein/keine/ohne/nicht direkt davor -> nicht ausblenden', () => {
  assert.equal(hit('Industriemechaniker – keine Zeitarbeit', 'Zeitarbeit'), null);
  assert.equal(hit('Mechaniker ohne Schichtdienst', 'Schichtdienst'), null);
  assert.equal(hit('Elektriker, nicht Außendienst', 'Außendienst'), null);
  assert.equal(hit('KEINE ZEITARBEIT: Mechaniker', 'zeitarbeit'), null);
  assert.equal(hit('Mechaniker (Zeitarbeit)', 'Zeitarbeit'), 'Zeitarbeit');
  assert.equal(hit('Bohne Zeitarbeit', 'Zeitarbeit'), 'Zeitarbeit', '„ohne“ nur als ganzes Wort');
  assert.equal(hit('Keine Zeitarbeit! Zeitarbeit-Pool', 'Zeitarbeit'), 'Zeitarbeit', 'zweites Vorkommen ohne Verneinung zählt');
});

test('[lokal] Ausschlusswörter: Liste aus Text oder Array, Leeres und „*“ allein werden ignoriert', () => {
  assert.deepEqual(F.parseWords(' Vertrieb , , Lager* ,*'), ['Vertrieb', 'Lager*']);
  assert.deepEqual(F.parseWords(['a', ' b ']), ['a', 'b']);
  assert.deepEqual(F.parseWords(undefined), []);
  assert.deepEqual(F.parseWords(''), []);
});

test('[lokal] filterJobs: Ausschlusswörter blenden aus, ohne Wörter bleibt alles gleich', () => {
  const base = { query: '', location: '', radius: 10, contract: 'egal', fullTime: true, partTime: true, showShift: true, showNight: true,
    hideTemp: false, hideRecruiter: false, hideTraining: false, strictQuery: false };
  const jobs = [
    { ...job('Mitarbeiter Vertrieb'), fromBA: true, distanceKm: 0, employmentTypes: ['full_time'], contractType: 'unknown', description: '' },
    { ...job('Mechaniker'), fromBA: true, distanceKm: 0, employmentTypes: ['full_time'], contractType: 'unknown', description: '' },
  ];
  assert.equal(F.filterJobs(jobs, base).length, 2);
  assert.equal(F.filterJobs(jobs, { ...base, excludeWords: '' }).length, 2);
  assert.deepEqual(F.filterJobs(jobs, { ...base, excludeWords: 'Vertrieb' }).map(j => j.title), ['Mechaniker']);
  assert.deepEqual(F.filterJobs(jobs, { ...base, excludeWords: ['vertrieb', 'mechaniker'] }), []);
});

test('[lokal] Ausschlusswörter: Fundstellen für die Markierung (gleiche Regel wie beim Ausblenden, Verneinung erkannt)', () => {
  const t = 'Wir sind keine Zeitarbeit. Zeitarbeitsfirma sucht Lagerist; Lager und Zeitarbeit.';
  const m = F.excludeMatches(t, ['Zeitarbeit', 'Lager*']);
  assert.deepEqual(m.map(x => [t.slice(x.start, x.end), x.word, x.negated]),
    [['Zeitarbeit', 'Zeitarbeit', true], ['Lagerist', 'Lager*', false], ['Lager', 'Lager*', false], ['Zeitarbeit', 'Zeitarbeit', false]]);
  assert.deepEqual(F.excludeMatches(t, []), []);
  assert.deepEqual(F.excludeMatches('', ['x']), []);
  // überlappende Wörter nur einmal markiert
  assert.equal(F.excludeMatches('Zeitarbeit', ['Zeit*', 'Zeitarbeit']).length, 1);
});

test('[lokal] Erklärtext der Ausschlusswörter stimmt mit der Filterlogik überein (Beispiele aus der App)', () => {
  const { excludeMatches, parseWords } = require('../filters.js');
  const hits = (text, w) => excludeMatches(text, parseWords(w)).filter(m => !m.negated).map(m => text.slice(m.start, m.end));
  assert.deepEqual(hits('Lager', 'Lager'), ['Lager']);
  assert.deepEqual(hits('Lagerist', 'Lager'), [], '„Lager“ trifft nicht „Lagerist“');
  for (const w of ['Lager', 'Lagerist', 'Lagerhalle']) assert.deepEqual(hits(w, 'Lager*'), [w]);
  assert.deepEqual(hits('Hochregallager', 'Lager*'), [], 'Stern nur am Wortende');
  for (const neg of ['kein', 'keine', 'ohne', 'nicht']) assert.deepEqual(hits(`${neg} Lagerarbeit`, 'Lager*'), [], neg);
});
