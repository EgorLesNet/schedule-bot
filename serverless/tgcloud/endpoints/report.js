import { EndpointError } from 'sdk';
import * as store from '../lib/store.js';
import { canEdit } from '../lib/roles.js';
import { send } from '../lib/bot.js';
import { notifyAssistants } from '../lib/notify.js';
import { endpoint } from '../lib/auth.js';
import { allow } from '../lib/limit.js';
import { NL } from '../lib/config.js';

// Сообщения об ошибках в парах: студент пишет, ассистенты потока получают заявку и могут отметить «исправлено» или отклонить
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME = /^[0-9]{2}:[0-9]{2}$/;
const rkey = (c, s) => 'reports:' + c + '_' + s;
const dm = (d) => d.slice(8) + '.' + d.slice(5, 7);

export default endpoint(async (input, u) => {
  const user = await store.getUser(u.id);
  if (!user.course || !user.stream) throw new EndpointError('no course');
  const { course, stream } = user;
  const k = rkey(course, stream);
  let list = await store.get(k, []);
  const assistant = await canEdit(u.username, user);
  const a = input.action;

  if (a === 'add') {
    const date = String(input.date || '');
    const start = String(input.start || '');
    const summary = String(input.summary || '').trim().slice(0, 100);
    const text = String(input.text || '').trim().slice(0, 500);
    if (!DATE.test(date) || !TIME.test(start) || !summary || !text) throw new EndpointError('bad input');
    if (list.filter((r) => r.uid === u.id).length >= 3) throw new EndpointError('Уже есть 3 неразобранных сообщения, дождитесь ответа');
    if (list.length >= 50) throw new EndpointError('queue full');
    const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    const row = { id, uid: u.id, uname: u.username || '', date, start, summary, text, at: Date.now() };
    if (!(await allow(u.id, 'report-add', 10, 3600000))) throw new EndpointError('Слишком часто, попробуйте позже');
    await store.update(k, [], (l) => (list = l.concat([row])));
    await notifyAssistants(course, stream, '⚠️ Сообщение об ошибке в расписании: ' + summary + ', ' + dm(date) + ' ' + start + NL + text.slice(0, 300) + NL + 'Откройте вкладку «ДЗ» в приложении.', u.id);
  } else if (a === 'resolve') {
    if (!assistant) throw new EndpointError('forbidden');
    let r = null;
    await store.update(k, [], (l) => {
      r = l.find((x) => x.id === input.id) || null;
      list = l.filter((x) => x !== r);
      return r ? list : undefined;
    });
    if (r) {
      const msg = input.ok === false
        ? 'ℹ️ Мы проверили ваше сообщение по паре «' + r.summary + '» (' + dm(r.date) + '): изменений не требуется.'
        : '✅ Спасибо! Ошибку в расписании («' + r.summary + '», ' + dm(r.date) + ') исправили.';
      try { await send(r.uid, msg); } catch (e) {}
    }
  }

  return { pending: assistant ? list.map(({ uid, ...r }) => r) : [], mine: list.filter((r) => r.uid === u.id).length };
});
