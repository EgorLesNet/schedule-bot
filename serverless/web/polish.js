// Иконки вместо эмодзи и подписи к кнопкам-значкам. Исходный символ остаётся в разметке скрытым (.p-src),
// поэтому textContent не меняется и другие скрипты по-прежнему узнают кнопки по тексту. Тексты ДЗ, заметок и описаний не трогаются.
(function () {
  if (!document.body) return;
  const PATHS = {
    plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', x: 'M6 6l12 12M18 6L6 18', dots: 'M5 12h.01M12 12h.01M19 12h.01',
    left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7', back: 'M19 12H5M11 6l-6 6 6 6', ext: 'M7 17L17 7M9 7h8v8', move: 'M4 6v5a4 4 0 0 0 4 4h12M15 10l5 5-5 5',
    pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.500 7',
    file: 'M6 3h8l5 5v13H6zM14 3v5h5', doc: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5', note: 'M4 3h16v14l-4 4H4zM8 8h8M8 12h6',
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', warn: 'M12 4L2.500 20h19zM12 10v4M12 17h.01', link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
    screen: 'M3 5h18v12H3zM8 21h8M12 17v4', star: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z', eye: 'M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6S2 12 2 12zM9.500 12a2.500 2.500 0 1 0 5 0 2.500 2.500 0 1 0-5 0',
    clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2', cap: 'M2 9l10-5 10 5-10 5zM6 11.500V17c3 2.500 9 2.500 12 0v-5.500M22 9v6', horn: 'M4 10v4h4l9 5V5l-9 5zM20 10v4', cal: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
    bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', belloff: 'M6 16V11a6 6 0 0 1 9-5M18 11v5l2 2H7M10 21h4M4 4l16 16', photo: 'M3 7h4l2-3h6l2 3h4v13H3zM8.500 13a3.500 3.500 0 1 0 7 0 3.500 3.500 0 1 0-7 0', lock: 'M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3',
    dot: 'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0', load: 'M12 4v11M7 11l5 5 5-5M5 20h14', repeat: 'M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5', book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM8 8h7M8 12h7', pin: 'M9 3h6l-1 7 4 4H6l4-4zM12 14v7',
    person: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a8 8 0 0 1 16 0v2', room: 'M3 21h18M5 21V4h14v17M9 8h1M14 8h1M9 12h1M14 12h1M10 21v-5h4v5', stop: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12h10',
  };
  // Символы-стрелки и знаки заменяются только в кнопках и заголовках, где это точно элемент интерфейса
  const SIGNS = { '＋': 'plus', '✓': 'check', '✕': 'x', '⋯': 'dots', '‹': 'left', '◀': 'left', '›': 'right', '▶': 'right', '▲': 'up', '▼': 'down', '←': 'back', '↗': 'ext', '⬇': 'load' };
  const EMOJI = { '✏': 'pen', '📎': 'clip', '📄': 'file', '📝': 'doc', '🗒': 'note', '💡': 'plus', '⚙': 'gear', '❌': 'x', '⛔': 'stop', '⚠': 'warn', '🔗': 'link', '💻': 'screen', '★': 'star fill', '☆': 'star', '👁': 'eye', '🕘': 'clock', '🎓': 'cap', '📢': 'horn', '🗓': 'cal', '🔔': 'bell', '🔕': 'belloff', '📷': 'photo', '🖼': 'photo', '🎬': 'file', '🎞': 'file', '🎵': 'file', '🎤': 'file', '🔒': 'lock', '🟢': 'dot fill ok', '✅': 'check ok', '🔁': 'repeat', '📚': 'book', '📌': 'pin', '👤': 'person', '🏫': 'room', '↪': 'move', '👋': '' };
  const RE = new RegExp('(' + Object.keys({ ...SIGNS, ...EMOJI }).join('|') + ')\\uFE0F?', 'gu');
  const HOSTS = 'button,h2,h3,b,label,summary,span,div';
  const SKIP = 'p,a,.hw,.note,.lesson .muted,textarea,select,svg,.p-src,.p-skip,#tabs,#glisse-tabs,.ux-toast,.sb-toast,[style*="pre-wrap"]';
  const NAMES = { 'star fill': 'Убрать из избранного', star: 'Добавить в избранное', note: 'Заметка', gear: 'Изменить пару', dots: 'Ещё действия', x: 'Закрыть', left: 'Назад', right: 'Вперёд', link: 'Подключиться' };
  const LONE = { 'star fill': 'starred', star: 'star', note: 'note', gear: 'gear' };

  function icon(kind) {
    const [name, ...cls] = kind.split(' ');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', ['p-ic', name === 'star' || name === 'warn' ? name : '', ...cls].filter(Boolean).join(' '));
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', PATHS[name]);
    if (name === 'dots') path.setAttribute('stroke-width', '2.6');
    svg.append(path);
    return svg;
  }
  const hidden = (text) => { const s = document.createElement('span'); s.className = 'p-src'; s.textContent = text; return s; };

  function convert(node) {
    const host = node.parentElement;
    if (!host || !host.matches(HOSTS) || host.closest(SKIP)) return;
    const text = node.data;
    RE.lastIndex = 0;
    if (!RE.test(text)) return;
    RE.lastIndex = 0;
    const control = !!host.closest('button,h3,summary');
    const out = [];
    let at = 0;
    let lone = null;
    for (const m of text.matchAll(RE)) {
      const kind = SIGNS[m[1]] !== undefined ? (control ? SIGNS[m[1]] : null) : EMOJI[m[1]];
      if (kind === null) continue;
      let from = m.index, to = m.index + m[0].length;
      while (from > at && text[from - 1] === ' ') from--;
      while (text[to] === ' ') to++;
      const before = text.slice(at, from);
      if (before) out.push(document.createTextNode(before));
      if (kind) {
        const svg = icon(kind);
        if (before || at > 0) svg.classList.add('gap-l');
        if (to < text.length) svg.classList.add('gap-r');
        if (kind === 'right' && host.tagName === 'H3') svg.classList.add('go');
        out.push(svg);
        lone = kind;
      }
      out.push(hidden(text.slice(from, to)));
      at = to;
    }
    if (!out.length) return;
    if (at < text.length) out.push(document.createTextNode(text.slice(at)));
    const single = !out.some((n) => n.nodeType === 3) && host.childNodes.length === 1;
    node.replaceWith(...out);
    if (host.tagName !== 'BUTTON') return;
    if (single && lone) {
      if (LONE[lone]) host.dataset.lone = LONE[lone];
      if (NAMES[lone] && (!host.hasAttribute('aria-label') || host.dataset.autoLabel)) { host.setAttribute('aria-label', NAMES[lone]); host.dataset.autoLabel = '1'; }
    }
  }

  // Дата уже стоит в заголовке группы «Сегодня · Вторник, …», поэтому в названии карточки ДЗ она скрывается
  function trimDates(root) {
    for (const b of root.querySelectorAll('.hw-group ~ .hwc > b')) {
      const last = b.lastChild;
      const m = last && last.nodeType === 3 && / · \d{2}\.\d{2}\.\d{4}$/.exec(last.data);
      if (!m) continue;
      last.data = last.data.slice(0, m.index);
      b.append(hidden(m[0]));
    }
  }

  function scan(root) {
    if (root.nodeType === 3) return convert(root);
    if (root.nodeType !== 1 || root.closest(SKIP)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) convert(n);
  }
  const view = document.getElementById('view');
  new MutationObserver((records) => {
    try {
      for (const r of records) for (const n of r.addedNodes) if (n.isConnected) scan(n);
      if (view) trimDates(view);
    } catch (e) {}
  }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
})();
