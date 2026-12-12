import { addUser, setUserActive } from '../../lib/actions';
import { requireUser, today } from '../../lib/app';
import Shell from '../shell';

export default async function Users({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, name } = u;
  const [plan] = await q('select * from my_plan()');
  const users = await q('select * from hr_users()');
  const sites = await q('select id, name_ar, name_en from sites order by id');
  const limit = plan.max_users + plan.extra_users, full = plan.used_users >= limit;
  const left = plan.status === 'trial' ? Math.ceil((Date.parse(plan.trial_ends) - Date.parse(today())) / 864e5) : null;
  const roles: any = { hr: t('موارد بشرية', 'HR'), supervisor: t('مشرف موقع', 'Site foreman'), finance: t('مالية', 'Finance') };
  return (
    <Shell u={u} path="/users" title={t('المستخدمون', 'Users')} sp={await searchParams}>
      <div className={'ready ' + (full ? 'no' : 'ok')}>
        <b>{t('باقة', 'Plan')} {name(plan, 'plan')}</b> — {t('المستخدمون', 'Users')}: <b className="num ltr">{plan.used_users} / {limit}</b>
        {full ? ' — ' + t('وصلت للحد الأقصى، عطّل مستخدم أو اطلب مستخدمين إضافيين من إدارة المنصة.', 'limit reached: disable a user or ask the platform admin for extra users.') : ''}
        {left !== null && <> · {t(`التجربة تنتهي بعد ${left} يوم`, `trial ends in ${left} days`)}</>}
      </div>
      <section className="panel"><header><h2>{t('مستخدمو الشركة', 'Company users')}</h2></header>
        <table className="table"><thead><tr><th>{t('الاسم', 'Name')}</th><th>{t('البريد', 'Email')}</th><th>{t('الدور', 'Role')}</th><th>{t('الحالة', 'State')}</th><th /></tr></thead><tbody>
          {users.map((r) => <tr key={r.id}><td>{name(r)}</td><td><span className="ltr">{r.email}</span></td>
            <td>{roles[r.role]}{r.site_id && ' — ' + (sites.find((s) => s.id === r.site_id) ? name(sites.find((s) => s.id === r.site_id)) : '')}</td>
            <td>{r.active ? <span className="tag ok">{t('شغال', 'Active')}</span> : <span className="tag block">{t('معطّل', 'Disabled')}</span>}</td>
            <td className="text-end"><form action={setUserActive}><input type="hidden" name="user" value={r.id} /><input type="hidden" name="active" value={r.active ? '0' : '1'} />
              <button className={'btn btn-sm ' + (r.active ? 'btn-outline-danger' : 'btn-outline-secondary')}>{r.active ? t('عطّل', 'Disable') : t('فعّل', 'Enable')}</button></form></td></tr>)}
        </tbody></table></section>
      <section className="panel"><header><h2>{t('مستخدم جديد', 'New user')}</h2></header>
        <form action={addUser} className="p-3 row g-3">
          <div className="col-md-4"><label className="form-label">{t('الاسم (عربي)', 'Name (Arabic)')}</label><input className="form-control" name="name_ar" required /></div>
          <div className="col-md-4"><label className="form-label">{t('الاسم (إنجليزي)', 'Name (English)')}</label><input className="form-control ltr w-100" name="name_en" /></div>
          <div className="col-md-4"><label className="form-label">{t('البريد', 'Email')}</label><input className="form-control ltr w-100" name="email" type="email" required /></div>
          <div className="col-md-4"><label className="form-label">{t('كلمة سر مؤقتة (٨ حروف على الأقل)', 'Temporary password (min 8)')}</label><input className="form-control ltr w-100" name="password" minLength={8} required autoComplete="off" /></div>
          <div className="col-md-4"><label className="form-label">{t('الدور', 'Role')}</label><select className="form-select" name="role"><option value="supervisor">{roles.supervisor}</option><option value="finance">{roles.finance}</option><option value="hr">{roles.hr}</option></select></div>
          <div className="col-md-4"><label className="form-label">{t('الموقع (للمشرف)', 'Site (foreman)')}</label><select className="form-select" name="site">{sites.map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}</select></div>
          <div className="col-12"><button className="btn btn-primary" disabled={full}>{t('أضف المستخدم', 'Add user')}</button> {full && <span className="text-secondary small">{t('الإضافة متوقفة: الباقة ممتلئة.', 'Adding is off: the plan is full.')}</span>}</div>
        </form></section>
    </Shell>
  );
}
