import { EndpointError } from 'sdk';
import * as store from '../lib/store.js';
import { endpoint } from '../lib/auth.js';
import { allow } from '../lib/limit.js';
import { loadClubs, saveClubs, isHead, headsOf, leadersOf, normName, validName } from '../lib/clubaccess.js';
import { purgeClub } from '../lib/clubsess.js';
import { getSubs, subscribe, unsubscribe, countSubscribers, purgeSubs, refOf, MAX_SUBS } from '../lib/clubsubs.js';
import { notifyClub, announceText } from '../lib/clubnotify.js';
import { send } from '../lib/bot.js';
const text = (v, n) => String(v || '').trim().slice(0, n);
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
const fail = (s) => { throw new EndpointError(s); };
const statuses = ['active', 'paused', 'closed'];
const leaders = leadersOf;
const photoKey = (s, c) => 'clubphoto:' + JSON.stringify([s.id, c.id]);
const feedKey = (s, c) => 'clubfeed:' + JSON.stringify([s.id, c.id]);
// Не зависит от наличия URL в серверном окружении. Telegram username и домены без схемы нормализуются.
function url(v) {
  let s = String(v || '').trim();
  if (!s) return '';
  if (s.length > 2000 || /[\s\u0000-\u001f\u007f\\<>"']/.test(s)) fail('В ссылке есть пробелы или недопустимые символы');
  if (/^@[a-z][a-z0-9_]{3,31}$/i.test(s)) s = 'https://t.me/' + s.slice(1);
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) fail('Нужна ссылка http://, https://, t.me/… или @username');
    s = 'https://' + s;
  }
  const m = /^(https?):\/\/([^/?#]+)([^\s]*)$/i.exec(s);
  if (!m || m[2].includes('@')) fail('Некорректная ссылка');
  const host = m[2];
  const port = /:([0-9]+)$/.exec(host); if (port && (Number(port[1]) < 1 || Number(port[1]) > 65535)) fail('Некорректный порт в ссылке');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$/i.test(host)) fail('Укажите полный адрес сайта, например https://t.me/club');
  return m[1].toLowerCase() + '://' + host.toLowerCase() + m[3];
}
function fields(p, old = {}) {
  const name = p.name === undefined ? old.name : text(p.name, 80).replace(/\s+/g, ' '), status = p.status || old.status || 'active';
  if (!name || !statuses.includes(status)) fail('Укажите название и допустимый статус');
  const f = { name, status, url: p.url === undefined ? old.url || '' : url(p.url), description: p.description === undefined ? old.description || '' : text(p.description, 3000) };
  if (p.photo !== undefined) { f.photo = url(p.photo); if (f.photo && !f.photo.startsWith('https://')) fail('Фото по ссылке должно использовать HTTPS'); }
  return f;
}
function eventFields(p, old) {
  const date = p.eventDate === undefined ? (old && old.eventDate) || '' : String(p.eventDate || '').trim();
  const time = p.eventTime === undefined ? (old && old.eventTime) || '' : String(p.eventTime || '').trim();
  if (!date) { if (time) fail('Укажите дату мероприятия или очистите время'); return { eventDate: '', eventTime: '' }; }
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)) fail('Некорректная дата мероприятия');
  const parsed = new Date(date + 'T12:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) fail('Такой даты не существует');
  if (time && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) fail('Некорректное время мероприятия');
  return { eventDate: date, eventTime: time };
}
function cleanLeaders(v) {
  if (!Array.isArray(v) || v.length > 10 || v.some((x) => !Number.isSafeInteger(x) || x <= 0)) fail('Не больше 10 положительных числовых Telegram ID');
  return [...new Set(v)];
}
// Главы по @username: id запоминается, когда человек первый раз заходит в раздел клубов. Уже привязанные id сохраняются.
function cleanHeads(v, old) {
  if (!Array.isArray(v) || v.length > 10) fail('Не больше 10 глав по @username');
  const names = [...new Set(v.map(normName))];
  if (names.some((x) => !validName(x))) fail('Некорректный @username: латиница, цифры и _, от 4 до 32 символов');
  return names.map((name) => { const known = old.find((h) => h.name === name); return known && known.id ? { name, id: known.id, boundAt: known.boundAt || 0 } : { name, id: 0 }; });
}
export default endpoint(async (p, u) => {
  const admin = store.isAdmin(u.username);
  let d = await loadClubs(u);
  const mySubs = await getSubs(u.id);
  const manages = (c) => admin || isHead(c, u);
  const publicClub = (c, sec) => {
    const { leaders: hidden, heads: hiddenHeads, ...out } = c;
    return { ...out, canManage: manages(c), subscribed: !!sec && mySubs.includes(refOf(sec, c)), ...(manages(c) ? { leaders: leaders(c), heads: headsOf(c).map((h) => ({ name: h.name, bound: !!h.id })) } : {}) };
  };
  const result = () => {
    const sections = d.sections.map((s) => ({ id: s.id, title: s.title, clubs: s.clubs.filter((c) => d.open !== false || manages(c)).map((c) => publicClub(c, s)) })).filter((s) => d.open !== false || admin || s.clubs.length);
    return { admin, open: d.open !== false, canManage: admin || sections.some((s) => s.clubs.some((c) => c.canManage)), sections };
  };
  const a = p.action || 'list';
  if (a === 'list') return result();
  const s = d.sections.find((x) => x.id === p.section), c = s && s.clubs.find((x) => x.id === p.club);
  if (a === 'feed' || ['feed_add', 'feed_edit', 'feed_delete'].includes(a)) {
    if (!c || (d.open === false && !manages(c))) fail('Клуб недоступен');
    const key = feedKey(s, c); const postsRaw = (await store.getRaw([key])).get(key); let posts = (postsRaw && JSON.parse(postsRaw)) || [], notified = null;
    if (a !== 'feed') {
      if (!manages(c)) fail('forbidden');
      const old = posts.find((x) => x.id === p.id);
      if (a !== 'feed_add' && !old) fail('Анонс не найден');
      if (a === 'feed_delete') posts = posts.filter((x) => x !== old);
      else {
        if (a === 'feed_add' && posts.length >= 100) fail('Не больше 100 анонсов. Удалите устаревшие.');
        const title = text(p.title, 120), body = text(p.text, 4000), link = url(p.url), event = eventFields(p, old);
        if (!title || (!body && !link)) fail('Добавьте заголовок и текст или ссылку');
        if (!(await allow(u.id, 'club-feed-write', 30, 3600000))) fail('Слишком часто, повторите позже');
        const by = u.username ? '@' + u.username : [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Глава клуба';
        if (old) Object.assign(old, { title, text: body, url: link, ...event, editedAt: Date.now(), editedBy: by });
        else posts.unshift({ id: id(), title, text: body, url: link, ...event, at: Date.now(), by });
      }
      if (!(await store.swap(key, postsRaw, posts))) fail('Ленту только что изменил кто-то ещё. Обновите её и повторите.');
      if (a === 'feed_add') { try { notified = await notifyClub(refOf(s, c), announceText(c, posts[0])); } catch (e) { notified = { sent: 0, total: 0, error: String((e && e.message) || e).slice(0, 120) }; } }
    }
    let offset = 0;
    if (a === 'feed' && p.before) { const i = posts.findIndex((x) => x.id === p.before); if (i < 0) fail('Лента обновилась. Откройте клуб заново.'); offset = i + 1; }
    const items = posts.slice(offset, offset + 20);
    const subs = manages(c) ? await countSubscribers(refOf(s, c)) : undefined;
    return { club: publicClub(c, s), items, next: offset + items.length < posts.length ? items[items.length - 1].id : '', ...(subs === undefined ? {} : { subs }), ...(notified ? { notified } : {}) };
  }
  if (a === 'subscribe' || a === 'unsubscribe') {
    if (!c || (d.open === false && !manages(c))) fail('Клуб недоступен');
    if (!(await allow(u.id, 'club-sub', 30, 3600000))) fail('Слишком часто, повторите позже');
    const ref = refOf(s, c);
    if (a === 'unsubscribe') { await unsubscribe(u.id, ref); return { subscribed: false }; }
    if (!mySubs.includes(ref)) {
      if (mySubs.length >= MAX_SUBS) fail('Не больше ' + MAX_SUBS + ' подписок. Отпишитесь от ненужных клубов.');
      try { await send(u.id, '🔔 Вы подписались на анонсы клуба «' + c.name + '». Новые анонсы будут приходить сюда. Отписаться можно в приложении: Клубы → ' + c.name + ' → «Отписаться».'); }
      catch (e) { fail('Не удалось написать вам в чат с ботом. Откройте бота, нажмите «Старт» и подпишитесь снова.'); }
    }
    if (!(await subscribe(u.id, ref))) fail('Не больше ' + MAX_SUBS + ' подписок. Отпишитесь от ненужных клубов.');
    return { subscribed: true };
  }
  if (a === 'club_link') {
    if (!c || !manages(c)) fail('forbidden');
    c.url = url(p.url); await saveClubs(d); return { url: c.url };
  }
  if (a === 'photo') {
    if (!c || (d.open === false && !manages(c))) fail('Фото недоступно');
    const stored = await store.get(photoKey(s, c), null);
    return stored ? { data: stored.data, version: stored.version } : { data: '', version: '' };
  }
  if (['photo_begin', 'photo_part', 'photo_commit', 'photo_remove'].includes(a)) {
    if (!c || !manages(c)) fail('forbidden');
    const key = photoKey(s, c), stageKey = key + ':stage:' + u.id;
    if (a === 'photo_remove') {
      c.photo = ''; c.photoVersion = '';
      await saveClubs(d); await store.set(key, null); await store.set(stageKey, null); return result();
    }
    if (a === 'photo_begin') {
      if (!Number.isInteger(p.length) || p.length < 32 || p.length > 80000 || !Number.isInteger(p.count) || p.count !== Math.ceil(p.length / 12000)) fail('Недопустимый размер фото');
      if (!(await allow(u.id, 'club-photo', 10, 600000))) fail('Слишком часто, повторите позже');
      const token = id(); await store.set(stageKey, { token, at: Date.now(), length: p.length, count: p.count, parts: Array(p.count).fill('') }); return { token };
    }
    const stage = await store.get(stageKey, null);
    if (!stage || stage.token !== p.token || Date.now() - stage.at > 600000) fail('Загрузка истекла. Выберите фото заново.');
    if (a === 'photo_part') {
      if (!Number.isInteger(p.index) || p.index < 0 || p.index >= stage.count || typeof p.data !== 'string' || p.data.length !== Math.min(12000, stage.length - p.index * 12000)) fail('Некорректная часть фото');
      stage.parts[p.index] = p.data; await store.set(stageKey, stage); return { ok: true };
    }
    const data = stage.parts.join('');
    if (stage.parts.some((x) => !x) || data.length !== stage.length || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data)) fail('Ожидается сжатое JPEG-фото');
    const version = id(); await store.set(key, { data, version }); c.photo = ''; c.photoVersion = version;
    await saveClubs(d); await store.set(stageKey, null); return result();
  }
  if (a === 'club_edit') {
    if (!c || !manages(c)) fail('forbidden');
    const next = fields(p, c); if (p.leaders !== undefined) next.leaders = cleanLeaders(p.leaders);
    if (p.heads !== undefined) next.heads = cleanHeads(p.heads, headsOf(c));
    if (p.leaders !== undefined || p.heads !== undefined) {
      if (leadersOf({ leaders: next.leaders ?? c.leaders }).length + headsOf({ heads: next.heads ?? c.heads }).length > 10) fail('Не больше 10 администраторов клуба');
      if (!admin && !isHead({ leaders: next.leaders ?? c.leaders, heads: next.heads ?? c.heads }, u)) fail('Себя из администраторов клуба может убрать только главный администратор');
    }
    Object.assign(c, next); if (p.photo !== undefined) { c.photoVersion = ''; await store.set(photoKey(s, c), null); }
  } else {
    if (!admin) fail('forbidden');
    if (a === 'visibility') d.open = !!p.open;
    else if (a === 'section_add') {
      const title = text(p.title, 60); if (!title || d.sections.length >= 12) fail('Введите название; не больше 12 разделов');
      d.sections.push({ id: id(), title, clubs: [] });
    } else {
      if (!s) fail('Раздел не найден');
      if (a === 'section_edit') { const title = text(p.title, 60); if (!title) fail('Введите название'); s.title = title; }
      else if (a === 'section_delete') {
        for (const x of s.clubs) { await store.set(photoKey(s, x), null); await store.set(feedKey(s, x), null); await purgeClub(s, x); await purgeSubs(refOf(s, x)); }
        d.sections = d.sections.filter((x) => x !== s);
      } else if (a === 'club_add') {
        if (s.clubs.length >= 60) fail('Не больше 60 клубов в разделе');
        s.clubs.push({ id: id(), ...fields(p), leaders: cleanLeaders(p.leaders || []), heads: cleanHeads(p.heads || [], []) });
      } else {
        if (!c) fail('Клуб не найден'); const i = s.clubs.indexOf(c);
        if (a === 'club_delete') { await store.set(photoKey(s, c), null); await store.set(feedKey(s, c), null); await purgeClub(s, c); await purgeSubs(refOf(s, c)); s.clubs.splice(i, 1); }
        else if (a === 'club_move') { const j = i + (Number(p.dir) < 0 ? -1 : 1); if (j >= 0 && j < s.clubs.length) [s.clubs[i], s.clubs[j]] = [s.clubs[j], s.clubs[i]]; }
        else fail('bad action');
      }
    }
  }
  await saveClubs(d); return result();
});
