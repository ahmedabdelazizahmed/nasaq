import { addReview } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field } from '../field';

export default async function Reviews({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, name } = u;
  const sp = await searchParams;
  const Y = today().slice(0, 4);
  const rows = await q(`select r.period, r.quality, r.punctuality, r.teamwork, r.comment, round((r.quality + r.punctuality + r.teamwork) / 3.0, 1)::float avg, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en
    from reviews r join employees e on e.id = r.employee_id order by r.period desc, avg desc, e.code limit 200`);
  const [st] = await q(`select count(*)::int n, round(avg((quality + punctuality + teamwork) / 3.0), 2)::float avg from reviews where period like $1`, [Y + '%']);
  const periods = [`${Y}-H1`, `${Y}-H2`, `${Number(Y) - 1}-H2`, `${Number(Y) - 1}-H1`];
  const score = (id: string, label: string, def = 3) => <Field label={label} id={id} col="col-md-2"><select id={id} className="form-select" name={id} defaultValue={def}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>;
  return (
    <Shell u={u} path="/reviews" title={t('تقييم الأداء', 'Performance reviews')} sp={sp}>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t(`تقييمات ${Y}`, `Reviews in ${Y}`)}</span><b className="fs-4">{st.n}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('المتوسط (من ٥)', 'Average (of 5)')}</span><b className="fs-4"><span className="ltr">{st.avg ?? '—'}</span></b></div></div>
      </div>
      {u.can('add_review') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ تقييم جديد', '+ New review')}</summary>
        <form action={addReview} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('كود العامل', 'Worker code')} id="code" col="col-md-3"><input id="code" className="form-control ltr" name="code" required maxLength={20} /></Field>
          <Field label={t('الفترة', 'Period')} id="period" col="col-md-3"><select id="period" className="form-select ltr" name="period">{periods.map((p) => <option key={p} value={p}>{p}</option>)}</select></Field>
          {score('quality', t('جودة الشغل', 'Quality'))}{score('punctuality', t('الالتزام بالمواعيد', 'Punctuality'))}{score('teamwork', t('العمل مع الفريق', 'Teamwork'))}
          <Field label={t('تعليق', 'Comment')} id="comment" col="col-md-9"><input id="comment" className="form-control" name="comment" maxLength={300} /></Field>
          <div className="col-md-3"><button className="btn btn-primary w-100">{t('احفظ التقييم', 'Save review')}</button></div>
        </form>
        <p className="small text-secondary px-3 pb-3 m-0">{t('التقييم مبيتعدلش بعد الحفظ، وليه تقييم واحد للعامل في كل فترة.', 'A review cannot be edited after saving, and a worker has one review per period.')}</p>
      </details>}
      <section className="panel"><header><h2>{t('التقييمات', 'Reviews')}</h2></header>
        {rows.length === 0 ? <Empty text={t('مفيش تقييمات.', 'No reviews.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الفترة', 'Period')}</th><th>{t('العامل', 'Worker')}</th><th>{t('جودة', 'Quality')}</th><th>{t('مواعيد', 'Punctuality')}</th><th>{t('فريق', 'Teamwork')}</th><th>{t('المتوسط', 'Average')}</th><th>{t('تعليق', 'Comment')}</th></tr></thead><tbody>
          {rows.map((r, i) => <tr key={i}><td><span className="ltr">{r.period}</span></td><td><span className="ltr small text-secondary">{r.code}</span> {name(r)}</td><td className="num">{r.quality}</td><td className="num">{r.punctuality}</td><td className="num">{r.teamwork}</td>
            <td className="num"><span className={'tag ' + (r.avg >= 4.5 ? 'ok' : r.avg < 3 ? 'follow' : '')}><span className="ltr">{r.avg}</span></span></td><td>{r.comment}</td></tr>)}</tbody></table></div>}</section>
    </Shell>
  );
}
