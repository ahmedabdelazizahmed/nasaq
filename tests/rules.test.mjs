import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools, pool } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_test';
const TODAY = new Date().toISOString().slice(0, 10);
let ids = {};
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const count = async (who, table) => Number((await q(who, `select count(*) from ${table}`))[0].count);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(e.message));

before(async () => {
  await setup('nasaq_test', TODAY);
  const admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_test' });
  await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  for (const [k, e] of [['hr', 'hr@nasaq.demo'], ['sup', 'supervisor@nasaq.demo'], ['fin', 'finance@nasaq.demo'], ['other', 'hr@waha.demo']]) {
    const r = await u(e); ids[k] = { userId: r.id, companyId: r.company_id };
  }
  const sites = (await admin.query('select id from sites where company_id=$1 order by id', [ids.hr.companyId])).rows.map((r) => r.id);
  ids.siteA = sites[0]; ids.siteB = sites[1];
  // start each test worker with a clean day
  const w = (await admin.query('select employee_id from assignments where site_id=$1 order by 1 limit 6', [ids.siteA])).rows.map((r) => r.employee_id);
  ids.workers = w;
  await admin.query("delete from attendance where work_date=$1 and employee_id = any($2)", [TODAY, w]);
  ids.workerB = (await admin.query('select employee_id from assignments where site_id=$1 limit 1', [ids.siteB])).rows[0].employee_id;
  await admin.end();
});
after(closePools);

const add = (who, emp, extra = {}) => {
  const r = { site: ids.siteA, date: TODAY, status: 'present', start: '07:00', end: '16:00', ot: 0, ...extra };
  return as(who, async (c) => (await c.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,start_time,end_time,overtime)
    select tenant_id, company_id, id, $2, $3, $4, $5, $6, $7 from employees where id=$1 returning id`,
    [emp, r.site, r.date, r.status, r.start, r.end, r.ot])).rows[0]?.id);
};

test('one customer never sees another customer', async () => {
  assert.equal(await count(ids.hr, 'employees'), 300);
  assert.equal(await count(ids.other, 'employees'), 25);
  const spy = { userId: ids.other.userId, companyId: ids.hr.companyId };
  for (const t of ['employees', 'attendance', 'documents', 'sites', 'assignments', 'audit_log', 'companies'])
    assert.equal(await count(spy, t), 0, t);
  assert.equal(await count(null, 'employees'), 0, 'nobody signed in');
});

test('the foreman sees and writes only his own site', async () => {
  assert.equal(await count(ids.sup, 'sites'), 1);
  assert.equal(await count(ids.sup, 'employees'), 100);
  assert.equal(await count(ids.sup, 'documents'), 0);
  assert.equal((await q(ids.sup, 'select count(*) from attendance where site_id <> $1', [ids.siteA]))[0].count, '0');
  await rejects(add(ids.sup, ids.workers[0], { site: ids.siteB }), /row-level security|NOT_ASSIGNED/);
  await rejects(q(ids.sup, 'select password_hash from users'), /permission denied/);
  await rejects(q(ids.sup, 'delete from attendance'), /permission denied/);
});

test('finance reads approved hours only and writes nothing', async () => {
  assert.equal((await q(ids.fin, "select count(*) from attendance where state <> 'approved'"))[0].count, '0');
  await rejects(add(ids.fin, ids.workers[0]), /row-level security|NOT_ASSIGNED/);
});

test('a worker cannot be recorded twice for the same hours', async () => {
  await add(ids.sup, ids.workers[1]);
  await rejects(add(ids.sup, ids.workers[1]), /attendance_no_overlap/);
  await rejects(add(ids.hr, ids.workers[1], { site: ids.siteB, start: '12:00', end: '18:00' }), /attendance_no_overlap/);
  await rejects(add(ids.sup, ids.workers[1], { status: 'absent' }), /attendance_no_overlap/);
  await add(ids.sup, ids.workers[2], { end: '11:00' });                                   // half a day here
  await add(ids.hr, ids.workers[2], { site: ids.siteB, start: '12:00', end: '16:00' });   // and half there
});

test('two people saving the same worker at the same moment: exactly one wins', async () => {
  const results = await Promise.allSettled([add(ids.sup, ids.workers[3]), add(ids.hr, ids.workers[3])]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});

test('edit, approve, lock, cancel, and every step is kept', async () => {
  const id = await add(ids.sup, ids.workers[4]);
  const upd = (who, set, p = []) => as(who, async (c) => (await c.query(`update attendance set ${set} where id=$1`, [id, ...p])).rowCount);
  assert.equal(await upd(ids.sup, 'overtime=2'), 1);
  await rejects(upd(ids.sup, "state='approved'"), /NOT_ALLOWED/);
  assert.equal(await upd(ids.hr, "state='approved'"), 1);
  await rejects(upd(ids.sup, 'overtime=3'), /APPROVED_LOCKED/);
  await rejects(upd(ids.hr, 'overtime=3'), /APPROVED_LOCKED/);
  await rejects(upd(ids.hr, "state='cancelled'"), /APPROVED_LOCKED/);          // a reason is required
  assert.equal(await upd(ids.hr, "state='cancelled', note=$2", ['wrong worker']), 1);
  await rejects(upd(ids.hr, "state='submitted'"), /CANCELLED_LOCKED/);
  await add(ids.sup, ids.workers[4]);                                          // the slot is free again
  const log = await q(ids.hr, "select action, before->>'state' b, after->>'state' a from audit_log where table_name='attendance' and row_id=$1 order by id", [id]);
  assert.deepEqual(log.map((l) => l.a), ['submitted', 'submitted', 'approved', 'cancelled']);
});

test('HR cannot approve a record she entered herself', async () => {
  const id = await add(ids.hr, ids.workers[5]);
  await rejects(q(ids.hr, "update attendance set state='approved' where id=$1", [id]), /SELF_APPROVE/);
});

test('no attendance for a future day', async () => {
  const d = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await rejects(add(ids.sup, ids.workers[0], { date: d }), /FUTURE_DATE/);
});

test('a worker cannot be assigned to two sites on the same day', async () => {
  const move = (who) => q(who, `insert into assignments(tenant_id,company_id,employee_id,site_id,during)
    select tenant_id, company_id, id, $2, daterange($3, null) from employees where id=$1`, [ids.workers[0], ids.siteB, TODAY]);
  await rejects(move(ids.hr), /assignment_no_overlap/);
  await rejects(move(ids.sup), /row-level security|assignment_no_overlap/);
});
