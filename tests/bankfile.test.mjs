import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_bank';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, fin, sup, oasis, cid, tid, run;

before(async () => {
  await setup('nasaq_bank', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_bank' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; tid = h.tenant_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  // an old, closed month with three workers: two get paid, one nets zero
  run = (await one("insert into payroll_runs(tenant_id,company_id,month,state) values($1,$2,'2020-01-01','draft') returning id", [tid, cid])).id;
  const emps = (await admin.query('select id from employees where company_id=$1 order by code limit 3', [cid])).rows;
  for (const [i, base] of [250, 100.5, 0].entries())
    await admin.query('insert into payroll_lines(tenant_id,company_id,run_id,employee_id,present_days,paid_leave_days,unpaid_leave_days,absent_days,unrecorded_days,overtime_hours,daily_wage,base,overtime_pay) values($1,$2,$3,$4,1,0,0,0,0,0,$5,$5,0)', [tid, cid, run, emps[i].id, base]);
});
after(async () => { await admin.end(); await closePools(); });

test('the simulated bank file is refused for a draft, and only finance can ask', async () => {
  await rejects(q(fin, 'select * from payroll_bank_file($1)', [run]), /RUN_NOT_FINAL/);
  await admin.query("update payroll_runs set state='approved' where id=$1", [run]);
  for (const who of [hr, sup]) await rejects(q(who, 'select * from payroll_bank_file($1)', [run]), /NOT_ALLOWED/);
  await rejects(q(oasis, 'select * from payroll_bank_file($1)', [run]), /NOT_ALLOWED|NOT_FOUND/);
  await rejects(q(fin, 'select * from payroll_bank_file($1)', [999999]), /NOT_FOUND/);
});

test('it lists only workers with something to pay, numbered, with the right total; and it can be switched off', async () => {
  const rows = await q(fin, 'select seq, code, net::float net from payroll_bank_file($1)', [run]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.seq), [1, 2]);
  assert.equal(rows.reduce((s, r) => s + Math.round(r.net * 100), 0) / 100, 350.5);
  await admin.query("update payroll_runs set state='paid' where id=$1", [run]);
  assert.equal((await q(fin, 'select * from payroll_bank_file($1)', [run])).length, 2);   // still available after payment
  await q(hr, "select set_permission('payroll_bank_file', false)");
  await rejects(q(fin, 'select * from payroll_bank_file($1)', [run]), /ACTION_OFF/);
  await q(hr, "select set_permission('payroll_bank_file', true)");
  assert.equal((await q(fin, 'select * from payroll_bank_file($1)', [run])).length, 2);
});
