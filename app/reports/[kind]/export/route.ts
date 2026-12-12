import { KINDS, buildReport, validMonth } from '../../../../lib/reports.mjs';
import { csvText, xlsxBuffer } from '../../../../lib/xlsx.mjs';
import { requireUser } from '../../../../lib/app';

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { q, lang, me } = await requireUser(['hr', 'finance']);
  const { kind } = await params;
  if (!(kind in KINDS)) return new Response('Not found', { status: 404 });
  const url = new URL(req.url);
  const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
  const month = validMonth(url.searchParams.get('month')) ?? new Date().toISOString().slice(0, 7);
  const rep = await buildReport(kind, { q, lang, role: me.role, month });
  if (!rep || rep.message) return new Response(rep?.message ?? 'Not found', { status: 404 });
  const file = `${kind}${rep.month ? '-' + rep.month : ''}.${format}`;                 // ASCII only
  const head = { 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' };
  if (format === 'csv') return new Response(csvText(rep), { headers: { ...head, 'content-type': 'text/csv; charset=utf-8' } });
  return new Response(new Uint8Array(xlsxBuffer(rep)), { headers: { ...head, 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
}
