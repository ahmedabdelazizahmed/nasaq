import '@fontsource/cairo/400.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import './globals.css';
import { getLang } from '../lib/app';

export const metadata = { title: 'نظام إدارة العمالة وتقفيل الشهر — Workforce & Month-Close' };
export default async function Root({ children }) {
  const lang = await getLang();
  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <head><link rel="stylesheet" href={lang === 'ar' ? '/vendor/bootstrap.rtl.min.css' : '/vendor/bootstrap.min.css'} precedence="default" /></head>
      <body>{children}</body>
    </html>
  );
}
