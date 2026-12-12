import { approveDay, cancelRecord, editRecord, sendAttendance } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';
import Sheet from './sheet';

export default async function Attendance({ searchParams }) {
  const u = await requireUser(['hr', 'supervisor']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const sites = await q('select id, name_ar, name_en from sites order by id');
  const site = sites.find((s) => s.id === Number(sp.site)) ?? sites[0];
  const date = /^\d{4}-\d\d-\d\d$/.test(sp.date ?? '') && !Number.isNaN(Date.parse(sp.date)) && sp.date <= today() ? sp.date : today();
  const rows = await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, a.id rec, a.status, a.overtime::float ot, a.state, a.created_by = app_uid() mine,
    exists (select 1 from requests q where q.employee_id = e.id and q.kind = 'leave' and q.state = 'approved' and q.span @> $2::date) on_leave
    from employees e
    left join attendance a on a.employee_id = e.id and a.site_id = $1 and a.work_date = $2 and a.state <> 'cancelled'
    where a.id is not null or exists (select 1 from assignments s where s.employee_id = e.id and s.site_id = $1 and s.during @> $2::date)
    order by (a.id is null) desc, (a.status = 'absent') desc nulls last, a.overtime desc nulls last, e.code`, [site.id, date]);
  const fresh = rows.filter((r) => !r.rec && !r.on_leave), saved = rows.filter((r) => r.rec), away = rows.filter((r) => !r.rec && r.on_leave);
  const approvable = saved.filter((r) => r.state === 'submitted' && !r.mine).length;
  const hidden = <><input type="hidden" name="site" value={site.id} /><input type="hidden" name="date" value={date} /></>;
  const states = { submitted: ['text-bg-warning', t('بانتظار الاعتماد', 'Submitted')], approved: ['text-bg-success', t('معتمد', 'Approved')], rejected: ['text-bg-danger', t('مرفوض', 'Rejected')] };
  return (
    <Shell u={u} path="/attendance" title={t('حضور المواقع', 'Site attendance')} sp={sp}>
      <form className="row g-2 mb-3" method="get">
        <div className="col-sm-4"><select className="form-select" name="site" defaultValue={site.id} key={'s' + site.id}>{sites.map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select></div>
        <div className="col-sm-3"><input className="form-control" type="date" name="date" defaultValue={date} max={today()} key={date} /></div>
        <div className="col-auto"><button className="btn btn-outline-secondary">{t('اعرض', 'Show')}</button></div>
      </form>

      {fresh.length > 0 && <section className="panel has-sheet">
        <header><h2>{t(`لسه متسجلش: ${fresh.length} عامل`, `Not recorded yet: ${fresh.length}`)}</h2><span className="text-secondary small">{t('الكل حاضر ٧ لـ٤. اضغط على الصف للغياب، واكتب الإضافي.', 'Everyone is present 07–16. Tap a row for absent; type overtime.')}</span></header>
        <Sheet action={sendAttendance} hidden={{ site: site.id, date }}
          rows={fresh.map((r) => ({ id: r.id, code: r.code, name: name(r), job: name(r, 'job') }))}
          tx={{
            search: t('ابحث بالاسم أو الكود', 'Search by name or code'), filters: t('تصفية', 'Filter'),
            all: t('الكل', 'All'), absent: t('غايب', 'Absent'), overtime: t('إضافي', 'Overtime'), presentWord: t('حاضر', 'Present'),
            hint: t('اضغط على الصف كله لتغيير الغياب.', 'Tap anywhere on a row to toggle absent.'),
            noMatch: t('مفيش عامل بالاسم ده.', 'No worker matches.'),
            send: t('ابعت للاعتماد', 'Send for approval'), sending: t('بيتبعت…', 'Sending…'),
            confirmTitle: t('هتبعت:', 'You are sending:'), confirmSend: t('أكيد، ابعت', 'Yes, send'), back: t('رجوع', 'Back'),
            noAbsence: t('مفيش ولا غايب. متأكد إن الكل حاضر؟', 'No one is absent. Is everyone really present?'),
          }} />
      </section>}

      {away.length > 0 && <section className="panel">
        <header><h2>{t(`في إجازة معتمدة النهارده: ${away.length}`, `On approved leave: ${away.length}`)}</h2>
          <span className="text-secondary small">{t('مش محتاجين تسجيل حضور، ومينفعش يتسجلوا حاضرين.', 'No attendance needed; they cannot be recorded as present.')}</span></header>
        <p className="p-3 m-0">{away.map((r, i) => <span key={r.id}>{i > 0 && '، '}{name(r)} <span className="text-secondary small ltr">{r.code}</span></span>)}</p>
      </section>}

      {saved.length > 0 && <section className="panel">
        <header><h2>{t(`المتسجل: ${saved.length} — غياب ${saved.filter((r) => r.status === 'absent').length}`, `Recorded: ${saved.length} — absent ${saved.filter((r) => r.status === 'absent').length}`)}</h2>
          {me.role === 'hr' && approvable > 0 && <form action={approveDay}>{hidden}<button className="btn btn-primary btn-sm">{t(`اعتمد اليوم (${approvable})`, `Approve day (${approvable})`)}</button></form>}</header>
        <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('الحضور والإضافي', 'Attendance & overtime')}</th><th>{t('الحالة', 'State')}</th><th>{t('إلغاء', 'Cancel')}</th></tr></thead><tbody>
          {saved.map((r) => <tr key={r.rec}><td>{name(r)} <span className="text-secondary small ltr">{r.code}</span></td>
            <td>{r.state === 'approved'
              ? <span>{r.status === 'absent' ? t('غايب', 'Absent') : t('حاضر', 'Present')}{r.ot > 0 && ` + ${r.ot}`}</span>
              : <form action={editRecord} className="d-flex gap-1">{hidden}<input type="hidden" name="id" value={r.rec} />
                  <select className="form-select form-select-sm w-auto" name="status" defaultValue={r.status} key={r.status}><option value="present">{t('حاضر', 'Present')}</option><option value="absent">{t('غايب', 'Absent')}</option></select>
                  <input className="form-control form-control-sm" style={{ width: 75 }} type="number" name="overtime" min="0" max="6" step="0.5" defaultValue={r.ot} key={r.ot} aria-label={t('إضافي', 'Overtime')} />
                  <button className="btn btn-sm btn-outline-secondary">{t('عدّل', 'Save')}</button></form>}</td>
            <td><span className={'badge ' + states[r.state][0]}>{states[r.state][1]}</span></td>
            <td>{(r.state !== 'approved' || me.role === 'hr') && <form action={cancelRecord} className="d-flex gap-1">{hidden}<input type="hidden" name="id" value={r.rec} />
              {r.state === 'approved' && <input className="form-control form-control-sm" name="note" required placeholder={t('السبب', 'Reason')} />}
              <button className="btn btn-sm btn-outline-danger">{t('إلغاء', 'Cancel')}</button></form>}</td></tr>)}
        </tbody></table>
      </section>}
      {!rows.length && <div className="panel p-4 text-secondary">{t('مفيش عمال على الموقع ده في اليوم ده.', 'No workers on this site that day.')}</div>}
    </Shell>
  );
}
