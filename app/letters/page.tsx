import { addLetter, setLetterState } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field } from '../field';
import { ltr } from '../../lib/reports.mjs';

export default async function Letters({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const only = sp.show === 'open' ? 'open' : sp.show === 'done' ? 'done' : '';
  const rows = await q(`select l.id, l.ref, l.direction, to_char(l.letter_date, 'YYYY-MM-DD') d, l.party, l.subject, l.note, l.state, (current_date - l.letter_date) age, p.code p_code, p.name_ar p_ar, p.name_en p_en
    from letters l left join projects p on p.id = l.project_id where ($1 = '' or l.state = $1) order by l.letter_date desc, l.id desc limit 200`, [only]);
  const [c] = await q(`select count(*) filter (where state = 'open')::int open, count(*) filter (where state = 'open' and letter_date < current_date - 14)::int old, count(*)::int total from letters`);
  const projects = me.role === 'hr' ? await q(`select id, code, name_ar, name_en from projects order by code`) : [];
  return (
    <Shell u={u} path="/letters" title={t('المراسلات', 'Letters')} sp={sp}>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('كل الخطابات', 'All letters')}</span><b className="fs-4">{c.total}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('مفتوحة', 'Open')}</span><b className="fs-4">{c.open}</b></div></div>
        <div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('مفتوحة من أكتر من ١٤ يوم', 'Open for over 14 days')}</span><b className="fs-4">{c.old}</b></div></div>
      </div>
      {me.role === 'hr' && u.can('add_letter') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ خطاب جديد', '+ New letter')}</summary>
        <form action={addLetter} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('النوع', 'Direction')} id="direction" col="col-md-2"><select id="direction" className="form-select" name="direction"><option value="in">{t('وارد', 'Incoming')}</option><option value="out">{t('صادر', 'Outgoing')}</option></select></Field>
          <Field label={t('التاريخ', 'Date')} id="date" col="col-md-2"><input id="date" className="form-control ltr" type="date" name="date" defaultValue={today()} required /></Field>
          <Field label={t('الجهة', 'Party')} id="party" col="col-md-4"><input id="party" className="form-control" name="party" required minLength={2} maxLength={120} /></Field>
          <Field label={t('المشروع (اختياري)', 'Project (optional)')} id="project" col="col-md-4"><select id="project" className="form-select" name="project"><option value="">—</option>{projects.map((p: any) => <option key={p.id} value={p.id}>{p.code} {name(p)}</option>)}</select></Field>
          <Field label={t('الموضوع', 'Subject')} id="subject" col="col-md-8"><input id="subject" className="form-control" name="subject" required minLength={2} maxLength={200} /></Field>
          <Field label={t('ملاحظة', 'Note')} id="note" col="col-md-4"><input id="note" className="form-control" name="note" maxLength={500} /></Field>
          <div className="col-12"><button className="btn btn-primary">{t('سجّل الخطاب', 'Record letter')}</button> <span className="small text-secondary">{t('الرقم بيتولّد لوحده (مثلًا IN-2026-0007).', 'The number is generated for you (for example IN-2026-0007).')}</span></div>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t('الخطابات', 'Letters')}</h2>
          <span className="small d-flex gap-2"><a href="/letters">{t('الكل', 'All')}</a><a href="/letters?show=open">{t('المفتوحة', 'Open')}</a><a href="/letters?show=done">{t('المنتهية', 'Done')}</a></span></header>
        {rows.length === 0 ? <Empty text={t('مفيش خطابات.', 'No letters.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الرقم', 'Ref')}</th><th>{t('التاريخ', 'Date')}</th><th>{t('الجهة والموضوع', 'Party and subject')}</th><th>{t('المشروع', 'Project')}</th><th>{t('الحالة', 'State')}</th>{me.role === 'hr' && <th />}</tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td><span className="ltr">{r.ref}</span> <span className={'tag ' + (r.direction === 'in' ? '' : 'ok')}>{r.direction === 'in' ? t('وارد', 'In') : t('صادر', 'Out')}</span></td>
            <td className="num"><span className="ltr">{ltr(r.d)}</span></td><td><b>{r.party}</b><div>{r.subject}</div>{r.note && <div className="small text-secondary">{r.note}</div>}</td>
            <td>{r.p_code ? <><span className="ltr small">{r.p_code}</span> {t(r.p_ar, r.p_en)}</> : ''}</td>
            <td>{r.state === 'open' ? <span className={'tag ' + (r.age > 14 ? 'follow' : '')}>{t('مفتوح', 'Open')}{r.age > 14 ? ' · ' + t(`${r.age} يوم`, `${r.age} d`) : ''}</span> : <span className="tag ok">{t('منتهي', 'Done')}</span>}</td>
            {me.role === 'hr' && u.can('set_letter_state') && <td><form action={setLetterState}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="state" value={r.state === 'open' ? 'done' : 'open'} /><button className="btn btn-sm btn-outline-secondary">{r.state === 'open' ? t('اقفله', 'Mark done') : t('افتحه تاني', 'Reopen')}</button></form></td>}</tr>)}
        </tbody></table></div>}</section>
    </Shell>
  );
}
