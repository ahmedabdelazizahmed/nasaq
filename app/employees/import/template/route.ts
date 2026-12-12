import { TEMPLATE_HEADERS } from '../../../../lib/import.mjs';
import { xlsxBuffer } from '../../../../lib/xlsx.mjs';
import { requireUser } from '../../../../lib/app';

export async function GET() {
  const { lang } = await requireUser(['hr']);
  const ar = lang === 'ar';
  const h = TEMPLATE_HEADERS[lang];
  const file = xlsxBuffer({
    rtl: ar, sheet: ar ? 'العمال' : 'Workers', title: ar ? 'قالب استيراد العمال' : 'Worker import template',
    note: ar ? 'اكتب كل عامل في صف تحت العناوين. المطلوب: الكود والاسم بالعربي والمهنة بالعربي للعامل الجديد. الباقي اختياري. الموقع باسمه زي ما هو في النظام. التاريخ بشكل 2026-01-31.'
             : 'One worker per row under the headings. A new worker needs the code, Arabic name and Arabic job. The rest is optional. Use the site name as it is in the system. Dates look like 2026-01-31.',
    columns: h.map((label, i) => ({ label, type: i === 6 ? 'money' : 'text', width: i === 0 ? 12 : 24 })), rows: [],
  });
  return new Response(new Uint8Array(file), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="workers-template.xlsx"', 'cache-control': 'no-store' } });
}
