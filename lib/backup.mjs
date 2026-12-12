import { createHash } from 'node:crypto';
import { Gunzip, gzipSync } from 'fflate';

export const FORMAT = 'nasaq-backup-v1';
const MAX_UNPACKED = 80 * 1024 * 1024;           // a backup that unpacks to more than this is refused (decompression bomb guard)
const sha = (s) => createHash('sha256').update(s).digest('hex');

// the file = gzip of one JSON text; "sha256" covers the tables text, so any edit to the data is detected
export function packBackup(data, now = new Date()) {
  const tables = JSON.stringify(data.tables);
  const counts = Object.fromEntries(Object.entries(data.tables).map(([k, v]) => [k, v.length]));
  const body = JSON.stringify({ format: FORMAT, exported_at: now.toISOString(), company: data.company, counts, sha256: sha(tables) }).slice(0, -1) + ',"tables":' + tables + '}';
  return Buffer.from(gzipSync(Buffer.from(body, 'utf8')));
}

export class BackupError extends Error { constructor(code) { super(code); this.code = code; } }

// reads a backup file and checks it; changes nothing. Returns what is inside.
export function checkBackup(buf, companyId) {
  let text;
  try {
    const parts = []; let total = 0;                         // inflate piece by piece and stop as soon as it grows past the limit
    const g = new Gunzip((chunk) => { total += chunk.length; if (total > MAX_UNPACKED) throw new BackupError('BACKUP_BAD'); parts.push(Buffer.from(chunk)); });
    g.push(new Uint8Array(buf), true);
    text = Buffer.concat(parts).toString('utf8');
  } catch (e) { throw e instanceof BackupError ? e : new BackupError('BACKUP_BAD'); }
  let doc;
  try { doc = JSON.parse(text); } catch { throw new BackupError('BACKUP_BAD'); }
  if (!doc || doc.format !== FORMAT || typeof doc.tables !== 'object' || doc.tables === null || typeof doc.sha256 !== 'string' || !doc.company || typeof doc.counts !== 'object') throw new BackupError('BACKUP_BAD');
  const i = text.indexOf('"tables":'); const tablesText = text.slice(i + 9, -1);
  if (sha(tablesText) !== doc.sha256) throw new BackupError('BACKUP_TAMPERED');
  for (const [k, v] of Object.entries(doc.tables)) if (!Array.isArray(v) || (doc.counts[k] ?? -1) !== v.length) throw new BackupError('BACKUP_TAMPERED');
  if (companyId != null && doc.company.id !== companyId) throw new BackupError('BACKUP_OTHER');
  const rows = Object.values(doc.tables).reduce((a, v) => a + v.length, 0);
  return { exportedAt: doc.exported_at, company: doc.company, tables: Object.keys(doc.tables).length, rows, counts: doc.counts };
}
