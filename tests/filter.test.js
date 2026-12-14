const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, fixture } = require('./load-app');

const app = loadApp();
const { state, DEFAULTS } = app;
const baJobs = () => fixture().ergebnisliste.map(app.mapBAJobToLocalFormat);

function run(jobs, overrides = {}) {
  // Basis: früher gültige Standardwerte (alles sichtbar); die neuen Standardwerte prüft ein eigener Test
  Object.assign(state, DEFAULTS, { partTime: true, hideTemp: false, hideRecruiter: false, hideTraining: false, query: '', location: '' }, overrides);
  app.setActive(jobs);
  return app.filterJobs();
}
// Schicht/Nacht-Filter ausschalten, damit nur der getestete Filter wirkt
const open = { showShift: true, showNight: true };
const make = (extra) => ({ ...fixture().ergebnisliste[1], ...extra });
const map = (extra) => app.mapBAJobToLocalFormat(make(extra), 0);

test('[lokal] Zeitarbeit ausblenden: Namens-Heuristik blendet BA-Jobs NICHT mehr aus', () => {
  const r = run(baJobs(), { ...open, hideTemp: true });
  assert.equal(r.length, 3);
});

test('[lokal] Zeitarbeit ausblenden: Testjobs mit echtem Zeitarbeits-Flag werden weiterhin ausgeblendet', () => {
  const temp = app.JOBS.filter(j => j.isTemporaryWork);
  assert.ok(temp.length > 0);
  const r = run(app.JOBS, { ...open, hideTemp: true });
  temp.forEach(j => assert.ok(!r.includes(j)));
});

test('[lokal] Zeitarbeit: Tag "Zeitarbeit (vermutet)" bei BA-Heuristik, "Zeitarbeit" bei Testjobs', () => {
  const texts = j => app.buildTags(j).map(t => t.text);
  assert.ok(texts(baJobs()[1]).includes('Zeitarbeit (vermutet)'));
  assert.ok(texts(app.JOBS.find(j => j.isTemporaryWork)).includes('Zeitarbeit'));
});

test('[lokal] Personalvermittlung und Ausbildung blenden weiterhin aus', () => {
  const rec = map({ firma: 'Hays AG' }), tr = map({ stellenangebotsart: 'AUSBILDUNG' });
  assert.equal(run([rec], { ...open, hideRecruiter: true }).length, 0);
  assert.equal(run([tr], { ...open, hideTraining: true }).length, 0);
  assert.equal(run([rec, tr], { ...open }).length, 2);
  // Fund vom 14.12.26: „Jirschinetz, Mike Arbeitsvermittlung“ rutschte durch
  assert.equal(run([map({ firma: 'Jirschinetz, Mike Arbeitsvermittlung' })], { ...open, hideRecruiter: true }).length, 0);
});

test('[lokal] Befristung: "Nur befristet" zeigt nur BEFRISTET', () => {
  const js = ['UNBEFRISTET', 'BEFRISTET', 'KEINE_ANGABE'].map(v => map({ vertragsdauer: v }));
  const r = run(js, { ...open, contract: 'fixed_term' });
  assert.deepEqual(r.map(j => j.contractType), ['fixed_term']);
});

test('[lokal] Befristung: "Nur unbefristet" zeigt UNBEFRISTET', () => {
  const js = ['UNBEFRISTET', 'BEFRISTET'].map(v => map({ vertragsdauer: v }));
  assert.deepEqual(run(js, { ...open, contract: 'permanent' }).map(j => j.contractType), ['permanent']);
});

test('[lokal] Befristung: "Nur unbefristet" lässt KEINE_ANGABE sichtbar (Entscheidung C)', () => {
  const js = ['UNBEFRISTET', 'BEFRISTET', 'KEINE_ANGABE'].map(v => map({ vertragsdauer: v }));
  const r = run(js, { ...open, contract: 'permanent' });
  assert.deepEqual(r.map(j => j.contractType).sort(), ['permanent', 'unknown']);
});

test('[lokal] Vollzeit/Teilzeit-Filter', () => {
  const ft = map({}), pt = app.mapBAJobToLocalFormat({ ...make({}), arbeitszeitVollzeit: false }, 0);
  pt.employmentTypes = ['part_time']; // Zielzustand eines reinen Teilzeitjobs
  assert.deepEqual(run([ft, pt], { ...open, partTime: false }).map(j => j.employmentTypes[0]), ['full_time']);
  assert.deepEqual(run([ft, pt], { ...open, fullTime: false }).map(j => j.employmentTypes[0]), ['part_time']);
});

test('[lokal] Teilzeit-Job aus BA-Daten erscheint bei "nur Vollzeit" nicht', () => {
  const pt = map({ arbeitszeitVollzeit: false, arbeitszeitTeilzeitVormittag: true });
  assert.equal(run([pt], { ...open, partTime: false }).length, 0);
});

test('[lokal] Radius: Treffer jenseits des Radius werden ausgeblendet (Ort gesetzt)', () => {
  const near = map({ entfernung: 5 }), far = map({ entfernung: 40 });
  assert.equal(run([near, far], { ...open, location: 'München', radius: 10 }).length, 1);
});

test('[lokal] Ortsfilter: BA-Umkreistreffer aus Nachbarort (z. B. Gilching bei Suche München) bleibt sichtbar', () => {
  const gil = map({ stellenlokationen: [{ adresse: { ort: 'Gilching' } }], entfernung: 15 });
  assert.equal(run([gil], { ...open, location: 'München', radius: 25 }).length, 1);
});

test('[lokal] Schicht-/Nachtarbeit: required wird standardmäßig ausgeblendet, unknown bleibt sichtbar', () => {
  const r = run(baJobs(), {});
  assert.deepEqual(r.map(j => j.shiftWork).sort(), ['not_required', 'unknown']);
});

test('[lokal] Ortsfilter: Testjobs (nicht BA) werden weiterhin nach Ortsnamen gefiltert', () => {
  const r = run(app.JOBS, { ...open, location: 'Augsburg', radius: 200 });
  assert.ok(r.length > 0 && r.every(j => j.location.toLowerCase().includes('augsburg')));
});

test('[lokal] Befristung: "Nur befristet" zeigt weiterhin nur eindeutig befristete', () => {
  const js = ['UNBEFRISTET', 'BEFRISTET', 'KEINE_ANGABE'].map(v => map({ vertragsdauer: v }));
  assert.deepEqual(run(js, { ...open, contract: 'fixed_term' }).map(j => j.contractType), ['fixed_term']);
});

test('[lokal] BA-Gesamtzahl: fetchBAJobs merkt maxErgebnisse, Testdaten-Fallback hat keine', async () => {
  const body = { ergebnisliste: fixture().ergebnisliste, maxErgebnisse: 347 };
  const a = loadApp({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => body }) });
  assert.equal(a.getBaTotal(), null);
  await a.fetchBAJobs('x', 'y', 10, false);
  assert.equal(a.getBaTotal(), 347);
  const b = loadApp({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ergebnisliste: [] }) }) });
  await b.fetchBAJobs('x', 'y', 10, false);
  assert.equal(b.getBaTotal(), null);
});

test('[lokal] fetchBAJobs: 100 pro Anfrage, page nur ab Seite 2, Stellen-IDs unterscheiden sich je Seite', async () => {
  const urls = [];
  const raw = fixture().ergebnisliste.map(j => { const c = { ...j }; delete c.referenznummer; return c; });
  const a = loadApp({ fetchImpl: async u => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({ ergebnisliste: raw, maxErgebnisse: 9 }) }; } });
  const p1 = await a.fetchBAJobs('x', 'y', 10, false);
  const p2 = await a.fetchBAJobs('x', 'y', 10, false, 2);
  const q = u => new URL(u, 'http://x').searchParams;
  assert.equal(q(urls[0]).get('size'), '100');
  assert.equal(q(urls[0]).has('page'), false);
  assert.equal(q(urls[1]).get('page'), '2');
  const ids = [...p1, ...p2].map(j => j.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('[lokal] Suchwort: BA-Treffer ohne Suchwort bleiben standardmäßig sichtbar, mit "streng" werden sie ausgeblendet', () => {
  const match = map({ stellenangebotsTitel: 'Industriemechaniker (m/w/d)' });
  const other = map({ stellenangebotsTitel: 'Mechatroniker (m/w/d)', hauptberuf: 'Mechatroniker/in', firma: 'Siemens' });
  assert.equal(run([match, other], { ...open, query: 'Industriemechaniker' }).length, 2);
  assert.deepEqual(run([match, other], { ...open, query: 'Industriemechaniker', strictQuery: true }).map(j => j.title), ['Industriemechaniker (m/w/d)']);
});

test('[lokal] Suchwort: Testdaten werden immer nach dem Suchwort gefiltert (auch ohne "streng")', () => {
  const r = run(app.JOBS, { ...open, query: 'Elektroniker' });
  assert.ok(r.length > 0 && r.length < app.JOBS.length);
  r.forEach(j => assert.match([j.title, j.company, j.description].join(' ').toLowerCase(), /elektroniker/));
});

test('[lokal] Suchwort: leeres Suchwort filtert nie, Standard ist AUS', () => {
  assert.equal(app.DEFAULTS.strictQuery, false);
  assert.equal(run([map({})], { ...open, query: '', strictQuery: true }).length, 1);
});

test('[lokal] Standardwerte (14.12.26): nur Vollzeit; Zeitarbeit, Vermittlung, Ausbildung/Praktika und Schicht ausgeblendet', () => {
  assert.equal(DEFAULTS.fullTime, true); assert.equal(DEFAULTS.partTime, false);
  assert.equal(DEFAULTS.hideTemp, true); assert.equal(DEFAULTS.hideTraining, true);
  assert.equal(DEFAULTS.hideRecruiter, true); assert.equal(DEFAULTS.showShift, false);
});
