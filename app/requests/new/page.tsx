import Link from 'next/link';
import { submitRequest } from '../../../lib/actions';
import { requireUser, today } from '../../../lib/app';
import Shell from '../../shell';
import RequestForm from './form';

export default async function NewRequest({ searchParams }) {
  const u = await requireUser(['hr', 'supervisor']);
  const { q, t, name } = u;
  const sp = await searchParams;
  const code = String(sp.code ?? '').trim();
  const year = Number(today().slice(0, 4));
  const [emp] = code ? await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, e.status,
      leave_used(e.id, $2) used, leave_allowance() allowance,
      (select count(*)::int from requests r where r.employee_id = e.id and r.state = 'pending') open_requests,
      (select s.name_ar from assignments a join sites s on s.id = a.site_id where a.employee_id = e.id and a.during @> current_date limit 1) site_ar,
      (select s.name_en from assignments a join sites s on s.id = a.site_id where a.employee_id = e.id and a.during @> current_date limit 1) site_en
    from employees e where upper(e.code) = upper($1)`, [code, year]) : [];
  const flows = await q('select kind, role, min_value::float from approval_flows order by kind, step_no');
  const roles = { hr: t('الموارد البشرية', 'HR'), finance: t('المالية', 'Finance'), supervisor: t('المشرف', 'Foreman') };
  const tx = {
    kind: t('نوع الطلب', 'Kind of request'), leave: t('إجازة', 'Leave'), advance: t('سلفة', 'Advance'),
    type: t('نوع الإجازة', 'Leave type'), annual: t('سنوية', 'Annual'), sick: t('مرضية', 'Sick'), unpaid: t('بدون أجر', 'Unpaid'),
    from: t('من يوم', 'From'), to: t('إلى يوم', 'To'), days: t('{n} يوم', '{n} day(s)'), left: t('المتبقي من رصيد السنة: {n}', 'Left this year: {n}'),
    amount: t('المبلغ (ر.س، لحد ٥٠٠٠)', 'Amount (SAR, up to 5000)'), installments: t('عدد الأقساط', 'Instalments'),
    reason: t('السبب (اختياري)', 'Reason (optional)'), chain: t('هتمشي على الموافقات دي بالترتيب:', 'It will go through these approvals in order:'),
    send: t('ابعت الطلب', 'Send the request'),
  };
  return (
    <Shell u={u} path="/requests" title={t('طلب جديد', 'New request')} sp={sp}>
      <p className="mb-3"><Link href="/requests">{t('← رجوع للطلبات', '← Back to requests')}</Link></p>
      <section className="panel">
        <header><h2>{t('١. اختار العامل', '1. Pick the worker')}</h2></header>
        <form method="get" className="p-3 d-flex gap-2 flex-wrap">
          <input className="form-control ltr" style={{ maxWidth: 260 }} name="code" defaultValue={code} placeholder={t('كود العامل، مثلًا E1003', 'Worker code, e.g. E1003')} aria-label={t('كود العامل', 'Worker code')} required />
          <button className="btn btn-outline-secondary">{t('ابحث', 'Find')}</button>
        </form>
        {code && !emp && <p className="px-3 pb-3 m-0 text-danger">■ {t('مفيش عامل بالكود ده في نطاقك.', 'No worker with that code in your scope.')}</p>}
        {emp && <div className="worker-card">
          <div><b>{name(emp)}</b><span className="text-secondary small">{name(emp, 'job')} · <span className="ltr">{emp.code}</span></span></div>
          <div><b>{emp.site_ar ? name(emp, 'site') : '—'}</b><span className="text-secondary small">{t('الموقع الحالي', 'Current site')}</span></div>
          <div><b className="ltr">{emp.allowance - emp.used} / {emp.allowance}</b><span className="text-secondary small">{t(`رصيد الإجازة السنوية ${year}`, `Annual leave left ${year}`)}</span></div>
          {emp.open_requests > 0 && <div><b>{emp.open_requests}</b><span className="text-secondary small">{t('طلبات مفتوحة لسه', 'open requests')}</span></div>}
        </div>}
      </section>
      {emp && emp.status !== 'ended' && <section className="panel">
        <header><h2>{t('٢. بيانات الطلب', '2. The request')}</h2></header>
        <RequestForm action={submitRequest} employee={emp.id} code={emp.code} flows={flows} tx={tx} roles={roles} left={emp.allowance - emp.used} />
      </section>}
    </Shell>
  );
}
