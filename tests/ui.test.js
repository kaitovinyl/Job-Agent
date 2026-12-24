// Simulierte Browser-Tests: echtes Chromium (Playwright) lädt index.html,
// die BA-Antwort (/api/ba-jobs) wird mit der Beispieldatei nachgestellt.
// Ohne Playwright werden die Tests als NICHT TESTBAR übersprungen.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { fixture } = require('./load-app');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* nicht installiert */ }
const skip = chromium ? false : 'Playwright nicht installiert';

const HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'));
const FILTERS_JS = fs.readFileSync(path.join(__dirname, '..', 'filters.js'));
const TOGGLE = k => `[data-toggle="${k}"] .toggle-switch`;

// Eine Sitzung = Server + Browser + Zähler der abgefangenen API-Anfragen
async function session(t, opts = {}) {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/filters.js')) { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(FILTERS_JS); }
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML);
  });
  await new Promise(res => srv.listen(0, res));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const s = { reqs: [], mode: 'ok', dialogs: [], page, filterClosed: !!opts.filterClosed };
  page.on('dialog', d => { s.dialogs.push(d.message()); d.dismiss(); });
  await page.route('**/api/ba-jobs*', async route => {
    const u = new URL(route.request().url());
    s.reqs.push(u.searchParams);
    if (s.mode === 'fail') return route.fulfill({ status: 502, body: '{}' });
    // Simulation der BA: zeitarbeit=false entfernt die Agenturen der Beispieldatei
    const pageNo = Number(u.searchParams.get('page') || 1);
    if (s.failFromPage && pageNo >= s.failFromPage) return route.fulfill({ status: 502, body: '{}' });
    if (s.bulk) {   // Massendaten: 100 Stellen pro Seite, insgesamt s.bulk Stellen
      const start = (pageNo - 1) * 100, n = Math.max(0, Math.min(100, s.bulk - start));
      const jobs = Array.from({ length: n }, (_, i) => ({ ...fixture().ergebnisliste[1], referenznummer: `B-${start + i}`, stellenangebotsTitel: `Industriemechaniker ${start + i} (m/w/d)` }));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ergebnisliste: jobs, maxErgebnisse: s.bulk }) });
    }
    const list = fixture().ergebnisliste.filter(j =>
      u.searchParams.get('zeitarbeit') !== 'false' || !/Randstad|Walter/.test(j.firma))
      .map(j => pageNo > 1 ? { ...j, referenznummer: `${j.referenznummer}-p${pageNo}` } : j);
    if (s.extraTraining && pageNo === 1) list.push({ ...fixture().ergebnisliste[1], stellenangebotsTitel: 'Ausbildung Industriemechaniker (m/w/d)', stellenangebotsart: 'AUSBILDUNG', firma: 'Lehrbetrieb GmbH', referenznummer: 'T-1' });
    if (u.searchParams.get('angebotsart') === '1') for (let i = list.length - 1; i >= 0; i--) if (list[i].stellenangebotsart !== 'ARBEIT') list.splice(i, 1);
    if (s.extraList && pageNo === 1) list.push(...s.extraList);
    if (s.extraJob && pageNo === 1) list.push({ ...fixture().ergebnisliste[1], stellenangebotsTitel: 'Mechatroniker (m/w/d)', hauptberuf: 'Mechatroniker/in', firma: 'Siemens AG', referenznummer: 'X-1' });
    if (pageNo > 1 && s.delayPage2) await new Promise(r => setTimeout(r, s.delayPage2));
    if (pageNo > 1 && s.failPage2) return route.fulfill({ status: 502, body: '{}' });
    const maxErgebnisse = u.searchParams.get('zeitarbeit') === 'false' ? 162 : 574;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ergebnisliste: list, maxErgebnisse }) });
  });
  // Die App ist nur mit Anmeldung nutzbar: angemeldet, aber ohne gespeicherte Suchen und Funde
  const j = b => r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  await page.route('**/api/auth*', j({ user: { uid: '42', name: 'Kai', isAdmin: true } }));
  await page.route('**/api/searches*', j({ searches: [], max: 3 }));
  await page.route('**/api/funde*', j({ funde: [] }));
  await page.route('**/api/anfahrt*', j({ home: null }));
  await page.addInitScript(() => { try { localStorage.setItem('app.session', 's'.repeat(64)); } catch {} });
  t.after(async () => { await browser.close(); srv.close(); });
  // Filterbereich offen (Standard ist zu); eigene Tests prüfen das Zuklappen
  if (!s.filterClosed) await page.addInitScript(() => { try { localStorage.setItem('jobagent.filterOpen', '1'); } catch {} });
  await page.goto(`http://localhost:${srv.address().port}/`);
  s.text = () => page.evaluate(() => document.getElementById('results-section').innerText);
  s.search = async () => {
    await page.fill('#q', 'Industriemechaniker'); await page.fill('#loc', 'München');
    await page.click('#btn-search'); await page.waitForTimeout(1200);
  };
  s.toggle = async k => { await page.click(TOGGLE(k)); await page.waitForTimeout(1000); };
  // Schicht-/Nacht-Filter öffnen, damit alle 3 Beispieljobs sichtbar sind
  s.openConditions = async () => { await page.click(TOGGLE('hideShift')); };   // Schicht-Ausblenden AUS
  s.checked = k => page.evaluate(id => document.getElementById(id).checked, 't-' + k);
  // Ältere Tests gehen von „alles sichtbar“ aus (Standard bis 14.12.26): Teilzeit an, Zeitarbeit/Ausbildung nicht ausblenden.
  // Vor der ersten Suche löst das keine Anfrage aus. Eigene Tests prüfen die neuen Standardwerte (newDefaults).
  if (!opts.newDefaults && !s.filterClosed) for (const k of ['partTime', 'hideTemp', 'hideRecruiter', 'hideTraining']) await page.click(TOGGLE(k));
  return s;
}

test('[simuliert] UI: Suche ohne Zeitarbeitsfilter sendet kein zeitarbeit, alle Jobs sichtbar', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  assert.equal(s.reqs.length, 1);
  assert.equal(s.reqs[0].has('zeitarbeit'), false);
  const txt = await s.text();
  for (const f of ['Randstad', 'Walter-Fach-Kraft', 'Younivers']) assert.match(txt, new RegExp(f));
  assert.match(txt, /vermutet/);
});

test('[simuliert] UI: Schalter AN löst neue Anfrage mit zeitarbeit=false aus, AUS erneut ohne', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  await s.toggle('hideTemp');
  assert.equal(s.reqs.length, 2);
  assert.equal(s.reqs[1].get('zeitarbeit'), 'false');
  assert.equal(s.reqs[1].get('was'), 'Industriemechaniker');
  let txt = await s.text();
  assert.doesNotMatch(txt, /Randstad|Walter-Fach-Kraft/);
  assert.match(txt, /Younivers/);
  await s.toggle('hideTemp');
  assert.equal(s.reqs.length, 3);
  assert.equal(s.reqs[2].has('zeitarbeit'), false);
  assert.match(await s.text(), /Randstad/);
});

test('[simuliert] UI: Schalter schon vor der Suche AN -> erste Anfrage enthält zeitarbeit=false', { skip }, async t => {
  const s = await session(t);
  await s.toggle('hideTemp'); // vor der Suche: noch keine Anfrage
  assert.equal(s.reqs.length, 0);
  await s.search();
  assert.equal(s.reqs.length, 1);
  assert.equal(s.reqs[0].get('zeitarbeit'), 'false');
});

test('[simuliert] UI: Neuabruf schlägt fehl -> alte Ergebnisse bleiben, Schalter springt zurück, Hinweis', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  s.mode = 'fail';
  await s.toggle('hideTemp');
  assert.equal(s.reqs.length, 2);
  assert.equal(await s.checked('hideTemp'), false);
  assert.equal(s.dialogs.length, 1);
  assert.match(await s.text(), /Randstad/);
});

test('[simuliert] UI: Reset stellt die Standardwerte her (ohne Zeitarbeit, ohne Ausbildung) und wiederholt die letzte Suche', { skip }, async t => {
  const s = await session(t);                         // Start: alles sichtbar
  await s.openConditions(); await s.search();
  assert.equal(s.reqs[0].has('zeitarbeit'), false);
  await s.page.click('#btn-reset'); await s.page.waitForTimeout(1200);
  assert.equal(s.reqs.length, 2);
  assert.equal(s.reqs[1].get('zeitarbeit'), 'false'); assert.equal(s.reqs[1].get('angebotsart'), '1');
  assert.equal(s.reqs[1].get('was'), 'Industriemechaniker');
  assert.equal(await s.checked('hideTemp'), true); assert.equal(await s.checked('hideTraining'), true);
  assert.equal(await s.checked('partTime'), false); assert.equal(await s.checked('fullTime'), true);
});

test('[simuliert] UI: Suche schlägt fehl -> Fallback auf Testdaten, Schalter löst keinen Neuabruf aus', { skip }, async t => {
  const s = await session(t);
  s.mode = 'fail';
  await s.search();
  assert.equal(s.reqs.length, 1);
  await s.toggle('hideTemp');
  assert.equal(s.reqs.length, 1);
});

test('[simuliert] UI: BA-Gesamtzahl wird angezeigt und ändert sich mit dem Zeitarbeitsfilter', { skip }, async t => {
  const s = await session(t);
  await s.search();
  assert.match(await s.text(), /574\s+BA-Treffer gesamt/);
  await s.toggle('hideTemp');
  assert.match(await s.text(), /162\s+BA-Treffer gesamt/);
});

test('[simuliert] UI: Ein Schalter für Schicht-/Nacht-/Wochenendarbeit (kein separater Nacht-Schalter)', { skip }, async t => {
  const s = await session(t);
  await s.search();
  assert.equal(await s.page.locator('[data-toggle="showNight"]').count(), 0);
  assert.doesNotMatch(await s.text(), /Walter-Fach-Kraft/);   // Schicht-Job standardmäßig ausgeblendet
  await s.toggle('hideShift');                                // ein Tipp genügt
  assert.match(await s.text(), /Walter-Fach-Kraft/);
  await s.toggle('hideShift');
  assert.doesNotMatch(await s.text(), /Walter-Fach-Kraft/);
});

test('[simuliert] UI: Unter den Treffern gibt es keine wegklickbaren Filter-Chips mehr; Badge zählt weiter', { skip }, async t => {
  const s = await session(t);
  await s.search();
  // Info-Chips in den Karten (Lohn, Vertrag …) sind keine Filter-Chips
  assert.equal(await s.page.locator('.chip__remove, #results-chips, .chip:not(.job-card .chip):not(.filter-summary .chip)').count(), 0);
  assert.equal((await s.page.locator('#filter-badge').innerText()).trim(), '2');   // Schicht-Filter + Radius
  await s.openConditions();                                                        // Schicht-Filter per Schalter aufheben
  assert.match(await s.text(), /Walter-Fach-Kraft/);
  assert.equal((await s.page.locator('#filter-badge').innerText()).trim(), '1');
});

test('[simuliert] UI: Reise-/Rufbereitschaft sind entfernt (Schalter und Chips)', { skip }, async t => {
  const s = await session(t);
  await s.search();
  assert.equal(await s.page.locator('[data-toggle="showTravel"], [data-toggle="showOnCall"]').count(), 0);
  assert.doesNotMatch(await s.page.evaluate(() => document.body.innerText), /Reisebereitschaft|Rufbereitschaft/);
});

const geprueft = async s => Number((await s.text()).match(/(\d+)\s+Stellen geladen/)[1]);

test('[simuliert] UI: Erste Anfrage holt 100 Stellen, Knopf "Weitere Stellen von der BA laden" zeigt Stand', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  assert.equal(s.reqs[0].get('size'), '100');
  assert.equal(s.reqs[0].has('page'), false);
  assert.match(await s.text(), /3 von 574 BA-Treffern geladen/);
  assert.match(await s.text(), /Nächste 100 laden/);
  assert.match(await s.text(), /Alle restlichen laden/);
});

test('[simuliert] UI: Nachladen holt page=2 mit gleicher Suche und hängt Stellen an', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1000);
  assert.equal(s.reqs.length, 2);
  assert.equal(s.reqs[1].get('page'), '2');
  assert.equal(s.reqs[1].get('was'), 'Industriemechaniker');
  assert.equal(s.reqs[1].get('size'), '100');
  assert.equal(await geprueft(s), 6);
  assert.match(await s.text(), /6 von 574 BA-Treffern geladen/);
});

test('[simuliert] UI: Nachladen fehlgeschlagen -> Hinweis, bisherige Stellen bleiben', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  s.failPage2 = true;
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1000);
  assert.equal(s.dialogs.length, 1);
  assert.equal(await geprueft(s), 3);
  assert.match(await s.text(), /3 von 574 BA-Treffern geladen/);
});

test('[simuliert] UI: Zeitarbeitsfilter nach Nachladen startet wieder bei Seite 1', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1000);
  await s.toggle('hideTemp');
  const last = s.reqs.at(-1);
  assert.equal(last.get('zeitarbeit'), 'false');
  assert.equal(last.has('page'), false);
  assert.equal(await geprueft(s), 1);   // nur Younivers bleibt in der simulierten BA-Antwort
});

test('[simuliert] UI: Neue Suche während des Nachladens verwirft die späte Antwort', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  s.delayPage2 = 1500;
  await s.page.click('#btn-load-more');
  await s.page.evaluate(() => triggerSearch());   // neue Suche, während Seite 2 noch lädt
  await s.page.waitForTimeout(3000);
  assert.equal(await geprueft(s), 3);              // nicht 6: veraltete Antwort wurde verworfen
});

test('[simuliert] UI: Bei Testdaten-Fallback gibt es keinen Nachladen-Knopf', { skip }, async t => {
  const s = await session(t);
  s.mode = 'fail';
  await s.search();
  assert.equal(await s.page.locator('#btn-load-more').count(), 0);
});

test('[simuliert] UI: Schalter "Suchwort streng prüfen" blendet BA-Treffer ohne Suchwort aus und lässt sich wieder abschalten', { skip }, async t => {
  const s = await session(t);
  s.extraJob = true;
  await s.openConditions(); await s.search();
  assert.equal(await geprueft(s), 4);
  const passende = async () => Number((await s.text()).match(/(\d+)\s+passende Stellen/)[1]);
  assert.equal(await passende(), 4);                       // Standard: BA entscheidet, nichts wird ausgeblendet
  await s.toggle('strictQuery');
  assert.equal(await passende(), 3);                       // Mechatroniker ohne Suchwort fällt weg
  await s.toggle('strictQuery');
  assert.equal(await passende(), 4);
  assert.equal(await s.checked('strictQuery'), false);
  assert.equal(s.reqs.length, 1);                          // rein lokal, keine neue BA-Anfrage
});

const cards = s => s.page.locator('#job-cards .job-card').count();

test('[simuliert] UI: "Weitere 5 anzeigen" zeigt 5 mehr, "Alle N anzeigen" zeigt alle geladenen auf einmal', { skip }, async t => {
  const s = await session(t);
  s.bulk = 100;
  await s.openConditions(); await s.search();
  assert.equal(await cards(s), 5);
  assert.match(await s.text(), /Weitere 5 anzeigen/);
  await s.page.click('#btn-show-more'); await s.page.waitForTimeout(400);
  assert.equal(await cards(s), 10);
  await s.page.click('#btn-show-all'); await s.page.waitForTimeout(800);
  assert.equal(await cards(s), 100);
  assert.equal(await s.page.locator('#btn-show-all, #btn-show-more').count(), 0);
});

test('[simuliert] UI: "Alle laden" holt alle weiteren Seiten nacheinander bis zum Ende', { skip }, async t => {
  const s = await session(t);
  s.bulk = 574;
  await s.openConditions(); await s.search();
  assert.match(await s.text(), /100 von 574 BA-Treffern geladen/);
  await s.page.click('#btn-load-all'); await s.page.waitForTimeout(4000);
  assert.deepEqual(s.reqs.slice(1).map(r => r.get('page')), ['2', '3', '4', '5', '6']);
  assert.equal(await geprueft(s), 574);
  assert.equal(await s.page.locator('#btn-load-more, #btn-load-all').count(), 0);
});

test('[simuliert] UI: "Alle laden" hält bei der Obergrenze von 1000 Stellen an', { skip }, async t => {
  const s = await session(t);
  s.bulk = 5000;
  await s.openConditions(); await s.search();
  assert.match(await s.text(), /Restliche laden \(bis 1000\)/);
  await s.page.click('#btn-load-all'); await s.page.waitForTimeout(6000);
  assert.equal(s.reqs.length, 10);
  assert.equal(await geprueft(s), 1000);
  assert.match(await s.text(), /1000 von 5000 BA-Treffern geladen/);
  assert.equal(await s.page.locator('#btn-load-more').count(), 1);   // einzelne Seiten gehen weiter
});

test('[simuliert] UI: Fehler mitten in "Alle laden" -> bereits geladene Stellen bleiben, Hinweis', { skip }, async t => {
  const s = await session(t);
  s.bulk = 574;
  await s.openConditions(); await s.search();
  s.failFromPage = 3;
  await s.page.click('#btn-load-all'); await s.page.waitForTimeout(3000);
  assert.equal(s.dialogs.length, 1);
  assert.equal(await geprueft(s), 200);          // Seite 1 + 2 geladen, Seite 3 fehlgeschlagen
  assert.equal(await s.page.locator('#btn-load-all').count(), 1);   // erneut versuchbar
});

test('[simuliert] UI: Über 10.000 Treffer -> Hinweis auf BA-Grenze; Seite 100 ist die letzte', { skip }, async t => {
  const s = await session(t);
  s.bulk = 85761;
  await s.openConditions(); await s.search();
  assert.match(await s.text(), /die BA liefert höchstens 10000 pro Suche/);
  await s.page.evaluate(() => { lastSearch.page = 100; renderResults(); });   // letzte erlaubte BA-Seite erreicht
  assert.equal(await s.page.locator('#btn-load-more, #btn-load-all').count(), 0);
});

test('[simuliert] UI: Ausbildungs-Schalter AN löst neue Anfrage mit angebotsart=1 aus, AUS erneut ohne', { skip }, async t => {
  const s = await session(t); s.extraTraining = true;
  await s.openConditions(); await s.search();
  assert.equal(s.reqs[0].has('angebotsart'), false);
  assert.match(await s.text(), /Lehrbetrieb/);
  await s.toggle('hideTraining');
  assert.equal(s.reqs.length, 2);
  assert.equal(s.reqs[1].get('angebotsart'), '1');
  assert.equal(s.reqs[1].has('page'), false);
  assert.doesNotMatch(await s.text(), /Lehrbetrieb/);
  await s.toggle('hideTraining');
  assert.equal(s.reqs.length, 3);
  assert.equal(s.reqs[2].has('angebotsart'), false);
  assert.match(await s.text(), /Lehrbetrieb/);
});

test('[simuliert] UI: Ausbildungs-Schalter schon vor der Suche AN -> erste Anfrage enthält angebotsart=1', { skip }, async t => {
  const s = await session(t);
  await s.toggle('hideTraining');
  assert.equal(s.reqs.length, 0);
  await s.search();
  assert.equal(s.reqs[0].get('angebotsart'), '1');
});

test('[simuliert] UI: Beide Server-Schalter AN -> beide Parameter, auch beim Nachladen (Seite 2)', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  await s.toggle('hideTemp'); await s.toggle('hideTraining');
  const last = s.reqs.at(-1);
  assert.equal(last.get('zeitarbeit'), 'false');
  assert.equal(last.get('angebotsart'), '1');
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1000);
  const p2 = s.reqs.at(-1);
  assert.equal(p2.get('page'), '2');
  assert.equal(p2.get('zeitarbeit'), 'false');
  assert.equal(p2.get('angebotsart'), '1');
});

test('[simuliert] UI: Ausbildungs-Neuabruf schlägt fehl -> Schalter springt zurück, Hinweis, alte Ergebnisse bleiben', { skip }, async t => {
  const s = await session(t); s.extraTraining = true;
  await s.openConditions(); await s.search();
  s.mode = 'fail';
  await s.toggle('hideTraining');
  assert.equal(await s.checked('hideTraining'), false);
  assert.equal(s.dialogs.length, 1);
  assert.match(await s.text(), /Lehrbetrieb/);
});

test('[simuliert] UI: Neue Standardwerte gelten schon bei der ersten Suche (zeitarbeit=false, pav=false, angebotsart=1, nur Vollzeit)', { skip }, async t => {
  const s = await session(t, { newDefaults: true });
  assert.equal(await s.checked('hideTemp'), true); assert.equal(await s.checked('hideTraining'), true);
  assert.equal(await s.checked('partTime'), false); assert.equal(await s.checked('hideRecruiter'), true);
  for (const k of ['hideTemp', 'hideRecruiter', 'hideTraining', 'fullTime', 'hideShift'])
    assert.equal(await s.page.locator(`[data-toggle="${k}"]`).evaluate(e => e.classList.contains('active')), true, k + ' sichtbar aktiv');
  assert.equal(await s.page.locator('[data-toggle="partTime"]').evaluate(e => e.classList.contains('active')), false);
  await s.search();
  assert.equal(s.reqs[0].get('zeitarbeit'), 'false'); assert.equal(s.reqs[0].get('angebotsart'), '1');
  assert.equal(s.reqs[0].get('pav'), 'false');
});

test('[simuliert] UI: Zähler „N von M passenden angezeigt“ folgt „Weitere 5“ und „Alle“; verschwindet, wenn alle zu sehen sind', { skip }, async t => {
  const s = await session(t); s.bulk = 230;
  await s.openConditions(); await s.search();
  const infos = () => s.page.locator('.shown-info').allInnerTexts();
  const passend = Number((await s.text()).match(/(\d+)\s+passende Stellen/)[1]);
  assert.deepEqual(await infos(), [`5 von ${passend} passenden angezeigt`]);
  await s.page.click('#btn-show-more'); await s.page.waitForTimeout(300);
  assert.deepEqual(await infos(), [`10 von ${passend} passenden angezeigt`]);
  await s.page.click('#btn-show-all'); await s.page.waitForTimeout(500);
  assert.deepEqual(await infos(), [], 'alle passenden sichtbar → kein Zähler');
});

test('[simuliert] UI: Hinweis "Zahlen nicht exakt", solange nicht alle BA-Treffer geladen sind', { skip }, async t => {
  const s = await session(t); s.bulk = 150;
  await s.openConditions(); await s.search();
  assert.match(await s.page.locator('#results-stats').innerText(), /Zahlen nicht exakt: erst 100 von 150 Stellen geladen/);
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1500);
  assert.doesNotMatch(await s.page.locator('#results-stats').innerText(), /nicht exakt/);
});

test('[simuliert] UI: Zähler steht nur unten (über den Lade-Knöpfen), nicht doppelt', { skip }, async t => {
  const s = await session(t); s.bulk = 230;
  await s.openConditions(); await s.search();
  assert.equal(await s.page.locator('.shown-info').count(), 1);
  const y = sel => s.page.locator(sel).first().evaluate(e => e.getBoundingClientRect().top);
  assert.ok(await y('.shown-info') > await y('.job-card >> nth=-1'), 'unter der letzten Karte');
  assert.ok(await y('.shown-info') < await y('#btn-load-more'));
});

test('[simuliert] UI: Lade-Knöpfe stehen nebeneinander in einer Zeile (320 und 412 px Breite)', { skip }, async t => {
  const s = await session(t); s.bulk = 574;
  await s.openConditions();
  for (const w of [320, 412]) {
    await s.page.setViewportSize({ width: w, height: 800 });
    await s.search();
    // beide im selben Moment messen (die Seite scrollt nach der Suche evtl. noch weich)
    const [a, b] = await s.page.evaluate(() => ['btn-load-more', 'btn-load-all'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width }; }));
    assert.ok(Math.abs(a.y - b.y) < 2, `${w}px: Knöpfe nicht in einer Zeile ${JSON.stringify({ a, b })}`);
    assert.ok(a.x + a.width <= w && b.x + b.width <= w, `${w}px: Knopf ragt über den Rand`);
    assert.match(await s.page.locator('#btn-load-all').innerText(), /Alle restlichen laden/);
  }
});

test('[simuliert] UI: Nach-oben-Knopf erscheint erst nach dem Scrollen und scrollt zum Anfang der Trefferbox', { skip }, async t => {
  const s = await session(t); s.bulk = 100;
  await s.openConditions(); await s.search();
  await s.page.click('#btn-show-all'); await s.page.waitForTimeout(500);
  const visible = () => s.page.locator('#btn-top').isVisible();
  await s.page.evaluate(() => window.scrollTo(0, 0)); await s.page.waitForTimeout(300);
  assert.equal(await visible(), false);
  await s.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await s.page.waitForTimeout(400);
  assert.equal(await visible(), true);
  await s.page.click('#btn-top'); await s.page.waitForTimeout(1500);
  const top = await s.page.locator('#results-section').evaluate(e => Math.round(e.getBoundingClientRect().top));
  assert.ok(Math.abs(top) <= 3, `Trefferbox-Anfang liegt bei ${top}px`);
  assert.equal(await visible(), false);
});

test('[simuliert] UI: Seitenfuß behauptet nicht mehr "Testbetrieb / keine echten Stellenangebote"', { skip }, async t => {
  const s = await session(t);
  const f = await s.page.locator('.footer').innerText();
  assert.doesNotMatch(f, /Testbetrieb|Keine echten/);
  assert.match(f, /Bundesagentur für Arbeit/);
});

test('[simuliert] UI: Ausschlusswörter blenden lokal aus (ohne neue BA-Anfrage), Zähler + „nur diese anzeigen“ mit Markierung, Reset leert', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  const reqs = s.reqs.length;
  await s.page.fill('#exclude-words', 'Randstad');
  await s.page.waitForTimeout(600);
  assert.equal(s.reqs.length, reqs, 'kein neuer BA-Abruf');
  let txt = await s.text();
  assert.doesNotMatch(txt, /Randstad/);
  assert.match(txt, /1 durch Ausschlusswörter ausgeblendet/);
  assert.match(await s.page.innerText('#filter-badge'), /\d/);
  await s.page.click('#btn-toggle-excluded'); await s.page.waitForTimeout(200);
  txt = await s.text();
  assert.match(txt, /Randstad/);
  assert.match(txt, /🚫 Ausschlusswort: Randstad/);
  // nur die ausgeblendeten, Wort farbig markiert; Zahl „passende Stellen“ bleibt die echte
  assert.match(txt, /Du siehst nur die 1 durch Ausschlusswörter ausgeblendeten Stellen/);
  assert.equal(await cards(s), 1);
  assert.equal(await s.page.locator('#job-cards mark.xw').first().innerText(), 'Randstad');
  assert.match(await s.page.innerText('#btn-toggle-excluded'), /zurück zu den Treffern/);
  // Wort gelöscht → zurück in die normale Ansicht (sonst gäbe es keinen Rückweg)
  await s.page.fill('#exclude-words', ''); await s.page.waitForTimeout(600);
  assert.ok(await cards(s) > 1); assert.equal(await s.page.locator('#btn-toggle-excluded').count(), 0);
  await s.page.fill('#exclude-words', 'Randstad'); await s.page.waitForTimeout(600);
  await s.page.click('#btn-toggle-excluded'); await s.page.waitForTimeout(200);
  await s.page.click('#btn-toggle-excluded'); await s.page.waitForTimeout(200);
  assert.doesNotMatch(await s.text(), /Randstad/);
  await s.page.click('#btn-reset'); await s.page.waitForTimeout(1200);
  assert.equal(await s.page.inputValue('#exclude-words'), '');
  assert.doesNotMatch(await s.text(), /durch Ausschlusswörter/);   // (Randstad fehlt jetzt wegen „ohne Zeitarbeit“ = Standard)
  assert.doesNotMatch(await s.text(), /Ausschlusswörter/);
});

test('[simuliert] UI: BA-Texte werden nicht als HTML/Code ausgeführt (Titel, Firma, Ort, Beruf, Link)', { skip }, async t => {
  const s = await session(t);
  const base = fixture().ergebnisliste[1];
  s.extraList = [{ ...base, referenznummer: 'XSS-1', stellenangebotsTitel: 'Mechaniker <img src=x onerror="window.__xss=1">',
    firma: '<b onmouseover="window.__xss=2">Böse GmbH</b>', hauptberuf: '<script>window.__xss=3</script>',
    stellenlokationen: [{ adresse: { ort: '<i>Ort</i>' } }], arbeitszeitSchichtNachtWochenende: false,
    externeURL: "https://evil.example/x' onclick='window.__xss=4" },
  { ...base, referenznummer: 'XSS-2', stellenangebotsTitel: 'Zweite Stelle', externeURL: 'javascript:window.__xss=5', arbeitszeitSchichtNachtWochenende: false }];
  await s.openConditions(); await s.search();
  await s.page.click('#btn-show-all').catch(() => {});
  await s.page.waitForTimeout(300);
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.equal(await s.page.locator('#job-cards img, #job-cards b, #job-cards i, #job-cards script').count(), 0);
  const txt = await s.text();
  assert.match(txt, /Mechaniker <img src=x/);
  assert.match(txt, /<b onmouseover/);
  const hrefs = await s.page.$$eval('#job-cards a.fund__title', as => as.map(a => a.getAttribute('href')));
  assert.ok(hrefs.every(h => /^https?:\/\//.test(h)), JSON.stringify(hrefs));
  assert.ok(hrefs.includes("https://evil.example/x' onclick='window.__xss=4"), 'bleibt nur Text im href');
  assert.equal(await s.page.locator('#job-cards [onclick]').count(), 0);
});

test('[simuliert] UI: Trefferkarte wie Fundkarte: Titel-Link, Lohn/Vertrag/Arbeitszeit/Eintritt, Beruf laut BA, Warnhinweise, Alter', { skip }, async t => {
  const s = await session(t);
  const base = fixture().ergebnisliste[1];
  s.extraList = [{ ...base, referenznummer: 'K-1', externeURL: undefined, stellenangebotsTitel: 'Elektriker (m/w/d)', hauptberuf: 'Koch/Köchin', firma: 'Randstad Deutschland',
    verguetungsangabe: 'STUNDENLOHN', artDerVerguetung: 'GEHALTSSPANNE', gehaltsspanneVon: 18.5, gehaltsspanneBis: 22,
    vertragsdauer: 'BEFRISTET', befristungInMonaten: 12, arbeitszeitVollzeit: true, eintrittszeitraum: { von: '2020-01-01' },
    arbeitszeitSchichtNachtWochenende: true, datumErsteVeroeffentlichung: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10) }];
  await s.openConditions(); await s.search();
  await s.page.click('#btn-show-all').catch(() => {});
  await s.page.waitForTimeout(300);
  const card = s.page.locator('#job-cards .job-card', { hasText: 'Elektriker (m/w/d)' });
  const txt = await card.innerText();
  for (const x of ['💶 18,50–22 €/Std.', 'befristet 12 Mon.', 'Vollzeit', 'ab sofort', 'Beruf laut BA: Koch/Köchin', 'Zeitarbeit (vermutet)', 'Schichtarbeit erforderlich', 'seit 3 Tagen online'])
    assert.ok(txt.includes(x), x + ' fehlt in: ' + txt);
  assert.equal(await card.locator('.fund__line--warn').count(), 1, 'Beruf passt nicht zum Titel → orange');
  assert.equal(await card.locator('.chip--pay').count(), 1);
  assert.equal(await card.locator('a.fund__title').getAttribute('href'), 'https://www.arbeitsagentur.de/jobsuche/jobdetail/K-1');
  // Stelle ohne Lohnangabe: „kein Lohn angegeben“, kein grüner Chip
  const other = s.page.locator('#job-cards .job-card').filter({ hasNotText: 'Elektriker (m/w/d)' }).first();
  assert.match(await other.innerText(), /kein Lohn angegeben/);
});

test('[simuliert] Aufbau: Filter startet zugeklappt mit Kurzübersicht, Treffer stehen direkt darunter; Auf/Zu wird gemerkt', { skip }, async t => {
  const s = await session(t, { filterClosed: true });
  assert.equal(await s.page.isVisible('#filter-body'), false);
  assert.equal(await s.page.getAttribute('#filter-header', 'aria-expanded'), 'false');
  assert.equal(await s.page.isVisible('#btn-reset'), false, 'Zurücksetzen nur bei offenem Filter');
  assert.deepEqual(await s.page.locator('#filter-summary .chip').allInnerTexts(), ['Vollzeit', 'ohne Schicht/WE', 'ohne Zeitarbeit', 'ohne Vermittlung', 'ohne Ausbildung'], 'Standard-Filter sichtbar');
  await s.search();
  const gap = await s.page.evaluate(() => document.getElementById('results-section').getBoundingClientRect().top - document.getElementById('filter-card').getBoundingClientRect().bottom);
  assert.ok(gap < 40, 'Treffer direkt unter dem Filter: ' + gap);
  assert.match(await s.page.innerText('#results-stats'), /^\d+ passende Stellen\n\d+ Stellen geladen von \d+ BA-Treffer gesamt · \d+ automatisch ausgeblendet · Quelle: Bundesagentur für Arbeit/);
  assert.equal(await s.page.innerText('#data-source-banner'), '', 'kein grünes Extra-Banner bei echten Daten');
  await s.page.click('#filter-summary');                       // Tippen auf die Übersicht öffnet
  assert.equal(await s.page.isVisible('#filter-body'), true);
  assert.equal(await s.page.isVisible('#filter-summary'), false);
  await s.toggle('hideTemp');
  await s.page.click('#filter-header');
  assert.deepEqual(await s.page.locator('#filter-summary .chip').allInnerTexts(), ['Vollzeit', 'ohne Schicht/WE', 'ohne Vermittlung', 'ohne Ausbildung'], 'Übersicht folgt den Schaltern');
  await s.page.click('#filter-header'); await s.page.reload();
  assert.equal(await s.page.isVisible('#filter-body'), true, 'offen gemerkt');
});

test('[simuliert] UI: Vermittlungs-Schalter fragt die BA mit pav=false (private Arbeitsvermittlung), AUS erneut ohne; Nachladen behält ihn', { skip }, async t => {
  const s = await session(t); s.bulk = 230;
  await s.openConditions(); await s.search();
  assert.equal(s.reqs[0].has('pav'), false);
  await s.toggle('hideRecruiter');
  assert.equal(s.reqs.length, 2); assert.equal(s.reqs[1].get('pav'), 'false'); assert.equal(s.reqs[1].has('page'), false);
  await s.page.click('#btn-load-more'); await s.page.waitForTimeout(1200);
  assert.equal(s.reqs.at(-1).get('page'), '2'); assert.equal(s.reqs.at(-1).get('pav'), 'false');
  await s.toggle('hideRecruiter');
  assert.equal(s.reqs.at(-1).has('pav'), false);
  assert.match(await s.page.innerText('[data-toggle="hideRecruiter"]'), /Arbeits- & Personalvermittlung/);
});

test('[simuliert] UI: Veröffentlicht – BA-Zeitraum in der Anfrage, 3 Tage lokal genau, Neuabruf nur bei anderer BA-Stufe, Zurücksetzen', { skip }, async t => {
  const s = await session(t);
  const ymd = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - n * 864e5));
  const mk = (ref, days) => ({ ...fixture().ergebnisliste[1], referenznummer: ref, stellenangebotsTitel: `Alter ${ref} (m/w/d)`, datumErsteVeroeffentlichung: ymd(days) });
  s.extraList = [mk('A0', 0), mk('A1', 1), mk('A3', 3), mk('A5', 5), mk('A10', 10)];
  await s.openConditions(); await s.search();
  assert.equal(s.reqs[0].has('veroeffentlicht' + 'seit'), false, 'Alle: kein Zeitraum');
  const titles = async () => {
    while (await s.page.$('#btn-show-more')) { await s.page.click('#btn-show-more'); await s.page.waitForTimeout(150); }
    return s.page.$$eval('.job-card .fund__title', els => els.map(e => e.textContent).filter(x => /^Alter /.test(x)).map(x => x.split(' ')[1]).sort().join(','));
  };
  // Fixture-Stellen (Sept.) bleiben bei „Alle“ sichtbar
  assert.equal(await titles(), 'A0,A1,A10,A3,A5');
  await s.page.click('.age-btn[data-age="7"]'); await s.page.waitForTimeout(1000);
  assert.equal(s.reqs.length, 2); assert.equal(s.reqs[1].get('veroeffentlichtseit'), '7');
  assert.equal(await titles(), 'A0,A1,A3,A5');
  assert.doesNotMatch(await s.text(), /Industriemechaniker\(m\/w\/d\)/, 'alte Fixture-Stelle (24.09.) ausgeblendet');
  await s.page.click('.age-btn[data-age="3"]'); await s.page.waitForTimeout(600);
  assert.equal(s.reqs.length, 2, '7 → 3 Tage: gleiche BA-Stufe, kein Neuabruf');
  assert.equal(await titles(), 'A0,A1,A3');
  await s.page.click('.age-btn[data-age="1"]'); await s.page.waitForTimeout(1000);
  assert.equal(s.reqs.length, 3); assert.equal(s.reqs[2].get('veroeffentlichtseit'), '1');
  assert.equal(await titles(), 'A0,A1');
  assert.deepEqual(await s.page.$$eval('.age-btn.active', b => b.map(x => x.dataset.age)), ['1']);
  assert.deepEqual(await s.page.$$eval('.radius-btn[data-radius].active', b => b.map(x => x.dataset.radius)), ['10'], 'Umkreis unberührt');
  await s.page.click('#btn-reset'); await s.page.waitForTimeout(1000);
  assert.deepEqual(await s.page.$$eval('.age-btn.active', b => b.map(x => x.dataset.age)), ['0']);
});

test('[simuliert] UI: Veröffentlicht – 5 Knöpfe passen bei 320 px in eine Zeile, Text nicht abgeschnitten', { skip }, async t => {
  const s = await session(t);
  await s.page.setViewportSize({ width: 320, height: 700 });
  const r = await s.page.$$eval('.age-btn', bs => bs.map(b => { const q = b.getBoundingClientRect(); return { top: Math.round(q.top), right: q.right, over: b.scrollWidth > b.clientWidth }; }));
  assert.equal(r.length, 5);
  assert.equal(new Set(r.map(x => x.top)).size, 1, 'eine Zeile');
  assert.ok(r.every(x => !x.over && x.right <= 320), JSON.stringify(r));
});
