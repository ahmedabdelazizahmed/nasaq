import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_pcost';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
const n = (v) => Number(v);
const items = (...l) => JSON.stringify(l.map(([item, qty, price]) => ({ item, qty: String(qty), price: String(price) })));
let admin, hr, fin, sup, oasis, cid, P;
const other = async (who, id) => Object.fromEntries((await q(who, 'select source, sum(amount) a, sum(n)::int n from project_other_cost($1) group by source', [id])).map((r) => [r.source, [n(r.a), r.n]]));
const spent = async (who, id) => n((await q(who, 'select project_spent($1) s', [id]))[0].s);
const labor = async (who, id) => n((await q(who, 'select coalesce(sum(base + overtime_pay),0) s from project_cost($1)', [id]))[0].s);

before(async () => {
  await setup('nasaq_pcost', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_pcost' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  // a fresh project with no history, so every number below is the test's own
  P = (await one("insert into projects(tenant_id,company_id,code,name_ar,name_en,budget,starts_on) select tenant_id,id,'P-X1','اختبار','Test',10000,current_date - 30 from companies where id=$1 returning id", [cid])).id;
});
after(async () => { await admin.end(); await closePools(); });

test('a new project starts at zero, and only HR and finance can ask', async () => {
  assert.deepEqual(await other(hr, P), {});
  assert.equal(await spent(hr, P), 0);
  assert.deepEqual(await other(fin, P), {});
  await rejects(q(sup, 'select * from project_other_cost($1)', [P]), /NOT_ALLOWED/);
  await rejects(q(sup, 'select project_spent($1)', [P]), /NOT_ALLOWED/);
  await rejects(q(oasis, 'select * from project_other_cost($1)', [P]), /NOT_ALLOWED|NOT_FOUND/);
  await rejects(q(hr, 'select * from project_other_cost($1)', [999999]), /NOT_FOUND/);
});

test('a purchase is committed when approved, spent only when received, and never counted when rejected or cancelled', async () => {
  const a = (await q(hr, 'select create_po($1,$2,$3,$4) id', ['مورد أ', P, '', items(['مسامير', 10, 25], ['أسلاك', 2, 100])]))[0].id;   // 450
  assert.deepEqual(await other(hr, P), {});                                                    // submitted: nothing yet
  await q(fin, 'select decide_po($1,true,$2)', [a, 'تمام']);
  let o = await other(hr, P);
  assert.deepEqual(o.committed, [450, 1]); assert.equal(o.purchase, undefined);
  assert.equal(await spent(hr, P), 0);                                                         // committed is not spent
  await q(hr, 'select receive_po($1)', [a]);
  o = await other(hr, P);
  assert.deepEqual(o.purchase, [450, 1]); assert.equal(o.committed, undefined);
  assert.equal(await spent(hr, P), 450);
  const b = (await q(hr, 'select create_po($1,$2,$3,$4) id', ['مورد ب', P, '', items(['دهان', 1, 999])]))[0].id;
  await q(fin, 'select decide_po($1,false,$2)', [b, 'غالي']);
  const c = (await q(hr, 'select create_po($1,$2,$3,$4) id', ['مورد ج', P, '', items(['أدوات', 1, 123])]))[0].id;
  await q(hr, 'select cancel_po($1)', [c]);
  assert.equal(await spent(hr, P), 450);                                                       // rejected and cancelled never count
});

test('petty-cash expenses tied to the project count when posted and stop counting when voided; top-ups never do', async () => {
  const before = await spent(hr, P);
  const e = (await q(fin, "select cash_add('expense',$1,'fuel','بنزين',$2,$3) id", [200, TODAY, P]))[0].id;
  await q(fin, "select cash_add('topup',$1,'topup','',$2,$3)", [5000, TODAY, P]);
  assert.equal(await spent(fin, P), before + 200);
  assert.deepEqual((await other(hr, P)).cash, [200, 1]);
  await q(fin, 'select cash_void($1,$2)', [e, 'خطأ في الإدخال']);
  assert.equal(await spent(hr, P), before);
  assert.equal((await other(hr, P)).cash, undefined);
});

test('project_spent = labor + received purchases + posted cash, and a purchase for another project is not counted here', async () => {
  const p2 = (await admin.query("insert into projects(tenant_id,company_id,code,name_ar,name_en,budget,starts_on) select tenant_id,id,'P-X2','تاني','Other',10000,current_date - 30 from companies where id=$1 returning id", [cid])).rows[0].id;
  const d = (await q(hr, 'select create_po($1,$2,$3,$4) id', ['مورد د', p2, '', items(['صنف', 1, 70])]))[0].id;
  await q(fin, 'select decide_po($1,true,$2)', [d, '']); await q(hr, 'select receive_po($1)', [d]);
  await q(fin, "select cash_add('expense',$1,'tools','عدة',$2,$3)", [30, TODAY, P]);
  const o = await other(hr, P);
  assert.equal(await spent(hr, P), (await labor(hr, P)) + (o.purchase?.[0] ?? 0) + (o.cash?.[0] ?? 0));
  assert.equal(await spent(hr, p2), (await labor(hr, p2)) + 70);
  // a purchase with no project, and cash with no project, belong to nobody
  const e = (await q(hr, 'select create_po($1,$2,$3,$4) id', ['مورد هـ', null, '', items(['صنف', 1, 5])]))[0].id;
  await q(fin, 'select decide_po($1,true,$2)', [e, '']); await q(hr, 'select receive_po($1)', [e]);
  assert.equal(await spent(hr, p2), (await labor(hr, p2)) + 70);
});

test('the budget alerts now use the whole project cost', async () => {
  const alerts = async (who) => q(who, 'select * from alert_list()');
  const find = (rows, code) => rows.find((r) => r.code === code && r.ref === P);
  const total = await spent(hr, P);
  assert.ok(total > 0);
  await admin.query('update projects set budget=$1 where id=$2', [Math.ceil(total / 0.79), P]);
  assert.equal(find(await alerts(fin), 'BUDGET_NEAR'), undefined);
  await admin.query('update projects set budget=$1 where id=$2', [Math.floor(total / 0.85), P]);
  assert.ok(find(await alerts(fin), 'BUDGET_NEAR'));
  await admin.query('update projects set budget=$1 where id=$2', [Math.floor(total), P]);
  assert.ok(find(await alerts(hr), 'BUDGET_OVER'));
  await admin.query('update projects set budget=10000 where id=$1', [P]);
});

test('other customers never see these numbers, and nothing is written directly', async () => {
  await rejects(q(hr, 'update purchase_orders set state=$1', ['received']), /permission denied/);
  await rejects(q(fin, 'update cash_entries set project_id = null'), /permission denied/);
  assert.equal((await q(oasis, 'select * from purchase_orders where company_id=$1', [cid])).length, 0);
});
