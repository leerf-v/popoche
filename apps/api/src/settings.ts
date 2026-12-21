import { eq } from 'drizzle-orm';
import type { IsoDate, SettingsT } from '@popoche/core';
import { settings } from '@popoche/db';
import type { Db } from '@popoche/db';

/** Réglages globaux, avec leurs valeurs par défaut. */
export function readSettings(db: Db): SettingsT {
  const get = <T>(key: keyof SettingsT, fallback: T): T => {
    const row = db.select().from(settings).where(eq(settings.key, key)).get();
    return row ? (JSON.parse(row.value) as T) : fallback;
  };
  return {
    analysis_start: get<IsoDate | null>('analysis_start', null),
    hidden_categories: get<string[]>('hidden_categories', []),
  };
}

export function writeSettings(db: Db, patch: Partial<SettingsT>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    db.insert(settings)
      .values({ key, value: JSON.stringify(value) })
      .onConflictDoUpdate({ target: settings.key, set: { value: JSON.stringify(value) } })
      .run();
  }
}
