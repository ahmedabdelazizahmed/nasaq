import Link from 'next/link';
import { notFound } from 'next/navigation';
import PrintButton from '../../../reports/print-button';
import { requireUser } from '../../../../lib/app';

// A printable form for one leave or advance request, with the approval chain and signature lines. Plain page for the browser's print dialog (A4).
export default async function RequestForm({ params }) {
  const u = await requireUser();
  const { q, t, name, lang } = u;
  const rid = Number((await params).id);
  if (!Number.isInteger(rid)) notFound();
  const [r] = await q(`select r.id, r.kind, r.leave_type, r.from_date, r.to_date, r.days, r.amount::float amount, r.installments, r.reason, r.state, r.created_at::date made, r.note,
      e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, d.name_ar dept_ar, d.name_en dept_en, cu.name_ar by_ar, cu.name_en by_en, c.name_ar c_ar, c.name_en c_en,
      (select json_agg(json_build_object('n', s.step_no, 'role', s.role, 'state', s.state, 'by_ar', du.name_ar, 'by_en', du.name_en, 'at', s.decided_at::date, 'note', s.note) order by s.step_no)
         from approval_steps s left join users du on du.id = s.decided_by where s.request_id = r.id) chain
    from requests r join companies c on c.id = r.company_id
    left join employees e on e.id = r.employee_id left join departments d on d.id = e.department_id left join users cu on cu.id = r.created_by
    where r.id = $1`, [rid]);
  if (!r) notFound();
  const kinds: Record<string, string> = { annual: t('إجازة سنوية', 'Annual leave'), sick: t('إجازة مرضية', 'Sick leave'), unpaid: t('إجازة بدون أجر', 'Unpaid leave') };
  const roles: Record<string, string> = { hr: t('الموارد البشرية', 'HR'), finance: t('المالية', 'Finance'), supervisor: t('المشرف', 'Foreman') };
  const states: Record<string, string> = { pending: t('بانتظار القرار', 'Waiting for a decision'), approved: t('معتمد', 'Approved'), rejected: t('مرفوض', 'Rejected'), cancelled: t('ملغي', 'Cancelled') };
  const stepWord: Record<string, string> = { approved: t('وافق', 'Approved'), rejected: t('رفض', 'Rejected'), waiting: t('لسه', 'Pending') };
  const title = r.kind === 'advance' ? t('نموذج طلب سلفة', 'Advance request form') : t('نموذج طلب إجازة', 'Leave request form');
  const rows: [string, any][] = [
    [t('العامل', 'Worker'), <>{name(r)} <span className="ltr text-secondary">{r.code}</span></>],
    [t('المهنة', 'Trade'), name(r, 'job')],
    [t('القسم', 'Department'), r.dept_ar ? t(r.dept_ar, r.dept_en) : '—'],
    ...(r.kind === 'advance'
      ? [[t('مبلغ السلفة', 'Advance amount'), <span className="ltr">{r.amount.toFixed(2)} SAR</span>] as [string, any],
         [t('عدد الأقساط', 'Instalments'), <span className="ltr">{r.installments}</span>] as [string, any]]
      : [[t('نوع الإجازة', 'Leave type'), kinds[r.leave_type]] as [string, any],
         [t('من — إلى', 'From — to'), <span className="ltr">{r.from_date} → {r.to_date}</span>] as [string, any],
         [t('عدد الأيام', 'Days'), <span className="ltr">{r.days}</span>] as [string, any]]),
    [t('السبب', 'Reason'), r.reason || '—'],
    [t('تاريخ الطلب', 'Requested on'), <span className="ltr">{r.made}</span>],
    [t('اتسجل بواسطة', 'Entered by'), lang === 'ar' ? r.by_ar : r.by_en],
    [t('الحالة', 'Status'), <b>{states[r.state]}</b>],
  ];
  return (
    <main className="slips">
      <div className="no-print d-flex flex-wrap gap-2 align-items-center mb-3">
        <Link href="/requests">{t('← رجوع للطلبات', '← Back to requests')}</Link>
        <PrintButton label={t('اطبع / احفظ كملف بي دي إف', 'Print / save as PDF')} />
      </div>
      <article className="slip">
        <header>
          <div><b>{lang === 'ar' ? r.c_ar : r.c_en}</b><div className="small text-secondary">{title} · <span className="ltr">#{r.id}</span></div></div>
          <div className="small text-secondary">{t('نسخة تدريبية: بيانات وهمية', 'Training copy: fictional data')}</div>
        </header>
        <table className="table slip-table"><tbody>
          {rows.map(([k, v]) => <tr key={k}><th style={{ width: '32%' }}>{k}</th><td>{v}</td></tr>)}
        </tbody></table>
        <h3 className="h6 mt-3">{t('مسار الموافقات والتوقيعات', 'Approvals and signatures')}</h3>
        <table className="table slip-table"><thead><tr><th>{t('الجهة', 'Role')}</th><th>{t('القرار', 'Decision')}</th><th>{t('الاسم والتاريخ', 'Name and date')}</th><th style={{ width: '28%' }}>{t('التوقيع', 'Signature')}</th></tr></thead><tbody>
          {(r.chain ?? []).map((s: any) => <tr key={s.n}><td>{roles[s.role]}</td><td>{stepWord[s.state]}</td>
            <td>{s.by_ar ? <>{lang === 'ar' ? s.by_ar : s.by_en} <span className="ltr text-secondary">{s.at}</span></> : '—'}{s.note && <div className="small text-secondary">{s.note}</div>}</td>
            <td style={{ height: '2.6rem' }} /></tr>)}
          <tr><td>{t('العامل', 'Worker')}</td><td>{t('استلام / إقرار', 'Acknowledged')}</td><td /><td style={{ height: '2.6rem' }} /></tr>
        </tbody></table>
        {r.note && <div className="small text-secondary">{t('ملاحظة:', 'Note:')} {r.note}</div>}
        <footer className="small text-secondary">{t('نموذج تدريبي: مفيش توقيعات حقيقية ولا جهات رسمية.', 'Training form: no real signatures or official bodies.')}</footer>
      </article>
    </main>
  );
}
