import Link from 'next/link';
import { requireUser, today } from '../lib/app';
import { workingDays } from '../db/seed.mjs';
import Shell from './shell';

export default async function MonthClose({ searchParams }) {
  const u = await requireUser(['hr']);
  const { q, t, name } = u;
  const now = today(), past = workingDays(now).filter((d) => d < now);
  const missing = await q(`select s.id, s.name_ar, s.name_en, array_agg(d::text order by d) days
    from sites s cross join unnest($1::date[]) d
    where not exists (select 1 from attendance a where a.site_id = s.id and a.work_date = d and a.state in ('submitted','approved'))
    group by s.id order by count(*) desc`, [past]);
  const pending = await q(`select s.id, s.name_ar, s.name_en, a.work_date, count(*)::int n, sum(a.overtime)::float ot
    from attendance a join sites s on s.id = a.site_id where a.state = 'submitted' group by s.id, a.work_date order by a.work_date, s.id`);
  const loose = await q(`select e.id, e.code, e.name_ar, e.name_en, e.job_ar, e.job_en from employees e
    where e.status = 'active' and not exists (select 1 from assignments a where a.employee_id = e.id and a.during @> $1::date) order by e.code`, [now]);
  const docs = await q(`select d.kind, d.expires_on, (d.expires_on - $1::date)::int left_days, e.code, e.name_ar, e.name_en
    from documents d join employees e on e.id = d.employee_id where d.expires_on <= $1::date + 30 and e.status <> 'ended' order by d.expires_on`, [now]);
  const kinds = { iqama: t('إقامة', 'Residency'), passport: t('جواز', 'Passport'), work_permit: t('رخصة عمل', 'Work permit'), insurance: t('تأمين', 'Insurance') };
  const missingDays = missing.reduce((n, m) => n + m.days.length, 0);
  const waiting = pending.reduce((n, p) => n + p.n, 0);
  const short = (d: string) => d.slice(8) + '/' + d.slice(5, 7);
  const stats = [
    ['#missing', missingDays, t('أيام حضور ناقصة', 'Missing site days'), 'var(--bad)'],
    ['#pending', waiting, t('سجلات بانتظار اعتمادك', 'Records awaiting approval'), 'var(--warn)'],
    ['#loose', loose.length, t('عمال من غير موقع', 'Workers with no site'), 'var(--warn)'],
    ['#docs', docs.length, t('وثائق انتهت أو قربت', 'Documents expired or due'), 'var(--bad)'],
  ];
  return (
    <Shell u={u} path="/" title={t('إيه اللي مانعني أقفل الشهر؟', 'What stops me closing the month?')} sp={await searchParams}>
      <div className="row g-3 mb-4">
        {stats.map(([href, n, label, c]) => (
          <div className="col-6 col-xl-3" key={href as string}><a className="stat" href={href as string} style={{ ['--c' as any]: c }}><b className="num">{n}</b>{label}</a></div>
        ))}
      </div>
      <div className="row g-3">
        <div className="col-xl-6">
          <section className="panel" id="missing"><header><h2>{t('مواقع مبعتتش الحضور', 'Sites that have not sent attendance')}</h2></header>
            <table className="table"><thead><tr><th>{t('الموقع', 'Site')}</th><th>{t('الأيام الناقصة', 'Missing days')}</th><th /></tr></thead><tbody>
              {missing.map((m) => <tr key={m.id}><td className="fw-semibold">{name(m)}</td><td className="num">{m.days.map((d) => <span key={d} className="badge text-bg-danger me-1" dir="ltr">{short(d)}</span>)}</td>
                <td className="text-end"><Link className="btn btn-sm btn-outline-secondary" href={`/attendance?site=${m.id}&date=${m.days[0]}`}>{t('افتح', 'Open')}</Link></td></tr>)}
              {!missing.length && <tr><td colSpan={3} className="text-success">{t('كل المواقع بعتت.', 'Every site has sent.')}</td></tr>}
            </tbody></table></section>
          <section className="panel" id="pending"><header><h2>{t('حضور وإضافي بانتظار الاعتماد', 'Attendance and overtime awaiting approval')}</h2></header>
            <table className="table"><thead><tr><th>{t('الموقع', 'Site')}</th><th>{t('اليوم', 'Day')}</th><th>{t('السجلات', 'Records')}</th><th>{t('ساعات إضافي', 'Overtime h')}</th><th /></tr></thead><tbody>
              {pending.map((p) => <tr key={p.id + p.work_date}><td className="fw-semibold">{name(p)}</td><td className="num" dir="ltr">{short(p.work_date)}</td><td className="num">{p.n}</td><td className="num">{p.ot}</td>
                <td className="text-end"><Link className="btn btn-sm btn-primary" href={`/attendance?site=${p.id}&date=${p.work_date}`}>{t('راجع', 'Review')}</Link></td></tr>)}
              {!pending.length && <tr><td colSpan={5} className="text-success">{t('مفيش حاجة معلقة.', 'Nothing pending.')}</td></tr>}
            </tbody></table></section>
        </div>
        <div className="col-xl-6">
          <section className="panel" id="docs"><header><h2>{t('وثائق انتهت أو تنتهي خلال ٣٠ يوم', 'Documents expired or due in 30 days')}</h2></header>
            <table className="table"><thead><tr><th>{t('العامل', 'Worker')}</th><th>{t('الوثيقة', 'Document')}</th><th>{t('الحالة', 'Status')}</th></tr></thead><tbody>
              {docs.map((d) => <tr key={d.code + d.kind}><td>{name(d)} <span className="text-secondary small" dir="ltr">{d.code}</span></td><td>{kinds[d.kind]}</td>
                <td>{d.left_days < 0 ? <span className="badge text-bg-danger">{t(`انتهت من ${-d.left_days} يوم`, `Expired ${-d.left_days}d ago`)}</span> : <span className="badge text-bg-warning">{t(`باقي ${d.left_days} يوم`, `${d.left_days}d left`)}</span>}</td></tr>)}
            </tbody></table></section>
          <section className="panel" id="loose"><header><h2>{t('عمال من غير موقع', 'Workers with no site')}</h2><Link href="/employees?loose=1" className="btn btn-sm btn-outline-secondary">{t('وزّعهم', 'Assign them')}</Link></header>
            <table className="table"><tbody>{loose.map((e) => <tr key={e.id}><td>{name(e)} <span className="text-secondary small" dir="ltr">{e.code}</span></td><td>{name(e, 'job')}</td></tr>)}
              {!loose.length && <tr><td className="text-success">{t('الكل موزع.', 'Everyone is assigned.')}</td></tr>}</tbody></table></section>
        </div>
      </div>
    </Shell>
  );
}
