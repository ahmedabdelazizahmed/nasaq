import Link from 'next/link';
import { logout, toggleLang } from '../lib/actions';
import { message, successFor, today } from '../lib/app';

export default async function Shell({ u, path, title, children, sp }: any) {
  const { me, t, name, lang } = u;
  const alertCount = me.role === 'hr' || me.role === 'finance' ? (await u.q(`select count(*)::int n from alert_list() where severity in ('block','follow')`))[0].n : 0;
  const links = me.role === 'owner' ? [
    ['/platform', t('العملاء', 'Customers')],
    ['/platform/new', t('عميل جديد', 'New customer')],
    ['/platform/plans', t('الباقات', 'Plans')],
  ] : [
    me.role === 'hr' && ['/', t('تقفيل الشهر', 'Month close')],
    me.role !== 'finance' && ['/attendance', t('حضور المواقع', 'Site attendance')],
    ['/requests', t('الطلبات والموافقات', 'Requests & approvals')],
    me.role === 'hr' && ['/employees', t('العمال والتوزيع', 'Workers & sites')],
    me.role !== 'supervisor' && ['/departments', t('الأقسام والهيكل', 'Departments')],
    me.role === 'hr' && ['/users', t('المستخدمون', 'Users')],
    me.role !== 'supervisor' && ['/payroll', t('كشوف المرتبات', 'Payroll')],
    me.role !== 'supervisor' && ['/projects', t('المشاريع والتكلفة', 'Projects & cost')],
    me.role === 'hr' && ['/hiring', t('التوظيف', 'Hiring')],
    me.role !== 'supervisor' && ['/contracts', t('العقود', 'Contracts')],
    me.role !== 'supervisor' && ['/separations', t('إنهاء الخدمة', 'Leaving')],
    me.role === 'hr' && ['/reviews', t('تقييم الأداء', 'Reviews')],
    me.role !== 'supervisor' && ['/housing', t('السكن', 'Housing')],
    me.role !== 'supervisor' && ['/vehicles', t('المركبات', 'Vehicles')],
    me.role !== 'supervisor' && ['/cash', t('العهدة النقدية', 'Petty cash')],
    me.role !== 'supervisor' && ['/purchases', t('المشتريات', 'Purchases')],
    me.role !== 'supervisor' && ['/letters', t('المراسلات', 'Letters')],
    me.role !== 'supervisor' && ['/reports', t('التقارير', 'Reports')],
    me.role !== 'supervisor' && ['/alerts', <>{t('التنبيهات', 'Alerts')}{alertCount > 0 && <span className="tag follow">{alertCount}</span>}</>],
    me.role === 'hr' && ['/audit', t('سجل المراجعة', 'Audit log')],
    me.role === 'hr' && ['/permissions', t('الصلاحيات', 'Permissions')],
    me.role === 'hr' && ['/backup', t('النسخ الاحتياطي', 'Backup')],
    me.role !== 'supervisor' && ['/hours', t('الساعات المعتمدة', 'Approved hours')],
  ].filter(Boolean) as any[][];
  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">{t('إدارة العمالة وتقفيل الشهر', 'Workforce & Month-Close')}</div>
        <div className="small px-2 mb-3">{name(me, 'company')}</div>
        {links.map(([href, label]) => <Link key={href} href={href} className={'nav-item' + (href === path ? ' on' : '')}>{label}</Link>)}
        <div className="flex-grow-1 grow" />
        <div className="small px-2">{name(me)}</div>
        <form action={toggleLang}><input type="hidden" name="back" value={path} /><button className="btn btn-sm btn-outline-light w-100 mb-1">{lang === 'ar' ? 'English' : 'العربية'}</button></form>
        <form action={logout}><button className="btn btn-sm btn-link link-light">{t('خروج', 'Sign out')}</button></form>
      </nav>
      <main className="main">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h1 className="h4 fw-bold m-0">{title}</h1>
          <span className="demo">{t('نسخة تدريبية — كل البيانات وهمية والدفع محاكاة', 'Training demo — all data is made up; billing is simulated')} · <span dir="ltr">{today()}</span></span>
        </div>
        {sp?.error && <div className="alert alert-danger">{message(sp.error, lang)}</div>}
        {sp?.done && <div className="alert alert-success">{sp.done === '0' ? t('مفيش حاجة اتغيرت.', 'Nothing changed.') : (successFor(sp.did, lang) || t(`اتحفظ. عدد السجلات: ${sp.done}`, `Saved. Records: ${sp.done}`))}</div>}
        {children}
      </main>
    </div>
  );
}
