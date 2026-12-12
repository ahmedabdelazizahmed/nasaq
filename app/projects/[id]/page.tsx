import Link from 'next/link';
import { notFound } from 'next/navigation';
import { linkSite, setProjectState, updateProject } from '../../../lib/actions';
import { requireUser } from '../../../lib/app';
import Shell from '../../shell';

const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function Project({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const { id: raw } = await params;
  const sp = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const [p] = await q(`select id, code, name_ar, name_en, state, budget::float budget, to_char(starts_on, 'YYYY-MM-DD') starts, to_char(ends_on, 'YYYY-MM-DD') ends from projects where id = $1`, [id]);
  if (!p) notFound();
  const cost = await q(`select to_char(c.mth, 'YYYY-MM') ym, c.site_id, s.name_ar, s.name_en, c.days, c.workers, c.overtime::float ot_h, c.base::float base, c.overtime_pay::float ot_pay, c.no_wage_days
    from project_cost($1) c join sites s on s.id = c.site_id order by c.mth desc, c.site_id`, [id]);
  const runs = Object.fromEntries((await q(`select to_char(month, 'YYYY-MM') ym, state from payroll_runs`)).map((r) => [r.ym, r.state]));
  const sites = await q(`select s.id, s.name_ar, s.name_en, s.project_id, p.code pcode from sites s left join projects p on p.id = s.project_id order by s.id`);
  const mine = sites.filter((s) => s.project_id === id), others = sites.filter((s) => s.project_id !== id);
  const spent = cost.reduce((s, r) => s + r.base + r.ot_pay, 0), nowage = cost.reduce((s, r) => s + r.no_wage_days, 0);
  const left = p.budget - spent, pct = (spent / p.budget) * 100;
  const months = [...new Set(cost.map((r) => r.ym))];
  const hr = me.role === 'hr', active = p.state === 'active';
  return (
    <Shell u={u} path="/projects" title={`${p.code} — ${name(p)}`} sp={sp}>
      <p className="mb-3"><Link href="/projects">{t('← رجوع للمشاريع', '← Back to projects')}</Link> {p.state === 'closed' && <span className="tag">{t('مقفول', 'Closed')}</span>}</p>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('الميزانية', 'Budget')}</span><b className="fs-4 ltr">{money(p.budget)}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('المصروف', 'Spent')}</span><b className="fs-4 ltr">{money(spent)}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat" style={{ '--c': left < 0 ? '#a63a30' : undefined } as any}><span className="small">{left < 0 ? t('تجاوز بـ', 'Over by') : t('المتبقي', 'Left')}</span><b className="fs-4 ltr">{money(Math.abs(left))}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('النسبة المستهلكة', 'Used')}</span><b className="fs-4 ltr">{pct.toFixed(0)}%</b></div></div>
      </div>
      {pct >= 100 ? <div className="alert alert-danger">{t('تكلفة العمالة عدّت الميزانية.', 'Labor cost is over the budget.')}</div>
        : pct >= 80 ? <div className="alert alert-warning">{t('تكلفة العمالة وصلت ٨٠٪ أو أكتر من الميزانية.', 'Labor cost has reached 80% or more of the budget.')}</div> : null}
      {nowage > 0 && <div className="alert alert-warning">{t(`فيه ${nowage} يوم عمل لعمال من غير أجر يومي، وتكلفتهم مش محسوبة. حدد الأجر من صفحة الأجور.`, `${nowage} worked days belong to workers without a daily wage and are not priced. Set the wage on the wages page.`)}</div>}

      <section className="panel">
        <header><h2>{t('التكلفة بالشهر والموقع', 'Cost by month and site')}</h2><span className="small text-secondary ltr">{p.starts} → {p.ends ?? '…'}</span></header>
        {cost.length === 0 ? <p className="p-3 m-0 text-secondary">{t('مفيش حضور معتمد على مواقع المشروع في تواريخه.', 'No approved attendance on the project sites inside its dates.')}</p>
          : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الشهر', 'Month')}</th><th>{t('الموقع', 'Site')}</th><th>{t('أيام عمل', 'Days')}</th><th>{t('عمال', 'Workers')}</th><th>{t('ساعات إضافي', 'Overtime h')}</th><th>{t('الأساسي', 'Base')}</th><th>{t('الإضافي', 'Overtime')}</th><th>{t('المجموع', 'Total')}</th></tr></thead><tbody>
            {months.flatMap((ym) => { const rs = cost.filter((r) => r.ym === ym);
              return [...rs.map((r, i) => <tr key={ym + r.site_id}>
                <td>{i === 0 && <><span className="ltr">{ym}</span><div className="small text-secondary">{runs[ym] ? t('بأجور الكشف', 'Run wages') : t('بالأجر الحالي (تقدير)', 'Current wage (estimate)')}</div></>}</td>
                <td>{name(r)}</td><td className="num">{r.days}</td><td className="num">{r.workers}</td><td className="num"><span className="ltr">{r.ot_h}</span></td>
                <td className="num"><span className="ltr">{money(r.base)}</span></td><td className="num"><span className="ltr">{money(r.ot_pay)}</span></td><td className="num"><span className="ltr"><b>{money(r.base + r.ot_pay)}</b></span></td></tr>),
                ...(rs.length > 1 ? [<tr key={ym + 'sum'} className="table-light"><td /><td className="text-secondary">{t('مجموع الشهر', 'Month total')}</td><td className="num">{rs.reduce((s, r) => s + r.days, 0)}</td><td /><td />
                  <td className="num"><span className="ltr">{money(rs.reduce((s, r) => s + r.base, 0))}</span></td><td className="num"><span className="ltr">{money(rs.reduce((s, r) => s + r.ot_pay, 0))}</span></td><td className="num"><span className="ltr"><b>{money(rs.reduce((s, r) => s + r.base + r.ot_pay, 0))}</b></span></td></tr>] : [])]; })}
          </tbody></table></div>}
      </section>

      <section className="panel">
        <header><h2>{t(`مواقع المشروع (${mine.length})`, `Project sites (${mine.length})`)}</h2></header>
        <table className="table"><tbody>
          {mine.map((s) => <tr key={s.id}><td>{name(s)}</td><td className="text-end">{hr && <form action={linkSite}><input type="hidden" name="site" value={s.id} /><input type="hidden" name="project" value="0" /><input type="hidden" name="back" value={id} /><button className="btn btn-sm btn-outline-secondary">{t('شيل من المشروع', 'Remove')}</button></form>}</td></tr>)}
          {mine.length === 0 && <tr><td className="text-secondary p-3">{t('مفيش مواقع مربوطة، فالتكلفة صفر.', 'No site is linked, so the cost is zero.')}</td></tr>}
        </tbody></table>
        {hr && active && others.length > 0 && <form action={linkSite} className="d-flex flex-wrap gap-2 p-3 border-top align-items-center">
          <input type="hidden" name="project" value={id} /><input type="hidden" name="back" value={id} />
          <select className="form-select w-auto" name="site" aria-label={t('الموقع', 'Site')}>{others.map((s) => <option key={s.id} value={s.id}>{name(s)}{s.pcode ? ` — ${t('في', 'in')} ${s.pcode}` : ''}</option>)}</select>
          <button className="btn btn-outline-primary">{t('اربط الموقع', 'Link site')}</button>
        </form>}
        <div className="p-3 text-secondary small border-top">{t('انتبه: ربط موقع أو نقله بيغيّر على أي مشروع تتحسب تكلفة أيامه القديمة كمان، لأن التكلفة بتتحسب على المشروع المربوط وقت العرض. التغيير بيتسجل في سجل التدقيق.', 'Note: linking or moving a site also moves its past days, because cost goes to the project the site is linked to when you look. Every change is written to the audit log.')}</div>
      </section>

      {hr && <section className="panel">
        <header><h2>{t('بيانات المشروع', 'Project details')}</h2>
          <form action={setProjectState}><input type="hidden" name="id" value={id} /><input type="hidden" name="state" value={active ? 'closed' : 'active'} />
            <button className="btn btn-sm btn-outline-secondary">{active ? t('اقفل المشروع', 'Close project') : t('افتح المشروع', 'Reopen project')}</button></form></header>
        {active ? <form action={updateProject} className="row g-2 p-3">
          <input type="hidden" name="id" value={id} />
          <div className="col-md-6"><label className="form-label small" htmlFor="name_ar">{t('الاسم بالعربي', 'Name (Arabic)')}</label><input id="name_ar" className="form-control" name="name_ar" required maxLength={120} defaultValue={p.name_ar} /></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="name_en">{t('الاسم بالإنجليزي', 'Name (English)')}</label><input id="name_en" className="form-control ltr" name="name_en" required maxLength={120} defaultValue={p.name_en} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="budget">{t('ميزانية العمالة (ر.س)', 'Labor budget (SAR)')}</label><input id="budget" className="form-control ltr" type="number" name="budget" min="1" max="99999999" step="1" required defaultValue={p.budget} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="starts">{t('يبدأ', 'Starts')}</label><input id="starts" className="form-control ltr" type="date" name="starts" required defaultValue={p.starts} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="ends">{t('ينتهي (اختياري)', 'Ends (optional)')}</label><input id="ends" className="form-control ltr" type="date" name="ends" defaultValue={p.ends ?? ''} /></div>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ التعديل', 'Save changes')}</button></div>
        </form> : <p className="p-3 m-0 text-secondary">{t('المشروع مقفول. افتحه لو عاوز تعدّل فيه.', 'The project is closed. Reopen it to edit.')}</p>}
      </section>}
    </Shell>
  );
}
