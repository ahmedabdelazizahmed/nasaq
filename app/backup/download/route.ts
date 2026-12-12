import { redirect } from 'next/navigation';
import { explain, requireUser } from '../../../lib/app';
import { packBackup } from '../../../lib/backup.mjs';

export async function GET() {
  const { db } = await requireUser(['hr']);
  let file: Buffer;
  try {
    const data = await db(async (c) => (await c.query('select backup_export() d')).rows[0].d);
    file = packBackup(data);
  } catch (e) { redirect('/backup?error=' + explain(e)); }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(file), { headers: { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="company-backup-${day}.json.gz"`, 'cache-control': 'no-store' } });
}
