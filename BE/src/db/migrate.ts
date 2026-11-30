import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { env } from '../config/env';

// Tiny migration runner: applies migrations/*.sql in order, once each.
export async function migrate() {
  const conn = await mysql.createConnection({
    host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD,
    database: env.DB_NAME, multipleStatements: true, timezone: 'Z',
  });
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(200) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  const dir = path.join(__dirname, '../../migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const [done] = (await conn.query('SELECT name FROM schema_migrations')) as any;
  const applied = new Set<string>(done.map((r: any) => r.name));
  for (const f of files) {
    if (applied.has(f)) continue;
    console.log('Applying', f);
    await conn.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [f]);
  }
  await conn.end();
  console.log('Migrations up to date.');
}

if (require.main === module) migrate().catch((e) => { console.error(e); process.exit(1); });
