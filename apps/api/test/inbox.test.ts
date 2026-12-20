import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { getFreshness } from '../src/imports/freshness';
import { scanInbox } from '../src/imports/inbox';
import { readers } from '../src/imports/readers';
import { makeApp, miniBatch } from './helpers';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

const connectorsDir = join(__dirname, 'fixtures/connectors');
const CSV = [
  'reference;date;libelle;montant;categorie',
  'r1;2026-06-01;Salaire juin;2500,00;salaire',
  'r2;2026-06-03;Supermarché;-84,20;alimentation',
].join('\n');

async function setup(nowIso = '2026-06-15T10:00:00Z') {
  const inboxDir = mkdtempSync(join(tmpdir(), 'popoche-inbox-'));
  const ctx = await makeApp(nowIso, { connectorsDir, inboxDir });
  const depositCsv = (body: string, name = 'export.csv', token?: string) =>
    ctx.call(
      'POST',
      `/v1/inbox/banque-alpha?name=${name}`,
      body,
      token,
      'application/octet-stream',
    );
  return { ...ctx, inboxDir, depositCsv };
}

/** Archive ZIP minimale (deflate), sans dépendance. */
function zip(entries: Record<string, string | Uint8Array>): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const n = Buffer.from(name);
    const data = deflateRawSync(typeof content === 'string' ? Buffer.from(content) : content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    central.push(dir, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

/** XLSX minimal (XML) pour tester le lecteur. */
const makeXlsx = () =>
  zip({
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="Opérations" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml':
      '<sst><si><t>Date</t></si><si><t>Montant</t></si><si><r><t>Café &amp; </t></r><r><t>co</t></r></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2"><v>46174</v></c><c r="B2" t="s"><v>2</v></c><c r="C2"><v>-12.30</v></c></row></sheetData></worksheet>',
  });

/** XLSB minimal : enregistrements BIFF12 (type, taille, contenu). */
function makeXlsb(): Uint8Array {
  const varint = (n: number) => {
    const out: number[] = [];
    do {
      out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
      n >>= 7;
    } while (n > 0);
    return out;
  };
  const rec = (type: number, body: Buffer) =>
    Buffer.concat([Buffer.from([...varint(type), ...varint(body.length)]), body]);
  const wide = (s: string) => {
    const len = Buffer.alloc(4);
    len.writeUInt32LE(s.length);
    return Buffer.concat([len, Buffer.from(s, 'utf16le')]);
  };
  const u32 = (...ns: number[]) => {
    const b = Buffer.alloc(4 * ns.length);
    ns.forEach((n, i) => b.writeUInt32LE(n, 4 * i));
    return b;
  };
  const real = (col: number, v: number) => {
    const b = Buffer.alloc(16);
    b.writeUInt32LE(col, 0);
    b.writeDoubleLE(v, 8);
    return b;
  };
  return zip({
    'xl/workbook.bin': rec(156, Buffer.concat([u32(0, 1), wide('rId1'), wide('Journal')])),
    'xl/_rels/workbook.bin.rels':
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.bin"/></Relationships>',
    'xl/sharedStrings.bin': Buffer.concat([
      rec(19, Buffer.concat([Buffer.from([0]), wide('Fonds')])),
      rec(19, Buffer.concat([Buffer.from([0]), wide('Fonds Delta')])),
    ]),
    'xl/worksheets/sheet1.bin': Buffer.concat([
      rec(0, u32(0)),
      rec(7, u32(0, 0, 0)),
      rec(0, u32(1)),
      rec(7, u32(0, 0, 1)),
      rec(2, u32(1, 0, (46174 << 2) | 2)), // RK entier
      rec(5, real(2, -12.3)),
      rec(6, Buffer.concat([u32(3, 0), wide('note')])),
    ]),
  });
}

describe('lecteurs fournis aux connecteurs', () => {
  it('CSV, table, encodage latin1, date Excel', () => {
    const latin1 = new Uint8Array(Buffer.from('libellé;montant\nCafé;-3,50\n', 'latin1'));
    expect(readers.table(readers.csv(latin1, 'latin1'))).toEqual([
      { libellé: 'Café', montant: '-3,50' },
    ]);
    expect(readers.excelDate('46174')).toBe('2026-06-01');
  });

  it('XLSX : feuilles, chaînes partagées, cellules manquantes, nombres exacts', () => {
    expect(readers.xlsx(makeXlsx())).toEqual({
      Opérations: [
        ['Date', '', 'Montant'],
        ['46174', 'Café & co', '-12.30'],
      ],
    });
  });

  it('XLSB : enregistrements binaires, chaînes partagées, nombres RK et réels', () => {
    expect(readers.xlsb(makeXlsb())).toEqual({
      Journal: [['Fonds'], ['Fonds Delta', '46174', '-12.3', 'note']],
    });
  });
});

describe('boîte de dépôt', () => {
  it('liste les connecteurs, signale un connecteur invalide', async () => {
    const { call } = await setup();
    const list = (await call('GET', '/v1/connectors')).json as unknown as J[];
    expect(list.map((c) => c.id)).toEqual(['banque-alpha', 'casse']);
    expect(list[0]).toMatchObject({ source: 'banque-alpha', cadence_days: 30, error: null });
    expect(list[0]!.readme).toContain('Exporter');
    expect(list[1]!.error).toMatch(/invalide/);
  });

  it('dépôt par l’API : ingéré, archivé, idempotent', async () => {
    const { call, depositCsv, inboxDir } = await setup();
    const r = (await depositCsv(CSV)).json as J;
    expect(r).toMatchObject({ status: 'ingere', message: null });
    expect(r.ingest.stats.transactions).toMatchObject({ created: 2, errors: 0 });
    expect(r.moved_to).toMatch(/^done\/.*_export\.csv$/);
    expect(existsSync(join(inboxDir, 'banque-alpha', r.moved_to))).toBe(true);
    expect(existsSync(join(inboxDir, 'banque-alpha', 'export.csv'))).toBe(false);

    const tx = (await call('GET', '/v1/transactions?from=2026-06-01&to=2026-06-30')).json as J;
    expect(tx.items.map((t: J) => t.amount).sort()).toEqual(['-84.20', '2500.00'].sort());

    const again = (await depositCsv(CSV, 'export-bis.csv')).json as J;
    expect(again.ingest.stats.transactions).toMatchObject({ created: 0, unchanged: 2 });
    const batches = (await call('GET', '/v1/import-batches')).json as unknown as J[];
    expect(batches[0]).toMatchObject({
      source: 'banque-alpha',
      label: 'banque-alpha · export-bis.csv',
    });
  });

  it('tout ou rien : un fichier invalide est refusé, rien n’est écrit', async () => {
    const { call, depositCsv, inboxDir } = await setup();
    const r = (await depositCsv(CSV.replace('alimentation', 'inconnue'))).json as J;
    expect(r.status).toBe('refuse');
    expect(r.ingest.applied).toBe(false);
    expect(r.moved_to).toMatch(/^failed\//);
    const report = JSON.parse(
      readFileSync(join(inboxDir, 'banque-alpha', r.moved_to + '.erreurs.json'), 'utf8'),
    ) as J;
    expect(report.errors[0].hint).toBeTruthy();
    expect(((await call('GET', '/v1/transactions')).json as J).items).toEqual([]);
    const list = (await call('GET', '/v1/connectors')).json as unknown as J[];
    expect(list[0]!.failed).toHaveLength(1);

    const wrong = (await depositCsv('x', 'releve.pdf')).json as J;
    expect(wrong).toMatchObject({ status: 'refuse', ingest: null });
    expect(wrong.message).toMatch(/non reconnu/);
  });

  it('erreurs : connecteur inconnu, nom invalide, jeton en lecture seule', async () => {
    const { call, depositCsv, tokens } = await setup();
    const unknown = await call('POST', '/v1/inbox/nope?name=a.csv', CSV, undefined, 'text/csv');
    expect(unknown.status).toBe(404);
    expect((unknown.json as J).error.hint).toContain('banque-alpha');
    expect((await depositCsv(CSV, '..%2Fevil.csv')).status).toBe(400);
    expect((await depositCsv(CSV, 'a.csv', tokens.read)).status).toBe(403);
  });

  it('dépôt dans le dossier : traité au scan, sauf fichier en cours de copie', async () => {
    const { deps, inboxDir } = await setup();
    const box = join(inboxDir, 'banque-alpha');
    expect(await scanInbox(deps)).toEqual([]);
    const { mkdirSync } = await import('node:fs');
    mkdirSync(box, { recursive: true });
    writeFileSync(join(box, 'ancien.csv'), CSV);
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(box, 'ancien.csv'), old, old);
    writeFileSync(join(box, 'en-cours.csv'), CSV);
    deps.clock = { now: () => new Date(), today: deps.clock.today };
    const results = await scanInbox(deps);
    expect(results.map((r) => [r.file, r.status])).toEqual([['ancien.csv', 'ingere']]);
    expect(readdirSync(box).filter((f) => f.endsWith('.csv'))).toEqual(['en-cours.csv']);
  });
});

describe('fraîcheur', () => {
  it('à jour après un dépôt, à rafraîchir après la cadence, sans connecteur sinon', async () => {
    const { call, depositCsv, deps } = await setup();
    await call('POST', '/v1/ingest', miniBatch());
    await depositCsv(CSV);
    const now = (await call('GET', '/v1/freshness')).json as unknown as J[];
    const alpha = now.find((f) => f.source === 'banque-alpha')!;
    expect(alpha).toMatchObject({
      account: 'Compte courant Alpha',
      institution: 'Banque Alpha',
      connectors: ['banque-alpha'],
      last_data_date: '2026-06-03',
      cadence_days: 30,
      status: 'a_jour',
    });
    expect(
      now.filter((f) => f.source === 'test').every((f) => f.status === 'sans_connecteur'),
    ).toBe(true);

    deps.clock = { now: () => new Date('2026-08-01T10:00:00Z'), today: () => '2026-08-01' };
    const later = await getFreshness(deps);
    expect(later.find((f) => f.source === 'banque-alpha')!.status).toBe('a_rafraichir');
  });
});
