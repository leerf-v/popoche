import { INGEST_ENTITIES, type IngestEntity } from '@popoche/core';
import { ApiFailure } from '../errors';

/** Parseur CSV RFC 4180 (guillemets, séparateur `,` ou `;` détecté sur l'en-tête). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const BOOLEAN_FIELDS = new Set(['hidden']);

/** CSV → éléments de l'entité (mêmes champs que le JSON, à plat ; cellule vide = champ absent). */
export function csvToItems(
  entity: string,
  text: string,
): { entity: IngestEntity; items: Record<string, unknown>[] } {
  if (!(INGEST_ENTITIES as readonly string[]).includes(entity)) {
    throw new ApiFailure(
      400,
      'invalid_entity',
      `Entité « ${entity} » inconnue.`,
      `Valeurs possibles : ${INGEST_ENTITIES.join(', ')}.`,
      'entity',
    );
  }
  const rows = parseCsv(text);
  if (rows.length === 0)
    throw new ApiFailure(
      400,
      'empty_csv',
      'CSV vide.',
      'La première ligne doit contenir les noms de colonnes (voir docs/INGESTION.md).',
    );
  const header = rows[0]!.map((h) => h.trim());
  const items = rows.slice(1).map((r) => {
    const item: Record<string, unknown> = {};
    header.forEach((h, i) => {
      const v = (r[i] ?? '').trim();
      if (v === '') return;
      item[h] = BOOLEAN_FIELDS.has(h) ? v.toLowerCase() === 'true' || v === '1' : v;
    });
    return item;
  });
  return { entity: entity as IngestEntity, items };
}
