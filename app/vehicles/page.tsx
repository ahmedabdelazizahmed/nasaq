import Link from 'next/link';
import { addVehicle } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money, kinds, states } from '../field';

export default async function Vehicles({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows = await q(`select v.id, v.plate, v.name_ar, v.name_en, v.kind, v.status, e.name_ar d_ar, e.name_en d_en, s.name_ar s_ar, s.name_en s_en,
      (select max(l.odometer) from vehicle_logs l where l.vehicle_id = v.id) odo,
      (select coalesce(sum(l.amount), 0) from vehicle_logs l where l.vehicle_id = v.id and l.log_date > current_date - 30)::float cost30
    from vehicles v left join employees e on e.id = v.driver_id left join sites s on s.id = v.site_id order by (v.status = 'retired'), v.plate`);
  const drivers = me.role === 'hr' ? await q(`select id, code, name_ar, name_en from employees where status <> 'ended' and job_en = 'Equipment operator' order by code`) : [];
  const sites = me.role === 'hr' ? await q('select id, name_ar, name_en from sites order by id') : [];
  const K = kinds(t), S = states(t);
  const total = rows.reduce((s, r) => s + r.cost30, 0);
  return (
    <Shell u={u} path="/vehicles" title={t('المركبات والمعدات', 'Vehicles & equipment')} sp={sp}>
      {me.role === 'hr' && u.can('add_vehicle') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ مركبة جديدة', '+ New vehicle')}</summary>
        <form action={addVehicle} className="row g-2 p-3 border-top">
          <Field label={t('رقم اللوحة', 'Plate')} id="plate" col="col-md-3"><input id="plate" className="form-control ltr" name="plate" required minLength={3} maxLength={15} /></Field>
          <Field label={t('الاسم بالعربي', 'Name (Arabic)')} id="name_ar" col="col-md-4"><input id="name_ar" className="form-control" name="name_ar" required maxLength={120} /></Field>
          <Field label={t('الاسم بالإنجليزي', 'Name (English)')} id="name_en" col="col-md-5"><input id="name_en" className="form-control ltr" name="name_en" required maxLength={120} /></Field>
          <Field label={t('النوع', 'Type')} id="kind"><select id="kind" className="form-select" name="kind">{Object.entries(K).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label={t('السواق (اختياري)', 'Driver (optional)')} id="driver"><select id="driver" className="form-select" name="driver"><option value="">—</option>{drivers.map((d: any) => <option key={d.id} value={d.id}>{d.code} {name(d)}</option>)}</select></Field>
          <Field label={t('الموقع (اختياري)', 'Site (optional)')} id="site"><select id="site" className="form-select" name="site"><option value="">—</option>{sites.map((s: any) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select></Field>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ المركبة', 'Save vehicle')}</button></div>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t(`المركبات (${rows.length})`, `Vehicles (${rows.length})`)}</h2><span className="small text-secondary">{t('مصروف آخر ٣٠ يوم', 'Spent in the last 30 days')}: <span className="ltr">{money(total)}</span></span></header>
        {rows.length === 0 ? <Empty text={t('لسه مفيش مركبات.', 'No vehicles yet.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('اللوحة', 'Plate')}</th><th>{t('المركبة', 'Vehicle')}</th><th>{t('النوع', 'Type')}</th><th>{t('الحالة', 'State')}</th><th>{t('السواق', 'Driver')}</th><th>{t('العداد', 'Odometer')}</th><th>{t('مصروف ٣٠ يوم', 'Spent 30 d')}</th><th /></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td><span className="ltr">{r.plate}</span></td><td>{name(r)}</td><td>{K[r.kind]}</td>
            <td><span className={'tag ' + (r.status === 'active' ? 'ok' : r.status === 'maintenance' ? 'follow' : '')}>{S[r.status]}</span></td>
            <td>{t(r.d_ar ?? '—', r.d_en ?? '—')}</td><td className="num"><span className="ltr">{r.odo ?? ''}</span></td><td className="num"><span className="ltr">{money(r.cost30)}</span></td>
            <td><Link className="btn btn-sm btn-outline-secondary" href={`/vehicles/${r.id}`}>{t('افتح', 'Open')}</Link></td></tr>)}
        </tbody></table></div>}
      </section>
    </Shell>
  );
}
