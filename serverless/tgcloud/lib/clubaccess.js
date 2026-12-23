import { EndpointError } from 'sdk';
import * as store from './store.js';

// Главы клуба: числовые Telegram ID (leaders) и @username (heads). Для username id запоминается при первом входе человека в раздел клубов.
export const normName = (v) => String(v || '').trim().replace(/^@/, '').toLowerCase();
export const validName = (n) => /^[a-z][a-z0-9_]{3,31}$/.test(n);
export const leadersOf = (c) => (Array.isArray(c.leaders) ? c.leaders : []);
export const headsOf = (c) => (Array.isArray(c.heads) ? c.heads : []);
export const isHead = (c, u) => leadersOf(c).includes(u.id) || headsOf(c).some((h) => h.id === u.id);
export const defaultClubs = () => ({ open: true, sections: [{ id: 'sno', title: 'СНО ГАУГН', clubs: [] }, { id: 'ssk', title: 'ССК ГАУГН', clubs: [] }] });

const waiting = (d, name) => d.sections.some((s) => s.clubs.some((c) => headsOf(c).some((h) => h.name === name && !h.id)));

// Привязывает id к ожидающим @username. Возвращает true, если что-то изменилось.
export function bindHeads(d, u) {
  const name = normName(u.username);
  if (!name) return false;
  let changed = false;
  for (const s of d.sections) for (const c of s.clubs) for (const h of headsOf(c)) {
    if (h.name === name && !h.id) { h.id = u.id; h.boundAt = Date.now(); changed = true; }
  }
  return changed;
}

// Какой строке в базе соответствует прочитанный список клубов: нужно, чтобы не затереть чужую параллельную правку
const RAW = new WeakMap();
async function readClubs() {
  const raw = (await store.getRaw(['clubs'])).get('clubs');
  let d = null;
  try { d = raw === undefined ? null : JSON.parse(raw); } catch (e) {}
  if (!d || !Array.isArray(d.sections)) d = defaultClubs();
  RAW.set(d, raw);
  return d;
}

export async function saveClubs(d) {
  if (!(await store.swap('clubs', RAW.get(d), d))) throw new EndpointError('Список клубов только что изменил кто-то ещё. Обновите раздел и повторите.');
  RAW.set(d, JSON.stringify(d));
}

export async function loadClubs(u) {
  let d = await readClubs();
  const name = normName(u && u.username);
  if (name && waiting(d, name)) {
    for (let i = 0; i < 4; i++) {
      if (!bindHeads(d, u)) break;
      if (await store.swap('clubs', RAW.get(d), d)) { RAW.set(d, JSON.stringify(d)); break; }
      d = await readClubs();
    }
  }
  return d;
}
