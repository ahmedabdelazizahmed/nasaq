import { requireUser } from '../../../../lib/app';

// text starting with = + - @ would run as a formula in Excel
const cell = (v: any) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { q, t, name } = await requireUser(['hr', 'finance']);
  const rid = Number((await params).id);
  if (!Number.isInteger(rid)) return new Response('Not found', { status: 404 });
  const [run] = await q("select to_char(month, 'YYYY-MM') ym, state from payroll_runs where id = $1", [rid]);
  if (!run) return new Response('Not found', { status: 404 });
  const rows = await q(`select e.code, e.name_ar, e.name_en, l.daily_wage::float wage, l.present_days, l.paid_leave_days, l.absent_days, l.unpaid_leave_days, l.unrecorded_days,
      l.overtime_hours::float oth, l.base::float base, l.overtime_pay::float ot, l.allowances::float allow, l.penalties::float pen, l.advance_deduction::float ded, l.net::float net
    from payroll_lines l join employees e on e.id = l.employee_id where l.run_id = $1 order by e.code`, [rid]);
  const head = [t('الكود', 'Code'), t('الاسم', 'Name'), t('الأجر اليومي', 'Daily wage'), t('أيام حضور', 'Days present'), t('إجازة مدفوعة', 'Paid leave'), t('غياب', 'Absent'),
    t('إجازة بدون أجر', 'Unpaid leave'), t('أيام غير مسجلة', 'Unrecorded days'), t('ساعات إضافي', 'Overtime hours'), t('الأساسي', 'Base'), t('الإضافي', 'Overtime pay'), t('بدلات', 'Allowances'), t('خصومات', 'Penalties'), t('خصم السلف', 'Advance deduction'), t('الصافي', 'Net')];
  const csv = [head, ...rows.map((r) => [r.code, name(r), r.wage, r.present_days, r.paid_leave_days, r.absent_days, r.unpaid_leave_days, r.unrecorded_days, r.oth, r.base, r.ot, r.allow, r.pen, r.ded, r.net])]
    .map((l) => l.map(cell).join(',')).join('\r\n');
  return new Response('﻿' + csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="payroll-${run.ym}-${run.state}.csv"` } });
}
