import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { makeApp, miniBatch } from '../../api/test/helpers';
import { createMcpServer, httpClient } from '../src/server';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lecture libre des réponses JSON en test

async function setup() {
  const ctx = await makeApp();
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
        'get_cashflow',
        'get_history',
        'get_history_breakdown',
        'get_ingest_schema',
        'get_positions',
        'get_summary',
        'ingest',
        'list_subscriptions',
        'list_transactions',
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
});
