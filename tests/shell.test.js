// Öffentliche Startseite + App nur mit Anmeldung: Browser gegen die echten Server-Funktionen (Speicher/Telegram nachgebaut).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { resetForTests } = require('../api/_lib/guard');
const { fakeRedis } = require('./fake-redis');
let chromium = null; try { ({ chromium } = require('playwright')); } catch { /* nicht installiert */ }
const skip = chromium ? false : 'Playwright nicht installiert';
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const SHELL = read('public', 'index.html');
const NEUTRAL = 'Diese Seite ist privat. Zugang nur mit persönlichem Link.';

async function world(t) {
  const redis = fakeRedis(), sent = [], w = { redis, sent, hits: [], down: false }; resetForTests();
  setDepsForTests({ redis, telegram: { async send(to, text) { sent.push(text); } }, env: { VERCEL_ENV: 'production', ADMIN_TELEGRAM_ID: '1' } });
  w.acc = accounts(redis); await w.acc.createUser('1', 'Kai', true);
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), m = /^\/api\/([a-z-]+)$/.exec(u.pathname); w.hits.push(q.method + ' ' + u.pathname);
    if (!m) { r.statusCode = u.pathname === '/' ? 200 : 404; r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end(u.pathname === '/' ? SHELL : ''); }
    if (w.down) { r.statusCode = 503; return r.end('{}'); }
    let b = ''; q.on('data', d => { b += d; }); q.on('end', () => {
      const res = { status(c) { r.statusCode = c; return this; }, setHeader(k, v) { r.setHeader(k, v); return this; }, json(x) { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(x)); return this; }, send(x) { r.end(x); return this; } };
      require(`../api/${m[1]}.js`)({ method: q.method, headers: q.headers, query: Object.fromEntries(u.searchParams), body: b || undefined }, res);
    });
  });
  await new Promise(x => srv.listen(0, x)); w.url = `http://localhost:${srv.address().port}`;
  const browser = await chromium.launch(); w.page = await browser.newPage(); w.errors = []; w.page.on('pageerror', e => w.errors.push(e.message));
  await w.page.route('**/fonts.g*/**', r => r.abort());
  w.text = async () => (await w.page.innerText('body')).trim();
  w.keys = () => w.page.evaluate(() => Object.keys(localStorage));
  t.after(async () => { await browser.close(); srv.close(); setDepsForTests(null); resetForTests(); });
  return w;
}

test('[lokal] Startseite: klein, ohne Hinweis auf Zweck, Quellen oder Programmcode; keine weiteren öffentlichen Dateien', () => {
  assert.ok(SHELL.length < 6000, String(SHELL.length));
  assert.doesNotMatch(SHELL, /job|stelle|arbeit|agentur|telegram|\bbot\b|osrm|openstreetmap|filter|google|vercel|kaito/i);
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '..', 'public')), ['index.html']);
  assert.deepEqual(JSON.parse(read('vercel.json')).functions, { 'api/app.js': { includeFiles: '{app/index.html,filters.js}' } });
});

test('[simuliert] Fremde: nur der neutrale Satz, App-Code wird nie geschickt; direkter Aufruf 401 und Meldung', { skip }, async t => {
  const w = await world(t); await w.page.goto(w.url); await w.page.waitForTimeout(300);
  assert.equal(await w.text(), NEUTRAL); assert.equal(await w.page.title(), 'Privat');
  assert.deepEqual(w.hits.filter(h => h.includes('/api/')), []);
  const r = await fetch(w.url + '/api/app'), b = await r.text(); assert.equal(r.status, 401); assert.ok(b.length < 100); assert.equal(w.sent.length, 1);
  const f = await fetch(w.url + '/api/app', { headers: { authorization: 'Bearer ' + 'a'.repeat(43) } }); assert.equal(f.status, 401); assert.ok((await f.text()).length < 100);
  assert.equal((await fetch(w.url + '/api/app', { method: 'POST' })).status, 405);
});

test('[simuliert] Durchlauf: Link öffnen → erst Tippen meldet an → App läuft → Neuladen → Abmelden → wieder neutral', { skip }, async t => {
  const w = await world(t), link = await w.acc.createLoginToken('1');
  await w.page.goto(`${w.url}/?login=${link}#funde`); await w.page.waitForTimeout(300);
  assert.deepEqual(w.hits.filter(h => h.includes('/api/')), [], 'nichts automatisch'); assert.doesNotMatch(await w.text(), /job/i);
  await w.page.click('#b'); await w.page.waitForSelector('#btn-search', { timeout: 8000 }); await w.page.waitForTimeout(400);
  assert.equal(await w.page.title(), 'Job-Agent'); assert.equal(await w.page.textContent('#account-name'), 'Kai');
  assert.equal(new URL(w.page.url()).search, ''); assert.equal(await w.page.evaluate('typeof JobFilters.geoOf'), 'function', 'filters.js eingebettet');
  await w.page.click('#theme-menu summary'); await w.page.click('[data-theme-choice="bernstein"]');
  await w.page.reload(); await w.page.waitForSelector('#btn-search'); assert.equal(await w.page.evaluate(() => document.documentElement.dataset.theme), 'bernstein');
  assert.equal(await w.page.evaluate(() => localStorage.getItem('app.bg')), '#120c00');
  assert.ok(!w.hits.some(h => /filters\.js|app\/index/.test(h)));
  await w.page.click('#account-bar summary'); await w.page.click('#btn-logout'); await w.page.waitForFunction(x => document.body.innerText.trim() === x, NEUTRAL);
  assert.equal(await w.page.title(), 'Privat'); assert.ok(!(await w.page.content()).includes('renderResults'), 'Code ist aus dem Tab verschwunden');
  assert.ok(!(await w.keys()).some(k => /session/.test(k)));
  await w.page.goto(`${w.url}/?login=${link}`); await w.page.click('#b'); await w.page.waitForTimeout(400); assert.match(await w.text(), /ungültig/); assert.equal(w.errors.join(), '');
});

test('[simuliert] Bestehende Anmeldung (alter Speichername) bleibt gültig; abgelaufen → neutral ohne Fehlalarm; Störung → Erneut versuchen', { skip }, async t => {
  const w = await world(t), s = await w.acc.createSession('1');
  await w.page.goto(w.url); await w.page.evaluate(v => localStorage.setItem('jobagent.session', v), s);
  await w.page.reload(); await w.page.waitForSelector('#btn-search'); assert.deepEqual((await w.keys()).filter(k => /session/.test(k)), ['app.session']);
  w.down = true; await w.page.reload(); await w.page.waitForSelector('#b:visible'); assert.match(await w.text(), /Du bleibst angemeldet/);
  w.down = false; await w.page.click('#b'); await w.page.waitForSelector('#btn-search');
  await w.acc.logoutAll('1'); await w.page.reload(); await w.page.waitForFunction(x => document.body.innerText.trim() === x, NEUTRAL);
  assert.ok(!(await w.keys()).some(k => /session/.test(k))); assert.equal(w.sent.length, 0, 'eigene abgelaufene Sitzung ist kein Alarm');
});
