import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Readers } from './readers';

/**
 * Connecteur (D83) : `<connecteurs>/<id>/connector.ts` traduit un type de fichier en lot normé.
 * Fonction pure, déterministe ; le README du dossier dit où obtenir le fichier.
 */
export interface Connector {
  id: string;
  /** `source` des lots produits : plusieurs connecteurs d'un même établissement peuvent la partager. */
  source: string;
  /** Fréquence attendue des dépôts, en jours (fraîcheur). */
  cadence_days: number;
  accepts: (name: string) => boolean;
  parse: (file: Uint8Array, name: string, read: Readers) => unknown;
  readme: string | null;
  /** Connecteur illisible ou invalide : ses fichiers restent en attente. */
  error: string | null;
}

/** Champ manquant ou mal typé dans `export default`, ou null si la définition est valide. */
function invalidField(d: unknown): string | null {
  if (typeof d !== 'object' || d === null) return 'export default (objet attendu)';
  const o = d as Record<string, unknown>;
  if (typeof o.source !== 'string' || o.source === '') return 'source (chaîne non vide)';
  if (!Number.isInteger(o.cadence_days) || (o.cadence_days as number) <= 0)
    return 'cadence_days (entier positif)';
  if (o.accepts !== undefined && typeof o.accepts !== 'function') return 'accepts (fonction)';
  if (typeof o.parse !== 'function') return 'parse (fonction)';
  return null;
}

const message = (e: unknown) =>
  typeof e === 'object' && e !== null && 'message' in e ? String(e.message) : String(e);

export const CONNECTOR_ID = /^[a-z0-9][a-z0-9_-]*$/;
const FILE = 'connector.ts';

/** Charge les connecteurs du dossier (rechargés si le fichier change, sans redémarrage). */
export async function loadConnectors(dir: string): Promise<Map<string, Connector>> {
  const out = new Map<string, Connector>();
  if (!existsSync(dir)) return out;
  for (const id of readdirSync(dir).sort()) {
    const file = join(dir, id, FILE);
    if (!CONNECTOR_ID.test(id) || !existsSync(file)) continue;
    const readmePath = join(dir, id, 'README.md');
    const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : null;
    try {
      const url = `${pathToFileURL(file).href}?v=${Math.round(statSync(file).mtimeMs)}`;
      const mod = (await import(url)) as { default?: unknown };
      const bad = invalidField(mod.default);
      if (bad) throw new Error(`champ ${bad}`);
      const raw = mod.default as Pick<Connector, 'source' | 'cadence_days' | 'parse'> & {
        accepts?: Connector['accepts'];
      };
      out.set(id, {
        id,
        source: raw.source,
        cadence_days: raw.cadence_days,
        accepts: raw.accepts ?? (() => true),
        parse: raw.parse,
        readme,
        error: null,
      });
    } catch (e) {
      const error = `Connecteur ${id} invalide : ${message(e)}`;
      out.set(id, {
        id,
        source: '',
        cadence_days: 0,
        accepts: () => false,
        parse: () => {
          throw new Error(error);
        },
        readme,
        error,
      });
    }
  }
  return out;
}
