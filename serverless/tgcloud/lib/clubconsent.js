import * as store from './store.js';

// Версия текста согласия на обработку персональных данных. Должна совпадать с web/club-consent.js.
export const CONSENT_VERSION = '2026-12-19';
export const consentKey = (uid) => 'clubconsent:' + uid;

export async function currentConsent(uid) {
  const c = await store.get(consentKey(uid), null);
  return c && c.v === CONSENT_VERSION && Number.isFinite(c.at) ? c : null;
}

export const giveConsent = (uid, at) => store.set(consentKey(uid), { v: CONSENT_VERSION, at });
