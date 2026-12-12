// A small .xlsx writer (one sheet). Text is always stored as text, never as a formula, so a name that starts with "=" cannot run in Excel.
import { zipSync, strToU8 } from 'fflate';

const esc = (s) => String(s).replace(/[^\u0009\u000A\u000D -퟿-�]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i) => { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

// style ids (see styles.xml below): 0 normal, 1 bold header, 2 money, 3 integer, 4 title, 5 note, 6 bold money total, 7 bold integer total, 8 bold text total, 9 decimal(1)
const STYLE = { text: 0, money: 2, int: 3, dec: 9 };

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.0"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA5B1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>
<xf numFmtId="1" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// report: { title, note, sheet, rtl, columns: [{ label, type: 'text'|'money'|'int'|'dec', width, sum }], rows: [[...]] }
export function xlsxBuffer(report) {
  const { title, note, columns, rows, rtl } = report;
  const out = [];
  let r = 1;
  const text = (c, rr, v, s) => `<c r="${col(c)}${rr}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  if (title) { out.push(`<row r="${r}">${text(0, r, title, 4)}</row>`); r++; }
  if (note) { out.push(`<row r="${r}">${text(0, r, note, 5)}</row>`); r++; }
  if (title || note) r++;                                             // a blank row before the table
  const headRow = r;
  out.push(`<row r="${r}" ht="24" customHeight="1">${columns.map((c, i) => text(i, r, c.label, 1)).join('')}</row>`); r++;
  const first = r;
  for (const row of rows) {
    out.push(`<row r="${r}">${columns.map((c, i) => {
      const v = row[i];
      if (v === null || v === undefined || v === '') return '';
      if (c.type !== 'text' && Number.isFinite(Number(v))) return `<c r="${col(i)}${r}" s="${STYLE[c.type]}"><v>${Number(v)}</v></c>`;
      return text(i, r, v, 0);
    }).join('')}</row>`); r++;
  }
  const last = r - 1;
  if (columns.some((c) => c.sum) && rows.length) {
    out.push(`<row r="${r}">${columns.map((c, i) => {
      if (i === 0) return text(0, r, report.totalLabel ?? 'Total', 8);
      if (!c.sum) return `<c r="${col(i)}${r}" s="8"/>`;
      const total = rows.reduce((s, row) => s + (Number(row[i]) || 0), 0);
      return `<c r="${col(i)}${r}" s="${c.type === 'money' ? 6 : 7}"><f>SUM(${col(i)}${first}:${col(i)}${last})</f><v>${total}</v></c>`;
    }).join('')}</row>`); r++;
  }
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join('')}</cols>
<sheetData>${out.join('')}</sheetData></worksheet>`;
  const name = esc((report.sheet ?? 'Report').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report');
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet,
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
}

// CSV that opens in Excel with Arabic text (BOM). A text starting with = + - @ gets a leading quote so it cannot run as a formula.
export function csvText(report) {
  const cell = (v, type) => { if (v === null || v === undefined) return '""'; let s = String(v); if (type === 'text' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [report.columns.map((c) => cell(c.label, 'x')).join(','), ...report.rows.map((row) => row.map((v, i) => cell(v, report.columns[i].type)).join(','))];
  return '﻿' + lines.join('\r\n');
}
