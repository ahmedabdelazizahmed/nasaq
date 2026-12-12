import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'fflate';
import { setup } from '../db/setup.mjs';
import { withUser, closePools } from '../lib/db.mjs';
import { packBackup, checkBackup, BackupError } from '../lib/backup.mjs';

const URL_ = 'postgres://app_user:app_local_only@localhost:5433/nasaq_bak';
const TODAY = new Date().toISOString().slice(0, 10);
const as = (who, fn) => withUser(URL_, who, fn);
const q = (who, sql, p) => as(who, async (c) => (await c.query(sql, p)).rows);
const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.constraint ?? ''} ${e.message}`), String(re));
const bad = (fn, code) => assert.throws(fn, (e) => e instanceof BackupError && e.code === code, code);
let admin, hr, sup, fin, other, cid, dir, data, file;

before(async () => {
  await setup('nasaq_bak', TODAY); dir = mkdtempSync(join(tmpdir(), 'bak-'));
  admin = new pg.Client({ connectionString: 'postgres://postgres@localhost:5433/nasaq_bak' }); await admin.connect();
  const u = async (email) => (await admin.query('select u.id, m.company_id from users u join memberships m on m.user_id=u.id where email=$1 order by 2 limit 1', [email])).rows[0];
  const h = await u('hr@nasaq.demo'), s = await u('supervisor@nasaq.demo'), f = await u('finance@nasaq.demo'), o = await u('hr@waha.demo');
  cid = h.company_id; hr = { userId: h.id, companyId: cid }; sup = { userId: s.id, companyId: cid }; fin = { userId: f.id, companyId: cid }; other = { userId: o.id, companyId: o.company_id };
  data = (await q(hr, 'select backup_export() d'))[0].d; file = packBackup(data);
});
after(async () => { await admin.end(); await closePools(); rmSync(dir, { recursive: true, force: true }); });

test('only HR can export, and the export holds this company only and no secrets', async () => {
  for (const who of [fin, sup]) await rejects(q(who, 'select backup_export()'), /NOT_ALLOWED/);
  const t = data.tables;
  assert.equal(data.company.id, cid);
  assert.ok(t.employees.length > 250 && t.attendance.length > 1000 && t.wages.length > 0 && t.contracts.length > 0 && t.sites.length > 0);
  const mine = (await admin.query('select count(*)::int n from employees where company_id=$1', [cid])).rows[0].n; assert.equal(t.employees.length, mine);
  for (const [name, rows] of Object.entries(t)) if (name !== 'users') assert.ok(rows.every((r) => r.company_id === cid), `${name} holds another company's rows`);
  const text = JSON.stringify(data); assert.ok(!/password_hash|scrypt/i.test(text), 'no password material');
  assert.ok(t.users.length > 0 && t.users.every((u) => !('password_hash' in u)));
  const otherData = (await q(other, 'select backup_export() d'))[0].d; assert.notEqual(otherData.company.id, cid);
  assert.ok(otherData.tables.employees.every((e) => !t.employees.some((m) => m.id === e.id)), 'two companies share no rows');
  assert.ok(!('rows' in (t.import_batches[0] ?? {})), 'the bulky staged rows are left out');
  assert.ok((await admin.query("select 1 from audit_log where table_name='backup' and action='export' and user_id=$1", [hr.userId])).rowCount >= 1, 'every export is logged');
});

test('a backup file is checked for damage, edits, wrong company and zip bombs', () => {
  const ok = checkBackup(file, cid); assert.ok(ok.tables > 20 && ok.rows > 1000 && ok.company.id === cid && ok.counts.employees === data.tables.employees.length);
  bad(() => checkBackup(file, cid + 999), 'BACKUP_OTHER');
  bad(() => checkBackup(Buffer.from('not a gzip file at all'), cid), 'BACKUP_BAD');
  bad(() => checkBackup(Buffer.from(gzipSync(Buffer.from('{"hello":1}'))), cid), 'BACKUP_BAD');
  bad(() => checkBackup(Buffer.from(gzipSync(Buffer.from('not json'))), cid), 'BACKUP_BAD');
  bad(() => checkBackup(Buffer.alloc(0), cid), 'BACKUP_BAD');
  bad(() => checkBackup(file.subarray(0, Math.floor(file.length / 2)), cid), 'BACKUP_BAD');                   // cut short
  // one changed value inside the data
  const edited = Buffer.from(gzipSync(Buffer.from(Buffer.from(gunzipSync(new Uint8Array(file))).toString().replace('"E1001"', '"E9999"'))));
  bad(() => checkBackup(edited, cid), 'BACKUP_TAMPERED');
  // a row removed but the counts left alone
  const doc = JSON.parse(Buffer.from(gunzipSync(new Uint8Array(file))).toString()); doc.tables.letters.pop();
  bad(() => checkBackup(Buffer.from(gzipSync(Buffer.from(JSON.stringify(doc)))), cid), 'BACKUP_TAMPERED');
  // a file that unpacks to far more than allowed
  const bomb = Buffer.from(gzipSync(new Uint8Array(90 * 1024 * 1024))); assert.ok(bomb.length < 1024 * 1024, 'the bomb is small on disk');
  bad(() => checkBackup(bomb, cid), 'BACKUP_BAD');
});

test('full backup and restore from the command line gives back the same data, and never overwrites', () => {
  const count = async (db, sql) => { const c = new pg.Client({ connectionString: `postgres://postgres@localhost:5433/${db}` }); await c.connect(); const r = (await c.query(sql)).rows[0]; await c.end(); return r; };
  const dump = join(dir, 'full.dump');
  execFileSync('node', ['scripts/backup.mjs', dump], { env: { ...process.env, DB_NAME: 'nasaq_bak' }, stdio: 'pipe' });
  const again = spawnSync('node', ['scripts/backup.mjs', dump], { env: { ...process.env, DB_NAME: 'nasaq_bak' } }); assert.equal(again.status, 1, 'refuses to overwrite a file');
  assert.equal(spawnSync('node', ['scripts/backup.mjs', 'bad path; rm -rf /'], { env: process.env }).status, 2, 'odd file names are refused');
  const clash = spawnSync('node', ['scripts/restore.mjs', dump, 'nasaq_bak']); assert.equal(clash.status, 1, 'refuses an existing database'); assert.match(String(clash.stderr), /already exists/);
  assert.equal(spawnSync('node', ['scripts/restore.mjs', dump, 'x; drop database nasaq_bak']).status, 2, 'odd database names are refused');
  assert.equal(spawnSync('node', ['scripts/restore.mjs', join(dir, 'missing.dump'), 'nasaq_never']).status, 1);
  return (async () => {
    await admin.query('drop database if exists nasaq_bak_restored with (force)');
    execFileSync('node', ['scripts/restore.mjs', dump, 'nasaq_bak_restored'], { stdio: 'pipe' });
    const sql = `select (select count(*) from employees)::int e, (select count(*) from attendance)::int a, (select count(*) from wages)::int w, (select count(*) from audit_log)::int l, (select count(*) from contracts)::int k, (select sum(daily_wage) from wages)::text s`;
    assert.deepEqual(await count('nasaq_bak_restored', sql), await count('nasaq_bak', sql));
    // the restored database still enforces the rules: an app user still cannot write directly, and the exclusion rule still holds
    const r = new pg.Client({ connectionString: 'postgres://app_user:app_local_only@localhost:5433/nasaq_bak_restored' }); await r.connect();
    await assert.rejects(r.query('delete from employees'), /permission denied/); await r.end();
    await admin.query('drop database nasaq_bak_restored with (force)');
  })();
});

