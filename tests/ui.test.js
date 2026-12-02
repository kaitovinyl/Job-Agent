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

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'));
const TOGGLE = k => `[data-toggle="${k}"] .toggle-switch`;

// Eine Sitzung = Server + Browser + Zähler der abgefangenen API-Anfragen
async function session(t) {
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML); });
  await new Promise(res => srv.listen(0, res));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const s = { reqs: [], mode: 'ok', dialogs: [], page };
  page.on('dialog', d => { s.dialogs.push(d.message()); d.dismiss(); });
  await page.route('**/api/ba-jobs*', route => {
    const u = new URL(route.request().url());
    s.reqs.push(u.searchParams);
    if (s.mode === 'fail') return route.fulfill({ status: 502, body: '{}' });
    // Simulation der BA: zeitarbeit=false entfernt die Agenturen der Beispieldatei
    const list = fixture().ergebnisliste.filter(j =>
      u.searchParams.get('zeitarbeit') !== 'false' || !/Randstad|Walter/.test(j.firma));
    const maxErgebnisse = u.searchParams.get('zeitarbeit') === 'false' ? 162 : 574;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ergebnisliste: list, maxErgebnisse }) });
  });
  t.after(async () => { await browser.close(); srv.close(); });
  await page.goto(`http://localhost:${srv.address().port}/`);
  s.text = () => page.evaluate(() => document.getElementById('results-section').innerText);
  s.search = async () => {
    await page.fill('#q', 'Industriemechaniker'); await page.fill('#loc', 'München');
    await page.click('#btn-search'); await page.waitForTimeout(1200);
  };
  s.toggle = async k => { await page.click(TOGGLE(k)); await page.waitForTimeout(1000); };
  // Schicht-/Nacht-Filter öffnen, damit alle 3 Beispieljobs sichtbar sind
  s.openConditions = async () => { await page.click(TOGGLE('showShift')); };
  s.checked = k => page.evaluate(id => document.getElementById(id).checked, 't-' + k);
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

test('[simuliert] UI: Reset bei aktivem Schalter wiederholt die letzte Suche ohne zeitarbeit', { skip }, async t => {
  const s = await session(t);
  await s.openConditions(); await s.search();
  await s.toggle('hideTemp');
  await s.page.click('#btn-reset'); await s.page.waitForTimeout(1200);
  assert.equal(s.reqs.length, 3);
  assert.equal(s.reqs[2].has('zeitarbeit'), false);
  assert.equal(s.reqs[2].get('was'), 'Industriemechaniker');
  assert.equal(await s.checked('hideTemp'), false);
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
  await s.toggle('showShift');                                // ein Tipp genügt
  assert.match(await s.text(), /Walter-Fach-Kraft/);
  await s.toggle('showShift');
  assert.doesNotMatch(await s.text(), /Walter-Fach-Kraft/);
});

test('[simuliert] UI: Chip "Keine Schicht-/Nacht-/Wochenendarbeit" erscheint einmal, × hebt den Filter auf', { skip }, async t => {
  const s = await session(t);
  await s.search();
  const chips = () => s.page.evaluate(() => [...document.querySelectorAll('#results-chips .chip')].map(c => c.innerText.replace('×', '').trim()));
  assert.equal((await chips()).filter(c => /Schicht|Nacht/.test(c)).length, 1);
  await s.page.click('.chip__remove[data-key="showShift"]'); await s.page.waitForTimeout(500);
  assert.match(await s.text(), /Walter-Fach-Kraft/);
  assert.equal((await chips()).filter(c => /Schicht|Nacht/.test(c)).length, 0);
});

test('[simuliert] UI: Reise-/Rufbereitschaft sind entfernt (Schalter und Chips)', { skip }, async t => {
  const s = await session(t);
  await s.search();
  assert.equal(await s.page.locator('[data-toggle="showTravel"], [data-toggle="showOnCall"]').count(), 0);
  assert.doesNotMatch(await s.page.evaluate(() => document.body.innerText), /Reisebereitschaft|Rufbereitschaft/);
});
