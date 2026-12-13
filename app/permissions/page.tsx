import { setPermission } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';

const AREAS: Record<string, [string, string]> = { payroll: ['المرتبات', 'Payroll'], projects: ['المشاريع', 'Projects'], workers: ['استيراد العمال', 'Worker import'], housing: ['السكن', 'Housing'], vehicles: ['المركبات', 'Vehicles'], cash: ['العهدة النقدية', 'Petty cash'], purchases: ['المشتريات', 'Purchases'], letters: ['المراسلات', 'Letters'], lifecycle: ['دورة حياة العامل', 'Worker life cycle'], backup: ['النسخ الاحتياطي', 'Backup'], departments: ['الأقسام', 'Departments'] };
const ACTIONS: Record<string, [string, string]> = {
  backup_export: ['تحميل نسخة احتياطية', 'Download a backup'],
  payroll_bank_file: ['ملف التحويل البنكي (محاكاة)', 'Simulated bank transfer file'],
  add_department: ['إضافة قسم', 'Add a department'], set_department: ['تعديل قسم', 'Edit a department'], remove_department: ['حذف قسم', 'Remove a department'], set_employee_department: ['نقل عمال لقسم', 'Move workers to a department'],
  set_wage: ['تعديل الأجر اليومي', 'Change daily wage'], payroll_build: ['إنشاء كشف مرتبات', 'Build a payroll run'], payroll_discard: ['حذف كشف لم يُعتمد', 'Discard a draft run'],
  add_adjustment: ['إضافة بدل أو خصم', 'Add an allowance or penalty'], remove_adjustment: ['حذف بدل أو خصم', 'Remove an allowance or penalty'], set_pay_rules: ['تعديل قواعد الرواتب وحدود الاعتماد', 'Change pay rules and approval limits'],
  payroll_approve: ['اعتماد الكشف', 'Approve a run'], payroll_pay: ['تسجيل الصرف', 'Mark as paid'], payroll_reopen: ['إعادة فتح كشف', 'Reopen a run'],
  create_project: ['إنشاء مشروع', 'Create a project'], update_project: ['تعديل مشروع', 'Edit a project'], set_project_state: ['تغيير حالة المشروع', 'Change project state'], link_site: ['ربط موقع بمشروع', 'Link a site to a project'],
  import_stage: ['رفع ملف إكسل للعمال', 'Upload a workers file'], import_apply: ['تطبيق الاستيراد', 'Apply an import'],
  add_housing_unit: ['إضافة وحدة سكن', 'Add a housing unit'], house_worker: ['تسكين عامل', 'Place a worker'], end_stay: ['إنهاء إقامة', 'End a stay'],
  add_vehicle: ['إضافة مركبة', 'Add a vehicle'], set_vehicle: ['تعديل مركبة', 'Edit a vehicle'], log_vehicle: ['تسجيل عداد أو صيانة', 'Log odometer or service'],
  cash_add: ['تسجيل حركة عهدة', 'Record a cash entry'], cash_void: ['إلغاء حركة عهدة', 'Void a cash entry'],
  create_po: ['إنشاء أمر شراء', 'Create a purchase order'], decide_po: ['اعتماد أو رفض أمر شراء', 'Decide a purchase order'], receive_po: ['استلام أمر شراء', 'Receive a purchase order'], cancel_po: ['إلغاء أمر شراء', 'Cancel a purchase order'],
  add_letter: ['تسجيل مراسلة', 'Record a letter'], set_letter_state: ['تغيير حالة مراسلة', 'Change letter state'],
  add_contract: ['إضافة عقد', 'Add a contract'], add_candidate: ['إضافة مرشح', 'Add a candidate'], move_candidate: ['نقل مرشح لمرحلة', 'Move a candidate'], hire_candidate: ['تعيين مرشح', 'Hire a candidate'],
  request_separation: ['طلب إنهاء خدمة', 'Request leaving'], decide_separation: ['اعتماد أو رفض إنهاء الخدمة', 'Decide leaving'], cancel_separation: ['إلغاء طلب إنهاء خدمة', 'Cancel a leaving request'], complete_separation: ['إقفال ملف عامل', 'Close a worker'], add_review: ['إضافة تقييم أداء', 'Add a review'],
};

export default async function Permissions({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t } = u;
  const sp = await searchParams;
  const rows = await q('select * from permission_list()');
  const roleName = (r: string) => (r === 'hr' ? t('شؤون العاملين', 'HR') : t('المالية', 'Finance'));
  const off = rows.filter((r: any) => !r.allowed).length;
  const areas = Array.from(new Set(rows.map((r: any) => r.area))) as string[];
  return (
    <Shell u={u} path="/permissions" title={t('الصلاحيات', 'Permissions')} sp={sp}>
      <p className="text-secondary small">{t('كل إجراء مهم ليه مفتاح لكل دور. قفل المفتاح بيشيل الزر من الشاشة وبيمنع الإجراء من قاعدة البيانات نفسها. التقفيل بيشيل بس، مفيش حاجة بتتفتح لدور مش مسموح له أصلاً. وصفحة الصلاحيات دي نفسها مش ممكن تتقفل.', 'Every important action has a switch for its role. Switching it off removes the button and the database refuses the action too. Switching off only takes away; nothing is opened to a role that was not allowed before. This page itself can never be switched off.')}</p>
      <div className="row g-3 mb-3"><div className="col-6 col-lg-3"><div className="stat"><span className="small">{t('إجراءات مقفولة', 'Switched off')}</span><b className="fs-4">{off}</b></div></div></div>
      {areas.map((a) => <section className="panel" key={a}><header><h2>{AREAS[a] ? t(AREAS[a][0], AREAS[a][1]) : a}</h2></header>
        <div className="table-wrap"><table className="table"><tbody>
          {rows.filter((r: any) => r.area === a).map((r: any) => <tr key={r.action}>
            <td>{ACTIONS[r.action] ? t(ACTIONS[r.action][0], ACTIONS[r.action][1]) : r.action}</td><td><span className="tag">{roleName(r.role)}</span></td>
            <td>{r.allowed ? <span className="tag ok">{t('مسموح', 'Allowed')}</span> : <span className="tag block">{t('مقفول', 'Off')}</span>}</td>
            <td><form action={setPermission}><input type="hidden" name="action" value={r.action} /><input type="hidden" name="allow" value={r.allowed ? '0' : '1'} />
              <button className="btn btn-sm btn-outline-secondary">{r.allowed ? t('اقفل', 'Switch off') : t('افتح', 'Switch on')}</button></form></td></tr>)}
        </tbody></table></div></section>)}
    </Shell>
  );
}
