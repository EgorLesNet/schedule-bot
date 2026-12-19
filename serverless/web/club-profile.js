// Настройки: карточка «Данные для клубов» (ФИО, курс, факультет). После сохранения отметка по QR занятия клуба ставится сразу.
(function () {
  const view = document.getElementById('view');
  if (!view) return;
  const API = (p) => call('clubSessions', p);
  let cached;
  const msg = (e) => String((e && e.message) || e);

  function draw(card, profile) {
    const api = window.ClubSessions;
    if (!api || !api.profileForm) { card.replaceChildren(h('h3', {}, 'Данные для клубов'), h('p', { class: 'muted' }, 'Раздел загружается…')); return; }
    const status = h('p', { class: 'muted' }, profile ? 'Отметка по QR ставится сразу, без ввода данных.' : 'Укажите данные один раз: тогда при сканировании QR занятия клуба посещение отметится сразу.');
    card.replaceChildren(h('h3', {}, 'Данные для клубов'), status,
      api.profileForm(profile, 'Сохранить', async (v) => {
        const r = await API({ action: 'profile_set', ...v });
        cached = r.profile;
        status.textContent = '✓ Сохранено. При сканировании QR занятия отметка поставится сразу.';
      }));
  }

  function put() {
    if (typeof S === 'undefined' || S.tab !== 'set' || !S.boot) return;
    if (!view.querySelector('.alerts-card') || view.querySelector('.club-profile-card')) return;
    const card = h('section', { class: 'card club-profile-card' }, h('h3', {}, 'Данные для клубов'), h('p', { class: 'muted' }, 'Загрузка…'));
    view.append(card);
    if (cached !== undefined) draw(card, cached);
    API({ action: 'profile_get' }).then((r) => { cached = r.profile; if (card.isConnected) draw(card, cached); })
      .catch((e) => { if (card.isConnected && cached === undefined) card.replaceChildren(h('h3', {}, 'Данные для клубов'), h('p', { class: 'err' }, msg(e))); });
  }

  new MutationObserver(() => { try { put(); } catch (e) {} }).observe(view, { childList: true, subtree: true });
  put();
})();
