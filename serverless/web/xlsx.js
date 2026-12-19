// Минимальный генератор .xlsx без внешних библиотек: один лист, текст и числа, ZIP без сжатия.
// XLSX.build(rows, { sheet, widths }) -> Uint8Array. rows: массив строк, значения: строка, число или пусто.
(function (root) {
  const enc = (s) => new TextEncoder().encode(s);
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const [name, data] of files) {
      const n = enc(name), crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
      local.setUint16(10, 0, true); local.setUint16(12, 0x0021, true); local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
      local.setUint16(26, n.length, true); local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), n, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, 0, true); c.setUint16(14, 0x0021, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, n.length, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), n);
      offset += 30 + n.length + data.length;
    }
    const size = central.reduce((s, x) => s + x.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(offset + size + 22);
    let at = 0;
    for (const x of all) { out.set(x, at); at += x.length; }
    return out;
  }

  function build(rows, opts) {
    opts = opts || {};
    const sheet = esc(String(opts.sheet || 'Лист1').slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
    const widths = opts.widths || [];
    let cols = '';
    widths.forEach((w, i) => { cols += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; });
    let data = '', maxCol = 0;
    rows.forEach((row, r) => {
      let cells = '';
      row.forEach((v, c) => {
        if (v === null || v === undefined || v === '') return;
        const ref = col(c) + (r + 1);
        if (typeof v === 'number' && Number.isFinite(v)) cells += '<c r="' + ref + '"><v>' + v + '</v></c>';
        else cells += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
        if (c > maxCol) maxCol = c;
      });
      data += '<row r="' + (r + 1) + '">' + cells + '</row>';
    });
    const dim = 'A1:' + col(maxCol) + Math.max(1, rows.length);
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const files = [
      ['[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ['_rels/.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', head + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + sheet + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', head + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
      ['xl/worksheets/sheet1.xml', head + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="' + dim + '"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15.75"/>' + (cols ? '<cols>' + cols + '</cols>' : '') + '<sheetData>' + data + '</sheetData></worksheet>'],
    ];
    return zip(files.map(([n, s]) => [n, enc(s)]));
  }

  // Строки для выгрузки: одно занятие (ФИО, Курс, Факультет) и все занятия клуба (те же три столбца, затем занятия и итог)
  const byName = (a, b) => String(a.fio).localeCompare(String(b.fio), 'ru');
  const msk = (t) => { const d = new Date(t + 3 * 3600000), p = (n) => String(n).padStart(2, '0'); return { date: p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) + '.' + d.getUTCFullYear(), short: p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) }; };
  const head3 = ['ФИО', 'Курс', 'Факультет'];
  const course = (v) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : String(v || ''));
  function sessionRows(attendees) {
    return [head3, ...attendees.slice().sort(byName).map((a) => [a.fio, course(a.course), a.faculty])];
  }
  function clubRows(sessions, people) {
    const cols = sessions.map((s) => { const d = msk(s.startedAt).short; return s.title.includes(d) ? s.title : s.title + ' (' + d + ')'; });
    const rows = [[...head3, ...cols, 'Всего занятий']];
    for (const p of people.slice().sort(byName)) {
      const marks = sessions.map((s) => (p.visits.has(s.id) ? '+' : ''));
      rows.push([p.fio, course(p.course), p.faculty, ...marks, p.visits.size]);
    }
    return rows;
  }
  const fileName = (parts) => parts.filter(Boolean).join(' ').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) + '.xlsx';

  root.XLSX = { build, sessionRows, clubRows, fileName, msk, widths: { session: [32, 8, 26], clubBase: [32, 8, 26] } };
})(typeof window !== 'undefined' ? window : globalThis);
