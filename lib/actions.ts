'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { DB_URL, explain, requireOwner, requireUser, setSession } from './app';
import { pool } from './db.mjs';
import { checkPassword, hashPassword } from '../db/password.mjs';
import { ImportError, parseUpload } from './import.mjs';
import { BackupError, checkBackup } from './backup.mjs';

async function signIn(email: string, password: string) {
  const db = pool(DB_URL);
  const u = (await db.query('select * from login_lookup($1)', [email])).rows[0];
  if (u) {
    if (!checkPassword(password, u.password_hash)) redirect('/login?error=1');
    if (u.blocked) redirect('/login?error=blocked');
    const m = (await db.query('select * from my_companies($1)', [u.id])).rows[0];
    if (!m) redirect('/login?error=blocked');
    await setSession(u.id, m.company_id);
    redirect(m.role === 'supervisor' ? '/attendance' : m.role === 'finance' ? '/hours' : '/');
  }
  const o = (await db.query('select * from owner_login_lookup($1)', [email])).rows[0];
  if (!o || !checkPassword(password, o.password_hash)) redirect('/login?error=1');
  await setSession(-o.id, 0);
  redirect('/platform');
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
  let n = 0, error = '', did = '';
  // remember which database function ran first, so the page can say what happened
  const spy = (c: any) => new Proxy(c, { get: (t, k) => k === 'query'
    ? (sql: any, ...rest: any[]) => { if (!did) did = /^\s*select\s+([a-z_]+)\s*\(/i.exec(String(sql?.text ?? sql))?.[1]?.toLowerCase() ?? ''; return t.query(sql, ...rest); }
    : t[k] });
  try { n = await db((c: any) => fn(spy(c))); } catch (e) { error = explain(e); }
  redirect(`${back}${back.includes('?') ? '&' : '?'}${error ? 'error=' + error : 'done=' + n + (did ? '&did=' + did : '')}`);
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


// ---------- platform owner ----------
async function ownerChange(back: string, fn: (c: any) => Promise<any>) {
  const { db } = await requireOwner();
  let error = '', id: any = '';
  try { id = await db(fn); } catch (e) { error = explain(e); }
  redirect(error ? `${back}${back.includes('?') ? '&' : '?'}error=${error}` : (typeof id === 'string' && id.startsWith('/') ? id : `${back}${back.includes('?') ? '&' : '?'}done=1`));
}
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => Number(f.get(k) || 0);

export async function createTenant(f: FormData) {
  const pw = text(f, 'password');
  if (pw.length < 8) redirect('/platform/new?error=SHORT_PASSWORD');
  await ownerChange('/platform/new', async (c) => {
    const r = await c.query('select owner_create_tenant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id',
      [text(f, 'name_ar'), text(f, 'name_en'), num(f, 'plan'), num(f, 'trial'), text(f, 'company_ar'), text(f, 'company_en'),
       text(f, 'email'), text(f, 'admin_ar'), text(f, 'admin_en'), hashPassword(pw)]);
    return `/platform/${r.rows[0].id}?done=1`;
  });
}
export async function setTenantPlan(f: FormData) {
  const id = num(f, 'tenant');
  await ownerChange(`/platform/${id}`, (c) => c.query('select owner_set_plan($1,$2,$3)', [id, num(f, 'plan'), num(f, 'extra')]));
}
export async function setTenantStatus(f: FormData) {
  const id = num(f, 'tenant');
  await ownerChange(`/platform/${id}`, (c) => c.query('select owner_set_status($1,$2)', [id, text(f, 'status')]));
}
export async function extendTrial(f: FormData) {
  const id = num(f, 'tenant');
  await ownerChange(`/platform/${id}`, (c) => c.query('select owner_extend_trial($1,$2)', [id, num(f, 'days')]));
}
export async function addTenantCompany(f: FormData) {
  const id = num(f, 'tenant');
  await ownerChange(`/platform/${id}`, (c) => c.query('select owner_add_company($1,$2,$3)', [id, text(f, 'name_ar'), text(f, 'name_en')]));
}
export async function updatePlan(f: FormData) {
  await ownerChange('/platform/plans', (c) => c.query('select owner_update_plan($1,$2,$3,$4,$5)',
    [num(f, 'plan'), num(f, 'companies'), num(f, 'users'), num(f, 'price'), num(f, 'extra_price')]));
}

// ---------- HR manages its own users ----------
export async function addUser(f: FormData) {
  const pw = text(f, 'password'), role = text(f, 'role');
  if (pw.length < 8) redirect('/users?error=SHORT_PASSWORD');
  await change('/users', async (c) => (await c.query('select hr_add_user($1,$2,$3,$4,$5,$6)',
    [text(f, 'email'), text(f, 'name_ar'), text(f, 'name_en') || text(f, 'name_ar'), hashPassword(pw), role, role === 'supervisor' ? num(f, 'site') : null])).rowCount);
}
export async function setUserActive(f: FormData) {
  await change('/users', async (c) => (await c.query('select hr_set_user_active($1,$2)', [num(f, 'user'), f.get('active') === '1'])).rowCount);
}

// ---------- leave and advance requests ----------
export async function submitRequest(f: FormData) {
  const { db } = await requireUser(['hr', 'supervisor']);
  const kind = text(f, 'kind'), leave = kind === 'leave', code = encodeURIComponent(text(f, 'code'));
  let error = '';
  try {
    await db((c) => c.query('select submit_request($1,$2,$3,$4,$5,$6,$7,$8)',
      [num(f, 'employee'), kind, leave ? text(f, 'type') : null, leave ? text(f, 'from') || null : null, leave ? text(f, 'to') || null : null,
       leave ? null : num(f, 'amount') || null, leave ? null : num(f, 'installments') || null, text(f, 'reason')]));
  } catch (e) { error = explain(e); }
  redirect(error ? `/requests/new?code=${code}&error=${error}` : '/requests?done=1');
}
export async function decideRequest(f: FormData) {
  const back = '/requests' + (text(f, 's') ? `?s=${text(f, 's')}` : '');
  await change(back, async (c) => (await c.query('select decide_request($1,$2,$3)', [num(f, 'id'), f.get('ok') === '1', text(f, 'note')])).rowCount);
}
export async function cancelRequest(f: FormData) {
  const back = '/requests' + (text(f, 's') ? `?s=${text(f, 's')}` : '');
  await change(back, async (c) => (await c.query('select cancel_request($1,$2)', [num(f, 'id'), text(f, 'note')])).rowCount);
}

// ---------- payroll ----------
export async function buildPayroll(f: FormData) {
  const { db } = await requireUser(['hr']);
  let id = 0, error = '';
  try { id = (await db((c) => c.query('select payroll_build($1) id', [text(f, 'month') + '-01']))).rows[0].id; } catch (e) { error = explain(e); }
  redirect(error ? `/payroll?error=${error}` : `/payroll/${id}?done=1`);
}
const runBack = (f: FormData) => `/payroll/${num(f, 'id')}`;
export async function rebuildPayroll(f: FormData) {
  const { db } = await requireUser(['hr']);
  let error = '';
  try { await db((c) => c.query('select payroll_build($1)', [text(f, 'month') + '-01'])); } catch (e) { error = explain(e); }
  redirect(`${runBack(f)}?${error ? 'error=' + error : 'done=1'}`);
}
export async function approvePayroll(f: FormData) { await change(runBack(f), async (c) => (await c.query('select payroll_approve($1)', [num(f, 'id')])).rowCount); }
export async function payPayroll(f: FormData) { await change(runBack(f), async (c) => (await c.query('select payroll_pay($1)', [num(f, 'id')])).rowCount); }
export async function reopenPayroll(f: FormData) { await change(runBack(f), async (c) => (await c.query('select payroll_reopen($1,$2)', [num(f, 'id'), text(f, 'note')])).rowCount); }
export async function discardPayroll(f: FormData) { await change('/payroll', async (c) => (await c.query('select payroll_discard($1)', [num(f, 'id')])).rowCount); }
export async function setWage(f: FormData) {
  const back = '/payroll/wages' + (text(f, 'q') ? `?q=${encodeURIComponent(text(f, 'q'))}` : '');
  await change(back, async (c) => (await c.query('select set_wage($1,$2)', [num(f, 'employee'), num(f, 'wage')])).rowCount);
}

// allowances, penalties and pay rules
export async function addAdjustment(f: FormData) {
  const back = `/payroll/adjustments?m=${text(f, 'month')}`;
  await change(back, async (c) => {
    const e = (await c.query('select id from employees where code = $1', [text(f, 'code').toUpperCase()])).rows[0];
    if (!e) throw Object.assign(new Error('NOT_FOUND'), {});
    return (await c.query('select add_adjustment($1,$2,$3,$4,$5)', [e.id, text(f, 'month') + '-01', text(f, 'kind'), num(f, 'amount'), text(f, 'note')])).rowCount;
  });
}
export async function removeAdjustment(f: FormData) {
  await change(`/payroll/adjustments?m=${text(f, 'month')}`, async (c) => (await c.query('select remove_adjustment($1)', [num(f, 'id')])).rowCount);
}
export async function savePayRules(f: FormData) {
  await change('/payroll/rules', async (c) => (await c.query('select set_pay_rules($1,$2,$3)', [num(f, 'overtime'), num(f, 'advance_from'), num(f, 'leave_from')])).rowCount);
}

// projects and labor cost
const nullIfEmpty = (v: string) => (v === '' ? null : v);
export async function createProject(f: FormData) {
  await change('/projects', async (c) => (await c.query('select create_project($1,$2,$3,$4,$5,$6)', [text(f, 'code'), text(f, 'name_ar'), text(f, 'name_en'), num(f, 'budget'), nullIfEmpty(text(f, 'starts')), nullIfEmpty(text(f, 'ends'))])).rowCount);
}
export async function updateProject(f: FormData) {
  await change(`/projects/${num(f, 'id')}`, async (c) => (await c.query('select update_project($1,$2,$3,$4,$5,$6)', [num(f, 'id'), text(f, 'name_ar'), text(f, 'name_en'), num(f, 'budget'), nullIfEmpty(text(f, 'starts')), nullIfEmpty(text(f, 'ends'))])).rowCount);
}
export async function setProjectState(f: FormData) {
  await change(`/projects/${num(f, 'id')}`, async (c) => (await c.query('select set_project_state($1,$2)', [num(f, 'id'), text(f, 'state')])).rowCount);
}
export async function linkSite(f: FormData) {
  await change(`/projects/${num(f, 'back')}`, async (c) => (await c.query('select link_site($1,$2)', [num(f, 'site'), num(f, 'project') || null])).rowCount);
}

// importing workers from a file: read, stage, preview, then apply the whole batch or nothing
export async function uploadImport(f: FormData) {
  const { db } = await requireUser(['hr']);
  const file = f.get('file');
  let error = '', id = 0, ignored: string[] = [];
  try {
    if (!(file instanceof File) || file.size === 0) throw new ImportError('NO_FILE');
    const parsed = await parseUpload(Buffer.from(await file.arrayBuffer()), file.name);
    ignored = parsed.ignored;
    id = await db(async (c) => (await c.query('select import_stage($1,$2) id', [file.name, JSON.stringify(parsed.rows)])).rows[0].id);
  } catch (e) { error = e instanceof ImportError ? e.code : explain(e); }
  redirect(error ? `/employees/import?error=${error}` : `/employees/import/${id}${ignored.length ? '?ignored=' + encodeURIComponent(ignored.slice(0, 5).join('، ').slice(0, 120)) : ''}`);
}
export async function applyImport(f: FormData) {
  const id = num(f, 'id');
  await change(`/employees/import/${id}`, async (c) => { const r = (await c.query('select import_apply($1) r', [id])).rows[0].r; return r.created + r.updated; });
}
export async function discardImport(f: FormData) { await change('/employees/import', async (c) => (await c.query('select import_discard($1)', [num(f, 'id')])).rowCount); }

// housing, vehicles, petty cash, purchasing, correspondence
const dateOf = (f: FormData, k: string) => nullIfEmpty(text(f, k));
const intOrNull = (f: FormData, k: string) => (text(f, k) === '' ? null : Number(text(f, k)));
export async function addHousingUnit(f: FormData) {
  await change('/housing', async (c) => (await c.query('select add_housing_unit($1,$2,$3,$4,$5)', [text(f, 'code'), text(f, 'name_ar'), text(f, 'name_en'), num(f, 'capacity'), intOrNull(f, 'rent')])).rowCount);
}
export async function houseWorker(f: FormData) {
  const code = text(f, 'code');
  await change(`/housing/${num(f, 'unit')}`, async (c) => {
    const e = (await c.query('select id from employees where code = $1', [code.toUpperCase()])).rows[0];
    if (!e) throw new Error('WORKER_UNKNOWN');
    return (await c.query('select house_worker($1,$2,$3)', [e.id, num(f, 'unit'), dateOf(f, 'from')])).rowCount;
  });
}
export async function endStay(f: FormData) {
  await change(`/housing/${num(f, 'unit')}`, async (c) => (await c.query('select end_stay($1,$2)', [num(f, 'stay'), dateOf(f, 'on')])).rowCount);
}
export async function addVehicle(f: FormData) {
  await change('/vehicles', async (c) => (await c.query('select add_vehicle($1,$2,$3,$4,$5,$6)', [text(f, 'plate'), text(f, 'name_ar'), text(f, 'name_en'), text(f, 'kind'), intOrNull(f, 'driver'), intOrNull(f, 'site')])).rowCount);
}
export async function setVehicle(f: FormData) {
  await change(`/vehicles/${num(f, 'id')}`, async (c) => (await c.query('select set_vehicle($1,$2,$3,$4)', [num(f, 'id'), text(f, 'status'), intOrNull(f, 'driver'), intOrNull(f, 'site')])).rowCount);
}
export async function logVehicle(f: FormData) {
  await change(`/vehicles/${num(f, 'id')}`, async (c) => (await c.query('select log_vehicle($1,$2,$3,$4,$5,$6)', [num(f, 'id'), dateOf(f, 'date'), text(f, 'kind'), text(f, 'amount') === '' ? 0 : num(f, 'amount'), intOrNull(f, 'odometer'), text(f, 'note')])).rowCount);
}
export async function cashAdd(f: FormData) {
  await change('/cash', async (c) => (await c.query('select cash_add($1,$2,$3,$4,$5,$6)', [text(f, 'kind'), num(f, 'amount'), text(f, 'category'), text(f, 'note'), dateOf(f, 'date'), intOrNull(f, 'project')])).rowCount);
}
export async function cashVoid(f: FormData) {
  await change('/cash', async (c) => (await c.query('select cash_void($1,$2)', [num(f, 'id'), text(f, 'reason')])).rowCount);
}
export async function createPo(f: FormData) {
  const items = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ item: text(f, 'item' + i), qty: text(f, 'qty' + i), price: text(f, 'price' + i) })).filter((x) => x.item || x.qty || x.price);
  await change('/purchases', async (c) => (await c.query('select create_po($1,$2,$3,$4)', [text(f, 'supplier'), intOrNull(f, 'project'), text(f, 'note'), JSON.stringify(items)])).rowCount);
}
export async function decidePo(f: FormData) {
  await change('/purchases', async (c) => (await c.query('select decide_po($1,$2,$3)', [num(f, 'id'), f.get('ok') === '1', text(f, 'note')])).rowCount);
}
export async function receivePo(f: FormData) { await change('/purchases', async (c) => (await c.query('select receive_po($1)', [num(f, 'id')])).rowCount); }
export async function cancelPo(f: FormData) { await change('/purchases', async (c) => (await c.query('select cancel_po($1)', [num(f, 'id')])).rowCount); }
export async function addLetter(f: FormData) {
  await change('/letters', async (c) => (await c.query('select add_letter($1,$2,$3,$4,$5,$6)', [text(f, 'direction'), dateOf(f, 'date'), text(f, 'party'), text(f, 'subject'), text(f, 'note'), intOrNull(f, 'project')])).rowCount);
}
export async function setLetterState(f: FormData) { await change('/letters', async (c) => (await c.query('select set_letter_state($1,$2)', [num(f, 'id'), text(f, 'state')])).rowCount); }

// worker life cycle
const workerId = async (c: any, code: string) => {
  const e = (await c.query('select id from employees where code = $1', [code.trim().toUpperCase()])).rows[0];
  if (!e) throw new Error('WORKER_UNKNOWN');
  return e.id as number;
};
export async function addCandidate(f: FormData) {
  await change('/hiring', async (c) => (await c.query('select add_candidate($1,$2,$3,$4,$5,$6,$7)', [text(f, 'name_ar'), text(f, 'name_en'), text(f, 'job_ar'), text(f, 'job_en'), text(f, 'source'), intOrNull(f, 'wage'), text(f, 'note')])).rowCount);
}
export async function moveCandidate(f: FormData) { await change('/hiring', async (c) => (await c.query('select move_candidate($1,$2)', [num(f, 'id'), text(f, 'stage')])).rowCount); }
export async function hireCandidate(f: FormData) {
  await change('/hiring', async (c) => (await c.query('select hire_candidate($1,$2,$3,$4,$5,$6,$7)', [num(f, 'id'), text(f, 'code'), intOrNull(f, 'site'), intOrNull(f, 'wage'), dateOf(f, 'start'), text(f, 'kind') || 'open', dateOf(f, 'to')])).rowCount);
}
export async function addContract(f: FormData) {
  await change('/contracts', async (c) => (await c.query('select add_contract($1,$2,$3,$4)', [await workerId(c, text(f, 'code')), text(f, 'kind'), dateOf(f, 'from'), dateOf(f, 'to')])).rowCount);
}
export async function requestSeparation(f: FormData) {
  await change('/separations', async (c) => (await c.query('select request_separation($1,$2,$3,$4,$5)', [await workerId(c, text(f, 'code')), text(f, 'kind'), dateOf(f, 'notice'), dateOf(f, 'last'), text(f, 'reason')])).rowCount);
}
export async function decideSeparation(f: FormData) { await change('/separations', async (c) => (await c.query('select decide_separation($1,$2,$3)', [num(f, 'id'), f.get('ok') === '1', text(f, 'note')])).rowCount); }
export async function cancelSeparation(f: FormData) { await change('/separations', async (c) => (await c.query('select cancel_separation($1)', [num(f, 'id')])).rowCount); }
export async function completeSeparation(f: FormData) { await change('/separations', async (c) => (await c.query('select complete_separation($1)', [num(f, 'id')])).rowCount); }
export async function addReview(f: FormData) {
  await change('/reviews', async (c) => (await c.query('select add_review($1,$2,$3,$4,$5,$6)', [await workerId(c, text(f, 'code')), text(f, 'period'), num(f, 'quality'), num(f, 'punctuality'), num(f, 'teamwork'), text(f, 'comment')])).rowCount);
}

export async function setPermission(f: FormData) { await change('/permissions', async (c) => (await c.query('select set_permission($1,$2)', [text(f, 'action'), f.get('allow') === '1'])).rowCount); }

export async function verifyBackup(f: FormData) {
  const { db } = await requireUser(['hr']);
  const file = f.get('file');
  let to = '';
  try {
    if (!(file instanceof File) || file.size === 0) throw new BackupError('BACKUP_BAD');
    if (file.size > 2.5 * 1024 * 1024) throw new BackupError('BACKUP_BIG');
    const cid = await db(async (c) => (await c.query('select app_cid() id')).rows[0].id);
    const r = checkBackup(Buffer.from(await file.arrayBuffer()), cid);
    to = `/backup?checked=${r.tables}x${r.rows}&at=${encodeURIComponent(String(r.exportedAt).slice(0, 16))}`;
  } catch (e) { to = `/backup?error=${e instanceof BackupError ? e.code : explain(e)}`; }
  redirect(to);
}

// ---- departments ----
const headId = async (c: any, f: FormData) => {
  const code = text(f, 'head').toUpperCase();
  if (!code) return null;
  const e = (await c.query('select id from employees where code = $1', [code])).rows[0];
  if (!e) throw Object.assign(new Error('NOT_FOUND'), {});
  return e.id;
};
export async function addDepartment(f: FormData) {
  await change('/departments', async (c) => (await c.query('select add_department($1,$2,$3,$4,$5)', [text(f, 'code'), text(f, 'name_ar'), text(f, 'name_en'), intOrNull(f, 'parent'), await headId(c, f)])).rowCount);
}
export async function saveDepartment(f: FormData) {
  await change('/departments', async (c) => (await c.query('select set_department($1,$2,$3,$4,$5)', [num(f, 'id'), text(f, 'name_ar'), text(f, 'name_en'), intOrNull(f, 'parent'), await headId(c, f)])).rowCount);
}
export async function removeDepartment(f: FormData) {
  await change('/departments', async (c) => (await c.query('select remove_department($1)', [num(f, 'id')])).rowCount);
}
export async function moveToDepartment(f: FormData) {
  await change('/departments', async (c) => {
    const codes = [...new Set(text(f, 'codes').toUpperCase().split(/[\s,;،]+/).filter(Boolean))];
    if (codes.length === 0 || codes.length > 300) throw Object.assign(new Error('BAD_CODES'), {});
    const rows = (await c.query('select id, code from employees where code = any($1)', [codes])).rows;
    if (rows.length !== codes.length) throw Object.assign(new Error('NOT_FOUND'), {});
    return (await c.query('select set_employee_department($1,$2)', [rows.map((r: any) => r.id), intOrNull(f, 'dept')])).rows[0].set_employee_department;
  });
}
