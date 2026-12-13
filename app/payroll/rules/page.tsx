import Link from 'next/link';
import { savePayRules } from '../../../lib/actions';
import { requireUser } from '../../../lib/app';
import Shell from '../../shell';

export default async function Rules({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, me } = u;
  const sp = await searchParams;
  const [r] = await q('select overtime_multiplier::float ot, advance_from::float adv, leave_from::float lv from pay_rules()');
  const canEdit = me.role === 'hr' && u.can('set_pay_rules');
  return (
    <Shell u={u} path="/payroll" title={t('قواعد الرواتب وحدود الاعتماد', 'Pay rules and approval limits')} sp={sp}>
      <p className="mb-3"><Link href="/payroll">{t('← رجوع للكشوفات', '← Back to payroll')}</Link></p>
      <section className="panel">
        <header><h2>{t('القواعد الحالية', 'Current rules')}</h2></header>
        <form action={savePayRules} className="p-3 d-flex flex-column gap-3" style={{ maxWidth: 640 }}>
          <label className="d-flex flex-column">
            <b>{t('معامل الإضافي', 'Overtime factor')}</b>
            <span className="small text-secondary">{t('ساعة الإضافي = الأجر ÷ ٨ × المعامل. الكشوف اللي اتجهزت قبل التغيير بتفضل بمعاملها، والمسودات لازم تتجهز من جديد.', 'An overtime hour pays wage ÷ 8 × the factor. Runs built before a change keep their factor; drafts must be rebuilt.')}</span>
            <input className="form-control ltr mt-1" style={{ width: 140 }} type="number" name="overtime" min="1" max="3" step="0.05" defaultValue={r.ot} required disabled={!canEdit} />
          </label>
          <label className="d-flex flex-column">
            <b>{t('السلفة اللي من عندها تحتاج اعتماد المالية', 'Advance amount that also needs finance')}</b>
            <span className="small text-secondary">{t('السلفة أقل من الحد ده بيعتمدها الموارد البشرية بس.', 'Below this amount, HR alone approves.')}</span>
            <input className="form-control ltr mt-1" style={{ width: 140 }} type="number" name="advance_from" min="100" max="5000" step="50" defaultValue={r.adv} required disabled={!canEdit} />
          </label>
          <label className="d-flex flex-column">
            <b>{t('الإجازة اللي من عدد أيام معين تحتاج اعتماد المالية', 'Leave length that also needs finance (days)')}</b>
            <span className="small text-secondary">{t('الإجازة الأقصر بيعتمدها الموارد البشرية بس.', 'Shorter leave is approved by HR alone.')}</span>
            <input className="form-control ltr mt-1" style={{ width: 140 }} type="number" name="leave_from" min="1" max="60" step="1" defaultValue={r.lv} required disabled={!canEdit} />
          </label>
          <div className="small text-secondary">{t('التغيير بيطبق على الطلبات الجديدة بس. الطلبات المفتوحة بتكمل بمسارها القديم.', 'A change applies to new requests only. Requests already open keep their chain.')}</div>
          {canEdit ? <div><button className="btn btn-primary">{t('احفظ', 'Save')}</button></div>
            : <div className="small text-secondary">{t('الموارد البشرية بس هي اللي تعدّل القواعد.', 'Only HR can change the rules.')}</div>}
        </form>
      </section>
    </Shell>
  );
}
