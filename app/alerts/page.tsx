import Link from 'next/link';
import { requireUser } from '../../lib/app';
import { ltr } from '../../lib/reports.mjs';
import Shell from '../shell';

export default async function Alerts({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { q, t, name } = u;
  const sp = await searchParams;
  const rows = await q(`select a.code, a.severity, a.n, a.ref, a.extra from alert_list() a order by case a.severity when 'block' then 0 when 'follow' then 1 else 2 end, a.code, a.ref`);
  // one readable sentence and a place to go, per kind of alert
  const text = (a0: any): [string, string] => {
    const a = { ...a0, extra: a0.extra ? ltr(a0.extra) : a0.extra };       // dates, months and codes keep their own order inside Arabic text
    switch (a.code) {
      case 'BUDGET_OVER': return [t(`مشروع ${a.extra} عدّى ميزانية العمالة (${a.n}٪ منها اتصرف).`, `Project ${a.extra} is over its labor budget (${a.n}% used).`), `/projects/${a.ref}`];
      case 'BUDGET_NEAR': return [t(`مشروع ${a.extra} وصل ${a.n}٪ من ميزانية العمالة.`, `Project ${a.extra} has used ${a.n}% of its labor budget.`), `/projects/${a.ref}`];
      case 'NO_WAGE': return [t(`${a.n} عامل شغال من غير أجر يومي، ومش هيتجهز كشف مرتبات لحد ما تحدده.`, `${a.n} active workers have no daily wage; a payroll run cannot be built until it is set.`), '/payroll/wages'];
      case 'ATT_MISSING': return [t(`${a.n} عامل مسجل عليهم موقع ومفيش لهم حضور يوم ${a.extra}.`, `${a.n} assigned workers have no attendance for ${a.extra}.`), `/attendance?site=${a.ref}&date=${a.extra}`];
      case 'ATT_WAITING': return [t(`${a.n} حضور لسه مستني اعتماد (الأقدم ${a.extra}).`, `${a.n} attendance records are waiting for approval (oldest ${a.extra}).`), '/'];
      case 'REQ_STALE': return [t(`${a.n} طلب إجازة أو سلفة مستني قرار من أكتر من ٣ أيام.`, `${a.n} leave or advance requests have waited more than 3 days.`), '/requests'];
      case 'PAYROLL_MISSING': return [t(`كشف مرتبات ${a.extra} لسه ما اتجهزش.`, `The payroll of ${a.extra} has not been built yet.`), '/payroll'];
      case 'PAYROLL_APPROVE': return [t(`كشف ${a.extra} مسودة ومستني اعتماد المالية.`, `The ${a.extra} run is a draft waiting for finance approval.`), `/payroll/${a.ref}`];
      case 'PAYROLL_PAY': return [t(`كشف ${a.extra} معتمد ومستني تسجيل الدفع.`, `The ${a.extra} run is approved and waiting to be marked paid.`), `/payroll/${a.ref}`];
      case 'SITE_NO_PROJECT': return [t(`موقع «${a.extra}» عليه ${a.n} يوم حضور معتمد ومش مربوط بمشروع.`, `Site "${a.extra}" has ${a.n} approved days and no project.`), '/projects'];
      case 'PO_APPROVE': return [t(`${a.n} أمر شراء مستني اعتماد المالية (الأقدم ${a.extra}).`, `${a.n} purchase orders are waiting for finance approval (oldest ${a.extra}).`), '/purchases'];
      case 'CASH_LOW': return [t(`رصيد العهدة النقدية قليل: ${a.extra}.`, `The petty cash balance is low: ${a.extra}.`), '/cash'];
      case 'LETTER_OLD': return [t(`${a.n} خطاب مفتوح من أكتر من ١٤ يوم (الأقدم ${a.extra}).`, `${a.n} letters have been open for more than 14 days (oldest ${a.extra}).`), '/letters?show=open'];
      case 'SEP_APPROVE': return [t(`${a.n} طلب إنهاء خدمة مستني اعتماد المالية.`, `${a.n} leaving requests are waiting for finance approval.`), '/separations'];
      case 'SEP_DUE': return [t(`${a.n} عامل جه آخر يوم عمل له (من ${a.extra}) وملفه لسه مش مقفول.`, `${a.n} workers have reached their last working day (from ${a.extra}) and are not closed yet.`), '/separations'];
      case 'CONTRACT_ENDING': return [t(`${a.n} عقد محدد بينتهي خلال ٣٠ يوم (أقربهم ${a.extra}).`, `${a.n} fixed contracts end within 30 days (earliest ${a.extra}).`), '/contracts'];
      case 'NO_CONTRACT': return [t(`${a.n} عامل شغال من غير عقد مسجل.`, `${a.n} active workers have no contract on record.`), '/contracts'];
      default: return [a.code, '/'];
    }
  };
  const tag: Record<string, [string, string]> = { block: ['block', t('يوقف شغل', 'Blocks work')], follow: ['follow', t('محتاج متابعة', 'Needs follow-up')], info: ['', t('للعلم', 'For your information')] };
  return (
    <Shell u={u} path="/alerts" title={t('التنبيهات', 'Alerts')} sp={sp}>
      {rows.length === 0 ? <div className="alert alert-success">{t('مفيش تنبيهات دلوقتي.', 'No alerts right now.')}</div>
        : <section className="panel"><table className="table"><tbody>
          {rows.map((a: any, i: number) => { const [msg, href] = text(a);
            return <tr key={i}><td style={{ width: 150 }}><span className={'tag ' + tag[a.severity][0]}>{tag[a.severity][1]}</span></td><td>{msg}</td><td className="text-end"><Link className="btn btn-sm btn-outline-secondary" href={href}>{t('افتح', 'Open')}</Link></td></tr>; })}
        </tbody></table></section>}
      <p className="text-secondary small">{t('التنبيهات بتتحسب لحظة فتح الصفحة من البيانات الحالية، ومفيش إرسال لرسائل خارجية.', 'Alerts are worked out from current data when you open the page; nothing is sent outside the app.')}</p>
    </Shell>
  );
}
