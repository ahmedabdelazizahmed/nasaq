import Link from 'next/link';
import { notFound } from 'next/navigation';
import { applyImport, discardImport } from '../../../../lib/actions';
import { requireUser } from '../../../../lib/app';
import Shell from '../../../shell';

const SHOW = 100;

export default async function ImportPreview({ params, searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, lang } = u;
  const { id: raw } = await params;
  const sp = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const [b] = await q(`select id, file_name, state, result from import_batches where id = $1`, [id]);
  if (!b) notFound();
  const problems: Record<string, [string, string]> = {
    CODE_MISSING: ['الكود فاضي.', 'The code is empty.'], CODE_BAD: ['الكود لازم حروف إنجليزي وأرقام وشرطة، من ٢ لـ ٢٠ خانة.', 'The code must be letters, digits and dashes, 2 to 20 characters.'],
    CODE_DUP: ['الكود مكرر في الملف.', 'The code appears more than once in the file.'], ENDED: ['العامل ده منتهي خدمته ومينفعش يتعدل.', 'This worker has left and cannot be changed.'],
    TEXT_LONG: ['فيه نص أطول من ١٢٠ حرف.', 'A text is longer than 120 characters.'], NAME_MISSING: ['الاسم بالعربي مطلوب للعامل الجديد.', 'The Arabic name is required for a new worker.'],
    JOB_MISSING: ['المهنة بالعربي مطلوبة للعامل الجديد.', 'The Arabic job is required for a new worker.'], SITE_UNKNOWN: ['الموقع مش موجود في النظام.', 'The site does not exist in the system.'],
    WAGE_BAD: ['الأجر لازم رقم من ١ لـ ٢٠٠٠ (لحد خانتين عشرية).', 'The wage must be a number from 1 to 2000 (up to two decimals).'], START_BAD: ['التاريخ لازم بشكل 2026-01-31.', 'The date must look like 2026-01-31.'],
    START_RANGE: ['تاريخ البداية لازم يكون في حدود ٣١ يوم من النهارده.', 'The start date must be within 31 days of today.'],
  };
  const warns: Record<string, [string, string]> = {
    NO_WAGE_YET: ['من غير أجر: مش هيدخل كشف مرتبات لحد ما تحدد أجره.', 'No wage: cannot enter a payroll run until a wage is set.'],
    NO_SITE: ['من غير موقع.', 'No site.'], SITE_NOT_MOVED: ['الموقع في الملف غير موقعه الحالي، ومش هيتنقل من هنا (استخدم شاشة النقل).', 'The site in the file differs from the current one and is not moved from here (use the move screen).'],
  };
  const tx = (m: Record<string, [string, string]>, k: string) => (m[k] ?? [k, k])[lang === 'ar' ? 0 : 1];
  const rows = b.state === 'staged' ? await q('select * from import_check($1) order by row_no', [id]) : [];
  const bad = rows.filter((r: any) => r.problem), good = rows.filter((r: any) => !r.problem);
  const count = (a: string) => good.filter((r: any) => r.action === a).length;
  const tag: Record<string, [string, string]> = { create: ['ok', t('جديد', 'New')], update: ['follow', t('تعديل', 'Update')], same: ['', t('من غير تغيير', 'No change')] };
  const show = [...bad, ...good].slice(0, SHOW);
  return (
    <Shell u={u} path="/employees" title={t('معاينة الاستيراد', 'Import preview')} sp={sp}>
      <p className="mb-3"><Link href="/employees/import">{t('← رجوع للاستيراد', '← Back to import')}</Link> · <span className="ltr small">{b.file_name}</span></p>
      {sp.ignored && <div className="alert alert-warning">{t('أعمدة اتجاهلت لأنها مش معروفة:', 'Columns ignored because they are not recognised:')} {String(sp.ignored)}</div>}
      {b.state === 'applied' && <div className="alert alert-success">{t(`الاستيراد اتنفذ: ${b.result.created} عامل جديد، ${b.result.updated} اتعدّل، ${b.result.same} من غير تغيير.`, `Import applied: ${b.result.created} new, ${b.result.updated} updated, ${b.result.same} unchanged.`)} <Link href="/employees">{t('افتح العمال', 'Open workers')}</Link></div>}
      {b.state === 'discarded' && <div className="alert alert-secondary">{t('الاستيراد ده اتلغى.', 'This import was discarded.')}</div>}
      {b.state === 'staged' && <>
        <div className="row g-3 mb-3">
          <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('صفوف في الملف', 'Rows in the file')}</span><b className="fs-4">{rows.length}</b></div></div>
          <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('عمال جداد', 'New workers')}</span><b className="fs-4">{count('create')}</b></div></div>
          <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('هيتعدّلوا', 'To update')}</span><b className="fs-4">{count('update')}</b></div></div>
          <div className="col-6 col-lg-3"><div className="stat" style={{ '--c': bad.length ? '#a63a30' : undefined } as any}><span className="small">{t('صفوف فيها مشكلة', 'Rows with problems')}</span><b className="fs-4">{bad.length}</b></div></div>
        </div>
        {bad.length > 0 ? <div className="alert alert-danger">{t('مفيش حاجة اتحفظت. صلّح الصفوف اللي فيها مشكلة في الملف وارفعه تاني. الاستيراد كله بيتنفذ أو ولا حاجة.', 'Nothing was saved. Fix the rows with problems in the file and upload it again. The import is applied as a whole or not at all.')}</div>
          : <div className="d-flex gap-2 mb-3 align-items-center">
              {u.can('import_apply') && <form action={applyImport}><input type="hidden" name="id" value={id} /><button className="btn btn-primary">{t(`نفّذ الاستيراد (${count('create')} جديد، ${count('update')} تعديل)`, `Apply import (${count('create')} new, ${count('update')} updates)`)}</button></form>}
              <form action={discardImport}><input type="hidden" name="id" value={id} /><button className="btn btn-outline-secondary">{t('إلغاء', 'Discard')}</button></form>
            </div>}
        <section className="panel">
          <header><h2>{t('الصفوف', 'Rows')}</h2></header>
          <div className="table-wrap"><table className="table"><thead><tr><th>{t('صف', 'Row')}</th><th>{t('الكود', 'Code')}</th><th>{t('الاسم', 'Name')}</th><th>{t('المهنة', 'Job')}</th><th>{t('الموقع', 'Site')}</th><th>{t('الأجر', 'Wage')}</th><th>{t('النتيجة', 'Result')}</th></tr></thead><tbody>
            {show.map((r: any) => <tr key={r.row_no}>
              <td className="num"><span className="ltr">{r.row_no}</span></td><td><span className="ltr">{r.code}</span></td><td>{lang === 'ar' ? r.name_ar : (r.name_en || r.name_ar)}</td><td>{lang === 'ar' ? r.job_ar : (r.job_en || r.job_ar)}</td>
              <td>{r.site_name}</td><td className="num"><span className="ltr">{r.wage ?? ''}</span></td>
              <td>{r.problem ? <><span className="tag block">{t('مشكلة', 'Problem')}</span> {tx(problems, r.problem)}</>
                : <><span className={'tag ' + tag[r.action][0]}>{tag[r.action][1]}</span>{r.warning && <span className="small text-secondary"> {tx(warns, r.warning)}</span>}</>}</td></tr>)}
          </tbody></table></div>
          {rows.length > SHOW && <div className="p-3 text-secondary small border-top">{t(`معروض أول ${SHOW} صف (المشاكل الأول). كل الصفوف بتتنفذ.`, `First ${SHOW} rows shown (problems first). All rows are applied.`)}</div>}
        </section>
      </>}
    </Shell>
  );
}
