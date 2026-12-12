// Every request runs inside one transaction that tells the database who is asking.
import pg from 'pg';
pg.types.setTypeParser(1082, (v) => v);          // keep dates as 'YYYY-MM-DD' text

const pools = new Map();
export function pool(url) {
  if (!pools.has(url)) pools.set(url, new pg.Pool({ connectionString: url, max: 5 }));
  return pools.get(url);
}
export async function withUser(url, session, fn) {
  const client = await pool(url).connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.user_id', $1, true), set_config('app.company_id', $2, true)",
      [String(session?.userId ?? ''), String(session?.companyId ?? '')]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}
export const closePools = async () => { for (const p of pools.values()) await p.end(); pools.clear(); };
