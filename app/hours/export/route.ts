import { requireUser, today } from '../../../lib/app';
import { hoursSql } from '../query';

// text starting with = + - @ would run as a formula in Excel
const cell = (v: any) => { let s = String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };

export async function GET() {
  const { q, t, name } = await requireUser(['hr', 'finance']);
  const month = today().slice(0, 7);
  const rows = await q(hoursSql, [month]);
  const head = [t('الكود', 'Code'), t('الاسم', 'Name'), t('أيام حضور', 'Days present'), t('أيام غياب', 'Days absent'), t('ساعات إضافي', 'Overtime hours')];
  const csv = [head, ...rows.map((r) => [r.code, name(r), r.present, r.absent, r.overtime])].map((l) => l.map(cell).join(',')).join('\r\n');
  return new Response('﻿' + csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="approved-hours-${month}.csv"` } });
}
