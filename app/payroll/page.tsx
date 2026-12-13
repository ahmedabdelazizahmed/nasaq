import Link from 'next/link';
import { buildPayroll } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';

const addMonths = (ym: string, n: number) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function Payroll({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, me } = u;
  const sp = await searchParams;
  const runs = await q(`select r.id, to_char(r.month, 'YYYY-MM') ym, r.state, r.month < date_trunc('month', current_date) ended,
      count(l.id)::int workers, coalesce(sum(l.base), 0)::float base, coalesce(sum(l.overtime_pay), 0)::float ot, coalesce(sum(l.allowances - l.penalties), 0)::float adj,
      coalesce(sum(l.advance_deduction), 0)::float ded, coalesce(sum(l.net), 0)::float net
    from payroll_runs r left join payroll_lines l on l.run_id = r.id group by r.id order by r.month desc`);
  const thisMonth = today().slice(0, 7);
  const have = new Set(runs.map((r) => r.ym));
  const choices = [0, -1, -2, -3].map((n) => addMonths(thisMonth, n)).filter((m) => !have.has(m));
  const newest = runs[0]?.ym;
  const stateTag: Record<string, [string, string]> = {
    draft: ['follow', t('مسودة', 'Draft')], approved: ['ok', t('معتمد', 'Approved')], paid: ['ok', t('مدفوع (محاكاة)', 'Paid (simulated)')],
  };
  return (
    <Shell u={u} path="/payroll" title={t('كشوف المرتبات', 'Payroll')} sp={sp}>
      <div className="d-flex flex-wrap gap-2 mb-3 align-items-center">
        <Link className="btn btn-outline-secondary" href="/payroll/wages">{t('الأجور اليومية', 'Daily wages')}</Link>
        <Link className="btn btn-outline-secondary" href="/payroll/adjustments">{t('بدلات وخصومات', 'Allowances and penalties')}</Link>
        <Link className="btn btn-outline-secondary" href="/payroll/rules">{t('قواعد الرواتب', 'Pay rules')}</Link>
        {me.role === 'hr' && u.can('payroll_build') && choices.length > 0 && <form action={buildPayroll} className="d-flex gap-2 align-items-center">
          <select className="form-select w-auto ltr" name="month" aria-label={t('الشهر', 'Month')}>
            {choices.filter((m) => !newest || m > newest).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button className="btn btn-primary">{t('جهّز كشف الشهر', 'Build the month')}</button>
        </form>}
      </div>
      <p className="text-secondary small">{t('الحساب: (أيام الحضور + أيام الإجازة المدفوعة) × الأجر اليومي، والإضافي ساعة × (الأجر ÷ ٨) × معامل الإضافي (١.٥ لحد ما تغيّره)، زائد البدلات، ناقص الخصومات وأقساط السلف. الدفع محاكاة، مفيش ملف بنك.', 'Pay = (days present + paid leave days) × daily wage, overtime = hours × (wage ÷ 8) × the overtime factor (1.5 until changed), plus allowances, minus penalties and advance instalments. Payment is simulated: there is no bank file.')}</p>
      <section className="panel">
        <header><h2>{t(`الكشوفات (${runs.length})`, `Runs (${runs.length})`)}</h2></header>
        {runs.length === 0 ? <p className="p-3 m-0 text-secondary">{t('لسه مفيش كشف. ابدأ بالشهر اللي فات.', 'No run yet. Start with last month.')}</p>
          : <table className="table"><thead><tr><th>{t('الشهر', 'Month')}</th><th>{t('الحالة', 'State')}</th><th>{t('عمال', 'Workers')}</th><th>{t('الأساسي', 'Base')}</th><th>{t('إضافي', 'Overtime')}</th><th>{t('بدلات − خصومات', 'Allow. − pen.')}</th><th>{t('خصم سلف', 'Advances')}</th><th>{t('الصافي', 'Net')}</th><th /></tr></thead><tbody>
            {runs.map((r) => <tr key={r.id}><td><span className="ltr">{r.ym}</span></td>
              <td><span className={'tag ' + stateTag[r.state][0]}>{stateTag[r.state][1]}</span>{r.state === 'draft' && !r.ended && <span className="small text-secondary"> {t('(الشهر لسه شغال)', '(month in progress)')}</span>}</td>
              <td className="num">{r.workers}</td><td className="num"><span className="ltr">{money(r.base)}</span></td><td className="num"><span className="ltr">{money(r.ot)}</span></td><td className="num"><span className="ltr">{money(r.adj)}</span></td><td className="num"><span className="ltr">{money(r.ded)}</span></td><td className="num"><span className="ltr"><b>{money(r.net)}</b></span></td>
              <td><Link className="btn btn-sm btn-outline-secondary" href={`/payroll/${r.id}`}>{t('افتح', 'Open')}</Link></td></tr>)}
          </tbody></table>}
      </section>
    </Shell>
  );
}
