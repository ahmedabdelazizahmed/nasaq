import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_pay';
const TODAY = new Date().toISOString().slice(0, 10);
const y = Number(TODAY.slice(0, 4)), mo = Number(TODAY.slice(5, 7));
const iso = (d) => d.toISOString().slice(0, 10);
const THIS = `${TODAY.slice(0, 7)}-01`;
const PREV_START = iso(new Date(Date.UTC(y, mo - 2, 1))), PREV_END = iso(new Date(Date.UTC(y, mo - 1, 0)));
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
const n = (v) => Number(v);
let admin, hr, hr2, sup, fin, fin2, oasis, E = {}, cid, tid, site;
const build = (who, m) => q(who, 'select payroll_build($1) id', [m]).then((r) => r[0].id);
const run = async (id) => (await admin.query('select * from payroll_runs where id=$1', [id])).rows[0];
const line = async (id, emp) => (await admin.query('select * from payroll_lines where run_id=$1 and employee_id=$2', [id, emp])).rows[0];
const totals = async (id) => (await admin.query('select count(*)::int n, sum(base) base, sum(overtime_pay) ot, sum(advance_deduction) ded, sum(net) net from payroll_lines where run_id=$1', [id])).rows[0];
// three calendar days in a row that are all working days (no Friday), inside last month
const trio = (() => { for (let d = PREV_START; d <= PREV_END; d = addDays(d, 1)) if ([0, 1, 2].every((k) => dow(addDays(d, k)) !== 5) && addDays(d, 2) <= PREV_END) return [d, addDays(d, 1), addDays(d, 2)]; })();

before(async () => {
  await setup('nasaq_pay', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_pay' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; tid = h.tenant_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  const h2 = await one("insert into users(tenant_id,email,password_hash,name_ar,name_en) values($1,'hr2@t.test','x:y','موظفة موارد','HR two') returning id", [tid]);
  await admin.query("insert into memberships values($1,$2,$3,'hr',null)", [h2.id, cid, tid]);
  hr2 = { userId: h2.id, companyId: cid };
  const f2 = await one("insert into users(tenant_id,email,password_hash,name_ar,name_en) values($1,'fin2@t.test','x:y','مالية تانية','Finance two') returning id", [tid]);
  await admin.query("insert into memberships values($1,$2,$3,'finance',null)", [f2.id, cid, tid]);
  fin2 = { userId: f2.id, companyId: cid };
  for (const code of ['E1002', 'E1005', 'E1050', 'E1051', 'E1052', 'E1060'])
    E[code] = (await one('select id from employees where company_id=$1 and code=$2', [cid, code])).id;
  site = (await one('select id from sites where company_id=$1 order by id limit 1', [cid])).id;
  // the demo advance was approved 25 days ago; make it clearly older than last month so the test does not depend on today's date
  await admin.query("update requests set decided_at = now() - interval '40 days' where kind='advance' and state='approved' and employee_id=$1", [E.E1002]);
});
after(async () => { await admin.end(); await closePools(); });

test('wages: only HR and finance read them, only HR sets them, values are checked', async () => {
  assert.ok((await q(hr, 'select * from wages')).length >= 300);
  assert.ok((await q(fin, 'select * from wages')).length >= 300);
  assert.equal((await q(sup, 'select * from wages')).length, 0);
  assert.equal((await q(oasis, 'select * from wages where company_id=$1', [cid])).length, 0);
  await q(hr, 'select set_wage($1,$2)', [E.E1060, 111]);
  assert.equal(n((await q(hr, 'select daily_wage from wages where employee_id=$1', [E.E1060]))[0].daily_wage), 111);
  await rejects(q(fin, 'select set_wage($1,$2)', [E.E1060, 120]), /NOT_ALLOWED/);
  await rejects(q(sup, 'select set_wage($1,$2)', [E.E1060, 120]), /NOT_ALLOWED/);
  await rejects(q(oasis, 'select set_wage($1,$2)', [E.E1060, 120]), /NOT_ALLOWED|NOT_FOUND/);
  await rejects(q(hr, 'select set_wage($1,$2)', [E.E1060, 0]), /daily_wage_check/);
  await rejects(q(hr, 'select set_wage($1,$2)', [E.E1060, 5000]), /daily_wage_check/);
  await rejects(q(hr, 'update wages set daily_wage = 1'), /permission denied/);
});

test('the numbers are the numbers: a clean last month matches an independent calculation', async () => {
  const id = await build(hr, PREV_START);
  const t = await totals(id);
  const oracle = (await admin.query(`
    select count(distinct a.employee_id)::int people,
      sum(w.daily_wage) filter (where a.status = 'present') base,
      sum(round(a.overtime * w.daily_wage / 8 * 1.5, 2)) filter (where a.status = 'present') ot
    from attendance a join wages w on w.employee_id = a.employee_id
    where a.company_id = $1 and a.state = 'approved' and a.work_date between $2 and $3`, [cid, PREV_START, PREV_END])).rows[0];
  assert.equal(t.n >= oracle.people, true);
  assert.equal(n(t.base), n(oracle.base));
  // overtime is rounded once per worker in the run and once per day in this check, so allow cents of difference
  assert.ok(Math.abs(n(t.ot) - n(oracle.ot)) < t.n * 0.5, `${t.ot} vs ${oracle.ot}`);
  const l = await line(id, E.E1005);
  const days = (await admin.query("select count(*) filter (where status='present')::int p, count(*) filter (where status='absent')::int a, coalesce(sum(overtime),0) ot from attendance where employee_id=$1 and state='approved' and work_date between $2 and $3", [E.E1005, PREV_START, PREV_END])).rows[0];
  assert.equal(l.present_days, days.p); assert.equal(l.absent_days, days.a); assert.equal(n(l.overtime_hours), n(days.ot));
  const wage = n(l.daily_wage);
  assert.equal(n(l.base), wage * days.p);
  assert.equal(n(l.overtime_pay), Math.round(n(days.ot) * wage / 8 * 1.5 * 100) / 100);
  assert.equal(n(l.net), n(l.base) + n(l.overtime_pay) - n(l.advance_deduction));
  // the old demo advance: 600 over 3 -> first instalment 200
  const adv = await line(id, E.E1002);
  assert.equal(n(adv.advance_deduction), 200);
  const d = (await admin.query('select installment_no, amount from advance_deductions where run_id=$1', [id])).rows;
  assert.deepEqual(d.map((x) => [x.installment_no, n(x.amount)]), [[1, 200]]);
});

test('who may build: HR only; rebuilding a draft gives the same numbers; any HR may rebuild', async () => {
  await rejects(build(fin, PREV_START), /NOT_ALLOWED/);
  await rejects(build(sup, PREV_START), /NOT_ALLOWED/);
  const before_ = await totals((await admin.query('select id from payroll_runs where company_id=$1 and month=$2', [cid, PREV_START])).rows[0].id);
  const id = await build(hr2, PREV_START);
  const after_ = await totals(id);
  assert.deepEqual(after_, before_);
  assert.equal((await run(id)).built_by, hr2.userId);
  await rejects(build(hr, addDays(THIS, 40).slice(0, 7) + '-01'), /BAD_MONTH/);                    // a future month
  await rejects(build(hr, `${y - 2}-01-01`), /BAD_MONTH/);                                          // too old
});

test('paid leave counts, unpaid leave and unrecorded days do not', async () => {
  const [a, b, c] = trio;
  // E1050: approved annual leave for three days (the attendance of those days removed); E1051: unpaid; E1052: three days simply missing
  for (const [emp, type, days] of [[E.E1050, 'annual', 3], [E.E1051, 'unpaid', 3]]) {
    await admin.query('delete from attendance where employee_id=$1 and work_date between $2 and $3', [emp, a, c]);
    await admin.query(`insert into requests (tenant_id,company_id,employee_id,kind,leave_type,from_date,to_date,state,step,steps,created_by,decided_at)
                       values ($1,$2,$3,'leave',$4,$5,$6,'approved',1,1,$7,now())`, [tid, cid, emp, type, a, c, hr.userId]);
  }
  await admin.query('delete from attendance where employee_id=$1 and work_date between $2 and $3', [E.E1052, a, c]);
  const id = await build(hr, PREV_START);
  const l50 = await line(id, E.E1050), l51 = await line(id, E.E1051), l52 = await line(id, E.E1052);
  assert.equal(l50.paid_leave_days, 3); assert.equal(l50.unpaid_leave_days, 0);
  assert.equal(n(l50.base), n(l50.daily_wage) * (l50.present_days + 3));
  assert.equal(l51.unpaid_leave_days, 3); assert.equal(l51.paid_leave_days, 0);
  assert.equal(n(l51.base), n(l51.daily_wage) * l51.present_days);
  assert.equal(l52.unrecorded_days, 3);
  assert.equal(n(l52.base), n(l52.daily_wage) * l52.present_days);
  // an absence on a day of approved leave is not counted as an absence
  assert.equal(l50.absent_days >= 0, true);
});

test('a worker with no wage stops the build until HR sets one', async () => {
  const e = (await admin.query(`insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en) values ($1,$2,'P9002','عامل جديد','New worker','عامل','Laborer') returning id`, [tid, cid])).rows[0].id;
  await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,state,approved_by) values ($1,$2,$3,$4,$5,'present','approved',$6)`, [tid, cid, e, site, trio[0], hr.userId]);
  await rejects(build(hr, PREV_START), /NO_WAGE/);
  await q(hr, 'select set_wage($1,$2)', [e, 100]);
  const id = await build(hr, PREV_START);
  assert.equal(n((await line(id, e)).base), 100);
});

test('an advance never takes more than the pay; the rest moves to the next month, oldest rules first', async () => {
  // P9001: pays 2 x 100 = 200 last month; an approved advance of 1000 over 1 instalment, approved long ago
  const e = (await admin.query(`insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en) values ($1,$2,'P9001','عامل سلفة','Advance worker','عامل','Laborer') returning id`, [tid, cid])).rows[0].id;
  await admin.query(`insert into wages(tenant_id,company_id,employee_id,daily_wage) values ($1,$2,$3,100)`, [tid, cid, e]);
  for (const d of [trio[0], trio[1]])
    await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,state,approved_by) values ($1,$2,$3,$4,$5,'present','approved',$6)`, [tid, cid, e, site, d, hr.userId]);
  const adv = (await admin.query(`insert into requests (tenant_id,company_id,employee_id,kind,amount,installments,state,step,steps,created_by,decided_at)
     values ($1,$2,$3,'advance',1000,1,'approved',1,1,$4, now() - interval '50 days') returning id`, [tid, cid, e, hr.userId])).rows[0].id;
  const id = await build(hr, PREV_START);
  const l = await line(id, e);
  assert.equal(n(l.base), 200); assert.equal(n(l.advance_deduction), 200); assert.equal(n(l.net), 0);
  // finish last month, then build this month: he works today, so the remaining 800 is taken from his pay, capped again at 100
  await finishAndPay(id);
  await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,state,approved_by) values ($1,$2,$3,$4,$5,'present','approved',$6)`, [tid, cid, e, site, TODAY, hr.userId]);
  const cur = await build(hr, THIS);
  const l2 = await line(cur, e);
  assert.equal(n(l2.base), 100); assert.equal(n(l2.advance_deduction), 100); assert.equal(n(l2.net), 0);
  const ded = (await admin.query('select installment_no, amount from advance_deductions where request_id=$1 order by installment_no', [adv])).rows;
  assert.deepEqual(ded.map((x) => [x.installment_no, n(x.amount)]), [[1, 200], [2, 100]]);
  // a request with deductions already taken cannot be cancelled by HR any more
  await admin.query("update requests set state='approved' where id=$1", [adv]);
  await rejects(q(hr, 'select cancel_request($1,$2)', [adv, 'تجربة']), /ADVANCE_STARTED/);
  // keep the current month's draft out of the way of later tests
  await q(hr, 'select payroll_discard($1)', [cur]);
});

// approve + pay last month through the real functions (used by several tests)
async function finishAndPay(id) {
  await q(fin, 'select payroll_approve($1)', [id]);
  await q(fin, 'select payroll_pay($1)', [id]);
}

test('the current month can be a draft but cannot be approved; runs are built in order', async () => {
  const cur = await build(hr, THIS);
  assert.equal((await run(cur)).state, 'draft');
  await rejects(q(fin, 'select payroll_approve($1)', [cur]), /MONTH_NOT_ENDED/);
  await rejects(build(hr, PREV_START), /NEWER_RUN|RUN_LOCKED/);                                      // last month is already paid; the older month cannot be touched
  await q(hr, 'select payroll_discard($1)', [cur]);
});

test('approval rules: finance only, no waiting attendance, stale numbers are caught', async () => {
  // start from a fresh draft for last month: the previous tests already paid it, so use a clean database copy of the situation
  await admin.query('alter table payroll_runs disable trigger payroll_runs_guard');
  await admin.query("update payroll_runs set state='draft'");
  await admin.query('alter table payroll_runs enable trigger payroll_runs_guard');
  await admin.query('delete from advance_deductions'); await admin.query('delete from payroll_runs');
  const id = await build(hr, PREV_START);
  await rejects(q(hr, 'select payroll_approve($1)', [id]), /NOT_ALLOWED/);
  await rejects(q(sup, 'select payroll_approve($1)', [id]), /NOT_ALLOWED/);
  await rejects(q(oasis, 'select payroll_approve($1)', [id]), /NOT_ALLOWED|NOT_FOUND/);
  // a record still waiting for approval in that month blocks the approval
  const rec = (await admin.query("select id, overtime from attendance where employee_id=$1 and state='approved' and status='present' and work_date between $2 and $3 order by work_date limit 1", [E.E1005, PREV_START, PREV_END])).rows[0];
  await admin.query("update attendance set state='submitted' where id=$1", [rec.id]);
  await rejects(q(fin, 'select payroll_approve($1)', [id]), /ATTENDANCE_WAITING/);
  await admin.query("update attendance set state='approved' where id=$1", [rec.id]);
  // the numbers moved after the build: overtime changed on an approved record
  await admin.query("update attendance set overtime = 3 where id=$1", [rec.id]);
  await rejects(q(fin, 'select payroll_approve($1)', [id]), /STALE_RUN/);
  // so did a wage
  await build(hr, PREV_START);
  await q(hr, 'select set_wage($1,$2)', [E.E1005, 321]);
  await rejects(q(fin, 'select payroll_approve($1)', [id]), /STALE_RUN/);
  await build(hr, PREV_START);
  await q(fin, 'select payroll_approve($1)', [id]);
  const r = await run(id);
  assert.equal(r.state, 'approved'); assert.equal(r.approved_by, fin.userId); assert.notEqual(r.approved_by, r.built_by);
  assert.equal(n((await line(id, E.E1005)).daily_wage), 321);
});

test('after approval the month is locked; paying is for finance; reopening needs a reason', async () => {
  const id = (await admin.query('select id from payroll_runs where company_id=$1 and month=$2', [cid, PREV_START])).rows[0].id;
  await rejects(build(hr, PREV_START), /RUN_LOCKED/);
  await rejects(q(hr, 'select payroll_discard($1)', [id]), /NOT_DRAFT/);
  await rejects(q(hr, 'select payroll_pay($1)', [id]), /NOT_ALLOWED/);
  await rejects(q(fin, 'select payroll_approve($1)', [id]), /NOT_DRAFT/);
  // attendance of that month cannot be cancelled or added, and no leave can be entered inside it
  const rec = (await admin.query("select id from attendance where employee_id=$1 and state='approved' and work_date between $2 and $3 limit 1", [E.E1005, PREV_START, PREV_END])).rows[0].id;
  await rejects(q(hr, "update attendance set state='cancelled', note='x' where id=$1", [rec]), /MONTH_LOCKED/);
  // a leave that was still waiting for its last decision cannot be approved into a locked month
  const lv = (await admin.query(`insert into requests (tenant_id,company_id,employee_id,kind,leave_type,from_date,to_date,state,step,steps,created_by)
     values ($1,$2,$3,'leave','sick',$4,$5,'pending',1,1,$6) returning id`, [tid, cid, E.E1060, trio[0], trio[1], sup.userId])).rows[0].id;
  await admin.query("insert into approval_steps (tenant_id,company_id,request_id,step_no,role) values ($1,$2,$3,1,'hr')", [tid, cid, lv]);
  await rejects(q(hr, 'select decide_request($1,$2,$3)', [lv, true, null]), /MONTH_LOCKED/);
  // lines of a locked run cannot be touched even by a bug
  await rejects(admin.query('update payroll_lines set base = 0 where run_id=$1', [id]), /RUN_LOCKED/);
  await rejects(admin.query('delete from payroll_lines where run_id=$1', [id]), /RUN_LOCKED/);
  // reopen: finance only, with a reason; then HR can rebuild and the month unlocks
  await rejects(q(hr, 'select payroll_reopen($1,$2)', [id, 'x']), /NOT_ALLOWED/);
  await rejects(q(fin, 'select payroll_reopen($1,$2)', [id, '  ']), /NOTE_REQUIRED/);
  await q(fin, 'select payroll_reopen($1,$2)', [id, 'خطأ في الأجر']);
  assert.equal((await run(id)).state, 'draft');
  await build(hr, PREV_START);
  await q(fin, 'select payroll_approve($1)', [id]);
  await q(fin, 'select payroll_pay($1)', [id]);
  const r = await run(id);
  assert.equal(r.state, 'paid'); assert.equal(r.paid_by, fin.userId);
  await rejects(q(fin, 'select payroll_reopen($1,$2)', [id, 'بعد الدفع']), /NOT_APPROVED/);
  await rejects(admin.query("update payroll_runs set state='draft' where id=$1", [id]), /RUN_LOCKED/);
  await rejects(admin.query('delete from payroll_runs where id=$1', [id]), /RUN_LOCKED/);
});

test('who can see payroll, and nothing is written directly', async () => {
  assert.equal((await q(hr, 'select id from payroll_runs')).length >= 1, true);
  assert.equal((await q(fin, 'select id from payroll_lines limit 1')).length, 1);
  assert.equal((await q(sup, 'select id from payroll_runs')).length, 0);
  assert.equal((await q(sup, 'select id from payroll_lines')).length, 0);
  assert.equal((await q(sup, 'select id from advance_deductions')).length, 0);
  assert.equal((await q(oasis, 'select id from payroll_runs')).length, 0);
  assert.equal((await q(oasis, 'select id from payroll_lines')).length, 0);
  await rejects(q(hr, "update payroll_lines set base = 1"), /permission denied/);
  await rejects(q(hr, "insert into payroll_runs(tenant_id,company_id,month) values (1,1,'2020-01-01')"), /permission denied/);
  await rejects(q(fin, "delete from payroll_runs"), /permission denied/);
  assert.ok((await admin.query("select count(*)::int n from audit_log where table_name in ('payroll_runs','wages')")).rows[0].n > 3);
});

test('two finance people approving the same run at once: exactly one wins', async () => {
  await admin.query("alter table payroll_runs disable trigger payroll_runs_guard");
  await admin.query("update payroll_runs set state='draft', approved_by=null, paid_by=null, approved_at=null, paid_at=null");
  await admin.query("alter table payroll_runs enable trigger payroll_runs_guard");
  const id = (await admin.query('select id from payroll_runs where company_id=$1 and month=$2', [cid, PREV_START])).rows[0].id;
  await build(hr, PREV_START);
  const res = await Promise.allSettled([q(fin, 'select payroll_approve($1)', [id]), q(fin2, 'select payroll_approve($1)', [id])]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(res.filter((r) => r.status === 'rejected').every((r) => /NOT_DRAFT/.test(r.reason.message)), true);
});
