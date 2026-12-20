import type { DbHandle } from '@popoche/db';
import { todayParis, type IsoDate } from '@popoche/core';

/** Horloge injectable (tests déterministes). */
export interface Clock {
  now(): Date;
  today(): IsoDate;
}

export const systemClock: Clock = {
  now: () => new Date(),
  today: () => todayParis(new Date()),
};

export function fixedClock(iso: string): Clock {
  const d = new Date(iso);
  return { now: () => d, today: () => todayParis(d) };
}

export interface Deps {
  handle: DbHandle;
  clock: Clock;
  /** Incrémenté à chaque écriture : invalide les caches de lecture. */
  version: { value: number };
  cache: Map<string, { version: number; value: unknown }>;
  passwordHash: string;
  secureCookies: boolean;
  /** Dossiers des connecteurs et de la boîte de dépôt (D82) ; null = pipeline de fichiers désactivée. */
  imports: { connectorsDir: string; inboxDir: string } | null;
}

/** Mémoïse un calcul de lecture pour la version courante des données. */
export function memo<T>(deps: Deps, key: string, compute: () => T): T {
  const hit = deps.cache.get(key);
  if (hit && hit.version === deps.version.value) return hit.value as T;
  const value = compute();
  deps.cache.set(key, { version: deps.version.value, value });
  if (deps.cache.size > 200) deps.cache.clear();
  return value;
}

export function bump(deps: Deps): void {
  deps.version.value += 1;
}

export const newId = (): string => crypto.randomUUID();
