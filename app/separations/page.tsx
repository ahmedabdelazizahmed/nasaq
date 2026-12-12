import { cancelSeparation, completeSeparation, decideSeparation, requestSeparation } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money } from '../field';
import { ltr } from '../../lib/reports.mjs';

export default async function Separations({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows = await q(`select x.id, x.kind, x.state, to_char(x.notice_on, 'YYYY-MM-DD') notice, to_char(x.last_day, 'YYYY-MM-DD') last_day, (x.last_day <= current_date) due, x.reason, x.decision_note,
      x.eos::float eos, x.advances_due::float adv, x.years::float years, e.code, e.name_ar, e.name_en
    from separations x join employees e on e.id = x.employee_id order by array_position(array['requested','approved','completed','rejected','cancelled'], x.state), x.last_day desc limit 100`);
  const K: Record<string, string> = { resignation: t('استقالة', 'Resignation'), termination: t('إنهاء من الشركة', 'Termination'), contract_end: t('انتهاء عقد', 'Contract end') };
  const S: Record<string, [string, string]> = { requested: ['follow', t('مستني اعتماد المالية', 'Waiting for finance')], approved: ['ok', t('معتمد', 'Approved')], completed: ['', t('اتقفل', 'Closed')], rejected: ['block', t('مرفوض', 'Rejected')], cancelled: ['', t('ملغي', 'Cancelled')] };
  return (
    <Shell u={u} path="/separations" title={t('إنهاء الخدمة', 'Leaving')} sp={sp}>
      <p className="text-secondary small">{t('شؤون العاملين بتسجّل الطلب، والمالية بتعتمد وبيتحسب تقدير المستحقات وقتها، وبعد آخر يوم عمل شؤون العاملين بتقفل ملف العامل (الموقع والسكن والعقد والمركبة والطلبات المفتوحة).', 'HR records the request, finance approves and the settlement estimate is taken then; after the last working day HR closes the worker (site, bed, contract, vehicle and open requests).')}</p>
      <div className="alert alert-warning small">{t('المستحقات هنا تقدير تجريبي على طريقة نظام العمل السعودي (نص شهر عن كل سنة من أول ٥ سنين، وشهر عن كل سنة بعدها، وتخفيض للاستقالة قبل ١٠ سنين). الأجر الأساسي محسوب ٣٠ يوم × الأجر اليومي. ده مش استشارة قانونية.', 'The settlement here is a demo estimate in the style of the Saudi labor law (half a month per year for the first 5 years, a month per year after, reduced for resignation before 10 years). The basic wage is taken as 30 daily wages. This is not legal advice.')}</div>
      {me.role === 'hr' && u.can('request_separation') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ طلب إنهاء خدمة', '+ New leaving request')}</summary>
        <form action={requestSeparation} className="row g-2 p-3 border-top align-items-end">
          <Field label={t('كود العامل', 'Worker code')} id="code" col="col-md-3"><input id="code" className="form-control ltr" name="code" required maxLength={20} /></Field>
          <Field label={t('النوع', 'Type')} id="kind" col="col-md-3"><select id="kind" className="form-select" name="kind">{Object.entries(K).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label={t('تاريخ الإخطار', 'Notice date')} id="notice" col="col-md-3"><input id="notice" className="form-control ltr" type="date" name="notice" defaultValue={today()} required /></Field>
          <Field label={t('آخر يوم عمل', 'Last working day')} id="last" col="col-md-3"><input id="last" className="form-control ltr" type="date" name="last" required /></Field>
          <Field label={t('السبب', 'Reason')} id="reason" col="col-md-9"><input id="reason" className="form-control" name="reason" maxLength={300} /></Field>
          <div className="col-md-3"><button className="btn btn-primary w-100">{t('ابعت للمالية', 'Send to finance')}</button></div>
        </form></details>}
      <section className="panel"><header><h2>{t('الطلبات', 'Requests')}</h2></header>
        {rows.length === 0 ? <Empty text={t('مفيش طلبات.', 'No requests.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('النوع', 'Type')}</th><th>{t('آخر يوم', 'Last day')}</th><th>{t('الحالة', 'State')}</th><th>{t('مستحقات تقديرية', 'Settlement estimate')}</th><th>{t('الإجراء', 'Action')}</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}>
            <td><span className="ltr small text-secondary">{r.code}</span> {name(r)}{r.reason && <div className="small text-secondary">{r.reason}</div>}</td><td>{K[r.kind]}</td><td className="num"><span className="ltr">{ltr(r.last_day)}</span></td>
            <td><span className={'tag ' + S[r.state][0]}>{S[r.state][1]}</span>{r.decision_note && <div className="small text-secondary">{r.decision_note}</div>}</td>
            <td>{r.eos != null ? <div className="small"><div>{t('مدة الخدمة', 'Service')}: <span className="ltr">{r.years}</span> {t('سنة', 'yrs')}</div><div>{t('المستحقات', 'Settlement')}: <span className="ltr">{money(r.eos)}</span></div><div>{t('سلف باقية', 'Advances left')}: <span className="ltr">{money(r.adv)}</span></div><b>{t('الصافي', 'Net')}: <span className="ltr">{money(r.eos - r.adv)}</span></b></div> : ''}</td>
            <td>
              {me.role === 'finance' && u.can('decide_separation') && r.state === 'requested' && <div className="d-flex flex-wrap gap-1">
                <form action={decideSeparation}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="ok" value="1" /><button className="btn btn-sm btn-primary">{t('اعتمد', 'Approve')}</button></form>
                <form action={decideSeparation} className="d-flex gap-1"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="ok" value="0" /><input className="form-control form-control-sm" style={{ maxWidth: 110 }} name="note" placeholder={t('سبب الرفض', 'Reason')} required minLength={3} maxLength={200} aria-label={t('سبب الرفض', 'Rejection reason')} /><button className="btn btn-sm btn-outline-secondary">{t('ارفض', 'Reject')}</button></form></div>}
              {me.role === 'hr' && u.can('complete_separation') && r.state === 'approved' && (r.due ? <form action={completeSeparation}><input type="hidden" name="id" value={r.id} /><button className="btn btn-sm btn-primary">{t('اقفل ملف العامل', 'Close the worker')}</button></form> : <span className="small text-secondary">{t('مستني آخر يوم عمل', 'Waiting for the last day')}</span>)}
              {me.role === 'hr' && u.can('cancel_separation') && (r.state === 'requested' || r.state === 'approved') && <form action={cancelSeparation} className="mt-1"><input type="hidden" name="id" value={r.id} /><button className="btn btn-sm btn-outline-secondary">{t('إلغاء الطلب', 'Cancel')}</button></form>}
            </td></tr>)}
        </tbody></table></div>}</section>
    </Shell>
  );
}
