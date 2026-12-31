// A small writer of Excel files (.xlsx): a zip of XML parts. Texts are always stored as text, so nothing typed can run as a formula.
import { deflateRawSync } from 'node:zlib';

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = b => { let c = ~0; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) {
  const parts = [], index = []; let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = deflateRawSync(raw), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt16LE(33, 12); h.writeUInt32LE(crc(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); index.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006';
const col = n => (n >= 26 ? col(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26);

// The looks a cell can have, in the order of cellXfs below.
const STYLES = ['text', 'money', 'rate', 'date', 'head', 'bold', 'total', 'title', 'headnum'];
const xf = (num, font, fill, align) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"${align}/></xf>`;
const STYLE_XML = `${HEAD}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="0.00##"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0C637"/></patternFill></fill></fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="9">${xf(0, 0, 0, ' wrapText="1"')}${xf(4, 0, 0, '')}${xf(165, 0, 0, '')}${xf(164, 0, 0, ' horizontal="left"')}${xf(0, 1, 2, ' wrapText="1"')}${xf(0, 1, 0, '')}${xf(4, 1, 0, '')}${xf(0, 2, 0, '')}${xf(0, 1, 2, ' horizontal="right" wrapText="1"')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function cell(c, r, i) {
  if (c == null || c.v == null || c.v === '') return '';
  const at = `r="${col(i)}${r + 1}" s="${STYLES.indexOf(c.s || 'text')}"`;
  if (c.s === 'date') return `<c ${at}><v>${Date.parse(c.v) / 864e5 + 25569}</v></c>`; // Excel counts days from 1900
  if (typeof c.v === 'number') return `<c ${at}>${c.f ? `<f>${esc(c.f)}</f>` : ''}<v>${c.v}</v></c>`;
  return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
}
// sheets: [{ name, widths, rows: [[{ v, s, f }]], table: [first, last] }]; the table rows get a fixed heading and filter buttons.
export function xlsx(sheets) {
  const used = new Set(), names = sheets.map(({ name }) => {
    const base = String(name).replace(/[[\]:*?/\\\u0000-\u001f]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Sheet'; let n = base;
    for (let k = 2; used.has(n.toLowerCase()); k++) n = base.slice(0, 27) + ' ' + k;
    used.add(n.toLowerCase()); return n;
  });
  const sheet = (s, i) => {
    const last = col(s.widths.length - 1), head = s.table?.[0];
    return `${HEAD}<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"${i ? '' : ' tabSelected="1"'}>${s.table ? `<pane ySplit="${head + 1}" topLeftCell="A${head + 2}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews>`
      + `<cols>${s.widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, k) => `<row r="${k + 1}">${r.map((c, j) => cell(c, k, j)).join('')}</row>`).join('')}</sheetData>`
      + `${s.table ? `<autoFilter ref="A${head + 1}:${last}${s.table[1] + 1}"/>` : ''}<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
  };
  const filters = sheets.map((s, i) => s.table ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i].replace(/'/g, "''"))}'!$A$${s.table[0] + 1}:$${col(s.widths.length - 1)}$${s.table[1] + 1}</definedName>` : '').join('');
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filters && `<definedNames>${filters}</definedNames>`}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLE_XML], ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s, i)]),
  ]);
}
