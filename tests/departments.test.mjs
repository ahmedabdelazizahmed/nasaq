import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_dept';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, fin, sup, oasis, cid, emp;

before(async () => {
  await setup('nasaq_dept', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_dept' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  emp = (await admin.query('select id, code from employees where company_id=$1 and department_id is null limit 1', [cid])).rows[0]
     ?? (await admin.query('select id, code from employees where company_id=$1 limit 1', [cid])).rows[0];
});
after(async () => { await admin.end(); await closePools(); });

const add = (who, code, ar, en, parent = null, head = null) => q(who, 'select add_department($1,$2,$3,$4,$5) id', [code, ar, en, parent, head]).then((r) => r[0].id);

test('only HR can change departments; HR and finance can read; others see nothing', async () => {
  const id = await add(hr, 'T1', 'قسم تجربة', 'Test dept');
  for (const who of [fin, sup]) {
    await rejects(q(who, "select add_department('ZZ','اختبار','Test',null,null)"), /NOT_ALLOWED/);
    await rejects(q(who, 'select set_department($1,$2,$3,null,null)', [id, 'اسم جديد', 'New name']), /NOT_ALLOWED/);
    await rejects(q(who, 'select remove_department($1)', [id]), /NOT_ALLOWED/);
    await rejects(q(who, 'select set_employee_department($1,$2)', [[emp.id], id]), /NOT_ALLOWED/);
  }
  assert.ok((await q(fin, 'select * from departments where id=$1', [id])).length === 1);
  assert.equal((await q(sup, 'select * from departments')).length, 0);
  assert.equal((await q(oasis, 'select * from departments')).length, 0);
  await rejects(as(hr, (c) => c.query("insert into departments(tenant_id,company_id,code,name_ar,name_en) values (1,1,'HACK','هاك','Hack')")), /permission denied/);
});

test('code and name rules, and unique code per company', async () => {
  await rejects(add(hr, 'a', 'قسم', 'Dept'), /departments_code_check/);
  await rejects(add(hr, 'TOOLONGCODE-123', 'قسم', 'Dept'), /departments_code_check/);
  await rejects(add(hr, 'OK1', 'ق', 'Dept'), /departments_name_check/);
  await rejects(add(hr, 'OK1', 'قسم', ' '), /departments_name_check/);
  await add(hr, 'dup', 'قسم', 'Dept');                     // stored upper-case
  await rejects(add(hr, 'DUP', 'قسم تاني', 'Other'), /departments_code_unique/);
  assert.equal((await q(hr, "select code from departments where code='DUP'")).length, 1);
});

test('a department can never end up under itself, however far down', async () => {
  const a = await add(hr, 'CY-A', 'قسم أ', 'Dept AA');
  const b = await add(hr, 'CY-B', 'قسم ب', 'Dept BB', a);
  const c = await add(hr, 'CY-C', 'قسم ج', 'Dept CC', b);
  await rejects(q(hr, 'select set_department($1,$2,$3,$4,null)', [a, 'قسم أ', 'Dept AA', a]), /DEPT_CYCLE/);
  await rejects(q(hr, 'select set_department($1,$2,$3,$4,null)', [a, 'قسم أ', 'Dept AA', c]), /DEPT_CYCLE/);
  await rejects(q(hr, 'select set_department($1,$2,$3,$4,null)', [b, 'قسم ب', 'Dept BB', c]), /DEPT_CYCLE/);
  await rejects(as(hr, (cl) => cl.query('update departments set parent_id = id where id = $1', [a])), /permission denied|departments_not_own_parent/);
  // moving down a branch that is not its own is fine
  await q(hr, 'select set_department($1,$2,$3,$4,null)', [c, 'قسم ج', 'Dept CC', a]);
  assert.equal((await q(hr, 'select parent_id from departments where id=$1', [c]))[0].parent_id, a);
});

test('the head must be a working employee of the same company', async () => {
  await rejects(add(hr, 'HD1', 'قسم', 'Dept', null, 99999999), /BAD_HEAD/);
  const other = (await admin.query('select id from employees where company_id <> $1 limit 1', [cid])).rows[0];
  await rejects(add(hr, 'HD2', 'قسم', 'Dept', null, other.id), /BAD_HEAD/);
  const ended = (await admin.query("insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en,status) select tenant_id,id,'END-1','منتهي','Ended','عامل','Laborer','ended' from companies where id=$1 returning id", [cid])).rows[0];
  await rejects(add(hr, 'HD3', 'قسم', 'Dept', null, ended.id), /BAD_HEAD/);
  const ok = await add(hr, 'HD4', 'قسم', 'Dept', null, emp.id);
  assert.equal((await q(hr, 'select head_id from departments where id=$1', [ok]))[0].head_id, emp.id);
});

test('moving workers, counting, and refusing to delete a department that is not empty', async () => {
  const parent = await add(hr, 'MV-P', 'أب', 'Parent');
  const child = await add(hr, 'MV-C', 'ابن', 'Child', parent);
  assert.equal((await q(hr, 'select set_employee_department($1,$2) n', [[emp.id], child]))[0].n, 1);
  assert.equal((await q(hr, 'select set_employee_department($1,$2) n', [[emp.id], child]))[0].n, 0);   // nothing changed the second time
  await rejects(q(hr, 'select remove_department($1)', [child]), /DEPT_NOT_EMPTY/);
  await rejects(q(hr, 'select remove_department($1)', [parent]), /DEPT_NOT_EMPTY/);
  await rejects(q(hr, 'select set_employee_department($1,$2)', [[emp.id], 99999999]), /NOT_FOUND/);
  const foreign = (await admin.query('select id from employees where company_id <> $1 limit 1', [cid])).rows[0];
  assert.equal((await q(hr, 'select set_employee_department($1,$2) n', [[foreign.id], child]))[0].n, 0);   // another company's worker is untouched
  assert.equal((await q(hr, 'select set_employee_department($1,null) n', [[emp.id]]))[0].n, 1);
  await q(hr, 'select remove_department($1)', [child]);
  await q(hr, 'select remove_department($1)', [parent]);
  assert.equal((await q(hr, 'select count(*)::int n from departments where id = any($1)', [[parent, child]]))[0].n, 0);
  await rejects(q(hr, 'select remove_department($1)', [parent]), /NOT_FOUND/);
});

test('switching an action off blocks it, and every change lands in the audit log', async () => {
  await q(hr, "select set_permission('add_department', false)");
  await rejects(add(hr, 'OFF1', 'قسم', 'Dept'), /ACTION_OFF/);
  await q(hr, "select set_permission('add_department', true)");
  const id = await add(hr, 'ON1', 'قسم', 'Dept');
  const log = (await admin.query("select count(*)::int n from audit_log where table_name='departments' and row_id=$1", [id])).rows[0].n;
  assert.ok(log >= 1);
});
