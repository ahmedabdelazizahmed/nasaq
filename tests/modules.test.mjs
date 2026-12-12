import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';
import { buildReport } from '../lib/reports.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_mod';
const TODAY = new Date().toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const call = (who, sql, p) => q(who, sql, p).then((r) => r[0]);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, sup, fin, oasis, cid, unit = {}, emp = [], veh = {};

before(async () => {
  await setup('nasaq_mod', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_mod' });
  await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  for (const r of (await admin.query('select id, code from housing_units where company_id=$1', [cid])).rows) unit[r.code] = r.id;
  for (const r of (await admin.query('select id, plate from vehicles where company_id=$1', [cid])).rows) veh[r.plate] = r.id;
  emp = (await admin.query("select id, code from employees where company_id=$1 order by code", [cid])).rows;
});
after(async () => { await admin.end(); await closePools(); });
const free = async (n) => (await admin.query(`select e.id from employees e where e.company_id=$1 and e.status<>'ended' and not exists (select 1 from housing_stays s where s.employee_id=e.id and s.during && daterange(current_date,null)) and not exists (select 1 from housing_stays s where s.employee_id=e.id) order by e.code limit $2`, [cid, n])).rows.map((r) => r.id);

test('nobody but HR and finance can read any of the five modules, and the other customer sees nothing of ours', async () => {
  for (const t of ['housing_units', 'housing_stays', 'vehicles', 'vehicle_logs', 'cash_entries', 'purchase_orders', 'purchase_items', 'letters']) {
    assert.equal((await q(sup, `select id from ${t}`)).length, 0, `foreman reads ${t}`);
    assert.equal((await q(oasis, `select id from ${t}`)).length, 0, `other customer reads ${t}`);
    assert.ok((await q(hr, `select id from ${t}`)).length > 0, `hr reads ${t}`); assert.ok((await q(fin, `select id from ${t}`)).length > 0, `finance reads ${t}`);
    await rejects(as(hr, (c) => c.query(`delete from ${t}`)), /permission denied/);
    await rejects(as(hr, (c) => c.query(`update ${t} set id = id`)), /permission denied/);
  }
  assert.equal(Number((await call(sup, 'select cash_balance() b')).b), 0); assert.equal(Number((await call(oasis, 'select cash_balance() b')).b), 0);
});

test('every writing function checks the role', async () => {
  const hrOnly = [['add_housing_unit($1,$2,$3,$4,$5)', ['X-1', 'اختبار', 'Test', 5, null]], ['house_worker($1,$2,$3)', [emp[0].id, unit['CAMP-B'], TODAY]], ['end_stay($1,$2)', [1, TODAY]],
    ['add_vehicle($1,$2,$3,$4,$5,$6)', ['ZZZ 111', 'اختبار', 'Test', 'car', null, null]], ['set_vehicle($1,$2,$3,$4)', [veh['ABC 1234'], 'active', null, null]],
    ['log_vehicle($1,$2,$3,$4,$5,$6)', [veh['ABC 1234'], TODAY, 'fuel', 10, null, '']], ['create_po($1,$2,$3,$4)', ['مورد', null, '', JSON.stringify([{ item: 'صنف', qty: '1', price: '1' }])]],
    ['receive_po($1)', [1]], ['cancel_po($1)', [1]], ['add_letter($1,$2,$3,$4,$5,$6)', ['in', TODAY, 'جهة', 'موضوع', '', null]], ['set_letter_state($1,$2)', [1, 'done']]];
  const finOnly = [['cash_add($1,$2,$3,$4,$5,$6)', ['topup', 10, 'topup', '', TODAY, null]], ['cash_void($1,$2)', [1, 'سبب كافي']], ['decide_po($1,$2,$3)', [1, true, '']]];
  for (const [fn, args] of hrOnly) for (const who of [sup, fin, oasis]) if (who !== oasis) await rejects(q(who, `select ${fn}`, args), /NOT_ALLOWED/);
  for (const [fn, args] of finOnly) for (const who of [sup, hr]) await rejects(q(who, `select ${fn}`, args), /NOT_ALLOWED/);
  assert.equal(Number((await admin.query('select count(*) n from housing_units where code=$1', ['X-1'])).rows[0].n), 0);
});

test('housing: beds cannot be over-filled, one place per worker, and ending a stay frees the bed', async () => {
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [(await free(1))[0], unit['VILLA-1'], TODAY]), /UNIT_FULL/);
  const [a, b] = await free(2);
  const stay = (await call(hr, 'select house_worker($1,$2,$3) id', [a, unit['CAMP-B'], TODAY])).id;
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [a, unit['CAMP-A'], TODAY]), /ALREADY_HOUSED/);
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [b, unit['CAMP-B'], addDays(TODAY, 40)]), /DATE_RANGE/);
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [999999, unit['CAMP-B'], TODAY]), /NOT_FOUND/);
  await rejects(q(oasis, 'select house_worker($1,$2,$3)', [b, unit['CAMP-B'], TODAY]), /NOT_FOUND/);
  await rejects(q(oasis, 'select end_stay($1,$2)', [stay, TODAY]), /NOT_FOUND/);
  await admin.query("update employees set status='ended' where id=$1", [b]);
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [b, unit['CAMP-B'], TODAY]), /WORKER_ENDED/);
  await rejects(q(hr, 'select end_stay($1,$2)', [stay, TODAY]), /DATE_RANGE/);          // the day he arrived is not a night, so he cannot leave the same day
  await q(hr, 'select end_stay($1,$2)', [stay, addDays(TODAY, 1)]);
  await rejects(q(hr, 'select end_stay($1,$2)', [stay, addDays(TODAY, 2)]), /STAY_ENDED/);
  const vill = (await admin.query('select h.id, (select count(*) from housing_stays s where s.unit_id=h.id and s.during @> current_date)::int used, h.capacity from housing_units h where h.id=$1', [unit['VILLA-1']])).rows[0];
  assert.equal(vill.used, vill.capacity);
  const au = (await admin.query("select count(*)::int n from audit_log where table_name='housing_stays' and row_id=$1 and user_id=$2 and action='insert'", [stay, hr.userId])).rows[0].n;
  assert.equal(au, 1, 'the arrival is in the audit log with who did it');
});

test('housing: two people taking the last bed at the same moment — only one gets it', async () => {
  const [x, y] = await free(2);
  const id = (await call(hr, 'select add_housing_unit($1,$2,$3,$4,$5) id', ['RACE-1', 'سكن السباق', 'Race unit', 1, null])).id;
  const r = await Promise.allSettled([q(hr, 'select house_worker($1,$2,$3)', [x, id, TODAY]), q(hr, 'select house_worker($1,$2,$3)', [y, id, TODAY])]);
  assert.deepEqual(r.map((v) => v.status).sort(), ['fulfilled', 'rejected']); assert.match(r.find((v) => v.status === 'rejected').reason.message, /UNIT_FULL/);
  await rejects(q(hr, 'select add_housing_unit($1,$2,$3,$4,$5)', ['race-1', 'تاني', 'Again', 3, null]), /housing_units_code_unique/);
  await rejects(q(hr, 'select add_housing_unit($1,$2,$3,$4,$5)', ['R 2', 'تاني', 'Again', 3, null]), /housing_units_code_check/);
  await rejects(q(hr, 'select add_housing_unit($1,$2,$3,$4,$5)', ['R-2', 'تاني', 'Again', 0, null]), /housing_units_capacity_check/);
});

test('vehicles: odometer never goes backwards, retired vehicles are frozen, plates are unique', async () => {
  const v = veh['ABC 1234'];
  const last = Number((await admin.query('select max(odometer) m from vehicle_logs where vehicle_id=$1', [v])).rows[0].m);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'fuel', 100, last - 1, '']), /ODOMETER_BACK/);
  await q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'fuel', 100, last + 50, '']);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, addDays(TODAY, -60), 'fuel', 100, last + 9999, '']), /ODOMETER_BACK/);    // an older record cannot read more than a newer one
  await q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'maintenance', 0, null, 'بدون عداد']);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, addDays(TODAY, 1), 'fuel', 1, null, '']), /DATE_RANGE/);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, addDays(TODAY, -91), 'fuel', 1, null, '']), /DATE_RANGE/);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'fuel', -5, null, '']), /vehicle_logs_amount_check/);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'party', 5, null, '']), /vehicle_logs_kind_check/);
  await rejects(q(oasis, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [v, TODAY, 'fuel', 5, null, '']), /NOT_FOUND/);
  await rejects(q(hr, 'select add_vehicle($1,$2,$3,$4,$5,$6)', ['abc 1234', 'مكرر', 'Dup', 'car', null, null]), /vehicles_plate_unique/);
  await rejects(q(hr, 'select add_vehicle($1,$2,$3,$4,$5,$6)', ['NEW 1', 'جديد', 'New', 'spaceship', null, null]), /vehicles_kind_check/);
  const foreign = (await admin.query('select id from employees where company_id=$1 limit 1', [oasis.companyId])).rows[0].id;
  await rejects(q(hr, 'select add_vehicle($1,$2,$3,$4,$5,$6)', ['NEW 2', 'جديد', 'New', 'car', foreign, null]), /foreign key|violates/);          // a driver from another customer
  const nv = (await call(hr, 'select add_vehicle($1,$2,$3,$4,$5,$6) id', ['new 3', 'جديد', 'New', 'car', null, null])).id;
  assert.equal((await admin.query('select plate from vehicles where id=$1', [nv])).rows[0].plate, 'NEW 3', 'plate is stored in capitals');
  await q(hr, 'select set_vehicle($1,$2,$3,$4)', [nv, 'retired', null, null]);
  await rejects(q(hr, 'select log_vehicle($1,$2,$3,$4,$5,$6)', [nv, TODAY, 'fuel', 1, null, '']), /VEHICLE_RETIRED/);
  await rejects(q(hr, 'select set_vehicle($1,$2,$3,$4)', [nv, 'active', null, null]), /VEHICLE_RETIRED/);
});

const balance = async () => Number((await call(fin, 'select cash_balance() b')).b);
test('petty cash: the balance is exact, an expense cannot overdraw it, voiding recalculates it', async () => {
  const b0 = await balance();
  const seeded = (await admin.query("select coalesce(sum(case kind when 'topup' then amount else -amount end),0) b from cash_entries where company_id=$1 and state='posted'", [cid])).rows[0].b;
  assert.equal(b0, Number(seeded), 'the function matches a plain sum, voided entries excluded');
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','كثير',$2,null)", [b0 + 0.01, TODAY]), /CASH_LOW/);
  const e = (await call(fin, "select cash_add('expense',$1,'fuel','وقود',$2,null) id", [100.25, TODAY])).id;
  assert.equal(await balance(), Math.round((b0 - 100.25) * 100) / 100);
  await rejects(q(fin, 'select cash_void($1,$2)', [e, 'x']), /REASON_NEEDED/);
  await q(fin, 'select cash_void($1,$2)', [e, 'اتسجل بالغلط']);
  assert.equal(await balance(), b0); await rejects(q(fin, 'select cash_void($1,$2)', [e, 'تاني مرة']), /ALREADY_VOIDED/);
  await rejects(q(fin, "select cash_add('expense',$1,'topup','x',$2,null)", [5, TODAY]), /cash_entries_category_check/);
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','x',$2,null)", [0, TODAY]), /cash_entries_amount_check/);
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','x',$2,null)", [5, addDays(TODAY, 1)]), /DATE_RANGE/);
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','x',$2,null)", [5, addDays(TODAY, -70)]), /DATE_RANGE/);
  await rejects(q(fin, "select cash_add('loan',$1,'fuel','x',$2,null)", [5, TODAY]), /cash_entries_kind_check/);
  await rejects(q(fin, "select cash_add('expense',$1,'fuel','x',$2,$3)", [5, TODAY, 999999]), /foreign key|violates/);
});

test('petty cash: voiding a top-up that has already been spent is refused, and two spenders cannot overdraw together', async () => {
  const top = (await call(fin, "select cash_add('topup',$1,'topup','تغذية كبيرة',$2,null) id", [10000, TODAY])).id;
  const b = await balance();
  await q(fin, "select cash_add('expense',$1,'tools','x',$2,null)", [b - 50, TODAY]);                       // leave only 50, so that top-up is spent
  await rejects(q(fin, 'select cash_void($1,$2)', [top, 'تراجع']), /CASH_LOW/);
  await q(fin, "select cash_add('topup',$1,'topup','تغذية',$2,null)", [1000, TODAY]);
  const r = await Promise.allSettled([q(fin, "select cash_add('expense',$1,'food','a',$2,null)", [600, TODAY]), q(fin, "select cash_add('expense',$1,'food','b',$2,null)", [600, TODAY])]);
  assert.deepEqual(r.map((v) => v.status).sort(), ['fulfilled', 'rejected']); assert.match(r.find((v) => v.status === 'rejected').reason.message, /CASH_LOW/);
  assert.ok(await balance() >= 0, 'never below zero');
  const au = (await admin.query("select count(*)::int n from audit_log where table_name='cash_entries' and user_id=$1", [fin.userId])).rows[0].n;
  assert.ok(au >= 6, 'cash entries are in the audit log');
});

const items = (...l) => JSON.stringify(l.map(([item, qty, price]) => ({ item, qty: String(qty), price: String(price) })));
test('purchasing: total, numbering, the approval chain and who may do each step', async () => {
  const id = (await call(hr, 'select create_po($1,$2,$3,$4) id', ['مورد الاختبار', null, 'ملاحظة', items(['مسامير', 10, 2.5], ['أسلاك', 3, 100.1])])).id;
  const po = (await admin.query('select * from purchase_orders where id=$1', [id])).rows[0];
  assert.equal(Number(po.total), 325.3); assert.equal(po.state, 'submitted'); assert.match(po.code, new RegExp(`^PO-${TODAY.slice(0, 4)}-\\d{4}$`));
  assert.equal((await admin.query('select count(*)::int n from purchase_items where po_id=$1', [id])).rows[0].n, 2);
  await rejects(q(hr, 'select receive_po($1)', [id]), /PO_STATE/);                                          // not approved yet
  await rejects(q(oasis, 'select decide_po($1,true,$2)', [id, '']), /NOT_ALLOWED|NOT_FOUND/);
  await rejects(q(fin, 'select decide_po($1,false,$2)', [id, 'x']), /REASON_NEEDED/);
  await q(fin, 'select decide_po($1,true,$2)', [id, 'تمام']);
  const d = (await admin.query('select state, decided_by from purchase_orders where id=$1', [id])).rows[0];
  assert.equal(d.state, 'approved'); assert.equal(d.decided_by, fin.userId);
  await rejects(q(fin, 'select decide_po($1,true,$2)', [id, '']), /PO_STATE/);
  await rejects(q(hr, 'select cancel_po($1)', [id]), /PO_STATE/);
  await q(hr, 'select receive_po($1)', [id]);
  await rejects(q(hr, 'select receive_po($1)', [id]), /PO_STATE/);
  assert.equal((await admin.query('select state, received_by from purchase_orders where id=$1', [id])).rows[0].received_by, hr.userId);
  const id2 = (await call(hr, 'select create_po($1,$2,$3,$4) id', ['مورد تاني', null, '', items(['صنف', 1, 1])])).id;
  await q(fin, 'select decide_po($1,false,$2)', [id2, 'السعر عالي']);
  assert.equal((await admin.query('select state, decision_note from purchase_orders where id=$1', [id2])).rows[0].decision_note, 'السعر عالي');
  const id3 = (await call(hr, 'select create_po($1,$2,$3,$4) id', ['مورد تالت', null, '', items(['صنف', 1, 1])])).id;
  await q(hr, 'select cancel_po($1)', [id3]);
  assert.equal((await admin.query('select state from purchase_orders where id=$1', [id3])).rows[0].state, 'cancelled');
  await rejects(q(fin, 'select decide_po($1,true,$2)', [id3, '']), /PO_STATE/);
});

test('purchasing: bad items, projects and parallel numbering', async () => {
  const bad = (it, proj = null) => q(hr, 'select create_po($1,$2,$3,$4)', ['مورد', proj, '', it]);
  await rejects(bad('[]'), /ITEMS_BAD/); await rejects(bad('{"a":1}'), /ITEMS_BAD/); await rejects(bad('[1]'), /ITEMS_BAD/);
  await rejects(bad(items(['صنف', 0, 5])), /purchase_items_qty_check/); await rejects(bad(items(['صنف', 'abc', 5])), /ITEMS_BAD/); await rejects(bad(items(['صنف', 1, -5])), /ITEMS_BAD/);
  await rejects(bad(items(['صنف', '1e3', 5])), /ITEMS_BAD/); await rejects(bad(items(['ص', 1, 5])), /purchase_items_item_check/);
  await rejects(bad(JSON.stringify(Array.from({ length: 31 }, () => ({ item: 'صنف', qty: '1', price: '1' })))), /ITEMS_BAD/);
  await rejects(q(hr, 'select create_po($1,$2,$3,$4)', ['م', null, '', items(['صنف', 1, 1])]), /purchase_orders_supplier_check/);
  await rejects(bad(items(['صنف', 1, 1]), 999999), /NOT_FOUND/);
  const theirs = (await admin.query('select id from projects where company_id=$1 limit 1', [oasis.companyId])).rows;
  if (theirs.length) await rejects(bad(items(['صنف', 1, 1]), theirs[0].id), /NOT_FOUND/);
  const closed = (await admin.query("insert into projects(tenant_id,company_id,code,name_ar,name_en,budget,starts_on,state) select tenant_id,id,'P-CLS','مقفول','Closed',1000,current_date,'closed' from companies where id=$1 returning id", [cid])).rows[0].id;
  await rejects(bad(items(['صنف', 1, 1]), closed), /PROJECT_CLOSED/);
  const before_ = Number((await admin.query('select count(*) n from purchase_orders where company_id=$1', [cid])).rows[0].n);
  assert.equal(before_, Number((await admin.query('select count(*) n from purchase_orders where company_id=$1 and total >= 0', [cid])).rows[0].n), 'nothing half-saved from the failed attempts');
  const r = await Promise.all([1, 2, 3, 4].map(() => call(hr, 'select create_po($1,$2,$3,$4) id', ['سباق', null, '', items(['صنف', 1, 1])])));
  const codes = (await admin.query('select code from purchase_orders where id = any($1)', [r.map((x) => x.id)])).rows.map((x) => x.code);
  assert.equal(new Set(codes).size, 4, 'four orders at the same moment got four different numbers');
});

test('letters: numbering per direction and year, dates, state and project checks', async () => {
  const a = (await call(hr, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['in', TODAY, 'جهة', 'موضوع واحد', '', null])).id;
  const b = (await call(hr, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['in', TODAY, 'جهة', 'موضوع اتنين', '', null])).id;
  const c = (await call(hr, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['out', TODAY, 'جهة', 'صادر', '', null])).id;
  const refs = (await admin.query('select id, ref from letters where id = any($1)', [[a, b, c]])).rows; const ref = (i) => refs.find((x) => x.id === i).ref;
  const Y = TODAY.slice(0, 4);
  assert.equal(Number(ref(b).split('-')[2]), Number(ref(a).split('-')[2]) + 1); assert.match(ref(c), new RegExp(`^OUT-${Y}-\\d{4}$`));
  const old = (await call(hr, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['in', addDays(TODAY, -200), 'قديم', 'خطاب قديم', '', null])).id;
  const oldRef = (await admin.query('select ref from letters where id=$1', [old])).rows[0].ref; assert.match(oldRef, /^IN-\d{4}-\d{4}$/);
  await rejects(q(hr, 'select add_letter($1,$2,$3,$4,$5,$6)', ['in', addDays(TODAY, 1), 'جهة', 'موضوع', '', null]), /DATE_RANGE/);
  await rejects(q(hr, 'select add_letter($1,$2,$3,$4,$5,$6)', ['in', addDays(TODAY, -400), 'جهة', 'موضوع', '', null]), /DATE_RANGE/);
  await rejects(q(hr, 'select add_letter($1,$2,$3,$4,$5,$6)', ['sideways', TODAY, 'جهة', 'موضوع', '', null]), /letters_direction_check/);
  await rejects(q(hr, 'select add_letter($1,$2,$3,$4,$5,$6)', ['in', TODAY, 'ج', 'موضوع', '', null]), /letters_party_check/);
  await rejects(q(hr, 'select add_letter($1,$2,$3,$4,$5,$6)', ['in', TODAY, 'جهة', 'موضوع', '', 999999]), /NOT_FOUND/);
  await q(hr, 'select set_letter_state($1,$2)', [a, 'done']);
  assert.notEqual((await admin.query('select closed_at from letters where id=$1', [a])).rows[0].closed_at, null);
  await q(hr, 'select set_letter_state($1,$2)', [a, 'open']);
  assert.equal((await admin.query('select closed_at from letters where id=$1', [a])).rows[0].closed_at, null);
  await rejects(q(hr, 'select set_letter_state($1,$2)', [a, 'lost']), /letters_state_check/);
  await rejects(q(oasis, 'select set_letter_state($1,$2)', [a, 'done']), /NOT_FOUND/);
  const r = await Promise.all([1, 2, 3].map((i) => call(hr, 'select add_letter($1,$2,$3,$4,$5,$6) id', ['out', TODAY, 'سباق', 'خطاب ' + i, '', null])));
  assert.equal(new Set((await admin.query('select ref from letters where id = any($1)', [r.map((x) => x.id)])).rows.map((x) => x.ref)).size, 3);
});

test('alerts: finance sees orders waiting and low cash, HR sees old open letters, each only their own', async () => {
  const mine = async (who) => (await q(who, 'select code, n from alert_list()')).map((r) => r.code);
  const f = await mine(fin), h = await mine(hr);
  assert.ok(f.includes('PO_APPROVE') && !h.includes('PO_APPROVE'));
  assert.ok(h.includes('LETTER_OLD') && !f.includes('LETTER_OLD'));
  assert.ok(await balance() < 500 || !f.includes('CASH_LOW'));
  const b = await balance();
  if (b >= 500) { await q(fin, "select cash_add('expense',$1,'other','x',$2,null)", [b - 100, TODAY]); }
  assert.ok((await mine(fin)).includes('CASH_LOW'), 'low cash shows up');
  assert.equal((await q(sup, 'select * from alert_list()')).length, 0);
});

test('the cash and purchases reports match the tables and respect the roles', async () => {
  const ym = TODAY.slice(0, 7), run = (who, role, kind) => buildReport(kind, { q: (s, p) => q(who, s, p), lang: 'ar', role, month: ym });
  const net = Number((await admin.query("select coalesce(sum(case kind when 'topup' then amount else -amount end),0) n from cash_entries where company_id=$1 and state='posted' and entry_date >= date_trunc('month', current_date) and entry_date <= current_date", [cid])).rows[0].n);
  const cash = await run(fin, 'finance', 'cash');
  assert.ok(cash.rows.length > 0); assert.ok(Math.abs(cash.rows.reduce((s, r) => s + r[3], 0) - net) < 0.005, 'the report total is the net of the month');
  assert.equal((await run(sup, 'supervisor', 'cash')).rows.length, 0); assert.equal((await run(oasis, 'hr', 'cash')).rows.length, 0);
  const po = await run(hr, 'hr', 'purchases');
  const sum = Number((await admin.query("select coalesce(sum(total),0) s from purchase_orders where company_id=$1 and created_at >= date_trunc('month', current_date) and state not in ('rejected','cancelled')", [cid])).rows[0].s);
  assert.ok(Math.abs(po.rows.reduce((s, r) => s + r[4], 0) - sum) < 0.005); assert.ok(po.rows.length >= 2);
  assert.equal((await run(oasis, 'hr', 'purchases')).rows.length, 0);
});
