// All names, companies and numbers here are made up.
import { hashPassword } from './password.mjs';

export const DEMO_PASSWORD = 'demo1234';
const first = [['محمد','Mohammed'],['أحمد','Ahmed'],['خالد','Khaled'],['يوسف','Yousef'],['سامي','Sami'],['ماجد','Majed'],['راجو','Raju'],['أنور','Anwar'],['إقبال','Iqbal'],['شفيق','Shafiq'],['رمضان','Ramadan'],['بلال','Bilal'],['كريم','Karim'],['نبيل','Nabil'],['فاروق','Farooq'],['سليم','Salim'],['عادل','Adel'],['منير','Munir'],['هاني','Hani'],['طارق','Tariq']];
const last = [['حسن','Hassan'],['إبراهيم','Ibrahim'],['علي','Ali'],['رحمن','Rahman'],['صديق','Siddiq'],['عثمان','Osman'],['منصور','Mansour'],['الشريف','Alsharif'],['حسين','Hussain'],['أكرم','Akram'],['فوزي','Fawzi'],['جابر','Jaber'],['سعيد','Saeed'],['مختار','Mokhtar'],['ناصر','Nasser']];
const jobs = [['عامل','Laborer'],['نجار مسلح','Formwork carpenter'],['حداد مسلح','Steel fixer'],['كهربائي','Electrician'],['سباك','Plumber'],['سائق معدة','Equipment operator'],['مشرف عمال','Foreman']];

const day = (today, n) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const workingDays = (today) => {            // month to date, Friday off
  const out = [];
  for (let d = today.slice(0, 8) + '01'; d <= today; d = day(d, 1))
    if (new Date(d + 'T00:00:00Z').getUTCDay() !== 5) out.push(d);
  return out;
};

export async function seed(db, today) {
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const hash = hashPassword(DEMO_PASSWORD);
  const tenant = async (ar, en) => (await one('insert into tenants(name_ar,name_en) values($1,$2) returning id', [ar, en])).id;
  const company = async (t, ar, en) => (await one('insert into companies(tenant_id,name_ar,name_en) values($1,$2,$3) returning id', [t, ar, en])).id;
  const site = async (t, c, ar, en) => (await one('insert into sites(tenant_id,company_id,name_ar,name_en) values($1,$2,$3,$4) returning id', [t, c, ar, en])).id;
  const user = async (t, email, ar, en) => (await one('insert into users(tenant_id,email,password_hash,name_ar,name_en) values($1,$2,$3,$4,$5) returning id', [t, email, hash, ar, en])).id;
  const member = (u, c, t, role, s = null) => db.query('insert into memberships values($1,$2,$3,$4,$5)', [u, c, t, role, s]);

  const t1 = await tenant('مجموعة الأفق (تجريبية)', 'Horizon Group (demo)');
  const t2 = await tenant('مؤسسة الواحة (تجريبية)', 'Oasis Est. (demo)');
  const c1 = await company(t1, 'الأفق للمقاولات', 'Horizon Contracting');
  const c2 = await company(t1, 'الأفق للصيانة', 'Horizon Maintenance');
  const c3 = await company(t2, 'الواحة للإنشاءات', 'Oasis Construction');

  const sites = [];
  for (const [ar, en] of [['برج النخيل', 'Palm Tower'], ['مجمع الندى السكني', 'Nada Compound'], ['طريق الشمال', 'North Road'], ['مستودعات الشرق', 'East Warehouses']])
    sites.push(await site(t1, c1, ar, en));
  const s2 = await site(t1, c2, 'عقد صيانة المول', 'Mall maintenance');
  const s3 = await site(t2, c3, 'فيلا الواحة', 'Oasis Villas');

  const hr = await user(t1, 'hr@nasaq.demo', 'منى — الموارد البشرية', 'Mona — HR');
  const sup = await user(t1, 'supervisor@nasaq.demo', 'سعد — مشرف برج النخيل', 'Saad — Palm Tower foreman');
  const fin = await user(t1, 'finance@nasaq.demo', 'ليلى — المالية', 'Laila — Finance');
  const hr2 = await user(t2, 'hr@waha.demo', 'نورة — الواحة', 'Noura — Oasis HR');
  // platform owner and a few more fictional customers (no workers) so the owner's list looks real
  await db.query('insert into platform_owners(email,password_hash,name_ar,name_en) values($1,$2,$3,$4)', ['owner@platform.demo', hash, 'مالك المنصة (تجريبي)', 'Platform owner (demo)']);
  const more = [
    ['شركة البناء الحديث (تجريبية)', 'Modern Build Co. (demo)', 'hr@bina.demo', 2, 'active', null],
    ['مؤسسة الرافدين (تجريبية)', 'Rafidain Est. (demo)', 'hr@rafidain.demo', 1, 'trial', day(today, 2)],
    ['مجموعة الجسر (تجريبية)', 'Bridge Group (demo)', 'hr@jisr.demo', 3, 'active', null],
    ['شركة الصحراء (تجريبية)', 'Sahra Co. (demo)', 'hr@sahra.demo', 1, 'suspended', null],
  ];
  for (const [ar, en, email, plan, status, trial] of more) {
    const t = await tenant(ar, en), c = await company(t, ar.replace(' (تجريبية)', ''), en.replace(' (demo)', '')), u = await user(t, email, 'مدير الموارد البشرية', 'HR manager');
    await member(u, c, t, 'hr');
    await db.query('update tenants set plan_id=$2, status=$3, trial_ends=$4 where id=$1', [t, plan, status, trial]);
  }
  await db.query("update tenants set plan_id=1, status='trial', trial_ends=$2 where id=$1", [t2, day(today, 9)]);
  await member(hr, c1, t1, 'hr'); await member(hr, c2, t1, 'hr');
  await member(sup, c1, t1, 'supervisor', sites[0]); await member(fin, c1, t1, 'finance'); await member(hr2, c3, t2, 'hr');

  let n = 0;
  const people = async (t, c, count, siteOf) => {
    for (let i = 0; i < count; i++, n++) {
      const [fa, fe] = first[n % first.length], [la, le] = last[(n * 7 + Math.floor(n / first.length)) % last.length];
      const [ja, je] = jobs[i % 17 === 0 ? 6 : i % 6];
      const e = (await one('insert into employees(tenant_id,company_id,code,name_ar,name_en,job_ar,job_en) values($1,$2,$3,$4,$5,$6,$7) returning id',
        [t, c, 'E' + String(1001 + i), `${fa} ${la}`, `${fe} ${le}`, ja, je])).id;
      const s = siteOf(i);
      if (s) await db.query('insert into assignments(tenant_id,company_id,employee_id,site_id,during) values($1,$2,$3,$4,daterange($5,null))', [t, c, e, s, day(today, -90)]);
      for (const [k, base] of [['iqama', 40], ['passport', 200], ['work_permit', 60], ['insurance', 45]]) {
        let left = base + ((n * 13) % 300);
        if (k === 'iqama' && n % 41 === 3) left = 3 + (n % 25);
        if (k === 'work_permit' && n % 97 === 5) left = -(2 + (n % 6));
        await db.query('insert into documents(tenant_id,company_id,employee_id,kind,expires_on) values($1,$2,$3,$4,$5)', [t, c, e, k, day(today, left)]);
      }
    }
  };
  await people(t1, c1, 300, (i) => i < 100 ? sites[0] : i < 180 ? sites[1] : i < 249 ? sites[2] : i < 295 ? sites[3] : null);
  await people(t1, c2, 12, () => s2);
  await people(t2, c3, 25, () => s3);

  // a small organisation chart for the demo company, by trade
  const dept = async (code, ar, en, parent) => (await one('insert into departments(tenant_id,company_id,code,name_ar,name_en,parent_id) values($1,$2,$3,$4,$5,$6) returning id', [t1, c1, code, ar, en, parent])).id;
  const dOps = await dept('OPS', 'العمليات', 'Operations', null);
  const dCiv = await dept('CIV', 'أعمال الإنشاء', 'Construction works', dOps);
  const dMep = await dept('MEP', 'الأعمال الكهروميكانيكية', 'Electrical and plumbing', dOps);
  const dEqp = await dept('EQP', 'المعدات', 'Equipment', dOps);
  const dSup = await dept('SUP', 'الإشراف', 'Supervision', dOps);
  await dept('ADM', 'الإدارة', 'Administration', null);
  for (const [d, jobsIn] of [[dCiv, ['Laborer', 'Formwork carpenter', 'Steel fixer']], [dMep, ['Electrician', 'Plumber']], [dEqp, ['Equipment operator']], [dSup, ['Foreman']]])
    await db.query('update employees set department_id=$1 where company_id=$2 and job_en = any($3)', [d, c1, jobsIn]);
  await db.query('update departments set head_id=(select id from employees where company_id=$1 and job_en=$3 order by code limit 1) where id=$2', [c1, dSup, 'Foreman']);

  // made-up daily wages by job (SAR)
  await db.query(`insert into wages(tenant_id,company_id,employee_id,daily_wage)
    select tenant_id, company_id, id, case job_en when 'Laborer' then 85 when 'Formwork carpenter' then 130 when 'Steel fixer' then 130
      when 'Electrician' then 150 when 'Plumber' then 140 when 'Equipment operator' then 160 else 200 end from employees`);

  // three made-up projects over the first three sites; the fourth site is left without a project on purpose.
  // Budgets are picked so the demo shows all three states: near the limit, comfortable, and over.
  {
    const monthFirst = today.slice(0, 8) + '01', lastFirst = day(monthFirst, -1).slice(0, 8) + '01';
    const proj = [['P-101', 'برج النخيل — الهيكل والتشطيب', 'Palm Tower — structure and finishing', 560000, day(lastFirst, -62), null, sites[0]],
                  ['P-102', 'مجمع الندى السكني — المرحلة الأولى', 'Nada Compound — phase one', 900000, day(lastFirst, -62), null, sites[1]],
                  ['P-103', 'طريق الشمال — الرصف', 'North Road — paving', 300000, lastFirst, day(today, 120), sites[2]]];
    for (const [code, ar, en, budget, from, to, siteId] of proj) {
      const p = await one('insert into projects(tenant_id,company_id,code,name_ar,name_en,budget,starts_on,ends_on) values($1,$2,$3,$4,$5,$6,$7,$8) returning id', [t1, c1, code, ar, en, budget, from, to]);
      await db.query('update sites set project_id=$1 where id=$2', [p.id, siteId]);
    }
  }

  // last month, complete and approved, so a payroll run can be built, approved and paid in the demo
  const prevEnd = day(today.slice(0, 8) + '01', -1), prevStart = prevEnd.slice(0, 8) + '01';
  const prevDays = [];
  for (let d = prevStart; d <= prevEnd; d = day(d, 1)) if (new Date(d + 'T00:00:00Z').getUTCDay() !== 5) prevDays.push(d);
  for (let k = 0; k < sites.length; k++) {
    for (const [i, d] of prevDays.entries()) {
      await db.query(`
        insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,overtime,state,created_by,approved_by)
        select a.tenant_id, a.company_id, a.employee_id, a.site_id, $2::date,
               case when (a.employee_id * 7 + $3) % 17 = 0 then 'absent' else 'present' end,
               case when (a.employee_id * 7 + $3) % 17 <> 0 and (a.employee_id + $3) % 9 = 0 then 2 else 0 end,
               'approved', $4, $5
        from assignments a where a.site_id = $1`, [sites[k], d, i + 40, k === 0 ? sup : null, hr]);
    }
  }

  // attendance so far this month, with realistic gaps for the month-close screen
  const days = workingDays(today), past = days.filter((d) => d < today);
  const lastTwo = past.slice(-2), last1 = past.slice(-1);
  for (let k = 0; k < sites.length; k++) {
    for (const d of days) {
      if (k === 2 && lastTwo.includes(d)) continue;   // North Road did not send two days
      if (k === 3 && last1.includes(d)) continue;     // East Warehouses is one day late
      if (d === today && k !== 1) continue;           // today: only one site has sent so far
      const state = d === today || (last1.includes(d) && k < 2) ? 'submitted' : 'approved';
      await db.query(`
        insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,overtime,state,created_by,approved_by)
        select a.tenant_id, a.company_id, a.employee_id, a.site_id, $2::date,
               case when (a.employee_id * 7 + $3) % 17 = 0 then 'absent' else 'present' end,
               case when (a.employee_id * 7 + $3) % 17 <> 0 and (a.employee_id + $3) % 9 = 0 then 2 else 0 end,
               $4, $5, case when $4 = 'approved' then $6::int end
        from assignments a where a.site_id = $1`, [sites[k], d, days.indexOf(d), state, k === 0 ? sup : null, hr]);
    }
  }
  // set the project budgets from what has been spent so far, so the demo always shows the three states (near the limit, comfortable, over)
  for (const [code, ratio] of [['P-101', 0.85], ['P-102', 0.45], ['P-103', 1.06]]) {
    const { spent } = await one(`select coalesce(sum(w.daily_wage + a.overtime * w.daily_wage / 8 * 1.5), 0)::float spent
      from attendance a join wages w on w.employee_id = a.employee_id join sites s on s.id = a.site_id join projects p on p.id = s.project_id
      where p.code = $1 and p.company_id = $2 and a.state = 'approved' and a.status = 'present' and a.work_date >= p.starts_on`, [code, c1]);
    await db.query('update projects set budget = $1 where code = $2 and company_id = $3', [Math.ceil(spent / ratio / 10000) * 10000, code, c1]);
  }
  return { hr, sup, fin, c1 };
}

// demo requests (made through the same functions the app uses, so the rules are exercised by the seed too)
export async function seedRequests(db, today, who) {
  const d = (n) => day(today, n);
  const set = (u, c) => db.query("select set_config('app.user_id',$1,false), set_config('app.company_id',$2,false)", [String(u), String(c)]);
  const emp = async (c, code) => (await db.query('select id from employees where company_id=$1 and code=$2', [c, code])).rows[0].id;
  const run = async (u, c, sql, p) => { await set(u, c); return (await db.query(sql, p)).rows[0]; };
  const submit = (u, c, e, kind, type, from, to, amt, inst, why) =>
    run(u, c, 'select submit_request($1,$2,$3,$4,$5,$6,$7,$8) id', [e, kind, type, from, to, amt, inst, why]).then((r) => r.id);
  const decide = (u, c, id, ok, note) => run(u, c, 'select decide_request($1,$2,$3)', [id, ok, note]);
  const { hr, sup, fin, c1 } = who;
  const E = {};
  for (const code of ['E1003','E1005','E1008','E1011','E1014','E1020']) E[code] = await emp(c1, code);
  await db.query('set role app_user');
  // an approved annual leave (starts tomorrow), approved by HR only
  const a = await submit(sup, c1, E['E1003'], 'leave', 'annual', d(1), d(5), null, null, 'سفر لأهله');
  await decide(hr, c1, a, true, null);
  // a long leave: HR approved, now waiting for finance
  const b = await submit(sup, c1, E['E1005'], 'leave', 'unpaid', d(3), d(20), null, null, 'ظروف عائلية');
  await decide(hr, c1, b, true, null);
  // a fresh sick leave waiting for HR
  await submit(sup, c1, E['E1008'], 'leave', 'sick', d(0), d(2), null, null, 'تقرير طبي');
  // a rejected leave
  const r = await submit(sup, c1, E['E1011'], 'leave', 'annual', d(2), d(9), null, null, '');
  await decide(hr, c1, r, false, 'ضغط شغل في الأسبوع ده، يتأجل');
  // small advance waiting for HR, large advance waiting for HR then finance
  await submit(sup, c1, E['E1014'], 'advance', null, null, null, 400, 1, 'ظرف طارئ');
  await submit(sup, c1, E['E1020'], 'advance', null, null, null, 2500, 4, 'مصاريف علاج');
  await db.query('reset role');
  // an advance approved 25 days ago (600 over 3 instalments), so the payroll shows a real deduction
  await db.query('set role app_user');
  const old = await submit(sup, c1, await emp(c1, 'E1002'), 'advance', null, null, null, 600, 3, 'سلفة قديمة للعرض');
  await decide(hr, c1, old, true, null);
  await db.query('reset role');
  await db.query("update requests set decided_at = now() - interval '25 days' where id = $1", [old]);
}

// demo housing, vehicles, petty cash, purchases and letters. Written straight into the tables (as the superuser), with made-up names and numbers.
export async function seedModules(db, today, who) {
  const { hr, fin, c1 } = who;
  const d = (n) => day(today, n);
  const t1 = (await db.query('select tenant_id from companies where id=$1', [c1])).rows[0].tenant_id;
  const ins = async (sql, p) => (await db.query(sql, p)).rows[0];
  const emps = (await db.query("select id from employees where company_id=$1 and status<>'ended' order by code", [c1])).rows.map((r) => r.id);
  // housing: one camp nearly full, one half full, a villa that is completely full
  const units = [];
  for (const [code, ar, en, cap, rent] of [['CAMP-A', 'سكن العمال أ', 'Workers camp A', 40, 6000], ['CAMP-B', 'سكن العمال ب', 'Workers camp B', 30, 4500], ['VILLA-1', 'فيلا المشرفين', 'Supervisors villa', 6, 3200]])
    units.push((await ins('insert into housing_units(tenant_id,company_id,code,name_ar,name_en,capacity,monthly_rent,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id', [t1, c1, code, ar, en, cap, rent, hr])).id);
  const place = async (unit, from, to, since) => {
    for (const e of emps.slice(from, to)) await db.query('insert into housing_stays(tenant_id,company_id,employee_id,unit_id,during,created_by) values($1,$2,$3,$4,daterange($5,null),$6)', [t1, c1, e, unit, d(since), hr]);
  };
  await place(units[0], 0, 38, -80); await place(units[1], 38, 53, -60); await place(units[2], 53, 59, -45);
  const gone = emps[60];                      // one worker who already left the camp
  await db.query('insert into housing_stays(tenant_id,company_id,employee_id,unit_id,during,created_by) values($1,$2,$3,$4,daterange($5,$6),$7)', [t1, c1, gone, units[0], d(-70), d(-20), hr]);
  // vehicles with a month of fuel and one repair
  const veh = [['ABC 1234', 'بيك أب تويوتا', 'Toyota pickup', 'pickup', 70], ['XYZ 5521', 'حافلة نقل العمال', 'Workers bus', 'bus', 71], ['KLM 9087', 'شاحنة نقل', 'Transport truck', 'truck', 72], ['QRS 4410', 'سيارة المشرف', 'Supervisor car', 'car', 73], ['TUV 7702', 'حفار صغير', 'Mini excavator', 'equipment', null]];
  const vids = [];
  for (const [plate, ar, en, kind, drv] of veh)
    vids.push((await ins('insert into vehicles(tenant_id,company_id,plate,name_ar,name_en,kind,driver_id,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id', [t1, c1, plate, ar, en, kind, drv ? emps[drv] : null, hr])).id);
  let odo = [41200, 88300, 120450, 30100, null];
  for (let w = 5; w >= 0; w--) for (let i = 0; i < 4; i++) {
    odo[i] += 300 + i * 40;
    await db.query("insert into vehicle_logs(tenant_id,company_id,vehicle_id,log_date,kind,amount,odometer,note,created_by) values($1,$2,$3,$4,'fuel',$5,$6,'',$7)", [t1, c1, vids[i], d(-w * 7 - i), 180 + i * 35, odo[i], hr]);
  }
  await db.query("insert into vehicle_logs(tenant_id,company_id,vehicle_id,log_date,kind,amount,odometer,note,created_by) values($1,$2,$3,$4,'maintenance',950,$5,'تغيير زيت وفلاتر',$6)", [t1, c1, vids[2], d(-10), null, hr]);
  await db.query("update vehicles set status='maintenance' where id=$1", [vids[4]]);
  // petty cash: balance ends well above the 500 alert line
  const cash = async (date, kind, amount, cat, note, void_ = null) => db.query('insert into cash_entries(tenant_id,company_id,entry_date,kind,amount,category,note,state,void_reason,voided_by,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [t1, c1, d(date), kind, amount, cat, note, void_ ? 'voided' : 'posted', void_, void_ ? fin : null, fin]);
  await cash(-34, 'topup', 8000, 'topup', 'تغذية العهدة');
  await cash(-30, 'expense', 420, 'tools', 'مستلزمات صغيرة للموقع');
  await cash(-26, 'expense', 275, 'transport', 'نقل معدات');
  await cash(-21, 'expense', 610, 'food', 'وجبات الوردية');
  await cash(-18, 'expense', 90, 'other', 'تصوير أوراق', 'سُجلت مرتين بالغلط');
  await cash(-14, 'expense', 1300, 'fuel', 'وقود للمعدات');
  await cash(-9, 'topup', 3000, 'topup', 'تغذية العهدة');
  await cash(-5, 'expense', 480, 'housing', 'صيانة بسيطة في السكن');
  // purchases: one of each state (approved ones were decided by finance, never by the person who asked)
  const projects = (await db.query('select id from projects where company_id=$1 order by code', [c1])).rows.map((r) => r.id);
  // two petty-cash expenses belong to projects, so the project cost shows more than labor and purchases
  await db.query("update cash_entries set project_id=$1 where company_id=$2 and note='مستلزمات صغيرة للموقع'", [projects[0], c1]);
  await db.query("update cash_entries set project_id=$1 where company_id=$2 and note='وقود للمعدات'", [projects[2], c1]);
  const po = async (code, supplier, proj, state, items, ago) => {
    const total = items.reduce((s, [, q, p]) => s + q * p, 0);
    const o = await ins('insert into purchase_orders(tenant_id,company_id,code,supplier,project_id,note,total,state,created_by,created_at,decided_by,decided_at,decision_note,received_by,received_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,now()-($10||\' days\')::interval,$11,$12,$13,$14,$15) returning id',
      [t1, c1, code, supplier, proj, '', total, state, hr, String(ago), ['approved', 'received', 'rejected'].includes(state) ? fin : null, ['approved', 'received', 'rejected'].includes(state) ? new Date(Date.now() - (ago - 1) * 864e5).toISOString() : null,
        state === 'rejected' ? 'السعر أعلى من عرض آخر، اطلب عرضين' : null, state === 'received' ? hr : null, state === 'received' ? new Date(Date.now() - (ago - 3) * 864e5).toISOString() : null]);
    for (const [item, qty, price] of items) await db.query('insert into purchase_items(tenant_id,company_id,po_id,item,qty,unit_price) values($1,$2,$3,$4,$5,$6)', [t1, c1, o.id, item, qty, price]);
  };
  const Y = today.slice(0, 4);
  await po(`PO-${Y}-0001`, 'مؤسسة المواد المتحدة (تجريبية)', projects[0], 'received', [['أسمنت كيس ٥٠ كجم', 400, 18.5], ['حديد تسليح طن', 6, 2650]], 25);
  await po(`PO-${Y}-0002`, 'شركة الأدوات الصناعية (تجريبية)', projects[1], 'approved', [['خوذات أمان', 60, 22], ['قفازات عمل', 120, 6.5], ['أحذية أمان', 40, 85]], 9);
  await po(`PO-${Y}-0003`, 'مورد الكهرباء (تجريبي)', projects[2], 'submitted', [['كابلات ٤ مم لفة', 12, 310], ['لوحات توزيع', 3, 1450]], 2);
  await po(`PO-${Y}-0004`, 'مؤسسة المواد المتحدة (تجريبية)', null, 'rejected', [['خزان مياه ٢٠٠٠ لتر', 4, 1900]], 15);
  // letters: a few answered, two still open and old enough to show in the alerts
  const letter = async (n, dir, ago, party, subject, state, proj) => db.query('insert into letters(tenant_id,company_id,ref,direction,letter_date,party,subject,state,closed_at,project_id,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [t1, c1, `${dir.toUpperCase()}-${d(-ago).slice(0, 4)}-${String(n).padStart(4, '0')}`, dir, d(-ago), party, subject, state, state === 'done' ? new Date().toISOString() : null, proj, hr]);
  await letter(1, 'in', 40, 'جهة التأمين (تجريبية)', 'تجديد وثيقة التأمين على العمال', 'done', null);
  await letter(2, 'in', 28, 'مالك المشروع (تجريبي)', 'طلب جدول زمني محدّث', 'open', projects[0]);
  await letter(1, 'out', 26, 'مالك المشروع (تجريبي)', 'تسليم الجدول الزمني المحدّث', 'done', projects[0]);
  await letter(3, 'in', 17, 'مكتب الاستشارات (تجريبي)', 'ملاحظات على أعمال الأسبوع الماضي', 'open', projects[1]);
  await letter(2, 'out', 8, 'مورد الكهرباء (تجريبي)', 'استفسار عن موعد التوريد', 'done', projects[2]);
  await letter(4, 'in', 3, 'بلدية المنطقة (تجريبية)', 'إشعار تفتيش دوري', 'open', null);
}

// demo hiring, contracts, leaving and reviews. Hire dates and contracts are written directly; candidates, separations and reviews go through the same functions the app uses.
export async function seedLifecycle(db, today, who) {
  const { hr, fin, c1 } = who;
  const Y = today.slice(0, 4);
  await db.query(`update employees set hired_on = $1::date - (60 + (id * 53) % 1700)`, [today]);
  await db.query(`insert into contracts(tenant_id, company_id, employee_id, kind, during, created_by)
    select e.tenant_id, e.company_id, e.id, case when e.rn <= 12 then 'fixed' else 'open' end,
           case when e.rn <= 12 then daterange($2::date - 330, $2::date + (e.rn * 4 + 1)::int) else daterange(e.hired_on, null) end, $3
      from (select e.*, row_number() over (order by code) rn from employees e where company_id = $1 and status <> 'ended') e where e.rn <= 292`, [c1, today, hr]);
  const set = (u) => db.query("select set_config('app.user_id',$1,false), set_config('app.company_id',$2,false)", [String(u), String(c1)]);
  const run = async (u, sql, p) => { await set(u); return (await db.query(sql, p)).rows[0]; };
  const emp = async (code) => (await db.query('select id from employees where company_id=$1 and code=$2', [c1, code])).rows[0].id;
  const d = (n) => day(today, n);
  const E = {}; for (const code of ['E1030', 'E1031', 'E1032', 'E1040', 'E1041', 'E1042', 'E1043', 'E1044', 'E1045', 'E1046', 'E1047', 'E1048']) E[code] = await emp(code);
  await db.query('set role app_user');
  const cand = async (ar, en, job, jobEn, src, wage, note, moves) => {
    const c = await run(hr, 'select add_candidate($1,$2,$3,$4,$5,$6,$7) id', [ar, en, job, jobEn, src, wage, note]);
    for (const m of moves) await run(hr, 'select move_candidate($1,$2)', [c.id, m]);
  };
  await cand('ياسر عبد الله', 'Yasser Abdullah', 'كهربائي', 'Electrician', 'referral', 150, 'خبرة ٥ سنوات في التمديدات', []);
  await cand('وليد سالم', 'Walid Salem', 'نجار مسلح', 'Formwork carpenter', 'walk_in', 130, '', ['interview']);
  await cand('عماد فتحي', 'Emad Fathy', 'سباك', 'Plumber', 'ad', 140, 'عرض مقدم، مستني رده', ['interview', 'offer']);
  await cand('بشير نعمان', 'Bashir Noman', 'عامل', 'Laborer', 'walk_in', 85, '', ['interview', 'offer']);
  await cand('زياد مراد', 'Ziad Murad', 'حداد مسلح', 'Steel fixer', 'referral', 135, 'مرفوض: الخبرة أقل من المطلوب', ['rejected']);
  await cand('نادر حلمي', 'Nader Helmy', 'مشرف عمال', 'Foreman', 'ad', 210, '', ['interview']);
  // leaving: one waiting for finance, one approved and still in the future, one approved and already due
  await run(hr, "select request_separation($1,'resignation',$2,$3,'سفر نهائي لبلده') id", [E['E1030'], d(-3), d(27)]);
  const a = await run(hr, "select request_separation($1,'contract_end',$2,$3,'انتهاء العقد') id", [E['E1031'], d(-5), d(10)]);
  await run(fin, 'select decide_separation($1,true,$2)', [a.id, 'تمام']);
  const b = await run(hr, "select request_separation($1,'termination',$2,$3,'مخالفة تعليمات السلامة') id", [E['E1032'], d(-8), d(-1)]);
  await run(fin, 'select decide_separation($1,true,$2)', [b.id, '']);
  // reviews for the first half of this year
  const scores = [[4, 5, 4], [5, 4, 5], [3, 4, 3], [4, 4, 4], [5, 5, 4], [2, 3, 3], [4, 3, 4], [5, 5, 5], [3, 3, 4]];
  for (const [i, code] of ['E1040', 'E1041', 'E1042', 'E1043', 'E1044', 'E1045', 'E1046', 'E1047', 'E1048'].entries())
    await run(hr, 'select add_review($1,$2,$3,$4,$5,$6)', [E[code], `${Y}-H1`, ...scores[i], i === 5 ? 'تأخير متكرر في الصباح' : '']);
  await db.query('reset role');
}
