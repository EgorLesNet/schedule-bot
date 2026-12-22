import { db } from 'sdk';
import { and, eq, inArray } from 'sdk/db';
import { kv } from '../schema.js';
import { ADMIN_USERNAME } from './config.js';

export async function get(key, fallback = null) {
  const row = await db.select().from(kv).where(eq(kv.key, key)).get();
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch (e) { return fallback; }
}

const decode = (raw, fallback) => {
  if (raw === undefined) return fallback;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
};

// Несколько ключей одним запросом: Map ключ → исходная строка из базы (отсутствующих ключей в Map нет).
// Каждое обращение к базе — это сетевая задержка, поэтому читать списки по одному ключу нельзя: вызов платформы ограничен тремя секундами.
export async function getRaw(keys, chunk = 100) {
  const uniq = [...new Set(keys)];
  const out = new Map();
  for (let i = 0; i < uniq.length; i += chunk) {
    const rows = await db.select().from(kv).where(inArray(kv.key, uniq.slice(i, i + chunk))).all();
    for (const r of rows) out.set(r.key, r.value);
  }
  return out;
}

// То же, но с разбором: возвращает функцию (ключ, запасное значение) → значение
export async function getMany(keys, chunk) {
  const raw = await getRaw(keys, chunk);
  return (key, fallback = null) => decode(raw.get(key), fallback);
}

// Записать val, только если в базе всё ещё лежит строка oldRaw (undefined — ключа нет). false — нас опередил другой запрос.
export async function swap(key, oldRaw, val) {
  const value = JSON.stringify(val);
  const updatedAt = Date.now();
  const r = oldRaw === undefined
    ? await db.insert(kv).values({ key, value, updatedAt }).onConflictDoNothing().run()
    : await db.update(kv).set({ value, updatedAt }).where(and(eq(kv.key, key), eq(kv.value, oldRaw))).run();
  return r.rowsAffected > 0;
}

// Изменить значение без потери чужих параллельных правок. fn получает текущее значение и возвращает новое (undefined — ничего не менять).
export async function update(key, fallback, fn) {
  for (let i = 0; i < 8; i++) {
    const raw = (await getRaw([key])).get(key);
    const next = fn(decode(raw, JSON.parse(JSON.stringify(fallback))));
    if (next === undefined) return false;
    if (await swap(key, raw, next)) return true;
  }
  throw new Error('Не удалось сохранить: слишком много одновременных изменений');
}

export async function set(key, val) {
  const value = JSON.stringify(val);
  const updatedAt = Date.now();
  await db.insert(kv).values({ key, value, updatedAt }).onConflictDoUpdate({ target: kv.key, set: { value, updatedAt } }).run();
}

export const getUser = (id) => get('user:' + id, {});

// Все пользователи из индекса: [{ id, raw, user }] в порядке индекса
export async function allUsers() {
  const ids = await get('users', []);
  const raw = await getRaw(ids.map((id) => 'user:' + id));
  return ids.map((id) => { const r = raw.get('user:' + id); return { id, raw: r, user: decode(r, {}) || {} }; });
}

// Индекс пользователей (kv users) — один общий список, а запросы идут параллельно, поэтому новая запись может затереться чужой.
// После записи индекс перечитывается; если id пропал, добавляем ещё раз (до 3 попыток). Для существующих пользователей это одно чтение, как раньше.
async function addToIndex(id) {
  for (let i = 0; i < 3; i++) {
    const idx = await get('users', []);
    if (idx.includes(id)) return;
    idx.push(id);
    await set('users', idx);
  }
}

export async function saveUser(id, patch) {
  const u = Object.assign({}, await getUser(id), patch);
  await set('user:' + id, u);
  await addToIndex(id);
  return u;
}

const TOUCH_MS = 600000;

// Отмечает активность пользователя (не чаще раза в 10 минут): seen — последний заход, since — первый
export async function touch(id, known) {
  const u = known || await getUser(id);
  const now = Date.now();
  if (u.seen && now - u.seen < TOUCH_MS) return u;
  return saveUser(id, { seen: now, since: u.since || now });
}

export const hwKey = (c, s) => 'hw:' + c + '_' + s;
export const loadHw = (c, s) => get(hwKey(c, s), {});
export const saveHw = (c, s, d) => set(hwKey(c, s), d);

export const linkKey = (c, s) => 'links:' + c + '_' + s;
export const loadLinks = (c, s) => get(linkKey(c, s), {});
export const saveLinks = (c, s, d) => set(linkKey(c, s), d);

export function futureHw(all, from) {
  return Object.entries(all).map(([k, text]) => {
    const i = k.lastIndexOf('|');
    return { subject: k.slice(0, i), date: k.slice(i + 1), text };
  }).filter((x) => x.date >= from).sort((a, b) => a.date.localeCompare(b.date) || a.subject.localeCompare(b.subject));
}

export const isAdmin = (uname) => !!uname && uname.toLowerCase() === ADMIN_USERNAME;

export async function isAssistant(uname) {
  if (!uname) return false;
  if (isAdmin(uname)) return true;
  return (await get('assistants', [])).includes(uname.toLowerCase());
}
