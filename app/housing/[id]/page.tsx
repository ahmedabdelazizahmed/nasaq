import Link from 'next/link';
import { notFound } from 'next/navigation';
import { endStay, houseWorker } from '../../../lib/actions';
import { requireUser, today } from '../../../lib/app';
import Shell from '../../shell';
import { Empty, Field, money } from '../../field';
import { ltr } from '../../../lib/reports.mjs';

export default async function Unit({ params, searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [h] = await q('select id, code, name_ar, name_en, capacity, monthly_rent::float rent from housing_units where id = $1', [id]);
  if (!h) notFound();
  const now = await q(`select s.id, to_char(lower(s.during), 'YYYY-MM-DD') since, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en from housing_stays s join employees e on e.id = s.employee_id
    where s.unit_id = $1 and s.during @> current_date order by e.code`, [id]);
  const past = await q(`select to_char(lower(s.during), 'YYYY-MM-DD') f, to_char(upper(s.during), 'YYYY-MM-DD') t, e.code, e.name_ar, e.name_en from housing_stays s join employees e on e.id = s.employee_id
    where s.unit_id = $1 and not s.during @> current_date and upper(s.during) is not null order by upper(s.during) desc limit 20`, [id]);
  const free = h.capacity - now.length;
  return (
    <Shell u={u} path="/housing" title={`${h.code} — ${name(h)}`} sp={sp}>
      <p className="mb-3"><Link href="/housing">{t('← رجوع للسكن', '← Back to housing')}</Link></p>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('السعة', 'Capacity')}</span><b className="fs-4">{h.capacity}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('ساكنين دلوقتي', 'Living here now')}</span><b className="fs-4">{now.length}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('أسرّة فاضية', 'Free beds')}</span><b className="fs-4">{free}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('إيجار الفرد في الشهر', 'Rent per bed per month')}</span><b className="fs-4"><span className="ltr">{h.rent == null ? '—' : money(h.rent / h.capacity)}</span></b></div></div>
      </div>
      {me.role === 'hr' && u.can('house_worker') && <section className="panel">
        <header><h2>{t('سكّن عامل', 'Place a worker')}</h2></header>
        {free <= 0 ? <p className="p-3 m-0 text-secondary">{t('السكن كامل. أنهِ إقامة حد الأول.', 'The unit is full. End someone\'s stay first.')}</p>
          : <form action={houseWorker} className="row g-2 p-3 align-items-end"><input type="hidden" name="unit" value={id} />
            <Field label={t('كود العامل', 'Worker code')} id="code" col="col-md-4"><input id="code" className="form-control ltr" name="code" placeholder="E1201" required maxLength={20} /></Field>
            <Field label={t('من تاريخ', 'From date')} id="from" col="col-md-4"><input id="from" className="form-control ltr" type="date" name="from" defaultValue={today()} required /></Field>
            <div className="col-md-4"><button className="btn btn-primary">{t('سكّنه', 'Place him')}</button></div></form>}
      </section>}
      <section className="panel">
        <header><h2>{t(`الساكنين دلوقتي (${now.length})`, `Living here now (${now.length})`)}</h2></header>
        {now.length === 0 ? <Empty text={t('مفيش حد ساكن.', 'Nobody lives here.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الكود', 'Code')}</th><th>{t('العامل', 'Worker')}</th><th>{t('المهنة', 'Trade')}</th><th>{t('من', 'Since')}</th>{me.role === 'hr' && <th>{t('إنهاء الإقامة', 'End stay')}</th>}</tr></thead><tbody>
          {now.map((r) => <tr key={r.id}><td><span className="ltr">{r.code}</span></td><td>{name(r)}</td><td>{t(r.job_ar, r.job_en)}</td><td className="num"><span className="ltr">{r.since}</span></td>
            {me.role === 'hr' && u.can('end_stay') && <td><form action={endStay} className="d-flex gap-1"><input type="hidden" name="unit" value={id} /><input type="hidden" name="stay" value={r.id} />
              <input className="form-control form-control-sm ltr" style={{ maxWidth: 150 }} type="date" name="on" defaultValue={today()} aria-label={t('تاريخ المغادرة', 'Leaving date')} required /><button className="btn btn-sm btn-outline-secondary">{t('إنهاء', 'End')}</button></form></td>}</tr>)}
        </tbody></table></div>}
      </section>
      {past.length > 0 && <section className="panel"><header><h2>{t('إقامات انتهت (آخر ٢٠)', 'Ended stays (last 20)')}</h2></header>
        <div className="table-wrap"><table className="table"><tbody>{past.map((r, i) => <tr key={i}><td><span className="ltr">{r.code}</span></td><td>{name(r)}</td><td className="num"><span className="ltr">{ltr(r.f)} → {ltr(r.t)}</span></td></tr>)}</tbody></table></div></section>}
    </Shell>
  );
}
