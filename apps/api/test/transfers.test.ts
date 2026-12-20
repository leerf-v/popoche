import { describe, expect, it } from 'vitest';
import { matchTransfers } from '@popoche/core';
import { makeApp } from './helpers';

const leg = (
  id: string,
  accountId: string,
  date: string,
  amount: string,
  currency = 'EUR',
  source = 'alpha',
) => ({ id, accountId, source, date, amount, currency });

describe('appariement des virements internes (D86)', () => {
  it('apparie montant opposé et dates proches, la paire la plus proche d’abord', () => {
    const pairs = matchTransfers([
      leg('out1', 'cc', '2026-03-01', '-100'),
      leg('in-loin', 'livret', '2026-03-06', '100.00'),
      leg('in-pres', 'courtier', '2026-03-02', '100'),
      leg('trop-tard', 'livret', '2026-03-20', '50'),
      leg('out2', 'cc', '2026-03-12', '-50'),
      leg('meme-compte', 'cc', '2026-03-01', '100'),
      leg('autre-devise', 'usd', '2026-03-01', '-100', 'USD'),
    ]);
    expect(pairs).toEqual([['out1', 'in-pres']]);
  });

  it('chaîne banque → compte de transit → PEA : la même source d’abord', () => {
    const pairs = matchTransfers([
      leg('banque-out', 'cc', '2026-03-01', '-250', 'EUR', 'alpha'),
      leg('transit-in', 'transit', '2026-03-02', '250', 'EUR', 'gamma'),
      leg('transit-out', 'transit', '2026-03-02', '-250', 'EUR', 'gamma'),
      leg('pea-in', 'pea', '2026-03-02', '250', 'EUR', 'gamma'),
    ]);
    expect(pairs).toEqual([
      ['transit-out', 'pea-in'],
      ['banque-out', 'transit-in'],
    ]);
  });

  it('relie deux lots de sources différentes, quel que soit l’ordre ; défait la paire si une jambe disparaît', async () => {
    const { call, deps } = await makeApp('2026-06-15T10:00:00Z');
    const lot = (source: string, account: string, role: string, amount: string, date: string) => ({
      source,
      accounts: [{ external_id: account, name: account, role, currency: 'EUR' }],
      transactions: [
        {
          external_id: `${source}-v1`,
          account_external_id: account,
          date,
          type: 'virement_interne',
          amount,
        },
      ],
    });
    await call('POST', '/v1/ingest', lot('banque-alpha', 'cc', 'courant', '-300', '2026-06-02'));
    const tx = async () =>
      deps.handle.sqlite
        .prepare('SELECT transfer_group FROM transactions ORDER BY amount')
        .all() as { transfer_group: string | null }[];
    expect((await tx())[0]!.transfer_group).toBeNull();

    const r = (
      await call(
        'POST',
        '/v1/ingest',
        lot('courtier-gamma', 'pea', 'investissement', '300', '2026-06-04'),
      )
    ).json as unknown as { batch_id: string };
    const both = await tx();
    expect(new Set(both.map((t) => t.transfer_group)).size).toBe(1);
    expect(both[0]!.transfer_group).toMatch(/^auto:/);

    // Réingérer la jambe seule garde la paire.
    await call('POST', '/v1/ingest', lot('banque-alpha', 'cc', 'courant', '-300', '2026-06-02'));
    expect((await tx()).every((t) => t.transfer_group === both[0]!.transfer_group)).toBe(true);

    await call('DELETE', `/v1/import-batches/${r.batch_id}`);
    expect((await tx()).map((t) => t.transfer_group)).toEqual([null]);
  });
});
