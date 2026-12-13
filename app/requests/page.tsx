import Link from 'next/link';
import { cancelRequest, decideRequest } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';

const STATES = ['all', 'pending', 'approved', 'rejected', 'cancelled'];

export default async function Requests({ searchParams }) {
  const u = await requireUser();
  const { q, t, name, me, lang } = u;
  const sp = await searchParams;
  const filter = STATES.includes(sp.s) ? sp.s : 'all';
  const rows = await q(`select r.id, r.kind, r.leave_type, r.from_date, r.to_date, r.days, r.amount::float amount, r.installments, r.reason, r.state, r.step, r.steps,
      r.created_at::date made, r.note, r.created_by = app_uid() mine,
      e.code, e.name_ar, e.name_en, cu.name_ar by_ar, cu.name_en by_en,
      (r.state = 'pending' and r.created_by is distinct from app_uid()
        and exists (select 1 from approval_steps s where s.request_id = r.id and s.step_no = r.step and s.role = app_role())
        and not exists (select 1 from approval_steps o where o.request_id = r.id and o.decided_by = app_uid())) my_turn,
      (select json_agg(json_build_object('n', s.step_no, 'role', s.role, 'state', s.state, 'by_ar', du.name_ar, 'by_en', du.name_en, 'note', s.note) order by s.step_no)
         from approval_steps s left join users du on du.id = s.decided_by where s.request_id = r.id) chain
    from requests r left join employees e on e.id = r.employee_id left join users cu on cu.id = r.created_by
    where ($1 = 'all' or r.state = $1)
    order by (r.state = 'pending') desc, r.created_at desc limit 60`, [filter]);
  const mine = rows.filter((r) => r.my_turn);
  const rest = rows.filter((r) => !r.my_turn);   // the ones waiting for me are shown once, at the top
  const kinds: Record<string, string> = { annual: t('إجازة سنوية', 'Annual leave'), sick: t('إجازة مرضية', 'Sick leave'), unpaid: t('إجازة بدون أجر', 'Unpaid leave') };
  const roles: Record<string, string> = { hr: t('الموارد البشرية', 'HR'), finance: t('المالية', 'Finance'), supervisor: t('المشرف', 'Foreman') };
  const stateTag: Record<string, [string, string]> = {
    pending: ['follow', t('بانتظار قرار', 'Waiting')], approved: ['ok', t('معتمد', 'Approved')],
    rejected: ['block', t('مرفوض', 'Rejected')], cancelled: ['', t('ملغي', 'Cancelled')],
  };
  const what = (r: any) => r.kind === 'advance'
    ? <>{t('سلفة', 'Advance')} <b className="ltr">{r.amount}</b> {t('ر.س على', 'SAR over')} <span className="ltr">{r.installments}</span> {t('قسط', 'instalment(s)')}</>
    : <>{kinds[r.leave_type]} · <span className="ltr">{r.from_date} → {r.to_date}</span> ({t(`${r.days} يوم`, `${r.days} days`)})</>;
  const chain = (r: any) => <ol className="chain" aria-label={t('مسار الموافقات', 'Approval chain')}>
    {(r.chain ?? []).map((s: any) => {
      const done = s.state === 'approved', no = s.state === 'rejected';
      const now = r.state === 'pending' && s.n === r.step;
      const mark = done ? '✓' : no ? '✕' : now ? '●' : '○';
      const word = done ? t('وافق', 'approved') : no ? t('رفض', 'rejected') : now ? t('الدور عليه', 'its turn') : r.state === 'pending' ? t('بعده', 'next') : t('لم يصل', 'not reached');
      return <li key={s.n} className={done ? 'done' : no ? 'no' : now ? 'now' : ''}>
        <span aria-hidden>{mark}</span> {roles[s.role]} <span className="small">— {word}{s.by_ar && ` (${lang === 'ar' ? s.by_ar : s.by_en})`}</span></li>;
    })}</ol>;
  const canNew = me.role !== 'finance';
  const card = (r: any, withActions: boolean) => (
    <li key={r.id} className="req">
      <div className="top"><b>{name(r)}</b> <span className="text-secondary small ltr">{r.code}</span>
        <span className={'tag ' + stateTag[r.state][0]}>{stateTag[r.state][1]}</span></div>
      <div>{what(r)}</div>
      {r.reason && <div className="small text-secondary">{t('السبب:', 'Reason:')} {r.reason}</div>}
      <div className="small text-secondary">{t('اتقدم بواسطة', 'Entered by')} {lang === 'ar' ? r.by_ar : r.by_en} · <span className="ltr">{r.made}</span></div>
      {r.note && <div className="small">{t('ملاحظة:', 'Note:')} {r.note}</div>}
      {chain(r)}
      <div><Link className="small" href={`/requests/${r.id}/form`}>{t('اطبع النموذج', 'Print the form')}</Link></div>
      {withActions && r.my_turn && <div className="acts">
        <form action={decideRequest}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="s" value={filter === 'all' ? '' : filter} /><input type="hidden" name="ok" value="1" />
          <button className="btn btn-sm btn-primary">{t('وافق', 'Approve')}</button></form>
        <form action={decideRequest} className="d-flex gap-1 flex-grow-1"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="s" value={filter === 'all' ? '' : filter} /><input type="hidden" name="ok" value="0" />
          <input className="form-control form-control-sm" name="note" required placeholder={t('سبب الرفض', 'Reason for rejecting')} aria-label={t('سبب الرفض', 'Reason for rejecting')} />
          <button className="btn btn-sm btn-outline-danger">{t('ارفض', 'Reject')}</button></form>
      </div>}
      {withActions && (r.state === 'pending' ? (r.mine || me.role === 'hr') : r.state === 'approved' && me.role === 'hr') && <form action={cancelRequest} className="acts">
        <input type="hidden" name="id" value={r.id} /><input type="hidden" name="s" value={filter === 'all' ? '' : filter} />
        {r.state === 'approved' && <input className="form-control form-control-sm" name="note" required placeholder={t('سبب الإلغاء', 'Reason for cancelling')} aria-label={t('سبب الإلغاء', 'Reason for cancelling')} />}
        <button className="btn btn-sm btn-outline-secondary">{t('إلغاء الطلب', 'Cancel request')}</button></form>}
    </li>
  );
  const tabs = [['all', t('الكل', 'All')], ['pending', t('بانتظار قرار', 'Waiting')], ['approved', t('معتمد', 'Approved')], ['rejected', t('مرفوض', 'Rejected')], ['cancelled', t('ملغي', 'Cancelled')]];
  return (
    <Shell u={u} path="/requests" title={t('الطلبات والموافقات', 'Requests & approvals')} sp={sp}>
      <div className="d-flex flex-wrap gap-2 mb-3 align-items-center">
        {canNew && <Link className="btn btn-primary" href="/requests/new">{t('طلب جديد (إجازة أو سلفة)', 'New request (leave or advance)')}</Link>}
        <nav className="tabs" aria-label={t('تصفية', 'Filter')}>
          {tabs.map(([k, label]) => <Link key={k} href={k === 'all' ? '/requests' : `/requests?s=${k}`} className={'tab' + (filter === k ? ' on' : '')}>{label}</Link>)}
        </nav>
      </div>
      <section className="panel" id="mine">
        <header><h2>{t(`محتاجة قرارك: ${mine.length}`, `Waiting for your decision: ${mine.length}`)}</h2>
          <span className="text-secondary small">{t('مش بتظهر هنا الطلبات اللي إنت دخلتها، ولا اللي مش دورك.', 'Requests you entered, or that are not your turn, are not listed here.')}</span></header>
        {mine.length === 0 ? <p className="p-3 m-0 text-secondary">{t('مفيش حاجة مستنية قرارك دلوقتي.', 'Nothing is waiting for you right now.')}</p>
          : <ul className="reqs">{mine.map((r) => card(r, true))}</ul>}
      </section>
      <section className="panel" id="all">
        <header><h2>{t(`باقي الطلبات (${rest.length})`, `Other requests (${rest.length})`)}</h2></header>
        {rest.length === 0 ? <p className="p-3 m-0 text-secondary">{t('مفيش طلبات بالشكل ده.', 'No requests match.')}</p>
          : <ul className="reqs">{rest.map((r) => card(r, true))}</ul>}
      </section>
    </Shell>
  );
}
