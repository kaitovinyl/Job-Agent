// Vergleichstest: Die ausgelagerte Filterlogik (filters.js) muss exakt dieselben Ergebnisse liefern
// wie der Stand vor dem Auslagern (Fingerabdruck in fixtures/filter-golden.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadApp } = require('./load-app');
const { dataset, combos, digest } = require('./tools/filter-cases');
const golden = require('./fixtures/filter-golden.json');
const shared = require('../filters.js');

// Basis der Kombinationen = Standardwerte bei Erstellung des Fingerabdrucks (vor 14.12.26)
const BASE = app => ({ ...app.DEFAULTS, partTime: true, hideTemp: false, hideRecruiter: false, hideTraining: false });

test('[lokal] Gemeinsame Filterdatei: Mapping der BA-Stellen unverändert (Fingerabdruck)', () => {
  const app = loadApp();
  const jobs = dataset(app);
  assert.equal(jobs.length, golden.jobs);
  // Neue Felder „profession“/„details“ (Beruf laut BA, für Ausschlusswörter) kam später dazu: für den Vergleich mit dem
  // alten Fingerabdruck herausnehmen, separat prüfen. Alle anderen Felder müssen unverändert sein.
  const ba = jobs.filter(j => j.fromBA);
  assert.equal(digest(JSON.stringify(ba.map(({ profession, details, geo, ...rest }) => rest))), golden.mapping);
  assert.ok(ba.every(j => typeof j.profession === 'string'));
  // „details“ (Lohn, Vertrag, Arbeitszeit, Eintritt für die Karten) ebenfalls später ergänzt
  assert.ok(ba.every(j => j.details && 'pay' in j.details && typeof j.details.contract === 'string'));
});

test('[lokal] Gemeinsame Filterdatei: App liefert in allen 831 Filterkombinationen dieselben Treffer wie vorher', () => {
  const app = loadApp();
  const jobs = dataset(app);
  const list = combos();
  assert.equal(list.length, golden.results.length);
  const diffs = [];
  list.forEach((c, i) => {
    Object.assign(app.state, BASE(app), c);
    app.setActive(jobs);
    const ids = app.filterJobs().map(j => j.id);
    if (digest(ids.join(',')) !== golden.results[i].h) diffs.push(`${JSON.stringify(c)}: ${ids.length} statt ${golden.results[i].n}`);
  });
  assert.deepEqual(diffs, [], `Abweichungen:\n${diffs.slice(0, 5).join('\n')}`);
});

test('[lokal] Gemeinsame Filterdatei: per require (Server/Node) gleiche Ergebnisse wie in der App', () => {
  const app = loadApp();
  const jobs = dataset(app);
  const list = combos();
  list.forEach((c, i) => {
    const st = { ...BASE(app), ...c };
    const ids = shared.filterJobs(jobs, st).map(j => j.id);
    assert.equal(digest(ids.join(',')), golden.results[i].h, JSON.stringify(c));
  });
  // Mapping per require identisch zum Mapping in der App
  const raw = require('./fixtures/ba-sample.json').ergebnisliste;
  raw.forEach((s, i) => assert.deepEqual(shared.mapBAJobToLocalFormat(s, i), JSON.parse(JSON.stringify(app.mapBAJobToLocalFormat(s, i)))));
});

test('[lokal] Gemeinsame Filterdatei: filterJobs verändert weder Stellenliste noch Filterzustand', () => {
  const app = loadApp();
  const jobs = dataset(app);
  const before = JSON.stringify(jobs);
  const st = { ...BASE(app), hideTraining: true, query: 'x', strictQuery: true };
  const stBefore = JSON.stringify(st);
  shared.filterJobs(jobs, st);
  assert.equal(JSON.stringify(jobs), before);
  assert.equal(JSON.stringify(st), stBefore);
});

test('[lokal] Veröffentlicht: Alter in Berliner Kalendertagen, Filter behält Stellen ohne Datum, BA-Stufe passt', () => {
  const { ageDays, baDaysFor, filterJobs, AGE_OPTIONS } = shared;
  assert.equal(ageDays('2026-12-16', '2026-12-16'), 0);
  assert.equal(ageDays('2026-12-15', '2026-12-16'), 1);
  assert.equal(ageDays('2026-11-30', '2026-12-16'), 16);
  assert.equal(ageDays('2026-03-28', '2026-03-30'), 2, 'Zeitumstellung verschiebt nichts');
  assert.equal(ageDays('2026-12-15T23:30:00', '2026-12-16'), 1, 'nur das Datum zählt');
  for (const bad of ['unbekannt', '', null, undefined, '15.12.2026']) assert.equal(ageDays(bad, '2026-12-16'), null);
  assert.deepEqual(AGE_OPTIONS.map(baDaysFor), [0, 14, 7, 7, 1], 'BA kennt nur 1/7/14/28 → 3 Tage holt 7 und filtert lokal');
  const job = (id, publishedAt) => ({ id, publishedAt, title: 'T', company: 'C', description: '', location: 'X', distanceKm: 1,
    contractType: 'permanent', employmentTypes: ['full_time'], shiftWork: 'unknown', nightWeekendWork: 'unknown', fromBA: true });
  const jobs = [job('heute', '2026-12-16'), job('gestern', '2026-12-15'), job('d3', '2026-12-13'), job('d4', '2026-12-12'),
    job('d14', '2026-12-02'), job('d15', '2026-12-01'), job('ohne', 'unbekannt')];
  const st = n => ({ query: '', location: '', radius: 10, contract: 'egal', fullTime: true, partTime: true, showShift: true, showNight: true,
    excludeWords: '', maxAgeDays: n, today: '2026-12-16' });
  const ids = n => filterJobs(jobs, st(n)).map(j => j.id).join(',');
  assert.equal(ids(0), 'heute,gestern,d3,d4,d14,d15,ohne');
  assert.equal(ids(14), 'heute,gestern,d3,d4,d14,ohne');
  assert.equal(ids(3), 'heute,gestern,d3,ohne');
  assert.equal(ids(1), 'heute,gestern,ohne');
});
