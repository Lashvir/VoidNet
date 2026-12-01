import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DatabaseConnection {
  db: AppDatabase;
  sqlite: Database.Database;
}

const DEFAULT_DATABASE_URL = "file:./voidnet.db";

export function resolveSqlitePath(databaseUrl?: string): string {
  const raw = (databaseUrl ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL).trim();
  if (raw === ":memory:" || raw === "file::memory:") {
    return ":memory:";
  }
  return raw.startsWith("file:") ? raw.slice("file:".length) : raw;
}

export function createDb(databaseUrl?: string): DatabaseConnection {
  const sqlitePath = resolveSqlitePath(databaseUrl);
  const sqlite = new Database(sqlitePath);

  sqlite.pragma("foreign_keys = ON");
  if (sqlitePath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }

  const db = drizzle(sqlite, { schema });
  return { db, sqlite };
}

const globalForDb = globalThis as typeof globalThis & {
  __voidnetDbConnection?: DatabaseConnection;
};

function getDatabaseConnection(): DatabaseConnection {
  if (process.env.NODE_ENV !== "production") {
    if (!globalForDb.__voidnetDbConnection) {
      globalForDb.__voidnetDbConnection = createDb();
    }
    return globalForDb.__voidnetDbConnection;
  }

  return createDb();
}

const connection = getDatabaseConnection();

export const sqlite = connection.sqlite;
export const db = connection.db;
