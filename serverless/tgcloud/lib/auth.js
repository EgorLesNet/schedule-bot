import { EndpointError } from 'sdk';
import * as store from './store.js';
import { ADMIN_USERNAME } from './config.js';

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Роли привязаны к числовому id. Ник админа или ассистента при первом обращении запоминается вместе с id (kv idbind).
// Если тот же ник позже окажется у другого аккаунта (другой id), его username обнуляется и права не действуют.
// Привязка снимается сама, когда ник перестаёт быть админским или ассистентским и кто-то с таким ником заходит.
// Привязки читаются только как собственные ключи объекта (ник вроде constructor не должен совпадать со свойством прототипа).
export async function secure(user) {
  const name = String(user.username || '').toLowerCase();
  if (!name) return user;
  const val = await store.getMany(['assistants', 'idbind']);
  const privileged = name === ADMIN_USERNAME || val('assistants', []).includes(name);
  const bind = val('idbind', {});
  if (!privileged) {
    if (has(bind, name)) {
      await store.update('idbind', {}, (b) => { if (!has(b, name)) return undefined; delete b[name]; return b; });
    }
    return user;
  }
  if (!has(bind, name)) {
    let owner = user.id;
    await store.update('idbind', {}, (b) => {
      if (has(b, name)) { owner = b[name]; return undefined; }
      owner = user.id;
      b[name] = user.id;
      return b;
    });
    return owner === user.id ? user : Object.assign({}, user, { username: '' });
  }
  if (bind[name] === user.id) return user;
  return Object.assign({}, user, { username: '' });
}

export function endpoint(fn) {
  return async function (input, ctx) {
    const user = ctx && ctx.initData && ctx.initData.user;
    if (!user || !user.id) throw new EndpointError('unauthorized');
    return fn(input || {}, await secure(user));
  };
}
