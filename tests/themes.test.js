// Darstellung: vier Themen (Dunkel, Bernstein, Hell, Papier) + Automatisch.
// Lokal: Kontrast jeder Textfarbe auf ihren Hintergründen (WCAG AA, 4,5:1).
// Simuliert: Auswahl im Menü, gespeichert, „Automatisch“ folgt der Handy-Einstellung.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* nicht installiert */ }
const skip = chromium ? false : 'Playwright nicht installiert';
const HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const FILTERS_JS = fs.readFileSync(path.join(__dirname, '..', 'filters.js'));
const THEMES = ['dunkel', 'bernstein', 'hell', 'papier'];

function themeVars(id) {
  const m = HTML.match(new RegExp(`:root(?:, :root)?\\[data-theme="${id}"\\] \\{([^}]*)\\}`));
  assert.ok(m, 'Thema fehlt: ' + id);
  return Object.fromEntries([...m[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(x => [x[1], x[2]]));
}
const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('[lokal] Themen: jede Textfarbe ist auf Karte, Fläche und Eingabefeld gut lesbar (Kontrast ≥ 4,5:1)', () => {
  const bad = [];
  for (const id of THEMES) {
    const v = themeVars(id);
    for (const fg of ['text-primary', 'text-secondary', 'text-muted', 'accent-text', 'ok', 'amber', 'red', 'violet', 'sky', 'indigo'])
      for (const bg of ['bg-base', 'bg-surface', 'bg-card', 'bg-input']) {
        assert.ok(v[fg] && v[bg], `${id}: --${fg}/--${bg} fehlt`);
        const r = contrast(v[fg], v[bg]);
        if (r < 4.5) bad.push(`${id}: ${fg} auf ${bg} = ${r.toFixed(2)}`);
      }
    const btn = contrast(v['on-accent'], v.accent);
    if (btn < 4.5) bad.push(`${id}: Knopftext auf Akzent = ${btn.toFixed(2)}`);
  }
  assert.deepEqual(bad, []);
});

test('[lokal] Themen: keine festen Farbwerte außerhalb der Themen-Blöcke (sonst passt ein Thema nicht)', () => {
  const css = HTML.slice(HTML.indexOf('<style>'), HTML.indexOf('</style>'));
  const outside = css.replace(/:root[^{]*\{[^}]*\}/g, '');
  assert.deepEqual(outside.match(/#[0-9a-f]{3,6}\b|rgba?\(/gi) || [], []);
});

async function page(t, colorScheme = 'dark') {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/filters.js')) { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(FILTERS_JS); }
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML);
  });
  await new Promise(res => srv.listen(0, res));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ colorScheme });
  const p = await ctx.newPage();
  // angemeldet (sonst ist nur die Anmeldekarte zu sehen), ohne Suchen und Funde
  await p.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"user":{"uid":"1","name":"Kai"},"searches":[],"max":3,"funde":[],"home":null}' }));
  await p.addInitScript(() => { try { localStorage.setItem('app.session', 's'.repeat(64)); } catch {} });
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  t.after(async () => { await browser.close(); srv.close(); });
  await p.goto(`http://localhost:${srv.address().port}/`);
  return { p, url: `http://localhost:${srv.address().port}/` };
}
const theme = p => p.evaluate(() => document.documentElement.dataset.theme);
const bg = p => p.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('[simuliert] Themen: Menü oben links wählt jedes Thema, Wahl bleibt nach Neuladen, Statusleisten-Farbe passt', { skip }, async t => {
  const { p } = await page(t);
  const seen = new Set();
  for (const id of THEMES) {
    await p.click('#theme-menu summary');
    if (!await p.isVisible(`[data-theme-choice="${id}"]`)) await p.click('#theme-menu summary');
    await p.click(`[data-theme-choice="${id}"]`);
    assert.equal(await theme(p), id);
    assert.equal(await p.getAttribute(`[data-theme-choice="${id}"]`, 'aria-pressed'), 'true');
    seen.add(await bg(p));
    await p.reload();
    assert.equal(await theme(p), id, 'nach Neuladen: ' + id);
    assert.ok(/^#[0-9a-f]{6}$/i.test(await p.getAttribute('meta[name="theme-color"]', 'content')));
  }
  assert.equal(seen.size, 4, 'vier verschiedene Hintergründe');
});

test('[simuliert] Themen: „Automatisch“ folgt der Handy-Einstellung (hell → Hell, dunkel → Dunkel)', { skip }, async t => {
  const a = await page(t, 'light');
  assert.equal(await theme(a.p), 'hell');
  await a.p.emulateMedia({ colorScheme: 'dark' });
  await a.p.waitForTimeout(100);
  assert.equal(await theme(a.p), 'dunkel', 'wechselt mit, solange „Automatisch“ gewählt ist');
  await a.p.click('#theme-menu summary'); await a.p.click('[data-theme-choice="papier"]');
  await a.p.emulateMedia({ colorScheme: 'light' }); await a.p.waitForTimeout(100);
  assert.equal(await theme(a.p), 'papier', 'feste Wahl bleibt');
  await a.p.click('[data-theme-choice="auto"]');
  assert.equal(await theme(a.p), 'hell');
  assert.equal(await a.p.evaluate(() => localStorage.getItem('jobagent.theme')), null);
});

test('[simuliert] Themen-Menü schließt sich beim Tippen daneben, bleibt bei Auswahl im Menü offen', { skip }, async t => {
  const { p } = await page(t);
  await p.click('#theme-menu summary');
  assert.equal(await p.evaluate(() => document.getElementById('theme-menu').open), true);
  await p.click('[data-theme-choice="hell"]');
  assert.equal(await p.evaluate(() => document.getElementById('theme-menu').open), true, 'Wechsel im Menü: bleibt offen zum Vergleichen');
  await p.click('#q');
  assert.equal(await p.evaluate(() => document.getElementById('theme-menu').open), false);
  await p.click('#theme-menu summary'); await p.mouse.click(200, 700);
  assert.equal(await p.evaluate(() => document.getElementById('theme-menu').open), false);
});

test('[lokal] Schalter: kein grelles Aufhellen (filter), nur die leichte Tönung wie bei Knöpfen; Hover nur mit Maus', () => {
  const css = HTML.slice(HTML.indexOf('<style>'), HTML.indexOf('</style>'));
  assert.doesNotMatch(css, /filter:\s*brightness/, 'kein Aufhellen per filter');
  assert.doesNotMatch(css.replace(/@media \(hover: hover\) \{[^{}]*\{[^}]*\} \}/g, ''), /\.toggle-item[^{,]*:hover/, 'Hover nur bei Geräten mit Maus');
});

test('[simuliert] Bernstein: kein Blau auf dem Bildschirm, auch nicht bei Emojis; Bedienung bleibt; „Graphit“ wird umgestellt', { skip }, async t => {
  for (const v of Object.values(themeVars('bernstein'))) assert.match(v, /00$/, v);
  const { p } = await page(t);
  await p.evaluate(() => localStorage.setItem('jobagent.theme', 'graphit')); await p.reload();
  assert.equal(await theme(p), 'bernstein'); assert.equal(await p.evaluate(() => localStorage.getItem('jobagent.theme')), 'bernstein');
  await p.evaluate(() => { document.getElementById('home-label').textContent = '🚗💶🔵 weiß'; document.getElementById('home-set').hidden = false; });
  await p.locator('#home-set').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
  const png = (await p.screenshot()).toString('base64');
  const max = await p.evaluate(async b => { const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; const m = [0, 0, 0]; for (let k = 0; k < d.length; k++) if (k % 4 < 3) m[k % 4] = Math.max(m[k % 4], d[k]); return m; }, png);
  assert.ok(max[0] > 200 && max[1] > 150, 'Inhalt sichtbar: ' + max); assert.equal(max[2], 0, 'Blauanteil: ' + max[2]);
  await p.click('#q');
});
