import { requireUser } from '../../../../lib/app';

// text starting with = + - @ would run as a formula in Excel
const cell = (v: any) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };

// SIMULATED bank transfer file: one line per worker with a positive net. The account column is a made-up reference, not a real account.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser(['finance']);
  const rid = Number((await params).id);
  if (!Number.isInteger(rid)) return new Response('Not found', { status: 404 });
  if (!u.can('payroll_bank_file')) return new Response('Switched off for your role', { status: 403 });
  const [run] = await u.q("select to_char(month, 'YYYY-MM') ym from payroll_runs where id = $1", [rid]);
  if (!run) return new Response('Not found', { status: 404 });
  let rows: any[];
  try { rows = await u.q('select seq, code, name_ar, name_en, net::float net from payroll_bank_file($1)', [rid]); }
  catch (e: any) { return new Response(String(e.message).includes('RUN_NOT_FINAL') ? 'Approve the run first' : 'Not found', { status: String(e.message).includes('RUN_NOT_FINAL') ? 409 : 404 }); }
  const t = u.t;
  const head = [t('م', 'No.'), t('كود العامل', 'Worker code'), t('الاسم', 'Name'), t('مرجع الحساب (وهمي)', 'Account reference (made up)'), t('المبلغ', 'Amount'), t('العملة', 'Currency'), t('ملاحظة', 'Note')];
  const note = t('محاكاة: مش ملف بنك حقيقي', 'SIMULATION: not a real bank file');
  const total = rows.reduce((s, r) => s + Math.round(r.net * 100), 0) / 100;
  const lines = [head, ...rows.map((r) => [r.seq, r.code, u.name(r), `DEMO-${r.code}`, r.net.toFixed(2), 'SAR', note]),
    ['', '', t(`الإجمالي (${rows.length} عامل)`, `Total (${rows.length} workers)`), '', total.toFixed(2), 'SAR', note]];
  const csv = lines.map((l) => l.map(cell).join(',')).join('\r\n');
  return new Response('﻿' + csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="SIMULATED-bank-transfer-${run.ym}.csv"` } });
}
