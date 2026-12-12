import { cashAdd, cashVoid } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money } from '../field';
import { ltr } from '../../lib/reports.mjs';

export default async function Cash({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const [{ bal }] = await q('select cash_balance()::float bal');
  const rows = await q(`select c.id, to_char(c.entry_date, 'YYYY-MM-DD') d, c.kind, c.amount::float amount, c.category, c.note, c.state, c.void_reason, p.name_ar p_ar, p.name_en p_en, p.code
    from cash_entries c left join projects p on p.id = c.project_id order by c.entry_date desc, c.id desc limit 100`);
  const month = await q(`select category, sum(amount)::float total from cash_entries where kind = 'expense' and state = 'posted' and entry_date >= date_trunc('month', current_date) group by category order by 2 desc`);
  const projects = me.role === 'finance' ? await q(`select id, code, name_ar, name_en from projects where state = 'active' order by code`) : [];
  const C: Record<string, string> = { topup: t('تغذية', 'Top-up'), fuel: t('وقود', 'Fuel'), food: t('وجبات', 'Meals'), tools: t('أدوات', 'Tools'), transport: t('نقل', 'Transport'), housing: t('سكن', 'Housing'), other: t('أخرى', 'Other') };
  return (
    <Shell u={u} path="/cash" title={t('العهدة النقدية', 'Petty cash')} sp={sp}>
      <div className="row g-3 mb-3">
        <div className="col-12 col-md-4"><div className="stat"><span className="small">{t('رصيد العهدة الآن', 'Balance now')}</span><b className="fs-3"><span className="ltr">{money(bal)}</span></b>{bal < 500 && <span className="tag follow">{t('رصيد قليل', 'Low balance')}</span>}</div></div>
        <div className="col-12 col-md-8"><div className="stat"><span className="small">{t('مصروف الشهر ده حسب البند', 'This month\'s spending by category')}</span>
          <div className="d-flex flex-wrap gap-2 mt-1">{month.length === 0 ? <span className="text-secondary small">—</span> : month.map((m) => <span key={m.category} className="tag">{C[m.category]}: <span className="ltr">{money(m.total)}</span></span>)}</div></div></div>
      </div>
      {me.role === 'finance' && u.can('cash_add') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ قيد جديد', '+ New entry')}</summary>
        <form action={cashAdd} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('النوع', 'Type')} id="kind" col="col-md-2"><select id="kind" className="form-select" name="kind"><option value="expense">{t('مصروف', 'Expense')}</option><option value="topup">{t('تغذية العهدة', 'Top-up')}</option></select></Field>
          <Field label={t('المبلغ', 'Amount')} id="amount" col="col-md-2"><input id="amount" className="form-control ltr" type="number" name="amount" min="0.01" max="1000000" step="0.01" required /></Field>
          <Field label={t('البند (للمصروف)', 'Category (expenses)')} id="category" col="col-md-2"><select id="category" className="form-select" name="category">{Object.entries(C).filter(([k]) => k !== 'topup').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label={t('التاريخ', 'Date')} id="date" col="col-md-2"><input id="date" className="form-control ltr" type="date" name="date" defaultValue={today()} required /></Field>
          <Field label={t('المشروع (اختياري)', 'Project (optional)')} id="project" col="col-md-4"><select id="project" className="form-select" name="project"><option value="">—</option>{projects.map((p: any) => <option key={p.id} value={p.id}>{p.code} {name(p)}</option>)}</select></Field>
          <Field label={t('ملاحظة', 'Note')} id="note" col="col-md-8"><input id="note" className="form-control" name="note" maxLength={300} /></Field>
          <div className="col-md-4"><button className="btn btn-primary">{t('سجّل القيد', 'Post entry')}</button></div>
        </form>
        <p className="small text-secondary px-3 pb-3 m-0">{t('المصروف مينفعش يزيد عن الرصيد. القيد المسجل مبيتعدلش، بيتلغى بسبب مكتوب والرصيد بيتحسب من جديد.', 'An expense cannot exceed the balance. A posted entry is never edited; it is voided with a written reason and the balance is recalculated.')}</p>
      </details>}
      <section className="panel"><header><h2>{t('آخر القيود', 'Latest entries')}</h2></header>
        {rows.length === 0 ? <Empty text={t('مفيش قيود.', 'No entries.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('التاريخ', 'Date')}</th><th>{t('البند', 'Category')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('المشروع', 'Project')}</th><th>{t('ملاحظة', 'Note')}</th>{me.role === 'finance' && <th />}</tr></thead><tbody>
          {rows.map((r) => <tr key={r.id} style={r.state === 'voided' ? { opacity: 0.55 } : undefined}><td className="num"><span className="ltr">{ltr(r.d)}</span></td><td>{C[r.category]}{r.state === 'voided' && <span className="tag block">{t('ملغي', 'Voided')}</span>}</td>
            <td className="num"><span className="ltr">{r.kind === 'topup' ? '+' : '−'}{money(r.amount)}</span></td><td>{r.code ? <><span className="ltr small">{r.code}</span> {t(r.p_ar, r.p_en)}</> : ''}</td>
            <td>{r.note}{r.state === 'voided' && <div className="small text-secondary">{t('سبب الإلغاء', 'Void reason')}: {r.void_reason}</div>}</td>
            {me.role === 'finance' && <td>{r.state === 'posted' && u.can('cash_void') && <form action={cashVoid} className="d-flex gap-1"><input type="hidden" name="id" value={r.id} /><input className="form-control form-control-sm" style={{ minWidth: 130 }} name="reason" placeholder={t('سبب الإلغاء', 'Reason')} required minLength={3} maxLength={200} aria-label={t('سبب الإلغاء', 'Void reason')} /><button className="btn btn-sm btn-outline-secondary">{t('إلغاء', 'Void')}</button></form>}</td>}</tr>)}
        </tbody></table></div>}</section>
    </Shell>
  );
}
