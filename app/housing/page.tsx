import Link from 'next/link';
import { addHousingUnit } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money } from '../field';

export default async function Housing({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows = await q(`select h.id, h.code, h.name_ar, h.name_en, h.capacity, h.monthly_rent::float rent,
      (select count(*) from housing_stays s where s.unit_id = h.id and s.during @> current_date)::int used from housing_units h order by h.code`);
  const used = rows.reduce((s, r) => s + r.used, 0), cap = rows.reduce((s, r) => s + r.capacity, 0), rent = rows.reduce((s, r) => s + (r.rent ?? 0), 0);
  const [unhoused] = await q(`select count(*)::int n from employees e where e.status <> 'ended' and not exists (select 1 from housing_stays s where s.employee_id = e.id and s.during @> current_date)`);
  return (
    <Shell u={u} path="/housing" title={t('السكن', 'Housing')} sp={sp}>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('أسرّة مشغولة', 'Beds in use')}</span><b className="fs-4"><span className="ltr">{used} / {cap}</span></b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('أسرّة فاضية', 'Free beds')}</span><b className="fs-4">{cap - used}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('إيجار شهري إجمالي', 'Total monthly rent')}</span><b className="fs-4"><span className="ltr">{money(rent)}</span></b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('عمال من غير سكن', 'Workers without housing')}</span><b className="fs-4">{unhoused.n}</b></div></div>
      </div>
      {me.role === 'hr' && u.can('add_housing_unit') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ سكن جديد', '+ New housing unit')}</summary>
        <form action={addHousingUnit} className="row g-2 p-3 border-top">
          <Field label={t('الكود', 'Code')} id="code" col="col-md-2"><input id="code" className="form-control ltr" name="code" placeholder="CAMP-C" required maxLength={12} /></Field>
          <Field label={t('الاسم بالعربي', 'Name (Arabic)')} id="name_ar" col="col-md-4"><input id="name_ar" className="form-control" name="name_ar" required maxLength={120} /></Field>
          <Field label={t('الاسم بالإنجليزي', 'Name (English)')} id="name_en" col="col-md-4"><input id="name_en" className="form-control ltr" name="name_en" required maxLength={120} /></Field>
          <Field label={t('عدد الأسرّة', 'Beds')} id="capacity" col="col-md-2"><input id="capacity" className="form-control ltr" type="number" name="capacity" min="1" max="200" required /></Field>
          <Field label={t('الإيجار الشهري (اختياري)', 'Monthly rent (optional)')} id="rent"><input id="rent" className="form-control ltr" type="number" name="rent" min="0" max="1000000" step="1" /></Field>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ', 'Save')}</button></div>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t(`أماكن السكن (${rows.length})`, `Housing units (${rows.length})`)}</h2></header>
        {rows.length === 0 ? <Empty text={t('لسه مفيش أماكن سكن.', 'No housing units yet.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('السكن', 'Unit')}</th><th>{t('السعة', 'Capacity')}</th><th>{t('الإشغال', 'Occupancy')}</th><th>{t('الإيجار الشهري', 'Monthly rent')}</th><th /></tr></thead><tbody>
          {rows.map((r) => { const pct = (r.used / r.capacity) * 100;
            return <tr key={r.id}><td><span className="ltr small text-secondary">{r.code}</span> {name(r)}</td><td className="num">{r.capacity}</td>
              <td style={{ minWidth: 170 }}><div className="progress" role="progressbar" aria-label={t('نسبة الإشغال', 'Occupancy')} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} style={{ height: 8 }}><div className={'progress-bar ' + (pct >= 100 ? 'bg-danger' : pct >= 90 ? 'bg-warning' : 'bg-success')} style={{ width: pct + '%' }} /></div>
                <span className="small ltr">{r.used}/{r.capacity}</span>{r.used >= r.capacity && <span className="tag block">{t('كامل', 'Full')}</span>}</td>
              <td className="num"><span className="ltr">{r.rent == null ? '' : money(r.rent)}</span></td>
              <td><Link className="btn btn-sm btn-outline-secondary" href={`/housing/${r.id}`}>{t('افتح', 'Open')}</Link></td></tr>; })}
        </tbody></table></div>}
      </section>
    </Shell>
  );
}
