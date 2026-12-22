import { allEntries } from './schedule.js';
import { listLog } from './dlv.js';

// Журнал рассылок для админа: записи с названием потока, новые сверху
export async function viewLog(limit = 20) {
  const [list, entries] = await Promise.all([listLog(), allEntries()]);
  const byKey = new Map(entries.map((e) => [e.course + '|' + e.key, e]));
  return list.slice(-limit).reverse().map((x) => {
    const e = byKey.get(x.course + '|' + x.stream);
    // Дольше 3 часов в очереди ничего не лежит: значит, вызов оборвался во время отправки
    const queued = Date.now() - x.t < 3 * 3600000 ? x.queued || 0 : 0;
    return {
      id: x.id, t: x.t, kind: x.kind,
      scope: x.course ? x.course + ' курс' + (e ? ' · ' + e.faculty + ', ' + e.direction + (e.stream ? ', ' + e.stream : '') : '') : 'все пользователи',
      expected: x.expected, ok: x.ok, failed: x.expected - x.ok - queued,
      reasons: x.reasons || {}, transient: Object.assign({}, x.transient, queued ? { 'Ждут отправки': queued } : {}),
      retry: x.retry.length, canRetry: !!(x.text && x.retry.length && !queued), auto: (!x.text && x.retry.length > 0) || queued > 0,
    };
  });
}
