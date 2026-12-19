import { send } from './bot.js';
import { Batch, record } from './dlv.js';
import { listSubscribers, unsubscribe } from './clubsubs.js';

// Рассылка нового анонса всем подписчикам клуба (включая автора, если он подписан): пачками по 3, не дольше 20 секунд; итог попадает в журнал рассылок.
// Тех, кто заблокировал бота или удалил аккаунт, автоматически отписываем.
const GONE = /заблокирован|удалён|не найден/;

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
  const t0 = Date.now();
  const targets = await listSubscribers(ref);
  const b = new Batch('Анонс клуба', {}, text);
  let i = 0;
  for (; i < targets.length; i += 3) {
    if (Date.now() - t0 > 20000) break;
    const part = targets.slice(i, i + 3);
    const res = await Promise.allSettled(part.map((id) => send(id, text)));
    for (let k = 0; k < res.length; k++) {
      if (res[k].status === 'fulfilled') { b.hit(); continue; }
      const c = b.miss(part[k], res[k].reason);
      if (!c.retry && GONE.test(c.reason)) { try { await unsubscribe(part[k], ref); } catch (e) {} }
    }
  }
  if (i < targets.length) b.skip(targets.slice(i));
  try { await record(b); } catch (e) {}
  return { sent: b.ok, total: targets.length };
}
