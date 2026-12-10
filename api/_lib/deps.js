// Zentrale Stelle für Speicher und Telegram. Tests ersetzen beides über setDepsForTests().
const { redisFromEnv } = require('./redis');
const { telegramFromEnv } = require('./telegram');

let override = null;
function setDepsForTests(d) { override = d; }
function getRedis() {
  if (override && override.redis) return override.redis;
  const r = redisFromEnv();
  if (!r) throw new Error('Speicher (Redis) ist nicht eingerichtet.');
  return r;
}
function getTelegram() {
  if (override && override.telegram) return override.telegram;
  const t = telegramFromEnv();
  if (!t) throw new Error('Telegram-Bot ist nicht eingerichtet (TELEGRAM_BOT_TOKEN fehlt).');
  return t;
}
function getEnv() { return (override && override.env) || process.env; }

module.exports = { setDepsForTests, getRedis, getTelegram, getEnv };
