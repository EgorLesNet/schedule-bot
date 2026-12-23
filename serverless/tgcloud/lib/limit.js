import * as store from './store.js';

// Простое ограничение частоты: не более max действий action от пользователя uid за окно windowMs (kv rl:<action>:<uid>).
// Возвращает true, если действие разрешено. Счётчик меняется атомарно: пачка одновременных запросов не проходит мимо лимита.
export async function allow(uid, action, max, windowMs) {
  const key = 'rl:' + action + ':' + uid;
  let ok = false;
  try {
    await store.update(key, null, (r) => {
      const now = Date.now();
      ok = true;
      if (!r || now - r.t >= windowMs) return { t: now, n: 1 };
      if (r.n >= max) { ok = false; return undefined; }
      return { t: r.t, n: r.n + 1 };
    });
  } catch (e) { return false; }
  return ok;
}
