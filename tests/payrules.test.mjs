import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_rules';
const TODAY = new Date().toISOString().slice(0, 10);
const y = Number(TODAY.slice(0, 4)), mo = Number(TODAY.slice(5, 7));
const iso = (d) => d.toISOString().slice(0, 10);
const PREV_START = iso(new Date(Date.UTC(y, mo - 2, 1)));
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
const n = (v) => Number(v);
let admin, hr, fin, sup, oasis, cid, E = {};
const build = (who, m) => q(who, 'select payroll_build($1) id', [m]).then((r) => r[0].id);
const line = async (id, emp) => (await admin.query('select * from payroll_lines where run_id=$1 and employee_id=$2', [id, emp])).rows[0];

before(async () => {
  await setup('nasaq_rules', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_rules' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  // a worker with approved presence last month
  E.a = (await one("select employee_id id from attendance where company_id=$1 and state='approved' and status='present' and work_date >= $2 group by employee_id order by count(*) desc limit 1", [cid, PREV_START])).id;
});
after(async () => { await admin.end(); await closePools(); });

test('pay rules start at 1.5 / 1000 / 15, finance may read them, only HR may change them, values are checked', async () => {
  const r = (await q(hr, 'select * from pay_rules()'))[0];
  assert.deepEqual([n(r.overtime_multiplier), n(r.advance_from), n(r.leave_from)], [1.5, 1000, 15]);
  assert.equal(n((await q(fin, 'select * from pay_rules()'))[0].overtime_multiplier), 1.5);
  await rejects(q(sup, 'select * from pay_rules()'), /NOT_ALLOWED/);
  await rejects(q(fin, 'select set_pay_rules(2, 1000, 15)'), /NOT_ALLOWED/);
  await rejects(q(sup, 'select set_pay_rules(2, 1000, 15)'), /NOT_ALLOWED/);
  await rejects(q(hr, 'select set_pay_rules(0.5, 1000, 15)'), /BAD_RATE/);
  await rejects(q(hr, 'select set_pay_rules(3.5, 1000, 15)'), /BAD_RATE/);
  await rejects(q(hr, 'select set_pay_rules(1.5, 50, 15)'), /BAD_LIMIT/);
  await rejects(q(hr, 'select set_pay_rules(1.5, 9000, 15)'), /BAD_LIMIT/);
  await rejects(q(hr, 'select set_pay_rules(1.5, 1000, 0)'), /BAD_LIMIT/);
  await rejects(q(hr, 'select set_pay_rules(1.5, 1000, 15.5)'), /BAD_LIMIT/);
  await rejects(q(hr, 'update pay_settings set overtime_multiplier = 3'), /permission denied/);
  assert.equal(n((await q(hr, 'select * from pay_rules()'))[0].overtime_multiplier), 1.5);   // nothing above changed anything
});

test('a new overtime factor reaches the next build, and each run keeps the factor it was built with', async () => {
  const before = await build(hr, PREV_START);
  const l1 = await line(before, E.a);
  assert.equal(n(l1.overtime_mult), 1.5);
  await q(hr, 'select set_pay_rules(2, 1000, 15)');
  // the draft built with 1.5 is now out of date: approval would be refused as STALE_RUN, so HR rebuilds
  const fp = (await admin.query('select fingerprint from payroll_runs where id=$1', [before])).rows[0].fingerprint;
  const now = (await q(hr, 'select payroll_fingerprint($1) f', [PREV_START]))[0].f;
  assert.notEqual(fp, now);
  const again = await build(hr, PREV_START);
  const l2 = await line(again, E.a);
  assert.equal(n(l2.overtime_mult), 2);
  assert.equal(n(l2.overtime_pay), Math.round(n(l2.overtime_hours) * n(l2.daily_wage) / 8 * 2 * 100) / 100);
  assert.equal(n(l2.net), n(l2.base) + n(l2.overtime_pay) + n(l2.allowances) - n(l2.penalties) - n(l2.advance_deduction));
  // labor cost follows the run's own factor
  const [lc] = await q(hr, `select sum(overtime_pay) ot from labor_cost($1, ($1::date + interval '1 month - 1 day')::date)`, [PREV_START]);
  const [lt] = (await admin.query('select sum(overtime_pay) ot from payroll_lines where run_id=$1', [again])).rows;
  assert.ok(Math.abs(n(lc.ot) - n(lt.ot)) < 100, `${lc.ot} vs ${lt.ot}`);
  await q(hr, 'select set_pay_rules(1.5, 1000, 15)');
});

test('the approval limits are editable and apply to requests made afterwards', async () => {
  const worker = (await admin.query("select e.id from employees e where e.company_id=$1 and e.status='active' and not exists (select 1 from requests r where r.employee_id=e.id and r.kind='advance') order by e.id limit 1", [cid])).rows[0].id;
  const adv = (amt) => q(hr, "select submit_request($1,'advance',null,null,null,$2,2,'') id", [worker, amt]);
  const id1 = (await adv(800))[0].id;
  assert.equal((await admin.query('select steps from requests where id=$1', [id1])).rows[0].steps, 1);   // under 1000: HR only
  await q(hr, 'select cancel_request($1, $2)', [id1, 'test']).catch(() => admin.query("update requests set state='cancelled' where id=$1", [id1]));
  await q(hr, 'select set_pay_rules(1.5, 500, 15)');
  const id2 = (await adv(800))[0].id;
  assert.equal((await admin.query('select steps from requests where id=$1', [id2])).rows[0].steps, 2);   // now finance also signs
  assert.equal((await admin.query('select steps from requests where id=$1', [id1])).rows[0].steps, 1);   // the old request keeps its chain
  const audited = (await admin.query("select count(*)::int c from audit_log where table_name='approval_flows' and company_id=$1", [cid])).rows[0].c;
  assert.ok(audited >= 2);
  await q(hr, 'select set_pay_rules(1.5, 1000, 15)');
});

test('allowances and penalties: entered by HR, counted in the run, a penalty never takes more than the pay', async () => {
  await rejects(q(fin, "select add_adjustment($1,$2,'allowance',100,'x')", [E.a, PREV_START]), /NOT_ALLOWED/);
  await rejects(q(sup, "select add_adjustment($1,$2,'allowance',100,'x')", [E.a, PREV_START]), /NOT_ALLOWED/);
  await rejects(q(oasis, "select add_adjustment($1,$2,'allowance',100,'x')", [E.a, PREV_START]), /NOT_ALLOWED|NOT_FOUND/);
  await rejects(q(hr, "select add_adjustment($1,$2,'bonus',100,'x')", [E.a, PREV_START]), /kind_check/);
  await rejects(q(hr, "select add_adjustment($1,$2,'allowance',0,'x')", [E.a, PREV_START]), /amount_check/);
  await rejects(q(hr, "select add_adjustment($1,$2,'allowance',100,'   ')", [E.a, PREV_START]), /note_check/);
  await rejects(q(hr, "select add_adjustment($1,'2020-01-01','allowance',100,'x')", [E.a]), /BAD_MONTH/);
  await rejects(q(hr, "select add_adjustment($1,$2,'allowance',100,'x')", [999999, PREV_START]), /NOT_FOUND/);

  const base = await build(hr, PREV_START);
  const l0 = await line(base, E.a);
  await q(hr, "select add_adjustment($1,$2,'allowance',150,'بدل انتقال')", [E.a, PREV_START]);
  await q(hr, "select add_adjustment($1,$2,'penalty',50,'تأخير')", [E.a, PREV_START]);
  // the draft is now stale until it is rebuilt
  const fp = (await admin.query('select fingerprint from payroll_runs where id=$1', [base])).rows[0].fingerprint;
  assert.notEqual(fp, (await q(hr, 'select payroll_fingerprint($1) f', [PREV_START]))[0].f);
  const id = await build(hr, PREV_START);
  const l1 = await line(id, E.a);
  assert.equal(n(l1.allowances), 150); assert.equal(n(l1.penalties), 50); assert.equal(n(l1.penalties_asked), 50);
  assert.equal(n(l1.net), n(l0.net) + 150 - 50);
  // a huge penalty is cut to the pay it comes from, and the request is still on record
  const rows = await q(hr, "select id from payroll_adjustments where employee_id=$1 and kind='penalty'", [E.a]);
  await q(hr, 'select remove_adjustment($1)', [rows[0].id]);
  for (let i = 0; i < 3; i++) await q(hr, "select add_adjustment($1,$2,'penalty',5000,'خصم كبير')", [E.a, PREV_START]);
  const id2 = await build(hr, PREV_START);
  const l2 = await line(id2, E.a);
  assert.equal(n(l2.penalties_asked), 15000);
  assert.equal(n(l2.penalties), n(l2.base) + n(l2.overtime_pay) + n(l2.allowances));
  assert.ok(n(l2.net) >= 0);
});

test('an adjustment for a worker with no pay line stops the build instead of being lost', async () => {
  const idle = (await admin.query(`select e.id from employees e where e.company_id=$1 and e.status='active'
     and not exists (select 1 from attendance a where a.employee_id=e.id and a.work_date >= $2)
     and not exists (select 1 from assignments a where a.employee_id=e.id and a.during && daterange($2::date, ($2::date + interval '1 month')::date))
     order by e.id limit 1`, [cid, PREV_START])).rows[0];
  if (!idle) return;                                               // every worker had something that month in this data
  await q(hr, "select add_adjustment($1,$2,'allowance',10,'لا سطر')", [idle.id, PREV_START]);
  await rejects(build(hr, PREV_START), /ADJ_NO_LINE/);
  const ids = await q(hr, 'select id from payroll_adjustments where employee_id=$1', [idle.id]);
  for (const r of ids) await q(hr, 'select remove_adjustment($1)', [r.id]);
});

test('after approval or payment the month takes no more adjustments, and nothing is written directly', async () => {
  await admin.query('delete from payroll_adjustments where company_id=$1', [cid]);
  const id = await build(hr, PREV_START);
  await admin.query("update payroll_runs set state='approved' where id=$1", [id]);
  await rejects(q(hr, "select add_adjustment($1,$2,'allowance',10,'متأخر')", [E.a, PREV_START]), /MONTH_LOCKED/);
  await admin.query("update payroll_runs set state='draft' where id=$1", [id]);
  await q(hr, "select add_adjustment($1,$2,'allowance',10,'ok')", [E.a, PREV_START]);
  const [adj] = await q(hr, 'select id from payroll_adjustments where employee_id=$1', [E.a]);
  await admin.query("update payroll_runs set state='approved' where id=$1", [id]);
  await rejects(q(hr, 'select remove_adjustment($1)', [adj.id]), /MONTH_LOCKED/);
  await admin.query("update payroll_runs set state='draft' where id=$1", [id]);
  await rejects(q(hr, 'delete from payroll_adjustments'), /permission denied/);
  await rejects(q(hr, "insert into payroll_adjustments(tenant_id,company_id,employee_id,month,kind,amount,note) values (1,1,1,'2026-01-01','allowance',1,'x')"), /permission denied/);
  assert.equal((await q(sup, 'select * from payroll_adjustments')).length, 0);
  assert.equal((await q(oasis, 'select * from payroll_adjustments where company_id=$1', [cid])).length, 0);
  assert.ok((await q(fin, 'select * from payroll_adjustments')).length >= 1);
});

test('switching an action off for HR is honoured by the new functions', async () => {
  await q(hr, "select set_permission('add_adjustment', false)");
  await rejects(q(hr, "select add_adjustment($1,$2,'allowance',10,'x')", [E.a, PREV_START]), /ACTION_OFF/);
  await q(hr, "select set_permission('add_adjustment', true)");
  await q(hr, "select set_permission('set_pay_rules', false)");
  await rejects(q(hr, 'select set_pay_rules(1.5, 1000, 15)'), /ACTION_OFF/);
  await q(hr, "select set_permission('set_pay_rules', true)");
});
