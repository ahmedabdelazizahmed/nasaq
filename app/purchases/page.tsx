import { cancelPo, createPo, decidePo, receivePo } from '../../lib/actions';
import { requireUser } from '../../lib/app';
import Shell from '../shell';
import { Empty, Field, money } from '../field';
import { ltr } from '../../lib/reports.mjs';

export default async function Purchases({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name, me } = u;
  const sp = await searchParams;
  const rows = await q(`select o.id, o.code, o.supplier, o.total::float total, o.state, o.note, o.decision_note, o.created_by, to_char(o.created_at, 'YYYY-MM-DD') d, p.code p_code, p.name_ar p_ar, p.name_en p_en,
      (select json_agg(json_build_object('item', i.item, 'qty', i.qty::float, 'price', i.unit_price::float) order by i.id) from purchase_items i where i.po_id = o.id) items
    from purchase_orders o left join projects p on p.id = o.project_id order by (o.state = 'submitted') desc, o.id desc limit 100`);
  const projects = me.role === 'hr' ? await q(`select id, code, name_ar, name_en from projects where state = 'active' order by code`) : [];
  const S: Record<string, [string, string]> = { submitted: ['follow', t('مستني اعتماد المالية', 'Waiting for finance')], approved: ['ok', t('معتمد، مستني الاستلام', 'Approved, waiting to be received')], received: ['ok', t('اتسلّم', 'Received')], rejected: ['block', t('مرفوض', 'Rejected')], cancelled: ['', t('ملغي', 'Cancelled')] };
  const open = rows.filter((r) => r.state === 'submitted' || r.state === 'approved').reduce((s, r) => s + r.total, 0);
  return (
    <Shell u={u} path="/purchases" title={t('المشتريات', 'Purchases')} sp={sp}>
      <p className="text-secondary small">{t('شؤون العاملين بتطلب، والمالية بتعتمد أو ترفض (مش نفس الشخص اللي طلب)، وبعدين شؤون العاملين بتأكد الاستلام.', 'HR requests, finance approves or rejects (never the person who asked), then HR confirms receipt.')}</p>
      {me.role === 'hr' && u.can('create_po') && <details className="panel">
        <summary className="p-3 fw-bold" style={{ cursor: 'pointer' }}>{t('+ أمر شراء جديد', '+ New purchase order')}</summary>
        <form action={createPo} className="p-3 border-top">
          <div className="row g-2 mb-2">
            <Field label={t('المورد', 'Supplier')} id="supplier" col="col-md-5"><input id="supplier" className="form-control" name="supplier" required minLength={2} maxLength={120} /></Field>
            <Field label={t('المشروع (اختياري)', 'Project (optional)')} id="project" col="col-md-4"><select id="project" className="form-select" name="project"><option value="">—</option>{projects.map((p: any) => <option key={p.id} value={p.id}>{p.code} {name(p)}</option>)}</select></Field>
            <Field label={t('ملاحظة', 'Note')} id="note" col="col-md-3"><input id="note" className="form-control" name="note" maxLength={300} /></Field>
          </div>
          <div className="small fw-bold mb-1">{t('الأصناف (لحد ٨، الفاضي بيتتجاهل)', 'Items (up to 8, empty rows are ignored)')}</div>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <div className="row g-2 mb-1" key={i}>
            <div className="col-6"><input className="form-control form-control-sm" name={'item' + i} maxLength={120} placeholder={t('الصنف', 'Item')} aria-label={t(`الصنف ${i}`, `Item ${i}`)} required={i === 1} /></div>
            <div className="col-3"><input className="form-control form-control-sm ltr" type="number" name={'qty' + i} min="0.01" max="1000000" step="0.01" placeholder={t('الكمية', 'Qty')} aria-label={t(`الكمية ${i}`, `Quantity ${i}`)} required={i === 1} /></div>
            <div className="col-3"><input className="form-control form-control-sm ltr" type="number" name={'price' + i} min="0" max="10000000" step="0.01" placeholder={t('سعر الوحدة', 'Unit price')} aria-label={t(`سعر الوحدة ${i}`, `Unit price ${i}`)} required={i === 1} /></div>
          </div>)}
          <button className="btn btn-primary mt-2">{t('ابعت للاعتماد', 'Submit for approval')}</button>
        </form>
      </details>}
      <section className="panel">
        <header><h2>{t(`أوامر الشراء (${rows.length})`, `Purchase orders (${rows.length})`)}</h2><span className="small text-secondary">{t('مفتوح (مستني أو معتمد)', 'Open (waiting or approved)')}: <span className="ltr">{money(open)}</span></span></header>
        {rows.length === 0 ? <Empty text={t('مفيش أوامر شراء.', 'No purchase orders.')} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t('الرقم', 'No.')}</th><th>{t('المورد', 'Supplier')}</th><th>{t('المشروع', 'Project')}</th><th>{t('الإجمالي', 'Total')}</th><th>{t('الحالة', 'State')}</th><th>{t('الإجراء', 'Action')}</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}>
            <td><span className="ltr">{r.code}</span><div className="small text-secondary"><span className="ltr">{ltr(r.d)}</span></div></td>
            <td>{r.supplier}<details><summary className="small text-secondary" style={{ cursor: 'pointer' }}>{t(`${r.items.length} أصناف`, `${r.items.length} items`)}</summary>
              <ul className="small m-0 ps-3">{r.items.map((i: any, k: number) => <li key={k}>{i.item}: <span className="ltr">{i.qty} × {money(i.price)}</span></li>)}</ul>{r.note && <div className="small">{r.note}</div>}</details></td>
            <td>{r.p_code ? <><span className="ltr small">{r.p_code}</span> {t(r.p_ar, r.p_en)}</> : ''}</td>
            <td className="num"><span className="ltr">{money(r.total)}</span></td>
            <td><span className={'tag ' + S[r.state][0]}>{S[r.state][1]}</span>{r.decision_note && <div className="small text-secondary">{r.decision_note}</div>}</td>
            <td>
              {me.role === 'finance' && u.can('decide_po') && r.state === 'submitted' && (r.created_by === u.session.userId ? <span className="small text-secondary">{t('إنت اللي طلبته', 'You requested it')}</span> :
                <div className="d-flex flex-wrap gap-1">
                  <form action={decidePo}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="ok" value="1" /><button className="btn btn-sm btn-primary">{t('اعتمد', 'Approve')}</button></form>
                  <form action={decidePo} className="d-flex gap-1"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="ok" value="0" /><input className="form-control form-control-sm" style={{ maxWidth: 120 }} name="note" placeholder={t('سبب الرفض', 'Reason')} required minLength={3} maxLength={200} aria-label={t('سبب الرفض', 'Rejection reason')} /><button className="btn btn-sm btn-outline-secondary">{t('ارفض', 'Reject')}</button></form></div>)}
              {me.role === 'hr' && u.can('receive_po') && r.state === 'approved' && <form action={receivePo}><input type="hidden" name="id" value={r.id} /><button className="btn btn-sm btn-primary">{t('تأكيد الاستلام', 'Confirm receipt')}</button></form>}
              {me.role === 'hr' && u.can('cancel_po') && r.state === 'submitted' && r.created_by === u.session.userId && <form action={cancelPo}><input type="hidden" name="id" value={r.id} /><button className="btn btn-sm btn-outline-secondary">{t('إلغاء الطلب', 'Cancel')}</button></form>}
            </td></tr>)}
        </tbody></table></div>}
      </section>
    </Shell>
  );
}
