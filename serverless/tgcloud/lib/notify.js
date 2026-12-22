import * as store from './store.js';
import { canEdit } from './roles.js';
import { broadcast, SEND_MS } from './outbox.js';

// Рассылка потоку: всем, кто не отключил уведомления (по умолчанию включены).
// flag — поле настройки пользователя: 'alerts' (изменения расписания), 'hwAlerts' (новое ДЗ). exceptId — id или массив id, кому не слать.
// Возвращает, сколько доставлено сразу; остальное уходит из очереди (lib/outbox.js). Итог попадает в журнал рассылок.
export async function notifyStream(course, stream, text, exceptId, flag = 'alerts', budget = SEND_MS) {
  return notifyStreams(course, [stream], text, exceptId, flag, budget);
}

// Один текст нескольким потокам курса: пользователи читаются один раз, время на отправку общее
export async function notifyStreams(course, streams, text, exceptId, flag = 'alerts', budget = SEND_MS) {
  const until = Date.now() + budget;
  const skip = Array.isArray(exceptId) ? exceptId : [exceptId];
  const users = await store.allUsers();
  let sent = 0;
  for (const stream of new Set(streams)) {
    const ids = users.filter(({ id, user: u }) => !skip.includes(id) && u[flag] !== false && u.course === course && u.stream === stream).map((x) => x.id);
    try {
      const r = await broadcast({ kind: flag === 'hwAlerts' ? 'Новое ДЗ' : 'Изменения расписания', scope: { course, stream }, parts: [{ ids, text }], until });
      sent += r.sent;
    } catch (e) {}
  }
  return sent;
}

// Сообщение ассистентам и админу, у которых выбран этот поток (без записи в журнал)
export async function notifyAssistants(course, stream, text, exceptId) {
  const ids = [];
  for (const { id, user: u } of await store.allUsers()) {
    if (id === exceptId || u.course !== course || u.stream !== stream || !u.username) continue;
    try { if (await canEdit(u.username, u)) ids.push(id); } catch (e) {}
  }
  await broadcast({ kind: 'Ассистентам', parts: [{ ids, text }], log: false });
}
