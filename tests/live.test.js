// ECHTE Live-Tests gegen das Vercel-Deployment (läuft über Proxy -> BA, kein Mock).
// Basis-URL: Umgebungsvariable BASE_URL, sonst die Vorschau-URL unten.
// Ist die Seite nicht erreichbar oder durch Vercel-Login geschützt, gilt NICHT TESTBAR.
const test = require('node:test');
const assert = require('node:assert/strict');

const BASE = (process.env.BASE_URL ||
  'https://job-agent-git-claude-job-agent-takeover-cjx7sj-kaito-cab8.vercel.app').replace(/\/$/, '');
const AGENCY = /(personal|zeitarbeit|leiharbeit|arbeitnehmerüberlassung|randstad|adecco|manpower|walter-fach-kraft|trenkwalder|dis ag)/i;

// Echte Antworten der Arbeitsagentur: Die Seite verlangt eine Anmeldung, deshalb läuft hier dieselbe Schnittstelle
// (api/ba-jobs.js, api/ba-detail.js) lokal mit einer Testsitzung und fragt die BA wirklich ab.
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');
const redis = fakeRedis(); setDepsForTests({ redis, env: {} });
const login = (async () => { const a = accounts(redis); await a.createUser('1', 'Test', false); return 'Bearer ' + await a.createSession('1'); })();
async function local(name, qs) {
  const out = {}; const res = { status(c) { out.status = c; return this; }, json(b) { out.json = b; return this; }, send(b) { out.text = b; return this; }, setHeader() {} };
  await require(`../api/${name}.js`)({ method: 'GET', query: Object.fromEntries(new URLSearchParams(qs)), headers: { authorization: await login } }, res);
  if (!out.json) { try { out.json = JSON.parse(out.text); } catch { /* kein JSON */ } }
  return out;
}
let data = null, problem = null;
async function load() {
  const variants = { ohne: '', falsch: '&zeitarbeit=false', wahr: '&zeitarbeit=true' };
  const out = {};
  await Promise.all(Object.entries(variants).map(async ([k, extra]) => {
    const url = `was=Industriemechaniker&wo=M%C3%BCnchen&umkreis=25&size=25${extra}`;
    out[k] = { ...await local('ba-jobs', url), url };
  }));
  const down = Object.values(out).find(v => v.status === 502 || v.status === 504);
  return down ? { problem: `Arbeitsagentur nicht erreichbar (${down.json && down.json.error})` } : { out };
}
const ready = load().then(r => { data = r.out; problem = r.problem; });
const guard = async () => { await ready; return problem ? `NICHT TESTBAR: ${problem}` : false; };

// Veröffentlichte Seite: nur prüfen, wenn sie erreichbar ist UND den Stand dieses Ordners zeigt
const site = (async () => {
  try {
    const r = await fetch(`${BASE}/`, { redirect: 'manual' });
    if (r.status !== 200) return `NICHT TESTBAR: HTTP ${r.status} (Vercel-Login oder Seite fehlt)`;
    // Vercel hängt in Vorschauen eigenen Code an die Seite an, deshalb nur den Anfang vergleichen
    return (await r.text()).startsWith(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'), 'utf8').trimEnd()) ? false : 'NICHT TESTBAR: Vorschau zeigt noch einen anderen Stand (erst nach dem Hochladen prüfbar)';
  } catch (e) { return `NICHT TESTBAR: Verbindung fehlgeschlagen (${e.cause?.code || e.message})`; }
})();

test('[live] Alle drei Aufrufe liefern HTTP 200 und JSON mit ergebnisliste', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  for (const [k, v] of Object.entries(data)) {
    assert.equal(v.status, 200, `${k}: ${v.url}`);
    assert.ok(Array.isArray(v.json?.ergebnisliste), `${k}: keine ergebnisliste`);
  }
});

test('[live] zeitarbeit=false liefert weniger Treffer als ohne Filter; true weniger als ohne', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  const n = k => data[k].json.maxErgebnisse;
  t.diagnostic(`maxErgebnisse: ohne=${n('ohne')}, false=${n('falsch')}, true=${n('wahr')}`);
  assert.ok(n('falsch') < n('ohne'), 'false nicht kleiner als ohne -> Parameter wirkt nicht');
  assert.ok(n('wahr') < n('ohne'), 'true nicht kleiner als ohne -> Parameter wirkt nicht');
});

test('[live] zeitarbeit: false + true ergibt Gesamtzahl (Toleranz 3 wegen laufender Änderungen)', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  const n = k => data[k].json.maxErgebnisse;
  assert.ok(Math.abs(n('falsch') + n('wahr') - n('ohne')) <= 3, `${n('falsch')} + ${n('wahr')} != ${n('ohne')}`);
});

test('[live] Arbeitgeber plausibel: Agentur-Namen sind bei true bei true häufiger als bei false', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  const firms = k => data[k].json.ergebnisliste.map(j => j.firma || '');
  const share = a => a.filter(x => AGENCY.test(x)).length / Math.max(a.length, 1);
  const f = firms('falsch'), w = firms('wahr');
  t.diagnostic(`erste Arbeitgeber false: ${f.slice(0, 5).join(' | ')}`);
  t.diagnostic(`erste Arbeitgeber true:  ${w.slice(0, 5).join(' | ')}`);
  // Hinweis: Einzelne Agentur-Namen in der false-Liste sind erlaubt (BA setzt das Flag pro Anzeige,
  // z. B. Direktvermittlung einer Agentur). Geprüft wird nur die Richtung (Namens-Regex ist ein grobes Maß).
  assert.ok(w.some(x => AGENCY.test(x)), 'true-Liste enthält keine erkennbare Zeitarbeitsfirma');
  t.diagnostic(`Anteil Agentur-Namen: false=${share(f)} true=${share(w)}`);
  assert.ok(share(f) < share(w), `Anteil Agentur-Namen false=${share(f)} true=${share(w)}`);
});

test('[live] Ungültiger Parameter wird vom Proxy mit 400 abgelehnt', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  assert.equal((await local('ba-jobs', 'was=x&zeitarbeit=maybe')).status, 400);
  assert.equal((await local('ba-jobs', 'was=x&veroeffentlichtseit=2')).status, 400);   // nur 0/1/7/14/28
});

test('[live] angebotsart=1 liefert weniger Treffer und nur Stellenart ARBEIT (keine Ausbildung/Praktikum)', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  const url = `was=Industriemechaniker&wo=M%C3%BCnchen&umkreis=25&size=100&angebotsart=1`;
  const r = await local('ba-jobs', url);
  assert.equal(r.status, 200, url);
  const j = r.json;
  t.diagnostic(`maxErgebnisse: ohne=${data.ohne.json.maxErgebnisse}, angebotsart=1: ${j.maxErgebnisse}, geladen=${j.ergebnisliste.length}`);
  assert.ok(j.maxErgebnisse < data.ohne.json.maxErgebnisse, 'angebotsart=1 nicht kleiner als ohne -> Parameter wirkt nicht');
  assert.ok(j.ergebnisliste.length > 0);
  const arten = [...new Set(j.ergebnisliste.map(x => x.stellenangebotsart))];
  assert.deepEqual(arten, ['ARBEIT'], `gefundene Arten: ${arten}`);
});

// --- Konten / Telegram-Login (Schritt 2). Solange Speicher/Bot nicht eingerichtet sind, müssen die
// Endpunkte sauber ablehnen; danach ebenfalls (ohne gültige Anmeldung). Nie 200 ohne Berechtigung.
const st = async (path, init) => (await fetch(`${BASE}${path}`, { redirect: 'manual', ...init })).status;

test('[live] Konten: /api/auth ohne Anmeldung -> 401 (eingerichtet) oder 503 (Speicher fehlt), nie 200', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  const me = await st('/api/auth?action=me');
  const login = await st('/api/auth?action=login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'a'.repeat(32) }) });
  t.diagnostic(`me=${me}, login=${login}`);
  assert.ok([401, 503].includes(me), `me: ${me}`);
  assert.ok([401, 503].includes(login), `login: ${login}`);
  assert.equal(await st('/api/auth?action=login&token=x'), 405);   // Einlösen per GET ist gesperrt
});

test('[live] Telegram-Webhook ohne Geheimwort -> 401; Einrichtung ohne Schlüssel nie 200', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  assert.equal(await st('/api/telegram', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), 401);
  const s = await st('/api/telegram-setup?key=falsch');
  t.diagnostic(`telegram-setup=${s}`);
  assert.ok([401, 500].includes(s), `setup: ${s}`);
});

test('[live] Hilfsdateien in api/_lib sind von außen nicht erreichbar', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  for (const p of ['/api/_lib/redis', '/api/_lib/accounts', '/api/_lib/deps', '/api/_lib/telegram']) assert.equal(await st(p), 404, p);
});

test('[live] Automatische Suchen: /api/searches ohne gültige Anmeldung nie 200; falsche Methode 405', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  const fake = { authorization: 'Bearer ' + 'a'.repeat(64) };
  const get = await st('/api/searches', { headers: fake });
  const post = await st('/api/searches', { method: 'POST', headers: { ...fake, 'content-type': 'application/json' }, body: '{"query":"x","location":"y","radius":10}' });
  t.diagnostic(`get=${get}, post=${post} (401 = Speicher erreichbar, 503 = Speicher fehlt)`);
  assert.ok([401, 503].includes(get), `get: ${get}`);
  assert.ok([401, 503].includes(post), `post: ${post}`);
  assert.equal(await st('/api/searches', { method: 'PATCH' }), 405);
});

test('[live] Benachrichtigung: /api/notify lädt (inkl. filters.js), ohne Berechtigung nie 200', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  const get = await st('/api/notify');
  const getFake = await st('/api/notify', { headers: { authorization: 'Bearer falsch' } });
  const post = await st('/api/notify', { method: 'POST', headers: { authorization: 'Bearer ' + 'a'.repeat(64) } });
  t.diagnostic(`get=${get}, getFake=${getFake}, post=${post}`);
  assert.equal(get, 401); assert.equal(getFake, 401);         // 500 hieße: Funktion lädt nicht
  assert.ok([401, 503].includes(post), `post: ${post}`);
  assert.equal(await st('/api/notify', { method: 'PUT' }), 405);
});

test('[live] Funde: /api/funde ohne gültige Anmeldung nie 200; falsche Methode 405', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  const get = await st('/api/funde', { headers: { authorization: 'Bearer ' + 'a'.repeat(64) } });
  const put = await st('/api/funde?ref=X-1', { method: 'PUT', headers: { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json' }, body: '{"status":"erledigt"}' });
  t.diagnostic(`get=${get}, put=${put}`);
  assert.ok([401, 503].includes(get), `get: ${get}`);
  assert.ok([401, 503].includes(put), `put: ${put}`);
  assert.equal(await st('/api/funde', { method: 'PATCH' }), 405);
  for (const method of ['POST', 'DELETE']) {
    const c = await st('/api/funde?ref=X-1', { method, headers: { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json' }, body: '{"status":"vielleicht"}' });
    assert.ok([401, 503].includes(c), `${method}: ${c}`);
  }
});

test('[live] Zugang: Suche, Anzeigentext und Anfahrt auf der Seite ohne Anmeldung -> 401; alte Schnittstelle /api/jobs ist weg', async t => {
  const skip = await site; if (skip) return t.skip(skip);
  for (const p of ['/api/ba-jobs?was=x', '/api/ba-detail?ref=X-1', '/api/anfahrt?q=Turmstr']) assert.equal(await st(p), 401, p);
  assert.equal(await st('/api/jobs?was=x'), 404);
  // Programmcode: nur die kleine Startseite ist öffentlich
  assert.equal(await st('/api/app'), 401);
  for (const p of ['/app/index.html', '/app', '/filters.js', '/api/_lib/guard.js', '/BACKLOG.md', '/tests/run.js', '/vercel.json', '/public/index.html']) assert.equal(await st(p), 404, p);
  assert.doesNotMatch(await (await fetch(`${BASE}/`)).text(), /job.?agent|arbeitsagentur|telegram|osrm|filters|renderResults/i);
});

test('[live] Anzeigentext: /api/ba-detail liefert Text + Kennzeichen zu einer echten Stelle; ungültige Nummer 400', async t => {
  const skip = await guard(); if (skip) return t.skip(skip);
  const ref = data.ohne.json.ergebnisliste[0].referenznummer;
  const r = await local('ba-detail', `ref=${encodeURIComponent(ref)}`);
  const j = r.json;
  t.diagnostic(`ref=${ref}, status=${r.status}, Textlänge=${j.description && j.description.length}, temp=${j.temp}, agency=${j.agency}`);
  assert.equal(r.status, 200);
  assert.ok(typeof j.description === 'string' && j.description.length > 50, 'Anzeigentext fehlt');
  assert.equal(typeof j.temp, 'boolean'); assert.equal(typeof j.agency, 'boolean');
  assert.equal((await local('ba-detail', 'ref=%3Cx%3E')).status, 400);
});

test('[live] Anfahrt: BVG-Auskunft und OSRM liefern Adresse, BVG-Zeit, Auto-Zeit und km', async t => {
  const { findPlaces, commutes } = require('../api/_lib/anfahrt');
  let p, r;
  try { p = await findPlaces('Alexanderplatz'); r = (await commutes({ lat: 52.5219, lon: 13.4132 }, [{ ref: 'A', lat: 52.4504, lon: 13.3, prec: 'strasse' }])).get('A'); }
  catch (e) { return t.skip('Routendienste nicht erreichbar: ' + e.message); }
  if (r.ptErr || r.carErr) return t.skip('Routendienst antwortet gerade nicht (fremder Dienst): ' + JSON.stringify(r));
  assert.match(p[0].label, /Alexanderplatz/);
  assert.ok(r.pt && r.pt.min > 15 && r.pt.min < 90, JSON.stringify(r)); assert.ok(r.car && r.car.min > 8 && r.car.min < 60 && r.car.km > 8 && r.car.km < 30, JSON.stringify(r));
});
