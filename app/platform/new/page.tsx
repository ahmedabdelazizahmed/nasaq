import { createTenant } from '../../../lib/actions';
import { requireOwner } from '../../../lib/app';
import Shell from '../../shell';

export default async function NewTenant({ searchParams }) {
  const u = await requireOwner();
  const { q, t, name } = u;
  const plans = await q('select * from owner_plans()');
  return (
    <Shell u={u} path="/platform/new" title={t('عميل جديد', 'New customer')} sp={await searchParams}>
      <section className="panel"><header><h2>{t('بيانات العميل وأول مدير موارد بشرية', 'Customer and its first HR manager')}</h2></header>
        <form action={createTenant} className="p-3 row g-3">
          <div className="col-md-6"><label className="form-label">{t('اسم العميل (عربي)', 'Customer name (Arabic)')}</label><input className="form-control" name="name_ar" required /></div>
          <div className="col-md-6"><label className="form-label">{t('اسم العميل (إنجليزي)', 'Customer name (English)')}</label><input className="form-control ltr w-100" name="name_en" required /></div>
          <div className="col-md-6"><label className="form-label">{t('أول شركة (عربي)', 'First company (Arabic)')}</label><input className="form-control" name="company_ar" required /></div>
          <div className="col-md-6"><label className="form-label">{t('أول شركة (إنجليزي)', 'First company (English)')}</label><input className="form-control ltr w-100" name="company_en" required /></div>
          <div className="col-md-4"><label className="form-label">{t('اسم مدير الموارد البشرية (عربي)', 'HR manager (Arabic)')}</label><input className="form-control" name="admin_ar" required /></div>
          <div className="col-md-4"><label className="form-label">{t('اسمه (إنجليزي)', 'HR manager (English)')}</label><input className="form-control ltr w-100" name="admin_en" required /></div>
          <div className="col-md-4"><label className="form-label">{t('بريده', 'Email')}</label><input className="form-control ltr w-100" name="email" type="email" required /></div>
          <div className="col-md-4"><label className="form-label">{t('كلمة سر مؤقتة (٨ حروف على الأقل)', 'Temporary password (min 8)')}</label><input className="form-control ltr w-100" name="password" type="text" minLength={8} required autoComplete="off" /></div>
          <div className="col-md-4"><label className="form-label">{t('الباقة', 'Plan')}</label>
            <select className="form-select" name="plan" defaultValue={2}>{plans.map((p) => <option key={p.id} value={p.id}>{name(p)} — {p.max_companies} {t('شركة', 'co.')} / {p.max_users} {t('مستخدم', 'users')}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label">{t('أيام التجربة (٠ = اشتراك فوري)', 'Trial days (0 = start active)')}</label><input className="form-control" name="trial" type="number" min="0" max="90" defaultValue={14} /></div>
          <div className="col-12"><button className="btn btn-primary">{t('أنشئ العميل', 'Create customer')}</button> <span className="text-secondary small">{t('الدفع محاكاة في النسخة التدريبية.', 'Billing is simulated in this training demo.')}</span></div>
        </form></section>
    </Shell>
  );
}
