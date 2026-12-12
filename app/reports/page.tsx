import Link from 'next/link';
import { KINDS } from '../../lib/reports.mjs';
import { requireUser } from '../../lib/app';
import Shell from '../shell';

const about: Record<string, [string, string]> = {
  summary: ['أرقام الشهر في صفحة واحدة: الحضور والغياب والإجازات والتكلفة وحالة الكشف.', 'The month on one page: attendance, leave, cost and the state of the payroll run.'],
  attendance: ['لكل عامل: أيام الحضور والغياب والإجازات والإضافي وأيام غير مسجلة.', 'Per worker: days present, absent, on leave, overtime and days not recorded.'],
  projects: ['ميزانية كل مشروع وما اتصرف منها وتكلفة الشهر.', 'Each project budget, what was spent and the cost of the month.'],
  payroll: ['كشف المرتبات التفصيلي للشهر (لو متجهز).', 'The detailed payroll of the month (when a run exists).'],
  leave: ['طلبات الإجازة اللي بتمس الشهر وحالتها.', 'Leave requests touching the month, and their state.'],
  cash: ['كل قيود العهدة المسجّلة في الشهر، تغذية ومصروف، وصافي الحركة.', 'Every posted petty-cash entry of the month, top-ups and expenses, with the net.'],
  purchases: ['أوامر الشراء اللي اتطلبت في الشهر وحالتها وإجماليها.', 'Purchase orders raised in the month, their state and total.'],
  workers: ['كل العمال بالموقع والأجر، بنفس شكل ملف الاستيراد علشان تعدّل وترفع.', 'All workers with site and wage, in the import file shape so you can edit and upload.'],
  advances: ['كل السلف، واللي اتخصم منها والمتبقي.', 'All advances, what was deducted and what is left.'],
};

export default async function Reports({ searchParams }) {
  const u = await requireUser(['hr', 'finance']);
  const { t, lang } = u;
  const sp = await searchParams;
  return (
    <Shell u={u} path="/reports" title={t('التقارير', 'Reports')} sp={sp}>
      <p className="text-secondary small">{t('كل تقرير بيتنزّل إكسل أو CSV، وبيتطبع أو يتحفظ PDF من المتصفح.', 'Every report downloads as Excel or CSV, and prints or saves as PDF from the browser.')}</p>
      <div className="row g-3">
        {Object.entries(KINDS).filter(([k]) => k !== 'workers' || u.me.role === 'hr').map(([k, d]: any) => <div className="col-md-6 col-xl-4" key={k}>
          <Link href={`/reports/${k}`} className="stat" style={{ textDecoration: 'none' }}>
            <span className="fw-bold">{d[lang]}</span>
            <span className="small text-secondary d-block mt-1">{about[k][lang === 'ar' ? 0 : 1]}</span>
          </Link></div>)}
      </div>
    </Shell>
  );
}
