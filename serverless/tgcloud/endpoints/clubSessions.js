import { EndpointError, api } from 'sdk';
import * as store from '../lib/store.js';
import { endpoint } from '../lib/auth.js';
import { allow } from '../lib/limit.js';
import { loadClubs, isHead } from '../lib/clubaccess.js';
import { CONSENT_VERSION, currentConsent, giveConsent } from '../lib/clubconsent.js';
import { sessKey, getAttendee, addAttendee, removeAttendee, listAttendees, countAttendees, purgeSession } from '../lib/clubsess.js';

// Занятия клуба: руководитель запускает занятие и показывает QR, который меняется каждые 20 секунд; участники отмечаются по QR.
const TOKEN_TTL = 40000;
const TICKET_TTL = 15 * 60000;
const MAX_LIVE = 6 * 3600000;
const MAX_SESSIONS = 300;
const LIST_LIMIT = 30;
const PARAM = /^q([a-z0-9]{6,40})-([a-z0-9]{8,24})$/;
const text = (v, n) => String(v || '').trim().slice(0, n);
const fail = (s) => { throw new EndpointError(s); };
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
function rnd(n) {
  const a = '0123456789abcdefghijklmnopqrstuvwxyz';
  const c = globalThis.crypto;
  let s = '';
  if (c && typeof c.getRandomValues === 'function') { const b = new Uint8Array(n); c.getRandomValues(b); for (const x of b) s += a[x % 36]; } else for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * 36)];
  return s;
}
const live = (x) => !!x && x.active === true && Date.now() - x.startedAt < MAX_LIVE;
const stamp = (t) => { const d = new Date(t + 3 * 3600000), p = (n) => String(n).padStart(2, '0'); return p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
const byName = (u) => (u.username ? '@' + u.username : [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Руководитель');

async function botName() {
  const c = await store.get('bot:username', null);
  if (c) return c;
  try { const me = await api.getMe(); if (me && me.username) { await store.set('bot:username', me.username); return me.username; } } catch (e) {}
  return '';
}

function cleanProfile(p) {
  const fio = text(p.fio, 100).replace(/\s+/g, ' ');
  if (fio.length < 5 || fio.split(' ').length < 2) fail('Укажите фамилию и имя полностью');
  const course = String(p.course || '').trim();
  if (!/^[1-9]$/.test(course)) fail('Выберите курс');
  const faculty = text(p.faculty, 80).replace(/\s+/g, ' ');
  if (!faculty) fail('Выберите факультет');
  return { fio, course, faculty };
}

async function requireConsent(u, p, now) {
  if (await currentConsent(u.id)) return;
  if (p.consent !== true) fail('Нужно согласие на обработку персональных данных');
  if (p.consentVersion !== CONSENT_VERSION) fail('Текст согласия обновился. Закройте и откройте приложение заново.');
  await giveConsent(u.id, now);
}

// Отзыв согласия: удаляем профиль, согласие и все отметки пользователя на занятиях клубов
async function erase(u) {
  const d = await loadClubs(u);
  let ops = 0, removed = 0, partial = false;
  for (const s of d.sections) for (const c of s.clubs) {
    const key = sessKey(s, c), list = await store.get(key, []);
    let changed = false;
    for (const x of list) {
      if (++ops > 1500) { partial = true; break; }
      if (!(await getAttendee(x.id, u.id))) continue;
      await removeAttendee(x.id, u.id); removed++;
      if (x.endedAt) { x.count = Math.max(0, (x.count || 1) - 1); changed = true; }
    }
    if (changed) await store.set(key, list);
  }
  for (const k of ['clubprofile:', 'clubconsent:', 'clubticket:', 'clubmine:']) await store.set(k + u.id, null);
  return { removed, partial };
}

export default endpoint(async (p, u) => {
  const admin = store.isAdmin(u.username);
  const a = p.action || 'list';
  const now = Date.now();

  if (a === 'qr_app') {
    if (!admin) fail('forbidden');
    const short = text(p.short, 32);
    if (short && !/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(short)) fail('Короткое имя: латиница, цифры и _, 3-32 символа');
    await store.set('club:qrapp', short);
    return { short };
  }

  if (a === 'profile_get') {
    const stored = await store.get('clubprofile:' + u.id, null), consent = await currentConsent(u.id);
    return { profile: stored && stored.fio ? { fio: stored.fio, course: stored.course, faculty: stored.faculty } : null, consent: consent ? { at: consent.at, v: consent.v } : null, version: CONSENT_VERSION };
  }

  if (a === 'profile_delete') {
    return { ok: true, ...(await erase(u)) };
  }

  if (a === 'profile_set') {
    const profile = { ...cleanProfile(p), at: now };
    await requireConsent(u, p, now);
    await store.set('clubprofile:' + u.id, profile);
    const sid = text(p.session, 40);
    if (sid && /^[a-z0-9]+$/.test(sid)) {
      const old = await getAttendee(sid, u.id);
      if (old) await addAttendee(sid, { ...old, fio: profile.fio, course: profile.course, faculty: profile.faculty });
    }
    const consent = await currentConsent(u.id);
    return { profile, consent: { at: consent.at, v: consent.v } };
  }

  if (a === 'scan' || a === 'attend') {
    if (!(await allow(u.id, 'club-scan', 40, 600000))) fail('Слишком часто, повторите позже');
    const m = PARAM.exec(String(p.param || ''));
    if (!m) fail('QR-код не распознан');
    const sid = m[1], token = m[2];
    const ref = await store.get('clubsess:' + sid, null);
    if (!ref) fail('Занятие не найдено');
    const d = await loadClubs(u);
    const s = d.sections.find((x) => x.id === ref.s), c = s && s.clubs.find((x) => x.id === ref.c);
    if (!c) fail('Клуб недоступен');
    if (d.open === false && !(admin || isHead(c, u))) fail('Клуб недоступен');
    const list = await store.get(sessKey(s, c), []);
    const session = list.find((x) => x.id === sid);
    if (!session) fail('Занятие не найдено');
    const info = { club: { name: c.name }, session: { id: sid, title: session.title } };
    const mark = async (profile) => {
      const entry = { uid: u.id, fio: profile.fio, course: profile.course, faculty: profile.faculty, user: u.username ? '@' + u.username : '', at: Date.now() };
      await addAttendee(sid, entry);
      const mine = (await store.get('clubmine:' + u.id, [])).filter((x) => x.sid !== sid);
      mine.unshift({ sid, s: s.id, c: c.id, club: c.name, title: session.title, at: entry.at });
      await store.set('clubmine:' + u.id, mine.slice(0, 100));
    };
    const already = await getAttendee(sid, u.id);
    if (already) return { status: 'ok', already: true, ...info, profile: { fio: already.fio, course: already.course, faculty: already.faculty } };
    if (!live(session)) fail('Занятие уже завершено');
    if (a === 'scan') {
      const tokens = await store.get('clubqr:' + sid, []);
      if (!tokens.some((t) => t.r === token && t.exp > now)) fail('QR устарел. Отсканируйте код на экране ещё раз.');
      const profile = await store.get('clubprofile:' + u.id, null), consent = await currentConsent(u.id);
      const ready = !!(profile && profile.fio && profile.course && profile.faculty);
      if (ready && consent) { await mark(profile); return { status: 'ok', already: false, ...info, profile }; }
      await store.set('clubticket:' + u.id, { sid, exp: now + TICKET_TTL });
      return { status: 'need_profile', ...info, profile: ready ? { fio: profile.fio, course: profile.course, faculty: profile.faculty } : null, consented: !!consent };
    }
    const ticket = await store.get('clubticket:' + u.id, null);
    if (!ticket || ticket.sid !== sid || ticket.exp <= now) fail('Время ввода истекло. Отсканируйте QR ещё раз.');
    const profile = { ...cleanProfile(p), at: now };
    await requireConsent(u, p, now);
    await store.set('clubprofile:' + u.id, profile);
    await mark(profile);
    await store.set('clubticket:' + u.id, null);
    return { status: 'ok', already: false, ...info, profile };
  }

  const d = await loadClubs(u);
  const s = d.sections.find((x) => x.id === p.section), c = s && s.clubs.find((x) => x.id === p.club);
  if (!c) fail('Клуб не найден');
  const manages = admin || isHead(c, u);
  if (d.open === false && !manages) fail('Клуб недоступен');
  const key = sessKey(s, c);
  const list = await store.get(key, []);

  if (a === 'list') {
    if (!manages) {
      const ids = new Set(list.map((x) => x.id));
      const mine = (await store.get('clubmine:' + u.id, [])).filter((x) => x.s === s.id && x.c === c.id && ids.has(x.sid)).slice(0, LIST_LIMIT);
      const own = await store.get('clubprofile:' + u.id, null);
      return { canManage: false, mine, hasProfile: !!(own && own.fio && (await currentConsent(u.id))) };
    }
    const sessions = [];
    for (const x of list.slice(0, p.all ? MAX_SESSIONS : LIST_LIMIT)) sessions.push({ id: x.id, title: x.title, startedAt: x.startedAt, endedAt: x.endedAt || 0, by: x.by, live: live(x), count: x.endedAt ? x.count || 0 : await countAttendees(x.id) });
    return { canManage: true, total: list.length, sessions, ...(admin ? { qrApp: await store.get('club:qrapp', '') } : {}) };
  }

  if (!manages) fail('forbidden');

  if (a === 'start') {
    if (!(await allow(u.id, 'club-sess', 20, 3600000))) fail('Слишком часто, повторите позже');
    if (list.length >= MAX_SESSIONS) fail('Накопилось много занятий. Удалите старые.');
    for (const x of list) if (x.active) { x.active = false; x.endedAt = now; x.count = (await listAttendees(x.id)).length; await store.set('clubqr:' + x.id, null); }
    const sid = id();
    const title = text(p.title, 80).replace(/\s+/g, ' ') || 'Занятие ' + stamp(now);
    const session = { id: sid, title, startedAt: now, endedAt: 0, active: true, by: byName(u), count: 0 };
    list.unshift(session);
    await store.set('clubsess:' + sid, { s: s.id, c: c.id });
    await store.set(key, list);
    return { session: { id: sid, title, startedAt: now, endedAt: 0, by: session.by, live: true, count: 0 } };
  }

  const session = list.find((x) => x.id === p.session);
  if (!session) fail('Занятие не найдено');

  if (a === 'qr') {
    if (!live(session)) fail('Занятие завершено');
    const tokens = (await store.get('clubqr:' + session.id, [])).filter((t) => t.exp > now).slice(-3);
    const r = rnd(12);
    tokens.push({ r, exp: now + TOKEN_TTL });
    await store.set('clubqr:' + session.id, tokens);
    const param = 'q' + session.id + '-' + r, bot = await botName(), short = await store.get('club:qrapp', '');
    return { param, link: bot ? 'https://t.me/' + bot + (short ? '/' + short : '') + '?startapp=' + param : '', ttl: TOKEN_TTL, count: await countAttendees(session.id) };
  }
  if (a === 'session_get') {
    const attendees = await listAttendees(session.id);
    return { session: { id: session.id, title: session.title, startedAt: session.startedAt, endedAt: session.endedAt || 0, by: session.by, live: live(session), count: attendees.length }, attendees };
  }
  if (a === 'end') {
    session.active = false; session.endedAt = session.endedAt || now;
    session.count = (await listAttendees(session.id)).length;
    await store.set('clubqr:' + session.id, null);
    await store.set(key, list);
    return { ok: true, count: session.count };
  }
  if (a === 'remove_att') {
    const uid = Number(p.uid);
    if (!Number.isSafeInteger(uid)) fail('bad input');
    if (!(await getAttendee(session.id, uid))) return { ok: true };
    await removeAttendee(session.id, uid);
    await store.update('clubmine:' + uid, [], (mine) => (mine ? mine.filter((x) => x.sid !== session.id) : undefined));
    return { ok: true };
  }
  if (a === 'delete_session') {
    await store.set(key, list.filter((x) => x !== session));
    await purgeSession(session.id);
    return { ok: true };
  }
  fail('bad action');
});
