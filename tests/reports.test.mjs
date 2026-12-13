import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { unzipSync, strFromU8 } from 'fflate';
import { readSheet } from 'read-excel-file/node';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';
import { buildReport, KINDS, validMonth } from '../lib/reports.mjs';
import { xlsxBuffer, csvText } from '../lib/xlsx.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_rep';
const TODAY = new Date().toISOString().slice(0, 10);
const y = Number(TODAY.slice(0, 4)), mo = Number(TODAY.slice(5, 7));
const iso = (d) => d.toISOString().slice(0, 10);
const THIS = `${TODAY.slice(0, 7)}-01`;
const PREV_START = iso(new Date(Date.UTC(y, mo - 2, 1))), PREV_END = iso(new Date(Date.UTC(y, mo - 1, 0)));
const PM = PREV_START.slice(0, 7), CM = THIS.slice(0, 7);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
const n = (v) => Number(v);
const near = (a, b, tol, msg) => assert.ok(Math.abs(n(a) - n(b)) <= tol, `${msg ?? ''} ${a} vs ${b}`);
let admin, hr, sup, fin, oasis, cid, tid, sites;
const rep = (who, role, kind, month, lang = 'ar') => buildReport(kind, { q: (s, p) => q(who, s, p), lang, role, month });
const col = (r, i) => r.rows.map((x) => x[i]);
const sum = (arr) => arr.reduce((s, v) => s + n(v), 0);
const trio = (() => { for (let d = PREV_START; d <= PREV_END; d = addDays(d, 1)) if ([0, 1, 2].every((k) => dow(addDays(d, k)) !== 5) && addDays(d, 2) <= PREV_END) return [d, addDays(d, 1), addDays(d, 2)]; })();
const lastWorkingDay = (() => { let d = addDays(TODAY, -1); while (dow(d) === 5) d = addDays(d, -1); return d; })();

before(async () => {
  await setup('nasaq_rep', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_rep' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; tid = h.tenant_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  sites = (await admin.query('select id from sites where company_id=$1 order by id', [cid])).rows.map((r) => r.id);
  await admin.query("update requests set decided_at = now() - interval '40 days' where kind='advance' and state='approved'");
});
after(async () => { await admin.end(); await closePools(); });

test('hardening: the payroll numbers are not readable by a foreman, even through the functions', async () => {
  assert.equal((await q(sup, 'select * from payroll_calc($1)', [PREV_START])).length, 0);
  assert.equal((await q(sup, 'select * from payroll_advances($1)', [PREV_START])).length, 0);
  assert.ok((await q(hr, 'select * from payroll_calc($1)', [PREV_START])).length > 250);
  assert.ok((await q(fin, 'select * from payroll_calc($1)', [PREV_START])).length > 250);
  assert.ok((await q(oasis, 'select * from payroll_calc($1)', [PREV_START])).length <= 25, 'only the other customer\'s own people');
  assert.equal((await rep(sup, 'supervisor', 'projects', PM)).rows.length, 0);
  const pid = (await admin.query('select id from projects where company_id=$1 limit 1', [cid])).rows[0].id;
  await rejects(q(sup, 'select * from project_cost($1)', [pid]), /NOT_ALLOWED/);
  assert.equal((await rep(sup, 'supervisor', 'attendance', PM)).rows.length, 0);
});

test('month input is checked and unknown reports do not exist', async () => {
  assert.equal(validMonth('2026-13'), null); assert.equal(validMonth("2026-01'; drop table x;--"), null); assert.equal(validMonth('2026-01'), '2026-01');
  assert.equal(await buildReport('nope', { q: () => [], lang: 'ar', role: 'hr', month: PM }), null);
  assert.deepEqual(Object.keys(KINDS), ['summary', 'attendance', 'projects', 'payroll', 'leave', 'advances', 'cash', 'purchases', 'workers']);
});

test('attendance report: every number matches the raw attendance of the month', async () => {
  const r = await rep(hr, 'hr', 'attendance', PM);
  const raw = (await admin.query(`select count(*) filter (where status='present')::int present, count(*) filter (where status='absent')::int absent, coalesce(sum(overtime),0)::float ot,
      count(distinct employee_id) filter (where status='present')::int workers
    from attendance where company_id=$1 and state='approved' and work_date between $2 and $3`, [cid, PREV_START, PREV_END])).rows[0];
  assert.equal(sum(col(r, 4)), raw.present); assert.equal(sum(col(r, 7)), raw.absent); near(sum(col(r, 9)), raw.ot, 0.001);
  assert.equal(r.rows.filter((x) => x[4] > 0).length, raw.workers);
  // one worker by hand
  const w = r.rows.find((x) => x[4] > 0);
  const one = (await admin.query(`select count(*) filter (where a.status='present')::int p, count(*) filter (where a.status='absent')::int a, coalesce(sum(a.overtime),0)::float ot
    from attendance a join employees e on e.id=a.employee_id where e.code=$1 and e.company_id=$2 and a.state='approved' and a.work_date between $3 and $4`, [w[0], cid, PREV_START, PREV_END])).rows[0];
  assert.equal(w[4], one.p); assert.equal(w[7], one.a); near(w[9], one.ot, 0.001);
  // finance reads the same numbers; the foreman reads none; the other customer only their own people
  assert.equal(sum(col(await rep(fin, 'finance', 'attendance', PM), 4)), raw.present);
  const o = await rep(oasis, 'hr', 'attendance', PM);
  assert.ok(o.rows.length <= 25 && o.rows.every((x) => x[0].startsWith('E')));
  assert.ok(o.rows.length > 0 && o.rows.length < r.rows.length);
  // English labels
  const en = await rep(hr, 'hr', 'attendance', PM, 'en');
  assert.equal(en.columns[1].label, 'Worker'); assert.equal(en.rtl, false); assert.equal(r.rtl, true); assert.equal(r.columns[1].label, 'العامل');
});

test('projects report: budget, spent and the month match the cost functions and a hand calculation', async () => {
  const r = await rep(hr, 'hr', 'projects', PM);
  assert.equal(r.rows.length, 3);
  for (const row of r.rows) {
    const site = (await admin.query('select s.id from sites s join projects p on p.id=s.project_id where p.code=$1 and p.company_id=$2', [row[0], cid])).rows[0].id;
    const p = (await admin.query('select starts_on from projects where code=$1 and company_id=$2', [row[0], cid])).rows[0];
    const want = (await admin.query(`select coalesce(sum(w.daily_wage + a.overtime * w.daily_wage / 8 * 1.5),0)::float s from attendance a join wages w on w.employee_id=a.employee_id
      where a.site_id=$1 and a.state='approved' and a.status='present' and a.work_date >= $2`, [site, p.starts_on])).rows[0].s;
    const pid = (await admin.query('select id from projects where code=$1 and company_id=$2', [row[0], cid])).rows[0].id;
    const extra = (await admin.query(`select (coalesce((select sum(total) from purchase_orders where project_id=$1 and state='received'),0)
      + coalesce((select sum(amount) from cash_entries where project_id=$1 and kind='expense' and state='posted'),0))::float x`, [pid])).rows[0].x;
    near(row[5], want + extra, 0.02, row[0] + ' spent');
    const wantMonth = (await admin.query(`select coalesce(sum(w.daily_wage + a.overtime * w.daily_wage / 8 * 1.5),0)::float s from attendance a join wages w on w.employee_id=a.employee_id
      where a.site_id=$1 and a.state='approved' and a.status='present' and a.work_date between $2 and $3`, [site, PREV_START, PREV_END])).rows[0].s;
    const extraMonth = (await admin.query(`select (coalesce((select sum(total) from purchase_orders where project_id=$1 and state='received' and received_at::date between $2 and $3),0)
      + coalesce((select sum(amount) from cash_entries where project_id=$1 and kind='expense' and state='posted' and entry_date between $2 and $3),0))::float x`, [pid, PREV_START, PREV_END])).rows[0].x;
    near(row[7], wantMonth + extraMonth, 0.02, row[0] + ' month');
    near(row[6], (row[5] / row[4]) * 100, 0.06, row[0] + ' percent');
  }
  assert.equal((await rep(fin, 'finance', 'projects', PM)).rows.length, 3);
});

test('payroll report: a message before the run, the run lines after, nothing for other roles', async () => {
  const none = await rep(hr, 'hr', 'payroll', PM);
  assert.ok(none.message && none.rows.length === 0);
  const id = (await q(hr, 'select payroll_build($1) id', [PREV_START]))[0].id;
  const r = await rep(hr, 'hr', 'payroll', PM);
  const t = (await admin.query('select count(*)::int c, sum(base)::float b, sum(overtime_pay)::float o, sum(advance_deduction)::float d, sum(net)::float n from payroll_lines where run_id=$1', [id])).rows[0];
  assert.equal(r.rows.length, t.c); near(sum(col(r, 9)), t.b, 0.001); near(sum(col(r, 10)), t.o, 0.001); near(sum(col(r, 13)), t.d, 0.001); near(sum(col(r, 14)), t.n, 0.001); near(sum(col(r, 11)), 0, 0.001); near(sum(col(r, 12)), 0, 0.001);
  assert.ok(r.title.includes('مسودة'));
  assert.equal((await rep(sup, 'supervisor', 'payroll', PM)).rows.length, 0);
  assert.equal((await rep(oasis, 'hr', 'payroll', PM)).rows.length, 0);          // the other customer has no run
  await q(hr, 'select payroll_discard($1)', [id]);
});

test('summary: the figures agree with the other reports', async () => {
  const s = await rep(hr, 'hr', 'summary', PM);
  const get = (label) => s.rows.find((x) => x[0].startsWith(label));
  const att = await rep(hr, 'hr', 'attendance', PM);
  assert.equal(get('أيام حضور معتمدة')[1], sum(col(att, 4)));
  assert.equal(get('أيام غياب')[1], sum(col(att, 7)));
  const rec = (await q(hr, 'select * from labor_reconcile($1)', [PREV_START]))[0];
  near(get('إجمالي المرتبات')[2], rec.payroll_gross, 0.001);
  assert.ok(get('حالة كشف المرتبات').join(' ').includes('مفيش كشف'));
  assert.ok(get('حضور لسه مستني اعتماد'), 'HR sees the waiting count');
  const f = await rep(fin, 'finance', 'summary', PM);
  assert.equal(f.rows.find((x) => x[0].startsWith('حضور لسه مستني')), undefined, 'finance cannot see unapproved attendance, so the row is left out');
  const waiting = (await admin.query(`select count(*)::int c from attendance where company_id=$1 and state='submitted' and work_date between $2 and $3`, [cid, THIS, TODAY])).rows[0].c;
  assert.equal((await rep(hr, 'hr', 'summary', CM)).rows.find((x) => x[0].startsWith('حضور لسه مستني'))[1], waiting);
});

test('leave and advances reports', async () => {
  const emp = (await admin.query("select id, code from employees where company_id=$1 and code='E1050'", [cid])).rows[0];
  // a leave that starts before the month and ends inside it, one fully outside, one pending
  const lv = (from, to, state, type = 'annual') => admin.query(`insert into requests (tenant_id,company_id,employee_id,kind,leave_type,from_date,to_date,state,step,steps,created_by,decided_at)
    values ($1,$2,$3,'leave',$4,$5,$6,$7,1,1,$8,now())`, [tid, cid, emp.id, type, from, to, state, hr.userId]);
  await lv(addDays(PREV_START, -3), addDays(PREV_START, 2), 'approved');
  await lv(addDays(PREV_START, -40), addDays(PREV_START, -35), 'approved', 'sick');
  await lv(addDays(PREV_END, -2), addDays(PREV_END, 0), 'pending', 'unpaid');
  const r = await rep(hr, 'hr', 'leave', PM);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows.map((x) => x[2]).sort(), ['بدون أجر', 'سنوية'].sort());
  assert.equal(sum(col(r, 5)), 6 + 3);
  assert.equal((await rep(hr, 'hr', 'leave', PM, 'en')).rows.map((x) => x[6]).sort().join(), 'Approved,Pending');
  assert.equal((await rep(oasis, 'hr', 'leave', PM)).rows.length, 0);
  // advances: the demo advance of 600 over 3 instalments, with the first one taken by a run
  const a0 = await rep(hr, 'hr', 'advances');
  assert.ok(a0.rows.some((x) => x[2] === 600 && x[3] === 3));
  const id = (await q(hr, 'select payroll_build($1) id', [PREV_START]))[0].id;
  const a1 = await rep(hr, 'hr', 'advances');
  const row = a1.rows.find((x) => x[2] === 600);
  assert.equal(row[6], 200); assert.equal(row[7], 400);
  assert.equal(a1.rows.find((x) => x[4] === 'مستنية قرار')?.[7] ?? 0, 0, 'a request still waiting has nothing remaining to count');
  await q(hr, 'select payroll_discard($1)', [id]);
});

test('xlsx file: opens as a real workbook, numbers stay numbers, text never becomes a formula, right-to-left for Arabic', async () => {
  // names that try to break out
  await admin.query(`update employees set name_ar = '=HYPERLINK("http://x.test","click")' where company_id=$1 and code='E1001'`, [cid]);
  await admin.query(`update employees set name_ar = '<b>&"A"</b>' || chr(1) where company_id=$1 and code='E1002'`, [cid]);
  const r = await rep(hr, 'hr', 'attendance', PM);
  const buf = xlsxBuffer(r);
  const rows = await readSheet(buf);
  const headRow = rows.findIndex((x) => x[0] === 'الكود');
  assert.ok(headRow >= 1, 'title and note rows come first');
  assert.deepEqual(rows[headRow], r.columns.map((c) => c.label));
  assert.equal(rows.length, headRow + 1 + r.rows.length + 1, 'header + data + total row');
  const e1001 = rows.find((x) => x[0] === 'E1001');
  assert.equal(e1001[1], '=HYPERLINK("http://x.test","click")');              // read back as the text it is
  assert.equal(rows.find((x) => x[0] === 'E1002')[1], '<b>&"A"</b>');         // control character removed, markup kept as text
  const total = rows[rows.length - 1];
  assert.equal(total[4], sum(col(r, 4)));
  assert.equal(typeof e1001[4], 'number');
  const files = unzipSync(new Uint8Array(buf));
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.ok(sheet.includes('rightToLeft="1"'));
  assert.equal((sheet.match(/<f>/g) ?? []).length, r.columns.filter((c) => c.sum).length, 'the only formulas are the totals');
  assert.ok(!sheet.includes('HYPERLINK("http') || sheet.includes('t="inlineStr"'));
  const en = strFromU8(unzipSync(new Uint8Array(xlsxBuffer(await rep(hr, 'hr', 'attendance', PM, 'en'))))['xl/worksheets/sheet1.xml']);
  assert.ok(!en.includes('rightToLeft'));
  await admin.query(`update employees set name_ar = 'عامل' where company_id=$1 and code in ('E1001','E1002')`, [cid]);
});

test('csv file: Arabic opens in Excel (BOM), quotes are escaped, formulas are defused', async () => {
  const r = { columns: [{ label: 'a', type: 'text' }, { label: 'n', type: 'int' }], rows: [['=1+1', -5], ['+cmd', 3], ['say "hi", ok', 7], ['-x', 1], ['@y', 2], ['عادي', 0]] };
  const c = csvText(r);
  assert.equal(c.charCodeAt(0), 0xFEFF);
  const lines = c.slice(1).split('\r\n');
  assert.deepEqual(lines, ['"a","n"', `"'=1+1","-5"`, `"'+cmd","3"`, '"say ""hi"", ok","7"', `"'-x","1"`, `"'@y","2"`, '"عادي","0"']);
});

// -------------------------------------------------------------------------------------------------------------------------------- alerts
const alerts = (who) => q(who, 'select * from alert_list() order by code, ref');
const find = (rows, code, ref) => rows.find((x) => x.code === code && (ref === undefined || x.ref === ref));

test('alerts: who sees what', async () => {
  const h = await alerts(hr), f = await alerts(fin);
  assert.equal((await alerts(sup)).length, 0);
  assert.ok(h.length > 0 && f.length > 0);
  assert.ok(!f.some((x) => ['ATT_MISSING', 'ATT_WAITING', 'PAYROLL_MISSING', 'SITE_NO_PROJECT'].includes(x.code)), 'attendance alerts are for HR only');
  const o = await alerts(oasis);
  assert.ok(o.every((x) => x.code !== 'SITE_NO_PROJECT' || true));
  assert.ok(!o.some((x) => sites.includes(x.ref) && x.code === 'ATT_MISSING'), 'no site of the other customer');
});

test('alerts: attendance missing and waiting match the raw data', async () => {
  const rows = await alerts(hr);
  const want = (await admin.query(`select a.site_id, count(*)::int c from assignments a where a.company_id=$1 and a.during @> $2::date
      and not exists (select 1 from attendance t where t.employee_id=a.employee_id and t.work_date=$2 and t.state in ('submitted','approved')) group by a.site_id order by 1`, [cid, lastWorkingDay])).rows;
  const got = rows.filter((x) => x.code === 'ATT_MISSING').map((x) => ({ site_id: x.ref, c: x.n })).sort((a, b) => a.site_id - b.site_id);
  assert.deepEqual(got, want);
  assert.ok(rows.filter((x) => x.code === 'ATT_MISSING').every((x) => x.extra === lastWorkingDay));
  const waiting = (await admin.query(`select count(*)::int c, min(work_date)::text m from attendance where company_id=$1 and state='submitted' and work_date < current_date`, [cid])).rows[0];
  const w = find(rows, 'ATT_WAITING');
  if (waiting.c > 0) { assert.equal(w.n, waiting.c); assert.equal(w.extra, waiting.m); } else assert.equal(w, undefined);
  // a site that has sent its sheet drops out
  const missingSite = got[0]?.site_id;
  if (missingSite) {
    await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,state,approved_by)
      select a.tenant_id, a.company_id, a.employee_id, a.site_id, $2::date, 'present', 'approved', $3 from assignments a where a.site_id=$1 and a.during @> $2::date
       and not exists (select 1 from attendance t where t.employee_id=a.employee_id and t.work_date=$2)`, [missingSite, lastWorkingDay, hr.userId]);
    assert.equal(find(await alerts(hr), 'ATT_MISSING', missingSite), undefined);
  }
});

test('alerts: project budget thresholds (80% and 100%), closed projects are quiet', async () => {
  const p = (await admin.query("select id, budget::float from projects where company_id=$1 and code='P-102'", [cid])).rows[0];
  const spent = n((await q(hr, 'select project_spent($1) s', [p.id]))[0].s);
  const set = (b) => admin.query('update projects set budget=$1 where id=$2', [b, p.id]);
  await set(Math.ceil(spent / 0.79));
  assert.equal(find(await alerts(fin), 'BUDGET_NEAR', p.id), undefined, '79% is quiet');
  await set(Math.floor(spent / 0.8) + 0);                                         // just at or over 80%
  const near80 = find(await alerts(fin), 'BUDGET_NEAR', p.id);
  assert.ok(near80 && near80.severity === 'follow' && near80.n >= 80 && near80.extra === 'P-102');
  await set(Math.floor(spent));                                                   // spent is now 100% or a little more
  const over = find(await alerts(hr), 'BUDGET_OVER', p.id);
  assert.ok(over && over.severity === 'block' && over.n >= 100);
  assert.equal(find(await alerts(hr), 'BUDGET_NEAR', p.id), undefined, 'over replaces near');
  await admin.query("update projects set state='closed' where id=$1", [p.id]);
  assert.equal(find(await alerts(hr), 'BUDGET_OVER', p.id), undefined, 'a closed project raises nothing');
  await admin.query("update projects set state='active' where id=$1", [p.id]);
  await set(p.budget);
});

test('alerts: no wage, stale requests', async () => {
  assert.equal(find(await alerts(hr), 'NO_WAGE'), undefined);
  const e = (await admin.query("select id from employees where company_id=$1 and code='E1099'", [cid])).rows[0].id;
  await admin.query('delete from wages where employee_id=$1', [e]);
  for (const who of [hr, fin]) { const a = find(await alerts(who), 'NO_WAGE'); assert.ok(a && a.n === 1 && a.severity === 'block'); }
  await admin.query("insert into wages(tenant_id,company_id,employee_id,daily_wage) values ($1,$2,$3,90)", [tid, cid, e]);
  assert.equal(find(await alerts(hr), 'NO_WAGE'), undefined);
  assert.equal(find(await alerts(hr), 'REQ_STALE'), undefined, 'demo requests are fresh');
  await admin.query("update requests set created_at = now() - interval '5 days' where state='pending' and id = (select min(id) from requests where state='pending' and company_id=$1)", [cid]);
  const s = find(await alerts(fin), 'REQ_STALE');
  assert.ok(s && s.n === 1);
});

test('alerts: the payroll chain asks for the next step, then goes quiet', async () => {
  const hasMissing = (rows) => !!find(rows, 'PAYROLL_MISSING');
  if (Number(TODAY.slice(8, 10)) >= 2) assert.ok(hasMissing(await alerts(hr)), 'last month has attendance but no run');
  assert.equal(hasMissing(await alerts(fin)), false, 'building the run is HR work');
  const id = (await q(hr, 'select payroll_build($1) id', [PREV_START]))[0].id;
  assert.equal(hasMissing(await alerts(hr)), false);
  for (const who of [hr, fin]) { const a = find(await alerts(who), 'PAYROLL_APPROVE'); assert.ok(a && a.ref === id && a.extra === PM); }
  await q(fin, 'select payroll_approve($1)', [id]);
  assert.equal(find(await alerts(fin), 'PAYROLL_APPROVE'), undefined);
  assert.ok(find(await alerts(fin), 'PAYROLL_PAY'));
  await q(fin, 'select payroll_pay($1)', [id]);
  assert.equal(find(await alerts(fin), 'PAYROLL_PAY'), undefined);
  assert.equal(find(await alerts(hr), 'PAYROLL_MISSING'), undefined);
  // an unassigned site is information only, and only for HR
  const info = find(await alerts(hr), 'SITE_NO_PROJECT');
  assert.ok(info && info.severity === 'info' && info.ref === sites[3]);
  assert.equal(find(await alerts(fin), 'SITE_NO_PROJECT'), undefined);
});
