import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';

const root = new URL('../tgcloud/', import.meta.url);
const files = readdirSync(root, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.js'));

test('no raw SQL: only the parameterised query builder is used', () => {
  assert.ok(files.length > 50);
  for (const f of files) {
    const code = readFileSync(new URL(f, root), 'utf8');
    assert.doesNotMatch(code, /\bsql\s*(`|\.raw\b|\()|\bdb\s*\.\s*(run|all|get|values)\s*\(|\bdb\s*\[/, f + ': сырой SQL запрещён, используйте lib/store.js');
    for (const [, names] of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'sdk(?:\/db)?'/g)) assert.doesNotMatch(names, /\bsql\b/, f + ': импорт sql запрещён');
    // LIKE: шаблон — постоянная строка; единственное исключение проверяет sid перед запросом
    if (f !== 'lib/clubsess.js') for (const [, arg] of code.matchAll(/\b(?:notL|l|notIl|il)ike\([^,]+,\s*([^)]*)\)/g)) assert.match(arg, /^'[^']*'$/, f + ': данные в шаблоне LIKE');
  }
});

const skip = typeof registerHooks === 'function' ? false : 'нужен Node 22.15+';
const { put, read, reset } = skip ? {} : await import('./helpers/platform.mjs');
const load = (n) => import('../tgcloud/' + n + '.js');
const EVIL = ["' OR '1'='1", "x'; DROP TABLE kv; --", '" OR ""="', "') UNION SELECT key, value, 0 FROM kv --", '%', '_', '\\'];

test('SQL payloads are stored and read as plain text', { skip }, async () => {
  const store = await load('lib/store');
  for (const s of EVIL) {
    reset(); put('secret', 'keep');
    assert.equal(await store.get(s, 'none'), 'none', s);
    assert.equal((await store.getRaw([s])).size, 0, s);
    await store.set(s, s);
    await store.update(s, null, (v) => v + s);
    assert.equal(await store.get(s), s + s);
    assert.equal(read('secret'), 'keep');
  }
});

test('SQL payloads sent to endpoints do not touch other rows', { skip }, async () => {
  const me = (await load('endpoints/me')).default;
  const ctx = { initData: { user: { id: 5, username: 'u', first_name: 'И' } } };
  for (const s of EVIL) {
    reset(); put('secret', 'keep');
    await me({ action: 'note', key: s, text: s }, ctx);
    assert.equal(read('ud:5').notes[s], s);
    assert.equal(read('secret'), 'keep');
  }
});

test('wildcards in a session id do not list attendees of other sessions', { skip }, async () => {
  reset();
  const { addAttendee, listAttendees } = await load('lib/clubsess');
  await addAttendee('abc123', { uid: 7, fio: 'Имя', at: 1 });
  assert.equal((await listAttendees('abc123')).length, 1);
  for (const s of [...EVIL, 'abc12_', 'abc%', undefined, { a: 1 }]) assert.deepEqual(await listAttendees(s), []);
});
