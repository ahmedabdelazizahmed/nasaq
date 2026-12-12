import Link from 'next/link';
import { logout, toggleLang } from '../lib/actions';
import { message, today } from '../lib/app';

export default function Shell({ u, path, title, children, sp }: any) {
  const { me, t, name, lang } = u;
  const links = [
    me.role === 'hr' && ['/', t('تقفيل الشهر', 'Month close')],
    me.role !== 'finance' && ['/attendance', t('حضور المواقع', 'Site attendance')],
    me.role === 'hr' && ['/employees', t('العمال والتوزيع', 'Workers & sites')],
    me.role !== 'supervisor' && ['/hours', t('الساعات المعتمدة', 'Approved hours')],
  ].filter(Boolean) as string[][];
  return (
    <div className="shell">
      <nav className="side">
        <div className="brand">{t('نَسَق', 'Nasaq')}</div>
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
          <span className="demo">{t('نسخة تدريبية — كل البيانات وهمية', 'Training demo — all data is made up')} · <span dir="ltr">{today()}</span></span>
        </div>
        {sp?.error && <div className="alert alert-danger">{message(sp.error, lang)}</div>}
        {sp?.done && <div className="alert alert-success">{sp.done === '0' ? t('مفيش حاجة اتغيرت.', 'Nothing changed.') : t(`اتحفظ. عدد السجلات: ${sp.done}`, `Saved. Records: ${sp.done}`)}</div>}
        {children}
      </main>
    </div>
  );
}
