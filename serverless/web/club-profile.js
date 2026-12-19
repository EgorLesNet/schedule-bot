// Настройки: карточка «Данные для клубов» (ФИО, курс, факультет, согласие на обработку). После сохранения отметка по QR занятия клуба ставится сразу.
(function () {
  const view = document.getElementById('view');
  if (!view) return;
  const API = (p) => call('clubSessions', p);
  let cached;
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  const msg = (e) => String((e && e.message) || e);
  const day = (t) => new Date(t).toLocaleDateString('ru-RU');

  function draw(card, data, note) {
    const api = window.ClubSessions, cc = window.ClubConsent;
    const title = h('h3', {}, 'Данные для клубов');
    if (!api || !api.profileForm) { fill(card, title, h('p', { class: 'muted' }, 'Раздел загружается…')); return; }
    const profile = data && data.profile, consent = data && data.consent;
    const status = h('p', { class: 'muted' }, note || (profile && consent ? 'Отметка по QR ставится сразу, без ввода данных.' : 'Укажите данные один раз и дайте согласие: тогда при сканировании QR занятия клуба посещение отметится сразу.'));
    const parts = [title, status, api.profileForm(profile, 'Сохранить', async (v) => {
      const r = await API({ action: 'profile_set', ...v });
      cached = { profile: r.profile, consent: r.consent };
      draw(card, cached, '✓ Сохранено. При сканировании QR занятия отметка поставится сразу.');
    }, !!consent)];
    if (consent) {
      parts.push(h('p', { class: 'muted' }, 'Согласие на обработку персональных данных дано ' + day(consent.at) + '.'), cc ? cc.view() : null,
        h('button', { class: 'mini danger', onclick: safe(async () => {
          if (!(await ask('Отозвать согласие и удалить ваши данные и отметки посещаемости на занятиях клубов?'))) return false;
          const r = await API({ action: 'profile_delete' });
          cached = { profile: null, consent: null };
          draw(card, cached, r.partial ? 'Согласие отозвано, часть отметок удалить автоматически не удалось. Напишите на ' + (cc ? cc.email : 'почту оператора') + '.' : 'Согласие отозвано, данные и отметки удалены.');
        }, 'none') }, 'Отозвать согласие и удалить данные'));
    }
    fill(card, ...parts);
  }

  function put() {
    if (typeof S === 'undefined' || S.tab !== 'set' || !S.boot) return;
    if (!view.querySelector('.alerts-card') || view.querySelector('.club-profile-card')) return;
    const card = h('section', { class: 'card club-profile-card' }, h('h3', {}, 'Данные для клубов'), h('p', { class: 'muted' }, 'Загрузка…'));
    view.append(card);
    if (cached !== undefined) draw(card, cached);
    API({ action: 'profile_get' }).then((r) => { cached = { profile: r.profile, consent: r.consent }; if (card.isConnected) draw(card, cached); })
      .catch((e) => { if (card.isConnected && cached === undefined) fill(card, h('h3', {}, 'Данные для клубов'), h('p', { class: 'err' }, msg(e))); });
  }

  new MutationObserver(() => { try { put(); } catch (e) {} }).observe(view, { childList: true, subtree: true });
  put();
})();
