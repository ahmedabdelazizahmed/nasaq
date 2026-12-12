import Link from 'next/link';
import { uploadImport } from '../../../lib/actions';
import { requireUser } from '../../../lib/app';
import Shell from '../../shell';

export default async function ImportStart({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t } = u;
  const sp = await searchParams;
  const recent = await q(`select b.id, b.file_name, b.state, to_char(b.created_at, 'YYYY-MM-DD HH24:MI') at, b.result from import_batches b order by b.id desc limit 5`);
  const state: Record<string, string> = { staged: t('مستني تأكيدك', 'Waiting for you'), applied: t('اتنفذ', 'Applied'), discarded: t('اتلغى', 'Discarded') };
  return (
    <Shell u={u} path="/employees" title={t('استيراد العمال والأجور من ملف', 'Import workers and wages from a file')} sp={sp}>
      <p className="mb-3"><Link href="/employees">{t('← رجوع للعمال', '← Back to workers')}</Link></p>
      <section className="panel">
        <header><h2>{t('١. جهّز الملف', '1. Prepare the file')}</h2></header>
        <div className="p-3">
          <p className="mb-2">{t('الأعمدة (العناوين بالعربي أو الإنجليزي):', 'Columns (headings in Arabic or English):')}</p>
          <ul className="mb-3">
            <li>{t('الكود: مطلوب، حروف إنجليزي وأرقام وشرطة (مثلًا E2001). لو الكود موجود، العامل بيتحدّث.', 'Code: required, letters, digits and dashes (for example E2001). If the code exists, that worker is updated.')}</li>
            <li>{t('الاسم بالعربي والمهنة بالعربي: مطلوبين للعامل الجديد. الإنجليزي اختياري.', 'Arabic name and Arabic job: required for a new worker. English is optional.')}</li>
            <li>{t('الموقع: اسم موقع موجود في النظام. العامل الجديد بيتوزع عليه من تاريخ البداية (النهارده لو فاضي).', 'Site: the name of an existing site. A new worker is placed there from the start date (today if empty).')}</li>
            <li>{t('الأجر اليومي: من ١ لـ ٢٠٠٠. لو فاضي، العامل مش هيدخل كشف مرتبات لحد ما تحدد أجره.', 'Daily wage: 1 to 2000. If empty, the worker cannot be in a payroll run until a wage is set.')}</li>
            <li>{t('الخلية الفاضية في عامل موجود معناها «سيبه زي ما هو». النقل بين المواقع مش بيتم من هنا، استخدم شاشة النقل.', 'An empty cell for an existing worker means "leave it as it is". Moving between sites is not done here; use the move screen.')}</li>
          </ul>
          <div className="d-flex flex-wrap gap-2">
            <a className="btn btn-outline-secondary" href="/employees/import/template">{t('نزّل القالب', 'Download the template')}</a>
            <a className="btn btn-outline-secondary" href="/reports/workers/export?format=xlsx">{t('نزّل العمال الحاليين بنفس الشكل', 'Download current workers in the same shape')}</a>
          </div>
        </div>
      </section>
      <section className="panel">
        <header><h2>{t('٢. ارفع الملف', '2. Upload the file')}</h2></header>
        <form action={uploadImport} className="d-flex flex-wrap gap-2 p-3 align-items-center">
          <input className="form-control w-auto" type="file" name="file" accept=".xlsx,.csv" required aria-label={t('ملف الاستيراد', 'Import file')} />
          <button className="btn btn-primary">{t('اقرأ الملف وعاين', 'Read and preview')}</button>
        </form>
        <div className="p-3 text-secondary small border-top">{t('الحد الأقصى ٢ ميجا و٢٠٠٠ صف. مفيش حاجة بتتحفظ قبل ما تأكد في الخطوة الجاية، ولو فيه أي صف فيه مشكلة الاستيراد كله بيتوقف.', 'Up to 2 MB and 2000 rows. Nothing is saved until you confirm in the next step, and one bad row stops the whole import.')}</div>
      </section>
      {recent.length > 0 && <section className="panel">
        <header><h2>{t('آخر الملفات', 'Recent files')}</h2></header>
        <table className="table"><tbody>
          {recent.map((b: any) => <tr key={b.id}><td><span className="ltr">{b.file_name}</span></td><td><span className="ltr small">{b.at}</span></td><td>{state[b.state]}</td>
            <td className="small">{b.result ? t(`${b.result.created} جديد، ${b.result.updated} تعديل`, `${b.result.created} new, ${b.result.updated} updated`) : ''}</td>
            <td>{b.state === 'staged' && <Link className="btn btn-sm btn-outline-secondary" href={`/employees/import/${b.id}`}>{t('كمّل', 'Continue')}</Link>}</td></tr>)}
        </tbody></table>
      </section>}
    </Shell>
  );
}
