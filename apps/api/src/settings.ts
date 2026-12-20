import { eq } from 'drizzle-orm';
import type { IsoDate, SettingsT } from '@popoche/core';
import { settings } from '@popoche/db';
import type { Db } from '@popoche/db';

/** Réglages globaux, avec leurs valeurs par défaut. */
export function readSettings(db: Db): SettingsT {
  const row = db.select().from(settings).where(eq(settings.key, 'analysis_start')).get();
  return { analysis_start: row ? (JSON.parse(row.value) as IsoDate | null) : null };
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
