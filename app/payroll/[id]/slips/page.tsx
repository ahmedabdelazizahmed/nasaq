import Link from 'next/link';
import { notFound } from 'next/navigation';
import PrintButton from '../../../reports/print-button';
import { requireUser } from '../../../../lib/app';

const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// payslips for a whole run, or one worker (?e=CODE). Plain page, made for the browser's print dialog (A4, one slip per page).
export default async function Slips({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name } = u;
  const { id } = await params;
  const sp = await searchParams;
  const rid = Number(id);
  if (!Number.isInteger(rid)) notFound();
  const [run] = await q(`select r.id, to_char(r.month, 'YYYY-MM') ym, r.state, c.name_ar c_ar, c.name_en c_en
    from payroll_runs r join companies c on c.id = r.company_id where r.id = $1`, [rid]);
  if (!run) notFound();
  const code = String(sp.e ?? '').trim();
  const rows = await q(`select l.*, l.daily_wage::float wage, l.base::float base_f, l.overtime_pay::float ot_f, l.allowances::float allow_f, l.penalties::float pen_f, l.penalties_asked::float asked_f,
      l.advance_deduction::float ded_f, l.net::float net_f, l.overtime_hours::float oth, l.overtime_mult::float mult, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en
    from payroll_lines l join employees e on e.id = l.employee_id
    where l.run_id = $1 and ($2 = '' or e.code = $2) order by e.code limit 400`, [rid, code]);
  if (rows.length === 0) notFound();
  const items = (r: any): [string, string, number][] => [
    [t(`الأساسي (${r.present_days + r.paid_leave_days} يوم × ${money(r.wage)})`, `Base (${r.present_days + r.paid_leave_days} days × ${money(r.wage)})`), '+', r.base_f],
    [t(`الإضافي (${r.oth} ساعة × ${r.mult})`, `Overtime (${r.oth} h × ${r.mult})`), '+', r.ot_f],
    [t('بدلات', 'Allowances'), '+', r.allow_f],
    [t('خصومات', 'Penalties'), '−', r.pen_f],
    [t('قسط سلفة', 'Advance instalment'), '−', r.ded_f],
  ];
  return (
    <main className="slips">
      <div className="no-print d-flex flex-wrap gap-2 align-items-center mb-3">
        <Link href={`/payroll/${rid}`}>{t('← رجوع للكشف', '← Back to the run')}</Link>
        <PrintButton label={t('اطبع / احفظ كملف بي دي إف', 'Print / save as PDF')} />
        {code && <Link className="btn btn-outline-secondary" href={`/payroll/${rid}/slips`}>{t('كل القسائم', 'All slips')}</Link>}
        <span className="small text-secondary">{t(`${rows.length} قسيمة`, `${rows.length} slip(s)`)}</span>
      </div>
      {rows.map((r) => (
        <article className="slip" key={r.id}>
          <header>
            <div><b>{lang(u, run.c_ar, run.c_en)}</b><div className="small text-secondary">{t('قسيمة مرتب', 'Payslip')} · <span className="ltr">{run.ym}</span></div></div>
            <div className="small text-secondary">{t('نسخة تدريبية: بيانات وهمية', 'Training copy: fictional data')}</div>
          </header>
          <div className="slip-who">
            <div><b>{name(r)}</b> <span className="ltr text-secondary">{r.code}</span>{run.state === 'draft' && <span className="slip-draft">{t('مسودة', 'DRAFT')}</span>}</div>
            <div className="small text-secondary">{name(r, 'job')}</div>
          </div>
          <table className="table slip-table"><tbody>
            {items(r).filter(([, , v], i) => i < 2 || v > 0).map(([k, sign, v]) => <tr key={k}><td>{k}</td><td className="num"><span className="ltr">{sign}{money(v)}</span></td></tr>)}
            {r.pen_f < r.asked_f && <tr><td colSpan={2} className="small text-secondary">{t(`الخصم المطلوب ${money(r.asked_f)} اتقصّ لحد أجر العامل.`, `The requested penalty of ${money(r.asked_f)} was cut to the pay available.`)}</td></tr>}
          </tbody><tfoot><tr><th>{t('الصافي (ر.س)', 'Net (SAR)')}</th><th className="num"><span className="ltr">{money(r.net_f)}</span></th></tr></tfoot></table>
          <div className="small text-secondary">
            {t(`حضور ${r.present_days} · إجازة مدفوعة ${r.paid_leave_days} · غياب ${r.absent_days} · إجازة بدون أجر ${r.unpaid_leave_days}`, `Present ${r.present_days} · paid leave ${r.paid_leave_days} · absent ${r.absent_days} · unpaid leave ${r.unpaid_leave_days}`)}
            {r.unrecorded_days > 0 && <> · {t(`أيام مش متسجلة ${r.unrecorded_days}`, `unrecorded days ${r.unrecorded_days}`)}</>}
          </div>
          <footer className="small text-secondary">{run.state === 'paid' ? t('الدفع محاكاة: مفيش تحويل بنكي حقيقي.', 'Payment is simulated: no real bank transfer.') : t('القسيمة دي مش نهائية قبل اعتماد الكشف.', 'This slip is not final until the run is approved.')}</footer>
        </article>
      ))}
    </main>
  );
}
function lang(u: any, ar: string, en: string) { return u.lang === 'ar' ? ar : en; }
