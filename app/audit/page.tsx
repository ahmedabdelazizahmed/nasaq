import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { Empty } from '../field';

const PER = 50;
const LABELS: Record<string, [string, string]> = {
  attendance: ['الحضور', 'Attendance'], assignments: ['التوزيع على المواقع', 'Assignments'], requests: ['الطلبات', 'Requests'], approval_steps: ['خطوات الموافقة', 'Approval steps'],
  wages: ['الأجور', 'Wages'], payroll_runs: ['كشوف المرتبات', 'Payroll runs'], projects: ['المشاريع', 'Projects'], sites: ['المواقع', 'Sites'], employees: ['العمال', 'Workers'],
  housing_units: ['وحدات السكن', 'Housing units'], housing_stays: ['إقامات السكن', 'Housing stays'], vehicles: ['المركبات', 'Vehicles'], vehicle_logs: ['سجل المركبات', 'Vehicle logs'],
  cash_entries: ['العهدة النقدية', 'Petty cash'], purchase_orders: ['أوامر الشراء', 'Purchase orders'], letters: ['المراسلات', 'Letters'], contracts: ['العقود', 'Contracts'],
  candidates: ['المرشحون', 'Candidates'], separations: ['إنهاء الخدمة', 'Leaving'], reviews: ['التقييمات', 'Reviews'], import_batches: ['استيراد إكسل', 'Excel import'], permission_denials: ['الصلاحيات', 'Permissions'], payroll_adjustments: ['بدلات وخصومات', 'Allowances and penalties'], pay_settings: ['قواعد الرواتب', 'Pay rules'], approval_flows: ['حدود الاعتماد', 'Approval limits'], backup: ['النسخ الاحتياطي', 'Backup'], departments: ['الأقسام', 'Departments'],
};
const ACTIONS: Record<string, [string, string]> = { insert: ['إضافة', 'Add'], update: ['تعديل', 'Change'], delete: ['حذف', 'Delete'], apply: ['تطبيق', 'Apply'], export: ['تصدير', 'Export'], discard: ['إلغاء', 'Discard'] };
const SKIP = new Set(['id', 'tenant_id', 'company_id', 'created_at', 'updated_at']);

function show(v: any) { if (v === null || v === undefined) return '—'; if (typeof v === 'object') return JSON.stringify(v); const s = String(v); return s.length > 60 ? s.slice(0, 60) + '…' : s; }

export default async function Audit({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, lang } = u;
  const sp = await searchParams;
  const val = (k: string) => (typeof sp?.[k] === 'string' ? sp[k] : '');
  const page = Math.max(1, Math.min(1000, Number(val('page')) || 1));
  const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(val(k)) ? val(k) : null);
  const user = /^\d+$/.test(val('user')) ? Number(val('user')) : null;
  const tbl = val('table').replace(/[^a-z_]/g, '').slice(0, 40);
  const rows = await q('select * from audit_view($1,$2,$3,$4,$5,$6)', [tbl || null, user, date('from'), date('to'), PER, (page - 1) * PER]);
  const filters = await q('select * from audit_filters()');
  const tables = filters.filter((f: any) => f.kind === 'table'), users = filters.filter((f: any) => f.kind === 'user');
  const total = rows[0] ? Number(rows[0].total) : 0, pages = Math.max(1, Math.ceil(total / PER));
  const tl = (n: string) => (LABELS[n] ? t(LABELS[n][0], LABELS[n][1]) : n);
  const link = (p: number) => { const sq = new URLSearchParams({ table: tbl, user: user ? String(user) : '', from: date('from') || '', to: date('to') || '', page: String(p) }); return '/audit?' + sq.toString(); };
  const changes = (r: any) => {
    if (r.action === 'insert' || r.action === 'apply') { const a = r.after || {}; return Object.keys(a).filter((k) => !SKIP.has(k)).slice(0, 4).map((k) => k + ': ' + show(a[k])); }
    if (r.action === 'update' && r.before && r.after) return Object.keys(r.after).filter((k) => !SKIP.has(k) && JSON.stringify(r.before[k]) !== JSON.stringify(r.after[k])).map((k) => k + ': ' + show(r.before[k]) + ' ← ' + show(r.after[k]));
    return [];
  };
  return (
    <Shell u={u} path="/audit" title={t('سجل المراجعة', 'Audit log')} sp={sp}>
      <p className="text-secondary small">{t('كل إضافة أو تعديل مهم بيتسجل تلقائياً: مين عمله ومتى. السجل للقراءة بس ومحدش يقدر يعدّل فيه أو يمسحه.', 'Every important change is recorded automatically: who and when. The log is read only; nobody can edit or delete it.')}</p>
      <form method="get" className="row g-2 mb-3 align-items-end panel p-3">
        <div className="col-md-3"><label className="form-label small" htmlFor="table">{t('القسم', 'Area')}</label>
          <select id="table" name="table" className="form-select" defaultValue={tbl}><option value="">{t('الكل', 'All')}</option>{tables.map((x: any) => <option key={x.value} value={x.value}>{tl(x.value)}</option>)}</select></div>
        <div className="col-md-3"><label className="form-label small" htmlFor="user">{t('المستخدم', 'User')}</label>
          <select id="user" name="user" className="form-select" defaultValue={user ?? ''}><option value="">{t('الكل', 'All')}</option>{users.map((x: any) => <option key={x.value} value={x.value}>{lang === 'ar' ? x.label_ar : x.label_en}</option>)}</select></div>
        <div className="col-md-2"><label className="form-label small" htmlFor="from">{t('من', 'From')}</label><input id="from" name="from" type="date" className="form-control ltr" defaultValue={date('from') || ''} /></div>
        <div className="col-md-2"><label className="form-label small" htmlFor="to">{t('إلى', 'To')}</label><input id="to" name="to" type="date" className="form-control ltr" defaultValue={date('to') || ''} /></div>
        <div className="col-md-2"><button className="btn btn-primary w-100">{t('تصفية', 'Filter')}</button></div>
      </form>
      <section className="panel"><header><h2>{t('السجل', 'Log')} <span className="small text-secondary">(<span className="ltr">{total}</span>)</span></h2></header>
        {rows.length === 0 ? <Empty text={t('مفيش سجلات بالتصفية دي.', 'No entries for this filter.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الوقت', 'Time')}</th><th>{t('المستخدم', 'User')}</th><th>{t('القسم', 'Area')}</th><th>{t('الإجراء', 'Action')}</th><th>{t('التفاصيل', 'Details')}</th></tr></thead><tbody>
          {rows.map((r: any) => <tr key={String(r.id)}>
            <td className="num"><span className="ltr small">{new Date(r.at).toISOString().replace('T', ' ').slice(0, 16)}</span></td>
            <td>{(lang === 'ar' ? r.user_name_ar : r.user_name_en) || t('النظام', 'System')}</td>
            <td>{tl(r.table_name)} <span className="ltr small text-secondary">#{r.row_id}</span></td>
            <td>{ACTIONS[r.action] ? t(ACTIONS[r.action][0], ACTIONS[r.action][1]) : r.action}</td>
            <td className="small">{changes(r).map((c, i) => <div key={i} dir="ltr" style={{ textAlign: "left" }}>{c}</div>)}</td></tr>)}</tbody></table></div>}
        {pages > 1 && <div className="d-flex gap-2 justify-content-center p-3">
          {page > 1 && <a className="btn btn-sm btn-outline-secondary" href={link(page - 1)}>{t('السابق', 'Previous')}</a>}
          <span className="small align-self-center">{t('صفحة', 'Page')} <span className="ltr">{page} / {pages}</span></span>
          {page < pages && <a className="btn btn-sm btn-outline-secondary" href={link(page + 1)}>{t('التالي', 'Next')}</a>}</div>}
      </section>
    </Shell>
  );
}
