// Telegram-Webhook: Telegram ruft diese Adresse bei jeder Nachricht an den Bot auf.
// Prüfung: Header "X-Telegram-Bot-Api-Secret-Token" muss TELEGRAM_WEBHOOK_SECRET entsprechen.
// Befehle: /start [Einladung], /login, /abmelden, /hilfe; nur Admin: /einladen, /personen, /entfernen_<Kennung>, /alle_abmelden
const { getRedis, getTelegram, getEnv } = require('./_lib/deps');
const { accounts, safeEqual, baseUrl, MAX_USERS } = require('./_lib/accounts');
const { alertAdmin, notice } = require('./_lib/guard');
const { escapeHtml } = require('./_lib/telegram');

const HELP = 'Befehle:\n/login – Anmeldelink für die App (10 Minuten gültig, einmal nutzbar)\n/abmelden – dich auf allen Geräten abmelden\n/hilfe – diese Hilfe';
const HELP_ADMIN = HELP + '\n/einladen – Einladungslink für eine weitere Person (7 Tage gültig, einmal nutzbar)\n/personen – wer Zugriff hat, Personen entfernen\n/alle_abmelden – alle Personen auf allen Geräten abmelden';

module.exports = async function handler(req, res) {
  const env = getEnv();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const secret = req.headers && req.headers['x-telegram-bot-api-secret-token'];
  if (!safeEqual(String(secret || ''), String(env.TELEGRAM_WEBHOOK_SECRET || ''))) {
    await alertAdmin('secret', req);
    return res.status(401).json({ error: 'Unauthorized' });
  }
  let update = req.body;
  if (typeof update === 'string') { try { update = JSON.parse(update); } catch { update = null; } }
  const msg = update && update.message;
  // Nur Textnachrichten in privaten Chats beachten; alles andere still bestätigen
  if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.from || typeof msg.text !== 'string') {
    return res.status(200).json({ ok: true });
  }
  try {
    await handleMessage(msg, env, baseUrl(req));
  } catch (err) {
    console.error('Telegram-Webhook Fehler:', err && err.message);
    // trotzdem 200, sonst wiederholt Telegram dieselbe Nachricht immer wieder
  }
  return res.status(200).json({ ok: true });
};

async function handleMessage(msg, env, appUrl) {
  const acc = accounts(getRedis());
  const tg = getTelegram();
  const uid = String(msg.from.id);
  const chatId = msg.chat.id;
  const isAdmin = !!env.ADMIN_TELEGRAM_ID && uid === String(env.ADMIN_TELEGRAM_ID).trim();
  const [cmdRaw, ...rest] = msg.text.trim().split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
  const arg = rest[0] || '';
  const reply = text => tg.send(chatId, text);
  const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') || msg.from.username || 'Nutzer';
  let user = await acc.getUser(uid);
  const stranger = why => alertAdmin('bot', null, { id: uid, detail: `${name.slice(0, 64)}${msg.from.username ? ` (@${msg.from.username})` : ''}, Kennung ${uid}: ${why}` });

  if (cmd === '/start') {
    if (user) return reply(`Du bist bereits registriert, ${escapeHtml(user.name)}.\nSchick /login für einen Anmeldelink.`);
    if (isAdmin) {
      user = await acc.createUser(uid, name, true);
      return reply(`Willkommen, ${escapeHtml(name)}! Du bist als Admin eingerichtet.\n\n${HELP_ADMIN}`);
    }
    if (!arg) { await stranger('ohne Einladung'); return reply(`Dieser Bot ist nur mit Einladung nutzbar. Bitte nutze den Einladungslink, den du bekommen hast.\n\n(Deine Telegram-Kennung: ${uid})`); }
    if ((await acc.countUsers()) >= MAX_USERS) return reply('Leider ist die Höchstzahl an Nutzern erreicht. Bitte wende dich an die Person, die dich eingeladen hat.');
    if (!(await acc.consumeInvite(arg))) { await stranger('ungültige Einladung'); return reply('Diese Einladung ist ungültig, abgelaufen oder wurde schon benutzt.'); }
    user = await acc.createUser(uid, name, false);
    await notice(String(env.ADMIN_TELEGRAM_ID || '').trim(), `👤 <b>Neue Person registriert</b>\n${escapeHtml(name)} hat deine Einladung angenommen (Kennung ${uid}).`);
    return reply(`Willkommen, ${escapeHtml(name)}! Du bist jetzt registriert.\n\n${HELP}`);
  }

  if (!user) { await stranger('nicht registriert'); return reply('Du bist noch nicht registriert. Bitte nutze deinen Einladungslink.'); }

  if (cmd === '/login') {
    const token = await acc.createLoginToken(uid);
    const link = `${appUrl}/?login=${token}`;
    return reply(`Dein Anmeldelink (10 Minuten gültig, einmal nutzbar):\n${escapeHtml(link)}\n\nÖffne ihn und tippe dort auf „Anmelden".`);
  }

  if (cmd === '/abmelden') {
    await acc.logoutAll(uid);
    return reply('Erledigt: Du bist auf allen Geräten abgemeldet. Offene Anmeldelinks gelten nicht mehr.\nDeine Suchen und Funde bleiben, die automatische Suche läuft weiter.\n\nNeu anmelden: /login');
  }

  // Verwaltung: nur Admin. Entfernen löscht Daten und braucht deshalb eine Bestätigung (…_ja)
  const rm = /^\/entfernen_(\d{1,20})(_ja)?$/.exec(cmd);
  if (cmd === '/personen' || cmd === '/alle_abmelden' || rm) {
    if (!user.isAdmin) return reply('Das kann nur der Admin.');
    if (cmd === '/alle_abmelden') {
      const all = await acc.listUsers();
      for (const p of all) await acc.logoutAll(p.uid);
      return reply(`Erledigt: ${all.length === 1 ? '1 Person ist' : all.length + ' Personen sind'} auf allen Geräten abgemeldet, auch du. Suchen und Funde bleiben.\n\nNeu anmelden: /login`);
    }
    if (cmd === '/personen') {
      const all = await acc.listUsers();
      return reply(`<b>Zugriff haben ${all.length} von höchstens ${MAX_USERS}:</b>\n\n` + all.map(p => `👤 ${escapeHtml(p.name)}${p.isAdmin ? ' (Admin)' : ''} · seit ${new Date(p.createdAt).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}${p.uid === uid ? '' : `\nEntfernen: /entfernen_${p.uid}`}`).join('\n\n'));
    }
    if (rm[1] === uid) return reply('Dich selbst kannst du nicht entfernen.');
    const p = await acc.getUser(rm[1]);
    if (!p) return reply('Diese Person hat keinen Zugriff (mehr). Übersicht: /personen');
    if (!rm[2]) return reply(`<b>${escapeHtml(p.name)}</b> wirklich entfernen?\nDer Zugriff endet sofort, Suchen, Funde und Abfahrtsort dieser Person werden endgültig gelöscht.\n\nJa, entfernen: /entfernen_${p.uid}_ja`);
    await acc.removeUser(p.uid);
    return reply(`Erledigt: ${escapeHtml(p.name)} hat keinen Zugriff mehr, die Daten sind gelöscht. Zurück geht es nur mit einer neuen Einladung.`);
  }

  if (cmd === '/einladen') {
    if (!user.isAdmin) return reply('Nur der Admin kann Einladungen erstellen.');
    if ((await acc.countUsers()) >= MAX_USERS) return reply(`Die Höchstzahl von ${MAX_USERS} Nutzern ist erreicht.`);
    const code = await acc.createInvite();
    const me = await tg.getMe();
    return reply(`Einladungslink (7 Tage gültig, einmal nutzbar):\nhttps://t.me/${escapeHtml(me.username)}?start=${code}`);
  }

  return reply(user.isAdmin ? HELP_ADMIN : HELP);
}
