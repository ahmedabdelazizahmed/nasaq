import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { hoursSql } from './query';

export default async function Hours({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name } = u;
  const month = today().slice(0, 7);
  const rows = await q(hoursSql, [month]);
  return (
    <Shell u={u} path="/hours" title={t('الساعات المعتمدة', 'Approved hours')} sp={await searchParams}>
      <section className="panel">
        <header><h2><span dir="ltr">{month}</span> — {t(`${rows.length} عامل`, `${rows.length} workers`)}</h2><a className="btn btn-sm btn-primary" href="/hours/export">{t('نزّل الملف (يفتح في إكسل)', 'Download (opens in Excel)')}</a></header>
        <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('أيام حضور', 'Days present')}</th><th>{t('أيام غياب', 'Days absent')}</th><th>{t('ساعات إضافي', 'Overtime h')}</th></tr></thead><tbody>
          {rows.slice(0, 40).map((r) => <tr key={r.code}><td>{name(r)} <span className="text-secondary small" dir="ltr">{r.code}</span></td><td className="num">{r.present}</td><td className="num">{r.absent}</td><td className="num">{r.overtime}</td></tr>)}
        </tbody></table>
        {rows.length > 40 && <div className="p-3 text-secondary small border-top">{t('معروض أول ٤٠. الملف فيه الكل.', 'First 40 shown. The file has everyone.')}</div>}
      </section>
    </Shell>
  );
}
