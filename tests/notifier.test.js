// Simuliert: Benachrichtigungsdienst (Schritt 4). BA, Speicher und Telegram sind nachgebaut, kein Netzwerk.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeRedis } = require('./fake-redis');
const { MAX_DETAILS, runForUser, buildMessage, highlightsFor, wishMatches, SEEN_TTL, FUND_TTL } = require('../api/_lib/notifier');
const { fetchAllForSearch, fetchDetail, detailInfo, MAX_DESCRIPTION } = require('../api/_lib/ba');
const { FILTER_DEFAULTS } = require('../api/_lib/searches');

const DAY = 24 * 3600 * 1000;
const T0 = new Date('2026-12-11T06:30:00Z');   // 07:30 Berliner Zeit
const USER = { uid: '1001', name: 'Kai' };

let refCounter = 0;
const job = (o = {}) => ({
  referenznummer: o.ref || `R-${++refCounter}`, stellenangebotsTitel: 'Industriemechaniker (m/w/d)', hauptberuf: 'Industriemechaniker/in',
  firma: 'Muster GmbH', entfernung: 20, datumErsteVeroeffentlichung: '2026-11-20', vertragsdauer: 'UNBEFRISTET',
  arbeitszeitVollzeit: true, arbeitszeitSchichtNachtWochenende: false, stellenangebotsart: 'ARBEIT',
  stellenlokationen: [{ adresse: { ort: 'München' } }], ...o,
});
const search = (o = {}) => ({
  id: 'a'.repeat(16), name: 'Mechaniker', query: 'Mechaniker', location: 'München', radius: 30,
  filters: { ...FILTER_DEFAULTS }, wishWords: [], active: true, criteriaChangedAt: '2026-12-01T00:00:00.000Z', ...o,
});

function world() {
  const redis = fakeRedis();
  const sent = [];
  const telegram = { fail: null, async send(chatId, text, opts = {}) { if (this.fail) throw this.fail; sent.push({ chatId: String(chatId), text, silent: !!opts.silent }); } };
  const ba = { jobs: {}, fail: {} };   // je Such-ID
  const fetchBA = async s => { if (ba.fail[s.id]) throw new Error('BA antwortet mit 502'); const jobs = ba.jobs[s.id] || []; return { jobs, total: jobs.length, capped: false }; };
  const run = (searches, o = {}) => runForUser({ redis, telegram, fetchBA, fetchDetail: o.fetchDetail || null, statusMessage: !!o.status, user: USER, searches, now: o.now || T0, dry: !!o.dry, appUrl: 'https://app.example', sleep: async () => {} });
  const funde = () => Object.fromEntries((redis.data.get(`funde:${USER.uid}`)?.v || new Map()));
  return { redis, sent, telegram, ba, run, funde };
}

test('[simuliert] Erster Lauf: nur Ausgangsstand + Bestätigung, keine Stellen gemeldet', async () => {
  const w = world(); const s = search();
  w.ba.jobs[s.id] = [job(), job(), job()];
  const r = await w.run([s]);
  assert.equal(r.searches[0].status, 'ausgangsstand');
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].text, /Ausgangsstand gespeichert \(3 passende Stellen der letzten 28 Tage\)/);
  assert.equal(w.sent[0].chatId, USER.uid);
  assert.deepEqual(w.funde(), {});
});

test('[simuliert] Zweiter Lauf: nur die neue Stelle wird gemeldet und als Fund gespeichert; dritter Lauf: nichts', async () => {
  const w = world(); const s = search();
  const a = job(), b = job();
  w.ba.jobs[s.id] = [a];
  await w.run([s]);
  w.ba.jobs[s.id] = [a, b];
  const r = await w.run([s], { now: new Date(T0.getTime() + 12 * 3600e3) });
  assert.equal(r.found, 1);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1].text, /Mechaniker<\/b>: 1 neue Stelle/);
  assert.ok(w.sent[1].text.includes(b.referenznummer));    // Link enthält die Referenznummer
  assert.ok(!w.sent[1].text.includes(a.referenznummer));
  assert.deepEqual(Object.keys(w.funde()), [b.referenznummer]);
  const f = JSON.parse(w.funde()[b.referenznummer]);
  assert.equal(f.status, 'neu'); assert.equal(f.day, '2026-12-11'); assert.deepEqual(f.searchNames, ['Mechaniker']);
  await w.run([s], { now: new Date(T0.getTime() + 24 * 3600e3) });
  assert.equal(w.sent.length, 2, 'keine Nachricht, wenn nichts neu ist');
});

test('[simuliert] Filter wie in der App: Schichtarbeit/Teilzeit/befristet werden nicht gemeldet', async () => {
  const w = world(); const s = search({ filters: { ...FILTER_DEFAULTS, contract: 'permanent', partTime: false } });
  w.ba.jobs[s.id] = [];
  await w.run([s]);
  const ok = job(), shift = job({ arbeitszeitSchichtNachtWochenende: true }), fixed = job({ vertragsdauer: 'BEFRISTET' }),
    teil = job({ arbeitszeitVollzeit: false, arbeitszeitTeilzeitFlexibel: true });
  w.ba.jobs[s.id] = [ok, shift, fixed, teil];
  const r = await w.run([s]);
  assert.equal(r.searches[0].matched, 1);
  assert.deepEqual(Object.keys(w.funde()), [ok.referenznummer]);
});

test('[simuliert] Stelle passt zu zwei Suchen -> nur einmal gemeldet, mit „auch in“ und beiden Suchnamen', async () => {
  const w = world();
  const s1 = search(), s2 = search({ id: 'b'.repeat(16), name: 'Zweite Suche' });
  w.ba.jobs[s1.id] = []; w.ba.jobs[s2.id] = [];
  await w.run([s1, s2]);
  const both = job(), only2 = job();
  w.ba.jobs[s1.id] = [both]; w.ba.jobs[s2.id] = [both, only2];
  const r = await w.run([s1, s2]);
  assert.equal(r.found, 2);
  const msgs = w.sent.slice(2);
  assert.equal(msgs.length, 2);
  assert.equal(msgs.filter(m => m.text.includes(both.referenznummer)).length, 1, 'gemeinsame Stelle nur einmal');
  assert.match(msgs[0].text, /auch in: Zweite Suche/);
  assert.deepEqual(JSON.parse(w.funde()[both.referenznummer]).searchNames, ['Mechaniker', 'Zweite Suche']);
});

test('[simuliert] Früher schon gemeldete Stelle wird nicht noch einmal gemeldet (auch über andere Suche)', async () => {
  const w = world(); const s1 = search(), s2 = search({ id: 'b'.repeat(16), name: 'Zwei' });
  const x = job();
  w.ba.jobs[s1.id] = []; w.ba.jobs[s2.id] = [];
  await w.run([s1, s2]);
  w.ba.jobs[s1.id] = [x];
  await w.run([s1, s2]);
  const before = w.sent.length;
  w.ba.jobs[s2.id] = [x];        // taucht jetzt auch bei Suche 2 auf
  const r = await w.run([s1, s2]);
  assert.equal(r.found, 0);
  assert.equal(w.sent.length, before);
});

test('[simuliert] Kriterien geändert -> neuer Ausgangsstand, keine Stellen gemeldet; nur Wunschwörter geändert -> kein Neustart', async () => {
  const w = world(); let s = search();
  w.ba.jobs[s.id] = [job()];
  await w.run([s], { now: T0 });
  s = { ...s, location: 'Augsburg', criteriaChangedAt: new Date(T0.getTime() + 3600e3).toISOString() };
  w.ba.jobs[s.id] = [job(), job()];
  const r = await w.run([s], { now: new Date(T0.getTime() + 2 * 3600e3) });
  assert.equal(r.searches[0].status, 'ausgangsstand');
  assert.match(w.sent.at(-1).text, /Kriterien geändert, neuer Ausgangsstand gespeichert \(2 passende Stellen/);
  assert.equal(r.found, 0);
  s = { ...s, wishWords: ['SPS'] };    // criteriaChangedAt bleibt
  const r2 = await w.run([s], { now: new Date(T0.getTime() + 3 * 3600e3) });
  assert.equal(r2.searches[0].status, 'ok');
});

test('[simuliert] BA-Fehler: Merkliste bleibt unverändert, keine Nachricht; danach nicht alles als neu gemeldet', async () => {
  const w = world(); const s = search();
  const a = job();
  w.ba.jobs[s.id] = [a];
  await w.run([s]);
  w.ba.fail[s.id] = true;
  const r = await w.run([s]);
  assert.equal(r.searches[0].status, 'fehler');
  assert.match(r.errors[0], /BA-Abruf fehlgeschlagen/);
  assert.equal(w.sent.length, 1);
  w.ba.fail[s.id] = false;
  const r2 = await w.run([s]);
  assert.equal(r2.found, 0);
});

test('[simuliert] Pausierte Suche wird übersprungen (kein BA-Abruf, keine Nachricht)', async () => {
  const w = world(); const s = search({ active: false });
  w.ba.fail[s.id] = true;   // würde auffallen, wenn abgerufen würde
  const r = await w.run([s]);
  assert.equal(r.searches[0].status, 'pausiert');
  assert.equal(w.sent.length, 0);
});

test('[simuliert] Highlights: neu (heute/gestern), nah (inneres Drittel), Wunschwort; ⭐ erst ab 2 von 3', () => {
  const s = search({ radius: 30, wishWords: ['SPS', 'Hydraulik'] });
  const today = '2026-12-11';
  const h = o => highlightsFor(job(o), s, today);
  assert.deepEqual(h({ datumErsteVeroeffentlichung: '2026-12-10', entfernung: 10 }).list, ['neu', 'nah']);
  assert.equal(h({ datumErsteVeroeffentlichung: '2026-12-10', entfernung: 10 }).isHighlight, true);
  assert.equal(h({ datumErsteVeroeffentlichung: '2026-12-09', entfernung: 10 }).isHighlight, false, 'vorgestern ist nicht neu');
  assert.deepEqual(h({ entfernung: 10.1 }).list, []);
  assert.deepEqual(h({ entfernung: undefined, datumErsteVeroeffentlichung: '2026-12-11' }).list, ['neu'], 'ohne Entfernung nie „nah“');
  const w = h({ stellenangebotsTitel: 'SPS-Programmierer', entfernung: 5 });
  assert.deepEqual(w.list, ['nah', 'wunschwort']); assert.deepEqual(w.words, ['SPS']);
  assert.deepEqual(wishMatches(['sps'], ['Ersps Techniker']), [], 'nur am Wortanfang');
  assert.deepEqual(wishMatches(['hydraulik'], ['Mechaniker', 'Fachkraft Hydraulik/Pneumatik']), ['hydraulik']);
});

test('[simuliert] Nachricht: Highlights zuerst, max. 10 + „+N weitere“, HTML entschärft, Berliner Zeit, App-Link, < 4096 Zeichen', () => {
  const s = search({ name: 'Suche <b>&' });
  const funde = Array.from({ length: 13 }, (_, i) => ({ refnr: 'R' + i, title: (i === 12 ? '<script>x</script>' : 'T' + i).padEnd(200, 'x'),
    company: 'Firma'.padEnd(150, 'y'), location: 'Ort', distanceKm: 3, publishedAt: '2026-12-0' + (i % 9 + 1),
    link: `https://www.arbeitsagentur.de/jobsuche/jobdetail/R${i}`, highlights: i === 12 ? ['neu', 'nah'] : [], wishHits: [], hl: i === 12 }));
  const t = buildMessage(s, funde, { appUrl: 'https://app.example', now: T0 });
  assert.ok(t.length < 4096, `Länge ${t.length}`);
  assert.match(t, /Suche &lt;b&gt;&amp;<\/b>: 13 neue Stellen \(⭐ 1 Highlight\)/);
  assert.ok(!t.includes('<script>'));
  assert.match(t.slice(t.indexOf('<a href=')), /^<a href="https:\/\/www\.arbeitsagentur\.de\/jobsuche\/jobdetail\/R12"/, 'Highlight steht oben');
  assert.ok(!t.includes('jobdetail/R0"') && !t.includes('jobdetail/R9"'), 'älteste ohne Highlight fallen unter „weitere“');
  assert.match(t, /\+3 weitere/);
  assert.match(t, /📱 Alle Funde in der App: https:\/\/app\.example\/#funde/);
  assert.match(t, /11\.12\.2026, 07:30/);
  assert.equal((t.match(/<a href=/g) || []).length, 10);
});

test('[simuliert] Merkliste: Stelle 30 Tage nach letztem Auftauchen gelöscht, vorher nicht; Funde nach 60 Tagen gelöscht', async () => {
  const w = world(); const s = search();
  const a = job(), b = job();
  w.ba.jobs[s.id] = [a];
  await w.run([s], { now: T0 });
  w.ba.jobs[s.id] = [b];                                   // a verschwindet, b ist neu
  await w.run([s], { now: new Date(T0.getTime() + DAY) });
  const seen = () => [...w.redis.data.get(`seen:${USER.uid}:${s.id}`).v.keys()];
  await w.run([s], { now: new Date(T0.getTime() + 29 * DAY) });
  assert.ok(seen().includes(a.referenznummer), 'nach 28 Tagen noch gemerkt');
  await w.run([s], { now: new Date(T0.getTime() + 31 * DAY) });
  assert.ok(!seen().includes(a.referenznummer), 'nach > 30 Tagen gelöscht');
  assert.ok(seen().includes(b.referenznummer));
  assert.ok(w.funde()[b.referenznummer]);
  await w.run([s], { now: new Date(T0.getTime() + DAY + FUND_TTL * 1000 + 1000) });
  assert.equal(w.funde()[b.referenznummer], undefined, 'Fund nach 60 Tagen gelöscht');
  assert.equal(SEEN_TTL, 30 * 24 * 3600);
});

test('[simuliert] Probelauf: speichert nichts, sendet nichts, liefert Nachrichtentext', async () => {
  const w = world(); const s = search();
  w.ba.jobs[s.id] = [job()];
  await w.run([s]);
  w.ba.jobs[s.id].push(job({ ref: 'NEU-1' }));
  const snapshot = JSON.stringify([...w.redis.data].map(([k, e]) => [k, e.v instanceof Map ? [...e.v] : e.v instanceof Set ? [...e.v] : e.v]));
  const callsBefore = w.redis.calls.length;
  const r = await w.run([s], { dry: true });
  const writes = w.redis.calls.slice(callsBefore).filter(c => !['GET', 'HGETALL', 'HMGET', 'ZRANGEBYSCORE'].includes(String(c[0]).toUpperCase()));
  assert.deepEqual(writes, []);
  assert.equal(JSON.stringify([...w.redis.data].map(([k, e]) => [k, e.v instanceof Map ? [...e.v] : e.v instanceof Set ? [...e.v] : e.v])), snapshot);
  assert.equal(w.sent.length, 1);
  assert.equal(r.found, 1);
  assert.match(r.messages[0].text, /NEU-1/);
  const again = await w.run([s]);      // echter Lauf danach meldet sie wirklich
  assert.equal(again.found, 1);
});

test('[simuliert] Telegram blockiert (403): Funde trotzdem gespeichert, Fehler im Bericht', async () => {
  const w = world(); const s = search();
  w.ba.jobs[s.id] = [];
  await w.run([s]);
  w.ba.jobs[s.id] = [job({ ref: 'X-9' })];
  w.telegram.fail = Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
  const r = await w.run([s]);
  assert.equal(r.sent, 0);
  assert.match(r.errors[0], /Telegram/);
  assert.ok(w.funde()['X-9']);
});

// --- BA-Abruf ---
function fakeFetch(pages, { failPage, failTimes = 99 } = {}) {
  const calls = [];
  let fails = 0;
  const f = async url => {
    const u = new URL(url); calls.push(u.searchParams);
    const p = Number(u.searchParams.get('page'));
    if (p === failPage && fails++ < failTimes) return { ok: false, status: 502, json: async () => ({}) };
    return { ok: true, json: async () => ({ ergebnisliste: pages[p - 1] || [], maxErgebnisse: pages.flat().length }) };
  };
  return { f, calls };
}
const many = n => Array.from({ length: n }, () => job());

test('[simuliert] BA-Abruf: holt alle Seiten, setzt veroeffentlichtseit=28 und die Server-Filter', async () => {
  const pages = [many(100), many(100), many(37)];
  const { f, calls } = fakeFetch(pages);
  const r = await fetchAllForSearch(search({ filters: { ...FILTER_DEFAULTS, hideTemp: true, hideTraining: true, hideRecruiter: true } }), { fetchImpl: f });
  assert.equal(r.jobs.length, 237);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(c => c.get('page')), ['1', '2', '3']);
  const c = calls[0];
  assert.equal(c.get('veroeffentlichtseit'), '28'); assert.equal(c.get('size'), '100');
  assert.equal(c.get('zeitarbeit'), 'false'); assert.equal(c.get('angebotsart'), '1'); assert.equal(c.get('pav'), 'false');
  assert.equal(c.get('was'), 'Mechaniker'); assert.equal(c.get('wo'), 'München'); assert.equal(c.get('umkreis'), '30');
  const { f: f2, calls: c2 } = fakeFetch([many(5)]);
  await fetchAllForSearch(search({ filters: { ...FILTER_DEFAULTS, hideTemp: false, hideTraining: false, hideRecruiter: false } }), { fetchImpl: f2 });
  assert.equal(c2[0].has('zeitarbeit'), false); assert.equal(c2[0].has('angebotsart'), false); assert.equal(c2[0].has('pav'), false);
});

test('[simuliert] BA-Abruf: Seite schlägt zweimal fehl -> ganze Suche fehlgeschlagen; einmal -> Wiederholung klappt', async () => {
  await assert.rejects(fetchAllForSearch(search(), { fetchImpl: fakeFetch([many(100), many(10)], { failPage: 2 }).f }), /502/);
  const r = await fetchAllForSearch(search(), { fetchImpl: fakeFetch([many(100), many(10)], { failPage: 2, failTimes: 1 }).f });
  assert.equal(r.jobs.length, 110);
});

test('[simuliert] BA-Abruf: doppelte Referenznummern (Seitenverschiebung) werden nur einmal gezählt', async () => {
  const p1 = many(100);
  const r = await fetchAllForSearch(search(), { fetchImpl: fakeFetch([p1, [p1[99], ...many(5)]]).f });
  assert.equal(r.jobs.length, 105);
});

test('[simuliert] Ausschlusswörter in der automatischen Suche: Stelle wird nicht gemeldet, Anzahl steht im Bericht', async () => {
  const w = world(); const s = search({ filters: { ...FILTER_DEFAULTS, excludeWords: ['Vertrieb', 'Lager*'] } });
  w.ba.jobs[s.id] = [];
  await w.run([s]);
  const ok = job(), v = job({ stellenangebotsTitel: 'Mechaniker Vertrieb (m/w/d)' }), l = job({ hauptberuf: 'Lagerist/in' }),
    neg = job({ stellenangebotsTitel: 'Mechaniker – kein Vertrieb' });
  w.ba.jobs[s.id] = [ok, v, l, neg];
  const r = await w.run([s]);
  assert.equal(r.searches[0].matched, 2);
  assert.equal(r.searches[0].excluded, 2);
  assert.deepEqual(Object.keys(w.funde()).sort(), [ok.referenznummer, neg.referenznummer].sort());
});

test('[simuliert] Fund-Zusatzinfos: Lohn, Vertrag, Arbeitszeit, Eintritt aus den BA-Feldern', () => {
  const { fundDetails } = require('../api/_lib/notifier');
  const d = (o, title = 'Mechaniker') => fundDetails(job(o), title, '2026-12-11');
  assert.equal(d({ verguetungsangabe: 'STUNDENLOHN', gehaltsspanneVon: 18.09, gehaltsspanneBis: 22.97 }).pay, '18,09–22,97 €/Std.');
  assert.equal(d({ verguetungsangabe: 'STUNDENLOHN', gehaltsspanneVon: 22, gehaltsspanneBis: 26 }).pay, '22–26 €/Std.');
  assert.equal(d({ verguetungsangabe: 'JAHRESGEHALT', gehaltsspanneVon: 42000, gehaltsspanneBis: 55000 }).pay, '42.000–55.000 €/Jahr');
  assert.equal(d({ verguetungsangabe: 'JAHRESGEHALT', festgehalt: 40000 }).pay, '40.000 €/Jahr');
  assert.equal(d({ verguetungsangabe: 'KEINE_ANGABEN' }).pay, null);
  assert.equal(d({ verguetungsangabe: 'STUNDENLOHN', gehaltsspanneVon: 0 }).pay, null, '0 ist keine Angabe');
  assert.equal(d({ vertragsdauer: 'BEFRISTET', befristungInMonaten: 12 }).contract, 'befristet 12 Mon.');
  assert.equal(d({ vertragsdauer: 'KEINE_ANGABE' }).contract, 'Vertrag k. A.');
  assert.equal(d({ arbeitszeitVollzeit: true, arbeitszeitTeilzeitAbend: true }).workTime, 'Voll-/Teilzeit');
  assert.equal(d({ arbeitszeitVollzeit: undefined }).workTime, null);
  assert.equal(d({ eintrittszeitraum: { von: '2026-11-01' } }).start, 'ab sofort');
  assert.equal(d({ eintrittszeitraum: { von: '2026-12-20' } }).start, 'ab 20.12.');
  assert.equal(d({ eintrittszeitraum: { von: '2027-02-01' } }).start, 'ab 01.02.2027');
});

test('[simuliert] Fund-Zusatzinfo „Beruf laut BA passt nicht zum Titel“: nur bei echter Abweichung', () => {
  const { professionMismatch: m } = require('../api/_lib/notifier');
  assert.equal(m('Mechaniker (m/w/d)', 'Elektroniker/in - Betriebstechnik'), true);
  assert.equal(m('Koch m/w/d - JETZT EINSATZBAR', 'Helfer/in - Küche'), true);
  assert.equal(m('Super Koch m/w/d gesucht', 'Koch/Köchin'), false);
  assert.equal(m('Mechaniker (m/w/d)', 'Industriemechaniker/in'), false);
  assert.equal(m('Feinwerkmechaniker', 'Feinmechaniker/in - Feingerätebau'), false);
  assert.equal(m('Elektroniker (m/w/d)', 'Elektroinstallateur/in'), false);
  assert.equal(m('Mechaniker', ''), false, 'ohne Beruf keine Warnung');
});

test('[simuliert] Neue Funde werden mit Zusatzinfos gespeichert; Telegram-Zeile nennt den Lohn', async () => {
  const w = world(); const s = search();
  w.ba.jobs[s.id] = [];
  await w.run([s]);
  w.ba.jobs[s.id] = [job({ ref: 'P-1', verguetungsangabe: 'STUNDENLOHN', gehaltsspanneVon: 22, gehaltsspanneBis: 26, hauptberuf: 'Elektroniker/in' })];
  await w.run([s]);
  const f = JSON.parse(w.funde()['P-1']);
  assert.equal(f.pay, '22–26 €/Std.'); assert.equal(f.contract, 'unbefristet'); assert.equal(f.workTime, 'Vollzeit');
  assert.equal(f.profession, 'Elektroniker/in'); assert.equal(f.professionMismatch, true);
  assert.match(w.sent.at(-1).text, /💶 22–26 € pro Std\./);
});


test('[simuliert] Neue Funde bekommen Anzeigentext + amtliche Kennzeichen; Fehler einzelner Abrufe stören nicht', async () => {
  const w = world(); const s = search();
  const a = job(), b = job(), c = job();
  w.ba.jobs[s.id] = [a];
  await w.run([s]);
  w.ba.jobs[s.id] = [a, b, c];
  const asked = [];
  const fetchDetail = async ref => {
    asked.push(ref);
    if (ref === c.referenznummer) throw new Error('BA antwortet mit 502');
    return { stellenangebotsBeschreibung: '  Wir suchen dich.\nZeitarbeit bei Kunden.  ', istArbeitnehmerUeberlassung: true, istPrivateArbeitsvermittlung: false };
  };
  const r = await w.run([s], { now: new Date(T0.getTime() + 12 * 3600e3), fetchDetail });
  assert.deepEqual(asked.sort(), [b.referenznummer, c.referenznummer].sort(), 'nur neue Stellen abgefragt');
  assert.deepEqual(r.details, { loaded: 1, failed: 1, skipped: 0 });
  assert.equal(w.sent.length, 2, 'Meldung kommt trotz Fehler');
  const fb = JSON.parse(w.funde()[b.referenznummer]), fc = JSON.parse(w.funde()[c.referenznummer]);
  assert.equal(fb.description, 'Wir suchen dich.\nZeitarbeit bei Kunden.');
  assert.equal(fb.temp, true); assert.equal(fb.agency, false);
  assert.equal(fc.description, undefined, 'ohne Text gespeichert, App lädt nach');
});

test('[simuliert] Anzeigentexte: höchstens MAX_DETAILS je Lauf, Probelauf fragt nichts ab', async () => {
  const w = world(); const s = search();
  w.ba.jobs[s.id] = [job()];
  await w.run([s]);
  w.ba.jobs[s.id] = Array.from({ length: MAX_DETAILS + 5 }, () => job());
  let n = 0;
  const fetchDetail = async () => { n++; return { stellenangebotsBeschreibung: 'x' }; };
  await w.run([s], { now: new Date(T0.getTime() + 3600e3), dry: true, fetchDetail });
  assert.equal(n, 0, 'Probelauf');
  const r = await w.run([s], { now: new Date(T0.getTime() + 7200e3), fetchDetail });
  assert.equal(n, MAX_DETAILS);
  assert.deepEqual(r.details, { loaded: MAX_DETAILS, failed: 0, skipped: 5 });
});

test('[simuliert] BA-Detailabfrage: v4 mit base64-Referenz, Fehler sauber, Text gekürzt, nur echte true-Werte', async () => {
  let url;
  const ok = body => async u => { url = u; return { ok: true, status: 200, json: async () => body }; };
  const d = await fetchDetail('13181-WIR-21902.3-S', { fetchImpl: ok({ stellenangebotsBeschreibung: 'Text' }) });
  assert.equal(url, 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v4/jobdetails/' + encodeURIComponent(Buffer.from('13181-WIR-21902.3-S').toString('base64')));
  assert.equal(d.stellenangebotsBeschreibung, 'Text');
  await assert.rejects(fetchDetail('a b', { fetchImpl: ok({}) }), e => e.status === 400);
  await assert.rejects(fetchDetail('R-1', { fetchImpl: async () => ({ ok: false, status: 404 }) }), e => e.status === 404);
  await assert.rejects(fetchDetail('R-1', { fetchImpl: async () => ({ ok: false, status: 403 }) }), e => e.status === 502);
  await assert.rejects(fetchDetail('R-1', { fetchImpl: async () => { throw new Error('netz'); } }), e => e.status === 502);
  const long = detailInfo({ stellenangebotsBeschreibung: 'a'.repeat(MAX_DESCRIPTION + 50), istArbeitnehmerUeberlassung: 'true' });
  assert.equal(long.description.length, MAX_DESCRIPTION + 2);
  assert.equal(long.temp, false, 'nur echtes true zählt');
  assert.deepEqual(detailInfo({}), { description: '', temp: false, agency: false });
});


test('[simuliert] Lebenszeichen (Zeitplan): ohne neue Stellen stille Nachricht mit Zahlen je Suche; mit neuen Stellen keine Extra-Nachricht', async () => {
  const w = world(); const s = search(), p = search({ id: 'b'.repeat(16), name: 'Pausiert', active: false });
  const a = job();
  w.ba.jobs[s.id] = [a];
  await w.run([s, p], { status: true });                       // Ausgangsstand: nur dessen Bestätigung
  assert.equal(w.sent.length, 1); assert.match(w.sent[0].text, /Ausgangsstand/);
  await w.run([s, p], { status: true, now: new Date(T0.getTime() + 3600e3) });
  assert.equal(w.sent.length, 2);
  const m = w.sent[1];
  assert.equal(m.silent, true, 'ohne Ton');
  assert.match(m.text, /✅ Automatischer Lauf 11\.12\.2026, 08:30: keine neuen Stellen\./);
  assert.match(m.text, /• Mechaniker: 1 geprüft, 1 passend/); assert.match(m.text, /• Pausiert: pausiert/);
  w.ba.jobs[s.id] = [a, job()];
  await w.run([s, p], { status: true, now: new Date(T0.getTime() + 7200e3) });
  assert.equal(w.sent.length, 3); assert.match(w.sent[2].text, /1 neue Stelle/); assert.equal(w.sent[2].silent, false);
  // App-Knopf (ohne status): weiterhin keine Nachricht, wenn nichts neu ist
  await w.run([s, p], { now: new Date(T0.getTime() + 9000e3) });
  assert.equal(w.sent.length, 3);
});

test('[simuliert] Lebenszeichen: Fehler kommen MIT Ton (auch neben Fund-Nachrichten); alles pausiert → gar keine Nachricht', async () => {
  const w = world(); const s1 = search(), s2 = search({ id: 'c'.repeat(16), name: 'Zweite' });
  w.ba.jobs[s1.id] = [job()]; w.ba.jobs[s2.id] = [job()];
  await w.run([s1, s2], { status: true });
  const before = w.sent.length;
  w.ba.jobs[s1.id] = [...w.ba.jobs[s1.id], job()];
  w.ba.fail[s2.id] = true;
  await w.run([s1, s2], { status: true, now: new Date(T0.getTime() + 3600e3) });
  const msgs = w.sent.slice(before);
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].text, /1 neue Stelle/);
  assert.match(msgs[1].text, /⚠️ Automatischer Lauf .*: Problem\n• Zweite: BA-Abruf fehlgeschlagen: BA antwortet mit 502/);
  assert.equal(msgs[1].silent, false);
  const w2 = world(); const off = search({ active: false });
  await w2.run([off], { status: true });
  assert.equal(w2.sent.length, 0);
});


test('[simuliert] Telegram: Lohn ohne „/“ (sonst macht Telegram einen Bot-Befehl daraus), App-Text bleibt „€/Std.“', () => {
  const f = { refnr: 'P-1', title: 'T', company: 'F', location: 'O', distanceKm: 3, link: 'https://x', highlights: [], wishHits: [], hl: false,
    pay: '20–21 €/Std.' };
  const text = buildMessage(search(), [f, { ...f, refnr: 'P-2', pay: '48.000 €/Jahr' }, { ...f, refnr: 'P-3', pay: '3.000 €/Monat' }], { appUrl: 'https://a', now: T0 });
  assert.match(text, /💶 20–21 € pro Std\./); assert.match(text, /48\.000 € pro Jahr/); assert.match(text, /3\.000 € pro Monat/);
  assert.doesNotMatch(text.replace(/<[^>]+>/g, '').replace(/https?:\/\/\S+/g, ''), /\/[A-Za-z]/, 'kein „/Wort“ außerhalb von Links');
  assert.equal(f.pay, '20–21 €/Std.');
});

test('[simuliert] Zeitplan-Lauf mit neuen Stellen: Suchen ohne Neues stehen unten in der Nachricht („Ohne neue Stellen“)', async () => {
  const w = world();
  const s1 = search(), s2 = search({ id: 'c'.repeat(16), name: 'Industriemechaniker' }),
    s3 = search({ id: 'd'.repeat(16), name: 'Dritte' }), p = search({ id: 'b'.repeat(16), name: 'Pausiert', active: false });
  const shared = job();
  w.ba.jobs[s1.id] = [job()]; w.ba.jobs[s2.id] = [job(), job()]; w.ba.jobs[s3.id] = [];
  await w.run([s1, s2, s3, p], { status: true });                // Ausgangsstand
  const before = w.sent.length;
  w.ba.jobs[s1.id] = [...w.ba.jobs[s1.id], job()];
  w.ba.jobs[s3.id] = [shared]; w.ba.jobs[s1.id].push(shared);     // gleiche Stelle in s1 und s3 → s3 hatte etwas Neues
  await w.run([s1, s2, s3, p], { status: true, now: new Date(T0.getTime() + 3600e3) });
  const msgs = w.sent.slice(before);
  assert.equal(msgs.length, 1, 'keine Extra-Nachricht');
  assert.match(msgs[0].text, /2 neue Stellen/);
  assert.match(msgs[0].text, /\n\nOhne neue Stellen:\n• Industriemechaniker: 2 geprüft, 2 passend\n• Pausiert: pausiert$/);
  assert.doesNotMatch(msgs[0].text, /• Dritte/, 'Suche mit gemeldeter (geteilter) Stelle zählt nicht als „ohne“');
  // App-Knopf (ohne Zeitplan): keine Zusatzzeilen
  w.ba.jobs[s1.id] = [...w.ba.jobs[s1.id], job()];
  await w.run([s1, s2, s3, p], { now: new Date(T0.getTime() + 7200e3) });
  assert.doesNotMatch(w.sent.at(-1).text, /Ohne neue Stellen/);
});

test('[simuliert] Veröffentlicht: automatische Suche zählt/meldet nur Stellen bis maxAgeDays (Datum des Laufs, Berlin)', async () => {
  const w = world(); const s = search({ filters: { ...FILTER_DEFAULTS, maxAgeDays: 3 } });
  // T0 = 11.12. 07:30 Berlin → 3 Tage = ab 08.12.
  w.ba.jobs[s.id] = [job({ datumErsteVeroeffentlichung: '2026-12-11' }), job({ datumErsteVeroeffentlichung: '2026-12-08' }),
    job({ datumErsteVeroeffentlichung: '2026-12-07' }), job({ datumErsteVeroeffentlichung: '2026-11-20' })];
  await w.run([s]);
  assert.match(w.sent[0].text, /Ausgangsstand gespeichert \(2 passende Stellen der letzten 3 Tage\)/);
  // nächster Lauf: neue alte Stelle (z. B. erst jetzt im Umkreis) wird nicht gemeldet, neue frische schon
  w.ba.jobs[s.id].push(job({ ref: 'ALT', datumErsteVeroeffentlichung: '2026-12-01' }), job({ ref: 'NEU', datumErsteVeroeffentlichung: '2026-12-11' }));
  const r = await w.run([s], { now: new Date(T0.getTime() + 3600e3) });
  assert.deepEqual(Object.keys(w.funde()), ['NEU']);
  assert.equal(r.searches[0].status !== 'ausgangsstand', true);
  const w1 = world(); const s1 = search({ filters: { ...FILTER_DEFAULTS, maxAgeDays: 1 } });
  w1.ba.jobs[s1.id] = [job({ datumErsteVeroeffentlichung: '2026-12-10' })];
  await w1.run([s1]);
  assert.match(w1.sent[0].text, /\(1 passende Stelle von heute und gestern\)/);
});
