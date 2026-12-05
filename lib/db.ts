import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
const g = globalThis as typeof globalThis & { pool?: pg.Pool };
export const pool = (g.pool ??= new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgres://postgres:localonly@127.0.0.1:55432/oncology",
  connectionTimeoutMillis: 4000,
}));
export const db = drizzle(pool);
export const active = async () =>
  (await db.execute(sql`select id from import_batches where active`)).rows[0]
    ?.id as string | undefined;
export const norm = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
