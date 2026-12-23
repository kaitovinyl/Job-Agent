// Anfahrt (Auto + BVG): Berechnung, Schnittstelle, Highlight. Routendienste nachgebaut, kein Netzwerk.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setDepsForTests } = require('../api/_lib/deps');
const { accounts } = require('../api/_lib/accounts');
const { fakeRedis } = require('./fake-redis');
const { commutes, referenceArrival, findPlaces } = require('../api/_lib/anfahrt');
const { geoOf, distanceKm, commuteNear } = require('../filters.js');
const { highlightsFor, runForUser } = require('../api/_lib/notifier');
const { FILTER_DEFAULTS } = require('../api/_lib/searches');
const handler = require('../api/anfahrt.js');

const HOME = { lat: 52.5219, lon: 13.4132 };
const T = (ref, o = {}) => ({ ref, lat: 52.45, lon: 13.3, prec: 'strasse', ...o });
const leg = (dep, arr, delay = 0) => ({ plannedDeparture: dep, departure: dep, plannedArrival: arr, arrival: new Date(Date.parse(arr) + delay * 60000).toISOString() });
function net({ bvg = 'ok', car = 'ok' } = {}) {
  const urls = [];
  const f = async u => {
    urls.push(new URL(u));
    const ok = b => ({ ok: true, json: async () => b });
    if (u.includes('project-osrm')) return car === 'ok' ? ok({ durations: [[0, 1290, 600]], distances: [[0, 14230, 5000]] }) : { ok: false, status: 503 };
    if (u.includes('v6.bvg') && (bvg === 'aus' || (bvg === 'einmal' && urls.filter(x => x.host.includes('bvg')).length === 1))) return { ok: false, status: 502 };
    if (u.includes('/locations')) return ok([{ type: 'location', address: '10551 Berlin, Turmstr. 10', latitude: 52.527, longitude: 13.35 },
      { type: 'stop', name: 'S+U Alexanderplatz', location: { latitude: 52.5215, longitude: 13.411 } }, { type: 'location', name: 'ohne Lage' }]);
    return ok({ journeys: [{ legs: [leg('2026-12-29T07:00:00+01:00', '2026-12-29T07:10:00+01:00'), leg('2026-12-29T07:12:00+01:00', '2026-12-29T07:55:00+01:00')] },
      { legs: [leg('2026-12-29T07:15:00+01:00', '2026-12-29T07:56:00+01:00', 9)] }] });
  };
  return { f, urls };
}
async function call({ method = 'GET', query = {}, session, body } = {}) {
  const out = {};
  const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; }, setHeader() {} };
  await handler({ method, query, headers: session ? { authorization: `Bearer ${session}` } : {}, body }, res);
  return out;
}
test.after(() => { setDepsForTests(null); handler.setFetchForTests(null); });

test('[lokal] Anfahrt: Lage der Stelle mit Genauigkeit, Luftlinie, Grenzen für „kurze Anfahrt“', () => {
  const g = a => geoOf({ stellenlokationen: [{ breite: 52.4, laenge: 13.2, adresse: a }] });
  assert.deepEqual(g({ strasse: 'X', plz: '1' }), { lat: 52.4, lon: 13.2, prec: 'strasse' });
  assert.equal(g({ plz: '14167' }).prec, 'plz'); assert.equal(g({ ort: 'Berlin' }).prec, 'ort');
  for (const bad of [{}, { stellenlokationen: [] }, { stellenlokationen: [{ breite: 0, laenge: 0 }] }]) assert.equal(geoOf(bad), null);
  assert.ok(Math.abs(distanceKm({ lat: 52.52, lon: 13.405 }, { lat: 48.137, lon: 11.575 }) - 504) < 3, 'Berlin–München ca. 504 km');
  const n = (pt, car, prec = 'strasse') => commuteNear({ pt: pt && { min: pt }, car: car && { min: car }, prec });
  assert.deepEqual(n(35, 16), { pt: true, car: false, any: true });
  assert.deepEqual(n(36, 15), { pt: false, car: true, any: true });
  assert.equal(n(36, 16).any, false); assert.equal(n(null, null).any, false); assert.equal(commuteNear(null).any, false);
  assert.equal(n(5, 5, 'plz').any, true); assert.equal(n(5, 5, 'ort').any, false, 'nur Ortsmitte bekannt → zählt nicht');
});

test('[lokal] Anfahrt: Vergleichszeitpunkt ist Di/Mi 8 Uhr, keine festen Feiertage, Sommer-/Winterzeit', () => {
  assert.equal(referenceArrival(new Date('2026-12-23T10:00:00Z')), '2026-12-29T08:00:00+01:00');
  assert.equal(referenceArrival(new Date('2026-12-21T10:00:00Z')), '2026-12-22T08:00:00+01:00');
  assert.equal(referenceArrival(new Date('2026-07-02T10:00:00Z')), '2026-07-07T08:00:00+02:00');
  assert.equal(referenceArrival(new Date('2030-12-20T10:00:00Z')), '2031-01-07T08:00:00+01:00', '24./25.12. und 31.12./1.1. übersprungen');
});

test('[simuliert] Anfahrt: Auto in einer Anfrage, BVG kürzeste geplante Verbindung, Ausfälle treffen nur die eigene Angabe', async () => {
  let n = net();
  let r = await commutes(HOME, [T('A'), T('B', { prec: 'plz' })], { fetchImpl: n.f });
  assert.deepEqual(r.get('A'), { car: { min: 22, km: 14.2 }, pt: { min: 41 }, prec: 'strasse' });
  assert.deepEqual(r.get('B'), { car: { min: 10, km: 5 }, pt: { min: 41 }, prec: 'plz' });
  assert.equal(n.urls.filter(u => u.host.includes('osrm')).length, 1);
  assert.match(n.urls.find(u => u.host.includes('osrm')).pathname, /13\.41320,52\.52190;13\.30000,52\.45000/, 'OSRM: Länge vor Breite');
  const j = n.urls.find(u => u.pathname === '/journeys').searchParams;
  assert.equal(j.get('from.latitude'), '52.5219'); assert.equal(j.get('to.longitude'), '13.3'); assert.match(j.get('arrival'), /T08:00:00/);
  r = await commutes(HOME, [T('A')], { fetchImpl: net({ car: 'aus' }).f });
  assert.equal(r.get('A').car, null); assert.equal(r.get('A').carErr, true); assert.equal(r.get('A').pt.min, 41);
  n = net({ bvg: 'einmal' }); r = await commutes(HOME, [T('A')], { fetchImpl: n.f });
  assert.equal(r.get('A').pt.min, 41); assert.equal(n.urls.filter(u => u.host.includes('bvg')).length, 2, 'zweiter Versuch');
  r = await commutes(HOME, [T('A')], { fetchImpl: net({ bvg: 'aus' }).f });
  assert.equal(r.get('A').pt, null); assert.equal(r.get('A').ptErr, true); assert.equal(r.get('A').car.min, 22);
  n = net(); r = await commutes(HOME, [T('M', { lat: 48.137, lon: 11.575 })], { fetchImpl: n.f });
  assert.equal(r.get('M').pt, null); assert.equal(r.get('M').ptErr, undefined, 'zu weit ist kein Ausfall'); assert.equal(n.urls.some(u => u.pathname === '/journeys'), false, 'München: keine BVG-Abfrage');
});

test('[simuliert] /api/anfahrt: Ortssuche, Berechnung, Prüfung der Eingaben, Speichern je Person', async () => {
  const redis = fakeRedis(); setDepsForTests({ redis });
  const acc = accounts(redis);
  await acc.createUser('1', 'A', true); await acc.createUser('2', 'B', false);
  const a = await acc.createSession('1'), b = await acc.createSession('2');
  handler.setFetchForTests(net().f);
  // ohne Anmeldung nichts, und kein Dienst wird gefragt
  const n0 = net(); handler.setFetchForTests(n0.f);
  for (const x of [{ query: { q: 'Turmstr' } }, { method: 'POST', body: { from: HOME, to: [T('A')] } }, { session: 'x'.repeat(64), query: { q: 'Turmstr' } }]) assert.equal((await call(x)).code, 401);
  assert.equal(n0.urls.length, 0);
  handler.setFetchForTests(net().f);
  assert.deepEqual((await call({ session: a, query: { q: 'Turmstr' } })).body.places.map(p => p.label), ['10551 Berlin, Turmstr. 10', 'S+U Alexanderplatz']);
  assert.equal((await call({ session: a, query: { q: 'x' } })).code, 400);
  handler.setFetchForTests(net({ bvg: 'aus' }).f); assert.equal((await call({ session: a, query: { q: 'Turmstr' } })).code, 502);
  handler.setFetchForTests(net().f);
  assert.equal((await call({ method: 'POST', session: a, body: { from: HOME, to: [T('A')] } })).body.commutes.A.car.min, 22);
  for (const bad of [null, {}, { from: HOME, to: [] }, { from: { lat: '52', lon: 13 }, to: [T('A')] }, { from: HOME, to: [T('A', { lat: 1 })] },
    { from: HOME, to: Array.from({ length: 11 }, (_, i) => T('R' + i)) }]) assert.equal((await call({ method: 'POST', session: a, body: bad })).code, 400);
  assert.equal((await call()).code, 401); assert.equal((await call({ method: 'PUT', body: { label: 'X', ...HOME } })).code, 401);
  assert.equal((await call({ method: 'PUT', session: a, body: { label: 'Zuhause', ...HOME } })).code, 200);
  assert.deepEqual((await call({ session: a })).body.home, { label: 'Zuhause', ...HOME });
  assert.equal((await call({ session: b })).body.home, null, 'andere Person sieht ihn nicht');
  assert.equal((await call({ method: 'PUT', session: a, body: { label: '', ...HOME } })).code, 400);
  await call({ method: 'DELETE', session: a }); assert.equal((await call({ session: a })).body.home, null);
  assert.equal((await call({ method: 'PATCH' })).code, 405);
});

test('[simuliert] Highlight „kurze Anfahrt“: ersetzt „nah“ (zählt nicht doppelt), ohne Anfahrt bleibt „nah“', () => {
  const raw = { datumErsteVeroeffentlichung: '2026-12-23', entfernung: 5, stellenangebotsTitel: 'T' }, s = { radius: 30, wishWords: [] };
  const h = c => highlightsFor(raw, s, '2026-12-23', c);
  assert.deepEqual(h(null).list, ['neu', 'nah']);
  assert.deepEqual(h({ car: { min: 40 }, pt: { min: 30 }, prec: 'strasse' }).list, ['neu', 'anfahrt']);
  assert.deepEqual(h({ car: { min: 40 }, pt: { min: 60 }, prec: 'strasse' }).list, ['neu']);
  assert.equal(h({ car: { min: 40 }, pt: { min: 60 }, prec: 'strasse' }).isHighlight, false);
});

test('[simuliert] Automatischer Lauf: Anfahrt in Fund und Nachricht, kürzester Weg zuerst, Ausfall stoppt den Lauf nicht', async () => {
  const now = new Date('2026-12-23T06:00:00Z');
  const job = (ref, lat) => ({ referenznummer: ref, stellenangebotsTitel: 'Stelle ' + ref, firma: 'F', entfernung: 20, datumErsteVeroeffentlichung: '2026-12-23',
    arbeitszeitVollzeit: true, stellenangebotsart: 'ARBEIT', stellenlokationen: [{ breite: lat, laenge: 13.3, adresse: { ort: 'Berlin', strasse: 'S' } }] });
  const search = { id: 'a'.repeat(16), name: 'S', query: 'x', location: 'Berlin', radius: 30, filters: { ...FILTER_DEFAULTS }, wishWords: [], active: true, criteriaChangedAt: '2026-12-01T00:00:00Z' };
  const run = async (fetchCommutes, home = { label: 'Z', ...HOME }) => {
    const redis = fakeRedis(), sent = []; let jobs = [];
    const go = () => runForUser({ redis, telegram: { send: async (u, t) => sent.push(t) }, fetchBA: async () => ({ jobs, total: 0 }), user: { uid: '1' }, searches: [search], now, home, fetchCommutes, sleep: async () => {} });
    await go(); jobs = [job('WEIT', 52.40), job('KURZ', 52.45), job('FERN', 52.30)]; await go();
    return { text: sent.at(-1), funde: Object.fromEntries([...redis.data.get('funde:1').v].map(([k, v]) => [k, JSON.parse(v)])) };
  };
  const min = { WEIT: 34, KURZ: 12, FERN: 80 };
  const r = await run(async (h, ts) => new Map(ts.map(t => [t.ref, { car: { min: 45, km: 9.5 }, pt: { min: min[t.ref] }, prec: t.prec }])));
  assert.deepEqual(r.funde.KURZ.highlights, ['neu', 'anfahrt']); assert.equal(r.funde.KURZ.hl, true); assert.equal(r.funde.FERN.hl, false);
  assert.equal(r.funde.KURZ.commute.from, '52.5219,13.4132'); assert.equal(r.funde.KURZ.geo.lat, 52.45);
  assert.ok(r.text.indexOf('Stelle KURZ') < r.text.indexOf('Stelle WEIT') && r.text.indexOf('Stelle WEIT') < r.text.indexOf('Stelle FERN'), r.text);
  assert.match(r.text, /🚗 45 min \(9,5 km\) · 🚌 12 min/); assert.match(r.text, /kurze Anfahrt/); assert.doesNotMatch(r.text, /· 20 km/);
  const x = await run(async () => { throw new Error('aus'); });
  assert.equal(Object.keys(x.funde).length, 3); assert.equal(x.funde.KURZ.commute, undefined); assert.match(x.text, /· 20 km/);
  let asked = false; await run(async () => { asked = true; return new Map(); }, null); assert.equal(asked, false, 'ohne Abfahrtsort keine Abfrage');
});

test('[simuliert] Öffi-Limit (429): einmal gemeinsam warten statt sofort nachfragen; bleibt es dabei, Rest auslassen', async () => {
  const targets = Array.from({ length: 9 }, (_, i) => T('L' + i));
  const run = async (blockedCalls, retryAfter) => {
    const base = net().f, waits = []; let pt = 0;
    const f = async (u, o) => u.includes('/journeys') && ++pt <= blockedCalls ? { ok: false, status: 429, headers: new Headers(retryAfter ? { 'retry-after': retryAfter } : {}) } : base(u, o);
    const r = await commutes(HOME, targets, { fetchImpl: f, sleep: async ms => { waits.push(ms); await new Promise(x => setTimeout(x, 5)); } });
    return { r: [...r.values()], waits, pt };
  };
  let x = await run(4);
  assert.deepEqual(x.waits, [15000], 'eine gemeinsame Pause'); assert.equal(x.pt, 13); assert.ok(x.r.every(c => c.pt.min === 41 && !c.ptErr));
  assert.deepEqual((await run(4, '20')).waits, [20000]); assert.deepEqual((await run(4, '900')).waits, [30000], 'gedeckelt');
  x = await run(999);
  assert.equal(x.pt, 8, 'nach der Pause höchstens die 4 laufenden, dann Schluss'); assert.ok(x.r.every(c => c.pt === null && c.ptErr)); assert.ok(x.r[0].car, 'Auto bleibt');
});
