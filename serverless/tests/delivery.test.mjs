import test from 'node:test';
import assert from 'node:assert/strict';

// Нужен Node 22.15+ (node:sqlite и module.registerHooks); на более старых версиях тесты пропускаются.
const [maj, min] = process.versions.node.split('.').map(Number);
const skip = maj > 22 || (maj === 22 && min >= 15) ? false : 'нужен Node 22.15+';
let P, put, read, reset, notify, remind, outbox, dlv, club, store, message;
if (!skip) {
  ({ P, put, read, reset } = await import('./helpers/platform.mjs'));
  notify = await import('../tgcloud/lib/notify.js');
  remind = await import('../tgcloud/lib/remind.js');
  outbox = await import('../tgcloud/lib/outbox.js');
  dlv = await import('../tgcloud/lib/dlv.js');
  club = await import('../tgcloud/lib/clubnotify.js');
  store = await import('../tgcloud/lib/store.js');
  message = (await import('../tgcloud/handlers/message.js')).default;
}
const pad = (n) => String(n).padStart(2, '0');
const tomorrow = () => new Date(Date.now() + 27 * 3600000).toISOString().slice(0, 10);
function seed(n) {
  reset();
  put('cache:schedules4', { at: Date.now(), data: { 1: [{ key: 's', file: 'docs/x.ics', course: '1', faculty: 'Ф', direction: 'Н', stream: '', name: 'Н' }] } });
  const d = tomorrow().replaceAll('-', '');
  put('cache:ics:docs/x.ics', { at: Date.now(), text: `BEGIN:VEVENT\nDTSTART:${d}T100000\nDTEND:${d}T113000\nSUMMARY:Право\nEND:VEVENT\n` });
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  for (const i of ids) put('user:' + i, { course: '1', stream: 's', reminders: true, remindAt: '00:00', note: 'x' + pad(i) });
  put('users', ids);
}
const recipients = () => P.sent.map((m) => m.chat_id).sort((a, b) => a - b);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const unlock = () => put('remind:tick', { at: 0 });

test('большая рассылка укладывается во время, остаток досылает тик, без повторов', { skip }, async () => {
  seed(150);
  for (const i of range(1, 150)) put('user:' + i, { course: '1', stream: 's' });
  P.dbMs = 5; P.sendMs = 100;
  const t = Date.now();
  const first = await notify.notifyStream('1', 's', 'текст', 1);
  assert.ok(Date.now() - t < 2300);
  assert.ok(first > 0 && first < 149);
  P.sendMs = 0;
  for (let i = 0; i < 5; i++) { unlock(); await remind.tickReminders(); }
  assert.deepEqual(recipients(), range(2, 150));
  assert.deepEqual(read('outbox'), []);
  const [log] = await dlv.listLog();
  assert.deepEqual([log.expected, log.ok, log.queued, log.text], [149, 149, 0, '']);
});

test('напоминания: параллельные тики не дублируют и не теряют', { skip }, async () => {
  seed(40);
  P.dbMs = 1; P.sendMs = 5;
  unlock();
  await Promise.all([remind.tickReminders(), remind.tickReminders(), remind.tickReminders()]);
  unlock();
  await remind.tickReminders();
  assert.deepEqual(recipients(), range(1, 40));
  assert.equal(read('user:7').note, 'x07');
});

test('напоминания: при 429 отметка снимается и сообщение уходит позже', { skip }, async () => {
  seed(3);
  P.onSend = (m) => { if (m.chat_id === 2) throw Object.assign(new Error('Too Many Requests'), { code: 429 }); };
  await remind.tickReminders();
  assert.deepEqual(recipients(), [1, 3]);
  assert.equal(read('user:2').remindSent, undefined);
  P.onSend = null; unlock();
  await remind.tickReminders();
  assert.deepEqual(recipients(), [1, 2, 3]);
});

test('параллельные разборы очереди не шлют дважды; устаревшее не отправляется', { skip }, async () => {
  seed(90);
  P.dbMs = 1;
  await outbox.broadcast({ kind: 'k', parts: [{ ids: range(1, 90), text: 'т' }], until: 0 });
  assert.equal(P.sent.length, 0);
  await Promise.all([1, 2, 3].map(() => outbox.drain(Date.now() + 2000)));
  assert.deepEqual(recipients(), range(1, 90));
  put('outbox', [{ id: 'old', kind: 'k', text: 'старое', ids: [1], at: Date.now() - 3 * 3600000 }]);
  await outbox.drain(Date.now() + 1000);
  assert.equal(P.sent.length, 90);
});

test('анонс клуба отписывает заблокировавших; /retry повторяет временные ошибки', { skip }, async () => {
  seed(3);
  put('clubsub:1', ['r']); put('clubsub:2', ['r']); put('clubsubidx:r:1', [1]); put('clubsubidx:r:2', [2]); put('clubsubidx:r:3', [3]);
  P.onSend = (m) => { if (m.chat_id === 2) throw new Error('Forbidden: bot was blocked by the user'); if (m.chat_id === 3) throw Object.assign(new Error('x'), { code: 502 }); };
  assert.deepEqual(await club.notifyClub('r', 'анонс'), { sent: 1, total: 3 });
  assert.deepEqual(read('clubsub:2'), []);
  P.onSend = null;
  const [log] = await dlv.listLog();
  assert.deepEqual(await dlv.retryEntry(log.id), { ok: 1, left: 0 });
});

test('/announce и /remind_now доходят до всех', { skip }, async () => {
  seed(30);
  const admin = { from: { id: 1, username: 'fusuges' }, chat: { id: 999, type: 'private' } };
  await message({ ...admin, text: '/announce привет' });
  assert.match(P.sent.at(-1).text, /Отправлено: 30, не доставлено: 0/);
  P.sent = [];
  await message({ ...admin, text: '/remind_now' });
  assert.match(P.sent.at(-1).text, /напоминаний: 30/);
  assert.equal(P.sent.length, 31);
});

test('update не теряет параллельные изменения', { skip }, async () => {
  reset(); P.dbMs = 1;
  await Promise.all(range(1, 5).map((i) => store.update('k', [], (l) => l.concat(i))));
  assert.deepEqual(read('k').sort(), range(1, 5));
});
