// Telegram-Bot-API (nur die benötigten Aufrufe). Doku: https://core.telegram.org/bots/api
// Link-Vorschau ist bei allen Nachrichten AUS: Telegram würde Links sonst vorab abrufen.

const escapeHtml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function createTelegram({ token, fetchImpl = (...a) => fetch(...a) }) {
  async function call(method, payload) {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}),
    });
    let j = null;
    try { j = await r.json(); } catch { /* keine JSON-Antwort */ }
    if (!j || !j.ok) {
      const e = new Error(`Telegram ${method} fehlgeschlagen: ${j ? j.description : 'HTTP ' + r.status}`);
      e.code = j && j.error_code; throw e;
    }
    return j.result;
  }
  return {
    // text ist HTML (Telegram parse_mode HTML); variable Teile vorher mit escapeHtml behandeln
    // silent: Nachricht kommt ohne Ton/Vibration an (Telegram disable_notification)
    send: (chatId, text, { silent = false } = {}) => call('sendMessage', {
      chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      ...(silent ? { disable_notification: true } : {}),
    }),
    getMe: () => call('getMe'),
    setWebhook: (url, secret) => call('setWebhook', { url, secret_token: secret, allowed_updates: ['message'] }),
  };
}

function telegramFromEnv(env = process.env) {
  return env.TELEGRAM_BOT_TOKEN ? createTelegram({ token: env.TELEGRAM_BOT_TOKEN }) : null;
}

module.exports = { createTelegram, telegramFromEnv, escapeHtml };
