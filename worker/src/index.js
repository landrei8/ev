// API pentru Jurnal încărcări EV (Cloudflare Worker + D1).
// GET  /health              -> verificare simplă, fără parolă
// GET  /sync?since=<n>      -> tot ce s-a schimbat pe server după cursorul n
// POST /sync {items:[...]}  -> trimite modificările de pe telefon
// Protejat cu parola APP_KEY (secret în Cloudflare), trimisă ca "Authorization: Bearer <parola>".

const ALLOWED_ORIGINS = ['https://landrei8.github.io'];
const KINDS = new Set(['session', 'location', 'month', 'ref', 'profile']);
const MAX_ITEMS = 500;
const MAX_DATA = 10_000;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    const json = (d, status = 200) =>
      new Response(JSON.stringify(d), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const url = new URL(req.url);
    if (url.pathname === '/health') return json({ ok: true });

    if (!env.APP_KEY || !(await sameSecret(req.headers.get('Authorization') || '', 'Bearer ' + env.APP_KEY))) {
      return json({ error: 'unauthorized' }, 401);
    }

    if (url.pathname === '/sync' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since')) || 0;
      const { results } = await env.DB
        .prepare('SELECT kind, id, data, updated_at, deleted, server_ts FROM items WHERE server_ts > ? ORDER BY server_ts')
        .bind(since).all();
      const cursor = results.length ? results[results.length - 1].server_ts : since;
      return json({
        cursor,
        items: results.map(r => ({
          kind: r.kind, id: r.id, updated_at: r.updated_at, deleted: !!r.deleted,
          data: r.data ? JSON.parse(r.data) : null
        }))
      });
    }

    if (url.pathname === '/sync' && req.method === 'POST') {
      let body;
      try { body = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
      const items = Array.isArray(body?.items) ? body.items : null;
      if (!items || items.length > MAX_ITEMS) return json({ error: 'items must be an array of at most ' + MAX_ITEMS }, 400);

      const stmts = [];
      for (const it of items) {
        const data = it.deleted ? null : JSON.stringify(it.data ?? null);
        if (!KINDS.has(it.kind) || typeof it.id !== 'string' || !it.id || it.id.length > 100 ||
            !Number.isFinite(it.updated_at) || (data && data.length > MAX_DATA)) {
          return json({ error: 'invalid item', item: it }, 400);
        }
        // server_ts crește strict, ca niciun telefon să nu rateze o modificare.
        // Câștigă modificarea cu updated_at mai nou.
        stmts.push(env.DB.prepare(
          `INSERT INTO items (kind, id, data, updated_at, deleted, server_ts)
           VALUES (?1, ?2, ?3, ?4, ?5, MAX(?6, (SELECT COALESCE(MAX(server_ts), 0) + 1 FROM items)))
           ON CONFLICT (kind, id) DO UPDATE SET
             data = excluded.data, updated_at = excluded.updated_at,
             deleted = excluded.deleted, server_ts = excluded.server_ts
           WHERE excluded.updated_at > items.updated_at`
        ).bind(it.kind, it.id, data, Math.trunc(it.updated_at), it.deleted ? 1 : 0, Date.now()));
      }
      if (stmts.length) await env.DB.batch(stmts);
      return json({ ok: true, saved: stmts.length });
    }

    return json({ error: 'not found' }, 404);
  }
};

// Comparație în timp constant, ca parola să nu poată fi ghicită după timpul de răspuns.
async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b))
  ]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
