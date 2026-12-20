import { openDb } from '@popoche/db';
import { createApp } from '../src/app';
import { createToken, hashPassword } from '../src/auth';
import { fixedClock, type Deps } from '../src/deps';

export async function makeApp(nowIso = '2026-06-15T10:00:00Z', imports: Deps['imports'] = null) {
  const handle = openDb(':memory:');
  const deps: Deps = {
    handle,
    clock: fixedClock(nowIso),
    version: { value: 0 },
    cache: new Map(),
    passwordHash: await hashPassword('secret'),
    secureCookies: false,
    imports,
  };
  const app = createApp(deps);
  const write = createToken(deps, 'test-write', ['read', 'write']).token;
  const read = createToken(deps, 'test-read', ['read']).token;
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    token = write,
    contentType = 'application/json',
  ) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': contentType } : {}),
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json: json as Record<string, unknown> & Record<string, never> };
  };
  return { app, deps, call, tokens: { write, read } };
}

/** Petit jeu de données couvrant les cas limites du modèle. */
export function miniBatch() {
  return {
    source: 'test',
    label: 'mini',
    institutions: [
      { external_id: 'bank', name: 'Banque A', type: 'banque' },
      { external_id: 'broker', name: 'Courtier B', type: 'courtier' },
    ],
    accounts: [
      {
        external_id: 'cc',
        institution_external_id: 'bank',
        name: 'Compte courant',
        envelope: 'courant',
        role: 'courant',
        currency: 'EUR',
      },
      {
        external_id: 'cto',
        institution_external_id: 'broker',
        name: 'CTO',
        envelope: 'CTO',
        role: 'investissement',
        currency: 'EUR',
      },
      {
        external_id: 'usd',
        institution_external_id: 'broker',
        name: 'Poche USD',
        envelope: 'stratégies',
        role: 'investissement',
        currency: 'USD',
      },
      {
        external_id: 'loan',
        institution_external_id: 'bank',
        name: 'Prêt perso',
        role: 'dette',
        currency: 'EUR',
        liability: {
          initial_capital: '10000',
          rate: '3.5',
          duration_months: 48,
          start_date: '2026-01-01',
        },
      },
    ],
    assets: [
      {
        external_id: 'etf',
        name: 'ETF Monde',
        isin: 'XX0000000001',
        asset_class: 'actions_etf',
        currency: 'EUR',
      },
      {
        external_id: 'stock',
        name: 'Action US',
        ticker: 'XYZ',
        asset_class: 'actions_etf',
        currency: 'USD',
      },
      {
        external_id: 'btc',
        name: 'Bitcoin',
        symbol: 'BTC',
        asset_class: 'crypto',
        currency: 'USD',
      },
    ],
    fx_rates: [
      { base: 'USD', quote: 'EUR', timestamp: '2026-01-01', rate: '0.90' },
      { base: 'USD', quote: 'EUR', timestamp: '2026-06-01', rate: '0.92' },
    ],
    prices: [
      { asset_external_id: 'etf', timestamp: '2026-01-02', price: '100' },
      { asset_external_id: 'etf', timestamp: '2026-06-14', price: '110' },
      { asset_external_id: 'stock', timestamp: '2026-01-02', price: '50' },
      { asset_external_id: 'stock', timestamp: '2026-06-14', price: '40' },
      { asset_external_id: 'btc', timestamp: '2026-01-02', price: '40000' },
      { asset_external_id: 'btc', timestamp: '2026-06-14', price: '60000' },
    ],
    valuations: [
      { external_id: 'cc-open', account_external_id: 'cc', date: '2026-01-01', value: '2000' },
      { external_id: 'loan-0601', account_external_id: 'loan', date: '2026-06-01', value: '9000' },
    ],
    transactions: <Record<string, string>[]>[
      {
        external_id: 's1',
        account_external_id: 'cc',
        date: '2026-05-28',
        type: 'revenu',
        amount: '3000',
        category: 'salaire',
        label: 'Salaire mai',
      },
      {
        external_id: 'd1',
        account_external_id: 'cc',
        date: '2026-06-02',
        type: 'depense',
        amount: '-900',
        category: 'logement',
        merchant: 'Loyer',
      },
      {
        external_id: 'd2',
        account_external_id: 'cc',
        date: '2026-06-05',
        type: 'depense',
        amount: '-120.40',
        category: 'alimentation',
        merchant: 'Marché',
      },
      {
        external_id: 'v1-out',
        account_external_id: 'cc',
        date: '2026-01-02',
        type: 'virement_interne',
        amount: '-1500',
        transfer_group: 'v1',
      },
      {
        external_id: 'v1-in',
        account_external_id: 'cto',
        date: '2026-01-02',
        type: 'virement_interne',
        amount: '1500',
        transfer_group: 'v1',
      },
      {
        external_id: 'b1',
        account_external_id: 'cto',
        date: '2026-01-02',
        type: 'achat',
        asset_external_id: 'etf',
        quantity: '10',
        unit_price: '100',
        amount: '-1001',
      },
      {
        external_id: 'b2',
        account_external_id: 'cto',
        date: '2026-01-02',
        type: 'achat',
        asset_external_id: 'stock',
        quantity: '8',
        unit_price: '50',
        currency: 'USD',
        amount: '-400',
      },
      {
        external_id: 'div',
        account_external_id: 'cto',
        date: '2026-03-15',
        type: 'dividende',
        asset_external_id: 'etf',
        amount: '12',
      },
      {
        external_id: 'u1',
        account_external_id: 'usd',
        date: '2026-01-02',
        type: 'apport',
        amount: '5000',
      },
      {
        external_id: 'u2',
        account_external_id: 'usd',
        date: '2026-01-02',
        type: 'achat',
        asset_external_id: 'btc',
        quantity: '0.1',
        unit_price: '40000',
        amount: '-4000',
      },
      {
        external_id: 'loan-in',
        account_external_id: 'cc',
        date: '2026-01-01',
        type: 'apport',
        amount: '10000',
        label: 'Déblocage prêt',
      },
      {
        external_id: 'loan-rb',
        account_external_id: 'cc',
        date: '2026-06-01',
        type: 'remboursement_dette',
        amount: '-230',
      },
    ],
  };
}
