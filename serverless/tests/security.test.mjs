import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

test('CSP hashes match inline scripts of index.html', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const conf = readFileSync(new URL('../tgcloud.jsonc', import.meta.url), 'utf8');
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    assert.ok(conf.includes("'sha256-" + createHash('sha256').update(code).digest('base64') + "'"), 'обновите хеш в tgcloud.jsonc');
  }
});

const skip = typeof registerHooks === 'function' ? false : 'нужен Node 22.15+';
const { put, read, reset } = skip ? {} : await import('./helpers/platform.mjs');
const load = async (n) => (await import('../tgcloud/' + n + '.js'));
const as = (id, username) => ({ initData: { user: { id, username, first_name: 'Имя' } } });
const base = () => { reset(); put('assistants', ['starosta']); put('user:2', { course: '1', stream: 's' }); };

test('undo rejects prototype keys and leaves Object.prototype intact', { skip }, async () => {
  base();
  const f = (await load('endpoints/schedit')).default;
  for (const p of [{ date: '__proto__', ev: 'hasOwnProperty' }, { date: '2026-12-24', ev: '__proto__' }]) {
    await assert.rejects(f({ action: 'undo', ...p }, as(2, 'starosta')), /bad input/);
  }
  assert.equal(typeof Object.prototype.hasOwnProperty, 'function');
});

test('move caps teacher and room, rejects a huge title', { skip }, async () => {
  base();
  const f = (await load('endpoints/schedit')).default;
  const m = { action: 'move', original: 'A', date: '2026-12-24', start: '09:00', newDate: '2026-12-25', newStart: '10:00', newEnd: '11:00' };
  await f({ ...m, teacher: 'т'.repeat(9999), room: 'р'.repeat(9999) }, as(2, 'starosta'));
  const row = read('edits')['1_s']['2026-12-25']['A[10:00]'];
  assert.ok(row.new_desc.length < 400);
  await assert.rejects(f({ ...m, original: 'x'.repeat(301) }, as(2, 'starosta')), /bad input/);
});

test('parallel edits of two streams are not lost', { skip }, async () => {
  base();
  put('user:3', { course: '2', stream: 'z' }); put('assistants', ['starosta', 'second']);
  const f = (await load('endpoints/schedit')).default;
  const c = { action: 'cancel', original: 'A', date: '2026-12-24', start: '09:00' };
  const r = await Promise.allSettled([f(c, as(2, 'starosta')), f(c, as(3, 'second'))]);
  const saved = Object.keys(read('edits')).length;
  assert.equal(saved, r.filter((x) => x.status === 'fulfilled').length);
});

test('link requires a real lesson key and a safe http url', { skip }, async () => {
  base();
  const f = (await load('endpoints/link')).default;
  const ok = { original: 'A', date: '2026-12-24', start: '09:00', url: 'https://example.com/a' };
  await assert.rejects(f({ ...ok, date: 'x'.repeat(5000) }, as(2, 'starosta')), /bad input/);
  await assert.rejects(f({ ...ok, url: 'javascript:alert(1)' }, as(2, 'starosta')), /bad url/);
  await f(ok, as(2, 'starosta'));
  assert.deepEqual(read('links:1_s'), { 'A|2026-12-24|09:00': ok.url });
});

test('rate limit holds under parallel calls', { skip }, async () => {
  reset();
  const { allow } = await load('lib/limit');
  const r = await Promise.all(Array.from({ length: 12 }, () => allow(1, 'x', 3, 60000)));
  assert.equal(r.filter(Boolean).length, 3);
});

test('a role stays with the first account when two arrive at once', { skip }, async () => {
  base();
  const { secure } = await load('lib/auth');
  const r = await Promise.all([secure({ id: 2, username: 'starosta' }), secure({ id: 9, username: 'starosta' })]);
  assert.equal(r.filter((u) => u.username).length, 1);
});

test('album files that arrive together are all kept, risky ones are found', { skip }, async () => {
  reset();
  const { addInbox, getInbox, riskyIn } = await load('lib/files');
  await Promise.all(['a.pdf', 'b.exe', 'c.png'].map((name, i) => addInbox(5, { uid: 'u' + i, fid: 'f' + i, name, kind: 'document', size: 1, group: 'g' })));
  const box = await getInbox(5);
  assert.equal(box.length, 3);
  assert.equal(await riskyIn(5, box.map((f) => f.id)), 'b.exe');
});

test('proposal queue does not expose author ids or file ids', { skip }, async () => {
  base();
  put('props:1_s', [{ id: 'p', uid: 777, uname: 'a', subject: 'A', original: 'A', date: '2026-12-24', text: 't', files: [{ name: 'n', kind: 'document', size: 1, fid: 'SECRET', uid: 'U' }], at: 1 }]);
  const r = await (await load('endpoints/proposal')).default({ action: 'list' }, as(2, 'starosta'));
  assert.equal(r.pending.length, 1);
  assert.doesNotMatch(JSON.stringify(r), /777|SECRET/);
});
