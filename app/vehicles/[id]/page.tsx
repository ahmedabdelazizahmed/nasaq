import Link from 'next/link';
import { notFound } from 'next/navigation';
import { logVehicle, setVehicle } from '../../../lib/actions';
import { requireUser, today } from '../../../lib/app';
import Shell from '../../shell';
import { Empty, Field, money, kinds, states } from '../../field';
import { ltr } from '../../../lib/reports.mjs';

export default async function Vehicle({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [v] = await q('select id, plate, name_ar, name_en, kind, status, driver_id, site_id from vehicles where id = $1', [id]);
  if (!v) notFound();
  const logs = await q(`select to_char(log_date, 'YYYY-MM-DD') d, kind, amount::float amount, odometer, note from vehicle_logs where vehicle_id = $1 order by log_date desc, id desc limit 50`, [id]);
  const sums = await q(`select kind, sum(amount)::float total, count(*)::int n from vehicle_logs where vehicle_id = $1 group by kind order by kind`, [id]);
  const drivers = me.role === 'hr' ? await q(`select id, code, name_ar, name_en from employees where status <> 'ended' and (job_en = 'Equipment operator' or id = $1) order by code`, [v.driver_id]) : [];
  const sites = me.role === 'hr' ? await q('select id, name_ar, name_en from sites order by id') : [];
  const K = kinds(t), S = states(t);
  const LK: Record<string, string> = { fuel: t('وقود', 'Fuel'), maintenance: t('صيانة', 'Maintenance'), fine: t('مخالفة', 'Fine'), other: t('أخرى', 'Other') };
  const retired = v.status === 'retired';
  return (
    <Shell u={u} path="/vehicles" title={`${v.plate} — ${name(v)}`} sp={sp}>
      <p className="mb-3"><Link href="/vehicles">{t('← رجوع للمركبات', '← Back to vehicles')}</Link> · {K[v.kind]} · <span className={'tag ' + (v.status === 'active' ? 'ok' : v.status === 'maintenance' ? 'follow' : '')}>{S[v.status]}</span></p>
      <div className="row g-3 mb-3">{sums.map((s) => <div className="col-6 col-lg-3" key={s.kind}><div className="stat"><span className="small">{LK[s.kind]} ({s.n})</span><b className="fs-5"><span className="ltr">{money(s.total)}</span></b></div></div>)}</div>
      {me.role === 'hr' && !retired && <>
        {u.can('log_vehicle') && <section className="panel"><header><h2>{t('سجّل مصروف أو صيانة', 'Record a cost or service')}</h2></header>
          <form action={logVehicle} className="row g-2 p-3 align-items-end"><input type="hidden" name="id" value={id} />
            <Field label={t('التاريخ', 'Date')} id="date" col="col-md-2"><input id="date" className="form-control ltr" type="date" name="date" defaultValue={today()} required /></Field>
            <Field label={t('النوع', 'Type')} id="lk" col="col-md-2"><select id="lk" className="form-select" name="kind">{Object.entries(LK).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label={t('المبلغ', 'Amount')} id="amount" col="col-md-2"><input id="amount" className="form-control ltr" type="number" name="amount" min="0" max="1000000" step="0.01" /></Field>
            <Field label={t('قراءة العداد', 'Odometer')} id="odometer" col="col-md-2"><input id="odometer" className="form-control ltr" type="number" name="odometer" min="0" max="5000000" step="1" /></Field>
            <Field label={t('ملاحظة', 'Note')} id="note" col="col-md-4"><input id="note" className="form-control" name="note" maxLength={300} /></Field>
            <div className="col-12"><button className="btn btn-primary">{t('سجّل', 'Record')}</button></div></form></section>}
        {u.can('set_vehicle') && <section className="panel"><header><h2>{t('الحالة والسواق والموقع', 'State, driver and site')}</h2></header>
          <form action={setVehicle} className="row g-2 p-3 align-items-end"><input type="hidden" name="id" value={id} />
            <Field label={t('الحالة', 'State')} id="status" col="col-md-3"><select id="status" className="form-select" name="status" defaultValue={v.status}>{Object.entries(S).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label={t('السواق', 'Driver')} id="driver" col="col-md-4"><select id="driver" className="form-select" name="driver" defaultValue={v.driver_id ?? ''}><option value="">—</option>{drivers.map((d: any) => <option key={d.id} value={d.id}>{d.code} {name(d)}</option>)}</select></Field>
            <Field label={t('الموقع', 'Site')} id="site" col="col-md-3"><select id="site" className="form-select" name="site" defaultValue={v.site_id ?? ''}><option value="">—</option>{sites.map((s: any) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select></Field>
            <div className="col-md-2"><button className="btn btn-outline-secondary w-100">{t('حفظ', 'Save')}</button></div></form>
          <p className="small text-secondary px-3 pb-3 m-0">{t('«خارج الخدمة» نهائي: بعدها مينفعش يتسجل على المركبة حاجة ولا تتغير حالتها.', '"Retired" is final: nothing can be recorded on the vehicle or changed after that.')}</p></section>}</>}
      <section className="panel"><header><h2>{t('آخر السجلات', 'Latest records')}</h2></header>
        {logs.length === 0 ? <Empty text={t('مفيش سجلات.', 'No records.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('التاريخ', 'Date')}</th><th>{t('النوع', 'Type')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('العداد', 'Odometer')}</th><th>{t('ملاحظة', 'Note')}</th></tr></thead><tbody>
          {logs.map((l, i) => <tr key={i}><td className="num"><span className="ltr">{ltr(l.d)}</span></td><td>{LK[l.kind]}</td><td className="num"><span className="ltr">{money(l.amount)}</span></td><td className="num"><span className="ltr">{l.odometer ?? ''}</span></td><td>{l.note}</td></tr>)}
        </tbody></table></div>}</section>
    </Shell>
  );
}
