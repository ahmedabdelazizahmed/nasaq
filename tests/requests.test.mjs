import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_req';
const TODAY = new Date().toISOString().slice(0, 10);
const day = (n) => { const d = new Date(TODAY + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
let admin, hr, hr2, sup, fin, oasis, E = {}, cid;
const submit = (who, e, kind, type, from, to, amt = null, inst = null, why = '') =>
  q(who, 'select submit_request($1,$2,$3,$4,$5,$6,$7,$8) id', [e, kind, type, from, to, amt, inst, why]).then((r) => r[0].id);
const decide = (who, id, ok, note = null) => q(who, 'select decide_request($1,$2,$3)', [id, ok, note]);
const get = async (id) => (await admin.query('select * from requests where id=$1', [id])).rows[0];
const steps = async (id) => (await admin.query('select step_no, role, state from approval_steps where request_id=$1 order by step_no', [id])).rows;

before(async () => {
  await setup('nasaq_req', TODAY);
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_req' });
  await admin.connect();
  const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
  const u = async (email) => one('select u.id, m.company_id, u.tenant_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email]);
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id;
  hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; oasis = { userId: o.id, companyId: o.company_id };
  const h2 = await one("insert into users(tenant_id,email,password_hash,name_ar,name_en) values($1,'hr2@t.test','x:y','موظفة موارد','HR two') returning id", [h.tenant_id]);
  await admin.query("insert into memberships values($1,$2,$3,'hr',null)", [h2.id, cid, h.tenant_id]);
  hr2 = { userId: h2.id, companyId: cid };
  for (const code of ['E1040', 'E1041', 'E1042', 'E1043', 'E1044', 'E1045', 'E1046', 'E1047', 'E1048', 'E1150'])
    E[code] = (await one('select id from employees where company_id=$1 and code=$2', [cid, code])).id;
});
after(async () => { await admin.end(); await closePools(); });

test('every company has the two default chains, including one made later by the owner', async () => {
  const n = (await admin.query('select count(*)::int n from approval_flows where company_id=$1', [cid])).rows[0].n;
  assert.equal(n, 4);
  const c = (await admin.query("insert into companies(tenant_id,name_ar,name_en) select tenant_id,'جديدة','New' from companies where id=$1 returning id", [cid])).rows[0].id;
  assert.equal((await admin.query('select count(*)::int n from approval_flows where company_id=$1', [c])).rows[0].n, 4);
});

test('the chain length depends on the size of the request', async () => {
  const short = await submit(sup, E.E1040, 'leave', 'sick', day(0), day(4));
  assert.deepEqual((await steps(short)).map((s) => s.role), ['hr']);
  const long = await submit(sup, E.E1041, 'leave', 'unpaid', day(0), day(19));
  assert.deepEqual((await steps(long)).map((s) => s.role), ['hr', 'finance']);
  const small = await submit(sup, E.E1042, 'advance', null, null, null, 500, 1);
  assert.deepEqual((await steps(small)).map((s) => s.role), ['hr']);
  const big = await submit(sup, E.E1043, 'advance', null, null, null, 1000, 2);
  assert.deepEqual((await steps(big)).map((s) => s.role), ['hr', 'finance']);
});

test('who may submit: a foreman only for his own site, finance never', async () => {
  await rejects(submit(sup, E.E1150, 'leave', 'sick', day(0), day(1)), /NOT_ASSIGNED/);
  await rejects(submit(fin, E.E1044, 'leave', 'sick', day(0), day(1)), /NOT_ALLOWED/);
  await rejects(submit(oasis, E.E1044, 'leave', 'sick', day(0), day(1)), /NOT_ALLOWED/);        // another customer's HR cannot reach this worker
  const id = await submit(hr, E.E1150, 'leave', 'sick', day(0), day(1));                           // HR can for any worker of the company
  assert.equal((await get(id)).state, 'pending');
});

test('input rules: dates, length, amount, only one open advance', async () => {
  await rejects(submit(sup, E.E1045, 'leave', 'sick', day(3), day(1)), /BAD_DATES/);
  await rejects(submit(sup, E.E1045, 'leave', 'sick', day(-30), day(-28)), /PAST_DATE/);
  await rejects(submit(sup, E.E1045, 'leave', 'unpaid', day(1), day(70)), /TOO_LONG/);
  await rejects(submit(sup, E.E1045, 'advance', null, null, null, 6000, 1), /BAD_AMOUNT/);
  await rejects(submit(sup, E.E1045, 'advance', null, null, null, 100, 9), /BAD_AMOUNT/);
  await rejects(submit(sup, E.E1042, 'advance', null, null, null, 100, 1), /OPEN_ADVANCE/);      // E1042 already has a pending one
});

test('two leaves never overlap; a rejected or cancelled leave frees the days', async () => {
  const a = await submit(sup, E.E1046, 'leave', 'sick', day(10), day(12));
  await rejects(submit(sup, E.E1046, 'leave', 'sick', day(12), day(14)), /leave_no_overlap/);
  await submit(sup, E.E1046, 'leave', 'sick', day(13), day(14));                                   // next day is fine
  await q(sup, 'select cancel_request($1,$2)', [a, null]);
  await submit(sup, E.E1046, 'leave', 'sick', day(10), day(12));                                   // freed
});

test('annual balance is 21 days a year, counted per calendar year; sick and unpaid are not capped', async () => {
  // a fixed year, far from today, so the test does not depend on the date it runs
  const y = Number(TODAY.slice(0, 4)) + 3, d = (m, n) => `${y}-${String(m).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
  await submit(hr, E.E1047, 'leave', 'annual', d(3, 1), d(3, 15));                                  // 15 days
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [E.E1047, y]))[0].n, 15);
  await rejects(submit(hr, E.E1047, 'leave', 'annual', d(5, 1), d(5, 7)), /NO_BALANCE/);            // 15 + 7 = 22 > 21
  await submit(hr, E.E1047, 'leave', 'annual', d(5, 1), d(5, 6));                                   // 15 + 6 = 21 exactly
  await rejects(submit(hr, E.E1047, 'leave', 'annual', d(8, 1), d(8, 1)), /NO_BALANCE/);            // one more day is too many
  await submit(hr, E.E1047, 'leave', 'sick', d(9, 1), d(9, 30));                                    // sick: not capped
  await submit(hr, E.E1047, 'leave', 'unpaid', d(10, 1), d(10, 20));                                // unpaid: not capped
  // a leave over New Year counts each part in its own year
  await submit(hr, E.E1048, 'leave', 'annual', d(12, 20), `${y + 1}-01-10`);                        // 12 days in y, 10 in y+1
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [E.E1048, y]))[0].n, 12);
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [E.E1048, y + 1]))[0].n, 10);
  // a rejected leave gives its days back
  const id = await submit(hr, E.E1044, 'leave', 'annual', d(2, 1), d(2, 10));
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [E.E1044, y]))[0].n, 10);
  await decide(hr2, id, false, 'لا');
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [E.E1044, y]))[0].n, 0);
});

test('approval goes in order; the wrong role or a repeat is refused', async () => {
  const id = await submit(sup, E.E1048, 'leave', 'unpaid', day(1), day(18));
  await rejects(decide(fin, id, true), /NOT_YOUR_TURN/);              // finance cannot jump the queue
  await rejects(decide(sup, id, true), /NOT_YOUR_TURN/);
  await decide(hr, id, true);
  let r = await get(id); assert.equal(r.step, 2); assert.equal(r.state, 'pending');
  await rejects(decide(hr, id, true), /NOT_YOUR_TURN/);
  await decide(fin, id, true);
  r = await get(id); assert.equal(r.state, 'approved');
  assert.deepEqual((await steps(id)).map((s) => s.state), ['approved', 'approved']);
  await rejects(decide(hr2, id, true), /NOT_PENDING/);
});

test('nobody approves their own request, and the same person cannot be two levels', async () => {
  const id = await submit(hr, E.E1040, 'advance', null, null, null, 2000, 3);                       // two levels, entered by HR
  await rejects(decide(hr, id, true), /SELF_APPROVE/);
  await decide(hr2, id, true);                                                                       // another HR user can
  await decide(fin, id, true);
  assert.equal((await get(id)).state, 'approved');
  // a user who approved level one cannot also take level two, when both levels are the same role
  await admin.query("update approval_flows set role='hr' where company_id=$1 and kind='advance' and step_no=2", [cid]);
  const id2 = await submit(sup, E.E1041, 'advance', null, null, null, 3000, 3);
  await decide(hr, id2, true);
  await rejects(decide(hr, id2, true), /ALREADY_DECIDED/);
  await decide(hr2, id2, true);
  await admin.query("update approval_flows set role='finance' where company_id=$1 and kind='advance' and step_no=2", [cid]);
});

test('a rejection needs a reason and ends the request', async () => {
  const id = await submit(sup, E.E1043, 'leave', 'sick', day(25), day(26));
  await rejects(decide(hr, id, false, '   '), /NOTE_REQUIRED/);
  await decide(hr, id, false, 'مش مناسب');
  const r = await get(id); assert.equal(r.state, 'rejected'); assert.equal(r.note, 'مش مناسب');
  await rejects(decide(hr2, id, true), /NOT_PENDING/);
  await submit(sup, E.E1043, 'leave', 'sick', day(25), day(26));                                    // the days are free again
});

test('cancelling: the author while pending; approved only by HR with a reason; a leave already over is history', async () => {
  const mine = await submit(sup, E.E1044, 'leave', 'sick', day(30), day(31));
  await q(sup, 'select cancel_request($1,$2)', [mine, null]);
  assert.equal((await get(mine)).state, 'cancelled');
  const hrs = await submit(hr, E.E1044, 'leave', 'sick', day(30), day(31));
  await rejects(q(sup, 'select cancel_request($1,$2)', [hrs, null]), /NOT_ALLOWED/);                 // not his request
  await decide(hr2, hrs, true);
  await rejects(q(sup, 'select cancel_request($1,$2)', [hrs, 'x']), /APPROVED_LOCKED/);
  await rejects(q(hr, 'select cancel_request($1,$2)', [hrs, '']), /APPROVED_LOCKED/);
  await q(hr, 'select cancel_request($1,$2)', [hrs, 'العامل ألغى السفر']);
  assert.equal((await get(hrs)).state, 'cancelled');
  await rejects(q(hr, 'select cancel_request($1,$2)', [hrs, 'تاني']), /NOT_PENDING/);
  await admin.query('delete from attendance where employee_id=$1', [E.E1045]);
  const old = await submit(hr, E.E1045, 'leave', 'sick', day(-3), day(-2));
  await decide(hr2, old, true);
  await rejects(q(hr, 'select cancel_request($1,$2)', [old, 'متأخر']), /PAST_LOCKED/);
});

test('approved leave and attendance agree with each other', async () => {
  // a day that already has a present record cannot be covered by a leave that gets its final approval
  const rec = (await admin.query(`select employee_id, work_date from attendance where company_id=$1 and status='present'
      and state in ('submitted','approved') and work_date between current_date - 6 and current_date and employee_id <> all($2) order by work_date limit 1`,
      [cid, Object.values(E)])).rows[0];
  assert.ok(rec, 'seed has a recent present record to conflict with');
  {
    const d = typeof rec.work_date === 'string' ? rec.work_date.slice(0, 10) : rec.work_date.toLocaleDateString('en-CA');
    const id = await q(hr, 'select submit_request($1,$2,$3,$4,$5,$6,$7,$8) id', [rec.employee_id, 'leave', 'sick', d, d, null, null, '']);
    await rejects(decide(hr2, id[0].id, true), /ATTENDANCE_CONFLICT/);
    assert.equal((await get(id[0].id)).state, 'pending');                                              // nothing half-done
  }
  // today, a worker on approved leave: present is refused, absent is allowed
  const w = (await admin.query(`select a.employee_id, a.site_id from assignments a join employees e on e.id=a.employee_id
      where e.company_id=$1 and a.site_id=(select site_id from memberships where user_id=$2) and e.code='E1060'`, [cid, sup.userId])).rows[0];
  await admin.query("delete from attendance where employee_id=$1 and work_date=current_date", [w.employee_id]);
  const id = await submit(sup, w.employee_id, 'leave', 'sick', day(0), day(1));
  await decide(hr, id, true);
  const send = (status) => q(sup, `insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status)
      select tenant_id,company_id,$1,$2,current_date,$3 from employees where id=$1`, [w.employee_id, w.site_id, status]);
  await rejects(send('present'), /ON_LEAVE/);
  await send('absent');
});

test('who can see what, and nothing can be written directly', async () => {
  const mineSup = await q(sup, 'select id, kind from requests');
  assert.ok(mineSup.length > 0);
  const hrAll = await q(hr, 'select id from requests');
  assert.ok(hrAll.length >= mineSup.length);
  // finance sees only requests that have a finance level
  const finRows = await q(fin, `select r.id, (select count(*) from approval_steps s where s.request_id=r.id and s.role='finance')::int has_fin from requests r`);
  assert.ok(finRows.length > 0 && finRows.every((r) => r.has_fin === 1));
  // a foreman does not see an advance that HR entered, and sees no advance made for a worker outside his own entries
  const hrAdvance = await submit(hr, E.E1048, 'advance', null, null, null, 300, 1);
  assert.equal((await q(sup, 'select id from requests where id=$1', [hrAdvance])).length, 0);
  // another customer sees nothing and cannot decide
  assert.equal((await q(oasis, 'select id from requests')).length, 0);
  await rejects(decide(oasis, hrAdvance, true), /NOT_FOUND|NOT_ALLOWED/);
  // no direct writes, not even by HR
  await rejects(q(hr, "update requests set state='approved' where id=$1", [hrAdvance]), /permission denied/);
  await rejects(q(hr, "update approval_steps set state='approved'"), /permission denied/);
  await rejects(q(hr, "insert into requests(tenant_id,company_id,employee_id,kind,steps) values (1,1,1,'advance',1)"), /permission denied/);
  await rejects(q(hr, "delete from requests"), /permission denied/);
  assert.ok((await admin.query("select count(*)::int n from audit_log where table_name in ('requests','approval_steps')")).rows[0].n > 10);
});

test('two people deciding the same request at once: exactly one decision is recorded', async () => {
  const id = await submit(sup, E.E1042, 'leave', 'sick', day(45), day(46));
  const res = await Promise.allSettled([decide(hr, id, true), decide(hr2, id, false, 'لا')]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(['approved', 'rejected'].includes((await get(id)).state));
  assert.equal((await steps(id)).filter((s) => s.state !== 'waiting').length, 1);
});

test('two requests racing for the last annual days: only one fits', async () => {
  const y = Number(TODAY.slice(0, 4)) + 4, w = E.E1046;
  const res = await Promise.allSettled([
    submit(sup, w, 'leave', 'annual', `${y}-04-01`, `${y}-04-12`),          // 12 days
    submit(sup, w, 'leave', 'annual', `${y}-06-01`, `${y}-06-12`),          // 12 more would be 24 > 21
  ]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await q(hr, 'select leave_used($1,$2) n', [w, y]))[0].n, 12);
});
