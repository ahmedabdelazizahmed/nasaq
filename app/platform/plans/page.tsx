import { updatePlan } from '../../../lib/actions';
import { requireOwner } from '../../../lib/app';
import Shell from '../../shell';

export default async function Plans({ searchParams }) {
  const u = await requireOwner();
  const { q, t, name } = u;
  const plans = await q('select * from owner_plans()');
  return (
    <Shell u={u} path="/platform/plans" title={t('الباقات', 'Plans')} sp={await searchParams}>
      <section className="panel"><header><h2>{t('حدود الباقات وأسعارها', 'Plan limits and prices')}</h2><span className="text-secondary small">{t('الأسعار للعرض فقط. مفيش بوابة دفع.', 'Prices are for display. There is no payment gateway.')}</span></header>
        <table className="table"><thead><tr><th>{t('الباقة', 'Plan')}</th><th>{t('الشركات', 'Companies')}</th><th>{t('المستخدمون', 'Users')}</th><th>{t('السعر الشهري', 'Monthly price')}</th><th>{t('سعر المستخدم الإضافي', 'Extra user')}</th><th /></tr></thead><tbody>
          {plans.map((p) => <tr key={p.id}><td className="fw-semibold">{name(p)}</td>
            <td colSpan={5}><form action={updatePlan} className="d-flex gap-2 align-items-center flex-wrap"><input type="hidden" name="plan" value={p.id} />
              <input className="form-control form-control-sm" style={{ width: 80 }} type="number" name="companies" min="1" defaultValue={p.max_companies} aria-label={t('الشركات', 'Companies')} />
              <input className="form-control form-control-sm" style={{ width: 90 }} type="number" name="users" min="1" defaultValue={p.max_users} aria-label={t('المستخدمون', 'Users')} />
              <input className="form-control form-control-sm" style={{ width: 110 }} type="number" step="0.01" min="0" name="price" defaultValue={p.price_month} aria-label={t('السعر', 'Price')} />
              <input className="form-control form-control-sm" style={{ width: 110 }} type="number" step="0.01" min="0" name="extra_price" defaultValue={p.price_extra_user} aria-label={t('سعر الإضافي', 'Extra price')} />
              <button className="btn btn-sm btn-outline-secondary">{t('احفظ', 'Save')}</button></form></td></tr>)}
        </tbody></table></section>
    </Shell>
  );
}
