#!/usr/bin/env node
// Erzeugt tests/fixtures/filter-golden.json: einen "Fingerabdruck" der Filter- und Mapping-Ergebnisse.
// NUR neu erzeugen, wenn sich das Filterverhalten ABSICHTLICH ändern soll (sonst verdeckt man Fehler):
//   node tests/tools/make-filter-golden.js
const fs = require('fs');
const path = require('path');
const { loadApp } = require('../load-app');
const { dataset, combos, digest } = require('./filter-cases');

const app = loadApp();
const jobs = dataset(app);
const out = { note: 'Automatisch erzeugt. Nur bei gewollter Verhaltensänderung neu erzeugen.', jobs: jobs.length,
  mapping: digest(JSON.stringify(jobs.filter(j => j.fromBA))), results: [] };
for (const c of combos()) {
  Object.assign(app.state, app.DEFAULTS, c);
  app.setActive(jobs);
  const ids = app.filterJobs().map(j => j.id);
  out.results.push({ c, n: ids.length, h: digest(ids.join(',')) });
}
fs.writeFileSync(path.join(__dirname, '..', 'fixtures', 'filter-golden.json'), JSON.stringify(out));
console.log(`geschrieben: ${out.results.length} Kombinationen, ${jobs.length} Stellen`);
