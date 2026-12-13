import Link from 'next/link';
import { setWage } from '../../../lib/actions';
import { requireUser } from '../../../lib/app';
import Shell from '../../shell';

export default async function Wages({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const search = String(sp.q ?? '').trim();
  const [{ missing }] = await q(`select count(*)::int missing from employees e where e.status <> 'ended' and not exists (select 1 from wages w where w.employee_id = e.id)`);
  const rows = await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, w.daily_wage::float wage
    from employees e left join wages w on w.employee_id = e.id
    where e.status <> 'ended' and ($1 = '' or e.code ilike '%' || $1 || '%' or e.name_ar ilike '%' || $1 || '%' or e.name_en ilike '%' || $1 || '%')
    order by (w.id is null) desc, e.code limit 40`, [search]);
  return (
    <Shell u={u} path="/payroll" title={t('الأجور اليومية', 'Daily wages')} sp={sp}>
      <p className="mb-3"><Link href="/payroll">{t('← رجوع للكشوفات', '← Back to payroll')}</Link></p>
      {missing > 0 && <div className="alert alert-warning">{t(`${missing} عامل من غير أجر يومي. كشف الشهر مش هيتجهز لحد ما تحدده.`, `${missing} workers have no daily wage. A run cannot be built until it is set.`)}</div>}
      <section className="panel">
        <header><h2>{t('الأجور', 'Wages')}</h2>
          <form method="get" className="d-flex gap-1"><input className="form-control form-control-sm" name="q" defaultValue={search} placeholder={t('ابحث بالاسم أو الكود', 'Search name or code')} aria-label={t('بحث', 'Search')} />
            <button className="btn btn-sm btn-outline-secondary">{t('ابحث', 'Search')}</button></form></header>
        <div className="table-wrap"><table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('المهنة', 'Job')}</th><th>{t('الأجر اليومي (ر.س)', 'Daily wage (SAR)')}</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td>{name(r)} <span className="text-secondary small ltr">{r.code}</span></td><td>{name(r, 'job')}</td>
            <td>{me.role === 'hr' && u.can('set_wage')
              ? <form action={setWage} className="d-flex gap-1"><input type="hidden" name="employee" value={r.id} /><input type="hidden" name="q" value={search} />
                  <input className="form-control form-control-sm ltr" style={{ width: 110 }} type="number" name="wage" min="1" max="2000" step="0.5" required defaultValue={r.wage ?? ''} aria-label={t('الأجر اليومي', 'Daily wage')} />
                  <button className="btn btn-sm btn-outline-secondary">{t('احفظ', 'Save')}</button></form>
              : <span className="ltr">{r.wage ?? '—'}</span>}</td></tr>)}
          {rows.length === 0 && <tr><td colSpan={3} className="text-secondary p-3">{t('مفيش عمال بالشكل ده.', 'No workers match.')}</td></tr>}
        </tbody></table></div>
        <div className="p-3 text-secondary small border-top">{t('معروض أول ٤٠. الأجر بيتحفظ في الكشف وقت التجهيز، فتغييره مش بيغيّر كشف معتمد.', 'First 40 shown. A run keeps the wage it was built with, so changing it does not alter an approved run.')}</div>
      </section>
    </Shell>
  );
}
