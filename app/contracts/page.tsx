import { addContract } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field } from '../field';
import { ltr } from '../../lib/reports.mjs';

export default async function Contracts({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const [c] = await q(`select count(*) filter (where kind = 'open' and upper_inf(during) and during @> current_date)::int open_n,
      count(*) filter (where kind = 'fixed' and during @> current_date)::int fixed_n,
      count(*) filter (where during @> current_date and not upper_inf(during) and upper(during) - 1 <= current_date + 30)::int ending from contracts k join employees e on e.id = k.employee_id where e.status <> 'ended'`);
  const [nc] = await q(`select count(*)::int n from employees e where e.status <> 'ended' and not exists (select 1 from contracts k where k.employee_id = e.id and k.during @> current_date)`);
  const soon = await q(`select e.code, e.name_ar, e.name_en, to_char(upper(k.during) - 1, 'YYYY-MM-DD') last_day, (upper(k.during) - 1 - current_date) left_days
    from contracts k join employees e on e.id = k.employee_id where e.status <> 'ended' and k.during @> current_date and not upper_inf(k.during) and upper(k.during) - 1 <= current_date + 60 order by upper(k.during)`);
  const none = await q(`select e.code, e.name_ar, e.name_en, e.job_ar, e.job_en from employees e where e.status <> 'ended' and not exists (select 1 from contracts k where k.employee_id = e.id and k.during @> current_date) order by e.code limit 50`);
  return (
    <Shell u={u} path="/contracts" title={t('العقود', 'Contracts')} sp={sp}>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('عقود مفتوحة', 'Open contracts')}</span><b className="fs-4">{c.open_n}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('عقود محددة', 'Fixed contracts')}</span><b className="fs-4">{c.fixed_n}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('بتنتهي خلال ٣٠ يوم', 'Ending within 30 days')}</span><b className="fs-4">{c.ending}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('عمال من غير عقد', 'Workers without a contract')}</span><b className="fs-4">{nc.n}</b></div></div>
      </div>
      {me.role === 'hr' && u.can('add_contract') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ عقد جديد', '+ New contract')}</summary>
        <form action={addContract} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('كود العامل', 'Worker code')} id="code" col="col-md-3"><input id="code" className="form-control ltr" name="code" required maxLength={20} /></Field>
          <Field label={t('النوع', 'Type')} id="kind" col="col-md-3"><select id="kind" className="form-select" name="kind"><option value="open">{t('مفتوح', 'Open')}</option><option value="fixed">{t('محدد المدة', 'Fixed term')}</option></select></Field>
          <Field label={t('من', 'From')} id="from" col="col-md-3"><input id="from" className="form-control ltr" type="date" name="from" defaultValue={today()} required /></Field>
          <Field label={t('آخر يوم (للمحدد)', 'Last day (fixed)')} id="to" col="col-md-3"><input id="to" className="form-control ltr" type="date" name="to" /></Field>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ العقد', 'Save contract')}</button> <span className="small text-secondary">{t('العقد الجديد مينفعش يتداخل مع عقد قائم: أنهِ القديم الأول (بإنهاء الخدمة) أو استنى لما ينتهي.', 'A new contract cannot overlap an existing one.')}</span></div>
        </form>
      </details>}
      <section className="panel"><header><h2>{t('عقود محددة بتنتهي خلال ٦٠ يوم', 'Fixed contracts ending within 60 days')}</h2></header>
        {soon.length === 0 ? <Empty text={t('مفيش.', 'None.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الكود', 'Code')}</th><th>{t('العامل', 'Worker')}</th><th>{t('آخر يوم', 'Last day')}</th><th>{t('باقي', 'Days left')}</th></tr></thead><tbody>
          {soon.map((r) => <tr key={r.code}><td><span className="ltr">{r.code}</span></td><td>{name(r)}</td><td className="num"><span className="ltr">{ltr(r.last_day)}</span></td><td className="num"><span className={'tag ' + (r.left_days <= 30 ? 'follow' : '')}>{r.left_days}</span></td></tr>)}</tbody></table></div>}</section>
      <section className="panel"><header><h2>{t(`عمال من غير عقد (${nc.n})`, `Workers without a contract (${nc.n})`)}</h2></header>
        {none.length === 0 ? <Empty text={t('الكل عنده عقد.', 'Everyone has a contract.')} /> : <div className="table-wrap"><table className="table"><tbody>
          {none.map((r) => <tr key={r.code}><td><span className="ltr">{r.code}</span></td><td>{name(r)}</td><td>{t(r.job_ar, r.job_en)}</td></tr>)}</tbody></table></div>}</section>
    </Shell>
  );
}
