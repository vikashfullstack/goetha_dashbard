/**
 * Brings the database in .env up to date with the current schema, without starting the server.
 *
 *   npm run db:sync
 *
 * - Creates the database if it does not exist (needs CREATEDB on the DB user).
 * - Creates missing tables and indexes and runs every migration in server/db.ts.
 * - On an empty database (no users yet) it seeds the starting data, which needs
 *   DEFAULT_PASSWORD_ADMIN in .env.
 * - Never deletes your data; safe to run as often as you like.
 */
import 'dotenv/config';
import { initDatabase, pool } from '../server/db.js';

async function main(): Promise<void> {
  const host = process.env.DB_HOST || 'localhost';
  const port = process.env.DB_PORT || '5432';
  const database = process.env.DB_NAME || 'goethe_dashboard';
  console.log(`Syncing schema on ${database} @ ${host}:${port} ...`);

  await initDatabase();

  const tables = await pool.query<{ table_name: string }>(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);

  console.log('\nTable                    Rows');
  console.log('------------------------ --------');
  for (const { table_name } of tables.rows) {
    const { rows } = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "${table_name}"`);
    console.log(`${table_name.padEnd(24)} ${String(rows[0].n).padStart(8)}`);
  }

  const roles = await pool.query<{ role: string; n: number }>(
    'SELECT role, COUNT(*)::int AS n FROM users GROUP BY role ORDER BY role'
  );
  console.log(`\nUsers by role: ${roles.rows.map((r) => `${r.role} ${r.n}`).join(', ') || 'none'}`);
  console.log('\nSchema is up to date.');
}

main()
  .catch((err: unknown) => {
    console.error('\nDB sync failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
