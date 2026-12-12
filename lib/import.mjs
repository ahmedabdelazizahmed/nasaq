// Reads an uploaded .xlsx or .csv into plain rows. The file is untrusted: size, entry sizes and row counts are limited, and only values are read (never formulas or macros).
import { unzipSync } from 'fflate';
import { readSheet } from 'read-excel-file/node';

export const LIMITS = { bytes: 2 * 1024 * 1024, rows: 2000, entries: 200, unzipped: 30 * 1024 * 1024, text: 200 };
export class ImportError extends Error { constructor(code) { super(code); this.code = code; } }

// header names people use, in Arabic and English, mapped to the fields of the import
const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s_\-().:/‎‏⁦⁩]/g, '');
const SYN = {
  code: ['code', 'الكود', 'كود', 'رقمالعامل', 'رقمالموظف', 'employeecode', 'workercode'],
  name_ar: ['namear', 'namearabic', 'arabicname', 'الاسمبالعربي', 'الاسمعربي', 'اسمالعامل', 'الاسم', 'name'],
  name_en: ['nameen', 'nameenglish', 'englishname', 'الاسمبالإنجليزي', 'الاسمبالانجليزي', 'الاسمإنجليزي'],
  job_ar: ['jobar', 'jobarabic', 'المهنةبالعربي', 'المهنةعربي', 'المهنة', 'job', 'trade'],
  job_en: ['jobenglish', 'joben', 'المهنةبالإنجليزي', 'المهنةبالانجليزي', 'المهنةإنجليزي'],
  site: ['site', 'الموقع', 'موقعالعمل', 'sitename'],
  wage: ['dailywage', 'dailywagesar', 'wage', 'الأجراليومي', 'الاجراليومي', 'الأجر', 'الاجر', 'اليومية'],
  start: ['startdate', 'start', 'تاريخالبداية', 'تاريخالبدء', 'يبدأمن'],
};
const FIELD = Object.fromEntries(Object.entries(SYN).flatMap(([f, list]) => list.map((h) => [norm(h), f])));
export const TEMPLATE_HEADERS = { ar: ['الكود', 'الاسم بالعربي', 'الاسم بالإنجليزي', 'المهنة بالعربي', 'المهنة بالإنجليزي', 'الموقع', 'الأجر اليومي', 'تاريخ البداية'], en: ['Code', 'Name (Arabic)', 'Name (English)', 'Job (Arabic)', 'Job (English)', 'Site', 'Daily wage', 'Start date'] };

const clean = (v) => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  let s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)) : String(v);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, LIMITS.text + 1);                              // one over the limit, so the database can say "too long" instead of silently cutting
};

function csvRows(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const out = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; if (out.length > LIMITS.rows + 20) throw new ImportError('TOO_MANY_ROWS'); }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
}

export async function parseUpload(input, fileName = '') {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length === 0) throw new ImportError('FILE_BAD');
  if (buf.length > LIMITS.bytes) throw new ImportError('FILE_TOO_BIG');
  let table;
  if (buf[0] === 0x50 && buf[1] === 0x4B) {                        // a zip: read as .xlsx, after looking at what is inside without unpacking it
    let total = 0, count = 0;
    try {
      unzipSync(new Uint8Array(buf), { filter: (f) => { count++; total += f.originalSize; if (count > LIMITS.entries || f.originalSize > LIMITS.unzipped || total > LIMITS.unzipped) throw new ImportError('FILE_TOO_BIG'); return false; } });
    } catch (e) { throw e instanceof ImportError ? e : new ImportError('FILE_BAD'); }
    try { table = await readSheet(buf); } catch { throw new ImportError('FILE_BAD'); }
  } else if (/\.xlsx$/i.test(fileName) && !/\.csv$/i.test(fileName)) {
    throw new ImportError('FILE_BAD');                              // says xlsx but is not a zip
  } else {
    const text = buf.toString('utf8');
    if (text.includes('\u0000')) throw new ImportError('FILE_BAD'); // binary data
    table = csvRows(text);
  }
  const head = table.slice(0, 15).findIndex((r) => r.some((c) => FIELD[norm(c)] === 'code'));
  if (head < 0) throw new ImportError('NO_HEADER');
  const fields = table[head].map((c) => FIELD[norm(c)] ?? null);
  const ignored = table[head].filter((c, i) => !fields[i] && clean(c)).map(clean);
  if (!fields.includes('name_ar') && !fields.includes('wage') && !fields.includes('job_ar')) throw new ImportError('NO_HEADER');
  const rows = [];
  for (let i = head + 1; i < table.length; i++) {
    const rec = { row: i + 1 };
    let any = false;
    fields.forEach((f, j) => { if (f && !(f in rec)) { const v = clean(table[i][j]); if (v !== '') any = true; rec[f] = v; } });
    if (any) rows.push(rec);
    if (rows.length > LIMITS.rows) throw new ImportError('TOO_MANY_ROWS');
  }
  if (rows.length === 0) throw new ImportError('IMPORT_EMPTY');
  return { rows, ignored };
}
