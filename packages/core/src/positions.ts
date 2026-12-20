import { D, ZERO, dec, type Dec } from './decimal';
import { eachDay, type IsoDate } from './dates';
import type { AccountRole, TransactionType } from './enums';

/**
 * Valorisation quotidienne des lignes d'un compte.
 * Une ligne = (compte, actif) ; la ligne (compte, null) porte la trésorerie ou la valeur déclarée du compte.
 * Fonction pure : toutes les données de marché sont injectées.
 */

export interface CoreTransaction {
  id: string;
  accountId: string;
  date: IsoDate;
  type: TransactionType;
  assetId: string | null;
  quantity: string | null;
  unitPrice: string | null;
  amount: string;
  currency: string;
}

export interface CoreAccount {
  id: string;
  role: AccountRole;
  currency: string;
}

export interface CoreAsset {
  id: string;
  currency: string;
}

/** Valorisation déclarée du compte (solde ou capital restant dû) en fin de journée. */
export interface BalanceAnchor {
  date: IsoDate;
  value: string;
}

export interface MarketData {
  /** EUR pour 1 unité de `currency`, dernier taux connu ≤ date. */
  fx(currency: string, date: IsoDate): Dec | null;
  /** Dernier prix unitaire connu ≤ fin de journée (prix de marché ou valeur déclarée), devise de cotation. */
  price(assetId: string, date: IsoDate): Dec | null;
}

export type PositionKind = 'asset' | 'balance' | 'debt';

export interface DayPoint {
  date: IsoDate;
  quantity: Dec;
  valueCcy: Dec;
  valueEur: Dec;
  /** Flux nets du jour en EUR (convention : début de journée). */
  flowEur: Dec;
  /** Base de coût cumulée en EUR : quantité × PRU (ligne cotée) ou apports nets cumulés (ligne sans instrument). */
  costEur: Dec;
}

export interface PositionSeries {
  accountId: string;
  assetId: string | null;
  kind: PositionKind;
  currency: string;
  points: DayPoint[];
}

export class MissingMarketDataError extends Error {
  constructor(
    message: string,
    readonly detail: { kind: 'fx' | 'price'; key: string; date: IsoDate },
  ) {
    super(message);
  }
}

function fxOrThrow(market: MarketData, ccy: string, date: IsoDate): Dec {
  if (ccy === 'EUR') return new D(1);
  const r = market.fx(ccy, date);
  if (!r)
    throw new MissingMarketDataError(`Aucun taux de change ${ccy}→EUR connu au ${date}.`, {
      kind: 'fx',
      key: ccy,
      date,
    });
  return r;
}

/** Types dont le montant est du rendement (pas un flux) pour la ligne trésorerie : intérêts, dividendes, frais isolés (D72). */
function isCashReturn(t: CoreTransaction): boolean {
  return (
    t.type === 'interet' || t.type === 'frais' || (t.type === 'dividende' && t.assetId === null)
  );
}

interface AssetState {
  qty: Dec;
  cost: Dec;
  flow: Dec;
  lastUnit: Dec | null; // dernier prix de transaction (devise de cotation), repli si aucun prix
  prevValue: Dec;
  started: boolean;
}

/**
 * Calcule les séries quotidiennes de toutes les lignes d'un compte, du premier événement à `to` inclus.
 * `anchors` : valorisations déclarées du compte (sans actif), triées par date.
 * Pour un compte de rôle `dette`, `anchors` porte le capital restant dû (positif).
 */
export function computeAccountSeries(params: {
  account: CoreAccount;
  transactions: CoreTransaction[];
  assets: Map<string, CoreAsset>;
  anchors: BalanceAnchor[];
  market: MarketData;
  to: IsoDate;
}): PositionSeries[] {
  const { account, assets, market, to } = params;
  // Dans une journée, les entrées de quantité avant les sorties : un actif reçu puis cédé le même
  // jour ne passe jamais par un stock négatif (qui remettrait son coût à zéro).
  const exit = (t: CoreTransaction) => (t.quantity && dec(t.quantity).isNegative() ? 1 : 0);
  const txs = [...params.transactions].sort((a, b) =>
    a.date < b.date
      ? -1
      : a.date > b.date
        ? 1
        : exit(a) - exit(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const anchors = [...params.anchors].sort((a, b) => (a.date < b.date ? -1 : 1));

  const firstDates = [txs[0]?.date, anchors[0]?.date].filter((d): d is string => !!d);
  if (firstDates.length === 0) return [];
  const from = firstDates.sort()[0]!;
  if (from > to) return [];

  if (account.role === 'dette') return [debtSeries(account, anchors, market, from, to)];

  const byDate = new Map<IsoDate, CoreTransaction[]>();
  for (const t of txs) {
    const list = byDate.get(t.date);
    if (list) list.push(t);
    else byDate.set(t.date, [t]);
  }
  const anchorByDate = new Map(anchors.map((a) => [a.date, dec(a.value)] as const));

  const assetStates = new Map<string, AssetState>();
  const assetPoints = new Map<string, DayPoint[]>();
  const cashPoints: DayPoint[] = [];

  let cashSum = ZERO; // Σ des impacts trésorerie (devise du compte)
  let anchorValue: Dec | null = null;
  let anchorBase = ZERO;
  let cashCost = ZERO;
  let cashPrev = ZERO;
  let cashStarted = false;

  for (const day of eachDay(from, to)) {
    let cashFlowEur = ZERO;
    const fxAcct = fxOrThrow(market, account.currency, day);

    for (const t of byDate.get(day) ?? []) {
      const amount = dec(t.amount);
      const fxTx = fxOrThrow(market, t.currency, day);
      const amountEur = amount.times(fxTx);
      const cashDelta = t.currency === account.currency ? amount : amountEur.div(fxAcct);
      cashSum = cashSum.plus(cashDelta);
      if (!isCashReturn(t)) cashFlowEur = cashFlowEur.plus(amountEur);

      if (t.assetId) {
        const asset = assets.get(t.assetId);
        if (!asset) throw new Error(`Actif inconnu ${t.assetId}`);
        let st = assetStates.get(t.assetId);
        if (!st) {
          st = {
            qty: ZERO,
            cost: ZERO,
            flow: ZERO,
            lastUnit: null,
            prevValue: ZERO,
            started: false,
          };
          assetStates.set(t.assetId, st);
          assetPoints.set(t.assetId, []);
        }
        const q = dec(t.quantity);
        if (!q.isZero()) {
          let unitEur: Dec;
          const paid = (t.type === 'achat' || t.type === 'vente') && !amountEur.isZero();
          if (paid) {
            // Coût réel, frais inclus (D72) : la ligne reçoit exactement ce qui sort de la trésorerie.
            unitEur = amountEur.neg().div(q);
            st.lastUnit = unitEur.div(fxOrThrow(market, asset.currency, day));
          } else if (t.unitPrice) {
            unitEur = dec(t.unitPrice).times(fxTx);
            st.lastUnit =
              t.currency === asset.currency
                ? dec(t.unitPrice)
                : unitEur.div(fxOrThrow(market, asset.currency, day));
          } else {
            const p = market.price(t.assetId, day) ?? st.lastUnit ?? ZERO;
            unitEur = p.times(fxOrThrow(market, asset.currency, day));
          }
          const flow = paid ? amountEur.neg() : q.times(unitEur);
          st.flow = st.flow.plus(flow);
          if (q.isPositive()) {
            st.cost = st.cost.plus(flow); // PRU frais inclus : moyenne pondérée des entrées
          } else if (st.qty.isPositive()) {
            st.cost = st.cost.times(st.qty.plus(q)).div(st.qty); // une sortie ne modifie pas le PRU
          }
          st.qty = st.qty.plus(q);
          if (!st.qty.isPositive()) {
            st.qty = st.qty.isZero() ? ZERO : st.qty;
            st.cost = ZERO;
          }
        }
        if (t.type === 'dividende') st.flow = st.flow.minus(amountEur); // la valeur part de la ligne vers la trésorerie
      }
    }

    // Trésorerie / valeur déclarée du compte.
    const anchor = anchorByDate.get(day);
    if (anchor !== undefined) {
      const withoutAnchor: Dec =
        anchorValue === null ? cashSum : anchorValue.plus(cashSum.minus(anchorBase));
      if (anchorValue === null) {
        // Première valorisation : solde d'ouverture = apport (D22).
        cashFlowEur = cashFlowEur.plus(anchor.minus(withoutAnchor).times(fxAcct));
      }
      anchorValue = anchor;
      anchorBase = cashSum;
    }
    const cashValue = anchorValue === null ? cashSum : anchorValue.plus(cashSum.minus(anchorBase));
    const cashValueEur = cashValue.times(fxAcct);
    cashCost = cashCost.plus(cashFlowEur);
    if (cashStarted || !cashValue.isZero() || !cashFlowEur.isZero() || !cashPrev.isZero()) {
      cashStarted = true;
      cashPoints.push({
        date: day,
        quantity: ZERO,
        valueCcy: cashValue,
        valueEur: cashValueEur,
        flowEur: cashFlowEur,
        costEur: cashCost,
      });
    }
    cashPrev = cashValueEur;

    for (const [assetId, st] of assetStates) {
      const asset = assets.get(assetId)!;
      const price = st.qty.isZero() ? ZERO : (market.price(assetId, day) ?? st.lastUnit ?? ZERO);
      const valueCcy = st.qty.times(price);
      const valueEur = st.qty.isZero()
        ? ZERO
        : valueCcy.times(fxOrThrow(market, asset.currency, day));
      const active = !st.qty.isZero() || !st.flow.isZero() || !st.prevValue.isZero() || !st.started;
      if (active) {
        st.started = true;
        assetPoints.get(assetId)!.push({
          date: day,
          quantity: st.qty,
          valueCcy,
          valueEur,
          flowEur: st.flow,
          costEur: st.cost,
        });
      }
      st.prevValue = valueEur;
      st.flow = ZERO;
    }
  }

  const out: PositionSeries[] = [];
  if (cashPoints.length > 0) {
    out.push({
      accountId: account.id,
      assetId: null,
      kind: 'balance',
      currency: account.currency,
      points: cashPoints,
    });
  }
  for (const [assetId, points] of assetPoints) {
    out.push({
      accountId: account.id,
      assetId,
      kind: 'asset',
      currency: assets.get(assetId)!.currency,
      points,
    });
  }
  return out;
}

/** Dette : valeur = −capital restant dû ; toute variation de capital est un flux (D21). */
function debtSeries(
  account: CoreAccount,
  anchors: BalanceAnchor[],
  market: MarketData,
  from: IsoDate,
  to: IsoDate,
): PositionSeries {
  const byDate = new Map(anchors.map((a) => [a.date, dec(a.value)] as const));
  const points: DayPoint[] = [];
  let capital = ZERO;
  let prevEur = ZERO;
  let cost = ZERO;
  for (const day of eachDay(from, to)) {
    const a = byDate.get(day);
    if (a !== undefined) capital = a;
    const valueCcy = capital.neg();
    const valueEur = valueCcy.times(fxOrThrow(market, account.currency, day));
    const flow = valueEur.minus(prevEur);
    cost = cost.plus(flow);
    points.push({
      date: day,
      quantity: ZERO,
      valueCcy,
      valueEur,
      flowEur: flow,
      costEur: cost,
    });
    prevEur = valueEur;
  }
  return { accountId: account.id, assetId: null, kind: 'debt', currency: account.currency, points };
}

/** Capital restant dû combinant valorisations et échéancier : la date la plus récente gagne. */
export function mergeDebtAnchors(
  valuations: BalanceAnchor[],
  schedule: { date: IsoDate; capital: string }[],
): BalanceAnchor[] {
  const map = new Map<IsoDate, string>();
  for (const s of schedule) map.set(s.date, s.capital);
  for (const v of valuations) map.set(v.date, v.value); // une valorisation déclarée prime sur l'échéancier le même jour
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, value]) => ({ date, value }));
}
