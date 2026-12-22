import * as store from './store.js';
import { loadSchedule, buildDay, dayText } from './schedule.js';
import { userLang } from './lang.js';
import { send } from './bot.js';
import { today, addDays } from './time.js';
import { NL } from './config.js';
import { Batch, record } from './dlv.js';
import { broadcast, drain, SEND_MS } from './outbox.js';

// Вечернее напоминание: расписание на завтра и домашние задания. У каждого пользователя своё время (remindAt, МСК).
// Рассылку запускает tickReminders: расписание платформы раз в минуту (tasks/tick.js, блок schedules в tgcloud.jsonc),
// а также запасные источники — GitHub Actions и раз в 5 минут открытое приложение (endpoints/tick.js).
// Платформа обрывает вызов примерно через 3 секунды («Wall timer exceeded»), поэтому тик сам останавливается раньше, а остальное уходит в следующий.
export const DEFAULT_AT = '20:00';
const TICK_MS = 45000;
const BUDGET_MS = 1900;
const GROUP = 4;
const MSK = 3 * 3600000;

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const nowMin = () => { const d = new Date(Date.now() + MSK); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const validAt = (t) => /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(t || ''));

export async function buildReminder(u, date, memo) {
  const sk = u.course + '_' + u.stream;
  // В memo лежит промис: одновременные напоминания одному потоку читают и разбирают расписание один раз
  if (!memo[sk]) memo[sk] = Promise.all([loadSchedule(u.course, u.stream), store.loadHw(u.course, u.stream)]).then(([s, hw]) => ({ events: s.events, ren: s.renames, hw }));
  const m = await memo[sk];
  const day = buildDay(m.events, date, userLang(u), {});
  const hwList = store.futureHw(m.hw, date).filter((x) => x.date === date);
  if (!day.items.length && !hwList.length) return '';
  let t = '🔔 Напоминание на завтра' + NL + NL + dayText(day);
  if (hwList.length) {
    t += NL + '📝 Домашние задания на завтра:' + NL + NL;
    for (const x of hwList) t += '📖 ' + (m.ren[x.subject] || x.subject) + ':' + NL + x.text + NL + NL;
  }
  return t.trim().slice(0, 4000);
}

const readyUsers = async () => (await store.allUsers()).filter(({ user: u }) => u.reminders && u.course && u.stream);
const skey = (x) => x.user.course + '_' + x.user.stream;

// Плановая рассылка: тем, у кого время уже наступило и сегодня ещё не отправляли. Работает до момента until, остальные уйдут в следующий тик.
// Отметка «уже отправлено» ставится перед самой отправкой и только если запись пользователя не изменилась: два одновременных тика не пришлют дважды.
// При временной ошибке (лимит, сбой сети) отметка снимается, и напоминание уйдёт при следующей проверке.
async function sendDue(until) {
  const day = today();
  const date = addDays(day, 1);
  const now = nowMin();
  const memo = {};
  const b = new Batch('Напоминание', {}, '');
  const due = (await readyUsers())
    .filter(({ user: u }) => u.remindSent !== day && now >= toMin(validAt(u.remindAt) ? u.remindAt : DEFAULT_AT))
    .sort((x, y) => skey(x).localeCompare(skey(y)));
  const one = async ({ id, raw, user: u }) => {
    let text = '';
    try { text = await buildReminder(u, date, memo); } catch (e) { return; }
    const marked = Object.assign({}, u, { remindSent: day });
    if (!(await store.swap('user:' + id, raw, marked)) || !text) return;
    try {
      await send(id, text);
      b.hit();
    } catch (e) {
      if (b.miss(id, e).retry) await store.swap('user:' + id, JSON.stringify(marked), u);
    }
  };
  for (let i = 0; i < due.length && Date.now() < until; i += GROUP) await Promise.allSettled(due.slice(i, i + GROUP).map(one));
  try { await record(b); } catch (e) {}
  return b.ok;
}

// Команда /remind_now: всем, у кого включены напоминания, независимо от времени. Одинаковые тексты собираются вместе и уходят через очередь.
export async function sendReminders() {
  const until = Date.now() + SEND_MS;
  const date = addDays(today(), 1);
  const memo = {};
  const byText = new Map();
  for (const { id, user: u } of await readyUsers()) {
    let text = '';
    try { text = await buildReminder(u, date, memo); } catch (e) {}
    if (!text) continue;
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text).push(id);
  }
  return broadcast({ kind: 'Напоминание', parts: [...byText].map(([text, ids]) => ({ ids, text })), until });
}

// Один тик: сначала немного из очереди рассылок, затем напоминания, затем снова очередь, если осталось время
export async function tickReminders() {
  const now = Date.now();
  const free = await store.update('remind:tick', { at: 0 }, (st) => (now - st.at < TICK_MS ? undefined : { at: now }));
  if (!free) return 0;
  let sent = (await drain(now + 700)).ok;
  sent += await sendDue(now + BUDGET_MS);
  return sent + (await drain(now + BUDGET_MS)).ok;
}
