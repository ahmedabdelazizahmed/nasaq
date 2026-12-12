'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { DB_URL, explain, requireUser, setSession } from './app';
import { pool } from './db.mjs';
import { checkPassword } from '../db/password.mjs';

async function signIn(email: string, password: string) {
  const db = pool(DB_URL);
  const u = (await db.query('select * from login_lookup($1)', [email])).rows[0];
  if (!u || !checkPassword(password, u.password_hash)) redirect('/login?error=1');
  const m = (await db.query('select * from my_companies($1)', [u.id])).rows[0];
  await setSession(u.id, m.company_id);
  redirect(m.role === 'supervisor' ? '/attendance' : m.role === 'finance' ? '/hours' : '/');
}
export async function login(f: FormData) { await signIn(String(f.get('email')), String(f.get('password'))); }
export async function demoLogin(f: FormData) {
  if (process.env.DEMO_LOGIN === '0') redirect('/login');
  await signIn(String(f.get('email')), 'demo1234');
}
export async function logout() { (await cookies()).delete('session'); redirect('/login'); }
export async function toggleLang(f: FormData) {
  const jar = await cookies();
  jar.set('lang', jar.get('lang')?.value === 'en' ? 'ar' : 'en', { path: '/' });
  redirect(String(f.get('back') || '/'));
}

// run a change as the signed-in user; on a broken rule, come back with a readable reason
async function change(back: string, fn: (c: any) => Promise<number>) {
  const { db } = await requireUser();
  let n = 0, error = '';
  try { n = await db(fn); } catch (e) { error = explain(e); }
  redirect(`${back}${back.includes('?') ? '&' : '?'}${error ? 'error=' + error : 'done=' + n}`);
}
const back = (f: FormData) => `/attendance?site=${Number(f.get('site'))}&date=${String(f.get('date'))}`;

export async function sendAttendance(f: FormData) {
  await change(back(f), async (c) => {
    let n = 0;
    for (const id of f.getAll('emp').map(Number)) {
      const absent = f.get('absent_' + id) === 'on';
      const r = await c.query(
        `insert into attendance(tenant_id,company_id,employee_id,site_id,work_date,status,overtime)
         select tenant_id, company_id, id, $2, $3, $4, $5 from employees where id = $1`,
        [id, Number(f.get('site')), String(f.get('date')), absent ? 'absent' : 'present', absent ? 0 : Number(f.get('ot_' + id) || 0)]);
      n += r.rowCount;
    }
    return n;
  });
}
export async function editRecord(f: FormData) {
  await change(back(f), async (c) => {
    const absent = f.get('status') === 'absent';
    return (await c.query(`update attendance set status=$2, overtime=$3, state='submitted' where id=$1`,
      [Number(f.get('id')), absent ? 'absent' : 'present', absent ? 0 : Number(f.get('overtime') || 0)])).rowCount;
  });
}
export async function cancelRecord(f: FormData) {
  await change(back(f), async (c) => (await c.query(`update attendance set state='cancelled', note=$2 where id=$1`,
    [Number(f.get('id')), String(f.get('note') || '').slice(0, 200)])).rowCount);
}
export async function approveDay(f: FormData) {
  await change(back(f), async (c) => (await c.query(
    `update attendance set state='approved' where site_id=$1 and work_date=$2 and state='submitted' and created_by is distinct from app_uid()`,
    [Number(f.get('site')), String(f.get('date'))])).rowCount);
}
export async function moveWorker(f: FormData) {
  const id = Number(f.get('employee')), site = Number(f.get('site')), from = String(f.get('from'));
  // a move is dated close to today, so old history cannot be rewritten by accident
  if (!(Math.abs(Date.parse(from) - Date.now()) <= 31 * 864e5)) redirect('/employees?error=MOVE_RANGE');
  await change('/employees', async (c) => {
    // close the current assignment the day before, then open the new one; both or neither
    await c.query(`delete from assignments where employee_id=$1 and lower(during) >= $2::date`, [id, from]);
    await c.query(`update assignments set during = daterange(lower(during), $2::date) where employee_id=$1 and during @> $2::date`, [id, from]);
    return (await c.query(`insert into assignments(tenant_id,company_id,employee_id,site_id,during)
      select tenant_id, company_id, id, $2, daterange($3::date, null) from employees where id=$1`, [id, site, from])).rowCount;
  });
}
