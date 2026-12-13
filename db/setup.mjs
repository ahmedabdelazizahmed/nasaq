// Rebuilds the local database with fictional data. Never point this at a database you care about.
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { seed, seedRequests, seedModules, seedLifecycle } from './seed.mjs';

const ADMIN = process.env.ADMIN_DATABASE_URL ?? 'postgres://postgres@localhost:5433/postgres';
// Hosted mode: the database already exists (for example one made by a hosting provider) and is empty.
// SETUP_EXISTING_DB=1 ADMIN_DATABASE_URL=<owner url of that database> APP_DB_PASSWORD=<strong password> node db/setup.mjs
// It wipes the public schema of THAT database only, creates the limited app_user role with the given password, and loads the demo data.
export async function setupExisting(today) {
  const pw = process.env.APP_DB_PASSWORD;
  if (!pw || pw.length < 16 || pw === 'app_local_only') throw new Error('APP_DB_PASSWORD must be a strong password of at least 16 characters');
  if (!/^[A-Za-z0-9_-]+$/.test(pw)) throw new Error('APP_DB_PASSWORD may only use letters, digits, _ and -');
  const db = new pg.Client({ connectionString: ADMIN, ssl: /sslmode=require|neon\.tech/.test(ADMIN) ? { rejectUnauthorized: true } : undefined });
  await db.connect();
  await db.query('drop schema public cascade; create schema public');
  await db.query(`do $$ begin create role app_user login password '${pw}'; exception when duplicate_object then alter role app_user password '${pw}'; end $$`);
  await db.query('grant usage on schema public to app_user');
  await db.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const day = today ?? new Date().toISOString().slice(0, 10);
  const who = await seed(db, day);
  await seedRequests(db, day, who);
  await seedModules(db, day, who);
  await seedLifecycle(db, day, who);
  await db.end();
}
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
if (process.argv[1]?.endsWith('setup.mjs')) { await (process.env.SETUP_EXISTING_DB ? setupExisting() : setup()); console.log('database ready'); }
