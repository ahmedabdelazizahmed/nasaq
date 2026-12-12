import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_plat';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`));
let admin, owner, horizonHr, horizonSup, oasisHr, ids = {};
const hash = 'x:y';
const addUser = (who, n, role = 'finance', site = null) => q(who, 'select hr_add_user($1,$2,$3,$4,$5,$6) id', [`u${n}@t.test`, 'مستخدم', 'User', hash, role, site]);

before(async () => {
  await setup('nasaq_plat', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_plat' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  owner = { userId: -(await one("select id from platform_owners where email='owner@platform.demo'")).id, companyId: 0 };
  const u = async (email) => (await one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]));
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), o = await u('hr@waha.demo');
  horizonHr = { userId: h.id, companyId: h.company_id }; horizonSup = { userId: s.id, companyId: s.company_id }; oasisHr = { userId: o.id, companyId: o.company_id };
  ids.horizon = h.tenant_id; ids.oasis = o.tenant_id;
  ids.site = (await one('select id from sites where company_id=$1 order by id limit 1', [h.company_id])).id;
});
after(async () => { await admin.end(); await closePools(); });

test('only the owner session can use owner functions', async () => {
  const all = await q(owner, 'select * from owner_tenants()');
  assert.equal(all.length, 6);
  await rejects(q(horizonHr, 'select * from owner_tenants()'), /NOT_OWNER/);
  await rejects(q(horizonSup, 'select owner_set_status(1, $1)', ['suspended']), /NOT_OWNER/);
  await rejects(q({ userId: 1, companyId: 0 }, 'select * from owner_plans()'), /NOT_OWNER/);       // a customer id can never act as owner
  await rejects(q(null, 'select * from owner_plans()'), /NOT_OWNER/);
});

test('customers cannot read plans, owners or the platform log directly', async () => {
  for (const t of ['platform_owners', 'platform_audit', 'plans', 'tenants']) await rejects(q(horizonHr, `select * from ${t}`), /permission denied/);
  await rejects(q(owner, 'select * from platform_owners'), /permission denied/);                   // even the owner goes through functions
});

test('the owner sees counts but no worker data', async () => {
  const row = (await q(owner, 'select * from owner_tenants()')).find((r) => r.id === ids.horizon);
  assert.ok(row.workers >= 300);
  assert.equal((await q(owner, 'select count(*)::int n from employees'))[0].n, 0);
  assert.equal((await q(owner, 'select count(*)::int n from attendance'))[0].n, 0);
});

test('HR sees its own plan and only its own users', async () => {
  const [p] = await q(oasisHr, 'select * from my_plan()');
  assert.equal(p.max_users, 5); assert.equal(p.used_users, 1); assert.equal(p.status, 'trial');
  assert.equal((await q(oasisHr, 'select * from hr_users()')).length, 1);
  await rejects(q(horizonSup, 'select * from my_plan()').then((r) => { if (!r.length) throw new Error('NOT_ALLOWED'); }), /NOT_ALLOWED/);   // a foreman gets nothing
});

test('the user limit stops at the plan size, and a disabled user frees a seat', async () => {
  const added = [];
  for (let i = 0; i < 4; i++) added.push((await addUser(oasisHr, 'a' + i))[0].id);          // 1 + 4 = 5 = Starter limit
  await rejects(addUser(oasisHr, 'a9'), /USER_LIMIT/);
  await q(oasisHr, 'select hr_set_user_active($1,false)', [added[0]]);
  await addUser(oasisHr, 'a10');                                                             // the freed seat is usable
  await rejects(q(oasisHr, 'select hr_set_user_active($1,true)', [added[0]]), /USER_LIMIT/); // re-enabling needs a seat too
  const bought = await q(owner, 'select owner_set_plan($1,1,2)', [ids.oasis]);               // two extra users bought
  await addUser(oasisHr, 'a11');
});

test('two people adding the last seat at once: exactly one wins', async () => {
  const [p] = await q(horizonHr, 'select * from my_plan()');
  const free = p.max_users + p.extra_users - p.used_users;
  for (let i = 0; i < free - 1; i++) await addUser(horizonHr, 'h' + i);
  const r = await Promise.allSettled([addUser(horizonHr, 'race1'), addUser(horizonHr, 'race2')]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(r.find((x) => x.status === 'rejected').reason.message), /USER_LIMIT/);
});

test('the company limit and plan downgrades are checked', async () => {
  await rejects(q(owner, 'select owner_add_company($1,$2,$3)', [ids.oasis, 'ش', 'S']), /COMPANY_LIMIT/);
  await q(owner, 'select owner_set_plan($1,2,0)', [ids.oasis]);                              // Business allows 3
  await q(owner, 'select owner_add_company($1,$2,$3)', [ids.oasis, 'شركة ثانية', 'Second']);
  await rejects(q(owner, 'select owner_set_plan($1,1,0)', [ids.oasis]), /PLAN_TOO_SMALL/);   // cannot shrink below use
  await rejects(q(owner, 'select owner_update_plan(2, 1, 5, 100, 10)'), /PLAN_TOO_SMALL/);
});

test('a suspended customer is locked out at once, and comes back when activated', async () => {
  assert.equal((await q(horizonHr, 'select count(*)::int n from employees'))[0].n >= 300, true);
  await q(owner, "select owner_set_status($1,'suspended')", [ids.horizon]);
  assert.equal((await q(horizonHr, 'select count(*)::int n from employees'))[0].n, 0);
  assert.equal((await q(horizonSup, 'select count(*)::int n from attendance'))[0].n, 0);
  assert.equal((await q(horizonHr, 'select app_role() r'))[0].r, null);
  assert.equal((await admin.query("select blocked from login_lookup('hr@nasaq.demo')")).rows[0].blocked, true);
  await rejects(addUser(horizonHr, 'sus'), /NOT_ALLOWED/);
  await q(owner, "select owner_set_status($1,'active')", [ids.horizon]);
  assert.equal((await q(horizonHr, 'select count(*)::int n from employees'))[0].n >= 300, true);
});

test('an ended trial blocks sign-in until the owner extends it', async () => {
  await admin.query("update tenants set trial_ends = current_date - 1 where id = $1", [ids.oasis]);
  await admin.query("update tenants set status='trial' where id=$1", [ids.oasis]);
  assert.equal((await admin.query("select blocked from login_lookup('hr@waha.demo')")).rows[0].blocked, true);
  assert.equal((await q(oasisHr, 'select app_role() r'))[0].r, null);
  await q(owner, 'select owner_extend_trial($1, 10)', [ids.oasis]);
  assert.equal((await admin.query("select blocked from login_lookup('hr@waha.demo')")).rows[0].blocked, false);
  assert.equal((await q(oasisHr, 'select app_role() r'))[0].r, 'hr');
  await rejects(q(owner, 'select owner_extend_trial($1, 0)', [ids.oasis]), /BAD_TRIAL/);
});

test('HR manages only its own people, never itself, and never a duplicate email', async () => {
  await q(owner, 'select owner_set_plan($1,2,5)', [ids.horizon]);                           // test 6 filled every seat
  const foreman = (await q(horizonHr, 'select * from hr_users()')).find((u) => u.role === 'supervisor');
  await rejects(q(horizonHr, 'select hr_set_user_active($1,false)', [horizonHr.userId]), /SELF_DISABLE/);
  const stranger = (await admin.query("select id from users where email='hr@waha.demo'")).rows[0].id;
  await rejects(q(horizonHr, 'select hr_set_user_active($1,false)', [stranger]), /NOT_ALLOWED/);
  await rejects(q(horizonSup, 'select hr_set_user_active($1,false)', [foreman.id]), /NOT_ALLOWED/);
  await rejects(addUser(horizonSup, 'nope'), /NOT_ALLOWED/);
  await rejects(q(horizonHr, 'select hr_add_user($1,$2,$3,$4,$5,$6)', ['hr@nasaq.demo', 'x', 'x', hash, 'finance', null]), /users_email_key/);
  await rejects(q(horizonHr, 'select hr_add_user($1,$2,$3,$4,$5,$6)', ['sup2@t.test', 'x', 'x', hash, 'supervisor', null]), /memberships_check/);   // a foreman needs a site
});

test('creating a customer builds company, HR user and trial; every owner action is logged', async () => {
  const id = (await q(owner, "select owner_create_tenant('عميل جديد','New Co',1,14,'شركة','Co','new@t.test','مدير','Boss',$1) id", [hash]))[0].id;
  const row = (await q(owner, 'select * from owner_tenants()')).find((r) => r.id === id);
  assert.equal(row.status, 'trial'); assert.equal(row.companies, 1); assert.equal(row.users, 1);
  assert.equal((await admin.query("select blocked from login_lookup('new@t.test')")).rows[0].blocked, false);
  await rejects(q(owner, "select owner_create_tenant('x','x',1,200,'c','c','z@t.test','m','m',$1)", [hash]), /BAD_TRIAL/);
  await q(owner, 'select owner_extend_trial($1, 5)', [id]);
  const log = await q(owner, 'select * from owner_log($1)', [id]);
  assert.deepEqual(log.map((l) => l.action).sort(), ['create_tenant', 'extend_trial']);
  // customer HR actions land in the customer's own audit log
  const mine = await q(horizonHr, "select action from audit_log where table_name='users'");
  assert.ok(mine.some((r) => r.action === 'add_user'));
});
