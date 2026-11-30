import fs from 'fs';
import mysql from 'mysql2/promise';
import { env } from '../config/env';

function buildSslConfig(): mysql.SslOptions | undefined {
  if (!env.DB_SSL && !env.DB_SSL_CA) return undefined;
  if (env.DB_SSL_CA && fs.existsSync(env.DB_SSL_CA)) {
    return {
      ca: fs.readFileSync(env.DB_SSL_CA, 'utf8'),
      rejectUnauthorized: true,
    };
  }
  return { rejectUnauthorized: true };
}

export const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  ssl: buildSslConfig(),
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  timezone: 'Z',          // all DATETIME values are UTC
  dateStrings: false,
  decimalNumbers: true,   // DECIMAL columns come back as numbers
});

export type Row = Record<string, any>;

export async function query<T = Row>(sql: string, params: any = {}): Promise<T[]> {
  const [rows] = await pool.query(sql, params);
  return rows as T[];
}
export async function one<T = Row>(sql: string, params: any = {}): Promise<T | undefined> {
  return (await query<T>(sql, params))[0];
}
export async function exec(sql: string, params: any = {}) {
  const [res] = await pool.query(sql, params);
  return res as mysql.ResultSetHeader;
}

// Make every connection use UTC, whatever the server default is (RDS, local, etc.).
(pool as any).pool.on('connection', (conn: any) => { conn.query("SET time_zone = '+00:00'"); });
