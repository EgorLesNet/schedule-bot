import { api } from 'sdk';
import * as store from '../lib/store.js';
import { send } from '../lib/bot.js';
import { secure } from '../lib/auth.js';
import { sendReminders } from '../lib/remind.js';
import { allEntries, loadEvents } from '../lib/schedule.js';
import { syncExisting } from '../lib/hwsync.js';
import { inviteView } from '../lib/invite.js';
import { attachmentOf, addInbox } from '../lib/files.js';
import { createBackup, listBackups, restoreBackup, backupId } from '../lib/backup.js';
import { retryEntry } from '../lib/dlv.js';
import { broadcast } from '../lib/outbox.js';
import { viewLog } from '../lib/dlvview.js';
import { APP_URL, NL } from '../lib/config.js';

const DAY = 86400000;
const SHORT = 'Расписание ГАУГН в приложении: пары, ДЗ, календарь. Откройте кнопкой внизу.';
const LONG = 'Расписание ГАУГН в удобном приложении: неделя и день, поиск по предметам и преподавателям, домашние задания, заметки, ссылки на онлайн-пары и календарь. Нажмите «Старт» и откройте приложение. Уведомления об отменах и переносах пар приходят в этот чат. Быстрое расписание в любом чате: напишите имя бота и выберите «Сегодня» или «Неделя».';
const ADMIN_HELP = [
  'Расписание, ДЗ и настройки — в приложении. В чате доступны:',
  '/alerts - уведомления об изменениях расписания (вкл/выкл)',
  '/myid - ваш Telegram id',
  '', 'Админ:', '/stats - статистика', '/announce текст - рассылка всем', '/assistant add @user, /assistant del @user, /assistants',
  '/refresh - перечитать расписание из GitHub, не дожидаясь часа',
  '/deliveries - журнал рассылок, /retry id - повторить отправку',
  '/backup - создать копию базы, /backups - список (хранятся 2 суток), /restore id - восстановить',
  '/remind_now, /synchw', '/setmenu - кнопка приложения, описание бота и список команд',
].join(NL);

const stamp = (ts) => {
  const d = new Date(ts + 3 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
};

export default async function (message) {
  if (!message.from || message.chat.type !== 'private') return;
  // Файл любого формата: запоминаем во «входящих», в ДЗ его прикрепляют в приложении
  const att = attachmentOf(message);
  if (att) {
    await store.touch(message.from.id);
    const first = await addInbox(message.from.id, att);
    if (!first) return;
    return send(message.chat.id, '📎 Файл получен: ' + att.name + NL + 'Откройте приложение, вкладку «ДЗ», и отметьте его при составлении задания. Файлы ждут там 7 дней.' + (att.kind === 'photo' ? NL + 'Совет: чтобы не терять качество, отправляйте фото как файл.' : ''));
  }
  if (!message.text) return;
  const chat = message.chat.id;
  // Ник проверяется вместе с id: если с таким ником пишет чужой аккаунт, права не даются
  const uname = (await secure(message.from)).username || '';
  const text = message.text.trim();
  const sp = text.indexOf(' ');
  const cmd = (sp < 0 ? text : text.slice(0, sp)).split('@')[0].toLowerCase();
  const arg = sp < 0 ? '' : text.slice(sp + 1).trim();
  const user = await store.touch(message.from.id);
  const deny = () => send(chat, '❌ Нет прав для этой команды');
  const invite = async () => { const v = await inviteView(); return send(chat, v.text, v.markup); };

  switch (cmd) {
    case '/myid':
      return send(chat, '🆔 Ваш Telegram id: ' + message.from.id);
    case '/alerts': {
      const u2 = await store.saveUser(message.from.id, { alerts: user.alerts === false });
      return send(chat, u2.alerts === false ? '🔕 Уведомления об изменениях расписания выключены' : '🔔 Уведомления об изменениях расписания включены');
    }
    case '/help':
      return store.isAdmin(uname) ? send(chat, ADMIN_HELP) : invite();
    case '/deliveries': {
      if (!store.isAdmin(uname)) return deny();
      const list = await viewLog(8);
      if (!list.length) return send(chat, 'Журнал рассылок пока пуст.');
      const lines = list.map((x) => {
        const bad = Object.entries(x.reasons).map(([k, n]) => k + ': ' + n).concat(Object.entries(x.transient).map(([k, n]) => k + ': ' + n + ' (временно)'));
        return stamp(x.t) + ' · ' + x.kind + ' · ' + x.scope + NL + '✅ ' + x.ok + ' из ' + x.expected + (x.failed ? ' · ❌ ' + x.failed : '') + (bad.length ? NL + '   ' + bad.join('; ') : '') + (x.canRetry ? NL + '   Повторить: /retry ' + x.id : x.auto ? NL + '   Повтор выполняется автоматически' : '');
      });
      return send(chat, ('📨 Последние рассылки:' + NL + NL + lines.join(NL + NL)).slice(0, 4000));
    }
    case '/retry': {
      if (!store.isAdmin(uname)) return deny();
      if (!arg) return send(chat, 'Формат: /retry id (список — /deliveries)');
      try {
        const r = await retryEntry(arg.trim());
        return send(chat, '🔁 Повтор: доставлено ' + r.ok + ', осталось с ошибкой ' + r.left);
      } catch (e) {
        return send(chat, '❌ ' + ((e && e.message) || e));
      }
    }
    case '/backup': {
      if (!store.isAdmin(uname)) return deny();
      const r = await createBackup('manual');
      return send(chat, '💾 Копия создана: ' + r.id + NL + 'Ключей: ' + r.keys + ', размер ≈ ' + Math.ceil(r.bytes / 1024) + ' КБ' + (r.pruned ? NL + 'Удалено старых (старше 2 суток): ' + r.pruned : ''));
    }
    case '/backups': {
      if (!store.isAdmin(uname)) return deny();
      const list = await listBackups();
      if (!list.length) return send(chat, 'Копий пока нет. Создайте командой /backup.');
      const lines = list.slice().reverse().map((b) => backupId(b.ts) + ' · ' + stamp(b.ts) + ' МСК · ' + b.keys + ' ключей · ' + Math.ceil(b.bytes / 1024) + ' КБ · ' + b.label);
      return send(chat, '💾 Копии (хранятся 2 суток):' + NL + lines.join(NL) + NL + NL + 'Восстановить: /restore id');
    }
    case '/restore': {
      if (!store.isAdmin(uname)) return deny();
      const parts = arg.split(' ').filter(Boolean);
      const id = parts[0];
      const b = id ? (await listBackups()).find((x) => backupId(x.ts) === id) : null;
      if (!b) return send(chat, 'Формат: /restore id (список — /backups)');
      if (parts[1] !== 'yes') {
        return send(chat, '⚠️ Будут перезаписаны значения из копии ' + id + ' от ' + stamp(b.ts) + ' МСК (' + b.keys + ' ключей). Данные, появившиеся после неё, останутся. Перед этим автоматически создаётся ещё одна копия.' + NL + 'Подтвердите: /restore ' + id + ' yes');
      }
      try {
        const r = await restoreBackup(b.ts);
        return send(chat, '✅ Восстановлено ключей: ' + r.restored);
      } catch (e) {
        return send(chat, '❌ Не удалось восстановить: ' + ((e && e.message) || e));
      }
    }
    case '/refresh': {
      if (!store.isAdmin(uname)) return deny();
      // Список файлов перечитываем сразу, затем сами файлы по 4 одновременно (с рассылкой уведомлений об изменениях); что не успели — при повторе команды
      const until = Date.now() + 1500;
      const before = (await allEntries()).length;
      const list = await allEntries(true);
      const cached = await store.getMany(list.map((e) => 'cache:ics:' + e.file), 10);
      const old = list.filter((e) => { const c = cached('cache:ics:' + e.file); return !c || Date.now() - c.at >= 120000; });
      let done = list.length - old.length;
      for (let i = 0; i < old.length && Date.now() < until; i += 4) {
        const res = await Promise.allSettled(old.slice(i, i + 4).map((e) => loadEvents(e.course, e.key, true)));
        done += res.filter((r) => r.status === 'fulfilled').length;
      }
      return send(chat, '🔄 Расписание обновлено' + NL + 'Файлов в списке: ' + list.length + ' (было в кэше: ' + before + ')' + NL + 'Перечитано: ' + done + ' из ' + list.length + (done < list.length ? NL + 'Не все успели, повторите /refresh.' : ''));
    }
    case '/synchw': {
      if (!store.isAdmin(uname)) return deny();
      if (!user.course) return send(chat, 'Сначала выберите расписание в приложении.');
      const r = await syncExisting(user.course);
      return send(chat, '🔄 Синхронизация ДЗ: скопировано ' + r.copied + ', расхождений (не тронуты) ' + r.conflicts);
    }
    case '/assistant': {
      if (!store.isAdmin(uname)) return deny();
      const p = arg.split(' ');
      const name = (p[1] || '').split('@').join('').toLowerCase();
      if (!name || (p[0] !== 'add' && p[0] !== 'del')) return send(chat, 'Формат: /assistant add @user или /assistant del @user');
      if (!/^[a-z][a-z0-9_]{2,31}$/.test(name)) return send(chat, 'Некорректный ник: латиница, цифры и _, от 3 до 32 символов');
      let list = [];
      await store.update('assistants', [], (l) => {
        list = l.filter((x) => x !== name);
        if (p[0] === 'add') list.push(name);
        return list;
      });
      if (p[0] === 'del') {
        await store.update('roles', {}, (r) => { delete r[name]; return r; });
        await store.update('idbind', {}, (b) => { delete b[name]; return b; });
      }
      return send(chat, '✅ Ассистенты: ' + (list.join(', ') || 'нет'));
    }
    case '/assistants': {
      if (!store.isAdmin(uname)) return deny();
      const list = await store.get('assistants', []);
      const roles = await store.get('roles', {});
      return send(chat, 'Ассистенты: ' + (list.map((n) => '@' + n + (roles[n] && roles[n].length ? ' (ограничен)' : '')).join(', ') || 'нет'));
    }
    case '/announce': {
      if (!store.isAdmin(uname)) return deny();
      if (!arg) return send(chat, 'Формат: /announce текст');
      const body = '📢 Объявление от администратора:' + NL + NL + arg;
      const r = await broadcast({ kind: 'Объявление админа', parts: [{ ids: await store.get('users', []), text: body }] });
      return send(chat, '✅ Отправлено: ' + r.sent + ', не доставлено: ' + r.failed + (r.queued ? NL + '⏳ В очереди: ' + r.queued + ', уйдут автоматически. Итог: /deliveries' : r.failed ? NL + 'Причины и повтор: /deliveries' : ''));
    }
    case '/stats': {
      if (!store.isAdmin(uname)) return deny();
      const users = await store.allUsers();
      const entries = await allEntries();
      const byKey = new Map(entries.map((e) => [e.course + '|' + e.key, e]));
      const now = Date.now();
      const tree = {};
      const total = {};
      let none = 0, lost = 0, rem = 0, d1 = 0, d7 = 0, d30 = 0, fresh = 0, unknown = 0;
      for (const { user: u } of users) {
        if (u.reminders) rem++;
        const age = u.seen ? now - u.seen : Infinity;
        if (!u.seen) unknown++;
        if (age < DAY) d1++;
        if (age < 7 * DAY) d7++;
        if (age < 30 * DAY) d30++;
        if (u.since && now - u.since < 7 * DAY) fresh++;
        if (!u.course || !u.stream) { none++; continue; }
        const e = byKey.get(u.course + '|' + u.stream);
        if (!e) { lost++; continue; }
        const f = tree[e.faculty] || (tree[e.faculty] = { total: 0, active: 0, courses: {} });
        f.total++;
        if (age < 7 * DAY) f.active++;
        f.courses[u.course] = (f.courses[u.course] || 0) + 1;
        total[u.course] = (total[u.course] || 0) + 1;
      }
      const lines = ['📊 Пользователей: ' + users.length, '📈 Заходили: за 24 ч — ' + d1 + ', за 7 дн. — ' + d7 + ', за 30 дн. — ' + d30];
      if (fresh) lines.push('🆕 Новых за 7 дней: ' + fresh);
      if (unknown) lines.push('Нет данных об активности: ' + unknown + ' (появятся после следующего захода)');
      lines.push('');
      const names = Object.keys(tree).sort((a, b) => tree[b].total - tree[a].total || a.localeCompare(b, 'ru'));
      for (const n of names) {
        lines.push('🏛 ' + n + ': ' + tree[n].total + ' (активны за 7 дн.: ' + tree[n].active + ')');
        for (const c of Object.keys(tree[n].courses).sort((a, b) => Number(a) - Number(b))) lines.push('   ' + c + ' курс: ' + tree[n].courses[c]);
      }
      const courses = Object.keys(total).sort((a, b) => Number(a) - Number(b));
      if (courses.length) lines.push('', 'По курсам (всего): ' + courses.map((c) => c + ' курс: ' + total[c]).join(', '));
      if (none) lines.push('', 'Не выбрали расписание: ' + none);
      if (lost) lines.push((none ? '' : ''), 'Расписание больше не найдено: ' + lost);
      lines.push('', 'Напоминания включены: ' + rem);
      return send(chat, lines.filter((l, i) => !(l === '' && lines[i - 1] === '')).join(NL));
    }
    case '/remind_now':
      if (!store.isAdmin(uname)) return deny();
      {
        const r = await sendReminders();
        return send(chat, '🔔 Разослано напоминаний: ' + r.sent + (r.queued ? NL + '⏳ В очереди: ' + r.queued + ', уйдут автоматически' : ''));
      }
    case '/setmenu': {
      if (!store.isAdmin(uname)) return deny();
      const res = [];
      const step = async (title, fn) => {
        try { await fn(); res.push('✅ ' + title); } catch (e) { res.push('❌ ' + title + ': ' + ((e && e.message) || e)); }
      };
      await step('Кнопка меню', () => api.setChatMenuButton({ menu_button: { type: 'web_app', text: '📱 Расписание', web_app: { url: APP_URL } } }));
      await step('Краткое описание', () => api.setMyShortDescription({ short_description: SHORT }));
      await step('Полное описание', () => api.setMyDescription({ description: LONG }));
      await step('Список команд', () => api.setMyCommands({ commands: [{ command: 'alerts', description: 'Уведомления об изменениях расписания' }] }));
      return send(chat, res.join(NL));
    }
    default:
      return invite();
  }
}
