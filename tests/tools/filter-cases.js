// Gemeinsame Testfälle für den Filter-Vergleich (alt/neu): Stellen-Datensatz und Filterkombinationen.
const crypto = require('crypto');
const { fixture } = require('../load-app');

const digest = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// Deterministischer Zufall (gleiche Folge bei jedem Lauf)
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }

// Testdaten (JOBS) + echte Beispiel-BA-Stellen + künstliche BA-Stellen mit allen Feldvarianten
function dataset(app) {
  const r = rng(42), pick = a => a[Math.floor(r() * a.length)];
  const base = fixture().ergebnisliste;
  const synth = [];
  for (let i = 0; i < 200; i++) {
    const s = { ...pick(base) };
    s.referenznummer = `S-${i}`;
    s.stellenangebotsTitel = pick(['Industriemechaniker (m/w/d)', 'Mechatroniker (m/w/d)', 'Elektroniker', 'Lagerhelfer', 'Ausbildung Industriemechaniker']);
    s.hauptberuf = pick(['Industriemechaniker/in', 'Mechatroniker/in', undefined]);
    s.firma = pick(['Siemens AG', 'Randstad Deutschland', 'Hays AG', 'Personalservice Nord', 'BMW AG', undefined]);
    s.vertragsdauer = pick(['UNBEFRISTET', 'BEFRISTET', 'KEINE_ANGABE', undefined]);
    s.arbeitszeitVollzeit = pick([true, false, undefined]);
    s.arbeitszeitTeilzeitVormittag = pick([true, false, undefined]);
    s.arbeitszeitTeilzeitNachmittag = pick([true, false, undefined]);
    s.arbeitszeitTeilzeitAbend = pick([true, false, undefined]);
    s.arbeitszeitTeilzeitFlexibel = pick([true, false, undefined]);
    s.arbeitszeitSchichtNachtWochenende = pick([true, false, undefined]);
    s.stellenangebotsart = pick(['ARBEIT', 'ARBEIT', 'AUSBILDUNG', 'PRAKTIKUM_TRAINEE']);
    s.entfernung = pick([0, 3, 9.5, 12, 30, 80, undefined]);
    s.externeURL = pick([undefined, 'https://firma.example/job', 'javascript:alert(1)']);
    synth.push(s);
  }
  const ba = [...base, ...synth].map((s, i) => app.mapBAJobToLocalFormat(s, i));
  return [...app.JOBS, ...ba];
}

// Filterkombinationen: jede Einzeländerung gegenüber den Standardwerten + 800 zufällige Mischungen
function combos() {
  const opts = {
    query: ['', 'industriemechaniker', 'Mechatroniker', 'xyz'],
    location: ['', 'München', 'Berlin'],
    radius: [5, 10, 25, 50],
    contract: ['egal', 'permanent', 'fixed_term'],
    fullTime: [true, false], partTime: [true, false],
    showShift: [true, false], showNight: [true, false],
    hideTemp: [true, false], hideRecruiter: [true, false], hideTraining: [true, false],
    strictQuery: [true, false],
  };
  const list = [{}];
  for (const [k, vals] of Object.entries(opts)) for (const v of vals) list.push({ [k]: v });
  const r = rng(7);
  for (let i = 0; i < 800; i++) {
    const c = {};
    for (const [k, vals] of Object.entries(opts)) c[k] = vals[Math.floor(r() * vals.length)];
    list.push(c);
  }
  return list;
}

module.exports = { dataset, combos, digest };
