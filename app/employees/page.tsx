import Link from 'next/link';
import { moveWorker } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';

export default async function Employees({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, name } = u;
  const sp = await searchParams;
  const sites = await q('select id, name_ar, name_en from sites order by id');
  const find = String(sp.find ?? '').trim();
  const rows = await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, s.id site, s.name_ar site_ar, s.name_en site_en, d.name_ar dept_ar, d.name_en dept_en, count(*) over()::int total
    from employees e
    left join assignments a on a.employee_id = e.id and a.during @> $1::date
    left join sites s on s.id = a.site_id
    left join departments d on d.id = e.department_id
    where ($2 = '' or e.code ilike '%' || $2 || '%' or e.name_ar ilike '%' || $2 || '%' or e.name_en ilike '%' || $2 || '%')
      and (not $3 or a.id is null)
    order by (a.id is null) desc, e.code limit 25`, [today(), find, sp.loose === '1']);
  return (
    <Shell u={u} path="/employees" title={t('العمال والتوزيع', 'Workers & sites')} sp={sp}>
      <form className="d-flex gap-2 mb-3" method="get">
        <input className="form-control" style={{ maxWidth: 320 }} name="find" defaultValue={find} placeholder={t('دوّر بالاسم أو الكود', 'Search name or code')} />
        <button className="btn btn-outline-secondary">{t('بحث', 'Search')}</button>
        {u.can('import_stage') && <Link className="btn btn-primary ms-auto" href="/employees/import">{t('استيراد من إكسل', 'Import from Excel')}</Link>}
      </form>
      <section className="panel">
        <header><h2>{t(`معروض ${rows.length} من ${rows[0]?.total ?? 0}`, `Showing ${rows.length} of ${rows[0]?.total ?? 0}`)}</h2></header>
        <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('المهنة', 'Trade')}</th><th>{t('الموقع الحالي', 'Current site')}</th><th>{t('القسم', 'Department')}</th><th>{t('انقله من تاريخ', 'Move from date')}</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td>{name(r)} <span className="text-secondary small ltr">{r.code}</span></td><td>{name(r, 'job')}</td>
            <td>{r.site ? name(r, 'site') : <span className="badge text-bg-warning">{t('من غير موقع', 'No site')}</span>}</td>
            <td>{r.dept_ar ? t(r.dept_ar, r.dept_en) : <span className="text-secondary">—</span>}</td>
            <td><form action={moveWorker} className="d-flex gap-1"><input type="hidden" name="employee" value={r.id} />
              <select className="form-select form-select-sm w-auto" name="site" defaultValue={r.site ?? sites[0]?.id}>{sites.map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select>
              <input className="form-control form-control-sm w-auto" type="date" name="from" defaultValue={today()} required />
              <button className="btn btn-sm btn-outline-secondary">{t('انقل', 'Move')}</button></form></td></tr>)}
        </tbody></table>
      </section>
    </Shell>
  );
}
