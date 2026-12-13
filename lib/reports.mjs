// Report definitions. Every report runs as the signed-in person (q), so row level security decides what they can read.
import { TEMPLATE_HEADERS } from './import.mjs';
export const KINDS = {
  summary: { ar: 'ملخص الشهر', en: 'Month summary', monthly: true },
  attendance: { ar: 'الحضور والغياب بالعامل', en: 'Attendance by worker', monthly: true },
  projects: { ar: 'تكلفة المشاريع', en: 'Project cost', monthly: true },
  payroll: { ar: 'كشف المرتبات', en: 'Payroll', monthly: true },
  leave: { ar: 'الإجازات', en: 'Leave', monthly: true },
  advances: { ar: 'السلف', en: 'Advances', monthly: false },
  cash: { ar: 'العهدة النقدية', en: 'Petty cash', monthly: true },
  purchases: { ar: 'أوامر الشراء', en: 'Purchase orders', monthly: true },
  workers: { ar: 'العمال (بشكل ملف الاستيراد)', en: 'Workers (import file format)', monthly: false },
};
// digits and dashes after Arabic text would be shown back to front; a left-to-right mark in front keeps a date or month in its normal order
export const ltr = (s) => '\u200E' + s;
export const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? '')) ? String(m) : null;
const lastDay = (ym) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

export async function buildReport(kind, { q, lang = 'ar', role, month }) {
  const def = KINDS[kind];
  if (!def) return null;
  const t = (ar, en) => (lang === 'ar' ? ar : en);
  const nm = (r, k = '') => (lang === 'ar' ? r[k + 'name_ar'] : r[k + 'name_en']) ?? r[k + 'name_ar'];
  const ym = def.monthly ? validMonth(month) : null;
  const from = ym ? ym + '-01' : null, to = ym ? lastDay(ym) : null;
  const rep = { kind, rtl: lang === 'ar', sheet: def[lang], title: def[lang] + (ym ? ` — ${ltr(ym)}` : ''), month: ym, totalLabel: t('الإجمالي', 'Total'),
    note: t('بيانات تجريبية للعرض', 'Demo data for illustration'), columns: [], rows: [], message: null };
  const col = (ar, en, type = 'text', width = 14, sum = false) => ({ label: t(ar, en), type, width, sum });

  if (kind === 'summary') {
    rep.columns = [col('البند', 'Item', 'text', 46), col('العدد', 'Count', 'int', 14), col('المبلغ (ر.س)', 'Amount (SAR)', 'money', 18)];
    const [c] = await q(`select coalesce(sum(present),0)::int present, coalesce(sum(paid_leave),0)::int paid_leave, coalesce(sum(unpaid_leave),0)::int unpaid_leave,
        coalesce(sum(absent),0)::int absent, coalesce(sum(unrecorded),0)::int unrecorded, coalesce(sum(overtime),0)::float overtime, (count(*) filter (where present > 0))::int workers
      from payroll_calc($1)`, [from]);
    const [rec] = await q('select allocated::float, leave_pay::float, payroll_gross::float from labor_reconcile($1)', [from]);
    const [run] = await q(`select r.state, count(l.id)::int workers, coalesce(sum(l.net),0)::float net, coalesce(sum(l.advance_deduction),0)::float ded
      from payroll_runs r left join payroll_lines l on l.run_id = r.id where r.month = $1 group by r.id`, [from]);
    const [pend] = await q(`select count(*)::int n from requests where state = 'pending'`);
    const stateName = { draft: t('مسودة', 'Draft'), approved: t('معتمد', 'Approved'), paid: t('مدفوع (محاكاة)', 'Paid (simulated)') };
    rep.rows = [
      [t('عمال حضروا في الشهر', 'Workers who attended'), c.workers, null],
      [t('أيام حضور معتمدة', 'Approved days present'), c.present, null],
      [t('أيام غياب', 'Days absent'), c.absent, null],
      [t('أيام إجازة مدفوعة', 'Paid leave days'), c.paid_leave, null],
      [t('أيام إجازة بدون أجر', 'Unpaid leave days'), c.unpaid_leave, null],
      [t('أيام موزع فيها عامل ومتسجلش حضور', 'Assigned days with no attendance recorded'), c.unrecorded, null],
      [t('ساعات إضافي معتمدة', 'Approved overtime hours'), c.overtime, null],
      ...(role === 'hr' ? [[t('حضور لسه مستني اعتماد', 'Attendance still waiting approval'),
        (await q(`select count(*)::int n from attendance where state = 'submitted' and work_date between $1 and $2`, [from, to]))[0].n, null]] : []),
      [t('طلبات إجازة وسلف مستنية قرار (دلوقتي)', 'Leave and advance requests waiting (now)'), pend.n, null],
      [t('تكلفة العمالة الموزعة على المواقع', 'Labor cost allocated to sites'), null, rec.allocated],
      [t('أجور الإجازات المدفوعة (من غير موقع)', 'Paid leave pay (no site)'), null, rec.leave_pay],
      [t('إجمالي المرتبات (أساسي + إضافي)', 'Payroll gross (base + overtime)'), null, rec.payroll_gross],
      [t('حالة كشف المرتبات', 'Payroll run state') + ': ' + (run ? stateName[run.state] : t('مفيش كشف', 'no run')), run?.workers ?? null, null],
      ...(run ? [[t('خصم السلف في الكشف', 'Advance deductions in the run'), null, run.ded], [t('صافي الكشف', 'Run net total'), null, run.net]] : []),
    ];
  } else if (kind === 'attendance') {
    rep.columns = [col('الكود', 'Code', 'text', 11), col('العامل', 'Worker', 'text', 28), col('المهنة', 'Job', 'text', 18), col('الموقع الأساسي', 'Main site', 'text', 22),
      col('أيام حضور', 'Days present', 'int', 12, true), col('إجازة مدفوعة', 'Paid leave', 'int', 12, true), col('إجازة بدون أجر', 'Unpaid leave', 'int', 12, true),
      col('غياب', 'Absent', 'int', 10, true), col('غير مسجل', 'Not recorded', 'int', 12, true), col('ساعات إضافي', 'Overtime h', 'dec', 12, true)];
    const rows = await q(`select e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, c.present, c.paid_leave, c.unpaid_leave, c.absent, c.unrecorded, c.overtime::float ot,
        (select s.name_ar || '|' || s.name_en from attendance a join sites s on s.id = a.site_id where a.employee_id = e.id and a.state = 'approved' and a.status = 'present'
           and a.work_date between $1 and $2 group by s.id, s.name_ar, s.name_en order by count(*) desc, s.id limit 1) site
      from payroll_calc($1) c join employees e on e.id = c.employee_id order by e.code`, [from, to]);
    rep.rows = rows.map((r) => [r.code, nm(r), (lang === 'ar' ? r.job_ar : r.job_en),
      r.site ? r.site.split('|')[lang === 'ar' ? 0 : 1] : '', r.present, r.paid_leave, r.unpaid_leave, r.absent, r.unrecorded, r.ot]);
  } else if (kind === 'projects') {
    rep.columns = [col('الكود', 'Code', 'text', 10), col('المشروع', 'Project', 'text', 38), col('الحالة', 'State', 'text', 10), col('مواقع', 'Sites', 'int', 8, true),
      col('الميزانية', 'Budget', 'money', 16, true), col('المصروف حتى النهارده', 'Spent to date', 'money', 20, true), col('النسبة %', 'Used %', 'dec', 10),
      col(`تكلفة ${ltr(ym)}`, `Cost in ${ym}`, 'money', 18, true)];
    const rows = await q(`select p.code, p.name_ar, p.name_en, p.state, p.budget::float budget, (select count(*) from sites s where s.project_id = p.id)::int sites,
        (coalesce(k.spent, 0) + coalesce(o.spent, 0))::float spent, (coalesce(k.m, 0) + coalesce(o.m, 0))::float m
      from projects p left join lateral (select sum(c.base + c.overtime_pay) spent, sum(c.base + c.overtime_pay) filter (where c.mth = $1::date) m from project_cost(p.id) c) k on true
      left join lateral (select sum(x.amount) spent, sum(x.amount) filter (where x.mth = $1::date) m from project_other_cost(p.id) x where x.source in ('purchase','cash')) o on true
      order by p.code`, [from]);
    rep.rows = rows.map((r) => [r.code, nm(r), r.state === 'closed' ? t('مقفول', 'Closed') : t('شغال', 'Active'), r.sites, r.budget, r.spent, r.budget ? Math.round((r.spent / r.budget) * 1000) / 10 : 0, r.m]);
  } else if (kind === 'payroll') {
    rep.columns = [col('الكود', 'Code', 'text', 11), col('العامل', 'Worker', 'text', 28), col('الأجر اليومي', 'Daily wage', 'money', 12), col('أيام حضور', 'Days present', 'int', 11, true),
      col('إجازة مدفوعة', 'Paid leave', 'int', 11, true), col('غياب', 'Absent', 'int', 9, true), col('إجازة بدون أجر', 'Unpaid leave', 'int', 12, true), col('غير مسجل', 'Not recorded', 'int', 11, true),
      col('ساعات إضافي', 'Overtime h', 'dec', 11, true), col('الأساسي', 'Base', 'money', 14, true), col('الإضافي', 'Overtime pay', 'money', 14, true),
      col('بدلات', 'Allowances', 'money', 12, true), col('خصومات', 'Penalties', 'money', 12, true), col('خصم السلف', 'Advances', 'money', 14, true), col('الصافي', 'Net', 'money', 14, true)];
    const [run] = await q('select id, state from payroll_runs where month = $1', [from]);
    if (!run) { rep.message = t('مفيش كشف مرتبات للشهر ده لسه.', 'There is no payroll run for this month yet.'); }
    else {
      const stateName = { draft: t('مسودة', 'Draft'), approved: t('معتمد', 'Approved'), paid: t('مدفوع (محاكاة)', 'Paid (simulated)') };
      rep.title += ` (${stateName[run.state]})`;
      const rows = await q(`select e.code, e.name_ar, e.name_en, l.daily_wage::float wage, l.present_days, l.paid_leave_days, l.absent_days, l.unpaid_leave_days, l.unrecorded_days,
          l.overtime_hours::float oth, l.base::float base, l.overtime_pay::float ot, l.allowances::float allow, l.penalties::float pen, l.advance_deduction::float ded, l.net::float net
        from payroll_lines l join employees e on e.id = l.employee_id where l.run_id = $1 order by e.code`, [run.id]);
      rep.rows = rows.map((r) => [r.code, nm(r), r.wage, r.present_days, r.paid_leave_days, r.absent_days, r.unpaid_leave_days, r.unrecorded_days, r.oth, r.base, r.ot, r.allow, r.pen, r.ded, r.net]);
    }
  } else if (kind === 'leave') {
    rep.columns = [col('الكود', 'Code', 'text', 11), col('العامل', 'Worker', 'text', 28), col('النوع', 'Type', 'text', 14), col('من', 'From', 'text', 12), col('إلى', 'To', 'text', 12),
      col('الأيام', 'Days', 'int', 8, true), col('الحالة', 'State', 'text', 12)];
    const rows = await q(`select e.code, e.name_ar, e.name_en, r.leave_type, to_char(r.from_date, 'YYYY-MM-DD') f, to_char(r.to_date, 'YYYY-MM-DD') t, r.days, r.state
      from requests r join employees e on e.id = r.employee_id where r.kind = 'leave' and r.from_date <= $2 and r.to_date >= $1 order by r.from_date, e.code`, [from, to]);
    const type = { annual: t('سنوية', 'Annual'), sick: t('مرضية', 'Sick'), unpaid: t('بدون أجر', 'Unpaid') };
    const state = { pending: t('مستنية قرار', 'Pending'), approved: t('معتمدة', 'Approved'), rejected: t('مرفوضة', 'Rejected'), cancelled: t('ملغية', 'Cancelled') };
    rep.rows = rows.map((r) => [r.code, nm(r), type[r.leave_type] ?? r.leave_type, r.f, r.t, r.days, state[r.state] ?? r.state]);
  } else if (kind === 'workers') {
    if (role !== 'hr') { rep.message = t('التقرير ده لشؤون العاملين بس.', 'This report is for HR only.'); return rep; }
    const h = TEMPLATE_HEADERS[lang];
    rep.columns = [{ label: h[0], type: 'text', width: 12 }, { label: h[1], type: 'text', width: 28 }, { label: h[2], type: 'text', width: 28 }, { label: h[3], type: 'text', width: 18 },
      { label: h[4], type: 'text', width: 18 }, { label: h[5], type: 'text', width: 22 }, { label: h[6], type: 'money', width: 14 }];
    rep.note = t('نفس شكل ملف الاستيراد: عدّل وارفعه تاني لتحديث البيانات.', 'Same shape as the import file: edit it and upload it again to update.');
    const rows = await q(`select e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, s.name_ar site_ar, s.name_en site_en, w.daily_wage::float wage
      from employees e left join assignments a on a.employee_id = e.id and a.during @> current_date left join sites s on s.id = a.site_id left join wages w on w.employee_id = e.id
      where e.status <> 'ended' order by e.code`);
    rep.rows = rows.map((r) => [r.code, r.name_ar, r.name_en, r.job_ar, r.job_en, (lang === 'ar' ? r.site_ar : r.site_en) ?? '', r.wage]);
  } else if (kind === 'advances') {
    rep.columns = [col('الكود', 'Code', 'text', 11), col('العامل', 'Worker', 'text', 28), col('المبلغ', 'Amount', 'money', 14, true), col('الأقساط', 'Instalments', 'int', 10),
      col('الحالة', 'State', 'text', 12), col('تاريخ القرار', 'Decided', 'text', 13), col('اتخصم', 'Deducted', 'money', 14, true), col('المتبقي', 'Remaining', 'money', 14, true)];
    const rows = await q(`select e.code, e.name_ar, e.name_en, r.amount::float amount, r.installments, r.state, to_char(r.decided_at, 'YYYY-MM-DD') decided,
        coalesce((select sum(d.amount) from advance_deductions d where d.request_id = r.id), 0)::float ded
      from requests r join employees e on e.id = r.employee_id where r.kind = 'advance' order by r.created_at desc, e.code`);
    const state = { pending: t('مستنية قرار', 'Pending'), approved: t('معتمدة', 'Approved'), rejected: t('مرفوضة', 'Rejected'), cancelled: t('ملغية', 'Cancelled') };
    rep.rows = rows.map((r) => [r.code, nm(r), r.amount, r.installments, state[r.state] ?? r.state, r.decided ?? '', r.ded, r.state === 'approved' ? Math.round((r.amount - r.ded) * 100) / 100 : 0]);
  } else if (kind === 'cash') {
    rep.columns = [col('التاريخ', 'Date', 'text', 13), col('النوع', 'Type', 'text', 12), col('البند', 'Category', 'text', 14), col('المبلغ (+ تغذية / − مصروف)', 'Amount (+ top-up / − expense)', 'money', 22, true), col('المشروع', 'Project', 'text', 12), col('ملاحظة', 'Note', 'text', 40)];
    const cat = { topup: t('تغذية', 'Top-up'), fuel: t('وقود', 'Fuel'), food: t('وجبات', 'Meals'), tools: t('أدوات', 'Tools'), transport: t('نقل', 'Transport'), housing: t('سكن', 'Housing'), other: t('أخرى', 'Other') };
    const rows = await q(`select to_char(c.entry_date, 'YYYY-MM-DD') d, c.kind, c.category, (case c.kind when 'topup' then c.amount else -c.amount end)::float amount, p.code, c.note
      from cash_entries c left join projects p on p.id = c.project_id where c.state = 'posted' and c.entry_date between $1 and $2 order by c.entry_date, c.id`, [from, to]);
    rep.note = t('القيود الملغية مش داخلة في التقرير. الإجمالي = صافي الحركة في الشهر.', 'Voided entries are not included. The total is the net movement of the month.');
    rep.rows = rows.map((r) => [ltr(r.d), r.kind === 'topup' ? t('تغذية', 'Top-up') : t('مصروف', 'Expense'), cat[r.category], r.amount, r.code ?? '', r.note]);
  } else if (kind === 'purchases') {
    rep.columns = [col('الرقم', 'No.', 'text', 16), col('التاريخ', 'Date', 'text', 13), col('المورد', 'Supplier', 'text', 30), col('المشروع', 'Project', 'text', 12), col('الإجمالي', 'Total', 'money', 16, true), col('الحالة', 'State', 'text', 22)];
    const st = { submitted: t('مستني اعتماد المالية', 'Waiting for finance'), approved: t('معتمد', 'Approved'), received: t('اتسلّم', 'Received'), rejected: t('مرفوض', 'Rejected'), cancelled: t('ملغي', 'Cancelled') };
    const rows = await q(`select o.code, to_char(o.created_at, 'YYYY-MM-DD') d, o.supplier, p.code p_code, o.total::float total, o.state from purchase_orders o left join projects p on p.id = o.project_id
      where o.created_at::date between $1 and $2 and o.state not in ('rejected','cancelled') order by o.created_at, o.id`, [from, to]);
    rep.note = t('المرفوض والملغي مش داخلين في الإجمالي.', 'Rejected and cancelled orders are not included.');
    rep.rows = rows.map((r) => [r.code, ltr(r.d), r.supplier, r.p_code ?? '', r.total, st[r.state]]);
  }
  return rep;
}
