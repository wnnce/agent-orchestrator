import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { createDrizzleDb } from "./db.ts";

/** The SQL migrations that ship with the package. */
export const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../database/migrations");

/** Applies the migrations the database does not have yet. */
export async function migrateDatabase(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(createDrizzleDb(pool), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await pool.end();
  }
}
