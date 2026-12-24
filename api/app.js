// Liefert die eigentliche App – nur mit gültiger Anmeldung. Öffentlich ist nur public/index.html (kleine Startseite ohne Hinweise).
//   GET /api/app   Header "Authorization: Bearer <Sitzung>" -> HTML (app/index.html mit eingebetteter filters.js)
const fs = require('fs');
const path = require('path');
const { requireUser } = require('./_lib/guard');
const { bearer } = require('./_lib/accounts');

let page = null;
function build() {
  if (page) return page;
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const filters = fs.readFileSync(path.join(__dirname, '..', 'filters.js'), 'utf8');
  const tag = '<script src="filters.js"></script>';
  if (html.split(tag).length !== 2 || /<\/script/i.test(filters)) throw new Error('App-Seite lässt sich nicht zusammensetzen.');
  return (page = html.replace(tag, () => `<script>\n${filters}\n</script>`));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  // Vor der Anmeldeprüfung zusammensetzen: So zeigt schon ein Aufruf ohne Anmeldung (401 statt 500), dass die Dateien am Server vorhanden sind
  let html;
  try { html = build(); } catch (e) { console.error('App-Seite:', e.message); return res.status(500).json({ error: 'Gerade nicht verfügbar.' }); }
  // Abgelaufene eigene Sitzung ist kein fremder Zugriff: nur Aufrufe ganz ohne Sitzung werden gemeldet
  if (!(await requireUser(req, res, { quiet: !!bearer(req) }))) return;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex');
  return res.status(200).send(html);
};
