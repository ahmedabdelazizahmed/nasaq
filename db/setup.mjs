// Rebuilds the local database with fictional data. Never point this at a database you care about.
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { seed, seedRequests, seedModules, seedLifecycle } from './seed.mjs';

const ADMIN = process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres@localhost:5433/postgres';
export async function setup(dbName = 'nasaq', today) {
  const root = new pg.Client({ connectionString: ADMIN });
  await root.connect();
  await root.query(`drop database if exists ${dbName} with (force)`);
  await root.query(`create database ${dbName}`);
  await root.query(`do $$ begin create role app_user login password 'app_local_only'; exception when duplicate_object then null; end $$`);
  await root.end();
  const u = new URL(ADMIN); u.pathname = '/' + dbName;
  const db = new pg.Client({ connectionString: u.href });
  await db.connect();
  await db.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const day = today ?? new Date().toISOString().slice(0, 10);
  const who = await seed(db, day);
  await seedRequests(db, day, who);
  await seedModules(db, day, who);
  await seedLifecycle(db, day, who);
  await db.end();
}
if (process.argv[1]?.endsWith('setup.mjs')) { await setup(); console.log('database ready'); }
