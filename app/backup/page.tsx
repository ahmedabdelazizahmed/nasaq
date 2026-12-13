import { verifyBackup } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { ltr } from '../../lib/reports.mjs';

export default async function Backup({ searchParams }) {
  const u = await requireUser(['hr']);
  const { t, q } = u;
  const sp = await searchParams;
  const [last] = await q(`select to_char(max(at), 'YYYY-MM-DD HH24:MI') at from audit_view('backup', null, null, null, 1, 0)`);
  const checked = typeof sp?.checked === 'string' && /^\d+x\d+$/.test(sp.checked) ? sp.checked.split('x') : null;
  return (
    <Shell u={u} path="/backup" title={t('النسخ الاحتياطي', 'Backup')} sp={sp}>
      <div className="alert alert-warning small">{t('النسخة دي بتحمّل بيانات شركتك بس (العمال والحضور والمرتبات والعقود وغيرها وسجل المراجعة)، من غير كلمات المرور. بتتحمّل ملف مضغوط فيه مجموع رقمي يكشف أي تعديل. الاستعادة الكاملة بتتعمل من سطر الأوامر على القاعدة كلها (مش من الشاشة) عشان محدش يمسح بيانات شغالة بضغطة زر.', 'This downloads your company data only (workers, attendance, payroll, contracts and more, with the audit log), without passwords. It is a compressed file with a checksum that exposes any edit. A full restore is done from the command line on the whole database, not from the screen, so nobody wipes live data with one click.')}</div>
      <section className="panel"><header><h2>{t('١. حمّل نسخة', '1. Download a backup')}</h2></header>
        <div className="p-3">{u.can('backup_export') ? <a className="btn btn-primary" href="/backup/download">{t('نزّل نسخة احتياطية دلوقتي', 'Download a backup now')}</a> : <span className="text-secondary">{t('تحميل النسخة مقفول بالصلاحيات.', 'Downloading a backup is switched off by permissions.')}</span>}
          <span className="small text-secondary ms-3">{last?.at ? <>{t('آخر نسخة:', 'Last backup:')} <span className="ltr">{ltr(last.at)}</span></> : t('لسه محدش حمّل نسخة.', 'No backup yet.')}</span></div></section>
      <section className="panel"><header><h2>{t('٢. افحص ملف نسخة', '2. Check a backup file')}</h2></header>
        <form action={verifyBackup} className="d-flex flex-wrap gap-2 p-3 align-items-center">
          <input className="form-control w-auto" type="file" name="file" accept=".gz,.json.gz" required aria-label={t('ملف النسخة', 'Backup file')} />
          <button className="btn btn-outline-primary">{t('افحص الملف', 'Check the file')}</button></form>
        <div className="px-3 pb-3 small text-secondary">{t('الفحص بيتأكد إن الملف سليم ومش متعدّل وإنه بتاع شركتك، ومبيغيّرش أي حاجة في النظام.', 'The check confirms the file is intact, unedited and from your company. It changes nothing in the system.')}</div>
        {checked && <div className="alert alert-success m-3 mt-0" role="status">{t(`الملف سليم: ${checked[0]} جدول و${checked[1]} سطر${sp.at ? '، اتصدّر ' + String(sp.at).replace('T', ' ') : ''}.`, `The file is sound: ${checked[0]} tables and ${checked[1]} rows${sp.at ? ', exported ' + String(sp.at).replace('T', ' ') : ''}.`)}</div>}
      </section>
      <section className="panel"><header><h2>{t('٣. الاستعادة', '3. Restore')}</h2></header>
        <div className="p-3 small">{t('للمشغّل بس، من سطر الأوامر على السيرفر:', 'For the operator only, from the command line on the server:')}
          <pre className="ltr mt-2 mb-0" dir="ltr" style={{ display: 'block', textAlign: 'left' }}>npm run backup -- /path/full.dump{'\n'}npm run restore -- /path/full.dump nasaq_restored</pre></div></section>
    </Shell>
  );
}
