import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ASSET_CLASSES, DEFAULT_CATEGORIES } from '@popoche/core';
import * as schema from './schema';

export * from './schema';
export { schema };

export type Db = BetterSQLite3Database<typeof schema>;
export interface DbHandle {
  db: Db;
  sqlite: Database.Database;
  close(): void;
}

export const MIGRATIONS_DIR =
  process.env.POPOCHE_MIGRATIONS ??
  join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Ouvre la base (WAL), applique les migrations versionnées et les taxonomies par défaut. */
export function openDb(path: string): DbHandle {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  seedTaxonomies(db);
  return { db, sqlite, close: () => sqlite.close() };
}

/** Insère les classes et catégories par défaut absentes (jamais d'écrasement des modifications). */
export function seedTaxonomies(db: Db): void {
  db.transaction((tx) => {
    DEFAULT_ASSET_CLASSES.forEach((c, i) => {
      tx.insert(schema.assetClasses)
        .values({ key: c.key, name: c.name, color: c.color, sortOrder: i })
        .onConflictDoNothing()
        .run();
    });
    DEFAULT_CATEGORIES.forEach((c, i) => {
      tx.insert(schema.categories)
        .values({ key: c.key, kind: c.kind, name: c.name, color: c.color, sortOrder: i })
        .onConflictDoNothing()
        .run();
    });
  });
}

export type SqliteDatabase = Database.Database;
export type SqliteStatement = Database.Statement;
