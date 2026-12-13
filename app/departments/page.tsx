import { addDepartment, moveToDepartment, removeDepartment, saveDepartment } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field } from '../field';

type Dept = { id: number; code: string; name_ar: string; name_en: string; parent_id: number | null; head_code: string | null; head_ar: string | null; head_en: string | null; own: number };

export default async function Departments({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows: Dept[] = await q(`select d.id, d.code, d.name_ar, d.name_en, d.parent_id, h.code head_code, h.name_ar head_ar, h.name_en head_en,
      (select count(*) from employees e where e.department_id = d.id and e.status <> 'ended')::int own
    from departments d left join employees h on h.id = d.head_id order by d.code`);
  const [unset] = await q(`select count(*)::int n from employees where department_id is null and status <> 'ended'`);
  // depth-first walk so children sit under their parent; totals include everything below
  const kids = (id: number | null) => rows.filter((r) => r.parent_id === id);
  const total = (r: Dept): number => r.own + kids(r.id).reduce((a, k) => a + total(k), 0);
  const flat: { r: Dept; depth: number }[] = [];
  const walk = (id: number | null, depth: number) => kids(id).forEach((r) => { flat.push({ r, depth }); walk(r.id, depth + 1); });
  walk(null, 0);
  const edit = me.role === 'hr';
  const opt = (skip?: number) => rows.filter((r) => r.id !== skip).map((r) => <option key={r.id} value={r.id}>{r.code} — {name(r)}</option>);
  return (
    <Shell u={u} path="/departments" title={t('الأقسام والهيكل التنظيمي', 'Departments and structure')} sp={sp}>
      <p className="text-secondary small">{t('الأقسام بتتفرّع تحت بعض زي الهيكل التنظيمي. الرقم الكبير هو كل العمال تحت القسم بما فيهم الأقسام الفرعية.', 'Departments nest like an organisation chart. The big number counts every worker under the department, sub-departments included.')}</p>
      {edit && u.can('add_department') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ قسم جديد', '+ New department')}</summary>
        <form action={addDepartment} className="row g-2 p-3 border-top">
          <Field label={t('الكود', 'Code')} id="code" col="col-md-2"><input id="code" className="form-control ltr" name="code" required maxLength={12} placeholder="OPS" /></Field>
          <Field label={t('الاسم بالعربي', 'Name (Arabic)')} id="name_ar" col="col-md-4"><input id="name_ar" className="form-control" name="name_ar" required maxLength={80} /></Field>
          <Field label={t('الاسم بالإنجليزي', 'Name (English)')} id="name_en" col="col-md-4"><input id="name_en" className="form-control ltr" name="name_en" required maxLength={80} /></Field>
          <Field label={t('يتبع قسم (اختياري)', 'Under (optional)')} id="parent" col="col-md-4"><select id="parent" className="form-select" name="parent"><option value="">—</option>{opt()}</select></Field>
          <Field label={t('كود رئيس القسم (اختياري)', 'Head’s worker code (optional)')} id="head" col="col-md-3"><input id="head" className="form-control ltr" name="head" maxLength={12} /></Field>
          <div className="col-12"><button className="btn btn-primary">{t('احفظ القسم', 'Save department')}</button></div>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t(`الهيكل (${rows.length} قسم)`, `Structure (${rows.length} departments)`)}</h2><span className="small text-secondary">{t(`عمال من غير قسم: ${unset.n}`, `Workers with no department: ${unset.n}`)}</span></header>
        {flat.length === 0 ? <Empty text={t('لسه مفيش أقسام.', 'No departments yet.')} /> : <div className="table-wrap"><table className="table"><thead><tr>
          <th>{t('القسم', 'Department')}</th><th>{t('الكود', 'Code')}</th><th>{t('رئيس القسم', 'Head')}</th><th className="num">{t('عمال مباشرين', 'Direct')}</th><th className="num">{t('الإجمالي', 'Total')}</th>{edit && <th />}
        </tr></thead><tbody>
          {flat.map(({ r, depth }) => <tr key={r.id}>
            <td style={{ paddingInlineStart: `${0.75 + depth * 1.5}rem` }}>{depth > 0 && <span className="text-secondary">└ </span>}<strong>{name(r)}</strong></td>
            <td><span className="ltr">{r.code}</span></td>
            <td>{r.head_code ? <>{t(r.head_ar ?? '', r.head_en ?? '')} <span className="ltr text-secondary small">{r.head_code}</span></> : '—'}</td>
            <td className="num">{r.own}</td><td className="num"><strong>{total(r)}</strong></td>
            {edit && <td>{u.can('set_department') || u.can('remove_department') ? <details><summary className="btn btn-sm btn-outline-secondary">{t('تعديل', 'Edit')}</summary>
              <div className="p-2 border rounded mt-1" style={{ minWidth: 280 }}>
                {u.can('set_department') && <form action={saveDepartment} className="d-flex flex-column gap-1">
                  <input type="hidden" name="id" value={r.id} />
                  <input className="form-control form-control-sm" name="name_ar" defaultValue={r.name_ar} required maxLength={80} aria-label={t('الاسم بالعربي', 'Name (Arabic)')} />
                  <input className="form-control form-control-sm ltr" name="name_en" defaultValue={r.name_en} required maxLength={80} aria-label={t('الاسم بالإنجليزي', 'Name (English)')} />
                  <select className="form-select form-select-sm" name="parent" defaultValue={r.parent_id ?? ''} aria-label={t('يتبع', 'Under')}><option value="">—</option>{opt(r.id)}</select>
                  <input className="form-control form-control-sm ltr" name="head" defaultValue={r.head_code ?? ''} placeholder={t('كود رئيس القسم', 'Head code')} maxLength={12} />
                  <button className="btn btn-sm btn-primary">{t('احفظ', 'Save')}</button>
                </form>}
                {u.can('remove_department') && <form action={removeDepartment} className="mt-2"><input type="hidden" name="id" value={r.id} /><button className="btn btn-sm btn-outline-danger">{t('احذف القسم (لو فاضي)', 'Remove (only if empty)')}</button></form>}
              </div></details> : null}</td>}
          </tr>)}
        </tbody></table></div>}
      </section>
      {edit && u.can('set_employee_department') && rows.length > 0 && <section className="panel">
        <header><h2>{t('نقل عمال لقسم', 'Move workers to a department')}</h2></header>
        <form action={moveToDepartment} className="p-3 d-flex flex-wrap gap-2 align-items-end">
          <label className="d-flex flex-column small flex-grow-1">{t('أكواد العمال (مسافة أو فاصلة بينهم)', 'Worker codes (separated by spaces or commas)')}<textarea className="form-control ltr" name="codes" rows={2} required placeholder="E1001 E1002 E1003" /></label>
          <label className="d-flex flex-column small">{t('القسم', 'Department')}<select className="form-select" name="dept"><option value="">{t('— من غير قسم —', '— no department —')}</option>{opt()}</select></label>
          <button className="btn btn-primary">{t('انقل', 'Move')}</button>
        </form>
      </section>}
    </Shell>
  );
}
