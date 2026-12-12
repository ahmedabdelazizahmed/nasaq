import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { withUser } from './db.mjs';

const local = 'postgres://app_user:app_local_only@localhost:5433/nasaq';
export const DB_URL = process.env.DATABASE_URL ?? local;
function secret() {
  const s = process.env.SESSION_SECRET;
  if (s) return s;
  if (DB_URL === local) return 'local-demo-only-secret';
  throw new Error('SESSION_SECRET is required outside the local demo');
}
const sign = (v: string) => createHmac('sha256', secret()).update(v).digest('hex');

export async function setSession(userId: number, companyId: number) {
  const v = `${userId}.${companyId}.${Date.now() + 8 * 3600e3}`;
  (await cookies()).set('session', `${v}.${sign(v)}`, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.COOKIE_SECURE === '1' });
}
export async function readSession() {
  const raw = (await cookies()).get('session')?.value;
  if (!raw) return null;
  const i = raw.lastIndexOf('.'), v = raw.slice(0, i), mac = Buffer.from(raw.slice(i + 1)), good = Buffer.from(sign(v));
  if (mac.length !== good.length || !timingSafeEqual(mac, good)) return null;
  const [userId, companyId, exp] = v.split('.').map(Number);
  return exp > Date.now() ? { userId, companyId } : null;
}

export async function getLang() { return (await cookies()).get('lang')?.value === 'en' ? 'en' : 'ar'; }

// Who is signed in, with a query function that runs as that person.
export async function requireUser(roles?: string[]) {
  const s = await readSession();
  if (!s) redirect('/login');
  const db = <T = any>(fn: (c: any) => Promise<T>): Promise<T> => withUser(DB_URL, s, fn);
  const q = <T = any>(sql: string, p?: any[]) => db<T[]>(async (c) => (await c.query(sql, p)).rows);
  const [me] = await q(`select u.name_ar, u.name_en, c.name_ar company_ar, c.name_en company_en, app_role() role, app_site() site
    from users u join companies c on c.id = app_cid() where u.id = app_uid()`);
  if (!me) redirect('/login');
  if (roles && !roles.includes(me.role)) redirect(me.role === 'supervisor' ? '/attendance' : me.role === 'finance' ? '/hours' : '/');
  const lang = await getLang();
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  return { session: s, me, db, q, lang, t, name: (r: any, k = 'name') => r[`${k}_${lang}`] as string };
}

export const today = () => new Date().toISOString().slice(0, 10);

const messages: Record<string, [string, string]> = {
  attendance_no_overlap: ['العامل مسجل بالفعل في نفس الساعات.', 'This worker is already recorded for those hours.'],
  assignment_no_overlap: ['العامل موزع على موقع تاني في نفس الفترة.', 'This worker is already assigned elsewhere for that period.'],
  APPROVED_LOCKED: ['السجل معتمد. الموارد البشرية تلغيه بسبب مكتوب وبعدين يتسجل من جديد.', 'Approved records are locked. HR cancels with a reason, then it is entered again.'],
  SELF_APPROVE: ['مينفعش تعتمد سجل إنت اللي دخلته.', 'You cannot approve a record you entered.'],
  MOVE_RANGE: ['تاريخ النقل لازم يكون في حدود ٣١ يوم من النهارده.', 'The move date must be within 31 days of today.'],
  NOT_ASSIGNED: ['العامل مش موزع على الموقع ده في التاريخ ده.', 'The worker is not assigned to this site on that date.'],
  FUTURE_DATE: ['مينفعش تسجل حضور ليوم لسه مجاش.', 'You cannot record attendance for a future day.'],
  NOT_ALLOWED: ['دورك مش مسموح له بالعملية دي.', 'Your role is not allowed to do this.'],
  attendance_overtime_check: ['الإضافي من ٠ لحد ٦ ساعات، ومفيش إضافي لغايب.', 'Overtime is 0 to 6 hours, and none for an absent worker.'],
  attendance_check: ['الإضافي من ٠ لحد ٦ ساعات، ومفيش إضافي لغايب.', 'Overtime is 0 to 6 hours, and none for an absent worker.'],
};
export function explain(e: any): string {
  const text = `${e?.constraint ?? ''} ${e?.message ?? ''}`;
  return Object.keys(messages).find((k) => text.includes(k)) ?? 'unknown';
}
export const message = (code: string, lang: string) =>
  (messages[code] ?? ['حصل خطأ ومتحفظش حاجة.', 'Something went wrong; nothing was saved.'])[lang === 'ar' ? 0 : 1];
