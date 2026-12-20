/**
 * Générateur déterministe de données fictives (graine fixe), 3 ans jusqu'à aujourd'hui.
 * Produit des lots au format d'ingestion normé ; aucun accès direct à la base.
 * Montants générés en centimes entiers puis convertis en chaînes : aucun flottant pour l'argent.
 */
import {
  D,
  addDays,
  addMonths,
  eachDay,
  isoWeekday,
  type Dec,
  type IngestAccountT,
  type IngestAssetT,
  type IngestFxRateT,
  type IngestInstitutionT,
  type IngestPriceT,
  type IngestSubscriptionT,
  type IngestTransactionT,
  type IngestValuationT,
} from '@popoche/core';

// ——— Aléa déterministe ———
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rng {
  private next: () => number;
  constructor(seed: number) {
    this.next = mulberry32(seed);
  }
  float(): number {
    return this.next();
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)]!;
  }
  /** Tirage gaussien, renvoyé en décimal (8 décimales). */
  gauss(): Dec {
    const u1 = Math.max(this.next(), 1e-12);
    const u2 = this.next();
    return new D((Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)).toFixed(8));
  }
  /** Montant aléatoire en centimes entre deux bornes en euros, renvoyé en chaîne décimale. */
  euros(min: number, max: number): string {
    return cents(this.int(min * 100, max * 100));
  }
}

const cents = (c: number): string => new D(c).div(100).toFixed(2);
const neg = (s: string): string => (s.startsWith('-') ? s.slice(1) : `-${s}`);
const r2 = (d: Dec) => d.toDecimalPlaces(2).toFixed(2);

// ——— Référentiel ———
interface AssetDef {
  id: string;
  name: string;
  cls: string;
  ccy: 'EUR' | 'USD';
  start: string;
  drift: string; // rendement annuel moyen
  vol: string; // volatilité annuelle
  weekdays: boolean;
  isin?: string;
  ticker?: string;
  symbol?: string;
  declared?: boolean;
}

const ASSETS: AssetDef[] = [
  {
    id: 'etf-world',
    name: 'ETF MSCI World',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '78',
    drift: '0.10',
    vol: '0.15',
    weekdays: true,
    isin: 'FR0000000101',
    ticker: 'WRLD',
  },
  {
    id: 'etf-sp500',
    name: 'ETF S&P 500',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '410',
    drift: '0.13',
    vol: '0.17',
    weekdays: true,
    isin: 'FR0000000102',
    ticker: 'SP5',
  },
  {
    id: 'etf-europe',
    name: 'ETF Stoxx Europe 600',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '42',
    drift: '0.05',
    vol: '0.14',
    weekdays: true,
    isin: 'FR0000000103',
    ticker: 'EU6',
  },
  {
    id: 'etf-em',
    name: 'ETF Marchés émergents',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '24',
    drift: '-0.04',
    vol: '0.18',
    weekdays: true,
    isin: 'FR0000000104',
    ticker: 'EMRG',
  },
  {
    id: 'etf-div',
    name: 'ETF Dividendes Europe',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '30',
    drift: '0.03',
    vol: '0.12',
    weekdays: true,
    isin: 'FR0000000105',
    ticker: 'EDIV',
  },
  {
    id: 'stk-airliquide',
    name: 'Air Liquide',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '150',
    drift: '0.08',
    vol: '0.18',
    weekdays: true,
    isin: 'FR0000120073',
    ticker: 'AI',
  },
  {
    id: 'stk-kering',
    name: 'Kering',
    cls: 'actions_etf',
    ccy: 'EUR',
    start: '520',
    drift: '-0.30',
    vol: '0.30',
    weekdays: true,
    isin: 'FR0000121485',
    ticker: 'KER',
  },
  {
    id: 'stk-apple',
    name: 'Apple',
    cls: 'actions_etf',
    ccy: 'USD',
    start: '165',
    drift: '0.12',
    vol: '0.25',
    weekdays: true,
    isin: 'US0378331005',
    ticker: 'AAPL',
  },
  {
    id: 'stk-nvidia',
    name: 'Nvidia',
    cls: 'actions_etf',
    ccy: 'USD',
    start: '28',
    drift: '0.55',
    vol: '0.45',
    weekdays: true,
    isin: 'US67066G1040',
    ticker: 'NVDA',
  },
  {
    id: 'btc',
    name: 'Bitcoin',
    cls: 'crypto',
    ccy: 'USD',
    start: '23000',
    drift: '0.45',
    vol: '0.55',
    weekdays: false,
    symbol: 'BTC',
  },
  {
    id: 'eth',
    name: 'Ethereum',
    cls: 'crypto',
    ccy: 'USD',
    start: '1600',
    drift: '0.20',
    vol: '0.65',
    weekdays: false,
    symbol: 'ETH',
  },
  {
    id: 'sol',
    name: 'Solana',
    cls: 'crypto',
    ccy: 'USD',
    start: '22',
    drift: '0.60',
    vol: '0.85',
    weekdays: false,
    symbol: 'SOL',
  },
  {
    id: 'ada',
    name: 'Cardano',
    cls: 'crypto',
    ccy: 'USD',
    start: '0.62',
    drift: '-0.25',
    vol: '0.80',
    weekdays: false,
    symbol: 'ADA',
  },
  {
    id: 'dot',
    name: 'Polkadot',
    cls: 'crypto',
    ccy: 'USD',
    start: '7.8',
    drift: '-0.35',
    vol: '0.80',
    weekdays: false,
    symbol: 'DOT',
  },
  {
    id: 'fcpe-actions',
    name: 'FCPE Actions Monde',
    cls: 'fonds',
    ccy: 'EUR',
    start: '21.4',
    drift: '0.07',
    vol: '0.12',
    weekdays: true,
    declared: true,
  },
  {
    id: 'fcpe-monetaire',
    name: 'FCPE Monétaire',
    cls: 'fonds',
    ccy: 'EUR',
    start: '10.2',
    drift: '0.03',
    vol: '0.005',
    weekdays: true,
    declared: true,
  },
];

const INSTITUTIONS: IngestInstitutionT[] = [
  { external_id: 'alpha', name: 'Banque Alpha', type: 'banque' },
  { external_id: 'beta', name: 'Banque Beta', type: 'banque' },
  { external_id: 'gamma', name: 'Courtier Gamma', type: 'courtier' },
  { external_id: 'delta', name: 'Courtier Delta', type: 'courtier' },
  { external_id: 'epsilon', name: 'Exchange Epsilon', type: 'exchange' },
  { external_id: 'zeta', name: 'Exchange Zeta', type: 'exchange' },
  { external_id: 'eta', name: 'Épargne Eta', type: 'épargne salariale' },
];

export interface SeedBatches {
  reference: {
    institutions: IngestInstitutionT[];
    accounts: IngestAccountT[];
    assets: IngestAssetT[];
    subscriptions: IngestSubscriptionT[];
  };
  market: { prices: IngestPriceT[]; fx_rates: IngestFxRateT[] };
  movements: { transactions: IngestTransactionT[]; valuations: IngestValuationT[] };
}

export function generate(today: string, seed = 20240601): SeedBatches {
  // Départ ancré au 1er du mois, il y a 36 mois : un re-seed le même mois produit des données identiques.
  const start = `${addMonths(today, -36).slice(0, 7)}-01`;
  const days = [...eachDay(start, today)];
  const monthsAgo = (k: number, day = '01') => `${addMonths(today, -k).slice(0, 7)}-${day}`;

  // ——— Taux de change USD→EUR ———
  const fx = new Map<string, Dec>();
  let usd = new D('0.925');
  const fxRng = new Rng(seed + 1);
  for (const d of days) {
    usd = usd
      .times(new D('0.07').times(new D(1).div(365).sqrt()).times(fxRng.gauss()).exp())
      .toDecimalPlaces(5);
    if (usd.lt('0.84')) usd = new D('0.84');
    if (usd.gt('0.98')) usd = new D('0.98');
    fx.set(d, usd);
  }
  const fxAt = (d: string) => fx.get(d) ?? usd;

  // ——— Prix quotidiens ———
  const price = new Map<string, Map<string, Dec>>();
  for (const [i, a] of ASSETS.entries()) {
    const r = new Rng(seed + 100 + i);
    const series = new Map<string, Dec>();
    let p = new D(a.start);
    const dt = new D(1).div(a.weekdays ? 252 : 365);
    const mu = new D(a.drift).minus(new D(a.vol).pow(2).div(2)).times(dt);
    const sig = new D(a.vol).times(dt.sqrt());
    for (const d of days) {
      if (a.weekdays && isoWeekday(d) > 5) continue;
      p = p.times(mu.plus(sig.times(r.gauss())).exp());
      series.set(d, p.toSignificantDigits(8));
    }
    price.set(a.id, series);
  }
  const priceAt = (id: string, d: string): Dec => {
    const s = price.get(id)!;
    for (let x = d, k = 0; k < 7; x = addDays(x, -1), k++) {
      const v = s.get(x);
      if (v) return v;
    }
    return new D(ASSETS.find((a) => a.id === id)!.start);
  };

  const accounts: IngestAccountT[] = [
    {
      external_id: 'alpha-courant',
      institution_external_id: 'alpha',
      name: 'Compte courant',
      envelope: 'Courant',
      role: 'courant',
      currency: 'EUR',
    },
    {
      external_id: 'alpha-livret-a',
      institution_external_id: 'alpha',
      name: 'Livret A',
      envelope: 'Livret',
      role: 'epargne',
      currency: 'EUR',
    },
    {
      external_id: 'beta-courant',
      institution_external_id: 'beta',
      name: 'Compte Beta',
      envelope: 'Courant',
      role: 'courant',
      currency: 'EUR',
    },
    {
      external_id: 'commun',
      institution_external_id: 'beta',
      name: 'Compte commun',
      envelope: 'Courant',
      role: 'courant',
      currency: 'EUR',
      // Compte personnel devenu commun : 50 % depuis l'arrivée du co-titulaire (D75).
      ownership: [{ from: monthsAgo(12), share: '0.5' }],
    },
    {
      external_id: 'beta-ldds',
      institution_external_id: 'beta',
      name: 'LDDS',
      envelope: 'Livret',
      role: 'epargne',
      currency: 'EUR',
    },
    {
      external_id: 'gamma-cto',
      institution_external_id: 'gamma',
      name: 'Compte-titres',
      envelope: 'CTO',
      role: 'investissement',
      currency: 'EUR',
    },
    {
      external_id: 'delta-pea',
      institution_external_id: 'delta',
      name: 'PEA',
      envelope: 'PEA',
      role: 'investissement',
      currency: 'EUR',
    },
    {
      external_id: 'epsilon',
      institution_external_id: 'epsilon',
      name: 'Epsilon',
      envelope: 'Exchange',
      role: 'investissement',
      currency: 'USD',
    },
    {
      external_id: 'wallet',
      name: 'Wallet self-custody',
      envelope: 'Wallet',
      role: 'investissement',
      currency: 'EUR',
    },
    {
      external_id: 'zeta',
      institution_external_id: 'zeta',
      name: 'Zeta',
      envelope: 'Exchange',
      role: 'investissement',
      currency: 'EUR',
      // Une partie est réservée à un proche : 80 % à moi depuis cette date (D75).
      ownership: [{ from: monthsAgo(10), share: '0.8' }],
    },
    {
      external_id: 'zeta-strat',
      institution_external_id: 'zeta',
      name: 'Zeta Stratégies',
      envelope: 'Stratégies',
      role: 'investissement',
      currency: 'USD',
    },
    {
      external_id: 'eta-pee',
      institution_external_id: 'eta',
      name: 'PEE',
      envelope: 'PEE',
      role: 'investissement',
      currency: 'EUR',
    },
  ];

  // Prêt personnel : 12 000 € à 4,9 % sur 48 mois, débloqué il y a 18 mois.
  const loanStart = monthsAgo(18, '05');
  const loanCapital = new D(12000);
  const monthlyRate = new D('0.049').div(12);
  const loanPayment = loanCapital
    .times(monthlyRate)
    .div(new D(1).minus(monthlyRate.plus(1).pow(-48)))
    .toDecimalPlaces(2);
  const schedule: { date: string; capital_remaining: string }[] = [];
  {
    let cap = loanCapital;
    for (let k = 1; k <= 48; k++) {
      const interest = cap.times(monthlyRate).toDecimalPlaces(2);
      cap = cap.minus(loanPayment.minus(interest));
      if (cap.lt(0)) cap = new D(0);
      schedule.push({ date: addMonths(loanStart, k), capital_remaining: cap.toFixed(2) });
    }
  }
  accounts.push({
    external_id: 'alpha-pret',
    institution_external_id: 'alpha',
    name: 'Prêt personnel',
    envelope: 'Crédit',
    role: 'dette',
    currency: 'EUR',
    liability: {
      initial_capital: '12000.00',
      rate: '4.9',
      duration_months: 48,
      start_date: loanStart,
      schedule,
    },
  });

  const assets: IngestAssetT[] = ASSETS.map((a) => ({
    external_id: a.id,
    name: a.name,
    asset_class: a.cls,
    currency: a.ccy,
    valuation_mode: a.declared ? 'declare' : 'marche',
    ...(a.isin ? { isin: a.isin } : {}),
    ...(a.ticker ? { ticker: a.ticker } : {}),
    ...(a.symbol ? { symbol: a.symbol } : {}),
  }));

  const prices: IngestPriceT[] = [];
  for (const a of ASSETS) {
    if (a.declared) continue; // FCPE : valeurs liquidatives déclarées (valuations)
    for (const [d, p] of price.get(a.id)!)
      prices.push({ asset_external_id: a.id, timestamp: d, price: p.toString() });
  }
  const fx_rates: IngestFxRateT[] = days.map((d) => ({
    base: 'USD',
    quote: 'EUR',
    timestamp: d,
    rate: fxAt(d).toString(),
  }));

  // ——— Mouvements ———
  const tx: IngestTransactionT[] = [];
  const valuations: IngestValuationT[] = [];
  // Identifiants stables : préfixe + date + rang du jour pour ce préfixe.
  const counters = new Map<string, number>();
  const id = (prefix: string, d: string) => {
    const k = `${prefix}-${d}`;
    const c = counters.get(k) ?? 0;
    counters.set(k, c + 1);
    return `${k}-${c}`;
  };
  const spend = (
    account: string,
    d: string,
    amount: string,
    category: string | undefined,
    merchant: string | undefined,
    label: string,
  ) =>
    tx.push({
      external_id: id('dep', d),
      account_external_id: account,
      date: d,
      type: 'depense',
      amount: neg(amount),
      ...(category ? { category } : {}),
      ...(merchant ? { merchant } : {}),
      label,
    });
  const income = (account: string, d: string, amount: string, category: string, label: string) =>
    tx.push({
      external_id: id('rev', d),
      account_external_id: account,
      date: d,
      type: 'revenu',
      amount,
      category,
      label,
    });
  const transfer = (
    from: string,
    to: string,
    d: string,
    amount: string,
    toAmount = amount,
    toCurrency?: string,
  ) => {
    const g = id('vir', d);
    tx.push({
      external_id: `${g}-out`,
      account_external_id: from,
      date: d,
      type: 'virement_interne',
      amount: neg(amount),
      transfer_group: g,
      label: 'Virement interne',
    });
    tx.push({
      external_id: `${g}-in`,
      account_external_id: to,
      date: d,
      type: 'virement_interne',
      amount: toAmount,
      transfer_group: g,
      label: 'Virement interne',
      ...(toCurrency ? { currency: toCurrency } : {}),
    });
  };
  const buy = (
    account: string,
    d: string,
    asset: string,
    budget: Dec,
    fee: Dec,
    qtyDp: number,
    ccy?: string,
  ) => {
    const p = priceAt(asset, d);
    const qty = budget.minus(fee).div(p).toDecimalPlaces(qtyDp, D.ROUND_DOWN);
    if (qty.lte(0)) return;
    const amount = qty.times(p).plus(fee);
    tx.push({
      external_id: id('ach', d),
      account_external_id: account,
      date: d,
      type: 'achat',
      asset_external_id: asset,
      quantity: qty.toString(),
      unit_price: p.toString(),
      amount: `-${r2(amount)}`,
      ...(ccy ? { currency: ccy } : {}),
      label: `Achat ${ASSETS.find((a) => a.id === asset)!.name}`,
    });
    return qty;
  };
  const sell = (account: string, d: string, asset: string, qty: Dec, fee: Dec, ccy?: string) => {
    const p = priceAt(asset, d);
    tx.push({
      external_id: id('ven', d),
      account_external_id: account,
      date: d,
      type: 'vente',
      asset_external_id: asset,
      quantity: `-${qty.toString()}`,
      unit_price: p.toString(),
      amount: r2(qty.times(p).minus(fee)),
      ...(ccy ? { currency: ccy } : {}),
      label: `Vente ${ASSETS.find((a) => a.id === asset)!.name}`,
    });
  };
  const holdings = new Map<string, Dec>();
  const hold = (k: string, q: Dec | undefined) =>
    q && holdings.set(k, (holdings.get(k) ?? new D(0)).plus(q));

  // Soldes d'ouverture (première valorisation = apport) et positions existantes au départ.
  valuations.push({
    external_id: 'open-alpha-courant',
    account_external_id: 'alpha-courant',
    date: start,
    value: '3200.00',
  });
  valuations.push({
    external_id: 'open-alpha-livret-a',
    account_external_id: 'alpha-livret-a',
    date: start,
    value: '11500.00',
  });
  valuations.push({
    external_id: 'open-beta-courant',
    account_external_id: 'beta-courant',
    date: start,
    value: '2400.00',
  });
  valuations.push({
    external_id: 'open-beta-ldds',
    account_external_id: 'beta-ldds',
    date: start,
    value: '4200.00',
  });
  valuations.push({
    external_id: 'open-gamma-cto',
    account_external_id: 'gamma-cto',
    date: start,
    value: '900.00',
  });
  valuations.push({
    external_id: 'open-zeta-strat',
    account_external_id: 'zeta-strat',
    date: start,
    value: '1500.00',
  });
  const openPosition = (account: string, asset: string, qty: string, ccy?: string) => {
    const p = priceAt(asset, start);
    tx.push({
      external_id: `open-${account}-${asset}`,
      account_external_id: account,
      date: start,
      type: 'apport',
      asset_external_id: asset,
      quantity: qty,
      unit_price: p.toString(),
      amount: '0',
      ...(ccy ? { currency: ccy } : {}),
      label: 'Position existante',
    });
    hold(`${account}:${asset}`, new D(qty));
  };
  openPosition('delta-pea', 'etf-world', '70');
  openPosition('delta-pea', 'etf-europe', '45');
  openPosition('gamma-cto', 'etf-sp500', '6');
  openPosition('gamma-cto', 'stk-airliquide', '8');
  openPosition('gamma-cto', 'stk-kering', '4');
  openPosition('gamma-cto', 'stk-apple', '10', 'USD');
  openPosition('epsilon', 'btc', '0.05');
  openPosition('epsilon', 'eth', '0.8');
  openPosition('wallet', 'btc', '0.04');
  openPosition('zeta', 'eth', '0.5');
  openPosition('eta-pee', 'fcpe-actions', '210');
  openPosition('eta-pee', 'fcpe-monetaire', '120');

  // Valeurs liquidatives FCPE déclarées : fin de chaque mois.
  for (let m = start.slice(0, 7); m <= today.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const last = addDays(addMonths(`${m}-01`, 1), -1);
    const d = last > today ? today : last;
    for (const f of ['fcpe-actions', 'fcpe-monetaire']) {
      valuations.push({
        external_id: `vl-${f}-${m}`,
        account_external_id: 'eta-pee',
        asset_external_id: f,
        date: d,
        value: priceAt(f, d).toDecimalPlaces(4).toString(),
      });
    }
  }
  // Le compte PEE porte les valeurs déclarées dès l'ouverture.
  valuations.push({
    external_id: 'vl-open-fcpe-actions',
    account_external_id: 'eta-pee',
    asset_external_id: 'fcpe-actions',
    date: start,
    value: priceAt('fcpe-actions', start).toDecimalPlaces(4).toString(),
  });
  valuations.push({
    external_id: 'vl-open-fcpe-monetaire',
    account_external_id: 'eta-pee',
    asset_external_id: 'fcpe-monetaire',
    date: start,
    value: priceAt('fcpe-monetaire', start).toDecimalPlaces(4).toString(),
  });

  // Abonnements (montants en centimes, hausses datées).
  const subs: {
    merchant: string;
    name?: string;
    category: string;
    account: string;
    day: number;
    amounts: { from: string; cents: number }[];
    until?: string;
    freq: 'mensuel' | 'annuel';
    declare?: 'actif' | 'a_arreter';
  }[] = [
    {
      merchant: 'Netflix',
      category: 'loisirs_culture',
      account: 'beta-courant',
      day: 8,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [
        { from: start, cents: 1349 },
        { from: monthsAgo(14), cents: 1499 },
      ],
    },
    {
      merchant: 'Spotify',
      category: 'loisirs_culture',
      account: 'beta-courant',
      day: 12,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [
        { from: start, cents: 1099 },
        { from: monthsAgo(26), cents: 1199 },
      ],
    },
    {
      merchant: 'Disney+',
      category: 'loisirs_culture',
      account: 'beta-courant',
      day: 19,
      freq: 'mensuel',
      amounts: [{ from: monthsAgo(11), cents: 899 }],
    },
    {
      merchant: 'Google One',
      name: 'Stockage cloud',
      category: 'telecom_numerique',
      account: 'alpha-courant',
      day: 3,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [{ from: start, cents: 299 }],
    },
    {
      merchant: 'Free Mobile',
      name: 'Forfait mobile',
      category: 'telecom_numerique',
      account: 'alpha-courant',
      day: 6,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [{ from: start, cents: 1999 }],
    },
    {
      merchant: 'Bouygues Telecom',
      name: 'Box internet',
      category: 'telecom_numerique',
      account: 'alpha-courant',
      day: 15,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [
        { from: start, cents: 3299 },
        { from: monthsAgo(8), cents: 3599 },
      ],
    },
    {
      merchant: 'Basic-Fit',
      name: 'Salle de sport',
      category: 'loisirs_culture',
      account: 'alpha-courant',
      day: 2,
      freq: 'mensuel',
      declare: 'a_arreter',
      amounts: [
        { from: start, cents: 2499 },
        { from: monthsAgo(20), cents: 2799 },
      ],
    },
    {
      merchant: 'Le Monde',
      name: 'Presse',
      category: 'loisirs_culture',
      account: 'beta-courant',
      day: 21,
      freq: 'mensuel',
      amounts: [{ from: start, cents: 999 }],
      until: monthsAgo(7),
    },
    {
      merchant: 'Adobe',
      name: 'Lightroom',
      category: 'telecom_numerique',
      account: 'beta-courant',
      day: 14,
      freq: 'annuel',
      declare: 'actif',
      amounts: [{ from: start, cents: 14388 }],
    },
    {
      merchant: 'ChatGPT',
      name: 'Assistant IA',
      category: 'telecom_numerique',
      account: 'beta-courant',
      day: 27,
      freq: 'mensuel',
      declare: 'actif',
      amounts: [{ from: monthsAgo(16), cents: 2300 }],
    },
    {
      merchant: 'Amazon Prime',
      category: 'shopping',
      account: 'beta-courant',
      day: 4,
      freq: 'annuel',
      amounts: [{ from: addMonths(start, 2), cents: 6990 }],
    },
  ];
  const subscriptions: IngestSubscriptionT[] = [];
  for (const s of subs) {
    const first = s.amounts[0]!.from;
    let lastCharge: string | undefined;
    let lastAmount = '0';
    for (
      let d = `${first.slice(0, 7)}-${String(s.day).padStart(2, '0')}`;
      d <= today;
      d = addMonths(d, s.freq === 'annuel' ? 12 : 1)
    ) {
      if (d < first) continue;
      if (s.until && d > s.until) break;
      const c = [...s.amounts].reverse().find((a) => a.from <= d)!;
      lastAmount = cents(c.cents);
      spend(s.account, d, lastAmount, s.category, s.merchant, `Prélèvement ${s.merchant}`);
      lastCharge = d;
    }
    if (s.declare && lastCharge) {
      subscriptions.push({
        external_id: `sub-${s.merchant.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        merchant: s.merchant,
        name: s.name ?? s.merchant,
        category: s.category,
        amount: lastAmount,
        currency: 'EUR',
        frequency: s.freq,
        status: s.declare,
        last_date: lastCharge,
      });
    }
  }

  // Prêt : déblocage, achat d'une voiture d'occasion, mensualités.
  tx.push({
    external_id: 'pret-deblocage',
    account_external_id: 'alpha-courant',
    date: loanStart,
    type: 'apport',
    amount: '12000.00',
    label: 'Déblocage prêt personnel',
  });
  spend(
    'alpha-courant',
    addDays(loanStart, 3),
    '11400.00',
    'transports',
    'Garage Lambert',
    'Achat véhicule d’occasion',
  );
  for (let k = 1; k <= 48; k++) {
    const d = addMonths(loanStart, k);
    if (d > today) break;
    tx.push({
      external_id: `pret-ech-${k}`,
      account_external_id: 'alpha-courant',
      date: d,
      type: 'remboursement_dette',
      amount: `-${loanPayment.toFixed(2)}`,
      label: `Échéance prêt ${k}/48`,
    });
  }

  // Mois par mois.
  const groceries = ['Carrefour', 'Monoprix', 'Lidl', 'Biocoop', 'Picard', 'Marché'];
  const restaurants = [
    'Le Comptoir',
    'Pizzeria Napoli',
    'Sushi Shop',
    'Café des Arts',
    'Bistrot du Coin',
    'Bar Le Central',
  ];
  const shops = ['Fnac', 'Zara', 'Decathlon', 'Ikea', 'Uniqlo', 'Darty'];
  const leisure = ['UGC', 'Fnac Spectacles', 'Librairie Gibert', 'Musée d’Orsay', 'Steam'];
  const transports = ['SNCF Connect', 'Uber', 'TotalEnergies', 'Vélib’', 'BlaBlaCar'];
  const health = ['Pharmacie Centrale', 'Dr Martin', 'Dentiste Durand', 'Opticien Krys'];

  for (let m = start.slice(0, 7); m <= today.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const year = Number(m.slice(0, 4));
    const month = Number(m.slice(5, 7));
    const rng = new Rng(seed + year * 100 + month); // aléa propre au mois : stable d'un jour à l'autre
    const day = (dd: number) => {
      const d = `${m}-${String(Math.min(dd, 28)).padStart(2, '0')}`;
      return d;
    };
    const inRange = (d: string) => d > start && d <= today;
    const yearsIn = year - Number(start.slice(0, 4));

    // Revenus
    const salary = new D(3450).times(new D('1.03').pow(yearsIn)).toDecimalPlaces(2);
    if (inRange(day(27)))
      income('alpha-courant', day(27), salary.toFixed(2), 'salaire', 'VIR SALAIRE — Employeur');
    if (month === 3 && inRange(day(27)))
      income('alpha-courant', day(27), rng.euros(2200, 3200), 'primes', 'Prime annuelle');
    if (month === 12 && inRange(day(20)))
      income('alpha-courant', day(20), rng.euros(900, 1300), 'primes', 'Prime de fin d’année');
    if (month === 6 && inRange(day(15)))
      income('alpha-courant', day(15), rng.euros(400, 800), 'autres_revenus', 'Intéressement');

    // Logement
    const rent = cents(95000 + yearsIn * 2500);
    if (inRange(day(1)))
      spend('alpha-courant', day(1), rent, 'logement', 'Loyer — Agence Immo', 'Loyer');
    if (month % 2 === 0 && inRange(day(10)))
      spend(
        'alpha-courant',
        day(10),
        rng.euros([12, 2, 4].includes(month) ? 110 : 70, [12, 2].includes(month) ? 160 : 100),
        'logement',
        'EDF',
        'Électricité',
      );
    if (month === 1 && inRange(day(9)))
      spend(
        'alpha-courant',
        day(9),
        cents(16800 + yearsIn * 600),
        'logement',
        'Assurance Habitation',
        'Assurance habitation annuelle',
      );
    if (rng.chance(0.12) && inRange(day(18)))
      spend('beta-courant', day(18), rng.euros(60, 380), 'logement', 'Ikea', 'Ameublement');

    // Courses : 4 à 6 par mois
    const nGroceries = rng.int(4, 6);
    for (let k = 0; k < nGroceries; k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend(
          k % 2 ? 'alpha-courant' : 'beta-courant',
          d,
          rng.euros(38, 135),
          'alimentation',
          rng.pick(groceries),
          'Courses',
        );
    }
    // Restaurants & sorties (plus en été et en décembre)
    const nResto = rng.int(3, 6) + ([6, 7, 12].includes(month) ? 2 : 0);
    for (let k = 0; k < nResto; k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend(
          'beta-courant',
          d,
          rng.euros(14, 68),
          'restaurants_sorties',
          rng.pick(restaurants),
          'Restaurant',
        );
    }
    // Transports
    for (let k = 0; k < rng.int(1, 3); k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend(
          'alpha-courant',
          d,
          rng.euros(12, 95),
          'transports',
          rng.pick(transports),
          'Transport',
        );
    }
    // Santé (+ remboursements)
    for (let k = 0; k < rng.int(0, 2); k++) {
      const d = day(rng.int(1, 24));
      if (!inRange(d)) continue;
      const amount = rng.euros(18, 120);
      spend('alpha-courant', d, amount, 'sante', rng.pick(health), 'Santé');
      const back = addDays(d, rng.int(4, 9));
      if (back <= today)
        income(
          'alpha-courant',
          back,
          new D(amount).times('0.7').toDecimalPlaces(2).toFixed(2),
          'remboursements',
          'Remboursement Assurance maladie',
        );
    }
    // Shopping (pic novembre-décembre)
    const nShop = rng.int(1, 3) + ([11, 12].includes(month) ? 3 : 0);
    for (let k = 0; k < nShop; k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend(
          'beta-courant',
          d,
          rng.euros(19, [11, 12].includes(month) ? 220 : 140),
          'shopping',
          rng.pick(shops),
          'Achat',
        );
    }
    // Loisirs & culture
    for (let k = 0; k < rng.int(1, 3); k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend('beta-courant', d, rng.euros(9, 65), 'loisirs_culture', rng.pick(leisure), 'Loisirs');
    }
    // Voyages : été, hiver, week-ends
    if ([7, 8].includes(month) && inRange(day(5))) {
      spend(
        'beta-courant',
        day(5),
        rng.euros(450, 900),
        'voyages',
        'Air France',
        'Billets d’avion',
      );
      spend(
        'beta-courant',
        day(rng.int(8, 22)),
        rng.euros(600, 1300),
        'voyages',
        'Airbnb',
        'Location vacances',
      );
    }
    if (month === 2 && inRange(day(10)))
      spend(
        'beta-courant',
        day(10),
        rng.euros(500, 850),
        'voyages',
        'Station de ski',
        'Séjour au ski',
      );
    if ([4, 5, 10].includes(month) && rng.chance(0.6) && inRange(day(14)))
      spend('beta-courant', day(14), rng.euros(180, 420), 'voyages', 'Booking.com', 'Week-end');
    // Impôts : solde de l'impôt sur le revenu en septembre
    if (month === 9 && inRange(day(25)))
      spend(
        'alpha-courant',
        day(25),
        rng.euros(250, 650),
        'impots_taxes',
        'DGFiP',
        'Impôt sur le revenu — solde',
      );
    // Frais bancaires
    if (inRange(day(5)))
      spend('alpha-courant', day(5), '2.50', 'frais_bancaires', undefined, 'Cotisation carte');
    // Cadeaux & dons
    if (month === 12 && inRange(day(15)))
      spend(
        'beta-courant',
        day(15),
        rng.euros(280, 560),
        'cadeaux_dons',
        'Fnac',
        'Cadeaux de Noël',
      );
    const giftDay = day(rng.int(1, 28));
    if (rng.chance(0.25) && inRange(giftDay))
      spend(
        'beta-courant',
        giftDay,
        rng.euros(25, 90),
        'cadeaux_dons',
        undefined,
        'Cadeau d’anniversaire',
      );
    if (month % 3 === 0 && inRange(day(28)))
      spend('alpha-courant', day(28), '30.00', 'cadeaux_dons', undefined, 'Don association');
    // Divers et à classer
    const miscDay = day(rng.int(1, 28));
    if (rng.chance(0.5) && inRange(miscDay))
      spend('alpha-courant', miscDay, rng.euros(5, 45), 'divers', 'La Poste', 'Divers');
    for (let k = 0; k < rng.int(0, 2); k++) {
      const d = day(rng.int(1, 28));
      if (inRange(d))
        spend(
          'beta-courant',
          d,
          rng.euros(6, 60),
          undefined,
          'PAYPAL *MARCHAND',
          'Paiement en ligne',
        );
    }

    // Épargne et investissement (DCA mensuel)
    const dca = day(3);
    if (inRange(dca)) {
      transfer('alpha-courant', 'alpha-livret-a', dca, '100.00');
      transfer('alpha-courant', 'delta-pea', dca, '250.00');
      hold(
        'delta-pea:etf-world',
        buy('delta-pea', addDays(dca, 1), 'etf-world', new D(180), new D(0), 4),
      );
      hold(
        'delta-pea:etf-europe',
        buy(
          'delta-pea',
          addDays(dca, 1),
          month % 2 ? 'etf-europe' : 'etf-em',
          new D(69),
          new D(0),
          4,
        ),
      );
      transfer('alpha-courant', 'gamma-cto', dca, '200.00');
      hold(
        'gamma-cto:etf-sp500',
        buy('gamma-cto', addDays(dca, 1), 'etf-sp500', new D(100), new D(1), 4),
      );
      if (month % 3 === 1)
        hold(
          'gamma-cto:etf-div',
          buy('gamma-cto', addDays(dca, 2), 'etf-div', new D(98), new D(1), 4),
        );
      if (month % 4 === 2)
        hold(
          'gamma-cto:stk-nvidia',
          buy('gamma-cto', addDays(dca, 2), 'stk-nvidia', new D(99), new D(1), 4, undefined),
        );
      // crypto : EUR → USD sur l'exchange
      const usdAmount = new D(100).div(fxAt(dca)).toDecimalPlaces(2);
      transfer('alpha-courant', 'epsilon', dca, '100.00', usdAmount.toFixed(2), 'USD');
      const fee = usdAmount.times('0.001').toDecimalPlaces(2);
      hold('epsilon:btc', buy('epsilon', addDays(dca, 1), 'btc', usdAmount.times('0.6'), fee, 8));
      hold(
        'epsilon:eth',
        buy('epsilon', addDays(dca, 1), 'eth', usdAmount.times('0.25'), new D(0), 8),
      );
      hold(
        'epsilon:sol',
        buy(
          'epsilon',
          addDays(dca, 1),
          month % 2 ? 'sol' : month % 3 ? 'ada' : 'dot',
          usdAmount.times('0.14'),
          new D(0),
          6,
        ),
      );
    }
    // Compte commun : ouvert il y a 18 mois, commun (50 %) depuis 12 mois. Aléa séparé : le reste du seed ne bouge pas.
    if (day(3) >= monthsAgo(18) && inRange(day(3))) {
      const jr = new Rng(seed + 7000 + year * 100 + month);
      const joint = day(3) >= monthsAgo(12);
      transfer('alpha-courant', 'commun', day(3), '400.00');
      if (joint)
        tx.push({
          external_id: id('cot', day(4)),
          account_external_id: 'commun',
          date: day(4),
          type: 'apport',
          amount: '400.00',
          label: 'Versement co-titulaire',
        });
      for (let k = 0; k < (joint ? 4 : 2); k++) {
        const d = day(jr.int(5, 28));
        if (inRange(d))
          spend('commun', d, jr.euros(40, 120), 'alimentation', 'Marché Bio', 'Courses communes');
      }
    }
    // Zeta : achat ponctuel
    if (month % 4 === 0 && inRange(day(16))) {
      transfer('beta-courant', 'zeta', day(16), '200.00');
      hold(
        'zeta:eth',
        buy('zeta', day(17), month % 8 === 0 ? 'eth' : 'btc', new D(200), new D(0), 8),
      );
    }
    // PEE : versement trimestriel + abondement, investis en FCPE
    if (month % 3 === 0 && inRange(day(20))) {
      transfer('alpha-courant', 'eta-pee', day(20), '200.00');
      tx.push({
        external_id: id('abond', day(20)),
        account_external_id: 'eta-pee',
        date: day(20),
        type: 'apport',
        amount: '100.00',
        label: 'Abondement employeur',
      });
      buy('eta-pee', day(22), 'fcpe-actions', new D(240), new D(0), 4);
      buy('eta-pee', day(22), 'fcpe-monetaire', new D(60), new D(0), 4);
    }
    // LDDS ponctuel depuis Beta
    if (month === 4 && inRange(day(9))) transfer('beta-courant', 'beta-ldds', day(9), '500.00');
    // Alimentation du compte Beta depuis le compte principal
    if (inRange(day(28)))
      transfer('alpha-courant', 'beta-courant', day(28), cents(rng.int(140000, 175000)));

    // Intérêts et dividendes
    if (inRange(day(1))) {
      tx.push({
        external_id: id('int-tr', day(1)),
        account_external_id: 'gamma-cto',
        date: day(1),
        type: 'interet',
        amount: rng.euros(1, 3),
        label: 'Intérêts sur espèces',
      });
      tx.push({
        external_id: id('int-nv', day(1)),
        account_external_id: 'zeta-strat',
        date: day(1),
        type: 'interet',
        amount: new D(1500)
          .times('0.05')
          .div(12)
          .times(new D('1.004').pow(yearsIn * 12 + month))
          .toDecimalPlaces(2)
          .toFixed(2),
        currency: 'USD',
        label: 'Rendement stratégie',
      });
    }
    if (month === 12 && inRange(day(31))) {
      tx.push({
        external_id: id('int-la', day(28)),
        account_external_id: 'alpha-livret-a',
        date: day(28),
        type: 'interet',
        amount: rng.euros(380, 460),
        label: 'Intérêts Livret A',
      });
      tx.push({
        external_id: id('int-ldds', day(28)),
        account_external_id: 'beta-ldds',
        date: day(28),
        type: 'interet',
        amount: rng.euros(120, 160),
        label: 'Intérêts LDDS',
      });
    }
    if (month === 5 && inRange(day(20)))
      tx.push({
        external_id: id('div-ai', day(20)),
        account_external_id: 'gamma-cto',
        date: day(20),
        type: 'dividende',
        asset_external_id: 'stk-airliquide',
        amount: r2(new D('3.2').times(8)),
        label: 'Dividende Air Liquide',
      });
    if ([3, 6, 9, 12].includes(month) && inRange(day(18))) {
      const q = holdings.get('gamma-cto:etf-div') ?? new D(0);
      if (q.gt(0))
        tx.push({
          external_id: id('div-edv', day(18)),
          account_external_id: 'gamma-cto',
          date: day(18),
          type: 'dividende',
          asset_external_id: 'etf-div',
          amount: r2(q.times('0.35')),
          label: 'Dividende ETF',
        });
      tx.push({
        external_id: id('div-aapl', day(18)),
        account_external_id: 'gamma-cto',
        date: day(18),
        type: 'dividende',
        asset_external_id: 'stk-apple',
        amount: r2(new D('0.25').times(10)),
        currency: 'USD',
        label: 'Dividende Apple',
      });
    }
    // Transferts vers le wallet tous les 6 mois
    if (month % 6 === 0 && inRange(day(24))) {
      const q = new D('0.006');
      const g = id('wal', day(24));
      tx.push({
        external_id: `${g}-out`,
        account_external_id: 'epsilon',
        date: day(24),
        type: 'virement_interne',
        asset_external_id: 'btc',
        quantity: `-${q}`,
        amount: '0',
        transfer_group: g,
        label: 'Retrait vers wallet',
      });
      tx.push({
        external_id: `${g}-fee`,
        account_external_id: 'epsilon',
        date: day(24),
        type: 'frais',
        asset_external_id: 'btc',
        amount: '-1.50',
        label: 'Frais de réseau',
      });
      tx.push({
        external_id: `${g}-in`,
        account_external_id: 'wallet',
        date: day(24),
        type: 'virement_interne',
        asset_external_id: 'btc',
        quantity: q.toString(),
        amount: '0',
        currency: 'USD',
        transfer_group: g,
        label: 'Réception depuis Epsilon',
      });
    }
  }

  // Ventes : Kering soldée (vente totale, perte), prise de bénéfices partielle sur ETH.
  const keringSale = monthsAgo(9, '12');
  sell('gamma-cto', keringSale, 'stk-kering', new D(4), new D(1));
  const ethSale = monthsAgo(5, '16');
  sell('epsilon', ethSale, 'eth', new D('0.3'), new D('2'));

  return {
    reference: { institutions: INSTITUTIONS, accounts, assets, subscriptions },
    market: { prices, fx_rates },
    movements: {
      transactions: tx.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      valuations,
    },
  };
}
