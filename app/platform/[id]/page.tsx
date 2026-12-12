import { addTenantCompany, extendTrial, setTenantPlan, setTenantStatus } from '../../../lib/actions';
import { requireOwner, today } from '../../../lib/app';
import { notFound } from 'next/navigation';
import Shell from '../../shell';

export default async function Tenant({ params, searchParams }) {
  const u = await requireOwner();
  const { q, t, name } = u;
  const id = Number((await params).id);
  const t0 = (await q('select * from owner_tenants()')).find((r) => r.id === id);
  if (!t0) notFound();
  const [plans, companies, log] = await Promise.all([q('select * from owner_plans()'), q('select * from owner_companies($1)', [id]), q('select * from owner_log($1)', [id])]);
  const limit = t0.max_users + t0.extra_users;
  const actions: any = { create_tenant: t('إنشاء العميل', 'Created'), set_status: t('تغيير الحالة', 'Status changed'), extend_trial: t('تمديد التجربة', 'Trial extended'), set_plan: t('تغيير الباقة', 'Plan changed'), add_company: t('إضافة شركة', 'Company added') };
  const sp = await searchParams;
  return (
    <Shell u={u} path="/platform" title={name(t0)} sp={sp}>
      {!t0.usable && <div className="ready no">{t('العميل ده مش قادر يدخل دلوقتي.', 'This customer cannot sign in right now.')} {t0.status === 'trial' ? t('التجربة انتهت.', 'The trial has ended.') : t('الحساب موقوف.', 'The account is suspended.')}</div>}
      <div className="row g-3">
        <div className="col-lg-6">
          <section className="panel"><header><h2>{t('الاشتراك', 'Subscription')}</h2></header>
            <table className="table"><tbody>
              <tr><th>{t('الحالة', 'Status')}</th><td>{t0.status === 'trial' ? t(`تجربة حتى ${t0.trial_ends}`, `Trial until ${t0.trial_ends}`) : t0.status === 'active' ? t('نشط', 'Active') : t('موقوف', 'Suspended')}</td></tr>
              <tr><th>{t('الباقة', 'Plan')}</th><td>{name(t0, 'plan')}</td></tr>
              <tr><th>{t('الشركات', 'Companies')}</th><td className="num"><span className="ltr">{t0.companies} / {t0.max_companies}</span></td></tr>
              <tr><th>{t('المستخدمون', 'Users')}</th><td className="num"><span className="ltr">{t0.users} / {limit}</span> {t0.extra_users > 0 && <span className="text-secondary small">({t(`منهم ${t0.extra_users} إضافي`, `${t0.extra_users} extra`)})</span>}</td></tr>
              <tr><th>{t('العمال المسجلون', 'Workers')}</th><td className="num">{t0.workers}</td></tr>
              <tr><th>{t('انضم في', 'Joined')}</th><td className="num"><span className="ltr">{t0.created_on}</span></td></tr>
            </tbody></table></section>
          <section className="panel"><header><h2>{t('الشركات', 'Companies')}</h2></header>
            <table className="table"><tbody>{companies.map((c) => <tr key={c.id}><td>{name(c)}</td></tr>)}</tbody></table>
            <form action={addTenantCompany} className="p-3 d-flex gap-2 flex-wrap border-top"><input type="hidden" name="tenant" value={id} />
              <input className="form-control w-auto" name="name_ar" placeholder={t('اسم الشركة (عربي)', 'Company (Arabic)')} required />
              <input className="form-control w-auto ltr" name="name_en" placeholder={t('إنجليزي', 'English')} required />
              <button className="btn btn-outline-secondary" disabled={t0.companies >= t0.max_companies}>{t('أضف شركة', 'Add company')}</button>
              {t0.companies >= t0.max_companies && <span className="text-secondary small align-self-center">{t('وصل للحد الأقصى للباقة.', 'Plan limit reached.')}</span>}</form></section>
        </div>
        <div className="col-lg-6">
          <section className="panel"><header><h2>{t('الباقة والمستخدمين الإضافيين', 'Plan and extra users')}</h2></header>
            <form action={setTenantPlan} className="p-3 d-flex gap-2 flex-wrap align-items-end"><input type="hidden" name="tenant" value={id} />
              <div><label className="form-label small">{t('الباقة', 'Plan')}</label><select className="form-select" name="plan" defaultValue={t0.plan_id}>{plans.map((p) => <option key={p.id} value={p.id}>{name(p)}</option>)}</select></div>
              <div><label className="form-label small">{t('مستخدمون إضافيون', 'Extra users')}</label><input className="form-control" style={{ width: 110 }} type="number" name="extra" min="0" defaultValue={t0.extra_users} /></div>
              <button className="btn btn-primary">{t('احفظ', 'Save')}</button></form></section>
          <section className="panel"><header><h2>{t('التجربة والإيقاف', 'Trial and suspension')}</h2></header>
            <div className="p-3 d-flex gap-2 flex-wrap align-items-end">
              <form action={extendTrial} className="d-flex gap-2 align-items-end"><input type="hidden" name="tenant" value={id} />
                <div><label className="form-label small">{t('مدّد التجربة (أيام)', 'Extend trial (days)')}</label><input className="form-control" style={{ width: 100 }} type="number" name="days" min="1" max="90" defaultValue={14} /></div>
                <button className="btn btn-outline-secondary">{t('مدّد', 'Extend')}</button></form>
              {t0.status !== 'active' && <form action={setTenantStatus}><input type="hidden" name="tenant" value={id} /><input type="hidden" name="status" value="active" /><button className="btn btn-primary">{t('فعّل الاشتراك', 'Activate')}</button></form>}
              {t0.status !== 'suspended' && <form action={setTenantStatus}><input type="hidden" name="tenant" value={id} /><input type="hidden" name="status" value="suspended" /><button className="btn btn-outline-danger">{t('أوقف الحساب', 'Suspend')}</button></form>}
            </div></section>
          <section className="panel"><header><h2>{t('سجل العمليات', 'Activity')}</h2></header>
            <table className="table"><tbody>{log.map((l, i) => <tr key={i}><td className="num"><span className="ltr">{new Date(l.at).toISOString().slice(0, 16).replace('T', ' ')}</span></td><td>{actions[l.action] ?? l.action}</td></tr>)}
              {!log.length && <tr><td className="text-secondary">{t('مفيش عمليات لسه.', 'No actions yet.')}</td></tr>}</tbody></table></section>
        </div>
      </div>
    </Shell>
  );
}
