import { describe, expect, it } from 'vitest';
import {
  D,
  THEME_BACKGROUNDS,
  DEFAULT_ASSET_CLASSES,
  DEFAULT_CATEGORIES,
  addMonths,
  annualCost,
  checkTransactionSigns,
  computeAccountSeries,
  computeCashflow,
  contrast,
  dailyReturn,
  dec,
  decStr,
  applyOwnership,
  detectSubscriptions,
  ownershipTransfers,
  shareAt,
  mergeDebtAnchors,
  money,
  pct,
  periodPerformance,
  rangeStart,
  sampleWeekly,
  unrealizedGain,
  type CoreTransaction,
  type MarketData,
  type Dec,
  type PositionSeries,
  type CashflowTx,
  type ChargeInput,
} from './index';

const fp = (value: string, flow = '0') => ({ value: dec(value), flow: dec(flow) });

function market(
  prices: Record<string, Record<string, string>>,
  fx: Record<string, string> = {},
): MarketData {
  return {
    fx: (ccy) => (fx[ccy] ? dec(fx[ccy]) : null),
    price: (assetId, date) => {
      const series = prices[assetId] ?? {};
      const keys = Object.keys(series)
        .filter((d) => d <= date)
        .sort();
      const k = keys[keys.length - 1];
      return k ? dec(series[k]!) : null;
    },
  };
}

let seq = 0;
function tx(
  p: Partial<CoreTransaction> & Pick<CoreTransaction, 'date' | 'type' | 'amount'>,
): CoreTransaction {
  seq += 1;
  return {
    id: `t${String(seq).padStart(4, '0')}`,
    accountId: 'A',
    assetId: null,
    quantity: null,
    unitPrice: null,
    currency: 'EUR',
    ...p,
  };
}

const point = (s: PositionSeries, date: string) => s.points.find((p) => p.date === date)!;

describe('décimaux', () => {
  it('représentation canonique sans flottant', () => {
    expect(decStr(dec('0.1').plus('0.2'))).toBe('0.3');
    expect(decStr(dec('10.500'))).toBe('10.5');
    expect(money(dec('-0.001'))).toBe('0.00');
    expect(money(dec('2.345'))).toBe('2.35');
    expect(pct(dec('0.034217'))).toBe('3.42');
    expect(pct(null)).toBeNull();
  });
});

describe('périodes', () => {
  const today = '2026-12-16';
  it('calcule le jour de référence de chaque période', () => {
    expect(rangeStart('1J', today)).toBe('2026-12-15');
    expect(rangeStart('7J', today)).toBe('2026-12-09');
    expect(rangeStart('1M', today)).toBe('2026-11-16');
    expect(rangeStart('3M', today)).toBe('2026-09-16');
    expect(rangeStart('6M', today)).toBe('2026-06-16');
    expect(rangeStart('YTD', today)).toBe('2025-12-31');
    expect(rangeStart('1A', today)).toBe('2025-12-16');
    expect(rangeStart('TOUT', today)).toBeNull();
  });
  it('borne la fin de mois', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });
});

describe('TWR et variation', () => {
  it('sans flux : TWR = rendement simple', () => {
    const p = periodPerformance(dec('100'), [fp('110'), fp('121')]);
    expect(p.twr!.toFixed(4)).toBe('0.2100');
    expect(p.variation.toFixed()).toBe('21');
  });

  it('neutralise les apports (flux en début de journée)', () => {
    // 100 → apport de 100 le jour 2 → 220 : r1 = 10 %, r2 = 220 / (110 + 100) − 1
    const p = periodPerformance(dec('100'), [fp('110'), fp('220', '100')]);
    expect(p.variation.toFixed()).toBe('20');
    const expected = dec('1.1').times(dec('220').div('210')).minus(1);
    expect(p.twr!.toFixed(10)).toBe(expected.toFixed(10));
  });

  it('achat en cours de période : part de la première valorisation', () => {
    const p = periodPerformance(dec('0'), [fp('0'), fp('1000', '1000'), fp('1050')]);
    expect(p.twr!.toFixed(4)).toBe('0.0500');
    expect(p.variation.toFixed()).toBe('50');
  });

  it('vente totale : convention fin de journée (D23), pas de −100 %', () => {
    // Ligne à 1000, vendue 990 le lendemain (prix de vente ≠ clôture veille)
    expect(dailyReturn(dec('1000'), dec('0'), dec('-990'))!.toFixed(4)).toBe('-0.0100');
    const p = periodPerformance(dec('1000'), [fp('0', '-990')]);
    expect(p.twr!.toFixed(4)).toBe('-0.0100');
    expect(p.variation.toFixed()).toBe('-10');
  });

  it('rien de détenu : TWR non défini', () => {
    expect(periodPerformance(dec('0'), [fp('0'), fp('0')]).twr).toBeNull();
  });

  it('même formule à tous les niveaux : agrégat = somme des valeurs et flux', () => {
    const a = [fp('105'), fp('110')];
    const b = [fp('210', '100'), fp('200')];
    const agg = a.map((x, i) => ({
      value: x.value.plus(b[i]!.value),
      flow: x.flow.plus(b[i]!.flow),
    }));
    const pa = periodPerformance(dec('100'), a);
    const pb = periodPerformance(dec('100'), b);
    const pg = periodPerformance(dec('200'), agg);
    expect(pg.variation.toFixed()).toBe(pa.variation.plus(pb.variation).toFixed());
  });
});

describe('+/− value', () => {
  it('valeur − quantité × PRU', () => {
    const g = unrealizedGain(dec('1200'), dec('1000'));
    expect(g.gain.toFixed()).toBe('200');
    expect(g.ratio!.toFixed()).toBe('0.2');
    expect(unrealizedGain(dec('5'), dec('0')).ratio).toBeNull();
  });
});

describe('valorisation des lignes', () => {
  const assets = new Map([
    ['ETF', { id: 'ETF', currency: 'EUR' }],
    ['AAPL', { id: 'AAPL', currency: 'USD' }],
  ]);

  it('PRU frais inclus (coût = montant payé), moyenne pondérée ; une vente ne modifie pas le PRU', () => {
    const txs = [
      tx({ date: '2026-01-01', type: 'apport', amount: '5000' }),
      tx({ date: '2026-01-02', type: 'achat', assetId: 'ETF', quantity: '10', amount: '-1001' }),
      tx({
        date: '2026-01-03',
        type: 'achat',
        assetId: 'ETF',
        quantity: '10',
        unitPrice: '120',
        amount: '-1201',
      }),
      tx({ date: '2026-01-04', type: 'vente', assetId: 'ETF', quantity: '-5', amount: '649' }),
    ];
    const m = market({ ETF: { '2026-01-02': '100', '2026-01-03': '120', '2026-01-04': '130' } });
    const series = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: m,
      to: '2026-01-04',
    });
    const etf = series.find((s) => s.assetId === 'ETF')!;
    const last = point(etf, '2026-01-04');
    expect(last.quantity.toFixed()).toBe('15');
    // PRU = (1001 + 1201) / 20 = 110,1 ; base = 15 × 110,1
    expect(last.costEur.toFixed()).toBe('1651.5');
    expect(last.valueEur.toFixed()).toBe('1950');
    const cash = series.find((s) => s.assetId === null)!;
    expect(point(cash, '2026-01-04').valueCcy.toFixed()).toBe(String(5000 - 1001 - 1201 + 649));
  });

  it('les frais payés à l’achat font partie du coût : variation = valeur − coût', () => {
    const txs = [
      tx({ date: '2026-01-01', type: 'apport', amount: '1000' }),
      tx({ date: '2026-01-02', type: 'achat', assetId: 'ETF', quantity: '9', amount: '-905' }),
    ];
    const m = market({ ETF: { '2026-01-02': '100' } });
    const series = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: m,
      to: '2026-01-02',
    });
    const pts = series.map((s) => point(s, '2026-01-02'));
    const day = {
      value: pts.reduce((a, p) => a.plus(p.valueEur), dec('0')),
      flow: pts.reduce((a, p) => a.plus(p.flowEur), dec('0')),
    };
    const perf = periodPerformance(dec('1000'), [day]);
    expect(perf.variation.toFixed()).toBe('-5');
  });

  it('achat puis revente le même jour : les entrées passent avant les sorties', () => {
    const txs = [
      tx({
        id: 'a',
        date: '2026-01-01',
        type: 'vente',
        assetId: 'ETF',
        quantity: '-9',
        amount: '900',
      }),
      tx({
        id: 'b',
        date: '2026-01-01',
        type: 'achat',
        assetId: 'ETF',
        quantity: '10',
        amount: '-1000',
      }),
    ];
    const etf = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: market({ ETF: { '2026-01-01': '100' } }),
      to: '2026-01-01',
    }).find((s) => s.assetId === 'ETF')!;
    const d1 = point(etf, '2026-01-01');
    expect(d1.quantity.toFixed()).toBe('1');
    expect(d1.costEur.toFixed()).toBe('100');
  });

  it('quantité reçue sans paiement (prix 0) : pas un apport, le PRU baisse', () => {
    const txs = [
      tx({
        date: '2026-01-01',
        type: 'apport',
        assetId: 'ETF',
        quantity: '10',
        unitPrice: '100',
        amount: '0',
      }),
      tx({
        date: '2026-01-02',
        type: 'apport',
        assetId: 'ETF',
        quantity: '10',
        unitPrice: '0',
        amount: '0',
      }),
    ];
    const m = market({ ETF: { '2026-01-01': '100' } });
    const etf = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: m,
      to: '2026-01-02',
    }).find((s) => s.assetId === 'ETF')!;
    const d2 = point(etf, '2026-01-02');
    expect(d2.flowEur.toFixed()).toBe('0');
    expect(d2.costEur.div(d2.quantity).toFixed()).toBe('50');
  });

  it('ligne en USD : quantité × prix × taux de change ; PRU au taux du jour d’achat', () => {
    const txs = [
      tx({ date: '2026-02-01', type: 'apport', amount: '1000' }),
      tx({
        date: '2026-02-01',
        type: 'achat',
        assetId: 'AAPL',
        quantity: '5',
        unitPrice: '200',
        currency: 'USD',
        amount: '-1000',
      }),
    ];
    const m: MarketData = {
      fx: (ccy, date) => (ccy === 'USD' ? dec(date < '2026-02-02' ? '0.9' : '0.8') : null),
      price: (_id, date) => dec(date < '2026-02-02' ? '200' : '220'),
    };
    const series = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: m,
      to: '2026-02-02',
    });
    const aapl = series.find((s) => s.assetId === 'AAPL')!;
    const p = point(aapl, '2026-02-02');
    expect(p.valueCcy.toFixed()).toBe('1100');
    expect(p.valueEur.toFixed()).toBe('880');
    expect(p.costEur.toFixed()).toBe('900');
  });

  it('dividende : rendement au niveau ligne et compte, pas un apport', () => {
    const txs = [
      tx({ date: '2026-03-01', type: 'apport', amount: '1000' }),
      tx({
        date: '2026-03-01',
        type: 'achat',
        assetId: 'ETF',
        quantity: '10',
        unitPrice: '100',
        amount: '-1000',
      }),
      tx({ date: '2026-03-02', type: 'dividende', assetId: 'ETF', amount: '20' }),
    ];
    const m = market({ ETF: { '2026-03-01': '100' } });
    const series = computeAccountSeries({
      account: { id: 'A', role: 'investissement', currency: 'EUR' },
      transactions: txs,
      assets,
      anchors: [],
      market: m,
      to: '2026-03-02',
    });
    const etf = series.find((s) => s.assetId === 'ETF')!;
    const cash = series.find((s) => s.assetId === null)!;
    const lineDay = point(etf, '2026-03-02');
    const line = periodPerformance(dec('1000'), [
      { value: lineDay.valueEur, flow: lineDay.flowEur },
    ]);
    expect(line.variation.toFixed()).toBe('20');
    const c = point(cash, '2026-03-02');
    const acct = periodPerformance(dec('1000'), [
      { value: lineDay.valueEur.plus(c.valueEur), flow: lineDay.flowEur.plus(c.flowEur) },
    ]);
    expect(acct.variation.toFixed()).toBe('20');
    expect(acct.twr!.toFixed()).toBe('0.02');
  });

  it('virement interne : flux sur chaque compte, neutre au global', () => {
    const courant = computeAccountSeries({
      account: { id: 'C', role: 'courant', currency: 'EUR' },
      transactions: [
        tx({ accountId: 'C', date: '2026-04-01', type: 'revenu', amount: '3000' }),
        tx({ accountId: 'C', date: '2026-04-02', type: 'virement_interne', amount: '-500' }),
      ],
      assets,
      anchors: [],
      market: market({}),
      to: '2026-04-02',
    });
    const livret = computeAccountSeries({
      account: { id: 'L', role: 'epargne', currency: 'EUR' },
      transactions: [
        tx({ accountId: 'L', date: '2026-04-02', type: 'virement_interne', amount: '500' }),
      ],
      assets,
      anchors: [],
      market: market({}),
      to: '2026-04-02',
    });
    const c = point(courant[0]!, '2026-04-02');
    const l = point(livret[0]!, '2026-04-02');
    expect(c.flowEur.toFixed()).toBe('-500');
    expect(l.flowEur.toFixed()).toBe('500');
    expect(c.flowEur.plus(l.flowEur).toFixed()).toBe('0');
  });

  it('solde d’ouverture = apport ; valorisations suivantes = performance (valeur déclarée)', () => {
    const s = computeAccountSeries({
      account: { id: 'P', role: 'investissement', currency: 'EUR' },
      transactions: [tx({ accountId: 'P', date: '2026-01-15', type: 'apport', amount: '100' })],
      assets,
      anchors: [
        { date: '2026-01-01', value: '1000' },
        { date: '2026-01-31', value: '1150' },
      ],
      market: market({}),
      to: '2026-01-31',
    })[0]!;
    expect(point(s, '2026-01-01').flowEur.toFixed()).toBe('1000');
    expect(point(s, '2026-01-15').valueEur.toFixed()).toBe('1100');
    expect(point(s, '2026-01-31').valueEur.toFixed()).toBe('1150');
    expect(point(s, '2026-01-31').flowEur.toFixed()).toBe('0');
    expect(point(s, '2026-01-31').costEur.toFixed()).toBe('1100');
  });

  it('dette : valeur = −capital restant dû, sans performance', () => {
    const anchors = mergeDebtAnchors(
      [{ date: '2026-02-01', value: '9500' }],
      [
        { date: '2026-01-01', capital: '10000' },
        { date: '2026-02-01', capital: '9600' },
      ],
    );
    const s = computeAccountSeries({
      account: { id: 'D', role: 'dette', currency: 'EUR' },
      transactions: [],
      assets,
      anchors,
      market: market({}),
      to: '2026-02-01',
    })[0]!;
    expect(point(s, '2026-01-01').valueEur.toFixed()).toBe('-10000');
    const last = point(s, '2026-02-01');
    expect(last.valueEur.toFixed()).toBe('-9500');
    expect(last.flowEur.toFixed()).toBe('500');
    const pts = s.points.slice(1).map((p) => ({ value: p.valueEur, flow: p.flowEur }));
    expect(periodPerformance(dec('-10000'), pts).variation.toFixed()).toBe('0');
  });
});

describe('quote-part de détention', () => {
  const periods = [{ from: '2026-01-03', share: '0.5' }];
  const series: PositionSeries = {
    accountId: 'A',
    assetId: null,
    kind: 'balance',
    currency: 'EUR',
    points: ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04'].map((date, i) => ({
      date,
      quantity: dec('0'),
      valueCcy: dec(['100', '110', '110', '121'][i]!),
      valueEur: dec(['100', '110', '110', '121'][i]!),
      flowEur: dec(i === 0 ? '100' : '0'),
      costEur: dec('100'),
    })),
  };

  it('100 % avant la première période, puis la part datée', () => {
    expect(shareAt(periods, '2026-01-02').toFixed()).toBe('1');
    expect(shareAt(periods, '2026-01-03').toFixed()).toBe('0.5');
  });

  it('ma part = total × quote-part ; le changement de part est un flux, le TWR est inchangé', () => {
    const owned = applyOwnership(series, periods);
    const d3 = owned.points[2]!;
    expect(d3.valueEur.toFixed()).toBe('55');
    expect(d3.totalEur.toFixed()).toBe('110');
    expect(d3.flowEur.toFixed()).toBe('-55'); // cession de la moitié
    expect(d3.costEur.toFixed()).toBe('50');
    const perf = (pts: { valueEur: Dec; flowEur: Dec }[]) =>
      periodPerformance(
        pts[0]!.valueEur,
        pts.slice(1).map((p) => ({ value: p.valueEur, flow: p.flowEur })),
      );
    expect(perf(owned.points).twr!.toFixed()).toBe(perf(series.points).twr!.toFixed());
    expect(perf(owned.points).variation.toFixed()).toBe('15.5'); // 10 à 100 % + 5,5 à 50 %
  });

  it('cession de quote-part sur un mois', () => {
    const out = ownershipTransfers(periods, '2026-01-01', '2026-01-31', () => dec('110'));
    expect(out.toFixed()).toBe('55');
    expect(
      ownershipTransfers(periods, '2026-02-01', '2026-02-28', () => dec('110')).toFixed(),
    ).toBe('0');
  });
});

describe('flux, épargne, Sankey', () => {
  const labels = {
    category: (k: string) => ({ name: k, color: '#000000' }),
    account: (id: string) => ({ name: id, color: '#000000' }),
  };
  const t = (
    type: CashflowTx['type'],
    amountEur: string,
    category: string | null = null,
    counterpartRole: CashflowTx['counterpartRole'] = null,
  ): CashflowTx => ({
    type,
    amountEur,
    category,
    counterpartAccountId: counterpartRole ? `acct-${counterpartRole}` : null,
    counterpartRole,
  });

  it('revenus, dépenses, épargné, investi, taux ; virements internes exclus', () => {
    const cf = computeCashflow(
      [
        t('revenu', '3000', 'salaire'),
        t('depense', '-1200', 'logement'),
        t('depense', '-300', 'alimentation'),
        t('virement_interne', '-500', null, 'investissement'),
        t('virement_interne', '200', null, 'courant'),
      ],
      labels,
    );
    expect(cf.income.toFixed()).toBe('3000');
    expect(cf.expenses.toFixed()).toBe('1500');
    expect(cf.saved.toFixed()).toBe('1500');
    expect(cf.savingsRate!.toFixed()).toBe('0.5');
    expect(cf.invested.toFixed()).toBe('500');
    expect(cf.investmentRate!.toFixed(4)).toBe('0.1667');
    const stay = cf.nodes.find((n) => n.id === 'stay')!;
    expect(stay.value.toFixed()).toBe('1000');
    // conservation du Sankey : entrées du centre = sorties
    const into = cf.links
      .filter((l) => l.target === 'center')
      .reduce((a, l) => a.plus(l.value), dec('0'));
    const out = cf.links
      .filter((l) => l.source === 'center')
      .reduce((a, l) => a.plus(l.value), dec('0'));
    expect(into.toFixed()).toBe(out.toFixed());
  });

  it('à gauche, seulement l’argent venu de l’extérieur ; le manque est un déficit (D89)', () => {
    const cf = computeCashflow(
      [
        t('revenu', '2000', 'salaire'),
        t('depense', '-2600', 'voyages'),
        // retrait du livret vers le compte courant : jamais un revenu
        t('virement_interne', '600', null, 'epargne'),
      ],
      labels,
    );
    expect(cf.income.toFixed()).toBe('2000');
    expect(cf.saved.toFixed()).toBe('-600');
    expect(cf.savingsRate!.toFixed()).toBe('-0.3');
    expect(cf.nodes.find((n) => n.id === 'drawn')).toBeUndefined();
    expect(cf.nodes.find((n) => n.id === 'deficit')!.value.toFixed()).toBe('600');
    expect(cf.nodes.find((n) => n.id === 'center')!.value.toFixed()).toBe('2000');
    expect(cf.nodes.find((n) => n.id === 'stay')).toBeUndefined();
  });

  it('réallocation entre livrets : seul le net placé sort, pas de faux déficit', () => {
    const cf = computeCashflow(
      [
        t('revenu', '2000', 'salaire'),
        t('depense', '-1500', 'voyages'),
        { ...t('virement_interne', '-800', null, 'epargne'), counterpartAccountId: 'ldd' },
        { ...t('virement_interne', '600', null, 'epargne'), counterpartAccountId: 'lep' },
      ],
      labels,
    );
    expect(cf.invested.toFixed()).toBe('200');
    expect(cf.nodes.find((n) => n.id === 'acct:ldd')!.value.toFixed()).toBe('200');
    expect(cf.nodes.find((n) => n.id === 'deficit')).toBeUndefined();
    expect(cf.nodes.find((n) => n.id === 'stay')!.value.toFixed()).toBe('300');
  });

  it('un retrait d’épargne non dépensé ne gonfle ni les revenus ni le reste', () => {
    const cf = computeCashflow(
      [
        t('revenu', '2000', 'salaire'),
        t('depense', '-1000', 'voyages'),
        t('virement_interne', '500', null, 'epargne'),
      ],
      labels,
    );
    expect(cf.nodes.find((n) => n.id === 'center')!.value.toFixed()).toBe('2000');
    expect(cf.nodes.find((n) => n.id === 'stay')!.value.toFixed()).toBe('1000');
    expect(cf.nodes.find((n) => n.id === 'deficit')).toBeUndefined();
  });

  it('compte partagé : « Pour autrui » = part d’autrui de mes versements, net des apports d’autrui', () => {
    const cf = computeCashflow(
      [
        t('revenu', '3000', 'salaire'),
        // vers un placement détenu à 70 % : 70 investis, 30 pour autrui
        {
          ...t('virement_interne', '-100', null, 'investissement'),
          counterpartAmountEur: '70',
        },
        // vers un compte courant commun à 50 % (deux jambes courantes)
        { ...t('virement_interne', '-200', null, 'courant'), counterpartAmountEur: '100' },
        {
          ...t('virement_interne', '100', null, 'courant'),
          counterpartAmountEur: '-200',
          shared: true,
        },
        // apport de l'autre détenteur, ma part
        { ...t('apport', '100'), shared: true },
        // dépense commune, ma part
        { ...t('depense', '-40', 'alimentation'), shared: true },
      ],
      labels,
    );
    expect(cf.invested.toFixed()).toBe('70');
    expect(cf.forOthers.toFixed()).toBe('30');
    expect(cf.expenses.toFixed()).toBe('40');
    expect(cf.saved.toFixed()).toBe('2930');
    expect(cf.nodes.find((n) => n.id === 'others')!.side).toBe('target');
    const into = cf.links
      .filter((l) => l.target === 'center')
      .reduce((a, l) => a.plus(l.value), dec('0'));
    const out = cf.links
      .filter((l) => l.source === 'center')
      .reduce((a, l) => a.plus(l.value), dec('0'));
    expect(into.toFixed()).toBe(out.toFixed());
  });

  it('cession de quote-part : « Pour autrui » du mois', () => {
    const cf = computeCashflow([t('revenu', '1000', 'salaire')], labels, dec('250'));
    expect(cf.forOthers.toFixed()).toBe('250');
    expect(cf.saved.toFixed()).toBe('750');
  });

  it('remboursement marchand positif réduit les dépenses', () => {
    const cf = computeCashflow(
      [
        t('revenu', '1000', 'salaire'),
        t('depense', '-100', 'shopping'),
        t('depense', '40', 'shopping'),
      ],
      labels,
    );
    expect(cf.expenses.toFixed()).toBe('60');
  });
});

describe('abonnements', () => {
  const monthly = (
    merchant: string,
    from: string,
    n: number,
    amount: (i: number) => string,
  ): ChargeInput[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `${merchant}${i}`,
      date: addMonths(from, i),
      merchant,
      amount: amount(i),
      category: 'loisirs_culture',
    }));

  it('détecte un mensuel et historise une hausse de prix', () => {
    const charges = monthly('StreamCo', '2025-01-05', 12, (i) => (i < 7 ? '13.49' : '15.49'));
    const [s] = detectSubscriptions(charges, '2025-12-20');
    expect(s!.frequency).toBe('mensuel');
    expect(s!.amount).toBe('15.49');
    expect(s!.history).toEqual([{ date: '2025-08-05', from: '13.49', to: '15.49' }]);
    expect(s!.nextDate).toBe('2026-01-05');
    expect(annualCost(dec(s!.amount), s!.frequency).toFixed()).toBe('185.88');
    expect(s!.overdue).toBe(false);
  });

  it('détecte un annuel avec 2 occurrences', () => {
    const charges: ChargeInput[] = [
      { id: 'a', date: '2024-03-10', merchant: 'CloudBox', amount: '99.00', category: null },
      { id: 'b', date: '2025-03-12', merchant: 'CloudBox', amount: '99.00', category: null },
    ];
    const [s] = detectSubscriptions(charges, '2025-06-01');
    expect(s!.frequency).toBe('annuel');
    expect(s!.nextDate).toBe('2026-03-12');
  });

  it('ignore les montants instables et les marchands irréguliers', () => {
    const unstable = monthly('Shop', '2025-01-01', 5, (i) => (i % 2 ? '10.00' : '30.00'));
    expect(detectSubscriptions(unstable, '2025-06-01')).toHaveLength(0);
    const two: ChargeInput[] = monthly('Gym', '2025-01-01', 2, () => '30');
    expect(detectSubscriptions(two, '2025-03-01')).toHaveLength(0);
  });

  it('marque un abonnement arrêté (plus de prélèvement)', () => {
    const charges = monthly('Presse', '2024-01-03', 6, () => '9.99');
    const [s] = detectSubscriptions(charges, '2025-01-01');
    expect(s!.overdue).toBe(true);
  });
});

describe('ingestion : cohérence des signes', () => {
  const base = { external_id: 'x', account_external_id: 'a', date: '2026-01-01' };
  it('refuse un achat à quantité négative avec un hint', () => {
    const e = checkTransactionSigns({
      ...base,
      type: 'achat',
      asset_external_id: 'etf',
      quantity: '-1',
      amount: '-100',
    });
    expect(e?.path).toBe('quantity');
    expect(e?.hint).toBeTruthy();
  });
  it('accepte une vente cohérente', () => {
    expect(
      checkTransactionSigns({
        ...base,
        type: 'vente',
        asset_external_id: 'etf',
        quantity: '-1',
        amount: '100',
      }),
    ).toBeNull();
  });
  it('accepte un virement interne sans transfer_group (jambe seule, D86)', () => {
    expect(checkTransactionSigns({ ...base, type: 'virement_interne', amount: '-100' })).toBeNull();
  });
});

describe('séries', () => {
  it('échantillonne au-delà d’un an et garde le dernier point', () => {
    const pts = Array.from({ length: 800 }, (_, i) => ({
      t: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
      value: String(i),
    }));
    const s = sampleWeekly(pts);
    expect(s.length).toBeLessThan(130);
    expect(s[s.length - 1]).toBe(pts[pts.length - 1]);
  });
});

describe('palette de données', () => {
  it('chaque couleur atteint 3:1 sur les fonds clairs et sombres (AA éléments graphiques)', () => {
    const colors = [...DEFAULT_ASSET_CLASSES, ...DEFAULT_CATEGORIES].map((c) => c.color);
    for (const c of colors) {
      for (const bg of [...THEME_BACKGROUNDS.light, ...THEME_BACKGROUNDS.dark]) {
        expect(contrast(c, bg), `${c} sur ${bg}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('aucune couleur de classe dupliquée', () => {
    const cls = DEFAULT_ASSET_CLASSES.map((c) => c.color);
    expect(new Set(cls).size).toBe(cls.length);
  });
});

describe('décimal', () => {
  it('n’utilise jamais de flottant binaire', () => {
    expect(new D('0.1').plus('0.2').eq('0.3')).toBe(true);
  });
});

describe('fuseau Europe/Paris', () => {
  it('minuit à Paris en hiver et en été', async () => {
    const { parisMidnight } = await import('./dates');
    expect(parisMidnight('2026-12-17').toISOString()).toBe('2026-12-16T23:00:00.000Z');
    expect(parisMidnight('2026-07-01').toISOString()).toBe('2026-06-30T22:00:00.000Z');
  });
});
