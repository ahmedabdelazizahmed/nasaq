import Link from 'next/link';
import { addAdjustment, removeAdjustment } from '../../../lib/actions';
import { requireUser, today } from '../../../lib/app';
import Shell from '../../shell';

const addMonths = (ym: string, n: number) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function Adjustments({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const now = today().slice(0, 7);
  const months = [0, -1, -2, -3].map((n) => addMonths(now, n));
  const m = months.includes(String(sp.m)) ? String(sp.m) : months[1];
  const [run] = await q(`select state from payroll_runs where month = $1`, [m + '-01']);
  const locked = run && run.state !== 'draft';
  const rows = await q(`select x.id, x.kind, x.amount::float amount, x.note, e.code, e.name_ar, e.name_en
    from payroll_adjustments x join employees e on e.id = x.employee_id where x.month = $1 order by x.kind, e.code, x.id`, [m + '-01']);
  const sum = (k: string) => rows.filter((r) => r.kind === k).reduce((a, r) => a + r.amount, 0);
  const canAdd = me.role === 'hr' && u.can('add_adjustment') && !locked;
  const kindName = (k: string) => (k === 'allowance' ? t('بدل', 'Allowance') : t('خصم', 'Penalty'));
  return (
    <Shell u={u} path="/payroll" title={t('بدلات وخصومات الشهر', 'Allowances and penalties')} sp={sp}>
      <p className="mb-3"><Link href="/payroll">{t('← رجوع للكشوفات', '← Back to payroll')}</Link></p>
      <p className="text-secondary small">{t('البدل بيزوّد على الصافي، والخصم بينقص منه ومينفعش ياخد أكتر من أجر العامل. اللي بتضيفه هنا بيدخل الكشف لما تجهّزه (أو تجهّزه من جديد).', 'An allowance adds to the net pay; a penalty takes from it and never more than the worker is paid. What you add here enters the run when you build (or rebuild) it.')}</p>
      <nav className="tabs mb-3" aria-label={t('الشهر', 'Month')}>
        {months.map((x) => <Link key={x} href={`/payroll/adjustments?m=${x}`} className={'tab' + (x === m ? ' on' : '')}><span className="ltr">{x}</span></Link>)}
      </nav>
      {locked && <div className="alert alert-warning">{t('كشف الشهر ده معتمد أو مدفوع، فمفيش إضافة ولا حذف.', 'This month’s run is approved or paid, so nothing can be added or removed.')}</div>}
      {run && !locked && <div className="alert alert-info">{t('فيه مسودة كشف للشهر ده. بعد أي تغيير هنا اضغط «جهّز من جديد» جوه الكشف.', 'A draft run exists for this month. After any change here, press “Rebuild” inside the run.')}</div>}
      {canAdd && <section className="panel">
        <header><h2>{t('إضافة', 'Add')}</h2></header>
        <form action={addAdjustment} className="p-3 d-flex flex-wrap gap-2 align-items-end">
          <input type="hidden" name="month" value={m} />
          <label className="d-flex flex-column small">{t('كود العامل', 'Worker code')}<input className="form-control ltr" name="code" required maxLength={12} placeholder="E1005" style={{ width: 120 }} /></label>
          <label className="d-flex flex-column small">{t('النوع', 'Kind')}<select className="form-select" name="kind"><option value="allowance">{t('بدل', 'Allowance')}</option><option value="penalty">{t('خصم', 'Penalty')}</option></select></label>
          <label className="d-flex flex-column small">{t('المبلغ (ر.س)', 'Amount (SAR)')}<input className="form-control ltr" type="number" name="amount" min="1" max="5000" step="0.5" required style={{ width: 120 }} /></label>
          <label className="d-flex flex-column small flex-grow-1">{t('السبب', 'Reason')}<input className="form-control" name="note" required maxLength={120} /></label>
          <button className="btn btn-primary">{t('أضف', 'Add')}</button>
        </form>
      </section>}
      <section className="panel">
        <header><h2>{t(`الموجود لشهر ${m} (${rows.length})`, `For ${m} (${rows.length})`)}</h2>
          <span className="small text-secondary">{t('بدلات', 'Allowances')} <span className="ltr">{money(sum('allowance'))}</span> · {t('خصومات', 'Penalties')} <span className="ltr">{money(sum('penalty'))}</span></span></header>
        {rows.length === 0 ? <p className="p-3 m-0 text-secondary">{t('مفيش بدلات ولا خصومات للشهر ده.', 'No allowances or penalties for this month.')}</p>
          : <div className="table-wrap"><table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('النوع', 'Kind')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('السبب', 'Reason')}</th><th /></tr></thead><tbody>
            {rows.map((r) => <tr key={r.id}><td>{name(r)} <span className="text-secondary small ltr">{r.code}</span></td>
              <td><span className={'tag ' + (r.kind === 'allowance' ? 'ok' : 'follow')}>{r.kind === 'allowance' ? '✓ ' : '▲ '}{kindName(r.kind)}</span></td>
              <td className="num"><span className="ltr">{money(r.amount)}</span></td><td style={{ whiteSpace: 'normal' }}>{r.note}</td>
              <td>{canAdd && u.can('remove_adjustment') && <form action={removeAdjustment}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="month" value={m} /><button className="btn btn-sm btn-outline-danger">{t('احذف', 'Remove')}</button></form>}</td></tr>)}
          </tbody></table></div>}
      </section>
    </Shell>
  );
}
