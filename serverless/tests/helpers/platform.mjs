// Модель платформы для тестов: модуль sdk поверх настоящей SQLite, с задержкой и счётчиком запросов.
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const sql = new DatabaseSync(':memory:');
sql.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)");
export const P = globalThis.__platform = { sql, queries: 0, sent: [], dbMs: 0, sendMs: 0, onSend: null, fetchText: async () => { throw new Error('no network'); } };
const wait = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : null);
const run = async (kind, text, args) => { P.queries++; await wait(P.dbMs); return sql.prepare(text)[kind](...args); };
const row = (r) => r && { key: r.key, value: r.value, updatedAt: r.updated_at };
const c = (s, ...a) => ({ s, a });

P.sdk = {
  EndpointError: class EndpointError extends Error {},
  fetch: async (url) => { const t = await P.fetchText(url); return { ok: true, text: async () => t }; },
  api: { sendMessage: async (m) => { await wait(P.sendMs); if (P.onSend) P.onSend(m); P.sent.push(m); return {}; }, getMe: async () => ({ username: 'bot' }) },
  db: {
    select: () => ({ from: () => ({ where: (w) => {
      const q = 'SELECT * FROM kv WHERE ' + w.s;
      const all = async () => (await run('all', q, w.a)).map(row);
      return { get: async () => row(await run('get', q + ' LIMIT 1', w.a)), all, limit: () => ({ all }) };
    } }) }),
    insert: () => ({ values: (v) => {
      const go = async (tail, a) => ({ rowsAffected: Number((await run('run', 'INSERT INTO kv VALUES (?,?,?) ' + tail, [v.key, v.value, v.updatedAt, ...a])).changes) });
      return { onConflictDoUpdate: ({ set }) => ({ run: () => go('ON CONFLICT(key) DO UPDATE SET value=?, updated_at=?', [set.value, set.updatedAt]) }), onConflictDoNothing: () => ({ run: () => go('ON CONFLICT DO NOTHING', []) }) };
    } }),
    update: () => ({ set: (v) => ({ where: (w) => ({ run: async () => ({ rowsAffected: Number((await run('run', 'UPDATE kv SET value=?, updated_at=? WHERE ' + w.s, [v.value, v.updatedAt, ...w.a])).changes) }) }) }) }),
  },
};
const chain = () => new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? undefined : chain()), apply: () => chain() });
P.ops = {
  eq: (k, v) => c(k + ' = ?', v), like: (k, v) => c(k + ' LIKE ?', v), notLike: (k, v) => c(k + ' NOT LIKE ?', v), gt: (k, v) => c(k + ' > ?', v),
  inArray: (k, v) => c(k + ' IN (' + v.map(() => '?').join(',') + ')', ...v),
  and: (...x) => c(x.map((y) => '(' + y.s + ')').join(' AND '), ...x.flatMap((y) => y.a)),
  asc: () => '', desc: () => '', or: null, sql: null,
  table: () => ({ key: 'key', value: 'value', updatedAt: 'updated_at' }), text: chain(), integer: chain(),
};
const src = (o, n) => 'data:text/javascript,' + encodeURIComponent(Object.keys(o).map((k) => `export const ${k} = globalThis.__platform.${n}.${k};`).join('\n'));
registerHooks({ resolve: (s, ctx, next) => (s === 'sdk' ? { url: src(P.sdk, 'sdk'), shortCircuit: true, format: 'module' } : s === 'sdk/db' ? { url: src(P.ops, 'ops'), shortCircuit: true, format: 'module' } : next(s, ctx)) });

export const put = (key, val) => sql.prepare('INSERT INTO kv VALUES (?,?,0) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(val));
export const read = (key) => { const r = sql.prepare('SELECT value FROM kv WHERE key=?').get(key); return r ? JSON.parse(r.value) : null; };
export function reset() { sql.exec('DELETE FROM kv'); Object.assign(P, { queries: 0, sent: [], dbMs: 0, sendMs: 0, onSend: null }); }
