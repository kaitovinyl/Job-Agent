// Simulierte Browser-Tests für Anmeldung und automatische Suchen (Schritt 3).
// /api/auth und /api/searches werden im Browser mit einem kleinen Speicher nachgestellt,
// /api/ba-jobs mit der Beispieldatei. Ohne Playwright: NICHT TESTBAR.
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
const FILTERS_JS = fs.readFileSync(path.join(__dirname, '..', 'filters.js'));
const SESSION = 's'.repeat(64);
const TOGGLE = k => `[data-toggle="${k}"] .toggle-switch`;

const sample = (over = {}) => ({
  id: 'a1b2c3d4e5f60718', name: 'Mechaniker MUC', query: 'Mechatroniker', location: 'Augsburg', radius: 50,
  filters: { contract: 'permanent', fullTime: true, partTime: false, showShift: true, hideTemp: true,
    hideRecruiter: false, hideTraining: true, strictQuery: false },
  wishWords: ['SPS', 'Hydraulik'], active: true, createdAt: 1, updatedAt: 1, criteriaChangedAt: 1, ...over,
});

async function session(t, { loggedIn = true, searches = [], url = '/', meStatus = 200, funde = [], filterClosed = false } = {}) {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/filters.js')) { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(FILTERS_JS); }
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML);
  });
  await new Promise(res => srv.listen(0, res));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const s = { page, calls: [], searches: [...searches], baReqs: [], confirm: true, filterClosed };
  page.on('dialog', d => (s.confirm ? d.accept() : d.dismiss()));
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route('**/api/ba-jobs*', route => {
    s.baReqs.push(new URL(route.request().url()).searchParams);
    json(route, 200, { ergebnisliste: fixture().ergebnisliste, maxErgebnisse: 3 });
  });
  await page.route('**/api/auth*', route => {
    const req = route.request(); const u = new URL(req.url());
    const call = { path: 'auth', action: u.searchParams.get('action'), method: req.method(), auth: req.headers().authorization || null, body: req.postData() };
    s.calls.push(call);
    if (call.action === 'login') {
      const { token } = JSON.parse(call.body || '{}');
      if (token !== 'gutertoken') return json(route, 401, { error: 'Login-Link ungültig oder abgelaufen.' });
      return json(route, 200, { session: SESSION, user: { uid: '42', name: 'Kai', isAdmin: true } });
    }
    if (call.action === 'me') {
      if (meStatus !== 200 || call.auth !== 'Bearer ' + SESSION) return json(route, meStatus !== 200 ? meStatus : 401, { error: 'Nicht angemeldet.' });
      return json(route, 200, { user: { uid: '42', name: 'Kai', isAdmin: true } });
    }
    if (call.action === 'logout') return json(route, 200, { ok: true });
    json(route, 400, { error: 'x' });
  });
  await page.route('**/api/searches*', route => {
    const req = route.request(); const u = new URL(req.url());
    const call = { path: 'searches', method: req.method(), id: u.searchParams.get('id'), auth: req.headers().authorization || null, body: req.postData() ? JSON.parse(req.postData()) : null };
    s.calls.push(call);
    if (call.auth !== 'Bearer ' + SESSION) return json(route, 401, { error: 'Nicht angemeldet.' });
    if (call.method === 'GET') return json(route, 200, { searches: s.searches, max: 3, lastRun: s.lastRun || null });
    if (call.method === 'POST') {
      const b = call.body; const n = sample({ id: 'ffffffffffffff01', name: b.name || `${b.query} – ${b.location}`, query: b.query, location: b.location,
        radius: b.radius, filters: b.filters, wishWords: String(b.wishWords).split(',').map(x => x.trim()).filter(Boolean) });
      s.searches.push(n); return json(route, 201, { search: n });
    }
    const i = s.searches.findIndex(x => x.id === call.id);
    if (i < 0) return json(route, 404, { error: 'Suche nicht gefunden.' });
    if (call.method === 'PUT') {
      const b = { ...call.body };
      if (typeof b.wishWords === 'string') b.wishWords = b.wishWords.split(',').map(x => x.trim()).filter(Boolean);
      s.searches[i] = { ...s.searches[i], ...b }; return json(route, 200, { search: s.searches[i] });
    }
    if (call.method === 'DELETE') { s.searches.splice(i, 1); return json(route, 200, { ok: true }); }
  });
  s.funde = (funde || []).map(f => ({ ...f }));
  await page.route('**/api/funde*', route => {
    const req = route.request(); const u = new URL(req.url());
    const call = { path: 'funde', method: req.method(), ref: u.searchParams.get('ref'), auth: req.headers().authorization || null, body: req.postData() ? JSON.parse(req.postData()) : null };
    s.calls.push(call);
    if (call.auth !== 'Bearer ' + SESSION) return json(route, 401, { error: 'Nicht angemeldet.' });
    if (call.method === 'GET') return json(route, 200, { funde: s.funde });
    if (s.fundeFail) return json(route, 503, { error: 'Funde derzeit nicht abrufbar.' });
    const f = s.funde.find(x => x.refnr === call.ref);
    if (call.method === 'DELETE') { s.funde = s.funde.filter(x => x !== f); return json(route, 200, { deleted: call.ref }); }
    if (call.method === 'POST' && !f) {   // wie der Server: Stelle neu anlegen (Daten kämen von der BA)
      const n = { refnr: call.ref, title: 'Gemerkt ' + call.ref, company: 'Firma', location: 'Ort', distanceKm: call.body.distanceKm, link: 'https://www.arbeitsagentur.de/jobsuche/jobdetail/' + call.ref,
        searchNames: ['Manuelle Suche'], highlights: [], wishHits: [], hl: false, manual: true, foundAt: Math.floor(Date.now() / 1000), day: '2026-12-11', status: call.body.status };
      s.funde.push(n); return json(route, 200, { fund: { ...n } });
    }
    if (!f) return json(route, 404, { error: 'Fund nicht gefunden.' });
    f.status = call.body.status; if (f.status === 'papierkorb') f.trashedAt = Math.floor(Date.now() / 1000); else delete f.trashedAt;
    return json(route, 200, { fund: { ...f } });
  });
  s.detailReqs = [];
  await page.route('**/api/ba-detail*', route => {
    const req = route.request();
    s.detailReqs.push({ ref: new URL(req.url()).searchParams.get('ref'), auth: req.headers().authorization || null });
    if (s.detailFail) return json(route, 502, { error: 'BA antwortet mit 500' });
    json(route, 200, { ref: 'x', description: '## Ihre Aufgaben\n\n\n\n<b>Wartung</b> von Anlagen\nElektriker\\*in **gern** auch Quereinsteiger, 3 \\* 8 h', temp: true, agency: false });
  });
  s.notifyReply = { status: 200, body: { dry: true, searches: [], messages: [], errors: [] } };
  await page.route('**/api/notify*', route => {
    const req = route.request(); const u = new URL(req.url());
    s.calls.push({ path: 'notify', method: req.method(), dry: u.searchParams.get('dry'), auth: req.headers().authorization || null });
    json(route, s.notifyReply.status, s.notifyReply.body);
  });
  t.after(async () => { await browser.close(); srv.close(); });

  const base = `http://localhost:${srv.address().port}`;
  if (loggedIn) await page.addInitScript(v => { try { localStorage.setItem('jobagent.session', v); } catch {} }, SESSION);
  // Filterbereich offen (Standard ist zu); eigene Tests prüfen das Zuklappen
  if (!s.filterClosed) await page.addInitScript(() => { try { localStorage.setItem('jobagent.filterOpen', '1'); } catch {} });
  await page.goto(base + url);
  await page.waitForTimeout(400);
  s.visible = sel => page.isVisible(sel);
  s.openAuto = async () => { if (!(await page.evaluate(() => document.getElementById('auto-card').open))) await page.click('#auto-card summary'); };
  s.stored = () => page.evaluate(() => localStorage.getItem('jobagent.session'));
  return s;
}

test('[simuliert] Konto: Abgemeldet -> keine Konto-Teile sichtbar, keine Anfrage an /api/auth oder /api/searches', { skip }, async t => {
  const s = await session(t, { loggedIn: false });
  for (const sel of ['#account-bar', '#btn-login', '#btn-login-retry', '#btn-save-auto', '#auto-card', '#funde-card', '#edit-banner', '#save-panel', '#search-card', '#btn-search', '#filter-card', '#results-section'])
    assert.equal(await s.visible(sel), false, sel);
  assert.equal(s.calls.length, 0);
  // Fremde sehen nur einen neutralen Satz: kein Name, kein Zweck, keine Quellen, keine Themen
  assert.equal((await s.page.innerText('body')).trim(), 'Diese Seite ist privat. Zugang nur mit persönlichem Link.');
  assert.equal(await s.page.title(), 'Privat'); assert.equal(await s.visible('#theme-menu'), false); assert.equal(await s.visible('.footer'), false);
});

test('[simuliert] Konto: Login-Link wird erst beim Tippen eingelöst, Sitzung gespeichert, Link aus Adresse entfernt', { skip }, async t => {
  const s = await session(t, { loggedIn: false, url: '/?login=gutertoken' });
  assert.equal(await s.visible('#login-card'), true);
  assert.equal(s.calls.length, 0, 'kein automatisches Einlösen');
  await s.page.click('#btn-login'); await s.page.waitForTimeout(400);
  const login = s.calls.find(c => c.action === 'login');
  assert.equal(login.method, 'POST');
  assert.deepEqual(JSON.parse(login.body), { token: 'gutertoken' });
  assert.equal(login.auth, null);
  assert.equal(await s.stored(), SESSION);
  assert.equal(new URL(s.page.url()).search, '');
  assert.equal(await s.visible('#login-card'), false);
  assert.equal(await s.visible('#account-bar'), true);
  assert.match(await s.page.textContent('#account-name'), /Kai/);
  assert.match(await s.page.textContent('.account-pop'), /\/abmelden/);
  assert.equal(await s.visible('#btn-save-auto'), true);
  assert.ok(s.calls.some(c => c.path === 'searches' && c.method === 'GET'));
});

test('[simuliert] Konto: Ungültiger Login-Link -> Fehlermeldung, keine Sitzung', { skip }, async t => {
  const s = await session(t, { loggedIn: false, url: '/?login=falsch' });
  await s.page.click('#btn-login'); await s.page.waitForTimeout(400);
  assert.match(await s.page.innerText('#login-msg'), /ungültig/);
  assert.equal(await s.stored(), null);
  assert.equal(await s.visible('#account-bar'), false);
});

test('[simuliert] Konto: Abgelaufene Sitzung (401) wird gelöscht, Ansicht bleibt wie abgemeldet', { skip }, async t => {
  const s = await session(t, { meStatus: 401 });
  assert.equal(await s.stored(), null);
  assert.equal(await s.visible('#account-bar'), false);
  assert.equal(await s.visible('#btn-save-auto'), false);
});

test('[simuliert] Konto: Abmelden ruft logout auf und löscht die Sitzung', { skip }, async t => {
  const s = await session(t);
  assert.equal(await s.visible('#btn-logout'), false, 'Abmelden steckt im zugeklappten Kontomenü');
  await s.page.click('#account-bar summary');
  assert.equal(await s.visible('#btn-logout'), true);
  await s.page.click('#btn-logout'); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.action === 'logout' && c.method === 'POST' && c.auth === 'Bearer ' + SESSION));
  assert.equal(await s.stored(), null);
  assert.equal(await s.visible('#auto-card'), false);
  assert.equal(await s.visible('#funde-card'), false);
});

test('[simuliert] Übergabe: Speichern schickt Suchmaske + alle Filter + Name + Wunschwörter', { skip }, async t => {
  const s = await session(t);
  await s.page.fill('#q', 'Elektroniker'); await s.page.fill('#loc', 'Ulm');
  await s.page.click('.radius-btn[data-radius="10"]');
  await s.page.click('label[for="c-perm"]');
  // Standard ist schon: nur Vollzeit, ohne Zeitarbeit, ohne Ausbildung → Ausbildung wieder zeigen
  await s.page.click(TOGGLE('hideTraining'));
  await s.page.click('.age-btn[data-age="7"]');
  await s.page.fill('#exclude-words', ' Vertrieb, Lager* ,,');
  await s.page.waitForTimeout(400);
  await s.page.click('#btn-save-auto');
  assert.equal(await s.visible('#save-panel'), true); assert.equal(await s.page.innerText('#sv-title'), '🤖 Neue automatische Suche');
  await s.page.fill('#sv-name', 'Elektro Ulm'); await s.page.fill('#sv-wish', 'SPS, KNX');
  await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  const post = s.calls.find(c => c.path === 'searches' && c.method === 'POST');
  assert.deepEqual(post.body, {
    query: 'Elektroniker', location: 'Ulm', radius: 10, name: 'Elektro Ulm', wishWords: 'SPS, KNX',
    filters: { contract: 'permanent', fullTime: true, partTime: false, showShift: false, hideTemp: true,
      hideRecruiter: true, hideTraining: false, strictQuery: false, maxAgeDays: 7, excludeWords: ['Vertrieb', 'Lager*'] },
  });
  assert.equal(await s.visible('#save-panel'), false);
  const list = await s.page.innerText('#auto-list');
  assert.match(list, /Elektro Ulm/); assert.match(list, /unbefristet/); assert.match(list, /Vollzeit/); assert.match(list, /ohne Schicht\/WE/); assert.doesNotMatch(list, /Nacht/); assert.match(list, /SPS, KNX/); assert.match(list, /🚫 Vertrieb, Lager\*/);
  assert.match(list, /≤ 7 Tage alt/);
  assert.equal(await s.page.innerText('#auto-count'), '1/3');
});

test('[simuliert] Übergabe: Fehler vom Server (z. B. Grenze erreicht) wird im Speicher-Feld angezeigt', { skip }, async t => {
  const s = await session(t);
  await s.page.route('**/api/searches', r => r.request().method() === 'POST'
    ? r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Höchstens 3 automatische Suchen.' }) })
    : r.fallback());
  await s.page.fill('#q', 'X'); await s.page.fill('#loc', 'Y');
  await s.page.click('#btn-save-auto'); await s.page.click('#sv-ok'); await s.page.waitForTimeout(300);
  assert.match(await s.page.innerText('#sv-msg'), /Höchstens 3/);
  assert.equal(await s.visible('#save-panel'), true);
});

test('[simuliert] Bearbeiten: lädt Werte in Maske und Filter, sucht damit, speichert per PUT', { skip }, async t => {
  const s = await session(t, { searches: [sample({ filters: { ...sample().filters, maxAgeDays: 3 } })] });
  await s.openAuto();
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(800);
  assert.deepEqual(await s.page.$$eval('.age-btn.active', b => b.map(x => x.dataset.age)), ['3'], 'Veröffentlicht geladen');
  assert.equal(await s.page.inputValue('#q'), 'Mechatroniker');
  assert.equal(await s.page.inputValue('#loc'), 'Augsburg');
  assert.equal(await s.page.getAttribute('.radius-btn[data-radius="50"]', 'class').then(c => /active/.test(c)), true);
  assert.equal(await s.page.isChecked('#c-perm'), true);
  for (const [k, v] of Object.entries({ fullTime: true, partTime: false, hideShift: false /* Suche: showShift true */, hideTemp: true, hideTraining: true, hideRecruiter: false, strictQuery: false }))
    assert.equal(await s.page.evaluate(id => document.getElementById(id)?.checked, 't-' + k), v, k);
  assert.equal(await s.visible('#edit-banner'), true);
  assert.match(await s.page.innerText('#edit-name'), /Mechaniker MUC/);
  assert.equal(await s.page.innerText('#btn-save-auto'), 'Suche „Mechaniker MUC“ speichern');
  // Bearbeiten lädt keine Treffer; erst „Jobs finden“ sucht mit den geladenen Werten
  assert.equal(s.baReqs.length, 0, 'Bearbeiten darf nicht automatisch suchen');
  await s.page.click('#btn-search'); await s.page.waitForTimeout(800);
  const last = s.baReqs.at(-1);
  assert.equal(last.get('was'), 'Mechatroniker'); assert.equal(last.get('umkreis'), '50');
  assert.equal(last.get('zeitarbeit'), 'false'); assert.equal(last.get('angebotsart'), '1');
  assert.equal(last.get('veroeffentlichtseit'), '7', '3 Tage → BA-Stufe 7');

  await s.page.fill('#loc', 'Ingolstadt');
  await s.page.click('#btn-save-auto');
  assert.equal(await s.page.innerText('#sv-title'), '🤖 Automatische Suche „Mechaniker MUC“ ändern');
  assert.equal(await s.visible('#btn-save-auto'), false, 'nie zwei Speichern-Knöpfe zugleich');
  await s.page.click('#sv-cancel'); assert.equal(await s.visible('#btn-save-auto'), true, 'Abbrechen bringt den Knopf zurück');
  await s.page.click('#btn-save-auto');
  assert.equal(await s.page.inputValue('#sv-name'), 'Mechaniker MUC');
  assert.equal(await s.page.inputValue('#sv-wish'), 'SPS, Hydraulik');
  await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  const put = s.calls.find(c => c.path === 'searches' && c.method === 'PUT');
  assert.equal(put.id, 'a1b2c3d4e5f60718');
  assert.equal(put.body.location, 'Ingolstadt');
  assert.equal(put.body.filters.hideTraining, true);
  assert.equal(put.body.filters.maxAgeDays, 3);
  assert.equal(put.body.filters.showShift, true, 'Schicht-Einstellung unverändert gespeichert');
  assert.equal(s.calls.some(c => c.method === 'POST' && c.path === 'searches'), false, 'kein Duplikat');
  assert.equal(await s.visible('#edit-banner'), false);
  assert.equal(await s.page.innerText('#btn-save-auto'), 'Als automatische Suche speichern');
});

test('[simuliert] Bearbeiten abbrechen -> nächstes Speichern legt eine neue Suche an (POST)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(800);
  await s.page.click('#btn-edit-cancel');
  assert.equal(await s.visible('#edit-banner'), false);
  await s.page.click('#btn-save-auto'); await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  assert.ok(s.calls.some(c => c.path === 'searches' && c.method === 'POST'));
  assert.equal(s.calls.some(c => c.method === 'PUT'), false);
});

test('[simuliert] Pausieren/Fortsetzen und Löschen (mit Rückfrage)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  await s.page.click('.auto-item [data-act="toggle"]'); await s.page.waitForTimeout(300);
  const put = s.calls.find(c => c.method === 'PUT');
  assert.deepEqual(put.body, { active: false });
  assert.match(await s.page.innerText('#auto-list'), /pausiert/);
  assert.match(await s.page.innerText('.auto-item [data-act="toggle"]'), /Fortsetzen/);
  s.confirm = false;
  await s.page.click('.auto-item [data-act="delete"]'); await s.page.waitForTimeout(300);
  assert.equal(s.calls.some(c => c.method === 'DELETE'), false, 'Abbrechen löscht nicht');
  s.confirm = true;
  await s.page.click('.auto-item [data-act="delete"]'); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.method === 'DELETE' && c.id === 'a1b2c3d4e5f60718'));
  assert.equal(await s.page.innerText('#auto-count'), '0/3');
});

test('[simuliert] Gespeicherte Texte werden nicht als HTML ausgeführt', { skip }, async t => {
  const s = await session(t, { searches: [sample({ name: '<img src=x onerror="window.__xss=1">', query: '<b>q</b>', wishWords: ['<i>w</i>'] })] });
  await s.openAuto(); await s.page.waitForTimeout(200);
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.equal(await s.page.locator('#auto-list img, #auto-list b, #auto-list i').count(), 0);
  assert.match(await s.page.innerText('#auto-list'), /<img src=x/);
});

test('[simuliert] Knöpfe der Suchen-Liste: Text passt immer hinein (320 px, 360 px mit großer Schrift)', { skip }, async t => {
  for (const [w, fs] of [[320, 16], [360, 21], [412, 16]]) {
    const s = await session(t, { searches: [sample({ active: false })] });
    await s.page.setViewportSize({ width: w, height: 900 });
    await s.page.addStyleTag({ content: `html{font-size:${fs}px}` });
    await s.openAuto(); await s.page.waitForTimeout(200);
    const bad = await s.page.$$eval('.auto-item button', bs => bs.filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent.trim()));
    assert.deepEqual(bad, [], `${w}px/${fs}px: abgeschnitten ${bad}`);
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px: seitliches Scrollen`);
    if (w === 412 && fs === 16) {   // normale Breite: alle drei in einer Zeile
      const tops = await s.page.$$eval('.auto-item button', bs => bs.map(b => b.getBoundingClientRect().top));
      assert.equal(new Set(tops).size, 1, `412px: Knöpfe nicht in einer Zeile (${tops})`);
    }
  }
});

test('[simuliert] Liste „Automatische Suchen“ steht oben über der Suche, startet eingeklappt mit Anzahl, klappt auf', { skip }, async t => {
  const s = await session(t, { searches: [sample(), sample({ id: 'b1b2c3d4e5f60718', name: 'Zwei' })] });
  const pos = await s.page.evaluate(() => ({
    auto: document.getElementById('auto-card').getBoundingClientRect().top,
    search: document.getElementById('search-card').getBoundingClientRect().top,
    results: document.getElementById('results-section').getBoundingClientRect().top,
    open: document.getElementById('auto-card').open,
  }));
  assert.ok(pos.auto < pos.search, 'Liste muss über der Suchmaske stehen');
  assert.equal(pos.open, false, 'startet eingeklappt');
  assert.match(await s.page.innerText('#auto-card summary'), /Automatische Suchen \(2\/3\)/);
  assert.equal(await s.visible('.auto-item'), false);
  await s.openAuto();
  assert.equal(await s.visible('.auto-item'), true);
  await s.page.click('#auto-card summary');
  assert.equal(await s.visible('.auto-item'), false);
});

test('[simuliert] Nach dem Speichern ist die Liste aufgeklappt und zeigt die neue Suche', { skip }, async t => {
  const s = await session(t);
  await s.page.fill('#q', 'Elektroniker'); await s.page.fill('#loc', 'Ulm');
  await s.page.click('#btn-save-auto'); await s.page.fill('#sv-name', 'Neu');
  await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  assert.equal(await s.page.evaluate(() => document.getElementById('auto-card').open), true);
  assert.equal(await s.visible('.auto-item'), true);
  assert.match(await s.page.innerText('#auto-card summary'), /\(1\/3\)/);
});

test('[simuliert] Testsuche: POST /api/notify?dry=1 mit Sitzung; Ergebnis übersichtlich (Summe, je Suche Zahlen + Status, Vorschau als Text)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  s.notifyReply = { status: 200, body: { dry: true, found: 2, highlights: 1, errors: [],
    searches: [{ name: 'Mechaniker MUC', status: 'ok', loaded: 148, matched: 85, new: 2, excluded: 3 },
      { name: 'Neu angelegt', status: 'ausgangsstand', loaded: 40, matched: 12 }, { name: 'Ruht', status: 'pausiert' }],
    messages: [{ search: 'Mechaniker MUC', text: '🔔 <b>Mechaniker MUC</b>: 2 neue Stellen\n⭐ <b><a href="x">A &amp; B <img src=x onerror="window.__xss=1"></a></b>\n&lt;img src=x onerror="window.__xss=2"&gt;' }] } };
  await s.openAuto();
  assert.equal(await s.page.innerText('#btn-dry'), 'Testsuche');
  assert.equal(await s.page.locator('#btn-run').count(), 0, 'kein Senden-Knopf mehr');
  await s.page.click('#btn-dry'); await s.page.waitForTimeout(400);
  const c = s.calls.find(x => x.path === 'notify');
  assert.equal(c.method, 'POST'); assert.equal(c.dry, '1'); assert.equal(c.auth, 'Bearer ' + SESSION);
  const box = s.page.locator('#run-result');
  assert.match(await box.locator('.run-head').innerText(), /Ergebnis der Testsuche\s+\d\d\.\d\d\., \d\d:\d\d Uhr/);
  assert.equal(await box.locator('.run-total').innerText(), '2 neue Stellen · ⭐ 1 Highlight');
  const first = box.locator('.run-search').first();
  assert.match(await first.innerText(), /Mechaniker MUC\s+● geprüft/);
  assert.deepEqual((await first.locator('.run-num').allInnerTexts()).map(x => x.replace(/\s+/g, ' ')), ['148 geladen', '85 passend', '2 neu']);
  assert.match(await first.innerText(), /🚫 3 durch Ausschlusswörter ausgeblendet/);
  assert.match(await box.locator('.run-search').nth(1).innerText(), /◌ erster Lauf[\s\S]*Ausgangsstand gemerkt/);
  assert.match(await box.locator('.run-search').nth(2).innerText(), /❚❚ pausiert/);
  assert.equal(await box.locator('.run-msg').isVisible(), false, 'Vorschau zugeklappt');
  await box.locator('.run-preview summary').click();
  assert.match(await box.locator('.run-msg').innerText(), /⭐ A & B/);
  assert.match(await box.locator('.run-msg').innerText(), /<img src=x onerror="window.__xss=2">/, 'als Text, nicht als Bild');
  assert.match(await box.innerText(), /nichts gespeichert, nichts gesendet/);
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.equal(await s.page.locator('#run-result img, #run-result a').count(), 0);
});

test('[simuliert] Testsuche: Fehler (z. B. Wartezeit) wird angezeigt, Knopf danach wieder bereit; keine Ergebnisse ohne Suchen', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  s.notifyReply = { status: 429, body: { error: 'Bitte eine Minute warten, dann erneut prüfen.' } };
  await s.page.click('#btn-dry'); await s.page.waitForTimeout(400);
  assert.match(await s.page.innerText('#auto-msg'), /eine Minute warten/);
  assert.equal(await s.page.isEnabled('#btn-dry'), true);
  assert.equal(await s.page.innerText('#btn-dry'), 'Testsuche');
  s.notifyReply = { status: 200, body: { dry: true, found: 0, errors: [], searches: [{ name: 'Mechaniker MUC', status: 'ok', loaded: 5, matched: 1, new: 0 }], messages: [] } };
  await s.page.click('#btn-dry'); await s.page.waitForTimeout(400);
  assert.match(await s.page.innerText('#run-result .run-total'), /Keine neuen Stellen/);
  assert.equal(await s.page.locator('#run-result .run-preview').count(), 0);
});

test('[simuliert] Bearbeiten/Pausieren/Löschen: immer in einer Zeile, gleich breit, Breite bleibt bei Pausieren/Fortsetzen (320–412 px, auch große Schrift)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto(); await s.page.waitForTimeout(200);
  const measure = () => s.page.$$eval('.auto-item .row-btns button', bs => bs.map(b => {
    const r = b.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(b);
    return { w: Math.round(r.width), top: Math.round(r.top), lines: new Set([...rg.getClientRects()].map(x => Math.round(x.top))).size, over: b.scrollWidth > b.clientWidth + 1 };
  }));
  for (const [w, fs] of [[320, 16], [320, 21], [360, 16], [360, 21], [412, 16], [412, 21]]) {
    await s.page.setViewportSize({ width: w, height: 900 });
    await s.page.evaluate(f => { document.documentElement.style.fontSize = f + 'px'; }, fs);
    const label = `${w}px/${fs}px`;
    for (let i = 0; i < 2; i++) {
      const m = await measure();
      assert.equal(m.length, 3);
      assert.equal(new Set(m.map(x => x.top)).size, 1, `${label}: nicht in einer Zeile`);
      assert.equal(new Set(m.map(x => x.w)).size, 1, `${label}: ungleich breit ${m.map(x => x.w)}`);
      assert.deepEqual(m.filter(x => x.lines !== 1 || x.over), [], `${label}: Text umgebrochen/abgeschnitten`);
      // Antippen (auch Gedrückthalten) ändert keine Breite
      const box = await s.page.locator('.auto-item [data-act="toggle"]').boundingBox();
      await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await s.page.mouse.down();
      assert.deepEqual((await measure()).map(x => x.w), m.map(x => x.w), `${label}: Breite beim Halten`);
      await s.page.mouse.up(); await s.page.waitForTimeout(250);
      assert.deepEqual((await measure()).map(x => x.w), m.map(x => x.w), `${label}: Breite nach ${i ? 'Fortsetzen' : 'Pausieren'}`);
    }
  }
  assert.match(await s.page.innerText('.auto-item [data-act="toggle"]'), /Pausieren/);
  // Breite hängt nie vom Text ab: auch ein (künftig) längerer Text verschiebt die Spalten nicht
  const ref = (await measure()).map(x => x.w);
  await s.page.evaluate(() => { document.querySelector('.auto-item [data-act="toggle"]').textContent = 'Fortsetzen jetzt sofort'; });
  assert.deepEqual((await measure()).map(x => x.w), ref);
});

test('[simuliert] Anzeigentext aufbereitet: Auf einen Blick, Aufgaben/Anforderungen/Angebot vorn, Rest eingeklappt, Originaltext umschaltbar, Wörter markiert', { skip }, async t => {
  const desc = ['Muster GmbH sucht Verstärkung.', 'Wir bieten', '- 30 Tage Urlaub', '- Bezahlung nach TVöD', 'Ihre Aufgaben:', '- Wartung von Hydraulik',
    '- Keine Leiharbeit, Arbeit über Leiharbeit beim Kunden', 'Ihr Profil', '- Führerschein Klasse B', '- <img src=x onerror="window.__xss=1">',
    'Kontakt', 'Frau Muster, Tel. 0123'].join('\n');
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-1', searchIds: ['a1b2c3d4e5f60718'], description: desc }],
    searches: [sample({ wishWords: ['Hydraulik'], filters: { ...sample().filters, excludeWords: ['Leiharbeit'] } })] });
  await s.page.waitForTimeout(300);
  const card = '.fund[data-ref="S-1"]';
  await s.page.click(`${card} button[data-desc]`);
  // Auf einen Blick
  assert.deepEqual(await s.page.locator(`${card} .desc-fact`).allInnerTexts(), ['📄 Bezahlung nach TVöD', '🏖 30 Tage Urlaub', '🚗 Führerschein Klasse B']);
  // Reihenfolge: Aufgaben, Anforderungen, Angebot (auch wenn die Anzeige mit dem Angebot beginnt)
  assert.deepEqual(await s.page.locator(`${card} .desc-struct > section h4`).allInnerTexts(), ['🔧 Aufgaben', '🎓 Anforderungen', '🎁 Angebot']);
  assert.equal(await s.page.locator(`${card} .desc-struct > section li`).count(), 6);
  // Einleitung und Kontakt eingeklappt
  const more = `${card} .desc-more`;
  assert.match(await s.page.innerText(`${more} summary`), /Einleitung, Bewerbung & Kontakt/);
  assert.equal(await s.page.isVisible(`${more} >> text=Frau Muster`), false);
  await s.page.click(`${more} summary`);
  assert.equal(await s.page.isVisible(`${more} >> text=Frau Muster`), true);
  // Wunschwort grün, Ausschlusswort orange, verneintes durchgestrichen
  assert.deepEqual(await s.page.$$eval(`${card} .desc-struct mark`, ms => ms.map(m => [m.textContent, m.className])),
    [['Hydraulik', 'ww'], ['Leiharbeit', 'xw xw--neg'], ['Leiharbeit', 'xw']]);
  // zählendes Ausschlusswort durchgestrichen ohne Fläche, verneintes unterlegt ohne Strich (Wunsch 16.12.)
  const st = await s.page.$$eval(`${card} .desc-struct mark.xw`, ms => ms.map(m => { const c = getComputedStyle(m); return [m.className, c.textDecorationLine, c.backgroundColor === 'rgba(0, 0, 0, 0)']; }));
  assert.deepEqual(st, [['xw xw--neg', 'none', false], ['xw', 'line-through', true]]);
  // Fremdtext bleibt Text
  assert.equal(await s.page.locator(`${card} .desc img`).count(), 0);
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.match(await s.page.innerText(`${card} .desc-struct`), /<img src=x/);
  // Originaltext umschalten und zurück
  const tg = `${card} button[data-desc-orig]`;
  assert.equal(await s.page.innerText(tg), 'Originaltext anzeigen');
  await s.page.click(tg);
  assert.equal(await s.page.isVisible(`${card} .desc-struct`), false);
  assert.match(await s.page.innerText(`${card} .desc-orig`), /Muster GmbH sucht Verstärkung\.\nWir bieten\n- 30 Tage Urlaub/);
  // im Original markiert: was die aufbereitete Ansicht nicht wörtlich zeigt (hier die ersetzten Überschriften)
  assert.deepEqual(await s.page.$$eval(`${card} .desc-orig > span.desc-cut`, e => e.map(x => x.textContent)), ['Wir bieten', 'Ihre Aufgaben:', 'Ihr Profil']);
  assert.match(await s.page.innerText(`${card} .desc-orig .desc-cut-note`), /nicht wörtlich/);
  assert.equal(await s.page.innerText(tg), 'Aufbereitet anzeigen');
  await s.page.click(tg);
  assert.equal(await s.page.isVisible(`${card} .desc-struct`), true);
  assert.equal(await s.page.isVisible(`${card} .desc-orig`), false);
});

test('[simuliert] Auf einen Blick: Punkt antippen springt zur Textstelle (auch im eingeklappten Teil) und lässt sie aufleuchten; Stellen bleiben markiert', { skip }, async t => {
  const filler = Array.from({ length: 40 }, (_, i) => `- Aufgabe Nummer ${i + 1} mit etwas Text`);
  const desc = ['Wir arbeiten nach TVöD und bieten 30 Tage Urlaub.', 'Ihre Aufgaben', ...filler, 'Ihr Profil', '- Führerschein Klasse B',
    'Wir bieten', '- 30 Tage Urlaub', 'Kontakt', 'Bewerbung bitte bis Ende Mai'].join('\n');
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-3', description: desc }] });
  const card = '.fund[data-ref="S-3"]';
  await s.page.click(`${card} button[data-desc]`);
  // alle Punkte sind Knöpfe; jede Fundstelle ist dauerhaft markiert
  assert.deepEqual(await s.page.locator(`${card} .desc-facts button[data-fact-go]`).allInnerTexts(), ['📄 arbeiten nach TVöD und bieten 30', '🏖 und bieten 30 Tage Urlaub', '🚗 Führerschein Klasse B']);
  assert.deepEqual(await s.page.$$eval(`${card} .desc-hit`, h => h.map(x => [x.textContent, x.dataset.fact])),
    [['Führerschein Klasse B', '2'], ['arbeiten nach TVöD und bieten 30 Tage Urlaub', '0 1']], 'überlappende Stellen zusammengefasst');
  const bg = await s.page.$eval(`${card} .desc-hit`, e => getComputedStyle(e).backgroundColor);
  assert.notEqual(bg, 'rgba(0, 0, 0, 0)', 'dauerhaft hinterlegt');
  // Führerschein liegt weit unten: Antippen scrollt hin und lässt die Stelle aufleuchten
  const hit = `${card} .desc-hit[data-fact~="2"]`;
  assert.equal(await s.page.$eval(hit, e => e.getBoundingClientRect().top > innerHeight), true, 'vorher außerhalb des Bildschirms');
  await s.page.click(`${card} button[data-fact-go="2"]`);
  await s.page.waitForFunction(h => { const r = document.querySelector(h).getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }, hit, { timeout: 3000 });
  assert.equal(await s.page.$eval(hit, e => e.classList.contains('desc-hit--flash')), true);
  assert.notEqual(await s.page.$eval(hit, e => getComputedStyle(e).backgroundColor), bg, 'kräftiger gefüllt');
  await s.page.waitForFunction(h => !document.querySelector(h).classList.contains('desc-hit--flash'), hit, { timeout: 4000 });
  assert.equal(await s.page.$eval(hit, e => getComputedStyle(e).backgroundColor), bg, 'danach wieder dezent markiert');
  // Fundstelle in der eingeklappten Einleitung: wird aufgeklappt
  assert.equal(await s.page.$eval(`${card} .desc-more`, d => d.open), false);
  await s.page.click(`${card} button[data-fact-go="0"]`);
  assert.equal(await s.page.$eval(`${card} .desc-more`, d => d.open), true);
  await s.page.waitForFunction(h => { const r = document.querySelector(h).getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }, `${card} .desc-hit[data-fact~="0"]`, { timeout: 3000 });
});

test('[simuliert] Umschalten Original ↔ aufbereitet: Knopf bleibt unter dem Finger (Bildschirm springt nicht); ohne Auslassungen ein Hinweis', { skip }, async t => {
  const long = ['Ihre Aufgaben', ...Array.from({ length: 30 }, (_, i) => `- Aufgabe ${i}`), 'Ihr Profil', ...Array.from({ length: 30 }, (_, i) => `- Profilpunkt ${i}`)].join('\n');
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-5', description: long }, { ...FUNDE[0], refnr: 'S-6', description: 'Nur ein Satz ohne alles.' }] });
  await s.page.setViewportSize({ width: 412, height: 800 });
  const card = '.fund[data-ref="S-5"]', tg = `${card} button[data-desc-orig]`;
  await s.page.click(`${card} button[data-desc]`);
  // Manche Browser (u. a. Safari, teils Android) gleichen Größenänderungen nicht selbst aus – hier ebenso abgeschaltet
  await s.page.addStyleTag({ content: 'html, body { overflow-anchor: none !important; }' });
  await s.page.$eval(tg, e => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -150); });   // Knopf weit oben
  for (const label of ['Aufbereitet anzeigen', 'Originaltext anzeigen']) {
    const before = await s.page.$eval(tg, e => e.getBoundingClientRect().top);
    await s.page.click(tg);
    assert.equal(await s.page.innerText(tg), label);
    const after = await s.page.$eval(tg, e => e.getBoundingClientRect().top);
    assert.ok(Math.abs(after - before) <= 2, `Knopf sprang von ${before} nach ${after}`);
  }
  await s.page.click('.fund[data-ref="S-6"] button[data-desc]');
  await s.page.click('.fund[data-ref="S-6"] button[data-desc-orig]');
  assert.match(await s.page.innerText('.fund[data-ref="S-6"] .desc-cut-note'), /ganzen Text/);
  assert.equal(await s.page.locator('.fund[data-ref="S-6"] .desc-orig span.desc-cut').count(), 0);
});

test('[simuliert] Gliederung ohne Überschriften (am Inhalt erkannt) ist als „vermutet“ gekennzeichnet', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-7', description: 'Wir suchen dich.\n•Durchführung von Wartungsarbeiten•Fehlerdiagnose am Fahrzeug•Reparatur von Bremsen\n•Abgeschlossene Ausbildung•Erfahrung als Mechatroniker\n•30 Urlaubstage•Betriebliche Altersvorsorge' }] });
  await s.page.click('.fund[data-ref="S-7"] button[data-desc]');
  assert.deepEqual(await s.page.locator('.fund[data-ref="S-7"] .desc-struct > section h4').allInnerTexts(), ['🔧 Aufgaben vermutet', '🎓 Anforderungen vermutet', '🎁 Angebot vermutet']);
});

test('[simuliert] PC (1440 px): breitere Spalte, Anzeigentext größer; Maus-Hover färbt Knöpfe leicht ein', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-8', description: 'Text' }] });
  await s.page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await s.page.$eval('.app', e => Math.round(e.getBoundingClientRect().width)), 720);
  await s.page.click('.fund[data-ref="S-8"] button[data-desc]');
  assert.equal(await s.page.$eval('.fund[data-ref="S-8"] .desc', e => getComputedStyle(e).fontSize), '14px');
  const btn = '.fund[data-ref="S-8"] button[data-desc-orig]';
  const plain = await s.page.$eval(btn, e => getComputedStyle(e).boxShadow);
  await s.page.hover(btn);
  assert.notEqual(await s.page.$eval(btn, e => getComputedStyle(e).boxShadow), plain);
  await s.page.setViewportSize({ width: 412, height: 800 });
  assert.equal(await s.page.$eval('.app', e => Math.round(e.getBoundingClientRect().width)), 412, 'Handy unverändert');
});

test('[simuliert] Lesehilfe: Schlagwörter fett (aufbereitet und Original); Ausschluss-/Wunschwörter haben Vorrang, kein Doppel-Markup', { skip }, async t => {
  const desc = 'Ihre Aufgaben\n- Arbeit im Schichtbetrieb an Hydraulik-Anlagen\nWir bieten\n- 30 Tage Urlaub und Urlaubsgeld\n- Keine Rufbereitschaft\n- Führerschein Klasse B erforderlich';
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-9', searchIds: ['a1b2c3d4e5f60718'], description: desc }],
    searches: [sample({ wishWords: ['Hydraulik'], filters: { ...sample().filters, excludeWords: ['Schicht*'] } })] });
  await s.page.waitForTimeout(300);
  const card = '.fund[data-ref="S-9"]';
  await s.page.click(`${card} button[data-desc]`);
  // „Schichtbetrieb“ ist Ausschlusswort → nur orange, nicht zusätzlich fett
  assert.deepEqual(await s.page.$$eval(`${card} .desc-struct section strong.kw`, e => e.map(x => x.textContent)),
    ['30 Tage Urlaub', 'Urlaubsgeld', 'Keine Rufbereitschaft', 'Führerschein Klasse B']);
  assert.deepEqual(await s.page.$$eval(`${card} .desc-struct section mark`, e => e.map(x => [x.textContent, x.className])), [['Schichtbetrieb', 'xw'], ['Hydraulik', 'ww']]);
  assert.equal(await s.page.locator(`${card} .desc mark strong, ${card} .desc strong mark, ${card} .desc strong strong`).count(), 0, 'nichts verschachtelt');
  assert.equal(await s.page.$eval(`${card} .desc-struct strong.kw`, e => getComputedStyle(e).fontWeight), '700');
  // Chips „Auf einen Blick“ bleiben ohne Fettdruck; Fundstelle (dauerhaft markiert) enthält den Fettdruck
  assert.equal(await s.page.locator(`${card} .desc-facts strong.kw`).count(), 0);
  assert.equal(await s.page.locator(`${card} .desc-hit strong.kw`).count() > 0, true);
  await s.page.click(`${card} button[data-desc-orig]`);
  assert.deepEqual(await s.page.$$eval(`${card} .desc-orig strong.kw`, e => e.map(x => x.textContent)), ['30 Tage Urlaub', 'Urlaubsgeld', 'Keine Rufbereitschaft', 'Führerschein Klasse B']);
});

test('[simuliert] ⓘ im Anzeigentext öffnet ein Pop-up, das alle Markierungen erklärt; schließt per ✕, Tippen daneben und Esc', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-10', description: 'Ihre Aufgaben\n- Wartung' }, { ...FUNDE[0], refnr: 'S-11', description: 'Text' }] });
  const pop = '#desc-legend';
  assert.equal(await s.page.isVisible(pop), false);
  await s.page.click('.fund[data-ref="S-10"] button[data-desc]');
  const info = '.fund[data-ref="S-10"] .desc-head button[data-desc-info]';
  assert.equal(await s.page.$eval(info, e => e.previousElementSibling.className.startsWith('desc__flags')), true, 'rechts neben „Laut BA“');
  await s.page.click(info);
  assert.equal(await s.page.isVisible(pop), true);
  // jede Markierung mit echtem Beispiel (gleiche Klassen wie im Text)
  assert.deepEqual(await s.page.$$eval(`${pop} .desc-legend__ex > *`, e => e.map(x => x.className)),
    ['xw', 'xw xw--neg', 'ww', 'kw', 'desc-hit', 'desc-guess', 'desc-cut']);
  const txt = await s.page.innerText(pop);
  for (const w of [/Ausschlusswort/, /verneint/, /Wunschwort/, /Schlagwort/, /Auf einen Blick/, /ohne Überschrift/, /Originaltext/]) assert.match(txt, w);
  // ganz im Bild (Handy 412 px)
  const r = await s.page.$eval(pop, e => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom, innerWidth, innerHeight]; });
  assert.ok(r[0] >= 0 && r[1] <= r[4] && r[2] >= 0 && r[3] <= r[5], JSON.stringify(r));
  await s.page.click(`${pop} button[data-legend-close]`);
  assert.equal(await s.page.isVisible(pop), false, '✕');
  await s.page.click(info);
  await s.page.mouse.click(5, 5);
  assert.equal(await s.page.isVisible(pop), false, 'daneben getippt');
  await s.page.click(info);
  await s.page.keyboard.press('Escape');
  assert.equal(await s.page.isVisible(pop), false, 'Esc/Zurück');
  // zweite Karte nutzt dasselbe Pop-up
  await s.page.click('.fund[data-ref="S-11"] button[data-desc]');
  await s.page.click('.fund[data-ref="S-11"] button[data-desc-info]');
  assert.equal(await s.page.isVisible(pop), true);
});

test('[simuliert] Knopf „Anzeigentext“ ist kaum größer als die Chips daneben', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-4', description: 'x' }] });
  const h = await s.page.$eval('.fund[data-ref="S-4"] button[data-desc]', e => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).fontSize)]);
  const chip = await s.page.$eval('.fund[data-ref="S-4"] .chip', e => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).fontSize)]);
  assert.equal(h[1], chip[1], 'gleiche Schriftgröße wie die Chips');
  assert.ok(h[0] <= 32 && h[0] >= 26, `Höhe ${h[0]} (Chip ${chip[0]}), noch gut antippbar`);
});

test('[simuliert] Aufklappbereiche in Karten erben nicht die große Kopfzeilen-Schrift der Funde-/Automatik-Karte', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'S-2', description: 'Ihre Aufgaben\n- Wartung\nKontakt\nTel. 1' }] });
  await s.page.click('.fund[data-ref="S-2"] button[data-desc]');
  const fs = await s.page.$eval('.fund[data-ref="S-2"] .desc-more summary', e => [getComputedStyle(e).fontSize, getComputedStyle(e).display]);
  const head = await s.page.$eval('#funde-card > summary', e => getComputedStyle(e).fontSize);
  assert.ok(parseFloat(fs[0]) < parseFloat(head), `${fs[0]} < ${head}`);
  assert.notEqual(fs[1], 'flex');
});

test('[simuliert] Kopf ohne Koffer-Symbol; Ausschlusswörter-Hilfe erklärt Komma, ganzes Wort, Stern und Verneinung', { skip }, async t => {
  const s = await session(t);
  assert.equal(await s.page.locator('.header__icon, .header svg path[d^="M20 7h-4V5"]').count(), 0);
  // Hilfe ist eingeklappt (nur die Zeile „ⓘ So funktionieren …“), auf Antippen auf und wieder zu
  assert.equal(await s.page.evaluate(() => document.getElementById('exclude-hint').open), false);
  assert.equal(await s.page.isVisible('.exclude-hint ul'), false);
  assert.match(await s.page.innerText('.exclude-hint summary'), /So funktionieren Ausschlusswörter/);
  await s.page.click('.exclude-hint summary');
  assert.equal(await s.page.isVisible('.exclude-hint ul'), true);
  const h = await s.page.innerText('.exclude-hint');
  await s.page.click('.exclude-hint summary');
  assert.equal(await s.page.isVisible('.exclude-hint ul'), false);
  assert.match(h, /Komma trennen/); assert.match(h, /nicht „Lagerist“/);
  assert.match(h, /Lager\* – der Stern steht für „beliebig weiter“/); assert.match(h, /„Hochregallager“ bleibt sichtbar/);
  assert.match(h, /kein, keine, ohne oder nicht/);
});

// ---------- Funde (Schritt 4b) ----------
const ymd = off => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + off * 864e5));
const fund = (ref, o = {}) => ({ refnr: ref, title: 'Stelle ' + ref, company: 'Firma ' + ref, location: 'München', distanceKm: 4,
  link: 'https://www.arbeitsagentur.de/jobsuche/jobdetail/' + ref, searchNames: ['Test 1'], highlights: [], wishHits: [], hl: false,
  foundAt: Math.floor(Date.now() / 1000), day: ymd(0), status: 'neu', ...o });
const FUNDE = [
  fund('N-1'), fund('N-2', { hl: true, highlights: ['neu', 'wunschwort'], wishHits: ['SPS'] }), fund('N-3', { day: ymd(-1) }), fund('N-4', { day: '2026-11-20' }),
  fund('V-1', { status: 'vielleicht' }), fund('E-1', { status: 'erledigt' }), fund('P-1', { status: 'papierkorb', trashedAt: Math.floor(Date.now() / 1000) }),
];
const panelText = s => s.page.innerText('#funde-panel');
// Wie ein Mensch: Karte ist schon im Bild, dann tippen (nach dem Scrollen greift der Schutz 0,4 s lang)
async function tapMove(s, sel) { await s.page.locator(sel).scrollIntoViewIfNeeded(); await s.page.waitForTimeout(450); await s.page.click(sel); }
const selectedTab = s => s.page.getAttribute('#funde-tabs [aria-selected="true"]', 'data-tab');

test('[simuliert] Funde: abgemeldet unsichtbar; angemeldet mit neuen Funden aufgeklappt, Zähler je Tab, Tab „Neu“ aktiv', { skip }, async t => {
  const out = await session(t, { loggedIn: false, funde: FUNDE });
  assert.equal(await out.visible('#funde-card'), false);
  assert.equal(out.calls.some(c => c.path === 'funde'), false);
  const s = await session(t, { funde: FUNDE });
  assert.equal(await s.visible('#funde-card'), true);
  assert.equal(await s.page.evaluate(() => document.getElementById('funde-card').open), true);
  assert.match(await s.page.innerText('#funde-card summary'), /Funde \(4 neu\)/);
  assert.equal(await selectedTab(s), 'neu');
  const tabs = await s.page.$$eval('#funde-tabs button', bs => bs.map(b => b.innerText.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(tabs, ['Neu (4)', 'Vielleicht (1)', 'Erledigt (1)', 'Papierkorb (1)']);
});

test('[simuliert] Funde: nach Tagen gruppiert (Heute/Gestern/Datum), Highlight zuerst mit ⭐, Link zur BA in neuem Tab', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  const txt = await panelText(s);
  assert.ok(txt.indexOf('Heute · 2') >= 0 && txt.indexOf('Heute · 2') < txt.indexOf('Gestern · 1') && txt.indexOf('Gestern') < txt.indexOf('20.11.2026'), txt);
  assert.ok(txt.indexOf('⭐ Stelle N-2') < txt.indexOf('Stelle N-1'), 'Highlight zuerst');
  assert.match(txt, /neu · Wunschwort \(SPS\)/);
  assert.equal(txt.includes('Stelle V-1'), false, 'andere Tabs nicht sichtbar');
  const a = s.page.locator('.fund[data-ref="N-1"] a.fund__title');
  assert.equal(await a.getAttribute('href'), 'https://www.arbeitsagentur.de/jobsuche/jobdetail/N-1');
  assert.equal(await a.getAttribute('target'), '_blank');
  assert.match(await a.getAttribute('rel'), /noopener/);
});

test('[simuliert] Funde: Tab antippen wechselt; Papierkorb zeigt Löschdatum und „Wiederherstellen“', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  await s.page.click('#funde-tabs [data-tab="vielleicht"]');
  assert.equal(await selectedTab(s), 'vielleicht');
  assert.match(await panelText(s), /Stelle V-1/);
  await s.page.click('#funde-tabs [data-tab="papierkorb"]');
  const txt = await panelText(s);
  assert.match(txt, /Wird am \d\d\.\d\d\.\d{4} gelöscht/);
  assert.equal(await s.page.getAttribute('.fund[data-ref="P-1"] [data-move="neu"]', 'aria-label'), 'Wiederherstellen');
});

test('[simuliert] Funde: Wischen nach links = nächster Tab, nach rechts = vorheriger; senkrecht/kurz wechselt nicht', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  const box = await s.page.locator('#funde-panel').boundingBox();
  const swipe = async (dx, dy = 0) => {
    const x = box.x + box.width / 2, y = box.y + 40;
    await s.page.mouse.move(x, y); await s.page.mouse.down(); await s.page.mouse.move(x + dx, y + dy, { steps: 5 }); await s.page.mouse.up();
  };
  assert.equal(await s.page.isVisible('#funde-hint'), true, 'Hinweis vor dem ersten Wischen');
  await swipe(-30); assert.equal(await s.page.isVisible('#funde-hint'), true, 'zu kurz: Hinweis bleibt');
  await swipe(-150); assert.equal(await selectedTab(s), 'vielleicht');
  assert.equal(await s.page.isVisible('#funde-hint'), false, 'nach dem ersten Wischen weg');
  await s.page.reload(); await s.page.waitForTimeout(400); await s.page.evaluate(() => { document.getElementById('funde-card').open = true; });
  assert.equal(await s.page.isVisible('#funde-hint'), false, 'bleibt weg');
  await swipe(-150); assert.equal(await selectedTab(s), 'vielleicht');
  await swipe(-150); assert.equal(await selectedTab(s), 'erledigt');
  await swipe(150); assert.equal(await selectedTab(s), 'vielleicht');
  await swipe(-30); assert.equal(await selectedTab(s), 'vielleicht', 'zu kurz');
  await swipe(-100, 120); assert.equal(await selectedTab(s), 'vielleicht', 'eher senkrecht (Scrollen)');
  // Nur bei Maus: die senkrechte Bewegung markiert Text, die nächste Geste würde ihn ziehen. Am Handy markiert erst langes Drücken.
  await s.page.evaluate(() => getSelection().removeAllRanges());
  await swipe(150); await swipe(150); assert.equal(await selectedTab(s), 'neu', 'am Anfang bleibt es bei Neu');
});

test('[simuliert] Funde: Verschieben schickt PUT mit Status, Karte wandert in den anderen Tab, Zähler stimmen', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  await tapMove(s, '.fund[data-ref="N-1"] [data-move="vielleicht"]'); await s.page.waitForTimeout(300);
  const c = s.calls.find(x => x.path === 'funde' && x.method === 'PUT');
  assert.equal(c.ref, 'N-1'); assert.deepEqual(c.body, { status: 'vielleicht' });
  assert.equal((await panelText(s)).includes('Stelle N-1'), false);
  assert.match(await s.page.innerText('#funde-card summary'), /3 neu/);
  await s.page.click('#funde-tabs [data-tab="vielleicht"]');
  assert.match(await panelText(s), /Stelle N-1/);
  await s.page.click('#funde-tabs [data-tab="papierkorb"]');
  await tapMove(s, '.fund[data-ref="P-1"] [data-move="neu"]'); await s.page.waitForTimeout(300);
  await s.page.click('#funde-tabs [data-tab="neu"]');
  assert.match(await panelText(s), /Stelle P-1/);
});

test('[simuliert] Funde: Fehler beim Verschieben -> Meldung, Karte bleibt, Knopf wieder nutzbar', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  s.fundeFail = true;
  await tapMove(s, '.fund[data-ref="N-1"] [data-move="erledigt"]'); await s.page.waitForTimeout(300);
  assert.match(await s.page.innerText('#funde-msg'), /nicht abrufbar/);
  assert.match(await panelText(s), /Stelle N-1/);
  assert.equal(await s.page.isEnabled('.fund[data-ref="N-1"] [data-move="erledigt"]'), true);
});

test('[simuliert] Funde: keine Funde -> eingeklappt, leerer Tab mit Hinweis; HTML in Daten wird nicht ausgeführt; nur https-Links', { skip }, async t => {
  const empty = await session(t, { funde: [] });
  assert.equal(await empty.page.evaluate(() => document.getElementById('funde-card').open), false);
  assert.match(await empty.page.innerText('#funde-card summary'), /0 neu/);
  const s = await session(t, { funde: [fund('X-1', { title: '<img src=x onerror="window.__xss=1">', company: '<b>F</b>', link: 'javascript:window.__xss=2' })] });
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.equal(await s.page.locator('#funde-panel img, #funde-panel b').count(), 0);
  assert.match(await s.page.getAttribute('.fund a.fund__title', 'href'), /^https:\/\//);
});

test('[simuliert] Funde: Link aus Telegram (#funde) klappt die Funde auf, auch ohne neue', { skip }, async t => {
  const s = await session(t, { funde: [fund('E-9', { status: 'erledigt' })], url: '/#funde' });
  assert.equal(await s.page.evaluate(() => document.getElementById('funde-card').open), true);
});

test('[simuliert] Funde-Karten und Tabs: Text passt (320 px, 360 px mit großer Schrift), kein seitliches Scrollen', { skip }, async t => {
  for (const [w, fs] of [[320, 16], [360, 21]]) {
    const s = await session(t, { funde: FUNDE });
    await s.page.setViewportSize({ width: w, height: 900 });
    await s.page.addStyleTag({ content: `html{font-size:${fs}px}` });
    await s.page.waitForTimeout(200);
    const bad = await s.page.$$eval('#funde-panel button, #funde-tabs button', bs => bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()));
    assert.deepEqual(bad, [], `${w}px/${fs}px`);
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px: seitliches Scrollen`);
  }
});

test('[simuliert] Kontomenü: oben rechts in der Kopfzeile, zu Beginn zu; Tippen öffnet, Tippen daneben schließt', { skip }, async t => {
  const s = await session(t);
  const box = await s.page.locator('#account-bar summary').boundingBox();
  const vw = await s.page.evaluate(() => innerWidth);
  assert.ok(box.y < 80 && box.x > vw / 2, `Position ${JSON.stringify(box)}`);
  assert.equal(await s.visible('#account-name'), false);
  await s.page.click('#account-bar summary');
  assert.equal(await s.visible('#account-name'), true);
  assert.match(await s.page.innerText('#account-bar .account-pop'), /Angemeldet als\s+Kai/);
  await s.page.click('.header__title');
  assert.equal(await s.visible('#account-name'), false);
});

test('[simuliert] Arbeitsvertrag: drei Knöpfe in einer Zeile, Text einzeilig bei jeder Auswahl (320/360/412 px, auch große Schrift)', { skip }, async t => {
  const s = await session(t, {});
  for (const [w, fs] of [[320, 16], [360, 21], [412, 16], [412, 21]]) {
    await s.page.setViewportSize({ width: w, height: 900 });
    await s.page.evaluate(f => { document.documentElement.style.fontSize = f + 'px'; }, fs);
    // jede Auswahl prüfen: der gewählte Knopf darf nicht breiter werden und umbrechen
    for (const id of ['c-egal', 'c-perm', 'c-fixed']) {
      await s.page.click(`label[for="${id}"]`);
      const r = await s.page.$$eval('.radio-option label', ls => ls.map(l => {
        const b = l.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(l);
        const lines = new Set([...rg.getClientRects()].map(x => Math.round(x.top))).size;
        return { text: l.textContent, top: b.top, lines, over: l.scrollWidth > l.clientWidth + 1 };
      }));
      assert.equal(r.length, 3);
      assert.equal(new Set(r.map(x => Math.round(x.top))).size, 1, `${w}px/${fs}px: nicht in einer Reihe`);
      assert.deepEqual(r.filter(x => x.lines !== 1).map(x => x.text), [], `${w}px/${fs}px, ${id} gewählt: Text zweizeilig`);
      assert.deepEqual(r.filter(x => x.over), [], `${w}px/${fs}px: Text abgeschnitten`);
    }
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px: seitliches Scrollen`);
  }
});

test('[simuliert] Tippen: kein rechteckiges Aufblinken (tap-highlight transparent)', { skip }, async t => {
  const s = await session(t, {});
  const c = await s.page.evaluate(() => getComputedStyle(document.querySelector('#btn-search')).webkitTapHighlightColor);
  assert.equal(c, 'rgba(0, 0, 0, 0)');
});

// Gedrückt halten: Fläche des Knopfs bekommt eine Tönung (inset-Schatten über die ganze Fläche), Bild ändert sich
async function pressDiff(page, sel) {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  const px = () => page.screenshot({ clip: { x: Math.floor(b.x), y: Math.floor(b.y), width: Math.ceil(b.width), height: Math.ceil(b.height) } });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  const before = await page.evaluate(([s]) => getComputedStyle(document.querySelector(s)).boxShadow, [sel]);
  const a = await px();
  await page.mouse.down();
  const during = await page.evaluate(([s]) => getComputedStyle(document.querySelector(s)).boxShadow, [sel]);
  const d = await px();
  await page.mouse.move(b.x + b.width / 2, b.y - 200);   // weg vom Knopf loslassen: kein Klick, nichts wird ausgelöst
  await page.mouse.up();
  return { before, during, changed: !a.equals(d) };
}

test('[simuliert] Knöpfe geben beim Antippen und Halten Rückmeldung über die ganze Fläche – auch künftige Knöpfe', { skip }, async t => {
  const s = await session(t, { searches: [sample()], funde: [{ ...FUNDE[0], refnr: 'P-1' }] });
  await s.openAuto();
  await s.page.evaluate(() => {   // ein „künftiger“ Knopf ohne eigene Regeln
    const b = document.createElement('button'); b.id = 'neu-x'; b.className = 'btn-secondary'; b.textContent = 'Neu'; document.querySelector('.app').prepend(b);
    const c = document.createElement('button'); c.id = 'neu-y'; c.textContent = 'Roh'; document.querySelector('.app').prepend(c);
  });
  const sels = ['.auto-item [data-act="edit"]', '.auto-item [data-act="toggle"]', '.auto-item [data-act="delete"]', '#btn-dry',
    '#btn-search', '.radius-btn[data-radius="25"]', 'label[for="c-perm"]', '[data-toggle="fullTime"]', '.fund[data-ref="P-1"] button[data-desc]', '#neu-x', '#neu-y'];
  for (const sel of sels) {
    if (/c-perm|data-toggle/.test(sel) && !(await s.page.isVisible(sel))) await s.page.click('#filter-header');
    const r = await pressDiff(s.page, sel);
    assert.match(r.during, /inset/, `${sel}: keine Flächen-Rückmeldung (${r.during})`);
    assert.notEqual(r.during, r.before, sel);
    assert.ok(r.changed, `${sel}: sichtbar keine Änderung`);
  }
  // Schalter: gleiche leichte Tönung wie die Knöpfe (Wunsch 14.12.26), kein grelles Aufhellen
  const tg = await s.page.evaluate(() => { const st = [...document.styleSheets].flatMap(ss => { try { return [...ss.cssRules]; } catch { return []; } });
    return st.filter(r => /toggle-item:active/.test(r.selectorText || '')).map(r => [r.style.boxShadow, r.style.filter]); });
  assert.deepEqual(tg, [['inset 0 0 0 100vmax var(--press)', '']]);
  // gesperrter Knopf reagiert nicht
  await s.page.evaluate(() => { document.getElementById('neu-x').disabled = true; });
  const r = await pressDiff(s.page, '#neu-x');
  assert.doesNotMatch(r.during, /inset/);
});

test('[simuliert] Arbeitsvertrag-Knöpfe sehen aus wie die Umkreis-Knöpfe (Form, Abstand, Schrift, Auswahl)', { skip }, async t => {
  const s = await session(t, {});
  for (const w of [360, 412]) {
    await s.page.setViewportSize({ width: w, height: 900 });
    await s.page.click('label[for="c-perm"]');
    await s.page.mouse.move(0, 0); await s.page.waitForTimeout(300);   // Farbübergang abwarten
    const st = await s.page.evaluate(() => {
      const pick = el => { const c = getComputedStyle(el); return { radius: c.borderTopLeftRadius, pad: c.paddingTop + ' ' + c.paddingLeft, fs: c.fontSize,
        bg: c.backgroundColor, border: c.borderTopColor, color: c.color, fw: c.fontWeight, h: Math.round(el.getBoundingClientRect().height) }; };
      return { rOn: pick(document.querySelector('.radius-btn.active')), rOff: pick(document.querySelector('.radius-btn:not(.active)')),
        cOn: pick(document.querySelector('#c-perm + label')), cOff: pick(document.querySelector('#c-egal + label')),
        gapR: getComputedStyle(document.querySelector('.radius-row')).columnGap, gapC: getComputedStyle(document.querySelector('.radio-group')).columnGap };
    });
    assert.deepEqual(st.cOn, st.rOn, `${w}px: gewählt`);
    assert.deepEqual(st.cOff, st.rOff, `${w}px: nicht gewählt`);
    assert.equal(st.gapC, st.gapR);
  }
});

test('[simuliert] Anzeigentext-Knopf: deutlich als Knopf, feste Stelle unter den Chips, bleibt beim Lesen oben stehen', { skip }, async t => {
  const long = Array.from({ length: 120 }, (_, i) => 'Zeile ' + i).join('\n');
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'L-1', description: long }, { ...FUNDE[0], refnr: 'L-2', pay: undefined }] });
  await s.page.setViewportSize({ width: 412, height: 800 });
  const btn = '.fund[data-ref="L-1"] button[data-desc]';
  // Knopf-Optik: Rahmen + farbige Fläche (nicht nur Schrift), wie die anderen Knöpfe; „▾“ zeigt das Aufklappen an
  const st = await s.page.evaluate(b => { const c = getComputedStyle(document.querySelector(b)); return { bw: c.borderTopWidth, bg: c.backgroundColor, fw: c.fontWeight, h: document.querySelector(b).getBoundingClientRect().height }; }, btn);
  assert.equal(st.bw, '1px'); assert.notEqual(st.bg, 'rgba(0, 0, 0, 0)'); assert.equal(st.fw, '600'); assert.ok(st.h >= 26, 'Höhe ' + st.h);   // bewusst nur wenig größer als die Chips (Wunsch 15.12.)
  assert.match(await s.page.innerText(btn), /Anzeigentext\s*▾/);
  // feste Stelle: immer erste Zeile nach den Chips, links bündig – bei Karten mit vielen und ohne Chips
  for (const r of ['L-1', 'L-2']) {
    const x = await s.page.evaluate(ref => { const f = document.querySelector(`.fund[data-ref="${ref}"]`);
      return [f.querySelector('.fund__chips').nextElementSibling.className, Math.round(f.querySelector('button[data-desc]').getBoundingClientRect().left - f.querySelector('.fund__title').getBoundingClientRect().left)]; }, r);
    assert.deepEqual(x, ['desc-wrap', 0], r);
  }
  await s.page.click(btn);
  assert.equal(await s.page.getAttribute(btn, 'aria-expanded'), 'true');
  // lange Anzeige: Seite scrollt, Knopf bleibt oben sichtbar und kann zuklappen
  const descTop = await s.page.evaluate(() => document.querySelector('.fund[data-ref="L-1"] .desc').getBoundingClientRect().top + scrollY);
  await s.page.evaluate(y => scrollTo(0, y + 900), descTop);
  await s.page.waitForTimeout(100);
  const top = await s.page.evaluate(b => document.querySelector(b).getBoundingClientRect().top, btn);
  assert.ok(top >= 0 && top < 40, 'Knopf nicht oben sichtbar: ' + top);
  await s.page.click(btn);
  assert.equal(await s.page.isVisible('.fund[data-ref="L-1"] .desc'), false);
  const after = await s.page.evaluate(() => document.querySelector('.fund[data-ref="L-1"]').getBoundingClientRect().top);
  assert.ok(after >= -2 && after < 200, 'nach dem Zuklappen zurück zur Karte: ' + after);
});

// Position nach (weichem) Scrollen, sobald sie sich nicht mehr ändert
async function settledTop(page, sel) {
  let last = NaN;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(100);
    const top = await page.$eval(sel, c => c.getBoundingClientRect().top);
    if (Math.abs(top - last) < 0.5) return top;
    last = top;
  }
  return last;
}

test('[simuliert] Anzeigentext: dezenter ↑ am Textende führt zum Kopf der eigenen Karte (jede Karte ihr eigener)', { skip }, async t => {
  const long = Array.from({ length: 120 }, (_, i) => 'Zeile ' + i).join('\n');
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'U-1', description: long }, { ...FUNDE[0], refnr: 'U-2', description: long }] });
  await s.page.setViewportSize({ width: 412, height: 800 });
  await s.page.click('.fund[data-ref="U-1"] button[data-desc]');
  await s.page.click('.fund[data-ref="U-2"] button[data-desc]');
  assert.equal(await s.page.locator('.fund[data-ref="U-1"] .desc button[data-desc-up]').count(), 1);
  assert.equal(await s.page.locator('.fund[data-ref="U-2"] .desc button[data-desc-up]').count(), 1);
  // dezent: kein gefüllter Hintergrund, gedämpfte Farbe, klein
  const st = await s.page.$eval('.fund[data-ref="U-2"] button[data-desc-up]', b => { const c = getComputedStyle(b); return [c.backgroundColor, b.getBoundingClientRect().width]; });
  assert.equal(st[0], 'rgba(0, 0, 0, 0)'); assert.ok(st[1] <= 36);
  for (const r of ['U-2', 'U-1']) {
    await s.page.click(`.fund[data-ref="${r}"] button[data-desc-up]`);
    const top = await settledTop(s.page, `.fund[data-ref="${r}"]`);
    assert.ok(top >= 0 && top < 20, `${r}: Kopf der Karte oben (${top})`);
    assert.ok(await s.page.locator(`.fund[data-ref="${r}"] button[data-desc]`).isVisible());
    await s.page.click(`.fund[data-ref="${r}"] button[data-desc]`);
    assert.equal(await s.page.isVisible(`.fund[data-ref="${r}"] .desc`), false, r + ' eingeklappt');
  }
  // Treffer der manuellen Suche haben ihn auch; Fehlermeldung (kein Text) braucht keinen
  await manualSearch(s);
  const ref = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  await s.page.click(`${resultCard(ref)} button[data-desc]`); await s.page.waitForTimeout(300);
  await s.page.click(`${resultCard(ref)} button[data-desc-up]`);
  const top = await settledTop(s.page, resultCard(ref));
  assert.ok(top >= 0 && top < 20, 'Treffer: ' + top);
});

test('[simuliert] Bearbeiten lädt auch die Ausschlusswörter ins Feld; Liste zeigt sie an', { skip }, async t => {
  const s = await session(t, { searches: [sample({ filters: { ...sample().filters, excludeWords: ['Vertrieb', 'Lager*'] } })] });
  await s.openAuto();
  assert.match(await s.page.innerText('#auto-list'), /🚫 Vertrieb, Lager\*/);
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(300);
  assert.equal(await s.page.inputValue('#exclude-words'), 'Vertrieb, Lager*');
});

test('[simuliert] Fundkarte: Lohn, Vertrag, Arbeitszeit, Eintritt, Beruf laut BA (orange bei Abweichung), Alter; alte Funde ohne Zusatzinfos', { skip }, async t => {
  const pub = ymd(-3);
  const s = await session(t, { funde: [
    fund('D-1', { pay: '22–26 €/Std.', contract: 'befristet 12 Mon.', workTime: 'Vollzeit', start: 'ab sofort', profession: 'Elektroniker/in - Betriebstechnik', professionMismatch: true, publishedAt: pub }),
    fund('D-2', { pay: null, contract: 'Vertrag k. A.', workTime: null, start: null, profession: 'Industriemechaniker/in', professionMismatch: false, publishedAt: ymd(0) }),
    fund('D-3'),
  ] });
  const c1 = await s.page.innerText('.fund[data-ref="D-1"]');
  for (const x of ['💶 22–26 €/Std.', 'befristet 12 Mon.', 'Vollzeit', 'ab sofort', 'Beruf laut BA: Elektroniker/in - Betriebstechnik', 'seit 3 Tagen online', 'Suche: Test 1']) assert.ok(c1.includes(x), x);
  assert.equal(await s.page.locator('.fund[data-ref="D-1"] .fund__line--warn').count(), 1);
  assert.equal(await s.page.locator('.fund[data-ref="D-1"] .chip--pay').count(), 1);
  const c2 = await s.page.innerText('.fund[data-ref="D-2"]');
  assert.match(c2, /💶 kein Lohn angegeben/); assert.match(c2, /seit heute online/);
  assert.equal(await s.page.locator('.fund[data-ref="D-2"] .fund__line--warn').count(), 0);
  // alter Fund: keine Info-Chips (keine leeren/falschen Angaben), nur Herkunft; Knopf „Anzeigentext“ in eigener Zeile darunter
  assert.deepEqual(await s.page.$$eval('.fund[data-ref="D-3"] .fund__chips > *', els => els.map(e => e.textContent.trim())), ['🤖 automatisch']);
  assert.equal(await s.page.locator('.fund[data-ref="D-3"] .fund__chips + .desc-wrap button[data-desc]').count(), 1);
  const icons = await s.page.$$eval('.fund[data-ref="D-1"] .move-btn', bs => bs.map(b => [b.textContent, b.getAttribute('aria-label')]));
  assert.deepEqual(icons, [['🤔', 'Vielleicht'], ['✓', 'Erledigt'], ['🗑', 'Papierkorb']]);
});

test('[simuliert] Fundkarte: Tippen direkt nach dem Scrollen zählt nicht; danach schon', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  const sel = '.fund[data-ref="N-1"] [data-move="papierkorb"]';
  await s.page.locator(sel).scrollIntoViewIfNeeded(); await s.page.waitForTimeout(450);
  await s.page.evaluate(() => { window.scrollBy(0, 1); window.dispatchEvent(new Event('scroll')); });   // Finger scrollt gerade
  await s.page.click(sel, { force: true }); await s.page.waitForTimeout(200);
  assert.equal(s.calls.some(c => c.path === 'funde' && c.method === 'PUT'), false, 'beim Scrollen ignoriert');
  await s.page.waitForTimeout(450);
  await s.page.click(sel); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.path === 'funde' && c.method === 'PUT' && c.ref === 'N-1'));
});

test('[simuliert] Fundkarte: nach dem Verschieben „Rückgängig“ (6 s) – stellt alten Status wieder her', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  await tapMove(s, '.fund[data-ref="N-1"] [data-move="papierkorb"]'); await s.page.waitForTimeout(300);
  assert.equal(await s.visible('#undo-bar'), true);
  assert.match(await s.page.innerText('#undo-bar'), /Nach „Papierkorb“ verschoben/);
  await s.page.click('#btn-undo'); await s.page.waitForTimeout(300);
  const puts = s.calls.filter(c => c.path === 'funde' && c.method === 'PUT');
  assert.deepEqual(puts.map(c => [c.ref, c.body.status]), [['N-1', 'papierkorb'], ['N-1', 'neu']]);
  assert.match(await panelText(s), /Stelle N-1/);
  assert.equal(await s.visible('#undo-bar'), false);
  await tapMove(s, '.fund[data-ref="N-2"] [data-move="erledigt"]'); await s.page.waitForTimeout(6300);
  assert.equal(await s.visible('#undo-bar'), false, 'verschwindet nach 6 s');
});

const resultCard = ref => `#job-cards .job-card[data-ref="${ref}"]`;
async function manualSearch(s) {
  await s.page.fill('#q', 'Mechaniker'); await s.page.fill('#loc', 'München'); await s.page.click('#btn-search');
  await s.page.waitForSelector('#job-cards .job-card[data-ref]');
}
test('[simuliert] Treffer merken: 🤔 legt die Stelle in „Funde“ (Vielleicht), Karte zeigt Status; Rückgängig löscht wieder', { skip }, async t => {
  const s = await session(t, { funde: [] });
  await manualSearch(s);
  const ref = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  const card = resultCard(ref);
  assert.equal(await s.page.locator(`${card} button[data-mmove]`).count(), 3, '🤔 ✓ 🗑');
  await tapMove(s, `${card} button[data-mmove="vielleicht"]`);
  await s.page.waitForTimeout(300);
  const post = s.calls.find(c => c.path === 'funde' && c.method === 'POST');
  assert.equal(post.ref, ref); assert.equal(post.body.status, 'vielleicht'); assert.equal(typeof post.body.distanceKm, 'number');
  assert.match(await s.page.innerText(card), /In Funde: Vielleicht/);
  assert.equal(await s.page.locator(`${card} button[data-mmove="vielleicht"][aria-pressed="true"]:disabled`).count(), 1, 'aktueller Status hervorgehoben');
  assert.equal(await s.page.locator(`${card} button[data-mmove]`).count(), 3, 'feste Plätze, kein ↩ bei manuellen');
  await s.page.click('#funde-card summary').catch(() => {});
  if (!(await s.page.evaluate(() => document.getElementById('funde-card').open))) await s.page.click('#funde-card summary');
  await s.page.click('#funde-tabs [data-tab="vielleicht"]');
  assert.equal(await s.page.locator(`#funde-panel .fund[data-ref="${ref}"]`).count(), 1, 'in Funde/Vielleicht');
  assert.match(await s.page.innerText('#undo-text'), /Vielleicht/);
  await s.page.click('#btn-undo'); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.method === 'DELETE' && c.ref === ref));
  assert.doesNotMatch(await s.page.innerText(card), /In Funde/);
  assert.equal(await s.page.locator(`${card} button[data-mmove]`).count(), 3);
  assert.equal(s.funde.length, 0);
});

test('[simuliert] Treffer schon in Funde: Status sichtbar, Verschieben ändert nur den Status, Rückgängig löscht nicht', { skip }, async t => {
  const out = await session(t, {});
  await manualSearch(out);
  const ref = await out.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');   // sichtbarer Treffer
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: ref, status: 'erledigt' }] });
  await manualSearch(s);
  assert.match(await s.page.innerText(resultCard(ref)), /In Funde: Erledigt/);
  await tapMove(s, `${resultCard(ref)} button[data-mmove="papierkorb"]`);
  await s.page.waitForTimeout(300);
  assert.match(await s.page.innerText(resultCard(ref)), /In Funde: Papierkorb/);
  assert.equal(s.funde[0].status, 'papierkorb');
  await s.page.click('#btn-undo'); await s.page.waitForTimeout(300);
  assert.equal(s.funde.length, 1, 'Rückgängig löscht vorhandene Funde nicht');
  assert.match(await s.page.innerText(resultCard(ref)), /In Funde: Erledigt/);
});

test('[simuliert] Anzeigentext: auf Antippen geladen (einmal), nur als Text, Zeitarbeit laut BA; gespeicherter Text ohne Abruf', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'G-1', description: 'Gespeicherter Text', temp: false, agency: true }] });
  assert.match(await s.page.innerText('.fund[data-ref="G-1"]'), /Private Vermittlung \(laut BA\)/);
  await s.page.click('.fund[data-ref="G-1"] button[data-desc]');
  assert.match(await s.page.innerText('.fund[data-ref="G-1"] .desc'), /Laut BA: private Arbeitsvermittlung\s+Gespeicherter Text/);
  assert.equal(s.detailReqs.length, 0);
  await manualSearch(s);
  const first = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  const c1 = resultCard(first);
  await s.page.click(`${c1} button[data-desc]`); await s.page.waitForTimeout(300);
  // aufbereitet: „Ihre Aufgaben“ wird zum Abschnitt „🔧 Aufgaben“
  assert.match(await s.page.innerText(`${c1} .desc-struct`), /🔧 Aufgaben\s+<b>Wartung<\/b> von Anlagen/);
  await s.page.click(`${c1} button[data-desc-orig]`);   // Originaltext: nur Markdown-Zeichen entfernt
  const txt = await s.page.innerText(`${c1} .desc`);
  assert.match(txt, /Laut BA: Zeitarbeit/); assert.match(txt, /<b>Wartung<\/b> von Anlagen/);
  assert.match(txt, /^Ihre Aufgaben$/m, 'ohne ##'); assert.match(txt, /Elektriker\*in gern auch Quereinsteiger, 3 \* 8 h/, 'ohne \\ und **');
  assert.doesNotMatch(txt, /\n\s*\n\s*\n/, 'keine Riesenlücken');
  assert.equal(await s.page.locator(`${c1} .desc b`).count(), 0, 'kein HTML');
  await s.page.click(`${c1} button[data-desc]`);
  assert.equal(await s.page.isVisible(`${c1} .desc`), false);
  await s.page.click(`${c1} button[data-desc]`);
  assert.equal(s.detailReqs.length, 1); assert.equal(s.detailReqs[0].auth, 'Bearer ' + SESSION, 'mit Anmeldung');
  s.detailFail = true;
  const refs = await s.page.$$eval('#job-cards .job-card[data-ref]', cs => cs.map(c => c.dataset.ref));
  const c2 = resultCard(refs[1]);
  await s.page.click(`${c2} button[data-desc]`); await s.page.waitForTimeout(300);
  assert.match(await s.page.innerText(`${c2} .desc`), /Anzeigentext nicht abrufbar: BA antwortet mit 500/);
});

test('[simuliert] Trefferkarte: Tippen direkt nach dem Scrollen zählt nicht; danach schon', { skip }, async t => {
  const s = await session(t, { funde: [] });
  await manualSearch(s);
  const ref = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  const sel = `${resultCard(ref)} [data-mmove="erledigt"]`;
  await s.page.locator(sel).scrollIntoViewIfNeeded(); await s.page.waitForTimeout(450);
  await s.page.evaluate(() => { window.scrollBy(0, 1); window.dispatchEvent(new Event('scroll')); });
  await s.page.click(sel, { force: true }); await s.page.waitForTimeout(200);
  assert.equal(s.calls.some(c => c.path === 'funde' && c.method === 'POST'), false, 'beim Scrollen ignoriert');
  await s.page.waitForTimeout(450);
  await s.page.click(sel); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.path === 'funde' && c.method === 'POST' && c.ref === ref));
});

test('[simuliert] Fundkarte: Herkunft vorne – „🖐 manuell“ bzw. „🤖 automatisch“ (auch alte Funde)', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'MAN-1', manual: true, searchNames: ['Manuelle Suche'] }, { ...FUNDE[0], refnr: 'AUTO-1' }] });
  const first = await s.page.$$eval('.fund[data-ref="MAN-1"] .fund__chips > *', els => els.map(e => e.textContent.trim()));
  assert.equal(first[0], '🖐 manuell');
  assert.equal(await s.page.locator('.fund[data-ref="AUTO-1"] .chip--manual').count(), 0);
  const auto = await s.page.$$eval('.fund[data-ref="AUTO-1"] .fund__chips > *', els => els.map(e => e.textContent.trim()));
  assert.equal(auto[0], '🤖 automatisch');
  assert.equal(auto.filter(x => /manuell|automatisch/.test(x)).length, 1, 'genau eine Herkunft');
});


test('[simuliert] Feste Plätze: 🤔 ✓ 🗑 bleiben stehen, aktueller Status hervorgehoben; ↩ nur bei automatischen Funden außerhalb „Neu“', { skip }, async t => {
  const s = await session(t, { funde: [] });
  await manualSearch(s);
  const ref = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  const xs = () => s.page.$$eval(`${resultCard(ref)} .move-btn`, bs => bs.map(b => [b.textContent, Math.round(b.getBoundingClientRect().left)]));
  const before = await xs();
  assert.deepEqual(before.map(x => x[0]), ['🤔', '✓', '🗑']);
  await tapMove(s, `${resultCard(ref)} button[data-mmove="erledigt"]`); await s.page.waitForTimeout(300);
  assert.deepEqual(await xs(), before, 'Knöpfe springen nicht');
  assert.equal(await s.page.getAttribute(`${resultCard(ref)} button[data-mmove="erledigt"]`, 'aria-pressed'), 'true');
  // Automatischer Fund in „Vielleicht“: ↩ links dazu, 🤔 ✓ 🗑 an denselben Plätzen wie in „Neu“
  const s2 = await session(t, { funde: [{ ...FUNDE[0], refnr: 'AU-1', status: 'neu' }, { ...FUNDE[0], refnr: 'AU-2', status: 'vielleicht' }] });
  const pos = sel => s2.page.$$eval(`${sel} .move-btn`, bs => bs.map(b => [b.textContent, Math.round(b.getBoundingClientRect().right), b.disabled]));
  const neu = await pos('.fund[data-ref="AU-1"]');
  assert.deepEqual(neu.map(x => x[0]), ['🤔', '✓', '🗑']);
  await s2.page.click('#funde-tabs [data-tab="vielleicht"]');
  const vie = await pos('.fund[data-ref="AU-2"]');
  assert.deepEqual(vie.map(x => x[0]), ['↩', '🤔', '✓', '🗑']);
  assert.deepEqual(vie.slice(1).map(x => x[1]), neu.map(x => x[1]), 'gleiche Plätze');
  assert.deepEqual(vie.map(x => x[2]), [false, true, false, false], 'nur der aktuelle ist gesperrt');
  assert.equal(await s2.page.getAttribute('.fund[data-ref="AU-2"] [data-move="neu"]', 'aria-label'), 'Zurück zu Neu');
});

test('[simuliert] Ränder (Vorschlag B): Text der Funde und Treffer beginnt höchstens 24 px vom Rand (412 px), kein seitliches Scrollen', { skip }, async t => {
  const s = await session(t, { funde: FUNDE });
  await s.page.setViewportSize({ width: 412, height: 900 });
  await manualSearch(s);
  const m = await s.page.evaluate(() => ({
    fund: document.querySelector('.fund .fund__title').getBoundingClientRect().left,
    job: document.querySelector('#job-cards .fund__title').getBoundingClientRect().left,
    over: document.documentElement.scrollWidth > innerWidth }));
  assert.ok(m.fund <= 24, `Fund ${m.fund}`); assert.ok(m.job <= 24, `Treffer ${m.job}`); assert.equal(m.over, false);
});


test('[simuliert] Anzeigentext: Ausschlusswörter farbig markiert, verneinte durchgestrichen, Übersicht mit Anzahl', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'X-1', searchIds: ['a1b2c3d4e5f60718'], description: 'Keine Zeitarbeit! Arbeit über Zeitarbeit bei Kunden, <b>Lagerist</b>.' }],
    searches: [sample({ filters: { ...sample().filters, excludeWords: ['Zeitarbeit', 'Lager*'] } })] });
  await s.page.waitForTimeout(300);
  await s.page.click('.fund[data-ref="X-1"] button[data-desc]');
  const box = '.fund[data-ref="X-1"] .desc';
  assert.match(await s.page.innerText(box), /Ausschlusswörter im Text \(blenden hier nicht aus\): Zeitarbeit 2× \(davon 1× verneint\), Lager\* 1×/);
  for (const view of ['.desc-struct', '.desc-orig'])   // gleiche Markierung in beiden Ansichten
    assert.deepEqual(await s.page.$$eval(`${box} ${view} mark`, ms => ms.map(m => [m.textContent, m.classList.contains('xw--neg')])),
      [['Zeitarbeit', true], ['Zeitarbeit', false], ['Lagerist', false]], view);
  assert.equal(await s.page.locator(`${box} b`).count(), 0, 'BA-Text bleibt Text');
  // Trefferkarte: Wörter der manuellen Suche
  await s.page.fill('#exclude-words', 'Wartung');
  await manualSearch(s);
  const ref = await s.page.getAttribute('#job-cards .job-card[data-ref]', 'data-ref');
  await s.page.click(`${resultCard(ref)} button[data-desc]`); await s.page.waitForTimeout(300);
  assert.deepEqual(await s.page.$$eval(`${resultCard(ref)} .desc-struct mark`, ms => ms.map(m => m.textContent)), ['Wartung']);
});


test('[simuliert] Automatische Suchen: Zeitplan-Hinweis und „Letzter automatischer Lauf“ (Zeit Berlin, Ergebnis, Fehler)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  assert.match(await s.page.innerText('#auto-sub'), /Mo–Fr ca\. 6 und 16 Uhr · Sa 16 Uhr · So keine Suche\s+Sommerzeit 7 und 17 Uhr · Start bis zu 1 Std\. später/);
  assert.match(await s.page.innerText('#auto-sub'), /⏳\s*Noch kein automatischer Lauf/);
  assert.doesNotMatch(await s.page.innerText('#auto-sub'), /von 3/);
  assert.doesNotMatch(await s.page.innerText('#auto-sub'), /erst nach Freigabe/);
  s.lastRun = { at: Date.UTC(2026, 11, 13, 15, 7) / 1000, found: 3, errors: 0 };
  await s.page.reload(); await s.page.waitForTimeout(400); await s.openAuto();
  assert.match(await s.page.innerText('#auto-sub'), /✅\s*Letzter Lauf: 13\.12\., 16:07 Uhr · 3 neue Stellen/);
  s.lastRun = { at: Date.UTC(2026, 11, 13, 5, 30) / 1000, found: 0, errors: 2 };
  await s.page.reload(); await s.page.waitForTimeout(400); await s.openAuto();
  assert.match(await s.page.innerText('#auto-sub'), /⚠️\s*Letzter Lauf: 13\.12\., 06:30 Uhr · 2 Fehler/);
});


test('[simuliert] Schicht-Schalter steht unter „Ausblenden“ (AN = ausblenden, Standard AN); Speichern/Laden/Zurücksetzen wie bisher', { skip }, async t => {
  const s = await session(t, { searches: [sample({ filters: { ...sample().filters, showShift: false } })] });
  // kein eigener Bereich „Arbeitsbedingungen“ mehr; Schalter ist der erste unter „Ausblenden“
  assert.doesNotMatch(await s.page.evaluate(() => document.body.textContent), /Arbeitsbedingungen/);
  const sec = await s.page.$$eval('[data-toggle="hideShift"]', els => els.map(e => [e.closest('.filter-section').querySelector('.filter-section__title').textContent, e.closest('.toggle-grid').firstElementChild === e]));
  assert.deepEqual(sec, [['Ausblenden', true]]);
  assert.equal(await s.page.isChecked('#t-hideShift'), true, 'Standard: ausblenden');
  // ausschalten → Schicht-Stellen werden gesucht und gespeichert als showShift: true
  await s.page.click('[data-toggle="hideShift"] .toggle-item__label');
  assert.equal(await s.page.isChecked('#t-hideShift'), false);
  await s.page.fill('#q', 'Mechaniker'); await s.page.fill('#loc', 'München');
  await s.page.click('#btn-save-auto'); await s.page.fill('#sv-name', 'Mit Schicht'); await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  assert.equal(s.calls.find(c => c.path === 'searches' && c.method === 'POST').body.filters.showShift, true);
  // gespeicherte Suche mit showShift false laden → Schalter AN
  await s.openAuto();
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(400);
  assert.equal(await s.page.isChecked('#t-hideShift'), true);
  // Zurücksetzen → Standard (AN)
  await s.page.click('[data-toggle="hideShift"] .toggle-item__label');
  await s.page.click('#btn-reset'); await s.page.waitForTimeout(300);
  assert.equal(await s.page.isChecked('#t-hideShift'), true);
});

test('[simuliert] Kopf ohne Werbezeile; Automatische Suchen: Filter als einzelne Chips, Wunschwörter nur wenn vorhanden', { skip }, async t => {
  const s = await session(t, { searches: [sample(), sample({ id: 'b'.repeat(16), name: 'Ohne', wishWords: [],
    filters: { contract: 'any', fullTime: true, partTime: true, showShift: true, hideTemp: false, hideRecruiter: false, hideTraining: false, strictQuery: false } })] });
  assert.doesNotMatch(await s.page.innerText('header'), /wirklich zu dir passen/);
  await s.openAuto();
  const items = s.page.locator('.auto-item');
  assert.deepEqual(await items.nth(0).locator('.auto-item__chips .chip').allInnerTexts(), ['● aktiv', 'unbefristet', 'Vollzeit', 'ohne Zeitarbeit', 'ohne Ausbildung']);
  assert.match(await items.nth(0).innerText(), /⭐ Wunschwörter: SPS, Hydraulik/);
  assert.match(await items.nth(0).innerText(), /🔍 Mechatroniker · Augsburg · 50 km/);
  assert.deepEqual(await items.nth(1).locator('.auto-item__chips .chip').allInnerTexts(), ['● aktiv', 'keine Filter']);
  // Langer Name einer pausierten Suche: Name bekommt die volle Breite (Status steht bei den Chips)
  await s.page.evaluate(() => { autoSearches[1].active = false; autoSearches[1].name = 'Industriemechaniker Berlin'; renderAutoList(); });
  await s.page.setViewportSize({ width: 360, height: 800 });
  const nm = s.page.locator('.auto-item').nth(1).locator('.auto-item__name');
  const box = await nm.boundingBox(), item = await s.page.locator('.auto-item').nth(1).boundingBox();
  assert.ok(box.height < 30, 'Name einzeilig, Höhe ' + box.height);
  assert.ok(box.width > item.width - 60, 'Name nutzt die ganze Breite');
  assert.equal(await s.page.locator('.auto-item').nth(1).locator('.auto-item__chips .chip').first().innerText(), '❚❚ pausiert');
  assert.doesNotMatch(await items.nth(1).innerText(), /Wunschwörter/);
});

test('[simuliert] Bearbeiten einer automatischen Suche klappt den Filterbereich auf, Übersicht zeigt deren Filter', { skip }, async t => {
  const s = await session(t, { searches: [sample()], filterClosed: true });
  assert.equal(await s.page.isVisible('#filter-body'), false);
  await s.openAuto();
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(300);
  assert.equal(await s.page.isVisible('#filter-body'), true);
  await s.page.click('#filter-header');
  assert.deepEqual(await s.page.locator('#filter-summary .chip').allInnerTexts(), ['unbefristet', 'Vollzeit', 'ohne Zeitarbeit', 'ohne Ausbildung']);
});

test('[simuliert] Funde/Automatische Suchen: Kopfzeile wie „Filter“ – gleicher Pfeil, zu = unten, keine Tönung beim Halten/Hover', { skip }, async t => {
  const s = await session(t, { searches: [sample()], funde: [{ ...FUNDE[0], refnr: 'P-1' }] });
  await s.page.evaluate(() => { document.getElementById('funde-card').open = false; document.getElementById('auto-card').open = false; });
  await s.page.waitForTimeout(350);   // Dreh-Animation des Pfeils abwarten
  const filterChev = await s.page.$eval('#filter-chevron', e => e.innerHTML.trim());
  const ang = sel => s.page.$eval(sel, e => { const m = new DOMMatrix(getComputedStyle(e).transform); return Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI); });
  await s.page.evaluate(() => { const fb = document.getElementById('filter-body'); if (!fb.classList.contains('collapsed')) document.getElementById('filter-header').click(); });
  await s.page.waitForTimeout(350);
  const filterClosed = Math.abs(await ang('#filter-chevron'));
  for (const id of ['funde-card', 'auto-card']) {
    const sum = `#${id} > summary`, chev = `${sum} .auto-chev`;
    assert.equal(await s.page.$eval(chev, e => e.tagName.toLowerCase()), 'svg');
    assert.equal(await s.page.$eval(chev, e => e.innerHTML.trim()), filterChev, `${id}: gleicher Pfeil wie Filter`);
    const box = await s.page.$eval(chev, e => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
    assert.deepEqual(box, [16, 16]);
    assert.equal(Math.abs(await ang(chev)), filterClosed, `${id}: zu → Pfeil wie bei zugeklapptem Filter`);
    assert.doesNotMatch(await s.page.innerText(sum), /▾/);
    const r = await pressDiff(s.page, sum);
    assert.doesNotMatch(r.during, /inset/, `${id}: Tönung beim Halten (${r.during})`);
    await s.page.hover(sum);
    assert.equal(await s.page.$eval(sum, e => getComputedStyle(e).boxShadow), 'none', `${id}: Hover-Tönung`);
    await s.page.click(sum); await s.page.waitForTimeout(350);
    assert.equal(await s.page.$eval(`#${id}`, e => e.open), true);
    assert.equal(await ang(chev), 0, `${id}: offen → Pfeil nach oben`);
  }
});

test('[simuliert] Auf-/Zuklappen ohne Springen: Zuklappen gleitet weich (kein harter Sprung), danach kein Leerraum; Aufklappen hält die Kopfzeile', { skip }, async t => {
  const s = await session(t, { searches: [sample()], funde: Array.from({ length: 6 }, (_, k) => ({ ...FUNDE[0], refnr: 'P-' + k })) });
  await s.page.setViewportSize({ width: 390, height: 760 });
  const top = sel => s.page.$eval(sel, e => Math.round(e.getBoundingClientRect().top));
  const spacer = () => s.page.$eval('#page-spacer', e => e.offsetHeight);
  const noBlank = () => s.page.evaluate(() => document.getElementById('page-spacer').offsetHeight === 0 && Math.round(scrollY) <= Math.max(0, document.documentElement.scrollHeight - innerHeight));
  // Weg der Kopfzeile pro Bild aufzeichnen, dann klicken: weich = mehrere Zwischenschritte, kein einzelner großer Satz
  const track = async (sel, click) => {
    await s.page.evaluate(sel => { window.__trk = []; const el = document.querySelector(sel); const t0 = performance.now();
      const f = () => { window.__trk.push(Math.round(el.getBoundingClientRect().top)); if (performance.now() - t0 < 1200) requestAnimationFrame(f); }; f(); }, sel);
    await s.page.click(click); await s.page.waitForTimeout(1400);
    return s.page.evaluate(() => window.__trk);
  };
  const smooth = (path, label) => {
    const steps = path.slice(1).map((v, i) => Math.abs(v - path[i]));
    const total = Math.abs(path.at(-1) - path[0]);
    assert.ok(total > 100, `${label}: Szenario bewegt die Seite (${total} px)`);
    assert.ok(Math.max(...steps) < total * 0.6, `${label}: harter Sprung (${Math.max(...steps)} von ${total} px)`);
    assert.ok(new Set(path).size >= 4, `${label}: zu wenige Zwischenschritte`);
  };
  const fb = () => s.page.$eval('#filter-body', e => e.classList.contains('collapsed'));
  if (await fb()) await s.page.click('#filter-header');
  await s.page.evaluate(() => { for (const id of ['funde-card', 'auto-card']) document.getElementById(id).open = false; });
  await s.page.waitForTimeout(300);
  // Filter-Kopfzeile oben an den Rand, darunter nur noch der offene Filter (keine Ergebnisse)
  await s.page.evaluate(() => scrollTo(0, document.getElementById('filter-header').getBoundingClientRect().top + scrollY - 10));
  await s.page.waitForTimeout(150);
  assert.equal(await top('#filter-header'), 10);
  smooth(await track('#filter-header', '#filter-header'), 'Filter zu');
  assert.equal(await fb(), true);
  assert.ok(await noBlank(), 'Filter zu: kein Leerraum');
  const after = await top('#filter-header');
  await s.page.click('#filter-header'); await s.page.waitForTimeout(400);
  assert.equal(await fb(), false);
  assert.equal(await top('#filter-header'), after, 'Aufklappen: Kopfzeile bleibt stehen');
  assert.equal(await spacer(), 0);
  // Funde (<details>): gleiches Verhalten (Filter zu, hoher Bildschirm → unter Funde bleibt zu wenig Seite)
  await s.page.evaluate(() => setFilterOpen(false));
  await s.page.setViewportSize({ width: 390, height: 1100 });
  await s.page.evaluate(() => document.getElementById('funde-card').open = true); await s.page.waitForTimeout(300);
  await s.page.evaluate(() => scrollTo(0, document.querySelector('#funde-card > summary').getBoundingClientRect().top + scrollY - 10));
  await s.page.waitForTimeout(150);
  assert.equal(await top('#funde-card > summary'), 10, 'Funde-Kopfzeile oben am Rand');
  smooth(await track('#funde-card > summary', '#funde-card > summary'), 'Funde zu');
  assert.equal(await s.page.$eval('#funde-card', e => e.open), false);
  assert.ok(await noBlank(), 'Funde zu: kein Leerraum');
  const fAfter = await top('#funde-card > summary');
  await s.page.click('#funde-card > summary'); await s.page.waitForTimeout(400);
  assert.equal(await top('#funde-card > summary'), fAfter, 'Funde aufklappen: Kopfzeile bleibt stehen');
});

test('[simuliert] Anfahrt: Abfahrtsort suchen/antippen/merken, Zeiten auf Treffern und Funden, kurze grün, BA-km entfällt, Entfernen', { skip }, async t => {
  const geo = { lat: 52.45, lon: 13.3, prec: 'strasse' };
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'W-1', distanceKm: 77, geo }, { ...FUNDE[0], refnr: 'W-2', distanceKm: 88, geo: { ...geo, prec: 'plz' },
    commute: { from: '52.5219,13.4132', car: { min: 19, km: 7.5 }, pt: { min: 50 }, prec: 'plz' } }, { ...FUNDE[0], refnr: 'W-3', distanceKm: 99 }] });
  const calls = []; let saved = null, ptDown = true;
  const place = { label: '10178 Berlin, <b>Alexanderplatz</b> 1', lat: 52.5219, lon: 13.4132 };
  await s.page.route('**/api/anfahrt*', r => {
    const q = r.request(), u = new URL(q.url()), body = q.postData() ? JSON.parse(q.postData()) : null; calls.push({ m: q.method(), q: u.searchParams.get('q'), body });
    const ok = b => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.searchParams.has('q')) return ok({ places: [place] });
    if (q.method() === 'POST') return ok({ commutes: Object.fromEntries(body.to.map(x => [x.ref, ptDown ? { car: { min: 22, km: 14.2 }, pt: null, ptErr: true, prec: x.prec } : { car: { min: 22, km: 14.2 }, pt: { min: 31 }, prec: x.prec }])) });
    if (q.method() === 'PUT') saved = body; if (q.method() === 'DELETE') saved = null;
    return ok({ home: saved });
  });
  await s.page.setViewportSize({ width: 320, height: 800 });
  await s.page.evaluate(() => { document.getElementById('funde-card').open = true; });
  assert.equal(await s.page.locator('.fund__way').count(), 0, 'ohne Abfahrtsort keine Anfahrt');
  await s.page.fill('#home-q', 'Alexanderplatz 1'); await s.page.press('#home-q', 'Enter');
  await s.page.click('#home-list button'); await s.page.waitForTimeout(300);
  assert.equal(await s.visible('#home-saved'), true, 'Bestätigung');
  assert.deepEqual(saved, place); assert.equal(await s.page.innerText('#home-label'), place.label, 'Text entschärft');
  assert.equal(await s.visible('#home-edit'), false);
  const card = ref => s.page.locator(`.fund[data-ref="${ref}"]`);
  await card('W-1').scrollIntoViewIfNeeded(); await s.page.waitForTimeout(500);
  assert.match(await card('W-1').innerText(), /22 min[\s\S]*🚌 Öffis: nochmal versuchen/, 'Aussetzer wird gezeigt');
  ptDown = false; await card('W-1').locator('[data-way-retry]').click(); await s.page.waitForTimeout(400);
  assert.equal(await card('W-1').locator('.fund__way').innerText().then(x => x.replace(/\s+/g, ' ')), '🚗 22 min · 14,2 km 🚌 31 min');
  assert.deepEqual(await card('W-1').locator('.fund__way .chip--ok:visible').allInnerTexts(), ['🚌 31 min']);
  assert.doesNotMatch(await card('W-1').innerText(), /77 km/);
  assert.doesNotMatch(await s.page.innerText('body'), /BVG/, 'keine feste Stadt in der Oberfläche');
  assert.match(await card('W-2').innerText(), /19 min · 7,5 km[\s\S]*Lage ungefähr/);
  assert.equal(calls.some(c => c.body && c.body.to && c.body.to.some(x => x.ref === 'W-2')), false, 'schon berechnete nicht erneut abfragen');
  assert.match(await card('W-3').innerText(), /99 km/, 'ohne Lage: BA-Entfernung bleibt');
  // manuelle Suche
  await s.page.fill('#q', 'Mechaniker'); await s.page.fill('#loc', 'Berlin'); await s.page.click('#btn-search'); await s.page.waitForTimeout(1200);
  const first = s.page.locator('.job-card').first(); await first.scrollIntoViewIfNeeded(); await s.page.waitForTimeout(500);
  assert.match(await first.innerText(), /🚗 22 min · 14,2 km[\s\S]*kurze Anfahrt/);
  assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'passt bei 320 px');
  // nach Neuladen noch da; Entfernen räumt auf
  await s.page.reload(); await s.page.waitForTimeout(500);
  assert.equal(await s.page.innerText('#home-label'), place.label);
  await s.page.click('#home-clear'); await s.page.waitForTimeout(300);
  assert.equal(saved, null); assert.equal(await s.page.locator('.fund__way').count(), 0);
  assert.equal(await s.page.evaluate(() => localStorage.getItem('jobagent.home')), null);
});

test('[simuliert] Abfahrtsort: „✓ gespeichert“ nur, wenn das Konto ihn wirklich angenommen hat', { skip }, async t => {
  const s = await session(t, {});
  await s.page.route('**/api/anfahrt*', r => {
    const q = r.request(), ok = b => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (q.url().includes('q=')) return ok({ places: [{ label: 'Ort', lat: 52.5, lon: 13.4 }] });
    return q.method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }) : ok({ home: null });
  });
  await s.page.fill('#home-q', 'Ort 1'); await s.page.click('#home-find'); await s.page.click('#home-list button'); await s.page.waitForTimeout(300);
  assert.equal(await s.visible('#home-saved'), false);
  assert.match(await s.page.innerText('#home-msg'), /Nur auf diesem Gerät/);
});

test('[simuliert] Anfahrt nur mit Anmeldung: Abmelden blendet sie aus und löscht den Ort vom Gerät; Quellen immer genannt', { skip }, async t => {
  const s = await session(t, { funde: [{ ...FUNDE[0], refnr: 'W-1', geo: { lat: 52.45, lon: 13.3, prec: 'strasse' } }] });
  const auth = [];
  await s.page.route('**/api/anfahrt*', r => {
    const q = r.request(); auth.push(q.headers().authorization);
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(q.method() === 'POST' ? { commutes: Object.fromEntries(q.postDataJSON().to.map(x => [x.ref, { car: { min: 9, km: 3 }, pt: { min: 12 }, prec: 'strasse' }])) }
      : q.url().includes('q=') ? { places: [{ label: 'Ort', lat: 52.5, lon: 13.4 }] } : { home: { label: 'Ort', lat: 52.5, lon: 13.4 } }) });
  });
  await s.page.fill('#home-q', 'Ort 1'); await s.page.click('#home-find'); await s.page.click('#home-list button');
  await s.page.fill('#q', 'Mechaniker'); await s.page.fill('#loc', 'Berlin'); await s.page.click('#btn-search'); await s.page.waitForTimeout(1200);
  await s.page.locator('.job-card').first().scrollIntoViewIfNeeded(); await s.page.waitForTimeout(500);
  assert.match(await s.page.locator('.job-card').first().innerText(), /🚗 9 min/);
  assert.ok(auth.length >= 3 && auth.every(a => /^Bearer /.test(a)), 'jede Anfrage mit Anmeldung');
  const n = auth.length;
  await s.page.evaluate(() => document.getElementById('btn-logout').click()); await s.page.waitForTimeout(500);
  assert.equal(await s.visible('#home-group'), false); assert.equal(await s.page.locator('.fund__way').count(), 0);
  assert.equal(await s.page.evaluate(() => localStorage.getItem('jobagent.home')), null);
  assert.ok(await s.page.locator('.job-card').count() > 0, 'Treffer bleiben'); assert.equal(auth.length, n, 'keine Abfrage mehr');
  assert.equal((await s.page.innerText('body')).trim(), 'Diese Seite ist privat. Zugang nur mit persönlichem Link.'); assert.equal(await s.page.title(), 'Privat');
  await s.page.reload(); await s.page.evaluate(k => localStorage.setItem('jobagent.session', k), SESSION); await s.page.reload(); await s.page.waitForTimeout(400);
  assert.equal(await s.page.title(), 'Job-Agent');
  assert.match(await s.page.innerText('.footer'), /OSRM[\s\S]*OpenStreetMap-Mitwirkende \(ODbL\)/);
});

test('[simuliert] Zugang: Speicher nicht erreichbar -> Sitzung bleibt, Hinweis mit „Erneut versuchen“; App bleibt zu', { skip }, async t => {
  const s = await session(t, { meStatus: 503 });
  assert.equal(await s.stored(), SESSION, 'nicht abgemeldet');
  assert.equal(await s.visible('#btn-search'), false); assert.equal(await s.visible('#btn-login-retry'), true);
  assert.match(await s.page.innerText('#login-text'), /Du bleibst angemeldet/);
});

test('[simuliert] Zugang: Suche und Anzeigentext senden die Anmeldung mit; läuft sie ab, erscheint die Anmeldekarte (keine Testjobs)', { skip }, async t => {
  const s = await session(t, {});
  const auth = []; let ok = true;
  await s.page.route('**/api/ba-jobs*', r => { auth.push(r.request().headers().authorization);
    return ok ? r.fallback() : r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Nicht angemeldet."}' }); });
  await manualSearch(s);
  assert.deepEqual([...new Set(auth)], ['Bearer ' + SESSION]);
  await s.page.locator('#job-cards button[data-desc]').first().click(); await s.page.waitForTimeout(400);
  assert.ok(s.detailReqs.length && s.detailReqs.every(x => x.auth === 'Bearer ' + SESSION));
  ok = false;
  await s.page.click('#btn-search'); await s.page.waitForTimeout(1200);
  assert.equal(await s.stored(), null); assert.equal(await s.visible('#login-card'), true);
  assert.equal(await s.visible('#btn-search'), false); assert.equal(await s.visible('#results-section'), false);
  assert.equal(await s.visible('#loading-overlay'), false);
  assert.equal(await s.page.evaluate('state.dataSource'), 'real', 'keine Testjobs untergeschoben');
});
