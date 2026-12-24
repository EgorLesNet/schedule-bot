import { db } from 'sdk';
import * as ops from 'sdk/db';
import { kv } from '../schema.js';
import * as store from './store.js';

// Данные занятий клубов. Отметка каждого участника лежит под собственным ключом (параллельные отметки не затирают друг друга);
// дополнительно ведётся общий индекс на случай, если выборка по префиксу недоступна.
export const sessKey = (s, c) => 'clubsessions:' + JSON.stringify([s.id, c.id]);
const attKey = (sid, uid) => 'clubatt:' + sid + ':' + uid;
const SHARDS = 16;
const shardKey = (sid, n) => 'clubattidx:' + sid + ':' + n;
const idxKey = (sid, uid) => shardKey(sid, Math.abs(uid) % SHARDS);
const MAX_INDEX = 1000;
const byTime = (a, b) => a.at - b.at || a.uid - b.uid;

export const getAttendee = (sid, uid) => store.get(attKey(sid, uid), null);

// Запасной индекс разбит на части по id пользователя: одновременные отметки почти не пересекаются, а запись перепроверяется.
export async function addAttendee(sid, e) {
  await store.set(attKey(sid, e.uid), e);
  for (let i = 0; i < 6; i++) {
    const idx = await store.get(idxKey(sid, e.uid), []);
    const at = idx.findIndex((x) => x.uid === e.uid);
    if (at >= 0) idx[at] = e;
    else if (idx.length < MAX_INDEX / SHARDS * 2) idx.push(e);
    await store.set(idxKey(sid, e.uid), idx);
    const check = await store.get(idxKey(sid, e.uid), []);
    if (check.some((x) => x.uid === e.uid)) return;
  }
}

export async function removeAttendee(sid, uid) {
  await store.set(attKey(sid, uid), null);
  const idx = await store.get(idxKey(sid, uid), []);
  await store.set(idxKey(sid, uid), idx.filter((x) => x.uid !== uid));
}

async function indexList(sid) {
  const out = [];
  const keys = Array.from({ length: SHARDS }, (_, n) => shardKey(sid, n));
  const val = await store.getMany(keys);
  for (const k of keys) out.push(...(val(k) || []));
  return out;
}

// sid попадает в шаблон LIKE, где % и _ — подстановочные знаки: с чужим значением выборка захватила бы участников других занятий.
const SID = /^[a-z0-9]{1,40}$/;

export async function listAttendees(sid) {
  if (typeof sid !== 'string' || !SID.test(sid)) return [];
  if (typeof ops.like === 'function') {
    try {
      const rows = await db.select().from(kv).where(ops.like(kv.key, 'clubatt:' + sid + ':%')).limit(MAX_INDEX).all();
      const out = [];
      for (const r of rows) { try { const v = JSON.parse(r.value); if (v && Number.isSafeInteger(v.uid)) out.push(v); } catch (e) {} }
      return out.sort(byTime);
    } catch (e) {}
  }
  return (await indexList(sid)).sort(byTime);
}

export async function countAttendees(sid) { return (await indexList(sid)).length; }

export async function purgeSession(sid) {
  for (const x of await listAttendees(sid)) await store.set(attKey(sid, x.uid), null);
  for (let n = 0; n < SHARDS; n++) await store.set(shardKey(sid, n), null);
  await store.set('clubqr:' + sid, null);
  await store.set('clubsess:' + sid, null);
}

export async function purgeClub(s, c) {
  const key = sessKey(s, c);
  for (const x of await store.get(key, [])) await purgeSession(x.id);
  await store.set(key, null);
}
