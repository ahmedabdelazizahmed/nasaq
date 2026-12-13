import Link from 'next/link';
import { notFound } from 'next/navigation';
import { approvePayroll, discardPayroll, payPayroll, rebuildPayroll, reopenPayroll } from '../../../lib/actions';
import { requireUser } from '../../../lib/app';
import Shell from '../../shell';

const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAGE = 50;

export default async function Run({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me, lang } = u;
  const { id } = await params;
  const sp = await searchParams;
  const rid = Number(id);
  if (!Number.isInteger(rid)) notFound();
  const [run] = await q(`select r.id, to_char(r.month, 'YYYY-MM') ym, r.state, r.note, r.fingerprint = payroll_fingerprint(r.month) fresh,
      r.month < date_trunc('month', current_date) ended,
      bu.name_ar b_ar, bu.name_en b_en, au.name_ar a_ar, au.name_en a_en, pu.name_ar p_ar, pu.name_en p_en, r.approved_at::date approved_on, r.paid_at::date paid_on,
      (select count(*)::int from attendance a where a.state = 'submitted' and a.work_date >= r.month and a.work_date < r.month + interval '1 month') waiting
    from payroll_runs r left join users bu on bu.id = r.built_by left join users au on au.id = r.approved_by left join users pu on pu.id = r.paid_by where r.id = $1`, [rid]);
  if (!run) notFound();
  const filter = ['all', 'flag', 'advance'].includes(sp.f) ? sp.f : 'all';
  const search = String(sp.s ?? '').trim();
  const [tot] = await q(`select count(*)::int n, coalesce(sum(base),0)::float base, coalesce(sum(overtime_pay),0)::float ot, coalesce(sum(allowances),0)::float allow, coalesce(sum(penalties),0)::float pen, coalesce(sum(advance_deduction),0)::float ded, coalesce(sum(net),0)::float net,
      count(*) filter (where unrecorded_days > 0)::int unrecorded, coalesce(sum(unrecorded_days),0)::int unrecorded_days,
      count(*) filter (where advance_deduction > 0)::int with_adv from payroll_lines where run_id = $1`, [rid]);
  const rows = await q(`select l.*, l.base::float base_f, l.overtime_pay::float ot_f, l.allowances::float allow_f, l.penalties::float pen_f, l.advance_deduction::float ded_f, l.net::float net_f, l.overtime_hours::float oth, l.daily_wage::float wage,
      e.code, e.name_ar, e.name_en
    from payroll_lines l join employees e on e.id = l.employee_id
    where l.run_id = $1 and ($2 = '' or e.code ilike '%' || $2 || '%' or e.name_ar ilike '%' || $2 || '%' or e.name_en ilike '%' || $2 || '%')
      and ($3 = 'all' or ($3 = 'flag' and (l.unrecorded_days > 0 or l.unpaid_leave_days > 0)) or ($3 = 'advance' and l.advance_deduction > 0))
    order by (l.unrecorded_days > 0) desc, e.code limit ${PAGE}`, [rid, search, filter]);
  const stateTag: Record<string, [string, string]> = {
    draft: ['follow', t('مسودة', 'Draft')], approved: ['ok', t('معتمد', 'Approved')], paid: ['ok', t('مدفوع (محاكاة)', 'Paid (simulated)')],
  };
  const person = (a: string, b: string) => (lang === 'ar' ? a : b);
  // what stops the approval right now, in words
  const blockers: string[] = [];
  if (run.state === 'draft') {
    if (!run.ended) blockers.push(t('الشهر لسه ما خلصش.', 'The month has not ended yet.'));
    if (run.waiting > 0) blockers.push(t(`فيه ${run.waiting} سجل حضور لسه مستني اعتماد.`, `${run.waiting} attendance records are still waiting for approval.`));
    if (!run.fresh) blockers.push(t('الأرقام اتغيرت بعد التجهيز (حضور أو أجر أو إجازة أو سلفة). جهّز الكشف من جديد.', 'The numbers changed after the build. Rebuild the run.'));
    if (tot.n === 0) blockers.push(t('الكشف فاضي.', 'The run is empty.'));
  }
  const canApprove = me.role === 'finance' && run.state === 'draft' && blockers.length === 0;
  const qs = (f: string) => `/payroll/${rid}?f=${f}${search ? `&s=${encodeURIComponent(search)}` : ''}`;
  return (
    <Shell u={u} path="/payroll" title={t(`كشف مرتبات ${run.ym}`, `Payroll ${run.ym}`)} sp={sp}>
      <p className="mb-3"><Link href="/payroll">{t('← رجوع للكشوفات', '← Back to payroll')}</Link></p>
      <section className={'ready ' + (run.state !== 'draft' ? 'ok' : blockers.length ? 'no' : 'ok')}>
        <div><b>{run.state === 'draft' ? (blockers.length ? t('لسه مينفعش يتعتمد', 'Not ready to approve') : t('جاهز للاعتماد', 'Ready to approve')) : t('الكشف مقفول', 'The run is locked')}</b>
          <span className={'tag ' + stateTag[run.state][0]}>{stateTag[run.state][1]}</span></div>
        {blockers.length > 0 && <ul className="m-0 mt-2">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
        {run.state !== 'draft' && <div className="small mt-1">{t('الحضور والإجازات بتاعة الشهر ده مقفولة.', 'Attendance and leave of this month are locked.')}</div>}
        <div className="small mt-1 text-secondary">{t('جهّزه', 'Built by')} {person(run.b_ar, run.b_en)}
          {run.a_ar && <> · {t('اعتمده', 'approved by')} {person(run.a_ar, run.a_en)} <span className="ltr">{run.approved_on}</span></>}
          {run.p_ar && <> · {t('سجّل الدفع', 'marked paid by')} {person(run.p_ar, run.p_en)} <span className="ltr">{run.paid_on}</span></>}</div>
        {run.note && <div className="small mt-1">{t('سبب إعادة الفتح:', 'Reopened because:')} {run.note}</div>}
      </section>

      <div className="row g-2 mb-3">
        {[[t('عمال', 'Workers'), tot.n], [t('الأساسي', 'Base'), money(tot.base)], [t('إضافي', 'Overtime'), money(tot.ot)], [t('بدلات', 'Allowances'), money(tot.allow)], [t('خصومات', 'Penalties'), money(tot.pen)], [t('خصم سلف', 'Advances'), money(tot.ded)], [t('الصافي (ر.س)', 'Net (SAR)'), money(tot.net)]].map(([k, v]) =>
          <div className="col-6 col-md" key={String(k)}><div className="stat"><b className="num ltr" style={{ fontSize: '1.4rem' }}>{v}</b><span>{k}</span></div></div>)}
      </div>

      <section className="panel">
        <header><h2>{t('الإجراءات', 'Actions')}</h2></header>
        <div className="p-3 d-flex flex-wrap gap-3 align-items-start">
          {me.role === 'hr' && run.state === 'draft' && <>
            {u.can('payroll_build') && <form action={rebuildPayroll}><input type="hidden" name="id" value={rid} /><input type="hidden" name="month" value={run.ym} /><button className="btn btn-outline-primary">{t('جهّز من جديد', 'Rebuild')}</button></form>}
            {u.can('payroll_discard') && <form action={discardPayroll}><input type="hidden" name="id" value={rid} /><button className="btn btn-outline-danger">{t('احذف المسودة', 'Discard draft')}</button></form>}
          </>}
          {me.role === 'finance' && u.can('payroll_approve') && run.state === 'draft' && <form action={approvePayroll}><input type="hidden" name="id" value={rid} /><button className="btn btn-primary" disabled={!canApprove}>{t('اعتمد الكشف', 'Approve the run')}</button></form>}
          {me.role === 'finance' && run.state === 'approved' && <>
            {u.can('payroll_pay') && <form action={payPayroll}><input type="hidden" name="id" value={rid} /><button className="btn btn-primary">{t('سجّل إنه اتدفع (محاكاة)', 'Mark as paid (simulated)')}</button></form>}
            {u.can('payroll_reopen') && <form action={reopenPayroll} className="d-flex gap-1"><input type="hidden" name="id" value={rid} />
              <input className="form-control" name="note" required placeholder={t('سبب إعادة الفتح', 'Reason to reopen')} aria-label={t('سبب إعادة الفتح', 'Reason to reopen')} />
              <button className="btn btn-outline-secondary">{t('رجّعه مسودة', 'Reopen')}</button></form>}
          </>}
          <Link className="btn btn-outline-secondary" href={`/payroll/${rid}/slips`}>{t('قسائم المرتب (طباعة)', 'Payslips (print)')}</Link>
          {me.role === 'finance' && run.state !== 'draft' && u.can('payroll_bank_file') && <a className="btn btn-outline-secondary" href={`/payroll/${rid}/bank`}>{t('ملف التحويل البنكي (محاكاة)', 'Bank transfer file (simulated)')}</a>}
          <a className="btn btn-outline-secondary" href={`/payroll/${rid}/export`}>{t('نزّل الكشف (يفتح في إكسل)', 'Download (opens in Excel)')}</a>
          {me.role === 'hr' && run.state === 'draft' && <span className="small text-secondary">{t('الموارد البشرية بتجهّز، والمالية (شخص تاني) هي اللي تعتمد.', 'HR builds; finance (a different person) approves.')}</span>}
        </div>
      </section>

      <section className="panel">
        <header><h2>{t('تفاصيل العمال', 'Workers')} {tot.unrecorded > 0 && <span className="tag follow">{t(`${tot.unrecorded} عامل فيهم أيام مش متسجلة`, `${tot.unrecorded} workers have unrecorded days`)}</span>}</h2>
          <form method="get" className="d-flex gap-1"><input type="hidden" name="f" value={filter} />
            <input className="form-control form-control-sm" name="s" defaultValue={search} placeholder={t('ابحث بالاسم أو الكود', 'Search name or code')} aria-label={t('بحث', 'Search')} />
            <button className="btn btn-sm btn-outline-secondary">{t('ابحث', 'Search')}</button></form></header>
        <nav className="tabs px-3 pt-2" aria-label={t('تصفية', 'Filter')}>
          <Link href={qs('all')} className={'tab' + (filter === 'all' ? ' on' : '')}>{t('الكل', 'All')}</Link>
          <Link href={qs('flag')} className={'tab' + (filter === 'flag' ? ' on' : '')}>{t('فيهم تنبيه', 'With a warning')}</Link>
          <Link href={qs('advance')} className={'tab' + (filter === 'advance' ? ' on' : '')}>{t(`عليهم سلفة (${tot.with_adv})`, `With an advance (${tot.with_adv})`)}</Link>
        </nav>
        <div className="table-wrap"><table className="table"><thead><tr>
          <th>{t('العامل', 'Worker')}</th><th>{t('أجر/يوم', 'Wage/day')}</th><th>{t('حضور', 'Present')}</th><th>{t('إجازة مدفوعة', 'Paid leave')}</th><th>{t('غياب', 'Absent')}</th><th>{t('بدون أجر', 'Unpaid leave')}</th>
          <th>{t('مش متسجل', 'Unrecorded')}</th><th>{t('ساعات إضافي', 'OT h')}</th><th>{t('الأساسي', 'Base')}</th><th>{t('إضافي', 'OT pay')}</th><th>{t('بدل', 'Allow.')}</th><th>{t('خصم', 'Pen.')}</th><th>{t('سلفة', 'Advance')}</th><th>{t('الصافي', 'Net')}</th><th /></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td>{name(r)} <span className="text-secondary small ltr">{r.code}</span></td>
            <td className="num"><span className="ltr">{money(r.wage)}</span></td><td className="num">{r.present_days}</td><td className="num">{r.paid_leave_days}</td><td className="num">{r.absent_days}</td><td className="num">{r.unpaid_leave_days}</td>
            <td className="num">{r.unrecorded_days > 0 ? <span className="tag follow">{r.unrecorded_days}</span> : 0}</td>
            <td className="num"><span className="ltr">{r.oth}</span></td><td className="num"><span className="ltr">{money(r.base_f)}</span></td><td className="num"><span className="ltr">{money(r.ot_f)}</span></td>
            <td className="num"><span className="ltr">{r.allow_f > 0 ? '+' + money(r.allow_f) : '—'}</span></td><td className="num"><span className="ltr">{r.pen_f > 0 ? '−' + money(r.pen_f) : '—'}</span></td>
            <td className="num"><span className="ltr">{r.ded_f > 0 ? '−' + money(r.ded_f) : '—'}</span></td><td className="num"><span className="ltr"><b>{money(r.net_f)}</b></span></td>
            <td><Link className="btn btn-sm btn-outline-secondary" href={`/payroll/${rid}/slips?e=${r.code}`}>{t('قسيمة', 'Slip')}</Link></td></tr>)}
          {rows.length === 0 && <tr><td colSpan={15} className="text-secondary p-3">{t('مفيش عمال بالشكل ده.', 'No workers match.')}</td></tr>}
        </tbody></table></div>
        {tot.n > PAGE && <div className="p-3 text-secondary small border-top">{t(`معروض أول ${PAGE} بس. استخدم البحث، أو نزّل الملف فيه الكل.`, `First ${PAGE} shown. Use search, or download the file for everyone.`)}</div>}
      </section>
    </Shell>
  );
}
