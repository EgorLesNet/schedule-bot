// Занятия клубов: вкладка «Занятия» внутри клуба (руководителю: старт занятия и QR, участнику: свои посещения) и экран отметки по QR.
(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const API = (p) => call('clubSessions', p);
  const PARAM = /q[a-z0-9]{6,40}-[a-z0-9]{8,24}/;
  const REFRESH_MS = 20000;
  const stamp = (t) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const label = (a) => a.fio + ' — ' + a.course + ' курс, ' + a.faculty;
  const listText = (items) => items.map((a, i) => (i + 1) + '. ' + label(a) + (a.user ? ' (' + a.user + ')' : '')).join('\n');
  const msg = (e) => String((e && e.message) || e);
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  const OTHER = '__other__';
  const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const canScan = () => !!(tg && typeof tg.showScanQrPopup === 'function' && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast('6.4'));

  // ---------- Выгрузка в XLSX: готовим файл, затем отправляем в «Поделиться» или скачиваем; кнопка «Сохранить» остаётся для повтора ----------
  async function deliver(f) {
    const file = new File([f.bytes], f.name, { type: XLSX_TYPE });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
    } catch (e) { if (e && e.name === 'AbortError') return true; }
    const url = URL.createObjectURL(file), a = document.createElement('a');
    a.href = url; a.download = f.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  }
  function exportButton(label, build) {
    const status = h('p', { class: 'muted' }, ''), slot = h('div', {});
    let busy = false;
    const btn = h('button', { class: 'mini', onclick: safe(async () => {
      if (busy) return false;
      busy = true;
      try {
        status.textContent = 'Готовим файл…';
        const f = await build((t) => { status.textContent = t; });
        status.textContent = 'Файл готов: ' + f.name;
        fill(slot, h('button', { class: 'mini alt', onclick: safe(async () => { await deliver(f); }) }, '⬇ Сохранить ещё раз'));
        await deliver(f);
      } catch (e) { status.textContent = ''; throw e; } finally { busy = false; }
    }) }, label);
    return h('div', {}, btn, status, slot);
  }

  // ---------- Данные профиля участника: факультеты и курсы берём из стартовых данных приложения ----------
  // Курс и факультет из настроек расписания (bootstrap: user.course и индекс user.faculty)
  function settingsDefaults() {
    const boot = typeof S !== 'undefined' ? S.boot : null, u = (boot && boot.user) || {};
    const fac = boot && Array.isArray(boot.faculties) ? boot.faculties[u.faculty] : null;
    return { course: /^[1-9]$/.test(String(u.course || '')) ? String(u.course) : '', faculty: fac ? fac.name : '' };
  }
  const faculties = () => ((typeof S !== 'undefined' && S.boot && S.boot.faculties) || []).map((f) => f.name);
  const courseCount = () => Math.min(9, Math.max(1, (typeof S !== 'undefined' && S.boot && Number(S.boot.courses)) || 6));

  function profileForm(profile, submitText, onSubmit, consented) {
    const d = settingsDefaults(), saved = profile || {};
    const auto = !saved.faculty && !saved.course && (d.course || d.faculty);
    const p = { fio: saved.fio || '', course: saved.course || d.course, faculty: saved.faculty || d.faculty };
    const fio = h('input', { type: 'text', maxlength: '100', value: p.fio || '', placeholder: 'Фамилия Имя Отчество', autocomplete: 'name' });
    const course = h('select', {}, Array.from({ length: courseCount() }, (_, i) => h('option', { value: String(i + 1), selected: String(i + 1) === String(p.course || '') }, (i + 1) + ' курс')));
    const names = faculties(), custom = !!p.faculty && !names.includes(p.faculty);
    const faculty = names.length
      ? h('select', {}, [...names.map((n) => h('option', { value: n, selected: n === p.faculty }, n)), h('option', { value: OTHER, selected: custom }, 'Другой…')])
      : null;
    const other = h('input', { type: 'text', maxlength: '80', value: custom || !faculty ? p.faculty || '' : '', placeholder: 'Введите факультет' });
    const otherBox = h('label', {}, other);
    const isOther = () => !faculty || faculty.value === OTHER;
    const sync = () => { otherBox.style.display = isOther() ? '' : 'none'; };
    const getFaculty = () => (isOther() ? other.value : faculty.value).trim();
    const setFaculty = (name) => { if (faculty && names.includes(name)) faculty.value = name; else if (faculty) { faculty.value = OTHER; other.value = name; } else other.value = name; sync(); };
    if (faculty) faculty.addEventListener('change', sync);
    sync();
    const cc = window.ClubConsent, agree = h('input', { type: 'checkbox' });
    const consentBlock = consented ? null : h('div', { class: 'linkform' }, h('label', {}, agree, h('span', {}, ' Даю согласие на обработку персональных данных (ФИО, курс, факультет) для учёта посещаемости занятий клубов')), cc ? cc.view() : null);
    const btn = h('button', { onclick: safe(async () => {
      if (!consented && !cc) throw new Error('Текст согласия не загрузился. Закройте и откройте приложение заново.');
      if (!consented && !agree.checked) throw new Error('Поставьте галочку согласия на обработку персональных данных');
      const fac = getFaculty();
      if (!fac) throw new Error('Укажите факультет');
      await onSubmit({ fio: fio.value, course: course.value, faculty: fac, consent: true, consentVersion: cc ? cc.version : '' });
    }) }, submitText);
    const differs = !auto && d.course && d.faculty && (String(p.course) !== d.course || p.faculty !== d.faculty);
    const note = auto ? h('p', { class: 'muted' }, 'Курс и факультет подставлены из ваших настроек расписания.')
      : differs ? h('button', { class: 'mini alt', onclick: () => { course.value = d.course; setFaculty(d.faculty); } }, 'Подставить из настроек: ' + d.course + ' курс, ' + d.faculty) : null;
    return h('div', { class: 'linkform' }, h('label', {}, h('span', { class: 'muted' }, 'ФИО'), fio), h('label', {}, h('span', { class: 'muted' }, 'Курс'), course),
      h('label', {}, h('span', { class: 'muted' }, 'Факультет'), ...(faculty ? [faculty] : [other])), ...(faculty ? [otherBox] : []), note,
      h('p', { class: 'muted' }, 'Данные запомнятся и подставятся при следующих отметках. Их видят руководители клуба и администратор приложения.'), consentBlock, btn);
  }

  // ---------- Экран отметки по QR (открывается по ссылке из QR или кнопкой «Сканировать») ----------
  function openScan(param) {
    if (!PARAM.test(String(param || ''))) return;
    const old = document.getElementById('club-scan');
    if (old) old.remove();
    const cs = getComputedStyle(document.body);
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : '#ffffff';
    const panel = h('div', { id: 'club-scan', style: 'position:fixed;inset:0;z-index:101;overflow:auto;padding:12px;box-sizing:border-box;background:' + bg + ';color:' + cs.color });
    const body = h('div', {});
    const close = () => { panel.remove(); };
    panel.append(h('div', { class: 'toolbar' }, h('button', { class: 'mini alt', onclick: () => { buzz.tap(); close(); } }, '✕ Закрыть'), h('b', {}, 'Отметка на занятии')), body);
    document.body.append(panel);
    const again = canScan() ? h('button', { class: 'mini', onclick: () => { close(); scanner(); } }, 'Сканировать ещё раз') : null;
    const fail = (e) => fill(body, h('section', { class: 'card' }, h('h3', {}, 'Не удалось отметиться'), h('p', { class: 'err' }, msg(e)), again, h('button', { class: 'mini alt', onclick: close }, 'Закрыть')));
    const done = (r) => {
      const edit = h('div', {});
      const form = () => profileForm(r.profile, 'Сохранить данные', async (v) => {
        const res = await API({ action: 'profile_set', ...v, session: r.session.id });
        done({ ...r, profile: res.profile });
      }, true);
      const toggle = () => { fill(edit, ...(edit.firstChild ? [] : [form()])); };
      fill(body, h('section', { class: 'card' }, h('h3', {}, r.already ? '✅ Вы уже отмечены' : '✅ Вы отмечены'), h('p', {}, r.club.name), h('p', { class: 'muted' }, r.session.title),
        h('p', {}, label(r.profile)), h('button', { class: 'mini alt', onclick: toggle }, 'Изменить данные'), edit, h('button', { class: 'mini', onclick: close }, 'Готово')));
    };
    const needProfile = (r) => fill(body, h('section', { class: 'card' }, h('h3', {}, r.club.name), h('p', { class: 'muted' }, r.session.title), h('p', {}, 'Один раз укажите данные — дальше они подставятся автоматически.'),
      profileForm(r.profile, 'Отметиться', async (v) => { done(await API({ action: 'attend', param, ...v })); }, r.consented)));
    body.append(h('p', { class: 'muted center' }, 'Проверяем QR…'));
    let tries = 0;
    const go = async () => {
      if (!panel.isConnected) return;
      if (typeof S !== 'undefined' && !S.boot && tries++ < 25) { setTimeout(go, 300); return; }
      try { const r = await API({ action: 'scan', param }); if (r.status === 'ok') done(r); else needProfile(r); } catch (e) { if (panel.isConnected) fail(e); }
    };
    go();
  }

  function scanner() {
    if (!canScan()) return;
    try {
      tg.showScanQrPopup({ text: 'Наведите камеру на QR на экране занятия' }, (text) => {
        const m = PARAM.exec(String(text || ''));
        if (!m) return false;
        setTimeout(() => openScan(m[0]), 100);
        return true;
      });
    } catch (e) {}
  }

  // ---------- Вкладка «Занятия» внутри клуба ----------
  function view(base, club) {
    const box = h('section', { class: 'card club-sessions' });
    const timers = [];
    const stop = () => { while (timers.length) clearInterval(timers.pop()); };
    const alive = () => { if (box.isConnected) return true; stop(); return false; };
    const title = () => h('h3', {}, '🗓 Занятия клуба');
    const problem = (e) => fill(box, title(), h('p', { class: 'err' }, msg(e)), h('button', { class: 'mini', onclick: () => load() }, 'Повторить'));

    async function load() {
      stop();
      fill(box, title(), h('p', { class: 'muted' }, 'Загрузка…'));
      try {
        const r = await API({ ...base, action: 'list' });
        if (!alive()) return;
        if (r.canManage) manager(r); else member(r);
      } catch (e) { if (alive()) problem(e); }
    }

    function member(r) {
      const rows = r.mine.length ? r.mine.map((x) => h('p', {}, '✓ ' + x.title + ' · ' + stamp(x.at))) : [h('p', { class: 'muted' }, 'Отметок на занятиях клуба пока нет')];
      const tip = r.hasProfile ? null : h('div', { class: 'linkform' }, h('p', {}, 'Укажите ФИО, курс и факультет в настройках и дайте согласие на обработку данных — тогда отметка по QR будет ставиться сразу.'),
        h('button', { class: 'mini', onclick: () => { buzz.tap(); S.tab = 'set'; render(); } }, 'Открыть настройки'));
      fill(box, title(), tip, h('p', { class: 'muted' }, 'Чтобы отметиться, отсканируйте QR-код на экране у руководителя камерой телефона.'),
        canScan() ? h('button', { onclick: () => { buzz.tap(); scanner(); } }, '📷 Сканировать QR') : null, h('h3', {}, 'Мои посещения'), ...rows);
    }

    function manager(r) {
      const live = r.sessions.find((x) => x.live);
      const name = h('input', { type: 'text', maxlength: '80', placeholder: 'Название занятия (необязательно)' });
      const start = h('div', { class: 'linkform' }, name, h('button', { onclick: safe(async () => {
        await API({ ...base, action: 'start', title: name.value });
        await load();
      }) }, '▶ Начать занятие'));
      const rows = r.sessions.map((x) => h('div', { class: 'linkform', role: 'button', tabindex: '0', style: 'cursor:pointer', onclick: () => (x.live ? livePanel(x) : detail(x)) },
        h('b', {}, (x.live ? '🟢 ' : '') + x.title), h('p', { class: 'muted' }, stamp(x.startedAt) + ' · отмечено: ' + x.count + (x.by ? ' · ' + x.by : ''))));
      const setup = r.qrApp === undefined ? null : qrSetup(r.qrApp);
      const all = r.sessions.length ? exportButton('⬇ Все занятия клуба (XLSX)', exportAll) : null;
      fill(box, title(), live ? h('p', { class: 'muted' }, 'Идёт занятие «' + live.title + '». Откройте его, чтобы показать QR.') : null, live ? null : start,
        ...(rows.length ? rows : [h('p', { class: 'muted' }, 'Занятий пока нет')]), r.total > r.sessions.length ? h('p', { class: 'muted' }, 'Показаны последние ' + r.sessions.length + ' из ' + r.total) : null, all, setup);
      if (live) livePanel(live);
    }

    async function exportAll(progress) {
      const l = await API({ ...base, action: 'list', all: true });
      const sessions = l.sessions.slice().sort((a, b) => a.startedAt - b.startedAt), people = new Map();
      if (!sessions.length) throw new Error('Занятий пока нет');
      for (let i = 0; i < sessions.length; i++) {
        progress('Собираем занятия: ' + (i + 1) + ' из ' + sessions.length);
        const r = await API({ ...base, action: 'session_get', session: sessions[i].id });
        for (const a of r.attendees) {
          const p = people.get(a.uid) || { visits: new Set(), at: 0 };
          if (a.at >= p.at) { p.fio = a.fio; p.course = a.course; p.faculty = a.faculty; p.at = a.at; }
          p.visits.add(sessions[i].id); people.set(a.uid, p);
        }
      }
      return { bytes: XLSX.build(XLSX.clubRows(sessions, [...people.values()]), { widths: [...XLSX.widths.clubBase, ...sessions.map(() => 16), 14] }), name: XLSX.fileName([club.name || 'Клуб', 'все занятия', XLSX.msk(Date.now()).date]) };
    }

    function qrSetup(value) {
      const short = h('input', { type: 'text', maxlength: '32', value: value || '', placeholder: 'короткое имя Mini App (необязательно)' });
      const note = h('p', { class: 'muted' }, 'Ссылка в QR: t.me/бот?startapp=… Если в BotFather настроено главное Mini App, оставьте поле пустым. Иначе укажите короткое имя приложения из BotFather (ссылка t.me/бот/имя).');
      return h('div', { class: 'linkform' }, h('b', {}, 'Ссылка для QR (администратор)'), note, short, h('button', { class: 'mini', onclick: safe(async () => { const res = await API({ ...base, action: 'qr_app', short: short.value }); short.value = res.short; note.textContent = '✓ Сохранено'; }) }, 'Сохранить'));
    }

    function attendeeRows(items, s, after) {
      if (!items.length) return [h('p', { class: 'muted' }, 'Пока никого нет')];
      return items.map((a) => h('div', { class: 'erow' }, h('span', {}, a.fio + ' — ' + a.course + ' курс, ' + a.faculty), after ? h('button', { class: 'mini danger', onclick: safe(async () => {
        if (!(await ask('Убрать ' + a.fio + ' из списка?'))) return false;
        await API({ ...base, action: 'remove_att', session: s.id, uid: a.uid });
        await after();
      }, 'none') }, '✕') : null));
    }

    async function detail(s) {
      stop();
      fill(box, title(), h('p', { class: 'muted' }, 'Загрузка…'));
      try {
        const r = await API({ ...base, action: 'session_get', session: s.id });
        if (!alive()) return;
        const draw = async () => detail(s);
        fill(box, title(), h('button', { class: 'mini alt', onclick: () => load() }, '← К списку'), h('h3', {}, r.session.title),
          h('p', { class: 'muted' }, stamp(r.session.startedAt) + ' · отмечено: ' + r.attendees.length), ...attendeeRows(r.attendees, r.session, draw),
          h('button', { class: 'mini', onclick: () => copy(r.session.title + '\n' + stamp(r.session.startedAt) + '\n' + listText(r.attendees)) }, 'Скопировать список'),
          exportButton('⬇ Скачать XLSX', async () => ({ bytes: XLSX.build(XLSX.sessionRows(r.attendees), { widths: XLSX.widths.session }), name: XLSX.fileName([club.name || 'Клуб', r.session.title, XLSX.msk(r.session.startedAt).date]) })),
          h('button', { class: 'mini danger', onclick: safe(async () => {
            if (!(await ask('Удалить занятие и список отметок?'))) return false;
            await API({ ...base, action: 'delete_session', session: r.session.id });
            await load();
          }, 'none') }, 'Удалить занятие'));
      } catch (e) { if (alive()) problem(e); }
    }

    async function livePanel(s) {
      stop();
      const size = Math.max(180, Math.min(320, (window.innerWidth || 360) - 72));
      const qr = h('div', { style: 'display:flex;justify-content:center;padding:8px 0;min-height:' + size + 'px' });
      const left = h('p', { class: 'muted center' }, '');
      const total = h('b', {}, '0');
      const list = h('div', {});
      const warn = h('p', { class: 'err' }, '');
      let nextAt = 0, busy = false, shown = [];
      const refreshQr = async () => {
        if (busy) return;
        busy = true;
        try {
          const r = await API({ ...base, action: 'qr', session: s.id });
          if (!alive()) return;
          if (!r.link) { warn.textContent = 'Не удалось получить имя бота для ссылки. Повторите позже.'; return; }
          warn.textContent = '';
          fill(qr, h('div', { html: QR.svg(r.link, { size }) }));
          total.textContent = String(r.count);
          nextAt = Date.now() + REFRESH_MS;
        } catch (e) { warn.textContent = msg(e); nextAt = Date.now() + 5000; } finally { busy = false; }
      };
      const refreshList = async () => {
        if (document.hidden) return;
        try {
          const r = await API({ ...base, action: 'session_get', session: s.id });
          if (!alive()) return;
          shown = r.attendees; total.textContent = String(r.attendees.length);
          fill(list, ...attendeeRows(r.attendees.slice().reverse(), s, refreshList));
        } catch (e) {}
      };
      fill(box, title(), h('button', { class: 'mini alt', onclick: () => load() }, '← К списку'), h('h3', {}, s.title),
        h('p', { class: 'muted' }, 'Покажите QR участникам. Код меняется каждые 20 секунд.'), qr, left, warn,
        h('p', {}, 'Отмечено: ', total),
        h('button', { class: 'mini', onclick: () => copy(s.title + '\n' + stamp(s.startedAt) + '\n' + listText(shown)) }, 'Скопировать список'),
        exportButton('⬇ Скачать XLSX', async () => ({ bytes: XLSX.build(XLSX.sessionRows(shown), { widths: XLSX.widths.session }), name: XLSX.fileName([club.name || 'Клуб', s.title, XLSX.msk(s.startedAt).date]) })),
        h('button', { class: 'mini danger', onclick: safe(async () => {
          if (!(await ask('Завершить занятие? Новые отметки по QR станут невозможны.'))) return false;
          await API({ ...base, action: 'end', session: s.id });
          await load();
        }, 'none') }, '■ Завершить занятие'), list);
      timers.push(setInterval(() => {
        if (!alive()) return;
        const sec = Math.max(0, Math.ceil((nextAt - Date.now()) / 1000));
        left.textContent = nextAt ? 'Обновится через ' + sec + ' с' : '';
        if (Date.now() >= nextAt) refreshQr();
      }, 1000));
      timers.push(setInterval(refreshList, 5000));
      const vis = () => { if (!document.hidden && box.isConnected) { nextAt = 0; refreshQr(); refreshList(); } else if (!box.isConnected) document.removeEventListener('visibilitychange', vis); };
      document.addEventListener('visibilitychange', vis);
      await refreshQr();
      await refreshList();
    }

    setTimeout(load, 0);
    return box;
  }

  window.ClubSessions = { view, openScan, scanner, profileForm, settingsDefaults };
  // Ссылка из QR открывает приложение с параметром занятия
  const sp = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
  if (sp && /^q[a-z0-9]{6,40}-[a-z0-9]{8,24}$/.test(sp)) setTimeout(() => openScan(sp), 0);
})();
