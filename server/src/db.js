import pg from 'pg';

const { Pool, types } = pg;

types.setTypeParser(1082, (value) => value);
types.setTypeParser(1114, (value) => value);
types.setTypeParser(1700, (value) => (value === null ? null : parseFloat(value)));
types.setTypeParser(20, (value) => parseInt(value, 10));

if (!process.env.DATABASE_URL) {
  console.error('\n[db] DATABASE_URL is missing. Copy server/.env.example to server/.env and fill it in.\n');
  process.exit(1);
}

const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: 5,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected idle client error', err.message);
});

export async function query(text, params = []) {
  const { rows } = await pool.query(text, params);
  return rows;
}

export async function one(text, params = []) {
  const rows = await query(text, params);
  return rows[0] ?? null;
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function accessCondition(param = '$1') {
  return `(
    p."CreatedBy_ID" = ${param}
    OR c."Account_ID" = ${param}
    OR EXISTS (
      SELECT 1 FROM projectassignment pa
      WHERE pa."Project_ID" = p."Project_ID" AND pa."Account_ID" = ${param}
    )
  )`;
}
