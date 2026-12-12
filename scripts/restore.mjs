// Restores a full backup into a NEW database: npm run restore -- /path/full.dump new_database_name
// It never writes into a database that already exists, so live data cannot be wiped by mistake.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import pg from 'pg';

const ADMIN = process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres@localhost:5433/postgres';
const [file, target] = process.argv.slice(2);
if (!file || !target || !/^\w+$/.test(target)) { console.error('usage: npm run restore -- /path/to/file.dump new_database_name'); process.exit(2); }
if (!existsSync(file)) { console.error('no such file: ' + file); process.exit(1); }
const root = new pg.Client({ connectionString: ADMIN });
await root.connect();
if ((await root.query('select 1 from pg_database where datname = $1', [target])).rowCount) { console.error(`database "${target}" already exists; choose a new name`); await root.end(); process.exit(1); }
await root.query(`create database ${target}`);
await root.query(`do $$ begin create role app_user login password 'app_local_only'; exception when duplicate_object then null; end $$`);
await root.end();
const u = new URL(ADMIN); u.pathname = '/' + target;
try { execFileSync('pg_restore', ['--no-owner', '--exit-on-error', '--dbname', u.href, file], { stdio: 'inherit' }); }
catch { console.error('restore failed; the new database was left for inspection: ' + target); process.exit(1); }
console.log(`restored ${file} into database ${target}`);
