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
}
