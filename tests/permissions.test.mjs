import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_perm';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const call = (who, sql, p) => q(who, sql, p).then((r) => r[0]);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, sup, fin, other, cid;
const letter = (who = hr) => q(who, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['in', TODAY, 'جهة', 'موضوع للاختبار', '', null]);
const cash = (who = fin) => q(who, "select cash_add('topup',$1,'topup','اختبار',$2,null) id", [10, TODAY]);

before(async () => {
  await setup('nasaq_perm', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_perm' }); await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; other = { userId: o.id, companyId: o.company_id };
});
after(async () => { await admin.end(); await closePools(); });

test('nothing is switched off at the start, and only HR can see or change the switches', async () => {
  const list = await q(hr, 'select * from permission_list()');
  assert.ok(list.length >= 30); assert.ok(list.every((r) => r.allowed)); assert.deepEqual([...new Set(list.map((r) => r.role))].sort(), ['finance', 'hr']);
  assert.equal((await q(fin, 'select * from my_denials()')).length, 0);
  for (const who of [fin, sup]) { await rejects(q(who, 'select * from permission_list()'), /NOT_ALLOWED/); await rejects(q(who, "select set_permission('cash_add', false)"), /NOT_ALLOWED/); }
  await rejects(q(hr, "select set_permission('no_such_action', false)"), /NOT_FOUND/);
  await rejects(q(hr, "select set_permission('guard', false)"), /NOT_FOUND/);                   // the gate and the permission functions are not on the list, so they cannot be switched off
  await rejects(q(hr, "select set_permission('set_permission', false)"), /NOT_FOUND/);
  await rejects(as(hr, (c) => c.query("insert into permission_denials (tenant_id, company_id, role, action) values (1,1,'finance','cash_add')")), /permission denied/);
  await rejects(as(hr, (c) => c.query('select * from permission_denials')), /permission denied/);
});

test('switching an action off stops it in the database, only for that role and that customer, and switching on restores it', async () => {
  const mine = (await cash())[0].id; await letter();
  await q(hr, "select set_permission('cash_add', false)");
  await rejects(cash(), /ACTION_OFF/);
  assert.deepEqual((await q(fin, 'select * from my_denials()')).map((r) => r.my_denials), ['cash_add']);
  assert.equal((await q(hr, 'select * from my_denials()')).length, 0, 'HR is not affected by a finance switch');
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','وقود',$2,null)", [1, TODAY]), /ACTION_OFF/);     // every kind of cash entry is the same action
  await letter();                                                                              // other actions still work
  await q(fin, "select cash_void($1,$2)", [mine, 'سبب كافي للاختبار']);   // another finance action is untouched
  await q(hr, "select set_permission('cash_add', false)");                                      // twice is harmless
  await q(hr, "select set_permission('cash_add', true)");
  await cash();
  assert.equal((await q(fin, 'select * from my_denials()')).length, 0);
});

test('a switch applies only inside the customer that set it', async () => {
  await q(hr, "select set_permission('add_letter', false)");
  await rejects(letter(hr), /ACTION_OFF/);
  assert.ok((await letter(other)).length === 1, 'another customer is unaffected');
  assert.equal((await q(other, 'select * from my_denials()')).length, 0);
  await q(other, "select set_permission('add_letter', false)");
  await q(hr, "select set_permission('add_letter', true)");
  await rejects(letter(other), /ACTION_OFF/); await letter(hr);
  await q(other, "select set_permission('add_letter', true)");
});

test('switching off a step does not break a bigger action that does the same work inside', async () => {
  await q(hr, "select set_permission('add_contract', false)");
  const c = (await call(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7) id', ['مرشح صلاحيات', '', 'عامل', '', 'other', 90, ''])).id;
  await q(hr, 'select move_candidate($1,$2)', [c, 'interview']); await q(hr, 'select move_candidate($1,$2)', [c, 'offer']);
  const site = (await admin.query('select id from sites where company_id=$1 limit 1', [cid])).rows[0].id;
  await q(hr, 'select hire_candidate($1,$2,$3,$4,$5,$6,$7)', [c, 'PERM-1', site, 100, TODAY, 'open', null]);
  assert.equal((await admin.query("select count(*)::int n from contracts k join employees e on e.id=k.employee_id where e.code='PERM-1'")).rows[0].n, 1, 'hiring still makes its contract');
  const w = (await admin.query("select id from employees where code='PERM-1'")).rows[0].id;
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w, 'open', TODAY, null]), /ACTION_OFF/);
  await q(hr, "select set_permission('add_contract', true)");
  await q(hr, "select set_permission('hire_candidate', false)");
  const c2 = (await call(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7) id', ['مرشح ٢', '', 'عامل', '', 'other', 90, ''])).id;
  await q(hr, 'select move_candidate($1,$2)', [c2, 'interview']); await q(hr, 'select move_candidate($1,$2)', [c2, 'offer']);
  await rejects(q(hr, 'select hire_candidate($1,$2,$3,$4,$5,$6,$7)', [c2, 'PERM-2', site, 100, TODAY, 'open', null]), /ACTION_OFF/);
  assert.equal((await admin.query("select count(*)::int n from employees where code='PERM-2'")).rows[0].n, 0);
  await q(hr, "select set_permission('hire_candidate', true)");
});

test('the audit log shows who changed the switches, is HR only, filters, pages, and cannot be edited', async () => {
  await q(hr, "select set_permission('cash_void', false)"); await q(hr, "select set_permission('cash_void', true)");
  const rows = await q(hr, "select * from audit_view('permission_denials', null, null, null, 50, 0)");
  assert.ok(rows.length >= 2 && rows.every((r) => r.table_name === 'permission_denials' && r.user_name_ar));
  assert.deepEqual([...new Set(rows.map((r) => r.action))].sort(), ['delete', 'insert']);
  for (const who of [fin, sup]) { await rejects(q(who, 'select * from audit_view(null,null,null,null,50,0)'), /NOT_ALLOWED/); await rejects(q(who, 'select * from audit_filters()'), /NOT_ALLOWED/); }
  const all = await q(hr, 'select * from audit_view(null,null,null,null,100,0)'); const total = Number(all[0].total);
  assert.ok(all.length <= 100 && total >= all.length);
  assert.equal((await q(hr, 'select * from audit_view(null,null,null,null,1,0)')).length, 1);
  assert.equal((await q(hr, 'select * from audit_view(null,null,null,null,100000,0)')).length, Math.min(50, total), 'an oversize page is cut back to the default');
  const p2 = await q(hr, 'select * from audit_view(null,null,null,null,5,5)'); assert.ok(p2.length <= 5 && (total <= 5 || p2.length > 0));
  const byUser = await q(hr, 'select * from audit_view(null,$1,null,null,100,0)', [hr.userId]); assert.ok(byUser.length > 0 && byUser.every((r) => r.user_name_ar));
  assert.equal((await q(hr, 'select * from audit_view(null,$1,null,null,100,0)', [999999])).length, 0);
  assert.equal((await q(hr, "select * from audit_view(null,null,$1,$1,100,0)", [TODAY])).length > 0, true, 'a one-day range includes today');
  const tomorrow = new Date(Date.now() + 86400e3 * 3).toISOString().slice(0, 10);
  assert.equal((await q(hr, 'select * from audit_view(null,null,$1,null,100,0)', [tomorrow])).length, 0);
  assert.ok(all.every((r) => r.id != null));
  const mine = await q(other, 'select * from audit_view(null,null,null,null,100,0)'); assert.ok(mine.every((r) => !all.some((a) => a.id === r.id)), 'another customer sees none of these rows');
  const f = await q(hr, 'select * from audit_filters()'); assert.ok(f.some((x) => x.kind === 'table' && x.value === 'permission_denials') && f.some((x) => x.kind === 'user' && Number(x.value) === hr.userId));
  assert.ok(f.filter((x) => x.kind === 'user').every((x) => x.value !== String(other.userId)), 'users of another customer are not listed');
  await rejects(as(hr, (c) => c.query('update audit_log set action=$1', ['x'])), /permission denied/);
  await rejects(as(hr, (c) => c.query('delete from audit_log')), /permission denied/);
  await rejects(as(hr, (c) => c.query("insert into audit_log (tenant_id, company_id, table_name, row_id, action) values (1,1,'x',1,'y')")), /permission denied/);
});
