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
  if (s.userId < 0) redirect('/platform');            // the platform owner has no company screens
  const db = <T = any>(fn: (c: any) => Promise<T>): Promise<T> => withUser(DB_URL, s, fn);
  const q = <T = any>(sql: string, p?: any[]) => db<T[]>(async (c) => (await c.query(sql, p)).rows);
  const [me] = await q(`select u.name_ar, u.name_en, c.name_ar company_ar, c.name_en company_en, app_role() role, app_site() site
    from users u join companies c on c.id = app_cid() where u.id = app_uid()`);
  if (!me?.role) redirect('/login?error=blocked');     // disabled user or suspended customer
  if (roles && !roles.includes(me.role)) redirect(me.role === 'supervisor' ? '/attendance' : me.role === 'finance' ? '/hours' : '/');
  const lang = await getLang();
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const off = new Set<string>((await q('select my_denials() a')).map((r: any) => r.a));      // actions HR switched off for this role
  const can = (action: string) => !off.has(action);
  return { session: s, me, db, q, lang, t, can, name: (r: any, k = 'name') => r[`${k}_${lang}`] as string };
}

// The platform owner: a separate kind of session (negative user id), checked again inside the database.
export async function requireOwner() {
  const s = await readSession();
  if (!s || s.userId >= 0) redirect(s ? '/' : '/login');
  const db = <T = any>(fn: (c: any) => Promise<T>): Promise<T> => withUser(DB_URL, s, fn);
  const q = <T = any>(sql: string, p?: any[]) => db<T[]>(async (c) => (await c.query(sql, p)).rows);
  const [o] = await q('select * from owner_me()');
  if (!o) redirect('/login');
  const lang = await getLang();
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const me = { ...o, role: 'owner', company_ar: 'إدارة المنصة', company_en: 'Platform admin' };
  return { session: s, me, db, q, lang, t, name: (r: any, k = 'name') => r[`${k}_${lang}`] as string };
}

export const today = () => new Date().toISOString().slice(0, 10);

const messages: Record<string, [string, string]> = {
  attendance_no_overlap: ['العامل مسجل بالفعل في نفس الساعات.', 'This worker is already recorded for those hours.'],
  assignment_no_overlap: ['العامل موزع على موقع تاني في نفس الفترة.', 'This worker is already assigned elsewhere for that period.'],
  APPROVED_LOCKED: ['ده معتمد ومقفول. الموارد البشرية بس تلغيه، ولازم تكتب السبب.', 'This is approved and locked. Only HR can cancel it, and must write a reason.'],
  SELF_APPROVE: ['مينفعش تعتمد سجل إنت اللي دخلته.', 'You cannot approve a record you entered.'],
  MOVE_RANGE: ['تاريخ النقل لازم يكون في حدود ٣١ يوم من النهارده.', 'The move date must be within 31 days of today.'],
  NOT_ASSIGNED: ['العامل مش موزع على الموقع ده (أو على موقعك).', 'The worker is not assigned to this site (or to yours).'],
  FUTURE_DATE: ['مينفعش تسجل حضور ليوم لسه مجاش.', 'You cannot record attendance for a future day.'],
  BACKUP_BAD: ['الملف مش نسخة احتياطية صالحة.', 'This is not a valid backup file.'],
  BACKUP_BIG: ['الملف كبير على الفحص من الشاشة (الحد ٢٫٥ ميجا). افحصه من سطر الأوامر.', 'The file is too big to check here (limit 2.5 MB). Check it from the command line.'],
  BACKUP_TAMPERED: ['الملف اتعدّل أو ناقص: المجموع الرقمي مش مطابق.', 'The file was changed or is incomplete: the checksum does not match.'],
  BACKUP_OTHER: ['النسخة دي بتاعة شركة تانية.', 'This backup belongs to another company.'],
  ACTION_OFF: ['المدير قفل الإجراء ده لدورك.', 'This action has been switched off for your role.'],
  NOT_ALLOWED: ['دورك مش مسموح له بالعملية دي.', 'Your role is not allowed to do this.'],
  SHORT_PASSWORD: ['كلمة السر لازم تكون ٨ حروف على الأقل.', 'The password must be at least 8 characters.'],
  USER_LIMIT: ['وصلت للحد الأقصى من المستخدمين في الباقة. عطّل مستخدم أو اطلب مستخدمين إضافيين.', 'The plan\'s user limit is reached. Disable a user or add extra users.'],
  COMPANY_LIMIT: ['وصلت للحد الأقصى من الشركات في الباقة.', 'The plan\'s company limit is reached.'],
  PLAN_TOO_SMALL: ['الباقة أو العدد الجديد أقل من المستخدمين أو الشركات الحاليين عند العميل.', 'That plan or number is smaller than what the customer already uses.'],
  users_email_key: ['البريد ده مستخدم قبل كده.', 'That email is already used.'],
  SELF_DISABLE: ['مينفعش تعطّل حسابك إنت.', 'You cannot disable your own account.'],
  NOT_OWNER: ['العملية دي لمالك المنصة بس.', 'Only the platform owner can do this.'],
  BAD_TRIAL: ['مدة التجربة من ١ لحد ٩٠ يوم.', 'A trial is 1 to 90 days.'],
  ON_LEAVE: ['العامل في إجازة معتمدة اليوم ده، مينفعش يتسجل حاضر.', 'The worker is on approved leave that day and cannot be recorded as present.'],
  leave_no_overlap: ['العامل عنده إجازة تانية في نفس الأيام (مفتوحة أو معتمدة).', 'The worker already has another leave (open or approved) on those days.'],
  BAD_DATES: ['تاريخ البداية والنهاية مش مظبوطين.', 'The start and end dates are not valid.'],
  PAST_DATE: ['الإجازة مينفعش تبدأ قبل أكتر من ٧ أيام من النهارده.', 'A leave cannot start more than 7 days in the past.'],
  TOO_LONG: ['أطول إجازة في الطلب الواحد ٦٠ يوم.', 'A single leave is at most 60 days.'],
  NO_BALANCE: ['رصيد الإجازة السنوية (٢١ يوم في السنة) مش كفاية.', 'Not enough annual leave left (21 days a year).'],
  BAD_AMOUNT: ['السلفة من ١ لحد ٥٠٠٠، وعدد الأقساط من ١ لحد ٦.', 'An advance is 1 to 5000, paid back in 1 to 6 instalments.'],
  OPEN_ADVANCE: ['العامل عنده سلفة لسه مستنية قرار.', 'This worker already has an advance waiting for a decision.'],
  NO_FLOW: ['مفيش مسار موافقات متظبط لنوع الطلب ده.', 'No approval chain is set up for this kind of request.'],
  NOT_FOUND: ['الطلب مش موجود.', 'The request was not found.'],
  NOT_PENDING: ['الطلب ده خلص أو اتلغى، ومفيش قرار تاني عليه.', 'This request is already finished or cancelled.'],
  NOT_YOUR_TURN: ['مش دورك في الطلب ده.', 'It is not your turn on this request.'],
  ALREADY_DECIDED: ['إنت قررت في مستوى قبل كده في نفس الطلب.', 'You already decided at an earlier level of this request.'],
  NOTE_REQUIRED: ['اكتب السبب.', 'Please write a reason.'],
  ATTENDANCE_CONFLICT: ['العامل متسجل حاضر في يوم من أيام الإجازة، عدّل الحضور الأول.', 'The worker is recorded present on a day of this leave. Fix the attendance first.'],
  PAST_LOCKED: ['الإجازة دي خلصت وبقت تاريخ، مينفعش تتلغى.', 'This leave is over and kept as history.'],
  requests_advance_check: ['السلفة من ١ لحد ٥٠٠٠، وعدد الأقساط من ١ لحد ٦.', 'An advance is 1 to 5000, paid back in 1 to 6 instalments.'],
  requests_leave_check: ['بيانات الإجازة مش مظبوطة.', 'The leave details are not valid.'],
  RUN_LOCKED: ['كشف المرتبات ده معتمد أو مدفوع ومقفول. المالية تقدر ترجّعه للتعديل بسبب مكتوب لو لسه ما اتدفعش.', 'This payroll run is approved or paid and locked. Finance can reopen it with a reason if it is not paid yet.'],
  NO_WAGE: ['فيه عمال في الشهر ده من غير أجر يومي. حدد أجرهم الأول من صفحة الأجور.', 'Some workers in this month have no daily wage. Set it on the wages page first.'],
  ADJ_NO_LINE: ['فيه بدل أو خصم لعامل ملوش سطر في كشف الشهر ده (مفيش حضور ولا إجازة ولا توزيع). امسحه أو صحّح الحضور الأول.', 'An allowance or penalty belongs to a worker with no pay line this month (no attendance, leave or assignment). Remove it or fix the attendance first.'],
  RUN_NOT_FINAL: ['ملف التحويل بيتعمل بعد اعتماد الكشف.', 'The transfer file is available once the run is approved.'],
  DEPT_CYCLE: ['القسم مينفعش يبقى تحت نفسه أو تحت قسم تابع له.', 'A department cannot sit under itself or under one of its own sub-departments.'],
  DEPT_NOT_EMPTY: ['القسم فيه أقسام فرعية أو عمال. انقلهم الأول وبعدين احذفه.', 'The department still has sub-departments or workers. Move them first.'],
  BAD_HEAD: ['رئيس القسم لازم يكون عامل شغال في الشركة.', 'The head must be a working employee of this company.'],
  BAD_CODES: ['اكتب كود واحد على الأقل (لحد ٣٠٠ كود) مفصولين بمسافة أو فاصلة.', 'Enter at least one worker code (up to 300), separated by spaces or commas.'],
  departments_code_check: ['كود القسم حروف إنجليزية كبيرة وأرقام (٢ لحد ١٢).', 'The code is capital letters and digits (2 to 12).'],
  departments_code_unique: ['كود القسم ده موجود قبل كده.', 'That department code already exists.'],
  departments_name_check: ['اسم القسم بين ٢ و ٨٠ حرف بالعربي وبالإنجليزي.', 'The name must be 2 to 80 characters in both languages.'],
  BAD_RATE: ['معامل الإضافي لازم يكون بين ١ و ٣.', 'The overtime factor must be between 1 and 3.'],
  BAD_LIMIT: ['حد السلفة من ١٠٠ لحد ٥٠٠٠، وحد الإجازة أيام صحيحة من ١ لحد ٦٠.', 'The advance limit is 100 to 5000 and the leave limit is whole days from 1 to 60.'],
  adjustments_amount_check: ['المبلغ لازم يكون أكبر من صفر وأقل من أو يساوي ٥٠٠٠.', 'The amount must be above 0 and at most 5000.'],
  adjustments_note_check: ['اكتب سبب البدل أو الخصم (حتى ١٢٠ حرف).', 'Write a reason (up to 120 characters).'],
  NEWER_RUN: ['فيه كشف لشهر أحدث. الكشوفات بتتجهز بالترتيب، احذف الأحدث الأول لو لسه مسودة.', 'A newer month already has a run. Runs are built in order: discard the newer draft first.'],
  BAD_MONTH: ['الشهر لازم يكون الشهر الحالي أو واحد من آخر ١٢ شهر.', 'The month must be this month or one of the last 12.'],
  MONTH_NOT_ENDED: ['الشهر لسه ما خلصش، مينفعش يتعتمد كشفه.', 'The month has not ended yet, so its run cannot be approved.'],
  ATTENDANCE_WAITING: ['فيه حضور في الشهر ده لسه مستني اعتماد. اعتمده الأول وبعدها جهّز الكشف من جديد.', 'Some attendance of this month is still waiting for approval. Approve it, then rebuild the run.'],
  STALE_RUN: ['الأرقام اتغيرت بعد تجهيز الكشف (حضور أو أجر أو إجازة أو سلفة). جهّزه من جديد قبل الاعتماد.', 'The numbers changed after the run was built (attendance, wage, leave or advance). Rebuild it before approving.'],
  EMPTY_RUN: ['الكشف فاضي، مفيش عمال فيه.', 'The run is empty.'],
  MONTH_LOCKED: ['كشف مرتبات الشهر ده معتمد، فالحضور والإجازات بتاعته مقفولة.', 'The payroll of that month is approved, so its attendance and leave are locked.'],
  ADVANCE_STARTED: ['السلفة دي بدأ خصمها من مرتب، مينفعش تتلغى.', 'Deductions of this advance have already started, so it cannot be cancelled.'],
  NOT_DRAFT: ['الكشف مش مسودة.', 'The run is not a draft.'],
  NOT_APPROVED: ['الكشف مش معتمد (أو اتدفع خلاص).', 'The run is not in the approved state (or it is already paid).'],
  NO_FILE: ['اختار ملف الأول.', 'Choose a file first.'],
  FILE_TOO_BIG: ['الملف كبير. الحد ٢ ميجا و٢٠٠٠ صف.', 'The file is too large. The limit is 2 MB and 2000 rows.'],
  TOO_MANY_ROWS: ['الملف فيه أكتر من ٢٠٠٠ صف. قسّمه لأكتر من ملف.', 'The file has more than 2000 rows. Split it into several files.'],
  FILE_BAD: ['الملف مش مقروء. استخدم ملف إكسل (xlsx) أو CSV من القالب.', 'The file cannot be read. Use an Excel (xlsx) or CSV file from the template.'],
  NO_HEADER: ['مش لاقي صف العناوين. لازم عمود «الكود» وعمود واحد على الأقل من (الاسم، المهنة، الأجر). نزّل القالب.', 'No header row found. You need a "Code" column and at least one of name, job or wage. Download the template.'],
  IMPORT_EMPTY: ['الملف مفيهوش صفوف بيانات.', 'The file has no data rows.'],
  IMPORT_HAS_ERRORS: ['فيه صفوف فيها مشاكل. صلّحها في الملف وارفعه تاني، مفيش حاجة اتحفظت.', 'Some rows have problems. Fix them in the file and upload again; nothing was saved.'],
  ALREADY_APPLIED: ['الاستيراد ده اتنفذ قبل كده أو اتلغى.', 'This import was already applied or discarded.'],
  DATE_RANGE: ['التاريخ بعيد عن النهارده أو مش مظبوط (الحد ٣١ يوم، والسجلات مش في المستقبل).', 'The date is too far from today or not valid (31 days at most, and records cannot be in the future).'],
  WORKER_UNKNOWN: ['مفيش عامل بالكود ده.', 'No worker has this code.'],
  WORKER_ENDED: ['العامل ده منتهي خدمته.', 'This worker has left.'],
  ALREADY_HOUSED: ['العامل ساكن في مكان دلوقتي. أنهِ إقامته الأول وبعدين سكّنه في المكان الجديد.', 'This worker already has a place. End that stay first, then place him in the new one.'],
  UNIT_FULL: ['السكن ده كامل، مفيش أسرّة فاضية.', 'This unit is full, there are no free beds.'],
  STAY_ENDED: ['الإقامة دي منتهية خلاص.', 'This stay has already ended.'],
  housing_units_code_unique: ['كود السكن ده مستخدم قبل كده.', 'This housing code is already used.'],
  housing_units_code_check: ['كود السكن حروف إنجليزي وأرقام وشرطة، من ٢ لـ ١٢ خانة (مثلًا CAMP-C).', 'The code is letters, digits and dashes, 2 to 12 characters (for example CAMP-C).'],
  housing_units_name_check: ['اسم السكن بالعربي والإنجليزي، من حرفين لـ ١٢٠ حرف.', 'Give the name in Arabic and English, 2 to 120 characters.'],
  housing_units_capacity_check: ['السعة من ١ لـ ٢٠٠ سرير.', 'The capacity is 1 to 200 beds.'],
  housing_units_rent_check: ['الإيجار الشهري من صفر لحد مليون.', 'The monthly rent is from 0 to 1 million.'],
  VEHICLE_RETIRED: ['المركبة دي خارج الخدمة، مينفعش يتسجل عليها حاجة.', 'This vehicle is retired; nothing can be recorded on it.'],
  ODOMETER_BACK: ['قراءة العداد لازم تكون أكبر من أو تساوي القراءة اللي قبلها، وأقل من اللي بعدها.', 'The odometer reading must not be below the earlier reading or above a later one.'],
  vehicles_plate_unique: ['رقم اللوحة ده مسجّل قبل كده.', 'This plate is already registered.'],
  vehicles_plate_check: ['رقم اللوحة من ٣ لـ ١٥ خانة.', 'The plate is 3 to 15 characters.'],
  vehicles_name_check: ['اسم المركبة بالعربي والإنجليزي، من حرفين لـ ١٢٠ حرف.', 'Give the vehicle name in Arabic and English, 2 to 120 characters.'],
  vehicles_kind_check: ['نوع المركبة مش مظبوط.', 'The vehicle type is not valid.'],
  vehicles_status_check: ['حالة المركبة مش مظبوطة.', 'The vehicle state is not valid.'],
  vehicle_logs_amount_check: ['المبلغ من صفر لحد مليون.', 'The amount is from 0 to 1 million.'],
  vehicle_logs_odometer_check: ['قراءة العداد رقم صحيح موجب.', 'The odometer must be a positive whole number.'],
  vehicle_logs_note_check: ['الملاحظة أقصاها ٣٠٠ حرف.', 'The note is 300 characters at most.'],
  vehicle_logs_kind_check: ['نوع السجل مش مظبوط.', 'The record type is not valid.'],
  CASH_LOW: ['رصيد العهدة مش كفاية للعملية دي.', 'The petty cash balance is not enough for this.'],
  ALREADY_VOIDED: ['القيد ده اتلغى قبل كده.', 'This entry was already voided.'],
  REASON_NEEDED: ['اكتب السبب (٣ حروف على الأقل).', 'Write the reason (3 characters at least).'],
  cash_entries_amount_check: ['المبلغ لازم يكون أكبر من صفر وأقل من أو يساوي مليون.', 'The amount must be above 0 and at most 1 million.'],
  cash_entries_category_check: ['اختار بند المصروف.', 'Choose the expense category.'],
  cash_entries_note_check: ['الملاحظة أقصاها ٣٠٠ حرف.', 'The note is 300 characters at most.'],
  ITEMS_BAD: ['الأصناف مش مظبوطة: من ١ لـ ٣٠ صنف، وكل صنف له اسم وكمية وسعر أرقام صحيحة.', 'The items are not valid: 1 to 30 items, each with a name and a numeric quantity and price.'],
  PO_STATE: ['حالة أمر الشراء مش بتسمح بالعملية دي.', 'The purchase order state does not allow this.'],
  purchase_orders_supplier_check: ['اسم المورد من حرفين لـ ١٢٠ حرف.', 'The supplier name is 2 to 120 characters.'],
  purchase_orders_note_check: ['الملاحظة أقصاها ٣٠٠ حرف.', 'The note is 300 characters at most.'],
  purchase_orders_total_check: ['إجمالي أمر الشراء كبير جدًا (الحد ١٠٠ مليون).', 'The order total is too large (100 million at most).'],
  purchase_items_item_check: ['اسم الصنف من حرفين لـ ١٢٠ حرف.', 'The item name is 2 to 120 characters.'],
  purchase_items_qty_check: ['الكمية لازم تكون أكبر من صفر.', 'The quantity must be above 0.'],
  purchase_items_price_check: ['السعر لازم يكون صفر أو أكتر.', 'The price must be 0 or more.'],
  letters_party_check: ['اسم الجهة من حرفين لـ ١٢٠ حرف.', 'The party name is 2 to 120 characters.'],
  letters_subject_check: ['الموضوع من حرفين لـ ٢٠٠ حرف.', 'The subject is 2 to 200 characters.'],
  letters_note_check: ['الملاحظة أقصاها ٥٠٠ حرف.', 'The note is 500 characters at most.'],
  letters_direction_check: ['اختار وارد أو صادر.', 'Choose incoming or outgoing.'],
  letters_state_check: ['حالة الخطاب مش مظبوطة.', 'The letter state is not valid.'],
  CODE_BAD: ['الكود حروف إنجليزي وأرقام وشرطة، من ٢ لـ ٢٠ خانة (مثلًا E2001).', 'The code is letters, digits and dashes, 2 to 20 characters (for example E2001).'],
  employees_company_id_code_key: ['كود العامل ده مستخدم قبل كده.', 'This worker code is already used.'],
  CONTRACT_DATES: ['تواريخ العقد مش مظبوطة: المحدد له تاريخ نهاية بعد البداية (الحد ٥ سنين)، والمفتوح من غير تاريخ نهاية.', 'The contract dates are not valid: a fixed contract needs an end date after the start (5 years at most), an open one has none.'],
  contracts_one_at_a_time: ['العامل ده عنده عقد في نفس الفترة دي.', 'This worker already has a contract in that period.'],
  contracts_kind_check: ['نوع العقد مش مظبوط.', 'The contract type is not valid.'],
  CAND_FINAL: ['المرشح ده انتهى (اتعيّن أو اترفض).', 'This candidate is finished (hired or rejected).'],
  CAND_STEP: ['المراحل بالترتيب: تقديم ثم مقابلة ثم عرض. أو رفض في أي وقت.', 'Stages go in order: applied, interview, offer. Or reject at any time.'],
  CAND_NOT_OFFER: ['التعيين بيكون من مرحلة «عرض» بس.', 'Hiring is only possible from the offer stage.'],
  candidates_name_check: ['الاسم بالعربي والإنجليزي، من حرفين لـ ١٢٠ حرف.', 'Give the name in Arabic and English, 2 to 120 characters.'],
  candidates_job_check: ['المهنة من حرفين لـ ١٢٠ حرف.', 'The job is 2 to 120 characters.'],
  candidates_source_check: ['مصدر الترشيح مش مظبوط.', 'The source is not valid.'],
  candidates_wage_check: ['الأجر المتوقع من ١ لـ ٢٠٠٠.', 'The expected wage is 1 to 2000.'],
  candidates_note_check: ['الملاحظة أقصاها ٣٠٠ حرف.', 'The note is 300 characters at most.'],
  NO_HIRE_DATE: ['العامل ده تاريخ تعيينه مش مسجل، فمينفعش نحسب له مستحقات.', 'This worker has no hire date, so no settlement can be worked out.'],
  EOS_NO_WAGE: ['العامل ده من غير أجر يومي، حدد أجره الأول علشان نحسب مستحقاته.', 'This worker has no daily wage; set it first so the settlement can be worked out.'],
  SEP_OPEN: ['العامل ده عنده طلب إنهاء خدمة مفتوح.', 'This worker already has an open leaving request.'],
  one_open_separation: ['العامل ده عنده طلب إنهاء خدمة مفتوح.', 'This worker already has an open leaving request.'],
  SEP_STATE: ['حالة الطلب مش بتسمح بالعملية دي.', 'The request state does not allow this.'],
  SEP_NOT_YET: ['آخر يوم عمل لسه ما جاش، مينفعش يتقفل ملف العامل قبله.', 'The last working day has not come yet, so the worker cannot be closed before it.'],
  separations_kind_check: ['نوع الإنهاء مش مظبوط.', 'The leaving type is not valid.'],
  separations_dates_check: ['آخر يوم عمل لازم يكون بعد تاريخ الإخطار أو نفس اليوم.', 'The last working day must not be before the notice date.'],
  separations_reason_check: ['السبب أقصاه ٣٠٠ حرف.', 'The reason is 300 characters at most.'],
  reviews_period_check: ['الفترة بشكل 2026-H1 أو 2026-H2، للسنة دي أو اللي فاتت.', 'The period looks like 2026-H1 or 2026-H2, for this year or last.'],
  reviews_scores_check: ['الدرجات من ١ لـ ٥.', 'Scores are 1 to 5.'],
  reviews_comment_check: ['التعليق أقصاه ٣٠٠ حرف.', 'The comment is 300 characters at most.'],
  reviews_one_per_period: ['العامل ده متقيّم في الفترة دي قبل كده.', 'This worker already has a review for that period.'],
  PROJECT_CLOSED: ['المشروع مقفول. افتحه الأول لو عاوز تعدّل فيه أو تضيف له موقع.', 'The project is closed. Reopen it first to edit it or add a site.'],
  projects_code_unique: ['كود المشروع ده مستخدم قبل كده.', 'This project code is already used.'],
  projects_code_check: ['الكود حروف إنجليزي وأرقام وشرطة، من ٢ لـ ١٢ خانة (مثلًا P-104).', 'The code is letters, digits and dashes, 2 to 12 characters (for example P-104).'],
  projects_name_check: ['اسم المشروع بالعربي والإنجليزي، من حرفين لـ ١٢٠ حرف.', 'Give the project name in Arabic and English, 2 to 120 characters.'],
  projects_budget_check: ['الميزانية لازم تكون أكبر من صفر وأقل من ١٠٠ مليون.', 'The budget must be above 0 and below 100 million.'],
  projects_dates_check: ['تاريخ النهاية لازم يكون بعد تاريخ البداية.', 'The end date must not be before the start date.'],
  projects_state_check: ['حالة المشروع مش مظبوطة.', 'The project state is not valid.'],
  daily_wage_check: ['الأجر اليومي لازم يكون أكبر من صفر وأقل من أو يساوي ٢٠٠٠.', 'The daily wage must be above 0 and at most 2000.'],
  attendance_overtime_check: ['الإضافي من ٠ لحد ٦ ساعات، ومفيش إضافي لغايب.', 'Overtime is 0 to 6 hours, and none for an absent worker.'],
  attendance_check: ['الإضافي من ٠ لحد ٦ ساعات، ومفيش إضافي لغايب.', 'Overtime is 0 to 6 hours, and none for an absent worker.'],
};
export function explain(e: any): string {
  const text = `${e?.constraint ?? ''} ${e?.message ?? ''}`;
  return Object.keys(messages).find((k) => text.includes(k)) ?? 'unknown';
}
export const message = (code: string, lang: string) =>
  (messages[code] ?? ['حصل خطأ ومتحفظش حاجة.', 'Something went wrong; nothing was saved.'])[lang === 'ar' ? 0 : 1];

// what the green box says after a successful change, keyed by the database function that did the work
const successes: Record<string, [string, string]> = {
  submit_request: ['اتبعت الطلب.', 'Request sent.'],
  decide_request: ['اتسجل القرار.', 'Decision recorded.'],
  cancel_request: ['اتلغى الطلب.', 'Request cancelled.'],
  payroll_build: ['اتجهّز كشف المرتبات.', 'The payroll run is ready.'],
  payroll_approve: ['اتعتمد الكشف.', 'Run approved.'],
  payroll_pay: ['اتسجّل الدفع (محاكاة).', 'Payment recorded (simulated).'],
  payroll_reopen: ['رجع الكشف للتعديل.', 'Run sent back for changes.'],
  payroll_discard: ['اتمسحت المسودة.', 'Draft discarded.'],
  set_wage: ['اتحفظ الأجر اليومي.', 'Daily wage saved.'],
  add_department: ['اتضاف القسم.', 'Department added.'],
  set_department: ['اتحفظ القسم.', 'Department saved.'],
  remove_department: ['اتحذف القسم.', 'Department removed.'],
  set_employee_department: ['اتنقل العمال للقسم.', 'Workers moved.'],
  add_adjustment: ['اتضاف البند.', 'Item added.'],
  remove_adjustment: ['اتشال البند.', 'Item removed.'],
  set_pay_rules: ['اتحفظت قواعد الرواتب.', 'Pay rules saved.'],
  create_project: ['اتعمل المشروع.', 'Project created.'],
  update_project: ['اتحفظت بيانات المشروع.', 'Project saved.'],
  set_project_state: ['اتغيّرت حالة المشروع.', 'Project status changed.'],
  link_site: ['اتحدّث ربط الموقع.', 'Site link updated.'],
  import_stage: ['اتقرأ الملف، راجع المعاينة قبل التطبيق.', 'File read; review the preview before applying.'],
  import_apply: ['اتطبّق الاستيراد.', 'Import applied.'],
  import_discard: ['اتلغى الاستيراد.', 'Import discarded.'],
  hr_add_user: ['اتضاف المستخدم.', 'User added.'],
  hr_set_user_active: ['اتحدّثت حالة المستخدم.', 'User status updated.'],
  add_housing_unit: ['اتضافت وحدة السكن.', 'Housing unit added.'],
  house_worker: ['اتسكّن العامل.', 'Worker housed.'],
  end_stay: ['انتهت الإقامة.', 'Stay ended.'],
  add_vehicle: ['اتضافت المركبة.', 'Vehicle added.'],
  set_vehicle: ['اتحدّثت المركبة.', 'Vehicle updated.'],
  log_vehicle: ['اتسجّل السجل.', 'Record saved.'],
  cash_add: ['اتسجّلت حركة العهدة.', 'Petty-cash entry saved.'],
  cash_void: ['اتلغت الحركة بسبب مكتوب.', 'Entry voided with a reason.'],
  create_po: ['اتبعت أمر الشراء للاعتماد.', 'Purchase order sent for approval.'],
  decide_po: ['اتسجّل القرار على أمر الشراء.', 'Decision recorded on the order.'],
  receive_po: ['اتسجّل الاستلام.', 'Receipt recorded.'],
  cancel_po: ['اتلغى أمر الشراء.', 'Order cancelled.'],
  add_letter: ['اتسجّلت المراسلة.', 'Letter logged.'],
  set_letter_state: ['اتحدّثت حالة المراسلة.', 'Letter status updated.'],
  add_candidate: ['اتضاف المرشح.', 'Candidate added.'],
  move_candidate: ['اتنقل المرشح للمرحلة اللي بعدها.', 'Candidate moved on.'],
  hire_candidate: ['اتعيّن العامل.', 'Worker hired.'],
  add_contract: ['اتسجّل العقد.', 'Contract saved.'],
  request_separation: ['اتسجّل طلب إنهاء الخدمة.', 'Separation requested.'],
  decide_separation: ['اتسجّل القرار.', 'Decision recorded.'],
  cancel_separation: ['اتلغى الطلب.', 'Request cancelled.'],
  complete_separation: ['اتنفّذ إنهاء الخدمة.', 'Separation completed.'],
  add_review: ['اتسجّل التقييم.', 'Review saved.'],
  set_permission: ['اتحدّثت الصلاحية.', 'Permission updated.'],
  owner_create_tenant: ['اتعمل العميل.', 'Customer created.'],
  owner_add_company: ['اتضافت الشركة.', 'Company added.'],
  owner_set_plan: ['اتغيّرت الباقة.', 'Plan changed.'],
  owner_update_plan: ['اتحدّثت الباقة.', 'Plan updated.'],
  owner_set_status: ['اتغيّرت حالة العميل.', 'Customer status changed.'],
  owner_extend_trial: ['اتمدّدت التجربة.', 'Trial extended.'],
};
export const successFor = (code: string | undefined, lang: string) => (code && successes[code] ? successes[code][lang === 'ar' ? 0 : 1] : '');
