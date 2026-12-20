import { inflateRawSync } from 'node:zlib';
import { parseCsv } from '../ingest/csv';

/** Lecteurs fournis aux connecteurs : ils ne font que la correspondance, jamais d'I/O. */
export interface Readers {
  /** Octets → texte (UTF-8 par défaut ; `latin1` ou `windows-1252` pour les vieux exports bancaires). */
  text(file: Uint8Array, encoding?: string): string;
  /** CSV (`,` ou `;` détecté) → lignes de cellules, lignes vides retirées. */
  csv(file: Uint8Array | string, encoding?: string): string[][];
  /** Lignes → objets indexés par l'en-tête (première ligne). */
  table(rows: string[][]): Record<string, string>[];
  json(file: Uint8Array | string): unknown;
  /** Classeur XLSX → { feuille: lignes de cellules }. Nombres tels qu'écrits dans le fichier (chaînes exactes). */
  xlsx(file: Uint8Array): Record<string, string[][]>;
  /** Classeur XLSB (binaire) → { feuille: lignes de cellules }. Nombres en écriture décimale la plus courte. */
  xlsb(file: Uint8Array): Record<string, string[][]>;
  /** Numéro de série de date Excel → AAAA-MM-JJ. */
  excelDate(serial: string | number): string;
}

const decode = (file: Uint8Array, encoding = 'utf-8') =>
  new TextDecoder(encoding).decode(file).replace(/^\uFEFF/, '');

function table(rows: string[][]): Record<string, string>[] {
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
}

function excelDate(serial: string | number): string {
  const days = Math.floor(Number(serial));
  if (!Number.isFinite(days)) throw new Error(`Date Excel invalide : ${serial}`);
  return new Date(Date.UTC(1899, 11, 30) + days * 86_400_000).toISOString().slice(0, 10);
}

// ——— XLSX : archive ZIP de fichiers XML (lecture minimale, sans dépendance) ———

function unzip(buf: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Fichier XLSX illisible (archive ZIP attendue).');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Archive ZIP corrompue.');
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = buf.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(data) : data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    if (e[0] !== '#') return named[e.toLowerCase()]!;
    return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });

const texts = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1]!)).join('');

const colIndex = (ref: string) =>
  [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function xlsx(file: Uint8Array): Record<string, string[][]> {
  const files = unzip(file);
  const read = (path: string) => {
    const f = files.get(path);
    return f ? new TextDecoder().decode(f) : '';
  };
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    texts(m[1]!),
  );
  const rels = new Map(
    [...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [
      /Id="([^"]+)"/.exec(m[0])?.[1] ?? '',
      (/Target="([^"]+)"/.exec(m[0])?.[1] ?? '').replace(/^\/?(xl\/)?/, 'xl/'),
    ]),
  );
  const sheets: Record<string, string[][]> = {};
  for (const m of read('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)) {
    const name = unescapeXml(/name="([^"]+)"/.exec(m[0])?.[1] ?? '');
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1] ?? '';
    const xml = read(rels.get(rid) ?? '');
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1]!;
        const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const type = /t="([^"]+)"/.exec(attrs)?.[1];
        const body = c[2] ?? '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        const value =
          type === 's'
            ? (shared[Number(v)] ?? '')
            : type === 'inlineStr'
              ? texts(body)
              : unescapeXml(v ?? '');
        const i = ref ? colIndex(ref) : row.length;
        while (row.length < i) row.push('');
        row[i] = value;
      }
      if (row.some((x) => x.trim() !== '')) rows.push(row);
    }
    sheets[name] = rows;
  }
  return sheets;
}

// ——— XLSB : mêmes archives ZIP, feuilles en enregistrements binaires BIFF12 ———

/** Enregistrements BIFF12 : type et taille en entiers variables (7 bits par octet). */
function* records(buf: Uint8Array): Generator<{ type: number; data: DataView }> {
  let p = 0;
  const varint = (max: number) => {
    let v = 0;
    for (let i = 0; i < max; i++) {
      const b = buf[p++]!;
      v |= (b & 0x7f) << (7 * i);
      if (!(b & 0x80)) break;
    }
    return v;
  };
  while (p < buf.length) {
    const type = varint(2);
    const size = varint(4);
    yield { type, data: new DataView(buf.buffer, buf.byteOffset + p, size) };
    p += size;
  }
}

/** XLWideString : longueur (uint32, en caractères) puis UTF-16LE. */
function wide(d: DataView, at: number): { s: string; end: number } {
  const n = d.getUint32(at, true);
  const bytes = new Uint8Array(d.buffer, d.byteOffset + at + 4, n * 2);
  return { s: new TextDecoder('utf-16le').decode(bytes), end: at + 4 + n * 2 };
}

/** Nombre RK : entier ou double tronqué, éventuellement divisé par 100. */
function rk(v: number): string {
  let n: number;
  if (v & 2) n = v >> 2;
  else {
    const b = new DataView(new ArrayBuffer(8));
    b.setUint32(4, v & 0xfffffffc, true);
    n = b.getFloat64(0, true);
  }
  return String(v & 1 ? n / 100 : n);
}

function xlsb(file: Uint8Array): Record<string, string[][]> {
  const files = unzip(file);
  const shared: string[] = [];
  for (const r of records(files.get('xl/sharedStrings.bin') ?? new Uint8Array()))
    if (r.type === 19) shared.push(wide(r.data, 1).s);
  const rels = new Map(
    [
      ...new TextDecoder()
        .decode(files.get('xl/_rels/workbook.bin.rels') ?? new Uint8Array())
        .matchAll(/<Relationship\s[^>]*>/g),
    ].map((m) => [
      /Id="([^"]+)"/.exec(m[0])?.[1] ?? '',
      (/Target="([^"]+)"/.exec(m[0])?.[1] ?? '').replace(/^\/?(xl\/)?/, 'xl/'),
    ]),
  );
  const sheets: Record<string, string[][]> = {};
  for (const r of records(files.get('xl/workbook.bin') ?? new Uint8Array())) {
    if (r.type !== 156) continue; // BrtBundleSh
    const relLen = r.data.getUint32(8, true);
    const rid = relLen === 0xffffffff ? '' : wide(r.data, 8).s;
    const name = wide(r.data, relLen === 0xffffffff ? 12 : 12 + relLen * 2).s;
    const rows = new Map<number, string[]>();
    let row: string[] = [];
    for (const c of records(files.get(rels.get(rid) ?? '') ?? new Uint8Array())) {
      const d = c.data;
      if (c.type === 0) {
        row = [];
        rows.set(d.getUint32(0, true), row);
        continue;
      }
      let value: string | null = null;
      if (c.type === 2) value = rk(d.getUint32(8, true));
      else if (c.type === 4 || c.type === 10) value = d.getUint8(8) ? 'TRUE' : 'FALSE';
      else if (c.type === 5 || c.type === 9) value = String(d.getFloat64(8, true));
      else if (c.type === 6 || c.type === 8) value = wide(d, 8).s;
      else if (c.type === 7) value = shared[d.getUint32(8, true)] ?? '';
      if (value === null) continue;
      const col = d.getUint32(0, true);
      while (row.length < col) row.push('');
      row[col] = value;
    }
    sheets[name] = [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, cells]) => cells)
      .filter((cells) => cells.some((x) => x.trim() !== ''));
  }
  return sheets;
}

export const readers: Readers = {
  text: decode,
  csv: (file, encoding) => parseCsv(typeof file === 'string' ? file : decode(file, encoding)),
  table,
  json: (file) => JSON.parse(typeof file === 'string' ? file : decode(file)) as unknown,
  xlsx,
  xlsb,
  excelDate,
};
