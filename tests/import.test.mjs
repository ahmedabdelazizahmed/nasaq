import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { zipSync, strToU8 } from 'fflate';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';
import { parseUpload, ImportError, TEMPLATE_HEADERS, LIMITS } from '../lib/import.mjs';
import { xlsxBuffer } from '../lib/xlsx.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_imp';
const TODAY = new Date().toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, sup, fin, oasis, cid, site;
const stage = (who, rows, name = 't.xlsx') => q(who, 'select import_stage($1,$2) id', [name, JSON.stringify(rows)]).then((r) => r[0].id);
const check = (who, id) => q(who, 'select * from import_check($1) order by row_no', [id]);
const apply = (who, id) => q(who, 'select import_apply($1) r', [id]).then((r) => r[0].r);
const count = async () => Number((await admin.query('select count(*) n from employees where company_id=$1', [cid])).rows[0].n);
const empOf = async (code) => (await admin.query('select e.*, w.daily_wage::float wage from employees e left join wages w on w.employee_id=e.id where e.company_id=$1 and e.code=$2', [cid, code])).rows[0];

before(async () => {
  await setup('nasaq_imp', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_imp' });
  await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  site = (await admin.query('select id, name_ar, name_en from sites where company_id=$1 order by id limit 1', [cid])).rows[0];
});
after(async () => { await admin.end(); await closePools(); });

test('only HR can stage, look at or apply an import', async () => {
  const rows = [{ row: 2, code: 'T-PERM', name_ar: 'اختبار', job_ar: 'عامل' }];
  for (const who of [sup, fin]) await rejects(stage(who, rows), /NOT_ALLOWED/);
  const id = await stage(hr, rows);
  for (const who of [sup, fin]) { await rejects(check(who, id), /NOT_ALLOWED/); await rejects(apply(who, id), /NOT_ALLOWED/); }
  assert.equal((await q(sup, 'select id from import_batches')).length, 0, 'a foreman cannot even see the batch');
  assert.equal((await q(fin, 'select id from import_batches')).length, 0);
  await rejects(as(hr, (c) => c.query("insert into import_batches (tenant_id, company_id, created_by, file_name, rows) values (1,1,1,'x','[]')")), /permission denied/);
  await rejects(as(hr, (c) => c.query("insert into employees (tenant_id, company_id, code, name_ar, name_en, job_ar, job_en) values (1,1,'ZZ','a','a','a','a')")), /permission denied|row-level/);
});

test('another customer cannot reach our batch, and our batch never touches their people', async () => {
  const id = await stage(hr, [{ row: 2, code: 'T-ISO', name_ar: 'عزل', job_ar: 'عامل' }]);
  await rejects(check(oasis, id), /NOT_FOUND/); await rejects(apply(oasis, id), /NOT_FOUND/);
  await rejects(q(oasis, 'select import_discard($1)', [id]), /NOT_FOUND/);
  assert.equal((await q(oasis, 'select id from import_batches')).length, 0);
  // the same code in the other customer is a different worker: stage there and apply, ours stays untouched
  const other = await stage(oasis, [{ row: 2, code: 'T-ISO', name_ar: 'غريب', job_ar: 'عامل', wage: '70' }]);
  await apply(oasis, other);
  assert.equal((await check(hr, id))[0].action, 'create', 'our code is still new for us');
  await apply(hr, id);
  const names = (await admin.query("select company_id, name_ar from employees where code='T-ISO' order by company_id")).rows;
  assert.equal(names.length, 2); assert.notEqual(names[0].name_ar, names[1].name_ar);
});

test('the rows are checked one by one and each problem has its own code', async () => {
  const bad = (row) => check(hr, row).then((r) => r[0].problem);
  const one = async (r) => bad(await stage(hr, [{ row: 2, ...r }]));
  assert.equal(await one({ code: '', name_ar: 'ا', job_ar: 'ب' }), 'CODE_MISSING');
  assert.equal(await one({ code: "x'; drop table employees;--", name_ar: 'اختبار', job_ar: 'ب' }), 'CODE_BAD');
  assert.equal(await one({ code: 'T 1', name_ar: 'اختبار', job_ar: 'ب' }), 'CODE_BAD');
  assert.equal(await one({ code: 'T-NEW1', name_ar: '', job_ar: 'ب' }), 'NAME_MISSING');
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: '' }), 'JOB_MISSING');
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'ا'.repeat(121), job_ar: 'ب' }), 'TEXT_LONG');
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: 'ب', site: 'موقع مش موجود' }), 'SITE_UNKNOWN');
  for (const w of ['0', '-5', '2001', 'abc', '10.123', '1e3', '=1+1']) assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: 'ب', wage: w }), 'WAGE_BAD', w);
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: 'ب', start: '31/01/2026', site: site.name_ar }), 'START_BAD');
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: 'ب', start: '2026-02-30', site: site.name_ar }), 'START_BAD');
  assert.equal(await one({ code: 'T-NEW1', name_ar: 'اختبار', job_ar: 'ب', start: addDays(TODAY, 90), site: site.name_ar }), 'START_RANGE');
  const dup = await check(hr, await stage(hr, [{ row: 2, code: 't-d1', name_ar: 'اختبار', job_ar: 'ب' }, { row: 3, code: 'T-D1', name_ar: 'اختبار٢', job_ar: 'ب' }]));
  assert.deepEqual(dup.map((r) => r.problem), ['CODE_DUP', 'CODE_DUP'], 'codes are compared without case');
  const ok = (await check(hr, await stage(hr, [{ row: 2, code: 'T-NEW1', name_ar: ' اختبار ', job_ar: 'ب', wage: '95,5' }])))[0];
  assert.equal(ok.problem, null); assert.equal(Number(ok.wage), 95.5, 'a decimal comma is accepted'); assert.equal(ok.name_ar, 'اختبار', 'spaces are trimmed');
  assert.equal(ok.name_en, 'اختبار', 'English name defaults to the Arabic one');
});

test('a bad row stops the whole batch and nothing is saved', async () => {
  const before_ = await count();
  const id = await stage(hr, [{ row: 2, code: 'T-AON1', name_ar: 'سليم', job_ar: 'عامل', wage: '80' }, { row: 3, code: 'T-AON2', name_ar: 'غلط', job_ar: 'عامل', wage: '9999' }]);
  await rejects(apply(hr, id), /IMPORT_HAS_ERRORS/);
  assert.equal(await count(), before_); assert.equal(await empOf('T-AON1'), undefined);
  assert.equal((await q(hr, 'select state from import_batches where id=$1', [id]))[0].state, 'staged', 'it stays open so it can be looked at');
});

test('a good batch creates workers, wages and assignments, and the numbers match the preview', async () => {
  const start = addDays(TODAY, -3);
  const rows = [
    { row: 2, code: 'T-G1', name_ar: 'محمود سيد', name_en: 'Mahmoud Sayed', job_ar: 'نجار', job_en: 'Carpenter', site: site.name_ar, wage: '120', start },
    { row: 3, code: 't-g2', name_ar: 'علي حسن', job_ar: 'حداد', site: site.name_en.toUpperCase(), wage: '95.50' },
    { row: 4, code: 'T-G3', name_ar: 'من غير أجر', job_ar: 'عامل' },
  ];
  const id = await stage(hr, rows);
  const pre = await check(hr, id);
  assert.deepEqual(pre.map((r) => r.action), ['create', 'create', 'create']); assert.ok(pre.every((r) => !r.problem));
  assert.equal(pre[2].warning, 'NO_WAGE_YET'); assert.equal(pre[1].site_id, site.id, 'site name matches in English and without case');
  const n0 = await count();
  const res = await apply(hr, id);
  assert.deepEqual(res, { created: 3, updated: 0, same: 0 }); assert.equal(await count(), n0 + 3);
  const g1 = await empOf('T-G1');
  assert.equal(g1.name_en, 'Mahmoud Sayed'); assert.equal(g1.wage, 120); assert.equal(g1.status, 'active');
  assert.equal((await empOf('T-G2')).wage, 95.5); assert.equal((await empOf('T-G2')).job_en, 'حداد');
  assert.equal((await empOf('T-G3')).wage, null);
  const a = (await admin.query("select a.site_id, lower(a.during)::text lo, upper(a.during) up from assignments a join employees e on e.id=a.employee_id where e.code='T-G1' and e.company_id=$1", [cid])).rows;
  assert.equal(a.length, 1); assert.equal(a[0].site_id, site.id); assert.equal(a[0].lo, start); assert.equal(a[0].up, null, 'open ended');
  assert.equal((await admin.query("select count(*)::int n from assignments a join employees e on e.id=a.employee_id where e.code='T-G3'")).rows[0].n, 0);
  const b = (await q(hr, 'select state, result from import_batches where id=$1', [id]))[0];
  assert.equal(b.state, 'applied'); assert.deepEqual(b.result, res);
  await rejects(apply(hr, id), /ALREADY_APPLIED/);
  const au = (await admin.query("select table_name, action, user_id from audit_log where company_id=$1 and ((table_name='employees' and after->>'code'='T-G1') or (table_name='import_batches' and row_id=$2))", [cid, id])).rows;
  assert.ok(au.some((r) => r.table_name === 'employees' && r.action === 'insert' && r.user_id === hr.userId), 'the new worker is in the audit log with who did it');
  assert.ok(au.some((r) => r.table_name === 'import_batches' && r.action === 'apply'), 'the import itself is in the audit log');
});

test('importing again is safe: unchanged rows do nothing, and an update only changes what was filled in', async () => {
  const same = [{ row: 2, code: 'T-G1', name_ar: 'محمود سيد', job_ar: 'نجار', wage: '120' }];
  const pre = await check(hr, await stage(hr, same));
  assert.equal(pre[0].action, 'same');
  const n0 = await count();
  assert.deepEqual(await apply(hr, await stage(hr, same)), { created: 0, updated: 0, same: 1 }); assert.equal(await count(), n0);
  const upd = [{ row: 2, code: 'T-G1', wage: '130' }, { row: 3, code: 'T-G2', job_ar: 'حداد مسلح' }, { row: 4, code: 'T-G3', wage: '70' }];
  assert.deepEqual((await check(hr, await stage(hr, upd))).map((r) => r.action), ['update', 'update', 'update']);
  assert.deepEqual(await apply(hr, await stage(hr, upd)), { created: 0, updated: 3, same: 0 });
  const g1 = await empOf('T-G1'); assert.equal(g1.wage, 130); assert.equal(g1.name_ar, 'محمود سيد', 'empty cell means leave as it is'); assert.equal(g1.job_en, 'Carpenter');
  assert.equal((await empOf('T-G2')).job_ar, 'حداد مسلح'); assert.equal((await empOf('T-G2')).wage, 95.5);
  assert.equal((await empOf('T-G3')).wage, 70, 'a wage can be added later');
});

test('the import never moves a worker between sites', async () => {
  const other = (await admin.query('select id, name_ar from sites where company_id=$1 and id<>$2 order by id limit 1', [cid, site.id])).rows[0];
  const pre = await check(hr, await stage(hr, [{ row: 2, code: 'T-G1', site: other.name_ar }]));
  assert.equal(pre[0].warning, 'SITE_NOT_MOVED'); assert.equal(pre[0].action, 'same');
  await apply(hr, await stage(hr, [{ row: 2, code: 'T-G1', site: other.name_ar }]));
  const now = (await admin.query("select a.site_id from assignments a join employees e on e.id=a.employee_id where e.code='T-G1' and e.company_id=$1 and a.during @> current_date", [cid])).rows;
  assert.deepEqual(now.map((r) => r.site_id), [site.id]);
});

test('workers who left cannot be changed by a file', async () => {
  await admin.query("update employees set status='ended' where company_id=$1 and code='T-G3'", [cid]);
  assert.equal((await check(hr, await stage(hr, [{ row: 2, code: 'T-G3', wage: '100' }])))[0].problem, 'ENDED');
  await admin.query("update employees set status='active' where company_id=$1 and code='T-G3'", [cid]);
});

test('limits: empty, not an array, too many rows, one open batch per person, discard', async () => {
  await rejects(q(hr, "select import_stage('x','[]'::jsonb)"), /IMPORT_EMPTY/);
  await rejects(q(hr, `select import_stage('x','{"a":1}'::jsonb)`), /FILE_BAD/);
  await rejects(q(hr, `select import_stage('x','[1,2]'::jsonb)`), /FILE_BAD/);
  await rejects(stage(hr, Array.from({ length: 2001 }, (_, i) => ({ row: i + 2, code: 'X' + i }))), /TOO_MANY_ROWS/);
  const a = await stage(hr, [{ row: 2, code: 'T-L1', name_ar: 'اختبار', job_ar: 'ب' }]);
  const b = await stage(hr, [{ row: 2, code: 'T-L2', name_ar: 'اختبار', job_ar: 'ب' }]);
  await rejects(check(hr, a), /NOT_FOUND/);
  await q(hr, 'select import_discard($1)', [b]);
  await rejects(apply(hr, b), /ALREADY_APPLIED/);
  await rejects(q(hr, 'select import_discard($1)', [b]), /NOT_FOUND/);
  const big = Array.from({ length: 2000 }, (_, i) => ({ row: i + 2, code: 'B-' + String(i).padStart(4, '0'), name_ar: 'عامل ' + i, job_ar: 'عامل', wage: '60' }));
  const res = await apply(hr, await stage(hr, big));
  assert.equal(res.created, 2000);
});

// ---- the file reader ----
const TH = TEMPLATE_HEADERS.ar;
const book = (rows, headers = TH) => xlsxBuffer({ rtl: true, sheet: 'العمال', title: 'قالب', note: 'ملاحظة', columns: headers.map((label) => ({ label, type: 'text', width: 20 })), rows });
const bad = async (buf, name, code) => assert.rejects(parseUpload(buf, name), (e) => e instanceof ImportError && e.code === code, code);

test('reader: a real xlsx in Arabic and in English headings, with numbers, dates and junk columns', async () => {
  const a = await parseUpload(book([['E7001', 'سعيد', 'Saeed', 'سباك', '', site.name_ar, '88.5', TODAY], ['E7002', 'منى', '', 'كهربائي', '', '', '', '']]), 'a.xlsx');
  assert.equal(a.rows.length, 2); assert.deepEqual(a.rows[0], { row: a.rows[0].row, code: 'E7001', name_ar: 'سعيد', name_en: 'Saeed', job_ar: 'سباك', job_en: '', site: site.name_ar, wage: '88.5', start: TODAY });
  const e = await parseUpload(book([['E7003', 'Ali', '45', 'extra']], ['Code', 'Name', 'Daily wage', 'Notes']), 'e.xlsx');
  assert.equal(e.rows[0].name_ar, 'Ali'); assert.equal(e.rows[0].wage, '45'); assert.deepEqual(e.ignored, ['Notes']);
  const id = await stage(hr, a.rows); assert.ok((await check(hr, id)).every((r) => !r.problem));
});

test('reader: csv with a BOM, semicolons, quotes, blank lines and Windows line endings', async () => {
  const r = await parseUpload(Buffer.from('﻿الكود;الاسم;الأجر اليومي\r\nC1;"فلان, الفلاني";90\r\n\r\nC2;"اسم ""مقتبس""";\r\n'), 'a.csv');
  assert.equal(r.rows.length, 2); assert.equal(r.rows[0].name_ar, 'فلان, الفلاني'); assert.equal(r.rows[1].name_ar, 'اسم "مقتبس"'); assert.equal(r.rows[1].wage, '');
});

test('reader: formulas stay text, control characters are removed, long text is flagged not cut', async () => {
  const r = await parseUpload(book([['=cmd|calc', 'اس\u0000‮م', '', 'عا\u0007مل', '', '', '', ''], ['E1', 'ا'.repeat(500), '', 'ب', '', '', '', '']]), 'a.xlsx');
  assert.equal(r.rows[0].code, '=cmd|calc'); assert.equal(r.rows[0].name_ar, 'اسم'); assert.equal(r.rows[0].job_ar, 'عامل');
  const res = await check(hr, await stage(hr, r.rows));
  assert.equal(res[0].problem, 'CODE_BAD', 'a formula-looking code is rejected, never executed'); assert.equal(res[1].problem, 'TEXT_LONG');
});

test('reader: wrong, empty, huge and booby-trapped files are refused with a clear code', async () => {
  await bad(Buffer.alloc(0), 'a.xlsx', 'FILE_BAD');
  await bad(Buffer.from('this is not a spreadsheet'), 'a.xlsx', 'FILE_BAD');
  await bad(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02]), 'a.csv', 'FILE_BAD');
  await bad(Buffer.from('PK\u0003\u0004garbage'), 'a.xlsx', 'FILE_BAD');
  await bad(Buffer.alloc(LIMITS.bytes + 1, 65), 'a.csv', 'FILE_TOO_BIG');
  await bad(Buffer.from('foo,bar\n1,2\n'), 'a.csv', 'NO_HEADER');
  await bad(Buffer.from('code,name_ar\n'), 'a.csv', 'IMPORT_EMPTY');
  await bad(book([]), 'a.xlsx', 'IMPORT_EMPTY');
  const rows = 'code,name_ar\n' + Array.from({ length: 2001 }, (_, i) => `K${i},n`).join('\n');
  await bad(Buffer.from(rows), 'a.csv', 'TOO_MANY_ROWS');
  const bomb = zipSync({ 'xl/big.xml': new Uint8Array(40 * 1024 * 1024) }, { level: 9 });       // 40 MB of zeros that packs to a few KB
  assert.ok(bomb.length < LIMITS.bytes, 'the bomb itself is small enough to be uploaded');
  await bad(Buffer.from(bomb), 'a.xlsx', 'FILE_TOO_BIG');
  const many = zipSync(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`f${i}.txt`, strToU8('x')])));
  await bad(Buffer.from(many), 'a.xlsx', 'FILE_TOO_BIG');
});
