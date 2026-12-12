import { approveDay, cancelRecord, editRecord, sendAttendance } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';

export default async function Attendance({ searchParams }) {
  const u = await requireUser(['hr', 'supervisor']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const sites = await q('select id, name_ar, name_en from sites order by id');
  const site = sites.find((s) => s.id === Number(sp.site)) ?? sites[0];
  const date = /^\d{4}-\d\d-\d\d$/.test(sp.date ?? '') && !Number.isNaN(Date.parse(sp.date)) && sp.date <= today() ? sp.date : today();
  const rows = await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en, a.id rec, a.status, a.overtime::float ot, a.state, a.created_by = app_uid() mine
    from employees e
    left join attendance a on a.employee_id = e.id and a.site_id = $1 and a.work_date = $2 and a.state <> 'cancelled'
    where a.id is not null or exists (select 1 from assignments s where s.employee_id = e.id and s.site_id = $1 and s.during @> $2::date)
    order by (a.id is null) desc, (a.status = 'absent') desc nulls last, a.overtime desc nulls last, e.code`, [site.id, date]);
  const fresh = rows.filter((r) => !r.rec), saved = rows.filter((r) => r.rec);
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

      {fresh.length > 0 && <section className="panel">
        <header><h2>{t(`لسه متسجلش: ${fresh.length} عامل`, `Not recorded yet: ${fresh.length}`)}</h2><span className="text-secondary small">{t('الكل حاضر ٧ لـ٤. علّم الغايب والإضافي بس.', 'Everyone is present 07–16. Mark only absences and overtime.')}</span></header>
        <form action={sendAttendance}>{hidden}
          <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('المهنة', 'Trade')}</th><th>{t('غايب', 'Absent')}</th><th>{t('ساعات إضافي', 'Overtime h')}</th></tr></thead><tbody>
            {fresh.map((r) => <tr key={r.id}><td>{name(r)} <span className="text-secondary small" dir="ltr">{r.code}</span><input type="hidden" name="emp" value={r.id} /></td><td>{name(r, 'job')}</td>
              <td><input className="form-check-input" type="checkbox" name={'absent_' + r.id} aria-label={t('غايب', 'Absent') + ' ' + name(r)} /></td>
              <td style={{ width: 130 }}><input className="form-control form-control-sm" type="number" name={'ot_' + r.id} min="0" max="6" step="0.5" placeholder="0" /></td></tr>)}
          </tbody></table>
          <div className="p-3 border-top"><button className="btn btn-primary">{t('ابعت للاعتماد', 'Send for approval')}</button></div>
        </form>
      </section>}

      {saved.length > 0 && <section className="panel">
        <header><h2>{t(`المتسجل: ${saved.length} — غياب ${saved.filter((r) => r.status === 'absent').length}`, `Recorded: ${saved.length} — absent ${saved.filter((r) => r.status === 'absent').length}`)}</h2>
          {me.role === 'hr' && approvable > 0 && <form action={approveDay}>{hidden}<button className="btn btn-primary btn-sm">{t(`اعتمد اليوم (${approvable})`, `Approve day (${approvable})`)}</button></form>}</header>
        <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('الحضور والإضافي', 'Attendance & overtime')}</th><th>{t('الحالة', 'State')}</th><th>{t('إلغاء', 'Cancel')}</th></tr></thead><tbody>
          {saved.map((r) => <tr key={r.rec}><td>{name(r)} <span className="text-secondary small" dir="ltr">{r.code}</span></td>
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
