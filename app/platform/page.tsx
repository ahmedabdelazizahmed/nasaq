import Link from 'next/link';
import { requireOwner, today } from '../../lib/app';
import Shell from '../shell';

const label = (t: any, s: string) => ({ trial: t('تجربة', 'Trial'), active: t('نشط', 'Active'), suspended: t('موقوف', 'Suspended') } as any)[s];

export default async function Platform({ searchParams }) {
  const u = await requireOwner();
  const { q, t, name } = u;
  const rows = await q('select * from owner_tenants()');
  const days = (d: string) => Math.ceil((Date.parse(d) - Date.parse(today())) / 864e5);
  const money = (r: any) => (r.status === 'active' ? Number(r.price_month) + r.extra_users * Number(r.price_extra_user) : 0);
  const mrr = rows.reduce((n, r) => n + money(r), 0);
  const ending = rows.filter((r) => r.status === 'trial' && days(r.trial_ends) <= 7).length;
  const stats = [
    [rows.length, t('عملاء', 'Customers'), 'var(--accent)'],
    [rows.filter((r) => r.status === 'active').length, t('اشتراك نشط', 'Active'), 'var(--ok)'],
    [rows.filter((r) => r.status === 'trial').length, t('في فترة تجربة', 'On trial'), 'var(--warn)'],
    [ending, t('تجربة تنتهي خلال ٧ أيام', 'Trials ending in 7 days'), 'var(--bad)'],
    [rows.filter((r) => r.status === 'suspended').length, t('موقوف', 'Suspended'), 'var(--bad)'],
  ];
  return (
    <Shell u={u} path="/platform" title={t('إدارة المنصة', 'Platform admin')} sp={await searchParams}>
      <div className="row g-3 mb-4">
        {stats.map(([n, l, c], i) => <div className="col-6 col-xl" key={i}><div className="stat" style={{ ['--c' as any]: c }}><b className="num">{n}</b>{l}</div></div>)}
      </div>
      <section className="panel"><header><h2>{t('العملاء', 'Customers')}</h2>
        <span className="text-secondary small">{t('الإيراد الشهري من الاشتراكات النشطة (محاكاة، مفيش دفع حقيقي):', 'Monthly revenue from active plans (simulated, no real payments):')} <b className="num">{mrr.toLocaleString('en-US')}</b> {t('ر.س', 'SAR')}</span>
        <Link className="btn btn-primary btn-sm" href="/platform/new">{t('عميل جديد', 'New customer')}</Link></header>
        <table className="table"><thead><tr><th>{t('العميل', 'Customer')}</th><th>{t('الباقة', 'Plan')}</th><th>{t('الحالة', 'Status')}</th><th>{t('الشركات', 'Companies')}</th><th>{t('المستخدمون', 'Users')}</th><th>{t('العمال', 'Workers')}</th><th /></tr></thead><tbody>
          {rows.map((r) => {
            const limit = r.max_users + r.extra_users, full = r.users >= limit;
            return <tr key={r.id}><td className="fw-semibold">{name(r)}</td><td>{name(r, 'plan')}</td>
              <td>{r.status === 'trial'
                ? <span className={'tag ' + (days(r.trial_ends) < 0 ? 'block' : days(r.trial_ends) <= 7 ? 'follow' : '')}>{label(t, 'trial')} — {days(r.trial_ends) < 0 ? t('انتهت', 'ended') : t(`باقي ${days(r.trial_ends)} يوم`, `${days(r.trial_ends)}d left`)}</span>
                : r.status === 'suspended' ? <span className="tag block">{label(t, 'suspended')}</span> : <span className="tag ok">{label(t, 'active')}</span>}</td>
              <td className="num"><span className="ltr">{r.companies} / {r.max_companies}</span></td>
              <td className="num"><span className="ltr">{r.users} / {limit}</span> {full && <span className="tag follow">{t('ممتلئ', 'full')}</span>}</td>
              <td className="num">{r.workers}</td>
              <td className="text-end"><Link className="btn btn-sm btn-outline-secondary" href={`/platform/${r.id}`}>{t('إدارة', 'Manage')}</Link></td></tr>;
          })}
        </tbody></table></section>
    </Shell>
  );
}
