import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeApp, miniBatch } from '../../api/test/helpers';
import { createMcpServer, httpClient } from '../src/server';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

async function setup(imports: Parameters<typeof makeApp>[1] = null) {
  const ctx = await makeApp(undefined, imports);
  await ctx.call('POST', '/v1/ingest', miniBatch());
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) =>
    ctx.app.request(String(input).replace('http://popoche.test', ''), init)) as typeof fetch;
  const server = createMcpServer(httpClient('http://popoche.test', ctx.tokens.write, fetchImpl));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { isError: r.isError ?? false, json: JSON.parse(r.content[0]!.text) as J };
  };
  return { ...ctx, client, tool };
}

describe('serveur MCP', () => {
  it('expose les outils attendus avec leurs descriptions', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'create_charge',
        'create_rule',
        'deposit_file',
        'get_cashflow',
        'get_freshness',
        'get_history',
        'get_history_breakdown',
        'get_ingest_schema',
        'get_positions',
        'get_summary',
        'ingest',
        'list_connectors',
        'list_rules',
        'list_subscriptions',
        'list_transactions',
        'list_unclassified',
        'update_charge',
      ].sort(),
    );
    expect(tools.find((t) => t.name === 'get_positions')!.description).toContain('PRU');
  });

  it('lit le résumé : chiffres identiques à l’API', async () => {
    const { tool, call } = await setup();
    for (const range of ['1M', '1A', 'TOUT']) {
      const viaMcp = await tool('get_summary', { range });
      const viaApi = await call('GET', `/v1/summary?range=${range}`);
      expect(viaMcp.json).toEqual(viaApi.json);
    }
    const p = await tool('get_positions', { range: 'YTD' });
    expect(p.json).toEqual((await call('GET', '/v1/positions?range=YTD')).json);
    const cf = await tool('get_cashflow', { month: '2026-06' });
    expect(cf.json).toEqual((await call('GET', '/v1/cashflow?month=2026-06')).json);
  });

  it('ingère un lot en dry-run par défaut, sans rien écrire', async () => {
    const { tool, call } = await setup();
    const before = ((await call('GET', '/v1/transactions?limit=500')).json as J).items.length;
    const r = await tool('ingest', {
      payload: {
        source: 'agent-test',
        accounts: [{ external_id: 'c', name: 'Compte agent', role: 'courant' }],
        transactions: [
          {
            external_id: 't1',
            account_external_id: 'c',
            date: '2026-06-10',
            type: 'depense',
            amount: '-12.30',
            category: 'alimentation',
          },
        ],
      },
    });
    expect(r.json.dry_run).toBe(true);
    expect(r.json.applied).toBe(false);
    expect(r.json.stats.transactions.created).toBe(1);
    const after = ((await call('GET', '/v1/transactions?limit=500')).json as J).items.length;
    expect(after).toBe(before);
  });

  it('remonte les erreurs avec leur hint', async () => {
    const { tool } = await setup();
    const r = await tool('ingest', {
      payload: {
        source: 'x',
        transactions: [
          {
            external_id: 't',
            account_external_id: 'absent',
            date: '2026-01-01',
            type: 'depense',
            amount: '-1',
          },
        ],
      },
    });
    expect(r.json.errors[0].code).toBe('reference_not_found');
    expect(r.json.errors[0].hint).toBeTruthy();
  });

  it('dépose un fichier, puis lit connecteurs et fraîcheur', async () => {
    const { tool, call } = await setup({
      connectorsDir: join(__dirname, '../../api/test/fixtures/connectors'),
      inboxDir: mkdtempSync(join(tmpdir(), 'popoche-mcp-')),
    });
    const csv = 'reference;date;libelle;montant;categorie\nr1;2026-06-01;Salaire;2500,00;salaire\n';
    const r = await tool('deposit_file', {
      connector: 'banque-alpha',
      name: 'a.csv',
      content: csv,
    });
    expect(r.json).toMatchObject({ status: 'ingere' });
    const b64 = await tool('deposit_file', {
      connector: 'banque-alpha',
      name: 'b.csv',
      content_base64: Buffer.from(csv).toString('base64'),
    });
    expect(b64.json.ingest.stats.transactions.unchanged).toBe(1);
    expect((await tool('list_connectors')).json).toEqual(
      (await call('GET', '/v1/connectors')).json,
    );
    const fresh = (await tool('get_freshness')).json as unknown as J[];
    expect(fresh.find((f) => f.source === 'banque-alpha')!.status).toBe('a_jour');
  });
});
