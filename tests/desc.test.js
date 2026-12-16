// Lokal: Anzeigentext aufbereiten (filters.js structureDesc / descFacts) – nur Darstellung, keine Filterung.
// Beispieltexte nachgebaut nach dem Aufbau echter BA-Anzeigen (Stichprobe 60 Anzeigen, 15.12.26).
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../filters.js');

const AD = [
  'Muster GmbH, Musterstadt',
  'Industriemechaniker (m/w/d) Instandhaltung',
  'Seit 1950 sind wir Spezialist für Fördertechnik.',
  'Deine Aufgaben:**',
  '- Wartung und Instandhaltung von Anlagen',
  '- Fehlersuche an Hydraulik und Pneumatik',
  'Das bringst du mit',
  '• Abgeschlossene Ausbildung als Industriemechaniker',
  '• Führerschein Klasse B',
  'Du verfügst idealerweise über Erfahrung in der Instandhaltung und arbeitest gern im Team.',
  'Wir bieten',
  '✓ 30 Tage Urlaub',
  '✓ Bezahlung nach TVöD',
  '✓ 38,5-Stunden-Woche',
  'Haben wir dein Interesse geweckt?',
  'Dann bewirb dich unter jobs@muster.de',
].join('\n');

test('[lokal] Anzeigentext: Abschnitte Aufgaben/Anforderungen/Angebot, Aufzählungen als Liste, Einleitung und Bewerbung erkannt', () => {
  const r = F.structureDesc(AD);
  assert.equal(r.structured, true);
  assert.deepEqual(r.sections.map(s => s.kind), ['intro', 'aufgaben', 'profil', 'angebot', 'bewerbung']);
  const [intro, auf, prof, ang, bew] = r.sections;
  assert.equal(intro.blocks.length, 3, 'Firma, Stellentitel (m/w/d) und Satz bleiben Einleitung – keine Überschrift');
  assert.equal(auf.title, 'Deine Aufgaben', 'übrig gebliebene ** und : entfernt');
  assert.deepEqual(auf.blocks, [{ type: 'list', items: ['Wartung und Instandhaltung von Anlagen', 'Fehlersuche an Hydraulik und Pneumatik'] }]);
  assert.deepEqual(prof.blocks.map(b => b.type), ['list', 'p'], 'ganzer Satz bleibt Absatz im Profil, wird keine Überschrift');
  assert.equal(ang.blocks[0].items.length, 3);
  assert.equal(bew.title, 'Haben wir dein Interesse geweckt?');
  assert.equal(bew.blocks.length, 1);
});

test('[lokal] Anzeigentext: keine Überschrift aus Stellentitel, BA-Metadaten oder Sätzen', () => {
  for (const line of ['Schlosser / Mechaniker mit Metallbaukenntnissen (m/w/d)', 'Tätigkeitsinfo Tätigkeits-ID', 'Tätigkeitskategorie',
    'Wir sind nur so gut, wie unsere Mitarbeiter.', 'Sie haben Kenntnisse in Dieselmotorentechnik und Elektronik.', 'Ihr Einsatzort befindet sich in Berlin']) {
    const r = F.structureDesc(`${line}\nIhre Aufgaben\n- Wartung`);
    assert.equal(r.sections[0].kind, 'intro', line);
    assert.equal(r.sections[0].title, '', line);
  }
  // typische Überschriften
  const kinds = { 'Ihr Profil': 'profil', 'Was bringen Sie mit?': 'profil', 'Das ist uns wichtig': 'profil', '✔️ Das bringen Sie mit': 'profil',
    'Das erwartet dich bei uns:': 'angebot', 'Deine Vorteile': 'angebot', 'Vergütung': 'angebot', 'Responsibilities': 'aufgaben',
    'Tätigkeiten': 'aufgaben', 'Ansprechpartner': 'bewerbung', 'Über uns': 'firma', 'Ergänzende Informationen:': 'sonst' };
  for (const [h, k] of Object.entries(kinds)) assert.equal(F.structureDesc(`Intro\n${h}\n- x\nIhre Aufgaben\n- y`).sections[1].kind, k, h);
});

test('[lokal] Anzeigentext ohne erkennbare Abschnitte: Text bleibt vorn, nur Bewerbung kommt nach hinten', () => {
  const r = F.structureDesc('Du hast Lust auf Technik?\n- Du wartest CNC-Maschinen\n- Du behebst Störungen\nBewerbung\nSende deine Bewerbung an:\nFirma GmbH');
  assert.equal(r.structured, false);
  assert.deepEqual(r.sections.map(s => s.kind), ['text', 'bewerbung']);
  assert.deepEqual(r.sections[0].blocks.map(b => b.type), ['p', 'list']);
  assert.deepEqual(F.structureDesc('').sections, [], 'leerer Text');
});

test('[lokal] Auf einen Blick: Ausschnitte aus dem Text, Verneinung bleibt sichtbar, keine Fehltreffer', () => {
  const f = t => Object.fromEntries(F.descFacts(t).map(x => [x.label, x.text]));
  assert.deepEqual(f(AD), { Tarif: 'Bezahlung nach TVöD', Stunden: '38,5-Stunden-Woche', Urlaub: '30 Tage Urlaub', 'Führerschein': 'Führerschein Klasse B' });
  assert.equal(f('Vergütung: 45.000 bis 55.000 € Jahresgehalt').Gehalt, '45.000 bis 55.000 € Jahresgehalt', 'Zahl nicht zerschnitten, Ausschnitt endet am Doppelpunkt');
  assert.equal(f('Zuschuss zur Kantine von 49 € pro Monat').Gehalt, undefined, 'Zuschuss ist kein Gehalt');
  assert.equal(f('20-24€ pro Stunde').Gehalt, '20-24€ pro Stunde');
  assert.equal(f('Keine Schichtarbeit').Schicht, 'Keine Schichtarbeit', 'Verneinung steht im Ausschnitt');
  assert.equal(f('Mit über 150 Jahren Firmengeschichte und vielschichtigen Aufgaben').Schicht, undefined, 'Geschichte/vielschichtig ≠ Schicht');
  assert.equal(f('Bereitschaft zur Schichtarbeit (3-Schicht-Modell)').Schicht, 'Bereitschaft zur Schichtarbeit (3-Schicht-Modell)');
  assert.equal(f('Teilnahme an der Rufbereitschaft').Bereitschaft, 'an der Rufbereitschaft', 'höchstens 2 Wörter davor');
  assert.equal(f('Hohe Reisebereitschaft und Freude am Kundenkontakt').Reisen, 'Hohe Reisebereitschaft und Freude am');
  assert.ok(F.descFacts('x'.repeat(10)).length === 0);
  for (const x of F.descFacts(AD + '\n' + 'Sehr lange Zeile mit 30 Tage Urlaub und dazu noch sehr vielen weiteren Wörtern die niemand braucht'))
    assert.ok(x.text.length <= 62, x.text);
});

test('[lokal] Überschrift mit Inhalt in derselben Zeile („Gehalt: 52.000 €“, „Ansprechpartner: Name“): Inhalt bleibt erhalten', () => {
  const r = F.structureDesc('Intro\n## Deine Aufgaben\n- Wartung\nGEHALT: 52.000 – 62.200 EURO P.A. // 35H-WOCHE\nIhr Ansprechpartner: Frau Muster');
  const all = r.sections.flatMap(s => s.blocks.flatMap(b => (b.type === 'list' ? b.items : [b.text])));
  assert.ok(all.includes('GEHALT: 52.000 – 62.200 EURO P.A. // 35H-WOCHE'), 'Gehaltszeile');
  assert.ok(all.includes('Ihr Ansprechpartner: Frau Muster'), 'Ansprechpartner');
  assert.deepEqual(r.sections.map(s => [s.kind, s.title]), [['intro', ''], ['aufgaben', 'Deine Aufgaben'], ['angebot', 'GEHALT'], ['bewerbung', 'Ihr Ansprechpartner']], 'Markdown-# entfernt');
  // ohne Hauptabschnitte: Titel nicht doppelt
  const u = F.structureDesc('Text\nHinweis: bitte lesen');
  assert.deepEqual(u.sections.flatMap(s => s.blocks.map(b => b.text)), ['Text', 'Hinweis: bitte lesen']);
});

test('[lokal] Aufzählungszeichen allein in einer Zeile („*“) wird mit der Folgezeile zu einem Listenpunkt', () => {
  const r = F.structureDesc('Ihre Aufgaben\n*\nWartung\n*\nMontage\n*\n');
  assert.deepEqual(r.sections[0].blocks, [{ type: 'list', items: ['Wartung', 'Montage'] }]);
});

test('[lokal] „•A•B•C“ in einer Zeile (Autohaus-Anzeigen) wird zur Liste; ohne Überschriften am Inhalt eingeordnet und als „vermutet“ gekennzeichnet', () => {
  const ad = 'Für unseren Standort suchen wir eine/nKfz-Mechatroniker (m/w/d)\n'
    + '    •Unterstützung der Kollegennbsp;•Professionelle Durchführung von Prüfungen am Fahrzeug•Professionelle Fehlerdiagnose\n   \n'
    + '    •Ausbildung zum Kfz-Mechatroniker (m/w/d)•Fundiertes Wissen über Fahrzeugtechnik•Teamfähigkeit und Serviceorientierung\n'
    + '•30 Urlaubstage pro Kalenderjahr•Urlaubsgeld und Weihnachtsgeld•Moderne Werkstätten amp; Verkaufsräume•Top motivierte Kollegen';
  const r = F.structureDesc(ad);
  assert.equal(r.structured, true); assert.equal(r.guessed, true);
  assert.deepEqual(r.sections.map(s => [s.kind, !!s.guess, s.blocks.map(b => b.type === 'list' ? b.items.length : 'p').join()]),
    [['intro', false, 'p'], ['aufgaben', true, '3'], ['profil', true, '3'], ['angebot', true, '4']]);
  assert.equal(r.sections[1].blocks[0].items[0], 'Unterstützung der Kollegen', 'nbsp entfernt');
  assert.equal(r.sections[3].blocks[0].items[2], 'Moderne Werkstätten & Verkaufsräume', 'amp; → &');
  // „Erfahrung in Reparatur und Wartung“ ist eine Anforderung, keine Aufgabe; zwei Leerzeichen vor „•“ trennen Listen
  const r2 = F.structureDesc('Sie bearbeiten Reparaturaufträge. •Abgeschlossene Ausbildung•Erfahrung in computergestützter Reparatur und Wartung•Kenntnisse in Montage und Diagnose•Lernbereitschaft  •Leistungsgerechte Vergütung•Moderner Arbeitsplatz•Top qualifizierte Kollegen');
  assert.deepEqual(r2.sections.map(s => [s.kind, s.blocks.map(b => b.type === 'list' ? b.items.length : 'p').join()]), [['intro', 'p'], ['profil', '4'], ['angebot', '3']]);
  // zu wenig Anhaltspunkte → keine Vermutung
  assert.equal(F.structureDesc('Text\n•Montag bis Freitag•Nähe Bahnhof').structured, false);
  // Anzeigen mit Überschriften werden nicht „vermutet“
  assert.equal(F.structureDesc(AD).guessed, undefined);
});

test('[lokal] Als Überschrift ausgezeichnete Zeilen (### / **…**) gelten auch lang als Überschrift; Zwischenüberschriften bleiben im Abschnitt', () => {
  const r = F.structureDesc('Intro\n### Unsere Benefits - Das bieten wir Ihnen \n- Urlaub\n**Geld & Finanzen**\n- Bonus\n### Ihre Aufgaben - Was Sie bei uns bewegen\n- Montage\n**www.firma.de/karriere**\nText');
  assert.deepEqual(r.sections.map(s => [s.kind, s.title]), [['intro', ''], ['angebot', 'Unsere Benefits - Das bieten wir Ihnen'], ['aufgaben', 'Ihre Aufgaben - Was Sie bei uns bewegen']]);
  assert.deepEqual(r.sections[1].blocks.map(b => b.type), ['list', 'sub', 'list']);
  assert.deepEqual(r.sections[2].blocks.map(b => b.text || b.items.join()), ['Montage', 'www.firma.de/karriere', 'Text'], 'Web-Adresse ist keine Überschrift');
  // ohne Auszeichnung bleibt ein langer Satz ein Satz
  assert.equal(F.structureDesc('Intro\nUnsere Benefits sind wirklich toll und das bieten wir Ihnen\n- x').structured, false);
  assert.equal(F.descKey('• Wartung'), 'Wartung'); assert.equal(F.descKey('3) Punkt'), 'Punkt');
});

test('[lokal] Lesehilfe-Schlagwörter: Schicht, Urlaub, Gehalt, Führerschein … inkl. „keine“; keine Fehltreffer, keine Überlappung', () => {
  const t = 'Wir bieten 30 Tage Urlaub, Urlaubsgeld, Bezahlung nach TVöD, 45.000 bis 55.000 € Jahresgehalt, 38,5-Stunden-Woche in Vollzeit, unbefristet. '
    + 'Keine Schichtarbeit, aber Rufbereitschaft. Führerschein Klasse B und C1E, Deutschkenntnisse Niveau B2, bundesweite Montageeinsätze, keine Zeitarbeit, Stundenlohn 20 €.';
  const k = F.descKeywords(t).map(r => t.slice(r.start, r.end));
  assert.deepEqual(k, ['30 Tage Urlaub', 'Urlaubsgeld', 'Bezahlung', 'TVöD', '45.000 bis 55.000 €', 'Jahresgehalt', '38,5-Stunden-Woche', 'Vollzeit', 'unbefristet',
    'Keine Schichtarbeit', 'Rufbereitschaft', 'Führerschein Klasse B und C1E', 'Deutschkenntnisse', 'Niveau B2', 'bundesweite', 'Montageeinsätze', 'keine Zeitarbeit', 'Stundenlohn', '20 €']);
  const g = 'Urlaubs- und Weihnachtsgeld, Schichtzuschläge';
  assert.deepEqual(F.descKeywords(g).map(r => g.slice(r.start, r.end)), ['Urlaubs', 'Weihnachtsgeld', 'Schichtzuschläge']);
  const d = 'Montag bis Freitag, gelegentlich Samstagsarbeit, Sonn- und Feiertage frei, Mo.-Fr. 7-16 Uhr, Sonntag, Wochenende, Spätdienst';
  assert.deepEqual(F.descKeywords(d).map(r => d.slice(r.start, r.end)), ['Montag bis Freitag', 'Samstagsarbeit', 'Sonn- und Feiertage', 'Mo.-Fr.', 'Sonntag', 'Wochenende', 'Spätdienst']);
  const no = 'Mit 150 Jahren Firmengeschichte und vielschichtigen Aufgaben – weltweit führend. Das lohnt sich! Inhalt der Stelle.';
  assert.deepEqual(F.descKeywords(no), [], 'Geschichte, vielschichtig, weltweit, lohnt, Inhalt');
  const r = F.descKeywords('30 Tage Urlaub');
  assert.equal(r.length, 1, 'eine Markierung, nicht „30 Tage Urlaub“ + „Urlaub“');
});
