import { addCandidate, hireCandidate, moveCandidate } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money } from '../field';

export default async function Hiring({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, name } = u;
  const sp = await searchParams;
  const rows = await q(`select c.id, c.name_ar, c.name_en, c.job_ar, c.job_en, c.source, c.expected_wage::float wage, c.note, c.stage, e.code from candidates c left join employees e on e.id = c.employee_id
    order by array_position(array['offer','interview','applied','hired','rejected'], c.stage), c.stage_at desc`);
  const sites = await q('select id, name_ar, name_en from sites order by id');
  const S: Record<string, string> = { applied: t('قدّم', 'Applied'), interview: t('مقابلة', 'Interview'), offer: t('عرض', 'Offer'), hired: t('اتعيّن', 'Hired'), rejected: t('مرفوض', 'Rejected') };
  const SRC: Record<string, string> = { referral: t('ترشيح', 'Referral'), walk_in: t('حضر بنفسه', 'Walk-in'), ad: t('إعلان', 'Advert'), other: t('أخرى', 'Other') };
  const count = (s: string) => rows.filter((r) => r.stage === s).length;
  return (
    <Shell u={u} path="/hiring" title={t('التوظيف', 'Hiring')} sp={sp}>
      <div className="row g-3 mb-3">{['applied', 'interview', 'offer', 'hired'].map((s) => <div className="col-6 col-lg-3" key={s}><div className="stat"><span className="small">{S[s]}</span><b className="fs-4">{count(s)}</b></div></div>)}</div>
      {u.can('add_candidate') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ مرشح جديد', '+ New candidate')}</summary>
        <form action={addCandidate} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('الاسم بالعربي', 'Name (Arabic)')} id="name_ar" col="col-md-4"><input id="name_ar" className="form-control" name="name_ar" required maxLength={120} /></Field>
          <Field label={t('الاسم بالإنجليزي (اختياري)', 'Name (English, optional)')} id="name_en" col="col-md-4"><input id="name_en" className="form-control ltr" name="name_en" maxLength={120} /></Field>
          <Field label={t('المصدر', 'Source')} id="source" col="col-md-4"><select id="source" className="form-select" name="source">{Object.entries(SRC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label={t('المهنة بالعربي', 'Job (Arabic)')} id="job_ar" col="col-md-4"><input id="job_ar" className="form-control" name="job_ar" required maxLength={120} /></Field>
          <Field label={t('المهنة بالإنجليزي (اختياري)', 'Job (English, optional)')} id="job_en" col="col-md-4"><input id="job_en" className="form-control ltr" name="job_en" maxLength={120} /></Field>
          <Field label={t('الأجر اليومي المتوقع', 'Expected daily wage')} id="wage" col="col-md-4"><input id="wage" className="form-control ltr" type="number" name="wage" min="1" max="2000" step="1" /></Field>
          <Field label={t('ملاحظة', 'Note')} id="note" col="col-md-8"><input id="note" className="form-control" name="note" maxLength={300} /></Field>
          <div className="col-md-4"><button className="btn btn-primary">{t('سجّل المرشح', 'Save candidate')}</button></div>
        </form>
        <p className="small text-secondary px-3 pb-3 m-0">{t('مفيش بيانات تواصل هنا، بس الاسم والمهنة والمصدر.', 'No contact details are kept here, only name, job and source.')}</p>
      </details>}
      <section className="panel"><header><h2>{t('المرشحين', 'Candidates')}</h2></header>
        {rows.length === 0 ? <Empty text={t('مفيش مرشحين.', 'No candidates.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('المرشح', 'Candidate')}</th><th>{t('المهنة', 'Job')}</th><th>{t('المصدر', 'Source')}</th><th>{t('الأجر المتوقع', 'Expected wage')}</th><th>{t('المرحلة', 'Stage')}</th><th>{t('الإجراء', 'Action')}</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td>{name(r)}{r.note && <div className="small text-secondary">{r.note}</div>}</td><td>{t(r.job_ar, r.job_en)}</td><td>{SRC[r.source]}</td><td className="num"><span className="ltr">{r.wage ? money(r.wage) : ''}</span></td>
            <td><span className={'tag ' + (r.stage === 'offer' ? 'follow' : r.stage === 'hired' ? 'ok' : r.stage === 'rejected' ? 'block' : '')}>{S[r.stage]}</span>{r.code && <span className="ltr small"> {r.code}</span>}</td>
            <td>{u.can('move_candidate') && (r.stage === 'applied' || r.stage === 'interview') && <div className="d-flex gap-1">
              <form action={moveCandidate}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="stage" value={r.stage === 'applied' ? 'interview' : 'offer'} /><button className="btn btn-sm btn-outline-secondary">{r.stage === 'applied' ? t('→ مقابلة', '→ Interview') : t('→ عرض', '→ Offer')}</button></form>
              <form action={moveCandidate}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="stage" value="rejected" /><button className="btn btn-sm btn-outline-secondary">{t('ارفض', 'Reject')}</button></form></div>}
              {u.can('hire_candidate') && r.stage === 'offer' && <details><summary className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>{t('عيّنه', 'Hire')}</summary>
                <form action={hireCandidate} className="row g-1 mt-1" style={{ minWidth: 260 }}><input type="hidden" name="id" value={r.id} />
                  <div className="col-6"><input className="form-control form-control-sm ltr" name="code" placeholder={t('كود جديد', 'New code')} required maxLength={20} aria-label={t('كود العامل', 'Worker code')} /></div>
                  <div className="col-6"><input className="form-control form-control-sm ltr" type="number" name="wage" min="1" max="2000" step="0.5" defaultValue={r.wage ?? ''} required aria-label={t('الأجر اليومي', 'Daily wage')} /></div>
                  <div className="col-6"><select className="form-select form-select-sm" name="site" aria-label={t('الموقع', 'Site')}><option value="">{t('من غير موقع', 'No site')}</option>{sites.map((s: any) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select></div>
                  <div className="col-6"><input className="form-control form-control-sm ltr" type="date" name="start" defaultValue={today()} required aria-label={t('تاريخ البداية', 'Start date')} /></div>
                  <div className="col-6"><select className="form-select form-select-sm" name="kind" aria-label={t('نوع العقد', 'Contract type')}><option value="open">{t('عقد مفتوح', 'Open contract')}</option><option value="fixed">{t('عقد محدد', 'Fixed contract')}</option></select></div>
                  <div className="col-6"><input className="form-control form-control-sm ltr" type="date" name="to" aria-label={t('نهاية العقد المحدد', 'Fixed contract end')} /></div>
                  <div className="col-12"><button className="btn btn-sm btn-primary w-100">{t('أكّد التعيين', 'Confirm hire')}</button></div></form></details>}
            </td></tr>)}
        </tbody></table></div>}</section>
    </Shell>
  );
}
