import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DB_DIR = path.join(process.cwd(), "data");
const DB_PATH = process.env.VANRAKSHA_DB ?? path.join(DB_DIR, "van-raksha.db");
const SCHEMA_PATH = path.join(process.cwd(), "db", "schema.sql");

declare global {
  // eslint-disable-next-line no-var
  var __vanrakshaDb: Database.Database | undefined;
}

function open(): Database.Database {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  // NORMAL is safe with WAL and avoids a full disk sync on every write.
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  // Keep the small database pages in memory and build temporary lists in memory.
  db.pragma("cache_size = -16000");
  db.pragma("temp_store = MEMORY");
  db.pragma("foreign_keys = ON");
  const schema = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schema);
  return db;
}

export function getDb(): Database.Database {
  if (!global.__vanrakshaDb) global.__vanrakshaDb = open();
  return global.__vanrakshaDb;
}

export function dbExists(): boolean {
  return fs.existsSync(DB_PATH);
}

export function dataMode(): "EMPTY" | "DEMONSTRATION" | "REAL_ONLY" | "MIXED" {
  const db = getDb();
  const demo =
    (db.prepare("SELECT COUNT(*) c FROM cases WHERE data_provenance='DEMONSTRATION'").get() as any)?.c ?? 0;
  const real =
    (db.prepare("SELECT COUNT(*) c FROM cases WHERE data_provenance IN ('REAL_OBSERVATION','FIELD_VERIFIED')").get() as any)
      ?.c ?? 0;
  if (!demo && !real) return "EMPTY";
  if (demo && real) return "MIXED";
  if (demo) return "DEMONSTRATION";
  return "REAL_ONLY";
}
