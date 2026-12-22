import { broadcast } from './outbox.js';
import { listSubscribers } from './clubsubs.js';

// Рассылка нового анонса всем подписчикам клуба (включая автора, если он подписан), через очередь (lib/outbox.js); итог попадает в журнал рассылок.
// Тех, кто заблокировал бота или удалил аккаунт, автоматически отписываем (там же).

export function announceText(club, post) {
  const body = String(post.text || '');
  const lines = ['📢 ' + club.name, '', post.title];
  if (post.eventDate) lines.push('🗓 ' + post.eventDate.split('-').reverse().join('.') + (post.eventTime ? ', ' + post.eventTime + ' МСК' : ''));
  if (body) lines.push(body.length > 900 ? body.slice(0, 900) + '…' : body);
  if (post.url) lines.push('', post.url);
  lines.push('', 'Отписаться: приложение → Клубы → ' + club.name + ' → «Отписаться».');
  return lines.join('\n');
}

export async function notifyClub(ref, text) {
  const r = await broadcast({ kind: 'Анонс клуба', parts: [{ ids: await listSubscribers(ref), text }], ref });
  return { sent: r.sent, total: r.total };
}
