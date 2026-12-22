import * as store from './store.js';
import { send } from './bot.js';
import { Batch, openEntry, addToEntry } from './dlv.js';
import { unsubscribe } from './clubsubs.js';

// Очередь рассылок (kv outbox). Платформа обрывает вызов примерно через 3 секунды, а большая рассылка за это время не успевает.
// Поэтому получатели сначала записываются в очередь, часть отправляется сразу, остальное досылает тик (lib/remind.js).
// Порция получателей забирается из очереди до отправки: при обрыве никто не получит сообщение дважды.
const KEY = 'outbox';
const PORTION = 20;
const GROUP = 4;
const STALE_MS = 2 * 3600000;
const GONE = /заблокирован|удалён|не найден/;
export const SEND_MS = 1500;

// Отправка группами по 4, пока не наступит момент until. Возвращает тех, до кого очередь не дошла.
export async function sendGroups(ids, text, until, b) {
  let i = 0;
  for (; i < ids.length && Date.now() < until; i += GROUP) {
    const part = ids.slice(i, i + GROUP);
    const res = await Promise.allSettled(part.map((id) => send(id, text)));
    res.forEach((r, k) => { if (r.status === 'fulfilled') b.hit(); else b.miss(part[k], r.reason); });
  }
  return ids.slice(i);
}

async function take(jobId) {
  let got = null;
  await store.update(KEY, [], (list) => {
    got = null;
    const job = jobId ? list.find((x) => x.id === jobId) : list[0];
    if (!job) return undefined;
    got = Object.assign({}, job, { ids: job.ids.slice(0, PORTION) });
    job.ids = job.ids.slice(PORTION);
    return list.filter((x) => x.ids.length);
  });
  return got;
}

const putBack = (job, ids) => store.update(KEY, [], (list) => {
  const same = list.find((x) => x.id === job.id);
  if (same) same.ids = ids.concat(same.ids);
  else list.unshift(Object.assign({}, job, { ids }));
  return list;
});

// Разослать из очереди всё, что успеем до until (jobId — только указанную рассылку). Возвращает { ok, failed }.
export async function drain(until, jobId) {
  let ok = 0;
  let failed = 0;
  while (Date.now() < until) {
    const job = await take(jobId);
    if (!job) break;
    const b = new Batch(job.kind, {}, job.text);
    let left = [];
    // Уведомление, пролежавшее больше 2 часов (или вернувшееся из резервной копии), уже неактуально: не шлём, а отмечаем в журнале
    if (Date.now() - job.at > STALE_MS) b.skip(job.ids);
    else left = await sendGroups(job.ids, job.text, until, b);
    ok += b.ok;
    failed += b.expected - b.ok;
    if (left.length) await putBack(job, left);
    if (job.log) await addToEntry(job.log, b);
    if (job.ref) {
      for (const [id, reason] of b.dead) if (GONE.test(reason)) { try { await unsubscribe(id, job.ref); } catch (e) {} }
    }
  }
  return { ok, failed };
}

// Поставить рассылку в очередь и сразу отправить, что успеем. parts: [{ ids, text }]; log: false — не писать в журнал.
export async function broadcast({ kind, scope, parts, ref, log = true, until = Date.now() + SEND_MS }) {
  const list = parts.filter((p) => p.ids.length);
  const total = list.reduce((n, p) => n + p.ids.length, 0);
  if (!total) return { sent: 0, total: 0, failed: 0, queued: 0 };
  const now = Date.now();
  const id = now.toString(36) + Math.random().toString(36).slice(2, 7);
  if (log) await openEntry(id, kind, scope, total, list.length === 1 ? list[0].text : '');
  const jobs = list.map((p, i) => ({ id: id + '-' + i, kind, text: p.text, ids: p.ids, at: now, log: log ? id : '', ref: ref || '' }));
  await store.update(KEY, [], (q) => q.concat(jobs));
  let sent = 0;
  let failed = 0;
  for (const j of jobs) {
    if (Date.now() >= until) break;
    const r = await drain(until, j.id);
    sent += r.ok;
    failed += r.failed;
  }
  const mine = new Set(jobs.map((j) => j.id));
  const queued = (await store.get(KEY, [])).filter((x) => mine.has(x.id)).reduce((n, x) => n + x.ids.length, 0);
  return { sent, total, queued, failed };
}
