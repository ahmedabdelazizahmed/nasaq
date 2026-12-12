// Full database backup (every customer): npm run backup -- /path/full.dump
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';

const ADMIN = new URL(process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres@localhost:5433/postgres');
const [file] = process.argv.slice(2);
const source = process.env.DB_NAME ?? 'nasaq';
if (!file || !/^[\w./-]+$/.test(file)) { console.error('usage: npm run backup -- /path/to/file.dump'); process.exit(2); }
if (!/^\w+$/.test(source)) { console.error('bad database name'); process.exit(2); }
if (existsSync(file)) { console.error('refusing to overwrite an existing file: ' + file); process.exit(1); }
const u = new URL(ADMIN); u.pathname = '/' + source;
execFileSync('pg_dump', ['--format=custom', '--no-owner', '--file', file, u.href], { stdio: 'inherit' });
console.log(`backup written: ${file} (${statSync(file).size} bytes) from database ${source}`);
