import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import type { ConnectorItemT, InboxResultT, IngestResultT } from '@popoche/core';
import type { Deps } from '../deps';
import { ApiFailure } from '../errors';
import { ingest } from '../ingest/service';
import { CONNECTOR_ID, loadConnectors, type Connector } from './connectors';
import { readers } from './readers';

/** Un fichier modifié il y a moins de ce délai est peut-être en cours de copie : il attend le scan suivant. */
const SETTLE_MS = 5_000;
const REPORT = '.erreurs.json';

function dirs(deps: Deps) {
  if (!deps.imports)
    throw new ApiFailure(
      503,
      'imports_disabled',
      'Boîte de dépôt désactivée sur cette instance.',
      'Définissez POPOCHE_CONNECTORS_DIR et POPOCHE_INBOX_DIR.',
    );
  return deps.imports;
}

const files = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => !f.startsWith('.') && statSync(join(dir, f)).isFile())
        .sort()
    : [];

/** Déplace sans écraser : le nom archivé porte l'horodatage du traitement. */
function move(from: string, box: string, sub: 'done' | 'failed', stamp: string): string {
  mkdirSync(join(box, sub), { recursive: true });
  const rel = join(sub, `${stamp}_${basename(from)}`);
  renameSync(from, join(box, rel));
  return rel;
}

function processFile(deps: Deps, c: Connector, box: string, name: string, tokenName: string) {
  const path = join(box, name);
  const stamp = deps.clock.now().toISOString().replace(/[:.]/g, '-');
  let result: IngestResultT | null = null;
  let message: string | null = null;
  try {
    if (!c.accepts(name)) throw new Error(`Fichier non reconnu par le connecteur ${c.id}.`);
    const lot = c.parse(new Uint8Array(readFileSync(path)), name, readers);
    if (typeof lot !== 'object' || lot === null) throw new Error('parse() doit renvoyer un lot.');
    // La source vient du connecteur, jamais du fichier ; tout ou rien (D82).
    result = ingest(
      deps,
      { label: `${c.id} · ${name}`, ...lot, source: c.source },
      { dryRun: false, atomic: true, tokenName },
    );
    if (!result.applied) message = `${result.errors.length} erreur(s) : lot non appliqué.`;
  } catch (e) {
    message =
      e instanceof ApiFailure
        ? `${e.code} : ${e.message}`
        : e instanceof Error
          ? e.message
          : String(e);
  }
  const ok = result?.applied === true;
  const moved_to = move(path, box, ok ? 'done' : 'failed', stamp);
  if (!ok)
    writeFileSync(
      join(box, moved_to + REPORT),
      JSON.stringify({ file: name, message, errors: result?.errors ?? [] }, null, 2),
    );
  const out: InboxResultT = {
    connector: c.id,
    file: name,
    status: ok ? 'ingere' : 'refuse',
    moved_to,
    message,
    ingest: result,
  };
  return out;
}

/** Traite les fichiers déposés (appelé par le planificateur chaque minute). */
export async function scanInbox(deps: Deps): Promise<InboxResultT[]> {
  if (!deps.imports) return [];
  const { connectorsDir, inboxDir } = deps.imports;
  const now = deps.clock.now().getTime();
  const results: InboxResultT[] = [];
  for (const c of (await loadConnectors(connectorsDir)).values()) {
    if (c.error) continue;
    const box = join(inboxDir, c.id);
    for (const name of files(box)) {
      if (now - statSync(join(box, name)).mtimeMs < SETTLE_MS) continue;
      results.push(processFile(deps, c, box, name, 'inbox'));
    }
  }
  return results;
}

async function connector(deps: Deps, id: string): Promise<Connector> {
  const all = await loadConnectors(dirs(deps).connectorsDir);
  const c = all.get(id);
  if (!c)
    throw new ApiFailure(
      404,
      'unknown_connector',
      `Connecteur « ${id} » introuvable.`,
      `Connecteurs disponibles : ${[...all.keys()].join(', ') || 'aucun'} (GET /v1/connectors).`,
    );
  if (c.error) throw new ApiFailure(422, 'invalid_connector', c.error);
  return c;
}

/** Dépôt par l'API : écrit le fichier dans la boîte puis le traite aussitôt. */
export async function deposit(
  deps: Deps,
  id: string,
  name: string,
  content: Uint8Array,
  tokenName: string,
): Promise<InboxResultT> {
  const c = await connector(deps, id);
  if (!name || name !== basename(name) || name.startsWith('.'))
    throw new ApiFailure(400, 'invalid_name', 'Nom de fichier invalide.', 'Ex. ?name=releve.csv');
  const box = join(dirs(deps).inboxDir, c.id);
  mkdirSync(box, { recursive: true });
  writeFileSync(join(box, name), content);
  return processFile(deps, c, box, name, tokenName);
}

export async function listConnectors(deps: Deps): Promise<ConnectorItemT[]> {
  if (!deps.imports) return [];
  const { connectorsDir, inboxDir } = deps.imports;
  return [...(await loadConnectors(connectorsDir)).values()].map((c) => ({
    id: c.id,
    source: c.source,
    cadence_days: c.cadence_days,
    readme: c.readme,
    pending: files(join(inboxDir, c.id)),
    failed: files(join(inboxDir, c.id, 'failed')).filter((f) => !f.endsWith(REPORT)),
    error: c.error,
  }));
}

export { CONNECTOR_ID };
