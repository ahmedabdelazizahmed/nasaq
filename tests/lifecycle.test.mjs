import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_life';
const TODAY = new Date().toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const call = (who, sql, p) => q(who, sql, p).then((r) => r[0]);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, sup, fin, oasis, cid, site, ids = {};
const empId = async (code) => (await admin.query('select id from employees where company_id=$1 and code=$2', [cid, code])).rows[0].id;
const noContract = async () => (await admin.query(`select e.id, e.code from employees e where e.company_id=$1 and e.status<>'ended' and not exists (select 1 from contracts k where k.employee_id=e.id) order by e.code`, [cid])).rows;

before(async () => {
  await setup('nasaq_life', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_life' });
  await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  site = (await admin.query('select id from sites where company_id=$1 order by id limit 1', [cid])).rows[0].id;
});
after(async () => { await admin.end(); await closePools(); });

test('who can read: candidates and reviews are HR only, contracts and leaving also finance, nobody else', async () => {
  const t = { candidates: [1, 0], reviews: [1, 0], contracts: [1, 1], separations: [1, 1] };
  for (const [name, [h, f]] of Object.entries(t)) {
    assert.ok((await q(hr, `select id from ${name}`)).length > 0, `hr reads ${name}`); assert.equal((await q(fin, `select id from ${name}`)).length > 0, !!f, `finance on ${name}`);
    assert.equal((await q(sup, `select id from ${name}`)).length, 0); assert.equal((await q(oasis, `select id from ${name}`)).length, 0);
    await rejects(as(hr, (c) => c.query(`delete from ${name}`)), /permission denied/); await rejects(as(hr, (c) => c.query(`update ${name} set id = id`)), /permission denied/);
  }
  const e1 = await empId('E1060');
  const hrOnly = [['add_contract($1,$2,$3,$4)', [e1, 'open', TODAY, null]], ['add_candidate($1,$2,$3,$4,$5,$6,$7)', ['اختبار', '', 'عامل', '', 'other', null, '']], ['move_candidate($1,$2)', [1, 'interview']],
    ['hire_candidate($1,$2,$3,$4,$5,$6,$7)', [1, 'ZZ1', null, 100, TODAY, 'open', null]], ['request_separation($1,$2,$3,$4,$5)', [e1, 'resignation', TODAY, TODAY, '']], ['cancel_separation($1)', [1]], ['complete_separation($1)', [1]],
    ['add_review($1,$2,$3,$4,$5,$6)', [e1, `${TODAY.slice(0, 4)}-H2`, 3, 3, 3, '']]];
  for (const [fn, a] of hrOnly) for (const who of [sup, fin]) await rejects(q(who, `select ${fn}`, a), /NOT_ALLOWED/);
  for (const who of [sup, hr]) await rejects(q(who, 'select decide_separation($1,true,$2)', [1, '']), /NOT_ALLOWED/);
  await rejects(q(sup, 'select eos_estimate($1,$2,$3)', [e1, TODAY, 'termination']), /NOT_ALLOWED/);
});

test('contracts: no overlap, fixed terms need an end, workers who left have none', async () => {
  const [w] = await noContract(); assert.ok(w, 'the demo has workers without a contract');
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'fixed', TODAY, null]), /CONTRACT_DATES/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'fixed', TODAY, addDays(TODAY, -1)]), /CONTRACT_DATES/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'fixed', TODAY, addDays(TODAY, 2000)]), /CONTRACT_DATES/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'open', TODAY, addDays(TODAY, 10)]), /CONTRACT_DATES/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'weird', TODAY, null]), /contracts_kind_check/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'open', addDays(TODAY, 200), null]), /DATE_RANGE/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [999999, 'open', TODAY, null]), /NOT_FOUND/);
  await rejects(q(oasis, 'select add_contract($1,$2,$3,$4)', [w.id, 'open', TODAY, null]), /NOT_FOUND/);
  await q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'fixed', TODAY, addDays(TODAY, 80)]);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'open', addDays(TODAY, 50), null]), /contracts_one_at_a_time/);
  await q(hr, 'select add_contract($1,$2,$3,$4)', [w.id, 'open', addDays(TODAY, 81), null]);                      // follows on the day after
  const c = (await admin.query('select kind, upper(during) up from contracts where employee_id=$1 order by lower(during)', [w.id])).rows;
  assert.deepEqual(c.map((r) => r.kind), ['fixed', 'open']); assert.equal(c[0].up, addDays(TODAY, 81), 'a fixed contract ending on day N covers day N');
  assert.ok((await admin.query('select 1 from audit_log where table_name=$1 and user_id=$2 and action=$3', ['contracts', hr.userId, 'insert'])).rowCount >= 2);
});

test('hiring: stages go in order, and a hire makes worker, wage, site and contract together or nothing', async () => {
  const mk = async (name = 'اختبار') => (await call(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7) id', [name, '', 'عامل', '', 'referral', 90, ''])).id;
  const stage = async (id) => (await admin.query('select stage from candidates where id=$1', [id])).rows[0].stage;
  const c = await mk();
  assert.equal((await admin.query('select name_en, job_en from candidates where id=$1', [c])).rows[0].name_en, 'اختبار', 'English defaults to Arabic');
  await rejects(q(hr, 'select move_candidate($1,$2)', [c, 'offer']), /CAND_STEP/);
  await rejects(q(hr, 'select hire_candidate($1,$2,$3,$4,$5,$6,$7)', [c, 'NEW-1', site, 100, TODAY, 'open', null]), /CAND_NOT_OFFER/);
  await q(hr, 'select move_candidate($1,$2)', [c, 'interview']); await rejects(q(hr, 'select move_candidate($1,$2)', [c, 'applied']), /CAND_STEP/);
  await q(hr, 'select move_candidate($1,$2)', [c, 'offer']); assert.equal(await stage(c), 'offer');
  const before_ = async () => Number((await admin.query('select (select count(*) from employees where company_id=$1) e, (select count(*) from wages where company_id=$1) w, (select count(*) from assignments where company_id=$1) a, (select count(*) from contracts where company_id=$1) c', [cid])).rows[0].e) * 1;
  const snap = async () => JSON.stringify((await admin.query('select (select count(*) from employees where company_id=$1) e, (select count(*) from wages where company_id=$1) w, (select count(*) from assignments where company_id=$1) a, (select count(*) from contracts where company_id=$1) c', [cid])).rows[0]);
  const s0 = await snap(); void before_;
  const hire = (code, wage = 100, kind = 'open', to = null, st = site, start = TODAY) => q(hr, 'select hire_candidate($1,$2,$3,$4,$5,$6,$7)', [c, code, st, wage, start, kind, to]);
  await rejects(hire('bad code!'), /CODE_BAD/); await rejects(hire('E1001'), /employees_company_id_code_key/);       // an existing code: fails after the worker row was tried, so everything must roll back
  await rejects(hire('NEW-1', 5000), /daily_wage_check/); await rejects(hire('NEW-1', null), /daily_wage_check/);
  await rejects(hire('NEW-1', 100, 'fixed', null), /CONTRACT_DATES/); await rejects(hire('NEW-1', 100, 'open', addDays(TODAY, 5)), /CONTRACT_DATES/);
  await rejects(hire('NEW-1', 100, 'open', null, 999999), /NOT_FOUND/); await rejects(hire('NEW-1', 100, 'open', null, site, addDays(TODAY, 90)), /DATE_RANGE/);
  assert.equal(await snap(), s0, 'nothing was left behind by the failed attempts'); assert.equal(await stage(c), 'offer');
  const emp = (await hire('new-1', 110, 'fixed', addDays(TODAY, 365)))[0].hire_candidate;
  const e = (await admin.query('select code, status, hired_on::text h from employees where id=$1', [emp])).rows[0];
  assert.equal(e.code, 'NEW-1'); assert.equal(e.status, 'active'); assert.equal(e.h, TODAY);
  assert.equal(Number((await admin.query('select daily_wage w from wages where employee_id=$1', [emp])).rows[0].w), 110);
  assert.equal((await admin.query('select site_id from assignments where employee_id=$1 and during @> current_date', [emp])).rows[0].site_id, site);
  const k = (await admin.query('select kind, upper(during)::text up from contracts where employee_id=$1', [emp])).rows[0]; assert.equal(k.kind, 'fixed'); assert.equal(k.up, addDays(TODAY, 366));
  assert.equal((await admin.query('select stage, employee_id from candidates where id=$1', [c])).rows[0].employee_id, emp);
  await rejects(q(hr, 'select move_candidate($1,$2)', [c, 'rejected']), /CAND_FINAL/); await rejects(hire('NEW-2'), /CAND_NOT_OFFER/);
  const r = await mk(); await q(hr, 'select move_candidate($1,$2)', [r, 'rejected']); await rejects(q(hr, 'select move_candidate($1,$2)', [r, 'interview']), /CAND_FINAL/);
  await rejects(q(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7)', ['ا', '', 'عامل', '', 'other', null, '']), /candidates_name_check/);
  await rejects(q(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7)', ['اختبار', '', 'عامل', '', 'magic', null, '']), /candidates_source_check/);
  await rejects(q(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7)', ['اختبار', '', 'عامل', '', 'other', 9999, '']), /candidates_wage_check/);
  await rejects(q(oasis, 'select move_candidate($1,$2)', [c, 'rejected']), /NOT_ALLOWED|NOT_FOUND/);
});

const eos = (wage, yrs, kind) => { const f = kind === 'resignation' ? (yrs < 2 ? 0 : yrs < 5 ? 1 / 3 : yrs < 10 ? 2 / 3 : 1) : 1; return Math.round(wage * 30 * (0.5 * Math.min(yrs, 5) + Math.max(yrs - 5, 0)) * f * 100) / 100; };
test('leaving: the settlement estimate follows the written rule, for every band', async () => {
  const w = await empId('E1100'); await admin.query('update wages set daily_wage=100 where employee_id=$1', [w]);
  for (const [days, kind] of [[300, 'resignation'], [300, 'termination'], [900, 'resignation'], [900, 'contract_end'], [2000, 'resignation'], [2000, 'termination'], [3000, 'resignation'], [4500, 'resignation'], [4500, 'termination']]) {
    await admin.query('update employees set hired_on=$2::date - $3::int where id=$1', [w, TODAY, days]);
    const got = Number((await call(hr, 'select eos_estimate($1,$2,$3) v', [w, TODAY, kind])).v);
    assert.equal(got, eos(100, days / 365.25, kind), `${days} days, ${kind}`);
  }
  assert.equal(Number((await call(fin, 'select eos_estimate($1,$2,$3) v', [w, TODAY, 'resignation'])).v) >= 0, true, 'finance can ask too');
  await admin.query('update employees set hired_on=null where id=$1', [w]); await rejects(q(hr, 'select eos_estimate($1,$2,$3)', [w, TODAY, 'termination']), /NO_HIRE_DATE/);
  await admin.query('update employees set hired_on=$2::date - 500 where id=$1', [w, TODAY]); await admin.query('delete from wages where employee_id=$1', [w]);
  await rejects(q(hr, 'select eos_estimate($1,$2,$3)', [w, TODAY, 'termination']), /EOS_NO_WAGE/);
  await rejects(q(oasis, 'select eos_estimate($1,$2,$3)', [w, TODAY, 'termination']), /NOT_FOUND/);
});

test('leaving: request, finance decision with a frozen snapshot, and nobody can skip a step', async () => {
  const w = await empId('E1110'); await admin.query('update wages set daily_wage=100 where employee_id=$1', [w]); await admin.query('update employees set hired_on=$2::date - 1100 where id=$1', [w, TODAY]);
  const rq = (kind = 'termination', notice = TODAY, last = addDays(TODAY, 10)) => q(hr, 'select request_separation($1,$2,$3,$4,$5) id', [w, kind, notice, last, 'سبب']);
  await rejects(rq('termination', addDays(TODAY, 1)), /DATE_RANGE/); await rejects(rq('termination', addDays(TODAY, -40)), /DATE_RANGE/);
  await rejects(rq('termination', TODAY, addDays(TODAY, -1)), /DATE_RANGE/); await rejects(rq('termination', TODAY, addDays(TODAY, 400)), /DATE_RANGE/);
  await rejects(rq('quit'), /separations_kind_check/); await rejects(q(oasis, 'select request_separation($1,$2,$3,$4,$5)', [w, 'termination', TODAY, TODAY, '']), /NOT_FOUND/);
  const r = await Promise.allSettled([rq(), rq()]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected'], 'two requests at the same moment: one stands'); const id = r.find((x) => x.status === 'fulfilled').value[0].id;
  await rejects(rq(), /SEP_OPEN|one_open_separation/);
  await rejects(q(hr, 'select complete_separation($1)', [id]), /SEP_STATE/);
  await rejects(q(fin, 'select decide_separation($1,false,$2)', [id, '']), /REASON_NEEDED/);
  await q(fin, 'select decide_separation($1,false,$2)', [id, 'غير مبرر']);
  assert.equal((await admin.query('select state, eos from separations where id=$1', [id])).rows[0].state, 'rejected'); await rejects(q(fin, 'select decide_separation($1,true,$2)', [id, '']), /SEP_STATE/);
  const id2 = (await rq('contract_end'))[0].id;
  await q(hr, 'select cancel_separation($1)', [id2]); await rejects(q(hr, 'select cancel_separation($1)', [id2]), /SEP_STATE/);
  const id3 = (await rq('contract_end'))[0].id;
  await q(fin, 'select decide_separation($1,true,$2)', [id3, '']);
  const s = (await admin.query('select state, eos::float eos, years::float y, advances_due::float adv, decided_by from separations where id=$1', [id3])).rows[0];
  assert.equal(s.state, 'approved'); assert.equal(s.decided_by, fin.userId); assert.equal(s.eos, eos(100, (1100 + 10) / 365.25, 'contract_end'), 'the snapshot uses the last working day');
  await admin.query('update wages set daily_wage=500 where employee_id=$1', [w]);
  assert.equal((await admin.query('select eos::float e from separations where id=$1', [id3])).rows[0].e, s.eos, 'a later wage change does not rewrite an approved settlement');
  await rejects(q(hr, 'select complete_separation($1)', [id3]), /SEP_NOT_YET/);
  await rejects(q(hr, 'select cancel_separation($1)', [999999]), /NOT_FOUND/);
  const withAdv = (await admin.query("select r.employee_id id from requests r where r.company_id=$1 and r.kind='advance' and r.state='approved' limit 1", [cid])).rows[0];
  const direct = (await admin.query("select coalesce((select sum(r.amount) from requests r where r.employee_id=$1 and r.kind='advance' and r.state='approved'),0) - coalesce((select sum(d.amount) from advance_deductions d join payroll_runs x on x.id=d.run_id join requests r on r.id=d.request_id where r.employee_id=$1 and x.state in ('approved','paid')),0) v", [withAdv.id])).rows[0].v;
  assert.equal(Number((await call(fin, 'select advances_due($1) v', [withAdv.id])).v), Number(direct)); assert.ok(Number(direct) > 0, 'the demo has an advance still owed');
});

test('leaving: closing a worker ends site, bed, contract, vehicle and open requests in one step, and he cannot be touched afterwards', async () => {
  const w = (await admin.query("select e.id from employees e where e.company_id=$1 and e.status<>'ended' and exists (select 1 from requests r where r.employee_id=e.id and r.state='pending') order by e.code limit 1", [cid])).rows[0].id, vid = (await admin.query('select id from vehicles where company_id=$1 limit 1', [cid])).rows[0].id;
  const unit = (await call(hr, 'select add_housing_unit($1,$2,$3,$4,$5) id', ['LIFE-1', 'سكن', 'Unit', 5, null])).id;
  await admin.query('delete from housing_stays where employee_id=$1', [w]);
  await q(hr, 'select house_worker($1,$2,$3)', [w, unit, addDays(TODAY, -3)]);
  await admin.query('update vehicles set driver_id=$2 where id=$1', [vid, w]);
  assert.ok((await admin.query("select 1 from requests where employee_id=$1 and state='pending'", [w])).rowCount > 0, 'he has a pending request');
  await admin.query('update employees set hired_on=$2::date - 800 where id=$1', [w, TODAY]);
  const last = TODAY;
  const id = (await call(hr, 'select request_separation($1,$2,$3,$4,$5) id', [w, 'resignation', TODAY, last, 'استقالة'])).id;
  await q(fin, 'select decide_separation($1,true,$2)', [id, '']);
  await q(hr, 'select complete_separation($1)', [id]);
  const ended = async (sql) => (await admin.query(sql, [w])).rows;
  assert.equal((await ended('select status from employees where id=$1'))[0].status, 'ended');
  assert.equal((await ended('select 1 from assignments where employee_id=$1 and during @> current_date + 1')).length, 0, 'no site after the last day (the last day itself still counts)'); assert.ok((await ended('select 1 from assignments where employee_id=$1')).length > 0, 'the history is kept');
  assert.equal((await ended('select 1 from housing_stays where employee_id=$1 and during @> current_date + 1')).length, 0, 'bed freed');
  assert.equal((await ended('select 1 from contracts where employee_id=$1 and during @> current_date + 1')).length, 0, 'contract closed');
  assert.equal((await ended('select driver_id from vehicles where driver_id=$1')).length, 0, 'not a driver any more');
  assert.equal((await ended("select 1 from requests where employee_id=$1 and state='pending'")).length, 0, 'nothing left waiting for him');
  assert.equal((await ended('select state from separations where employee_id=$1'))[0].state, 'completed');
  await rejects(q(hr, 'select complete_separation($1)', [id]), /SEP_STATE/);
  await rejects(q(hr, 'select request_separation($1,$2,$3,$4,$5)', [w, 'termination', TODAY, TODAY, '']), /WORKER_ENDED/);
  await rejects(q(hr, 'select add_contract($1,$2,$3,$4)', [w, 'open', TODAY, null]), /WORKER_ENDED/);
  await rejects(q(hr, 'select house_worker($1,$2,$3)', [w, unit, TODAY]), /WORKER_ENDED/);
  await rejects(q(hr, 'select add_review($1,$2,$3,$4,$5,$6)', [w, `${TODAY.slice(0, 4)}-H1`, 3, 3, 3, '']), /WORKER_ENDED/);
  assert.equal((await q(hr, "select count(*)::int n from alert_list() where code='SEP_DUE'"))[0].n >= 0, true);
});

test('reviews: one per worker per period, scores 1 to 5, this year or last', async () => {
  const w = await empId('E1120'), Y = Number(TODAY.slice(0, 4));
  const add = (p, a = 4, b = 4, c = 4, extra = '') => q(hr, 'select add_review($1,$2,$3,$4,$5,$6)', [w, p, a, b, c, extra]);
  await add(`${Y}-H2`);
  await rejects(add(`${Y}-H2`), /reviews_one_per_period/); await add(`${Y - 1}-H1`, 5, 5, 5, 'ممتاز');
  await rejects(add(`${Y}-H3`), /reviews_period_check/); await rejects(add(`${Y - 2}-H1`), /reviews_period_check/); await rejects(add(`${Y + 1}-H1`), /reviews_period_check/);
  await rejects(add(`${Y}-H1`, 0), /reviews_scores_check/); await rejects(add(`${Y}-H1`, 6), /reviews_scores_check/);
  await rejects(add(`${Y}-H1`, 3, 3, 3, 'ا'.repeat(301)), /reviews_comment_check/);
  await rejects(q(oasis, 'select add_review($1,$2,$3,$4,$5,$6)', [w, `${Y}-H1`, 3, 3, 3, '']), /NOT_FOUND/);
  assert.equal((await admin.query('select count(*)::int n from reviews where employee_id=$1', [w])).rows[0].n, 2);
});

test('imports give new workers a hire date, and the alerts reach the right person', async () => {
  const id = (await call(hr, 'select import_stage($1,$2) id', ['t.xlsx', JSON.stringify([{ row: 2, code: 'IMP-1', name_ar: 'مستورد', job_ar: 'عامل', wage: '80', start: addDays(TODAY, -5), site: '' }])])).id;
  await q(hr, 'select import_apply($1)', [id]);
  assert.ok((await admin.query("select hired_on is not null ok from employees where company_id=$1 and code='IMP-1'", [cid])).rows[0].ok);
  const mine = async (who) => (await q(who, 'select code from alert_list()')).map((r) => r.code);
  const f = await mine(fin), h = await mine(hr);
  assert.ok(f.includes('SEP_APPROVE') || (await q(fin, "select 1 from separations where state='requested'")).length === 0);
  for (const c of ['CONTRACT_ENDING', 'NO_CONTRACT']) { assert.ok(h.includes(c), c); assert.ok(!f.includes(c), c + ' is for HR only'); }
  assert.equal((await q(sup, 'select * from alert_list()')).length, 0);
});
