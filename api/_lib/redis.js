// Upstash-Redis über die REST-Schnittstelle (ohne Zusatzbibliothek, nur fetch).
// Doku: Befehl als JSON-Liste per POST, Header "Authorization: Bearer <Token>", Antwort {"result": ...};
// mehrere Befehle in einem Aufruf über /pipeline (zweidimensionale Liste).
// Zugangsdaten trägt Vercel bei der Marketplace-Einrichtung automatisch als Umgebungsvariablen ein.

function createRedis({ url, token, fetchImpl = (...a) => fetch(...a) }) {
  const base = url.replace(/\/$/, '');
  async function post(path, body) {
    const r = await fetchImpl(base + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* keine JSON-Antwort */ }
    if (!r.ok && !Array.isArray(json)) throw new Error(`Speicher antwortete mit HTTP ${r.status}${json && json.error ? ': ' + json.error : ''}`);
    return json;
  }
  return {
    async cmd(...args) {
      const j = await post('', args.map(String));
      if (!j || j.error) throw new Error(`Speicherfehler: ${j ? j.error : 'leere Antwort'}`);
      return j.result;
    },
    async pipeline(cmds) {
      if (cmds.length === 0) return [];
      const j = await post('/pipeline', cmds.map(c => c.map(String)));
      if (!Array.isArray(j)) throw new Error('Speicherfehler: unerwartete Antwort auf /pipeline');
      return j.map(x => { if (x.error) throw new Error(`Speicherfehler: ${x.error}`); return x.result; });
    },
  };
}

// Beide Namensvarianten unterstützen (Vercel-Marketplace: KV_REST_API_*, Upstash direkt: UPSTASH_REDIS_REST_*)
function redisFromEnv(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? createRedis({ url, token }) : null;
}

module.exports = { createRedis, redisFromEnv };
