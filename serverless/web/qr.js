// Минимальный генератор QR-кода без внешних библиотек: байтовый режим, уровни L и M, версии 1-6 (до 106 байт на уровне M).
// QR.matrix(text, level, mask) -> массив строк из 0/1; QR.svg(text, opts) -> строка SVG с тихой зоной и белым фоном.
(function (root) {
  const EXP = new Array(512), LOG = new Array(256);
  (function () {
    let x = 1;
    for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  function generator(n) {
    let p = [1];
    for (let i = 0; i < n; i++) {
      const q = new Array(p.length + 1).fill(0);
      for (let j = 0; j < p.length; j++) { q[j] ^= p[j]; q[j + 1] ^= mul(p[j], EXP[i]); }
      p = q;
    }
    return p;
  }
  function remainder(data, n) {
    const g = generator(n), r = new Array(n).fill(0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      if (f) for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f);
    }
    return r;
  }
  // [байт коррекции на блок, блоков в группе 1, данных в блоке, блоков в группе 2, данных в блоке]
  const BLOCKS = {
    L: [null, [7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0], [18, 2, 68, 0, 0]],
    M: [null, [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0], [16, 4, 27, 0, 0]],
  };
  const FORMAT_BITS = { L: 1, M: 0 };
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];
  const MAX_VERSION = 6;

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
    const s = unescape(encodeURIComponent(text)), out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function dataCodewords(level, v) { const t = BLOCKS[level][v]; return t[1] * t[2] + t[3] * t[4]; }

  function encode(bytes, level, v) {
    const cap = dataCodewords(level, v) * 8, bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(4, 4); push(bytes.length, 8);
    for (const b of bytes) push(b, 8);
    for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) { let w = 0; for (let j = 0; j < 8; j++) w = (w << 1) | bits[i + j]; words.push(w); }
    for (let pad = 0xec; words.length < cap / 8; pad ^= 0xec ^ 0x11) words.push(pad);
    return words;
  }
  function interleave(words, level, v) {
    const [ec, b1, d1, b2, d2] = BLOCKS[level][v], blocks = [];
    let pos = 0;
    for (let i = 0; i < b1 + b2; i++) {
      const len = i < b1 ? d1 : d2, data = words.slice(pos, pos + len);
      pos += len;
      blocks.push({ data, ec: remainder(data, ec) });
    }
    const out = [], max = Math.max(d1, d2);
    for (let i = 0; i < max; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
    for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.ec[i]);
    return out;
  }

  function build(codewords, level, v, mask) {
    const size = 17 + 4 * v;
    const m = Array.from({ length: size }, () => new Array(size).fill(0));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const setFn = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = dark ? 1 : 0; fn[y][x] = true; } };
    for (let i = 0; i < size; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const pos = ALIGN[v];
    for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    const format = (mk) => {
      const data = (FORMAT_BITS[level] << 3) | mk;
      let rem = data << 10;
      for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
      const bits = ((data << 10) | rem) ^ 0x5412, bit = (i) => ((bits >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) setFn(8, i, bit(i));
      setFn(8, 7, bit(6)); setFn(8, 8, bit(7)); setFn(7, 8, bit(8));
      for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i));
      setFn(8, size - 8, true);
    };
    format(0);
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fn[y][x] && k < codewords.length * 8) { m[y][x] = (codewords[k >>> 3] >>> (7 - (k & 7))) & 1; k++; }
      }
    }
    const inverts = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    const withMask = (mk) => {
      const c = m.map((r) => r.slice());
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && inverts[mk](x, y)) c[y][x] ^= 1;
      return c;
    };
    const applyFormat = (c, mk) => {
      const save = m.map((r) => r.slice());
      format(mk);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (fn[y][x]) c[y][x] = m[y][x];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) m[y][x] = save[y][x];
      return c;
    };
    const candidate = (mk) => applyFormat(withMask(mk), mk);
    if (mask !== undefined && mask !== null) return candidate(mask);
    let best = null, bestScore = Infinity;
    for (let mk = 0; mk < 8; mk++) {
      const c = candidate(mk), s = penalty(c);
      if (s < bestScore) { best = c; bestScore = s; }
    }
    return best;
  }

  function penalty(c) {
    const n = c.length;
    let score = 0, dark = 0;
    const line = (get) => {
      let run = 1, prev = get(0), hist = [get(0)];
      for (let i = 1; i < n; i++) {
        const cur = get(i);
        hist.push(cur);
        if (cur === prev) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else { run = 1; prev = cur; }
      }
      const s = hist.join('');
      for (const pat of ['10111010000', '00001011101']) { let at = s.indexOf(pat); while (at >= 0) { score += 40; at = s.indexOf(pat, at + 1); } }
    };
    for (let y = 0; y < n; y++) line((i) => c[y][i]);
    for (let x = 0; x < n; x++) line((i) => c[i][x]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (c[y][x]) dark++;
      if (x + 1 < n && y + 1 < n && c[y][x] === c[y][x + 1] && c[y][x] === c[y + 1][x] && c[y][x] === c[y + 1][x + 1]) score += 3;
    }
    const total = n * n;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  function matrix(text, level, mask) {
    level = level || 'M';
    if (!BLOCKS[level]) throw new Error('QR: неизвестный уровень коррекции');
    const bytes = utf8(String(text));
    for (let v = 1; v <= MAX_VERSION; v++) {
      if (4 + 8 + bytes.length * 8 > dataCodewords(level, v) * 8) continue;
      return build(interleave(encode(bytes, level, v), level, v), level, v, mask);
    }
    throw new Error('QR: текст слишком длинный');
  }

  function svg(text, opts) {
    opts = opts || {};
    let m = null;
    for (const level of opts.level ? [opts.level] : ['M', 'L']) { try { m = matrix(text, level); break; } catch (e) { if (level === 'L' || opts.level) throw e; } }
    const n = m.length, quiet = 4, full = n + quiet * 2;
    let d = '';
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!m[y][x]) { x++; continue; }
        let e = x;
        while (e < n && m[y][e]) e++;
        d += 'M' + (x + quiet) + ' ' + (y + quiet) + 'h' + (e - x) + 'v1h-' + (e - x) + 'z';
        x = e;
      }
    }
    return "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " + full + ' ' + full + "' width='" + (opts.size || 280) + "' height='" + (opts.size || 280) + "' shape-rendering='crispEdges' role='img' aria-label='QR-код'><rect width='" + full + "' height='" + full + "' fill='#fff'/><path d='" + d + "' fill='#000'/></svg>";
  }

  root.QR = { matrix, svg };
})(typeof window !== 'undefined' ? window : globalThis);
