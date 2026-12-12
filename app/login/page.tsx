import { demoLogin, login, toggleLang } from '../../lib/actions';
import { getLang } from '../../lib/app';

export default async function Login({ searchParams }) {
  const lang = await getLang(), sp = await searchParams;
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const demo = [
    ['hr@nasaq.demo', t('مدير الموارد البشرية', 'HR manager')],
    ['supervisor@nasaq.demo', t('مشرف موقع', 'Site foreman')],
    ['finance@nasaq.demo', t('المالية', 'Finance')],
    ['hr@waha.demo', t('عميل تاني (لتجربة العزل)', 'Another customer (isolation)')],
    ['owner@platform.demo', t('مالك المنصة', 'Platform owner')],
    ['hr@sahra.demo', t('عميل موقوف (لتجربة الإيقاف)', 'Suspended customer (try the block)')],
  ];
  return (
    <div className="login">
      <div className="text-center mb-3">
        <div className="h2 fw-bold">{t('نظام إدارة العمالة وتقفيل الشهر', 'Workforce & Month-Close System')}</div>
        <div className="text-secondary">{t('حضور المواقع، الاعتماد، ووثائق العمال لشركات المقاولات', 'Site attendance, approvals and worker documents for contractors')}</div>
      </div>
      <div className="panel p-4">
        {sp.error === 'blocked' && <div className="alert alert-warning">{t('الحساب موقوف أو الاشتراك انتهى. تواصل مع إدارة المنصة.', 'This account is disabled or the subscription has ended. Contact the platform admin.')}</div>}
        {sp.error && sp.error !== 'blocked' && <div className="alert alert-danger">{t('البريد أو كلمة السر غلط.', 'Wrong email or password.')}</div>}
        <form action={login}>
          <input className="form-control mb-2" name="email" type="email" required placeholder={t('البريد', 'Email')} dir="ltr" />
          <input className="form-control mb-3" name="password" type="password" required placeholder={t('كلمة السر', 'Password')} dir="ltr" />
          <button className="btn btn-primary w-100">{t('دخول', 'Sign in')}</button>
        </form>
        {process.env.DEMO_LOGIN !== '0' && <>
          <div className="text-center text-secondary small my-3">{t('أو ادخل بحساب تجريبي بضغطة', 'Or open a demo account in one click')}</div>
          {demo.map(([email, label]) => (
            <form key={email} action={demoLogin} className="mb-2">
              <input type="hidden" name="email" value={email} />
              <button className="btn btn-outline-secondary w-100">{label}</button>
            </form>
          ))}
        </>}
      </div>
      <form action={toggleLang} className="text-center"><input type="hidden" name="back" value="/login" /><button className="btn btn-link">{lang === 'ar' ? 'English' : 'العربية'}</button></form>
    </div>
  );
}
