import * as store from './store.js';

// Подписки на анонсы клубов. У каждого пользователя свой ключ (один автор записи),
// а для рассылки ведётся индекс подписчиков клуба, разбитый на части по id: одновременные подписки почти не пересекаются, запись перепроверяется.
const SHARDS = 16;
export const MAX_SUBS = 50;
export const refOf = (s, c) => s.id + '|' + c.id;
const mineKey = (uid) => 'clubsub:' + uid;
const shardKey = (ref, n) => 'clubsubidx:' + ref + ':' + n;

export async function getSubs(uid) {
  const v = await store.get(mineKey(uid), []);
  return Array.isArray(v) ? v : [];
}

async function shardSet(ref, uid, add) {
  const key = shardKey(ref, Math.abs(uid) % SHARDS);
  for (let i = 0; i < 6; i++) {
    const idx = (await store.get(key, [])).filter((x) => x !== uid);
    if (add) idx.push(uid);
    await store.set(key, idx);
    if ((await store.get(key, [])).includes(uid) === add) return;
  }
}

export async function subscribe(uid, ref) {
  const mine = await getSubs(uid);
  if (mine.includes(ref)) { await shardSet(ref, uid, true); return true; }
  if (mine.length >= MAX_SUBS) return false;
  await store.set(mineKey(uid), [...mine, ref]);
  await shardSet(ref, uid, true);
  return true;
}

export async function unsubscribe(uid, ref) {
  const mine = await getSubs(uid);
  await store.set(mineKey(uid), mine.filter((x) => x !== ref));
  await shardSet(ref, uid, false);
}

export async function listSubscribers(ref) {
  const out = new Set();
  const keys = Array.from({ length: SHARDS }, (_, n) => shardKey(ref, n));
  const val = await store.getMany(keys);
  for (const k of keys) for (const id of val(k) || []) out.add(id);
  return [...out];
}

export async function countSubscribers(ref) { return (await listSubscribers(ref)).length; }

export async function purgeSubs(ref) {
  for (let n = 0; n < SHARDS; n++) await store.set(shardKey(ref, n), null);
}
