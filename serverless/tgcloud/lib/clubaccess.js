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

export async function loadClubs(u) {
  let d = await store.get('clubs', null);
  if (!d || !Array.isArray(d.sections)) return defaultClubs();
  const name = normName(u && u.username);
  if (name && waiting(d, name)) {
    const fresh = await store.get('clubs', null);
    if (fresh && Array.isArray(fresh.sections) && bindHeads(fresh, u)) { await store.set('clubs', fresh); d = fresh; }
  }
  return d;
}
