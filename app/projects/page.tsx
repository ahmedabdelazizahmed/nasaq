import Link from 'next/link';
import { createProject } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';

const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthStart = (ym: string, n: number) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

export default async function Projects({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows = await q(`select p.id, p.code, p.name_ar, p.name_en, p.state, p.budget::float budget,
      (select count(*) from sites s where s.project_id = p.id)::int sites,
      (coalesce(k.spent, 0) + coalesce(o.other, 0))::float spent, (coalesce(k.cur, 0) + coalesce(o.other_cur, 0))::float cur, coalesce(k.nowage, 0)::int nowage, coalesce(o.committed, 0)::float committed
    from projects p
    left join lateral (select sum(c.base + c.overtime_pay) spent,
        sum(c.base + c.overtime_pay) filter (where c.mth = date_trunc('month', current_date)::date) cur,
        sum(c.no_wage_days) nowage from project_cost(p.id) c) k on true
    left join lateral (select sum(x.amount) filter (where x.source in ('purchase','cash')) other,
        sum(x.amount) filter (where x.source in ('purchase','cash') and x.mth = date_trunc('month', current_date)::date) other_cur,
        sum(x.amount) filter (where x.source = 'committed') committed from project_other_cost(p.id) x) o on true
    order by (p.state = 'closed'), p.code`);
  const thisYm = today().slice(0, 7), lastYm = monthStart(thisYm, -1).slice(0, 7);
  const months = [] as any[];
  for (const ym of [lastYm, thisYm]) {
    const from = ym + '-01', to = monthStart(ym, 1);
    const [rec] = await q('select allocated::float, leave_pay::float, payroll_gross::float from labor_reconcile($1)', [from]);
    const [onProjects] = await q(`select coalesce(sum(c.base + c.overtime_pay), 0)::float v from labor_cost($1, ($2::date - 1)) c join sites s on s.id = c.site_id where s.project_id is not null`, [from, to]);
    const [run] = await q(`select state from payroll_runs where month = $1`, [from]);
    months.push({ ym, ...rec, onProjects: onProjects.v, run: run?.state ?? null });
  }
  const runLabel = (s: string | null) => s === 'paid' ? t('الكشف مدفوع (محاكاة)', 'Run paid (simulated)') : s === 'approved' ? t('الكشف معتمد', 'Run approved') : s === 'draft' ? t('الكشف مسودة', 'Run is a draft') : t('مفيش كشف لسه، الأرقام من الحضور الحالي', 'No run yet, figures come from current attendance');
  const total = rows.reduce((s, r) => s + r.spent, 0);
  return (
    <Shell u={u} path="/projects" title={t('المشاريع وتكلفة العمالة', 'Projects & labor cost')} sp={sp}>
      <p className="text-secondary small">{t('تكلفة المشروع = العمالة (أيام الحضور المعتمدة في مواقعه × الأجر اليومي، والإضافي ساعة × (الأجر ÷ ٨) × معامل الإضافي، جوه تواريخ المشروع) + المشتريات المستلمة + مصروفات العهدة المربوطة بيه. المشتريات المعتمدة ولسه ما اتسلمتش بتظهر كالتزام لوحدها ومش بتتحسب مصروف. الإجازات المدفوعة مالهاش موقع فبتظهر لوحدها تحت.', 'Project cost = labor (approved days worked on its sites × the daily wage, overtime = hours × (wage ÷ 8) × the overtime factor, inside the project dates) + received purchases + petty-cash expenses tied to it. Approved purchases not yet received are shown apart as committed and are not counted as spent. Paid leave has no site, so it is shown on its own below.')}</p>
      {me.role === 'hr' && u.can('create_project') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ مشروع جديد', '+ New project')}</summary>
        <form action={createProject} className="row g-2 p-3 border-top">
          <div className="col-md-2"><label className="form-label small" htmlFor="code">{t('الكود', 'Code')}</label><input id="code" className="form-control ltr" name="code" placeholder="P-104" required maxLength={12} /></div>
          <div className="col-md-5"><label className="form-label small" htmlFor="name_ar">{t('الاسم بالعربي', 'Name (Arabic)')}</label><input id="name_ar" className="form-control" name="name_ar" required maxLength={120} /></div>
          <div className="col-md-5"><label className="form-label small" htmlFor="name_en">{t('الاسم بالإنجليزي', 'Name (English)')}</label><input id="name_en" className="form-control ltr" name="name_en" required maxLength={120} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="budget">{t('ميزانية المشروع (ر.س)', 'Project budget (SAR)')}</label><input id="budget" className="form-control ltr" type="number" name="budget" min="1" max="99999999" step="1" required /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="starts">{t('يبدأ', 'Starts')}</label><input id="starts" className="form-control ltr" type="date" name="starts" required defaultValue={today()} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="ends">{t('ينتهي (اختياري)', 'Ends (optional)')}</label><input id="ends" className="form-control ltr" type="date" name="ends" /></div>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ المشروع', 'Save project')}</button> <span className="small text-secondary">{t('بعد الحفظ اربط به المواقع من صفحة المشروع.', 'After saving, link sites from the project page.')}</span></div>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t(`المشاريع (${rows.length})`, `Projects (${rows.length})`)}</h2><span className="small text-secondary">{t('المصروف الكلي', 'Total spent')}: <span className="ltr">{money(total)}</span></span></header>
        {rows.length === 0 ? <p className="p-3 m-0 text-secondary">{t('لسه مفيش مشاريع.', 'No projects yet.')}</p>
          : <div className="table-wrap"><table className="table"><thead><tr><th>{t('المشروع', 'Project')}</th><th>{t('مواقع', 'Sites')}</th><th>{t('الميزانية', 'Budget')}</th><th>{t('المصروف', 'Spent')}</th><th>{t('النسبة', 'Used')}</th><th>{t('الشهر ده', 'This month')}</th><th /></tr></thead><tbody>
            {rows.map((r) => { const pct = r.budget ? (r.spent / r.budget) * 100 : 0;
              return <tr key={r.id}>
                <td><span className="ltr small text-secondary">{r.code}</span> {name(r)}{r.state === 'closed' && <span className="tag">{t('مقفول', 'Closed')}</span>}{r.nowage > 0 && <span className="tag follow">{t(`${r.nowage} يوم من غير أجر`, `${r.nowage} days without wage`)}</span>}</td>
                <td className="num">{r.sites}</td>
                <td className="num"><span className="ltr">{money(r.budget)}</span></td>
                <td className="num"><span className="ltr">{money(r.spent)}</span></td>
                <td style={{ minWidth: 170 }}>
                  <div className="progress" role="progressbar" aria-label={t('نسبة المصروف من الميزانية', 'Share of budget spent')} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} style={{ height: 8 }}>
                    <div className={'progress-bar ' + (pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-success')} style={{ width: Math.min(pct, 100) + '%' }} /></div>
                  <span className="small ltr">{pct.toFixed(0)}%</span>
                  {pct >= 100 ? <span className="tag block">{t('تجاوز الميزانية', 'Over budget')}</span> : pct >= 80 ? <span className="tag follow">{t('قربت تخلص', 'Nearly used')}</span> : null}
                </td>
                <td className="num"><span className="ltr">{money(r.cur)}</span></td>
                <td><Link className="btn btn-sm btn-outline-secondary" href={`/projects/${r.id}`}>{t('افتح', 'Open')}</Link></td></tr>; })}
          </tbody></table></div>}
      </section>
      <section className="panel">
        <header><h2>{t('تقفيل التكلفة مع المرتبات', 'Cost against payroll')}</h2></header>
        <div className="table-wrap"><table className="table"><thead><tr><th>{t('الشهر', 'Month')}</th><th>{t('على مشاريع', 'On projects')}</th><th>{t('مواقع من غير مشروع', 'Sites without a project')}</th><th>{t('إجازات مدفوعة', 'Paid leave')}</th><th>{t('المجموع', 'Total')}</th><th>{t('إجمالي المرتبات', 'Payroll gross')}</th><th>{t('الفرق', 'Difference')}</th></tr></thead><tbody>
          {months.map((m) => { const noProj = m.allocated - m.onProjects, sum = m.allocated + m.leave_pay, diff = sum - m.payroll_gross;
            return <tr key={m.ym}>
              <td><span className="ltr">{m.ym}</span><div className="small text-secondary">{runLabel(m.run)}</div></td>
              <td className="num"><span className="ltr">{money(m.onProjects)}</span></td>
              <td className="num"><span className="ltr">{money(noProj)}</span></td>
              <td className="num"><span className="ltr">{money(m.leave_pay)}</span></td>
              <td className="num"><span className="ltr"><b>{money(sum)}</b></span></td>
              <td className="num"><span className="ltr">{money(m.payroll_gross)}</span></td>
              <td className="num"><span className="ltr">{money(diff)}</span> {Math.abs(diff) <= 2 ? <span className="tag ok">{t('مطابق', 'Matches')}</span> : <span className="tag follow">{t('راجع الفرق', 'Check the gap')}</span>}</td></tr>; })}
        </tbody></table></div>
        <div className="p-3 text-secondary small border-top">{t('الفرق الصغير (أقل من ريالين) من تقريب الإضافي لكل عامل في الكشف. أجر الشهر اللي له كشف بيتحسب من أجور الكشف نفسه، والشهر اللي ملوش كشف بيتحسب بالأجر الحالي (تقدير).', 'A small gap (under 2 SAR) comes from rounding overtime per worker in payroll. A month with a run is priced with the wages saved in the run; a month without one uses the current wage (an estimate).')}</div>
      </section>
    </Shell>
  );
}
