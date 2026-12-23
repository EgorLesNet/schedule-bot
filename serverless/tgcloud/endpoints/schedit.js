import { EndpointError } from 'sdk';
import * as store from '../lib/store.js';
import { loadEvents, toOriginal } from '../lib/schedule.js';
import { planShift, planToken, planRows } from '../lib/shiftplan.js';
import { endpoint } from '../lib/auth.js';
import { canEdit } from '../lib/roles.js';
import { notifyStream } from '../lib/notify.js';
import { today } from '../lib/time.js';
import { NL } from '../lib/config.js';

const D = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const T = /^[0-9]{2}:[0-9]{2}$/;
const bad = () => new EndpointError('bad input');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Имя предмета и ключ пары: ограничены по длине, служебные имена объекта не принимаются
const okName = (s, max = 300) => s.length <= max && !['__proto__', 'constructor', 'prototype'].includes(s);
const cut = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const dm = (d) => d.slice(8) + '.' + d.slice(5, 7);
const LOG_MAX = 200;
const LOG_SHOW = 50;
const MAX_SHIFT_LESSONS = 80;
const who = (u) => (u.username ? '@' + u.username : ([u.first_name, u.last_name].filter(Boolean).join(' ') || 'id' + u.id));
const LUNCH = /обед|перерыв/i;
const ROOM_RE = /(Аудитория|Room|Auditorium)\s*:[^\n]*/i;
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const shiftLabel = (m) => {
  const a = Math.abs(m);
  const h = Math.floor(a / 60);
  const r = a % 60;
  return (m > 0 ? '+' : '−') + (h ? h + ' ч' : '') + (h && r ? ' ' : '') + (r ? r + ' мин' : '');
};
const lessons = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'пара' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'пары' : 'пар');

// Снимает перенос: удаляет запись об отмене и новую пару, на которую она указывала
function undoOne(se, date, ev) {
  if (!has(se, date) || !has(se[date], ev)) return false;
  const ed = se[date][ev];
  if (ed && ed.moved_to) {
    const i = ed.moved_to.indexOf('|');
    const d2 = ed.moved_to.slice(0, i);
    const k2 = ed.moved_to.slice(i + 1);
    if (has(se, d2)) { delete se[d2][k2]; if (!Object.keys(se[d2]).length) delete se[d2]; }
  }
  if (se[date]) { delete se[date][ev]; if (!Object.keys(se[date]).length) delete se[date]; }
  return !!ed;
}

// Строка «Аудитория: …» в описании пары: заменить, добавить или убрать (пустое значение)
function withRoom(desc, r) {
  const text = String(desc || '');
  if (ROOM_RE.test(text)) return r ? text.replace(ROOM_RE, 'Аудитория: ' + r) : text.replace(ROOM_RE, '').replace(/\n{2,}/g, NL).trim();
  return r ? (text ? text + NL : '') + 'Аудитория: ' + r : text;
}

// Пара и пары того же предмета подряд с ней в этот день: между ними нет других пар (обед не в счёт), перерыв не больше 30 минут
function chainOf(all, ev) {
  const day = all.filter((e) => e.date === ev.date && !LUNCH.test(e.summary)).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const at = day.indexOf(ev);
  if (at < 0) return [ev];
  let lo = at;
  let hi = at;
  while (lo > 0 && day[lo - 1].summary === ev.summary && mins(day[lo].start) - mins(day[lo - 1].end) <= 30) lo--;
  while (hi < day.length - 1 && day[hi + 1].summary === ev.summary && mins(day[hi + 1].start) - mins(day[hi].end) <= 30) hi++;
  return day.slice(lo, hi + 1);
}

// Меняет аудиторию одной пары в правках потока (se); возвращает true, если что-то поменялось
function applyRoom(se, ev, room) {
  const key = ev.original + '[' + ev.start + ']';
  const dayEd = se[ev.date] || (se[ev.date] = {});
  const ed = dayEd[key];
  let ch = true;
  if (ed && ed.new) {
    const nd = withRoom(ed.new_desc, room);
    ch = nd !== String(ed.new_desc || '');
    ed.new_desc = nd;
  } else if (room) {
    const m = ROOM_RE.exec(ev.desc || '');
    const cur = m ? m[0].replace(/^[^:]*:\s*/, '').trim() : '';
    if (ed && ed.room === room) ch = false;
    else if (!ed && cur === room) ch = false;
    else dayEd[key] = Object.assign({}, ed || {}, { new_desc: withRoom(ev.desc, room), room });
  } else if (ed && ed.room !== undefined) {
    delete dayEd[key];
  } else {
    ch = false;
  }
  if (!Object.keys(dayEd).length) delete se[ev.date];
  return ch;
}

export default endpoint(async (input, u) => {
  const user = await store.getUser(u.id);
  if (!(await canEdit(u.username, user))) throw new EndpointError('forbidden');
  if (!user.course) throw new EndpointError('no course');
  const sk = user.course + '_' + user.stream;
  const base = await store.getRaw(['edits', 'renames']);
  const parse = (k) => { try { return JSON.parse(base.get(k)) || {}; } catch (e) { return {}; } };
  const edits = parse('edits');
  const ren = parse('renames');
  const before = [JSON.stringify(edits[sk] || {}), JSON.stringify(ren[sk] || {})];
  const se = edits[sk] || {};
  const sr = ren[sk] || {};
  const a = input.action;
  const orig = String(input.original || '').trim();
  const date = String(input.date || '');
  const start = String(input.start || '');
  const evKey = orig + '[' + start + ']';
  if (!okName(orig)) throw bad();
  let changed = true;
  let roomCount = 0;
  let note = '';
  let logText = '';

  if (a === 'cancel' || a === 'move') {
    if (!orig || !D.test(date) || !T.test(start)) throw bad();
    se[date] = se[date] || {};
    const title = cut(input.summary || orig, 300) || orig;
    if (!okName(title)) throw bad();
    if (a === 'cancel') {
      se[date][evKey] = { deleted: true };
      note = '❌ Пара отменена: ' + title + NL + dm(date) + ' в ' + start;
      logText = '❌ Отмена: ' + title + ', ' + dm(date) + ' ' + start;
    } else {
      const nd = String(input.newDate || '');
      const ns = String(input.newStart || '');
      const ne = String(input.newEnd || '');
      if (!D.test(nd) || !T.test(ns) || !T.test(ne)) throw bad();
      const teacher = cut(input.teacher, 200);
      const place = cut(input.room, 100);
      const desc = [teacher ? 'Преподаватель: ' + teacher : '', place ? 'Аудитория: ' + place : ''].filter(Boolean).join(NL);
      const nk = title + '[' + ns + ']';
      se[nd] = se[nd] || {};
      se[nd][nk] = { new: true, new_summary: title, new_desc: desc, start_time: ns, end_time: ne };
      se[date][evKey] = { deleted: true, moved_to: nd + '|' + nk };
      note = '↪️ Пара перенесена: ' + title + NL + 'Было: ' + dm(date) + ' ' + start + NL + 'Стало: ' + dm(nd) + ' ' + ns + '–' + ne;
      logText = '↪️ Перенос: ' + title + ', ' + dm(date) + ' ' + start + ' → ' + dm(nd) + ' ' + ns + '–' + ne;
    }
  } else if (a === 'shift') {
    // Сдвиг всех пар предмета на N минут (в тот же день); scope 'all' — все будущие, иначе начиная с даты пары.
    // preview:true — только таблица «было → станет» без изменений; применение блокируется жёсткими проблемами,
    // пересечения с другими парами требуют allowOverlap, при несовпадении token с предпросмотром — ошибка.
    const mins2 = Number(input.minutes);
    const subj = String(input.summary || '').trim();
    if (!Number.isInteger(mins2) || mins2 === 0 || Math.abs(mins2) > 360 || !subj || !D.test(date)) throw bad();
    const from = input.scope === 'all' ? today() : date;
    const all = await loadEvents(user.course, user.stream);
    const { plan } = planShift(all, se, subj, mins2, from);
    if (!plan.length) throw new EndpointError('Пар этого предмета не найдено');
    if (plan.length > MAX_SHIFT_LESSONS) throw new EndpointError('Слишком много пар за раз, выберите «Начиная с этой даты»');
    const token = planToken(plan);
    if (input.preview) {
      return { token, count: plan.length, hard: plan.some((p) => p.problems.length), overlaps: plan.some((p) => p.warns.length), rows: planRows(plan) };
    }
    const blocked = plan.find((p) => p.problems.length);
    if (blocked) throw new EndpointError(dm(blocked.e.date) + ': ' + blocked.problems[0]);
    if (input.token && input.token !== token) throw new EndpointError('Расписание изменилось, сделайте предпросмотр заново');
    if (plan.some((p) => p.warns.length) && !input.allowOverlap) throw new EndpointError('Есть пересечения с другими парами: подтвердите их в предпросмотре');
    for (const p of plan) {
      const d = p.e.date;
      if (p.inPlace) {
        delete se[d][p.oldKey];
        se[d][p.nk] = Object.assign({}, p.existing, { start_time: p.ns, end_time: p.ne });
        for (const m of Object.values(se)) for (const rec of Object.values(m)) if (rec.moved_to === d + '|' + p.oldKey) rec.moved_to = d + '|' + p.nk;
      } else {
        se[d] = se[d] || {};
        se[d][p.oldKey] = { deleted: true, moved_to: d + '|' + p.nk };
        se[d][p.nk] = { new: true, new_summary: subj, new_desc: p.e.desc || '', start_time: p.ns, end_time: p.ne };
      }
    }
    const first = plan[0];
    note = '⏱ Время пар сдвинуто (' + shiftLabel(mins2) + '): ' + subj + NL + plan.length + ' ' + lessons(plan.length) + ', начиная с ' + dm(first.e.date) + NL + 'Например: ' + dm(first.e.date) + ' ' + first.e.start + ' → ' + first.ns;
    logText = '⏱ Сдвиг ' + shiftLabel(mins2) + ': ' + subj + ', ' + plan.length + ' ' + lessons(plan.length) + ' с ' + dm(first.e.date);
  } else if (a === 'unshift') {
    // Снимает все переносы пар предмета (в том числе одиночные) от даты или от сегодня
    const subj = String(input.summary || '').trim();
    if (!subj) throw bad();
    const from = input.scope === 'all' || !D.test(date) ? today() : date;
    const original = await toOriginal(user.course, user.stream, subj);
    const todo = [];
    for (const d of Object.keys(se)) {
      if (d < from) continue;
      for (const [key, ed] of Object.entries(se[d])) {
        if (ed.moved_to && (key.startsWith(original + '[') || key.startsWith(subj + '['))) todo.push([d, key]);
      }
    }
    if (!todo.length) throw new EndpointError('Переносов этого предмета нет');
    for (const [d, key] of todo) undoOne(se, d, key);
    note = '↩️ Вернули исходное время пар: ' + subj + NL + todo.length + ' ' + lessons(todo.length);
    logText = '↩️ Возврат времени: ' + subj + ', ' + todo.length + ' ' + lessons(todo.length);
  } else if (a === 'undo') {
    const ev = String(input.ev || '');
    if (!D.test(date) || !ev || !okName(ev, 400)) throw bad();
    if (undoOne(se, date, ev)) logText = '↩️ Возврат: ' + ev.split('[')[0] + ', ' + dm(date);
  } else if (a === 'rename') {
    if (!orig) throw bad();
    const to = String(input.to || '').trim().slice(0, 100);
    if (to && to !== orig) {
      sr[orig] = to;
      note = '✏️ Предмет переименован: ' + orig + ' → ' + to;
      logText = '✏️ Переименование: ' + orig + ' → ' + to;
    } else {
      if (sr[orig]) logText = '✏️ Сброс названия: ' + orig;
      delete sr[orig];
    }
  } else if (a === 'room') {
    // Аудитория (для старост). scope 'one' — эта пара и пары того же предмета подряд с ней; scope 'all' — все пары предмета начиная с сегодняшнего дня.
    // Аудитория записывается строкой «Аудитория: …» в описание пары; пустое значение возвращает исходную аудиторию из расписания.
    const subj = String(input.summary || '').trim();
    if (!subj || !D.test(date) || !T.test(start)) throw bad();
    const room = String(input.room || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const all = await loadEvents(user.course, user.stream);
    const ev0 = all.find((e) => e.date === date && e.start === start && e.summary === subj);
    if (!ev0) throw new EndpointError('Пара не найдена');
    const whole = input.scope === 'all';
    const targets = whole ? all.filter((e) => e.summary === subj && (e.date >= today() || e === ev0)) : chainOf(all, ev0);
    targets.sort((x, y) => x.date.localeCompare(y.date) || x.start.localeCompare(y.start));
    if (targets.length > MAX_SHIFT_LESSONS) throw new EndpointError('Слишком много пар за раз');
    const seen = new Set();
    for (const e of targets) {
      const id = e.date + '|' + e.original + '[' + e.start + ']';
      if (seen.has(id)) continue;
      seen.add(id);
      if (applyRoom(se, e, room)) roomCount++;
    }
    if (!roomCount) {
      changed = false;
    } else {
      const times = [...new Set(targets.map((e) => e.start))].join(', ');
      const where = whole
        ? 'Все пары предмета: ' + roomCount + ' ' + lessons(roomCount) + ', начиная с ' + dm(targets[0].date)
        : dm(date) + ' ' + times;
      note = '🏫 Изменена аудитория: ' + subj + NL + where + NL + (room ? 'Аудитория: ' + room : 'Аудитория: как в исходном расписании');
      logText = '🏫 Аудитория: ' + subj + ', ' + (whole ? 'все пары (' + roomCount + ')' : dm(date) + ' ' + times) + ' → ' + (room || 'исходная');
    }
  } else {
    changed = false;
  }

  const lk = 'editlog:' + sk;
  let lg = await store.get(lk, []);
  if (changed) {
    edits[sk] = se;
    ren[sk] = sr;
    // Пишем только то, что изменили, и только если базу не поменял параллельный запрос: чужие правки не затираются
    const clash = () => new EndpointError('Расписание только что изменил кто-то ещё. Повторите действие.');
    if (JSON.stringify(se) !== before[0] && !(await store.swap('edits', base.get('edits'), edits))) throw clash();
    if (JSON.stringify(sr) !== before[1] && !(await store.swap('renames', base.get('renames'), ren))) throw clash();
    if (logText) {
      const row = { t: Date.now(), by: who(u), text: logText.slice(0, 700) };
      await store.update(lk, [], (l) => (lg = l.concat([row]).slice(-LOG_MAX)));
    }
  }

  if (note) {
    try { await notifyStream(user.course, user.stream, note, u.id); } catch (e) {}
  }

  const list = [];
  for (const [d, m] of Object.entries(se)) {
    for (const [ev, ed] of Object.entries(m)) {
      if (ed.new) continue;
      let info = '';
      if (ed.moved_to) {
        const dd = ed.moved_to.split('|')[0];
        const tm = (ed.moved_to.split('[')[1] || '').split(']')[0];
        info = dd + ' ' + tm;
      }
      list.push({ date: d, ev, kind: ed.moved_to ? 'move' : ed.deleted ? 'cancel' : 'edit', info });
    }
  }
  list.sort((x, y) => x.date.localeCompare(y.date));
  return { edits: list, renames: Object.entries(sr).map(([from, to]) => ({ from, to })), log: lg.slice(-LOG_SHOW).reverse(), roomCount };
});
