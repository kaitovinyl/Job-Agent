// Automatische Suchen je Nutzer. Gespeichert als eine JSON-Liste unter "searches:<uid>".
// Diese Prüfregeln nutzt später auch der Benachrichtigungsdienst.
const crypto = require('crypto');

const MAX_SEARCHES = 3;
const MAX_WISH_WORDS = 10;
const CONTRACTS = ['egal', 'permanent', 'fixed_term'];
const BOOL_FILTERS = ['fullTime', 'partTime', 'showShift', 'hideTemp', 'hideRecruiter', 'hideTraining', 'strictQuery'];
const MAX_EXCLUDE_WORDS = 10;
const FILTER_DEFAULTS = Object.freeze({ contract: 'egal', fullTime: true, partTime: false, showShift: false,
  hideTemp: true, hideRecruiter: true, hideTraining: true, strictQuery: false, maxAgeDays: 0, excludeWords: Object.freeze([]) });
const AGE_DAYS = [0, 1, 3, 7, 14];   // „Veröffentlicht“: höchstens so viele Tage alt (0 = alle)
// Felder, deren Änderung die Suche "neu" macht (Ausgangsstand wird beim nächsten Lauf neu erfasst)
const CRITERIA = ['query', 'location', 'radius', 'filters'];   // Wunschwörter nicht: die ändern nur Highlights

class ValidationError extends Error {}
const fail = m => { throw new ValidationError(m); };
const text = (v, label, max, required) => {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') fail(`${label}: ungültiger Wert.`);
  const t = v.trim().replace(/\s+/g, ' ');
  if (required && !t) fail(`${label} fehlt.`);
  if (t.length > max) fail(`${label} ist zu lang (höchstens ${max} Zeichen).`);
  return t;
};

function parseWordList(v, { plural, singular, max }) {
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(',') : fail(`${plural}: ungültiger Wert.`));
  const out = [];
  for (const w of list) {
    if (typeof w !== 'string') fail(`${plural}: ungültiger Wert.`);
    const t = w.trim().replace(/\s+/g, ' ');
    if (!t || t === '*') continue;
    if (t.length > 40) fail(`${singular} ist zu lang (höchstens 40 Zeichen).`);
    if (!out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > max) fail(`Höchstens ${max} ${plural}.`);
  return out;
}
const parseWishWords = v => parseWordList(v, { plural: 'Wunschwörter', singular: 'Ein Wunschwort', max: MAX_WISH_WORDS });

function parseFilters(f) {
  if (f === undefined || f === null) f = {};
  if (typeof f !== 'object' || Array.isArray(f)) fail('Filter: ungültiger Wert.');
  const out = { ...FILTER_DEFAULTS };
  if (f.contract !== undefined) { if (!CONTRACTS.includes(f.contract)) fail('Arbeitsvertrag: ungültiger Wert.'); out.contract = f.contract; }
  for (const k of BOOL_FILTERS) if (f[k] !== undefined) { if (typeof f[k] !== 'boolean') fail(`Filter ${k}: ungültiger Wert.`); out[k] = f[k]; }
  if (f.maxAgeDays !== undefined) { if (!AGE_DAYS.includes(f.maxAgeDays)) fail('Veröffentlicht: ungültiger Wert.'); out.maxAgeDays = f.maxAgeDays; }
  out.excludeWords = parseWordList(f.excludeWords, { plural: 'Ausschlusswörter', singular: 'Ein Ausschlusswort', max: MAX_EXCLUDE_WORDS });
  if (!out.fullTime && !out.partTime) fail('Bitte mindestens Vollzeit oder Teilzeit wählen.');
  return out;
}

// Prüft Eingaben und liefert eine saubere Suche (ohne id/Zeitstempel)
function validate(input) {
  if (!input || typeof input !== 'object') fail('Keine Daten erhalten.');
  const query = text(input.query, 'Suchbegriff', 200, true);
  const location = text(input.location, 'Ort', 200, true);
  const radius = Number(input.radius);
  if (!Number.isInteger(radius) || radius < 0 || radius > 200) fail('Umkreis muss eine ganze Zahl von 0 bis 200 km sein.');
  const name = text(input.name, 'Name', 40, false) || `${query} – ${location}`.slice(0, 40);
  if (input.active !== undefined && typeof input.active !== 'boolean') fail('Status: ungültiger Wert.');
  return { name, query, location, radius, filters: parseFilters(input.filters), wishWords: parseWishWords(input.wishWords),
    active: input.active === undefined ? true : input.active };
}

function searchStore(redis) {
  const key = uid => `searches:${uid}`;
  async function list(uid) {
    const raw = await redis.cmd('GET', key(uid));
    return raw ? JSON.parse(raw) : [];
  }
  const save = (uid, arr) => redis.cmd('SET', key(uid), JSON.stringify(arr));

  async function create(uid, input) {
    const s = validate(input);
    const arr = await list(uid);
    if (arr.length >= MAX_SEARCHES) { const e = new ValidationError(`Höchstens ${MAX_SEARCHES} automatische Suchen pro Person.`); e.status = 409; throw e; }
    const now = new Date().toISOString();
    const search = { id: crypto.randomBytes(8).toString('hex'), ...s, createdAt: now, updatedAt: now, criteriaChangedAt: now };
    arr.push(search); await save(uid, arr);
    return search;
  }
  async function update(uid, id, input) {
    const arr = await list(uid);
    const i = arr.findIndex(s => s.id === id);
    if (i < 0) return null;
    const old = arr[i];
    // Teiländerung erlaubt (z. B. nur active): fehlende Felder vom alten Stand übernehmen
    const merged = { ...old, ...input, filters: input.filters !== undefined ? input.filters : old.filters };
    const s = validate(merged);
    const now = new Date().toISOString();
    const changed = CRITERIA.some(k => JSON.stringify(s[k]) !== JSON.stringify(old[k]));
    arr[i] = { ...old, ...s, updatedAt: now, criteriaChangedAt: changed ? now : old.criteriaChangedAt };
    await save(uid, arr);
    return arr[i];
  }
  async function remove(uid, id) {
    const arr = await list(uid);
    const next = arr.filter(s => s.id !== id);
    if (next.length === arr.length) return false;
    await save(uid, next);
    await redis.cmd('DEL', `seen:${uid}:${id}`, `base:${uid}:${id}`);   // Merkliste dieser Suche nicht liegen lassen
    return true;
  }
  return { list, create, update, remove };
}

module.exports = { searchStore, validate, ValidationError, MAX_SEARCHES, MAX_WISH_WORDS, MAX_EXCLUDE_WORDS, FILTER_DEFAULTS };
