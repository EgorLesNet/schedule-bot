import { EndpointError } from 'sdk';
import * as store from '../lib/store.js';
import { endpoint } from '../lib/auth.js';
import { canEdit } from '../lib/roles.js';

export default endpoint(async (input, u) => {
  const user = await store.getUser(u.id);
  if (!(await canEdit(u.username, user))) throw new EndpointError('forbidden');
  if (!user.course) throw new EndpointError('no course');
  const original = String(input.original || '').trim();
  const date = String(input.date || '');
  const start = String(input.start || '');
  if (!original || original.length > 300 || (!input.all && (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || !/^[0-9]{2}:[0-9]{2}$/.test(start)))) throw new EndpointError('bad input');
  const key = input.all ? original + '|*' : original + '|' + date + '|' + start;
  let url = '';
  if (input.action !== 'delete') {
    url = String(input.url || '').trim();
    if (!/^https?:[/][/][^\s<>"'\\]{3,500}$/i.test(url)) throw new EndpointError('bad url');
  }
  await store.update(store.linkKey(user.course, user.stream), {}, (links) => {
    if (url) links[key] = url; else delete links[key];
    return links;
  });
  return { ok: true };
});
