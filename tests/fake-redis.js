// Nachgebauter Redis-Speicher für Tests (nur die genutzten Befehle). Uhr ist steuerbar (advance).
function fakeRedis() {
  const data = new Map(); // key -> { v, exp }
  let now = 0;
  const live = k => { const e = data.get(k); if (e && e.exp !== null && e.exp <= now) { data.delete(k); return null; } return e || null; };
  const ops = {
    GET(k) { const e = live(k); return e && typeof e.v === 'string' ? e.v : null; },
    SET(k, v, ...o) {
      let exp = null, nx = false;
      for (let i = 0; i < o.length; i++) {
        const w = String(o[i]).toUpperCase();
        if (w === 'EX') exp = now + Number(o[++i]); else if (w === 'NX') nx = true; else throw new Error('SET-Option unbekannt: ' + w);
      }
      if (nx && live(k)) return null;
      data.set(k, { v: String(v), exp }); return 'OK';
    },
    DEL(...ks) { let n = 0; for (const k of ks) if (live(k)) { data.delete(k); n++; } return n; },
    SADD(k, ...m) { const e = live(k) || { v: new Set(), exp: null }; let n = 0; for (const x of m) if (!e.v.has(x)) { e.v.add(String(x)); n++; } data.set(k, e); return n; },
    SREM(k, ...m) { const e = live(k); if (!e) return 0; let n = 0; for (const x of m) if (e.v.delete(String(x))) n++; return n; },
    SMEMBERS(k) { const e = live(k); return e ? [...e.v] : []; },
    SCARD(k) { const e = live(k); return e ? e.v.size : 0; },
    SISMEMBER(k, m) { const e = live(k); return e && e.v.has(String(m)) ? 1 : 0; },
    HSET(k, ...fv) { const e = live(k) || { v: new Map(), exp: null }; let n = 0; for (let i = 0; i < fv.length; i += 2) { if (!e.v.has(fv[i])) n++; e.v.set(fv[i], String(fv[i + 1])); } data.set(k, e); return n; },
    HGETALL(k) { const e = live(k); return e ? [...e.v].flat() : []; },   // wie Upstash REST: flache Liste
    HGET(k, f) { const e = live(k); return e && e.v.has(f) ? e.v.get(f) : null; },
    HMGET(k, ...f) { const e = live(k); return f.map(x => (e && e.v.has(x) ? e.v.get(x) : null)); },
    HDEL(k, ...f) { const e = live(k); if (!e) return 0; let n = 0; for (const x of f) if (e.v.delete(x)) n++; return n; },
    ZADD(k, ...sm) { const e = live(k) || { v: new Map(), exp: null }; let n = 0; for (let i = 0; i < sm.length; i += 2) { if (!e.v.has(sm[i + 1])) n++; e.v.set(sm[i + 1], Number(sm[i])); } data.set(k, e); return n; },
    ZRANGEBYSCORE(k, min, max) { const e = live(k); if (!e) return []; return [...e.v].filter(([, sc]) => sc >= Number(min) && sc <= Number(max)).sort((a, b) => a[1] - b[1]).map(([m]) => m); },
    ZREM(k, ...m) { const e = live(k); if (!e) return 0; let n = 0; for (const x of m) if (e.v.delete(x)) n++; return n; },
    TTL(k) { const e = live(k); return !e ? -2 : e.exp === null ? -1 : e.exp - now; },
  };
  const run = ([c, ...a]) => {
    const f = ops[String(c).toUpperCase()];
    if (!f) throw new Error('Befehl nicht nachgebaut: ' + c);
    return f(...a.map(String));
  };
  const calls = [];
  return {
    calls, data,
    advance(sec) { now += sec; },
    async cmd(...args) { calls.push(args); return run(args); },
    async pipeline(cmds) { calls.push(...cmds); return cmds.map(run); },
  };
}
module.exports = { fakeRedis };
