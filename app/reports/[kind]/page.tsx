import Link from 'next/link';
import { notFound } from 'next/navigation';
import { KINDS, buildReport, validMonth } from '../../../lib/reports.mjs';
import { requireUser, today } from '../../../lib/app';
import Shell from '../../shell';
import PrintButton from '../print-button';

const CAP = 1000;
const fmt = (v: any, type: string) => {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'money') return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (type === 'dec') return Number(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (type === 'int') return Number(v).toLocaleString('en-US');
  return String(v);
};
const addMonths = (ym: string, n: number) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

export default async function Report({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, lang, me } = u;
  const { kind } = await params;
  if (!(kind in KINDS)) notFound();
  const sp = await searchParams;
  const thisMonth = today().slice(0, 7);
  const month = validMonth(sp.month) ?? addMonths(thisMonth, -1);
  const rep: any = await buildReport(kind, { q, lang, role: me.role, month });
  if (!rep) notFound();
  const months = [0, -1, -2, -3, -4, -5].map((n) => addMonths(thisMonth, n));
  if (!months.includes(month)) months.push(month);
  const qs = `month=${month}`;
  const shown = rep.rows.slice(0, CAP);
  const total = (i: number) => shown.reduce((s: number, r: any[]) => s + (Number(r[i]) || 0), 0);
  return (
    <Shell u={u} path="/reports" title={rep.title} sp={sp}>
      <div className="d-flex flex-wrap gap-2 mb-3 align-items-center no-print">
        <Link href="/reports">{t('← كل التقارير', '← All reports')}</Link>
        {KINDS[kind].monthly && <form method="get" className="d-flex gap-2 align-items-center ms-auto">
          <select className="form-select w-auto ltr" name="month" defaultValue={month} aria-label={t('الشهر', 'Month')}>{months.map((m) => <option key={m} value={m}>{m}</option>)}</select>
          <button className="btn btn-outline-secondary">{t('اعرض', 'Show')}</button></form>}
        {!rep.message && <>
          <a className="btn btn-primary" href={`/reports/${kind}/export?${qs}&format=xlsx`}>{t('تنزيل إكسل', 'Download Excel')}</a>
          <a className="btn btn-outline-secondary" href={`/reports/${kind}/export?${qs}&format=csv`}>CSV</a>
          <PrintButton label={t('اطبع / احفظ PDF', 'Print / save as PDF')} />
        </>}
      </div>
      <section className="panel">
        {rep.message ? <p className="p-3 m-0 text-secondary">{rep.message}</p>
          : rep.rows.length === 0 ? <p className="p-3 m-0 text-secondary">{t('مفيش بيانات للتقرير ده.', 'No data for this report.')}</p>
          : <div className="table-wrap"><table className="table report-table">
            <thead><tr>{rep.columns.map((c: any, i: number) => <th key={i}>{c.label}</th>)}</tr></thead>
            <tbody>
              {shown.map((r: any[], i: number) => <tr key={i}>{rep.columns.map((c: any, j: number) => c.type === 'text'
                ? <td key={j}>{fmt(r[j], 'text')}</td>
                : <td key={j} className="num"><span className="ltr">{fmt(r[j], c.type)}</span></td>)}</tr>)}
              {rep.columns.some((c: any) => c.sum) && <tr className="table-light fw-bold">{rep.columns.map((c: any, j: number) => j === 0 ? <td key={j}>{rep.totalLabel}</td>
                : c.sum ? <td key={j} className="num"><span className="ltr">{fmt(total(j), c.type)}</span></td> : <td key={j} />)}</tr>}
            </tbody></table></div>}
        {rep.rows.length > CAP && <div className="p-3 text-secondary small border-top">{t(`معروض أول ${CAP} صف. الملف المنزّل فيه الكل.`, `First ${CAP} rows shown. The downloaded file has all of them.`)}</div>}
        <div className="p-3 text-secondary small border-top">{rep.note} · <span className="ltr">{today()}</span> · {t('الإجمالي بيتحسب على كل الصفوف المعروضة.', 'Totals add up the rows shown.')}</div>
      </section>
    </Shell>
  );
}
