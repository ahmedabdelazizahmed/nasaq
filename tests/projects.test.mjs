import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_proj';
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
const near = (a, b, tol, msg) => assert.ok(Math.abs(n(a) - n(b)) <= tol, `${msg ?? ''} ${a} vs ${b} (tolerance ${tol})`);
let admin, hr, sup, fin, oasis, cid, tid, sites, P = {}, E = {};
const trio = (() => { for (let d = PREV_START; d <= PREV_END; d = addDays(d, 1)) if ([0, 1, 2].every((k) => dow(addDays(d, k)) !== 5) && addDays(d, 2) <= PREV_END) return [d, addDays(d, 1), addDays(d, 2)]; })();

// the cost worked out by hand from the raw attendance and the wages table, without using the cost functions
async function oracle(site, from, to) {
  const r = (await admin.query(`select coalesce(sum(w.daily_wage),0) base, coalesce(round(sum(a.overtime * w.daily_wage / 8 * 1.5), 2),0) ot, count(*)::int days
    from attendance a join wages w on w.employee_id = a.employee_id
    where a.site_id = $1 and a.state = 'approved' and a.status = 'present' and a.work_date between $2 and $3`, [site, from, to])).rows[0];
  return { base: n(r.base), ot: n(r.ot), days: r.days };
}
const projectTotal = async (who, id) => {
  const rows = await q(who, 'select * from project_cost($1)', [id]);
  return { base: rows.reduce((s, r) => s + n(r.base), 0), ot: rows.reduce((s, r) => s + n(r.overtime_pay), 0), days: rows.reduce((s, r) => s + r.days, 0), rows };
};

before(async () => {
  await setup('nasaq_proj', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_proj' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; tid = h.tenant_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  sites = (await admin.query('select id from sites where company_id=$1 order by id', [cid])).rows.map((r) => r.id);
  for (const c of ['P-101', 'P-102', 'P-103']) P[c] = (await one('select id from projects where company_id=$1 and code=$2', [cid, c])).id;
  for (const code of ['E1002', 'E1050', 'E1051']) E[code] = (await one('select id from employees where company_id=$1 and code=$2', [cid, code])).id;
  await admin.query("update requests set decided_at = now() - interval '40 days' where kind='advance' and state='approved' and employee_id=$1", [E.E1002]);
});
after(async () => { await admin.end(); await closePools(); });

test('seed: three projects over three sites, the fourth site has no project', async () => {
  const rows = await q(hr, 'select p.code, count(s.id)::int sites from projects p left join sites s on s.project_id = p.id group by p.code order by p.code');
  assert.deepEqual(rows.map((r) => [r.code, r.sites]), [['P-101', 1], ['P-102', 1], ['P-103', 1]]);
  assert.equal((await q(hr, 'select project_id from sites where id=$1', [sites[3]]))[0].project_id, null);
});

test('permissions: HR and finance read projects, only HR writes, the foreman and other companies see nothing', async () => {
  assert.equal((await q(hr, 'select * from projects')).length, 3);
  assert.equal((await q(fin, 'select * from projects')).length, 3);
  assert.equal((await q(sup, 'select * from projects')).length, 0);
  assert.equal((await q(oasis, 'select * from projects')).length, 0);
  for (const who of [fin, sup]) {
    await rejects(q(who, `select create_project('X-1','مشروع','Project',1000,$1,null)`, [THIS]), /NOT_ALLOWED/);
    await rejects(q(who, 'select link_site($1,$2)', [sites[3], P['P-101']]), /NOT_ALLOWED/);
    await rejects(q(who, 'select set_project_state($1,$2)', [P['P-101'], 'closed']), /NOT_ALLOWED/);
    await rejects(q(who, 'select update_project($1,$2,$3,$4,$5,$6)', [P['P-101'], 'اسم', 'Name', 1000, THIS, null]), /NOT_ALLOWED/);
  }
  // HR of another company is HR there, but our project and site do not exist for them
  await rejects(q(oasis, 'select link_site($1,$2)', [sites[3], P['P-101']]), /NOT_FOUND/);
  await rejects(q(oasis, 'select set_project_state($1,$2)', [P['P-101'], 'closed']), /NOT_FOUND/);
  await rejects(q(oasis, 'select update_project($1,$2,$3,$4,$5,$6)', [P['P-101'], 'اسم', 'Name', 1000, THIS, null]), /NOT_FOUND/);
  // the cost screens: HR and finance only, and only for the caller's own company
  await q(fin, 'select * from project_cost($1)', [P['P-101']]);
  await rejects(q(sup, 'select * from project_cost($1)', [P['P-101']]), /NOT_ALLOWED/);
  await rejects(q(sup, 'select * from labor_cost($1,$2)', [PREV_START, TODAY]), /NOT_ALLOWED/);
  await rejects(q(oasis, 'select * from project_cost($1)', [P['P-101']]), /NOT_FOUND/);
  assert.equal((await q(oasis, 'select * from labor_cost($1,$2)', ['2000-01-01', TODAY])).length, 0);
  await rejects(q(oasis, 'select link_site($1,$2)', [sites[3], null]), /NOT_FOUND/);
});

test('no direct writes to projects or to the site link', async () => {
  await rejects(q(hr, `insert into projects(tenant_id,company_id,code,name_ar,name_en,budget,starts_on) values ($1,$2,'Z-9','مشروع','Project',10,$3)`, [tid, cid, THIS]), /permission denied/);
  await rejects(q(hr, 'update projects set budget = 1 where id = $1', [P['P-101']]), /permission denied/);
  await rejects(q(hr, 'delete from projects where id = $1', [P['P-101']]), /permission denied/);
  await rejects(q(hr, 'update sites set project_id = $1 where id = $2', [P['P-101'], sites[3]]), /permission denied/);
});

test('project data is checked: code, names, budget, dates, duplicate code', async () => {
  const mk = (code, ar, en, budget, s, e) => q(hr, 'select create_project($1,$2,$3,$4,$5,$6) id', [code, ar, en, budget, s, e]);
  const ok = (await mk(' t-1 ', 'مشروع تجربة', 'Test project', 5000, THIS, null))[0].id;
  assert.equal((await admin.query('select code from projects where id=$1', [ok])).rows[0].code, 'T-1');       // trimmed and upper-cased
  await rejects(mk('T-1', 'مشروع تاني', 'Another', 5000, THIS, null), /projects_code_unique/);
  await rejects(mk('bad code!', 'مشروع', 'Project', 5000, THIS, null), /projects_code_check/);
  await rejects(mk('T-2', 'م', 'Project', 5000, THIS, null), /projects_name_check/);
  await rejects(mk('T-3', 'مشروع', 'Project', 0, THIS, null), /projects_budget_check/);
  await rejects(mk('T-3', 'مشروع', 'Project', 1e9, THIS, null), /projects_budget_check|numeric field overflow/);
  await rejects(mk('T-3', 'مشروع', 'Project', 5000, THIS, addDays(THIS, -1)), /projects_dates_check/);
  // the same code in another company is fine
  await q(oasis, `select create_project('T-1','مشروع الواحة','Oasis project',1000,$1,null)`, [THIS]);
  await q(hr, 'select update_project($1,$2,$3,$4,$5,$6)', [ok, 'مشروع جديد الاسم', 'Renamed', 7000, THIS, addDays(THIS, 90)]);
  const r = (await admin.query('select name_en, budget, ends_on from projects where id=$1', [ok])).rows[0];
  assert.equal(r.name_en, 'Renamed'); assert.equal(n(r.budget), 7000);
  await rejects(q(hr, 'select update_project($1,$2,$3,$4,$5,$6)', [ok, 'مشروع', 'Renamed', 7000, THIS, addDays(THIS, -3)]), /projects_dates_check/);
  P.T1 = ok;
});

test('linking a site: move, unlink, closed projects, other companies', async () => {
  await q(hr, 'select link_site($1,$2)', [sites[3], P.T1]);
  assert.equal((await q(hr, 'select project_id from sites where id=$1', [sites[3]]))[0].project_id, P.T1);
  await q(hr, 'select link_site($1,$2)', [sites[3], P['P-102']]);                       // moving is allowed
  assert.equal((await q(hr, 'select project_id from sites where id=$1', [sites[3]]))[0].project_id, P['P-102']);
  await q(hr, 'select link_site($1,$2)', [sites[3], null]);                             // taking it out
  assert.equal((await q(hr, 'select project_id from sites where id=$1', [sites[3]]))[0].project_id, null);
  // a closed project takes no new sites and cannot be edited, until it is opened again
  await q(hr, 'select set_project_state($1,$2)', [P.T1, 'closed']);
  await rejects(q(hr, 'select link_site($1,$2)', [sites[3], P.T1]), /PROJECT_CLOSED/);
  await rejects(q(hr, 'select update_project($1,$2,$3,$4,$5,$6)', [P.T1, 'مشروع', 'Renamed again', 7000, THIS, null]), /PROJECT_CLOSED/);
  await rejects(q(hr, 'select set_project_state($1,$2)', [P.T1, 'archived']), /projects_state_check/);
  await q(hr, 'select set_project_state($1,$2)', [P.T1, 'active']);
  await q(hr, 'select link_site($1,$2)', [sites[3], P.T1]);
  await q(hr, 'select link_site($1,$2)', [sites[3], null]);
  // nothing that belongs to another company can be used
  const op = (await q(oasis, `select create_project('O-2','مشروع الواحة ٢','Oasis two',1000,$1,null) id`, [THIS]))[0].id;
  await rejects(q(hr, 'select link_site($1,$2)', [sites[3], op]), /NOT_FOUND/);
  const oasisSite = (await admin.query('select id from sites where company_id=$1', [oasis.companyId])).rows[0].id;
  await rejects(q(hr, 'select link_site($1,$2)', [oasisSite, P['P-101']]), /NOT_FOUND/);
  await rejects(q(oasis, 'select link_site($1,$2)', [sites[0], op]), /NOT_FOUND/);
  await rejects(q(hr, 'select link_site($1,$2)', [999999, null]), /NOT_FOUND/);
  // a link across companies is also refused by the database itself
  await assert.rejects(admin.query('update sites set project_id=$1 where id=$2', [op, sites[0]]), /foreign key|violates/);
});

test('every change to a project or a link is written to the audit log', async () => {
  const c = async () => n((await admin.query(`select count(*) from audit_log where company_id=$1 and table_name in ('projects','sites')`, [cid])).rows[0].count);
  const before = await c();
  await q(hr, 'select link_site($1,$2)', [sites[3], P['P-103']]);
  await q(hr, 'select set_project_state($1,$2)', [P.T1, 'closed']);
  assert.equal(await c(), before + 2);
  const last = (await admin.query(`select user_id, table_name, after->>'project_id' pid from audit_log where table_name='sites' order by id desc limit 1`)).rows[0];
  assert.equal(last.user_id, hr.userId); assert.equal(Number(last.pid), P['P-103']);
  await q(hr, 'select link_site($1,$2)', [sites[3], null]);
  await q(hr, 'select set_project_state($1,$2)', [P.T1, 'active']);
});

test('cost of a project equals the approved days times the wage, month by month, by an independent calculation', async () => {
  for (const code of ['P-101', 'P-102', 'P-103']) {
    const pr = (await admin.query('select * from projects where id=$1', [P[code]])).rows[0];
    const site = (await admin.query('select id from sites where project_id=$1', [P[code]])).rows[0].id;
    const want = await oracle(site, pr.starts_on.toISOString ? iso(pr.starts_on) : pr.starts_on, TODAY);
    const got = await projectTotal(hr, P[code]);
    assert.equal(got.base, want.base, code + ' base'); assert.equal(got.days, want.days, code + ' days');
    near(got.ot, want.ot, 0.011, code + ' overtime pay');           // the function rounds once per month, the oracle once in total
    // finance sees the same numbers
    assert.equal((await projectTotal(fin, P[code])).base, want.base);
  }
  // per month too
  const last = await oracle(sites[0], PREV_START, PREV_END), cur = await oracle(sites[0], THIS, TODAY);
  const rows = (await projectTotal(hr, P['P-101'])).rows;
  const m = (s) => rows.find((r) => iso(new Date(r.mth)) === s || String(r.mth).slice(0, 10) === s);
  assert.equal(n(m(PREV_START).base), last.base); assert.equal(n(m(THIS).base), cur.base);
});

test('only approved days count: submitted, rejected, cancelled and absent records add nothing', async () => {
  const before = (await projectTotal(hr, P['P-101'])).base;
  const mk = async (code) => (await admin.query(`insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en) values ($1,$2,$3,'عامل اختبار','Test worker','عامل','Laborer') returning id`, [tid, cid, code])).rows[0].id;
  const d = [addDays(PREV_START, 0), addDays(PREV_START, 1), addDays(PREV_START, 2), addDays(PREV_START, 3)].filter((x) => dow(x) !== 5);
  const w = await mk('PX01'); await admin.query('insert into wages(tenant_id,company_id,employee_id,daily_wage) values ($1,$2,$3,100)', [tid, cid, w]);
  const states = [['submitted', 'present'], ['rejected', 'present'], ['cancelled', 'present'], ['approved', 'absent']];
  // one record per state on different workers, so the no-overlap rule does not get in the way
  for (const [i, [state, status]] of states.entries()) {
    const e = i === 0 ? w : await mk('PX0' + (i + 1));
    if (i) await admin.query('insert into wages(tenant_id,company_id,employee_id,daily_wage) values ($1,$2,$3,100)', [tid, cid, e]);
    await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,state,approved_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tid, cid, e, sites[0], d[0], status, state, state === 'approved' ? hr.userId : null]);
  }
  assert.equal((await projectTotal(hr, P['P-101'])).base, before);
  // and an approved present day does count
  const e = await mk('PX09'); await admin.query('insert into wages(tenant_id,company_id,employee_id,daily_wage) values ($1,$2,$3,123.5)', [tid, cid, e]);
  await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,overtime,state,approved_by) values ($1,$2,$3,$4,$5,'present',2,'approved',$6)`, [tid, cid, e, sites[0], d[0], hr.userId]);
  const after_ = await projectTotal(hr, P['P-101']);
  assert.equal(after_.base, before + 123.5);
  await admin.query('delete from attendance where employee_id in (select id from employees where code like $1)', ['PX%']);
  assert.equal((await projectTotal(hr, P['P-101'])).base, before);
});

test('a project counts only the days inside its own dates', async () => {
  const from = addDays(PREV_START, 10), to = addDays(PREV_START, 20);
  await q(hr, 'select update_project($1,$2,$3,$4,$5,$6)', [P['P-101'], 'برج النخيل — الهيكل والتشطيب', 'Palm Tower — structure and finishing', 560000, from, to]);
  const want = await oracle(sites[0], from, to), got = await projectTotal(hr, P['P-101']);
  assert.equal(got.base, want.base); assert.equal(got.days, want.days);
  assert.ok(got.rows.every((r) => String(r.mth).slice(0, 7) === PREV_START.slice(0, 7) || iso(new Date(r.mth)).slice(0, 7) === PREV_START.slice(0, 7)));
  await q(hr, 'select update_project($1,$2,$3,$4,$5,$6)', [P['P-101'], 'برج النخيل — الهيكل والتشطيب', 'Palm Tower — structure and finishing', 560000, addDays(PREV_START, -62), null]);
});

test('a worker with no wage is counted in no_wage_days and adds no money', async () => {
  const e = (await admin.query(`insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en) values ($1,$2,'PX20','بدون أجر','No wage','عامل','Laborer') returning id`, [tid, cid])).rows[0].id;
  const before = await projectTotal(hr, P['P-101']);
  await admin.query(`insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,overtime,state,approved_by) values ($1,$2,$3,$4,$5,'present',3,'approved',$6)`, [tid, cid, e, sites[0], trio[0], hr.userId]);
  const after_ = await projectTotal(hr, P['P-101']);
  assert.equal(after_.base, before.base); assert.equal(after_.ot, before.ot);
  assert.equal(after_.days, before.days + 1);
  assert.equal(after_.rows.reduce((s, r) => s + r.no_wage_days, 0), 1);
  await admin.query('delete from attendance where employee_id=$1', [e]);
});

test('payroll snapshot: a saved run keeps pricing its month with the wages it was built with', async () => {
  const id = (await q(hr, 'select payroll_build($1) id', [PREV_START]))[0].id;
  const emp = (await admin.query(`select a.employee_id from attendance a where a.site_id=$1 and a.state='approved' and a.status='present' and a.work_date between $2 and $3
                                  group by 1 order by count(*) desc, 1 limit 1`, [sites[0], PREV_START, PREV_END])).rows[0].employee_id;
  const w0 = n((await admin.query('select daily_wage from wages where employee_id=$1', [emp])).rows[0].daily_wage);
  const lastBefore = await oracle(sites[0], PREV_START, PREV_END);
  const rowsBefore = (await projectTotal(hr, P['P-101'])).rows;
  const month = (rows, s) => rows.find((r) => String(r.mth).slice(0, 7) === s.slice(0, 7) || iso(new Date(r.mth)).slice(0, 7) === s.slice(0, 7));
  const curBefore = n(month(rowsBefore, THIS).base);
  assert.equal(n(month(rowsBefore, PREV_START).base), lastBefore.base);
  await q(hr, 'select set_wage($1,$2)', [emp, w0 + 50]);
  const rowsAfter = (await projectTotal(hr, P['P-101'])).rows;
  assert.equal(n(month(rowsAfter, PREV_START).base), lastBefore.base, 'last month has a run, so it keeps the old wage');
  const days = (await admin.query(`select count(*)::int c from attendance where employee_id=$1 and site_id=$2 and state='approved' and status='present' and work_date between $3 and $4`, [emp, sites[0], THIS, TODAY])).rows[0].c;
  assert.equal(n(month(rowsAfter, THIS).base), curBefore + days * 50, 'this month has no run yet, so it uses the new wage');
  await q(hr, 'select set_wage($1,$2)', [emp, w0]);
  await q(hr, 'select payroll_discard($1)', [id]);
});

test('reconciliation: sites + paid leave = payroll gross, including the site that has no project', async () => {
  // a worker on paid leave for three days (no attendance on those days), another on unpaid leave
  for (const [emp, type] of [[E.E1050, 'annual'], [E.E1051, 'unpaid']]) {
    await admin.query('delete from attendance where employee_id=$1 and work_date between $2 and $3', [emp, trio[0], trio[2]]);
    await admin.query(`insert into requests (tenant_id,company_id,employee_id,kind,leave_type,from_date,to_date,state,step,steps,created_by,decided_at)
                       values ($1,$2,$3,'leave',$4,$5,$6,'approved',1,1,$7,now())`, [tid, cid, emp, type, trio[0], trio[2], hr.userId]);
  }
  // before any run exists: the figures come from the live attendance
  const live = (await q(hr, 'select * from labor_reconcile($1)', [PREV_START]))[0];
  assert.ok(n(live.leave_pay) > 0);
  near(n(live.allocated) + n(live.leave_pay), live.payroll_gross, 3, 'no run yet');
  const w = n((await admin.query('select daily_wage from wages where employee_id=$1', [E.E1050])).rows[0].daily_wage);
  assert.equal(n(live.leave_pay), 3 * w);
  // with a run
  const id = (await q(hr, 'select payroll_build($1) id', [PREV_START]))[0].id;
  const withRun = (await q(hr, 'select * from labor_reconcile($1)', [PREV_START]))[0];
  assert.equal(n(withRun.leave_pay), 3 * w);
  near(n(withRun.allocated) + n(withRun.leave_pay), withRun.payroll_gross, 3, 'with a run');
  const gross = (await admin.query('select sum(base + overtime_pay) g from payroll_lines where run_id=$1', [id])).rows[0].g;
  near(withRun.payroll_gross, gross, 0.001, 'gross is what the run says');
  // the paid-leave days are not on any site: the project of that worker has three days fewer than the raw attendance of the month
  const sum = (await q(hr, 'select coalesce(sum(base + overtime_pay),0) s from labor_cost($1,$2)', [PREV_START, PREV_END]))[0].s;
  near(sum, withRun.allocated, 0.001, 'labor_cost agrees with labor_reconcile');
  // the site without a project is part of the allocated total
  const noProj = (await q(hr, `select coalesce(sum(c.base + c.overtime_pay),0) s from labor_cost($1,$2) c join sites s on s.id=c.site_id where s.project_id is null`, [PREV_START, PREV_END]))[0].s;
  assert.ok(n(noProj) > 0);
  assert.equal(n(noProj), (await oracle(sites[3], PREV_START, PREV_END)).base + (await oracle(sites[3], PREV_START, PREV_END)).ot);
  // the current month, which has no run
  const cur = (await q(hr, 'select * from labor_reconcile($1)', [THIS]))[0];
  near(n(cur.allocated) + n(cur.leave_pay), cur.payroll_gross, 3, 'current month');
  await q(hr, 'select payroll_discard($1)', [id]);
});
