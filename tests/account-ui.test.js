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

async function session(t, { loggedIn = true, searches = [], url = '/', meStatus = 200 } = {}) {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/filters.js')) { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(FILTERS_JS); }
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML);
  });
  await new Promise(res => srv.listen(0, res));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const s = { page, calls: [], searches: [...searches], baReqs: [], confirm: true };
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
      if (meStatus !== 200 || call.auth !== 'Bearer ' + SESSION) return json(route, 401, { error: 'Nicht angemeldet.' });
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
    if (call.method === 'GET') return json(route, 200, { searches: s.searches, max: 3 });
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
  s.notifyReply = { status: 200, body: { dry: true, searches: [], messages: [], errors: [] } };
  await page.route('**/api/notify*', route => {
    const req = route.request(); const u = new URL(req.url());
    s.calls.push({ path: 'notify', method: req.method(), dry: u.searchParams.get('dry'), auth: req.headers().authorization || null });
    json(route, s.notifyReply.status, s.notifyReply.body);
  });
  t.after(async () => { await browser.close(); srv.close(); });

  const base = `http://localhost:${srv.address().port}`;
  if (loggedIn) await page.addInitScript(v => { try { localStorage.setItem('jobagent.session', v); } catch {} }, SESSION);
  await page.goto(base + url);
  await page.waitForTimeout(400);
  s.visible = sel => page.isVisible(sel);
  s.openAuto = async () => { if (!(await page.evaluate(() => document.getElementById('auto-card').open))) await page.click('#auto-card summary'); };
  s.stored = () => page.evaluate(() => localStorage.getItem('jobagent.session'));
  return s;
}

test('[simuliert] Konto: Abgemeldet -> keine Konto-Teile sichtbar, keine Anfrage an /api/auth oder /api/searches', { skip }, async t => {
  const s = await session(t, { loggedIn: false });
  for (const sel of ['#account-bar', '#login-card', '#btn-save-auto', '#auto-card', '#edit-banner', '#save-panel'])
    assert.equal(await s.visible(sel), false, sel);
  assert.equal(s.calls.length, 0);
  assert.equal(await s.visible('#btn-search'), true);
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
  assert.match(await s.page.innerText('#account-name'), /Kai/);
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
  await s.page.click('#btn-logout'); await s.page.waitForTimeout(300);
  assert.ok(s.calls.some(c => c.action === 'logout' && c.method === 'POST' && c.auth === 'Bearer ' + SESSION));
  assert.equal(await s.stored(), null);
  assert.equal(await s.visible('#auto-card'), false);
});

test('[simuliert] Übergabe: Speichern schickt Suchmaske + alle Filter + Name + Wunschwörter', { skip }, async t => {
  const s = await session(t);
  await s.page.fill('#q', 'Elektroniker'); await s.page.fill('#loc', 'Ulm');
  await s.page.click('.radius-btn[data-radius="10"]');
  await s.page.click('label[for="c-perm"]');
  await s.page.click(TOGGLE('hideTemp'));
  await s.page.click(TOGGLE('partTime'));
  await s.page.waitForTimeout(300);
  await s.page.click('#btn-save-auto');
  assert.equal(await s.visible('#save-panel'), true);
  await s.page.fill('#sv-name', 'Elektro Ulm'); await s.page.fill('#sv-wish', 'SPS, KNX');
  await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  const post = s.calls.find(c => c.path === 'searches' && c.method === 'POST');
  assert.deepEqual(post.body, {
    query: 'Elektroniker', location: 'Ulm', radius: 10, name: 'Elektro Ulm', wishWords: 'SPS, KNX',
    filters: { contract: 'permanent', fullTime: true, partTime: false, showShift: false, hideTemp: true,
      hideRecruiter: false, hideTraining: false, strictQuery: false },
  });
  assert.equal(await s.visible('#save-panel'), false);
  const list = await s.page.innerText('#auto-list');
  assert.match(list, /Elektro Ulm/); assert.match(list, /nur unbefristet/); assert.match(list, /nur Vollzeit/); assert.match(list, /SPS, KNX/);
  assert.match(await s.page.innerText('#auto-sub'), /1 von 3/);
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
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  await s.page.click('.auto-item [data-act="edit"]'); await s.page.waitForTimeout(800);
  assert.equal(await s.page.inputValue('#q'), 'Mechatroniker');
  assert.equal(await s.page.inputValue('#loc'), 'Augsburg');
  assert.equal(await s.page.getAttribute('.radius-btn[data-radius="50"]', 'class').then(c => /active/.test(c)), true);
  assert.equal(await s.page.isChecked('#c-perm'), true);
  for (const [k, v] of Object.entries({ fullTime: true, partTime: false, showShift: true, hideTemp: true, hideTraining: true, hideRecruiter: false, strictQuery: false }))
    assert.equal(await s.page.evaluate(id => document.getElementById(id)?.checked, 't-' + k), v, k);
  assert.equal(await s.visible('#edit-banner'), true);
  assert.match(await s.page.innerText('#edit-name'), /Mechaniker MUC/);
  assert.equal(await s.page.innerText('#btn-save-auto'), 'Änderungen speichern');
  // Bearbeiten lädt keine Treffer; erst „Jobs finden“ sucht mit den geladenen Werten
  assert.equal(s.baReqs.length, 0, 'Bearbeiten darf nicht automatisch suchen');
  await s.page.click('#btn-search'); await s.page.waitForTimeout(800);
  const last = s.baReqs.at(-1);
  assert.equal(last.get('was'), 'Mechatroniker'); assert.equal(last.get('umkreis'), '50');
  assert.equal(last.get('zeitarbeit'), 'false'); assert.equal(last.get('angebotsart'), '1');

  await s.page.fill('#loc', 'Ingolstadt');
  await s.page.click('#btn-save-auto');
  assert.equal(await s.page.inputValue('#sv-name'), 'Mechaniker MUC');
  assert.equal(await s.page.inputValue('#sv-wish'), 'SPS, Hydraulik');
  await s.page.click('#sv-ok'); await s.page.waitForTimeout(400);
  const put = s.calls.find(c => c.path === 'searches' && c.method === 'PUT');
  assert.equal(put.id, 'a1b2c3d4e5f60718');
  assert.equal(put.body.location, 'Ingolstadt');
  assert.equal(put.body.filters.hideTraining, true);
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
  assert.match(await s.page.innerText('#auto-sub'), /0 von 3/);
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
  assert.match(await s.page.innerText('#auto-card summary'), /Automatische Suchen \(2\)/);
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
  assert.match(await s.page.innerText('#auto-card summary'), /\(1\)/);
});

test('[simuliert] Probelauf-Knopf: POST /api/notify?dry=1 mit Sitzung, Bericht und Nachrichtentext werden angezeigt (als Text)', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  s.notifyReply = { status: 200, body: { dry: true, found: 2, highlights: 1, errors: [],
    searches: [{ name: 'Mechaniker MUC', status: 'ok', loaded: 148, matched: 85, new: 2 }],
    messages: [{ search: 'Mechaniker MUC', text: '🔔 <b>Mechaniker MUC</b>: 2 neue Stellen\n⭐ <b><a href="x">A &amp; B <img src=x onerror="window.__xss=1"></a></b>' }] } };
  await s.openAuto();
  await s.page.click('#btn-dry'); await s.page.waitForTimeout(400);
  const c = s.calls.find(x => x.path === 'notify');
  assert.equal(c.method, 'POST'); assert.equal(c.dry, '1'); assert.equal(c.auth, 'Bearer ' + SESSION);
  const txt = await s.page.innerText('#run-result');
  assert.match(txt, /Probelauf – nichts gespeichert, nichts gesendet/);
  assert.match(txt, /Mechaniker MUC: geprüft · 148 von der BA geladen \(letzte 28 Tage\), 85 passend · 2 neu/);
  assert.match(txt, /Neue Funde gesamt: 2 \(⭐ 1 Highlights\)/);
  assert.match(txt, /⭐ A & B/);
  assert.equal(await s.page.evaluate(() => window.__xss), undefined);
  assert.equal(await s.page.locator('#run-result img, #run-result a').count(), 0);
});

test('[simuliert] „Jetzt prüfen & senden“: erst nach Rückfrage, ohne dry; Fehler (z. B. Wartezeit) wird angezeigt', { skip }, async t => {
  const s = await session(t, { searches: [sample()] });
  await s.openAuto();
  s.confirm = false;
  await s.page.click('#btn-run'); await s.page.waitForTimeout(300);
  assert.equal(s.calls.some(x => x.path === 'notify'), false, 'Abbrechen sendet nichts');
  s.confirm = true;
  s.notifyReply = { status: 200, body: { dry: false, sent: 1, found: 0, errors: [], searches: [{ name: 'Mechaniker MUC', status: 'ausgangsstand', loaded: 10, matched: 7 }], messages: [] } };
  await s.page.click('#btn-run'); await s.page.waitForTimeout(400);
  const c = s.calls.find(x => x.path === 'notify');
  assert.equal(c.method, 'POST'); assert.equal(c.dry, null);
  assert.match(await s.page.innerText('#run-result'), /Lauf fertig – 1 Nachricht\(en\) gesendet/);
  assert.match(await s.page.innerText('#run-result'), /Ausgangsstand/);
  s.notifyReply = { status: 429, body: { error: 'Bitte eine Minute warten, dann erneut prüfen.' } };
  await s.page.click('#btn-dry'); await s.page.waitForTimeout(400);
  assert.match(await s.page.innerText('#auto-msg'), /eine Minute warten/);
  assert.equal(await s.page.isEnabled('#btn-dry'), true);
});
