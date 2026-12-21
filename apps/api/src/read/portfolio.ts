import { asc, gte } from 'drizzle-orm';
import {
  ONE,
  ZERO,
  addDays,
  dec,
  diffDays,
  money,
  parisDate,
  pct,
  periodPerformance,
  rangeStart,
  ratio,
  sampleWeekly,
  unrealizedGain,
  type AllocationT,
  type Dec,
  type HistoryBreakdownT,
  type HistoryT,
  type IsoDate,
  type PositionClassT,
  type PositionLineT,
  type PositionsT,
  type Range,
  type SummaryT,
} from '@popoche/core';
import { accounts, assetClasses, assets, dailySnapshots, institutions, prices } from '@popoche/db';
import { memo, type Deps } from '../deps';
import { loadMarket, type LoadedMarket } from '../engine/market';
import { readSettings } from '../settings';

/** Données de marché mémoïsées pour la version courante (lecture seule). */
export function marketOf(deps: Deps): LoadedMarket {
  return memo(deps, 'market', () => loadMarket(deps.handle.db));
}

export const eur = (v: Dec) => ({ amount: money(v), currency: 'EUR' });

interface PosMeta {
  key: string;
  accountId: string;
  assetId: string | null;
  classKey: string;
  name: string;
  institution: string | null;
  envelope: string | null;
  kind: 'asset' | 'balance' | 'debt';
  hidden: boolean;
}

interface LastState {
  qty: string;
  cost: Dec;
  /** Valeur totale de la ligne (avant quote-part) et quote-part du jour. */
  total: Dec;
  share: Dec;
}

export interface Portfolio {
  today: IsoDate;
  origin: IsoDate; // premier jour couvert
  days: number; // nombre de jours de origin à today inclus
  metas: PosMeta[];
  values: Map<string, Dec[]>;
  flows: Map<string, Dec[]>;
  last: Map<string, LastState>;
  classes: { key: string; name: string; color: string; order: number }[];
}

/** Charge les snapshots (cache) en tableaux denses par ligne. Mémoïsé par version des données. */
export function loadPortfolio(deps: Deps): Portfolio {
  const today = deps.clock.today();
  return memo(deps, `portfolio:${today}`, () => {
    const { db } = deps.handle;
    const accts = db.select().from(accounts).all();
    const insts = new Map(
      db
        .select()
        .from(institutions)
        .all()
        .map((i) => [i.id, i.name]),
    );
    const assetRows = new Map(
      db
        .select()
        .from(assets)
        .all()
        .map((a) => [a.id, a]),
    );
    const classes = db.select().from(assetClasses).orderBy(asc(assetClasses.sortOrder)).all();
    const rows = db.select().from(dailySnapshots).orderBy(asc(dailySnapshots.date)).all();
    const origin = rows[0]?.date ?? today;
    const days = diffDays(origin, today) + 1;

    const acctMap = new Map(accts.map((a) => [a.id, a]));
    const metas = new Map<string, PosMeta>();
    const values = new Map<string, Dec[]>();
    const flows = new Map<string, Dec[]>();
    const last = new Map<string, LastState>();
    for (const r of rows) {
      const key = `${r.accountId}:${r.assetId || 'cash'}`;
      let v = values.get(key);
      let f = flows.get(key);
      if (!v || !f) {
        const a = acctMap.get(r.accountId);
        if (!a) continue;
        const asset = r.assetId ? assetRows.get(r.assetId) : undefined;
        metas.set(key, {
          key,
          accountId: a.id,
          assetId: r.assetId || null,
          classKey: asset ? asset.assetClassKey : a.assetClassKey,
          name: asset ? asset.name : a.name,
          institution: a.institutionId ? (insts.get(a.institutionId) ?? null) : null,
          envelope: a.envelope,
          kind: a.role === 'dette' ? 'debt' : asset ? 'asset' : 'balance',
          hidden: a.hidden,
        });
        v = new Array<Dec>(days).fill(ZERO);
        f = new Array<Dec>(days).fill(ZERO);
        values.set(key, v);
        flows.set(key, f);
      }
      const i = diffDays(origin, r.date);
      if (i < 0 || i >= days) continue;
      v[i] = dec(r.valueEur);
      f[i] = dec(r.flowEur);
      if (r.date === today)
        last.set(key, {
          qty: r.quantity,
          cost: dec(r.costEur),
          total: dec(r.totalEur),
          share: dec(r.share),
        });
    }
    return {
      today,
      origin,
      days,
      metas: [...metas.values()],
      values,
      flows,
      last,
      classes: classes.map((c) => ({
        key: c.key,
        name: c.name,
        color: c.color,
        order: c.sortOrder,
      })),
    };
  });
}

/** Indice du jour de référence (début de période) dans les tableaux ; −1 = avant tout (valeur 0). */
function startIndex(
  deps: Deps,
  p: Portfolio,
  range: Range,
): { index: number; date: IsoDate | null } {
  const start = rangeStart(range, p.today, readSettings(deps.handle.db).analysis_start);
  if (start === null) return { index: -1, date: null };
  const i = diffDays(p.origin, start);
  return { index: i < 0 ? -1 : Math.min(i, p.days - 1), date: start };
}

function aggregate(p: Portfolio, keys: string[], fromIndex: number) {
  const n = p.days;
  const startValue =
    fromIndex < 0 ? ZERO : keys.reduce((a, k) => a.plus(p.values.get(k)![fromIndex]!), ZERO);
  const points: { value: Dec; flow: Dec }[] = [];
  for (let i = Math.max(fromIndex + 1, 0); i < n; i++) {
    let value = ZERO;
    let flow = ZERO;
    for (const k of keys) {
      value = value.plus(p.values.get(k)![i]!);
      flow = flow.plus(p.flows.get(k)![i]!);
    }
    points.push({ value, flow });
  }
  return periodPerformance(startValue, points);
}

const visible = (p: Portfolio) => p.metas.filter((m) => !m.hidden);
const assetKeys = (p: Portfolio) => visible(p).filter((m) => m.kind !== 'debt');
const valueToday = (p: Portfolio, key: string) => p.values.get(key)![p.days - 1] ?? ZERO;

export function getSummary(deps: Deps, range: Range): SummaryT {
  return memo(deps, `summary:${range}:${deps.clock.today()}`, () => {
    const p = loadPortfolio(deps);
    const s = startIndex(deps, p, range);
    const all = visible(p).map((m) => m.key);
    const perf = aggregate(p, all, s.index);
    const gross = assetKeys(p).reduce((a, m) => a.plus(valueToday(p, m.key)), ZERO);
    const debts = visible(p)
      .filter((m) => m.kind === 'debt')
      .reduce((a, m) => a.plus(valueToday(p, m.key).neg()), ZERO);
    // Arrondis au centime puis décomposition exacte : évolution = épargne et apports + performance.
    const change = dec(money(gross.minus(debts))).minus(dec(money(perf.startValue)));
    const flows = dec(money(perf.netFlows));
    return {
      as_of: p.today,
      range,
      start_date: s.date,
      net: eur(gross.minus(debts)),
      gross: eur(gross),
      debts: eur(debts),
      start_net: eur(perf.startValue),
      change: eur(change),
      net_flows: eur(flows),
      variation: eur(change.minus(flows)),
      variation_pct: pct(perf.twr),
    };
  });
}

export function getHistory(deps: Deps, range: Range, metric: 'net' | 'brut'): HistoryT {
  return memo(
    deps,
    `history:${range}:${metric}:${deps.clock.today()}:${range === '1J' ? deps.clock.now().getUTCHours() : ''}`,
    () => {
      const p = loadPortfolio(deps);
      const keys = (metric === 'net' ? visible(p) : assetKeys(p)).map((m) => m.key);
      const s = startIndex(deps, p, range);
      const sumAt = (i: number) =>
        i < 0 ? ZERO : keys.reduce((a, k) => a.plus(p.values.get(k)![i]!), ZERO);
      const flowAt = (i: number) => keys.reduce((a, k) => a.plus(p.flows.get(k)![i]!), ZERO);
      const startValue = sumAt(s.index);
      if (range === '1J') {
        return {
          range,
          metric,
          granularity: 'heure',
          currency: 'EUR',
          start_value: money(startValue),
          points: hourly(deps, p, keys),
        };
      }
      // Capital apporté : valeur de début + flux nets cumulés après le jour de début (même base que le résumé).
      const points: { t: IsoDate; value: string; contributed: string }[] = [];
      const first = Math.max(s.index, 0);
      let contributed = startValue;
      for (let i = first; i < p.days; i++) {
        if (i > s.index) contributed = contributed.plus(flowAt(i));
        points.push({
          t: addDays(p.origin, i),
          value: money(sumAt(i)),
          contributed: money(contributed),
        });
      }
      const sampled = sampleWeekly(points);
      return {
        range,
        metric,
        granularity: sampled.length < points.length ? 'semaine' : 'jour',
        currency: 'EUR',
        start_value: money(startValue),
        points: sampled,
      };
    },
  );
}

/** 1J : un point par heure sur 24 h, quantités du jour × dernier prix horaire connu × taux. */
function hourly(deps: Deps, p: Portfolio, keys: string[]): HistoryT['points'] {
  const { db } = deps.handle;
  const now = deps.clock.now();
  const HOUR = 3_600_000;
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  const market = marketOf(deps);
  const hourlyRows = db
    .select({ assetId: prices.assetId, ts: prices.ts, price: prices.price })
    .from(prices)
    .where(gte(prices.ts, new Date(end - 72 * HOUR).toISOString()))
    .orderBy(asc(prices.ts))
    .all();
  const byAsset = new Map<string, { ts: string; price: Dec }[]>();
  for (const r of hourlyRows) {
    const list = byAsset.get(r.assetId) ?? [];
    list.push({ ts: r.ts, price: dec(r.price) });
    byAsset.set(r.assetId, list);
  }
  const assetCcy = new Map(
    db
      .select({ id: assets.id, currency: assets.currency })
      .from(assets)
      .all()
      .map((a) => [a.id, a.currency]),
  );
  const metaByKey = new Map(p.metas.map((m) => [m.key, m]));
  const out: HistoryT['points'] = [];
  for (let t = end - 24 * HOUR; t <= end; t += HOUR) {
    const at = new Date(t);
    const iso = at.toISOString();
    const day = parisDate(at);
    const idx = Math.min(diffDays(p.origin, day), p.days - 1);
    let total = ZERO;
    for (const k of keys) {
      const m = metaByKey.get(k)!;
      const dayValue = idx >= 0 ? p.values.get(k)![idx]! : ZERO;
      const series = m.assetId ? byAsset.get(m.assetId) : undefined;
      const st = p.last.get(k);
      if (m.kind === 'asset' && series && st && !dec(st.qty).isZero()) {
        let price: Dec | null = null;
        for (const pt of series) {
          if (pt.ts <= iso) price = pt.price;
          else break;
        }
        const fx = market.fx(assetCcy.get(m.assetId!)!, day);
        total = total.plus(price && fx ? dec(st.qty).times(price).times(fx) : dayValue);
      } else total = total.plus(dayValue);
    }
    out.push({ t: iso, value: money(total), contributed: null });
  }
  return out;
}

/**
 * Historique des actifs (hors dettes) ventilé : par classe, ou par ligne au sein d'une classe
 * (avec « Reste du patrimoine » pour situer la classe dans le total). Même pas de temps que /history.
 */
export function getHistoryBreakdown(
  deps: Deps,
  range: Range,
  classKey: string | undefined,
): HistoryBreakdownT {
  return memo(deps, `breakdown:${range}:${classKey ?? ''}:${deps.clock.today()}`, () => {
    const p = loadPortfolio(deps);
    const s = startIndex(deps, p, range);
    const first = Math.max(range === '1J' ? p.days - 2 : s.index, 0);
    const idx: number[] = [];
    for (let i = first; i < p.days; i++) idx.push(i);
    const metas = assetKeys(p);
    const sumAt = (keys: string[], i: number) =>
      keys.reduce((a, k) => a.plus(p.values.get(k)![i]!), ZERO);
    const totals = idx.map((i) =>
      sumAt(
        metas.map((m) => m.key),
        i,
      ),
    );

    type Group = {
      key: string;
      name: string;
      sublabel: string | null;
      color: string;
      kind: 'class' | 'line' | 'other' | 'rest';
      keys: string[];
    };
    let groups: Group[];
    let cls: { key: string; name: string; color: string } | null = null;
    const active = (g: Group) => idx.some((i) => !sumAt(g.keys, i).isZero());
    const today = (g: Group) => sumAt(g.keys, p.days - 1);
    const byToday = (a: Group, b: Group) => today(b).comparedTo(today(a));

    if (!classKey) {
      const byClass = new Map<string, string[]>();
      for (const m of metas) byClass.set(m.classKey, [...(byClass.get(m.classKey) ?? []), m.key]);
      groups = [...byClass.entries()]
        .map(([k, keys]) => {
          const c = classMeta(p, k);
          return {
            key: c.key,
            name: c.name,
            sublabel: null,
            color: c.color,
            kind: 'class' as const,
            keys,
          };
        })
        .filter(active)
        .sort((a, b) => byToday(a, b) || classMeta(p, a.key).order - classMeta(p, b.key).order);
    } else {
      const c = classMeta(p, classKey);
      cls = { key: c.key, name: c.name, color: c.color };
      const inClass = metas.filter((m) => m.classKey === c.key);
      const lines: Group[] = inClass
        .map((m) => ({
          key: m.key,
          name: m.name,
          sublabel: [m.institution, m.envelope].filter(Boolean).join(' · ') || null,
          color: c.color,
          kind: 'line' as const,
          keys: [m.key],
        }))
        .filter(active)
        .sort(byToday);
      // Au-delà de 8 lignes, regroupe celles qui ne dépassent jamais 2 % de la classe.
      const classTotals = idx.map((i) =>
        sumAt(
          inClass.map((m) => m.key),
          i,
        ),
      );
      const small =
        lines.length > 8
          ? lines.filter((g) =>
              idx.every((i, j) => sumAt(g.keys, i).abs().lte(classTotals[j]!.abs().times('0.02'))),
            )
          : [];
      groups = lines.filter((g) => !small.includes(g));
      if (small.length > 1)
        groups.push({
          key: 'autres',
          name: `Autres (${small.length})`,
          sublabel: null,
          color: c.color,
          kind: 'other',
          keys: small.flatMap((g) => g.keys),
        });
      else groups.push(...small);
      const rest = metas.filter((m) => m.classKey !== c.key).map((m) => m.key);
      const restGroup: Group = {
        key: 'reste',
        name: 'Reste du patrimoine',
        sublabel: null,
        color: '#8A8A8B',
        kind: 'rest',
        keys: rest,
      };
      if (rest.length && active(restGroup)) groups.push(restGroup);
    }

    const points = idx.map((i, j) => {
      const values = groups.map((g) => sumAt(g.keys, i));
      const inClass = groups.filter((g) => g.kind !== 'rest' && cls);
      return {
        t: addDays(p.origin, i),
        total: money(totals[j]!),
        class_total: cls
          ? money(
              sumAt(
                inClass.flatMap((g) => g.keys),
                i,
              ),
            )
          : null,
        values: values.map(money),
        pcts: values.map((v) => pct(ratio(v, totals[j]!)) ?? '0.00'),
      };
    });
    const sampled = sampleWeekly(points);
    return {
      range,
      granularity: sampled.length < points.length ? 'semaine' : 'jour',
      currency: 'EUR',
      class: cls,
      series: groups.map(({ key, name, sublabel, color, kind }) => ({
        key,
        name,
        sublabel,
        color,
        kind,
      })),
      points: sampled,
    };
  });
}

function classMeta(p: Portfolio, key: string) {
  return p.classes.find((c) => c.key === key) ?? { key, name: key, color: '#8A8A8B', order: 99 };
}

export function getAllocation(
  deps: Deps,
  level: 'class' | 'asset',
  classKey: string | undefined,
): AllocationT & { donut: AllocationT['items'] } {
  return memo(deps, `allocation:${level}:${classKey ?? ''}:${deps.clock.today()}`, () => {
    const p = loadPortfolio(deps);
    const metas = assetKeys(p);
    const gross = metas.reduce((a, m) => a.plus(valueToday(p, m.key)), ZERO);
    if (level === 'class') {
      const byClass = new Map<string, Dec>();
      for (const m of metas)
        byClass.set(m.classKey, (byClass.get(m.classKey) ?? ZERO).plus(valueToday(p, m.key)));
      const items = [...byClass.entries()]
        .filter(([, v]) => v.gt(0))
        .map(([k, v]) => ({ c: classMeta(p, k), v }))
        .sort((a, b) => b.v.comparedTo(a.v) || a.c.order - b.c.order)
        .map(({ c, v }) => ({
          key: c.key,
          name: c.name,
          sublabel: null,
          color: c.color,
          value: eur(v),
          pct: pct(ratio(v, gross)) ?? '0.00',
        }));
      return { level, class: null, total: eur(gross), items, donut: items };
    }
    const c = classMeta(p, classKey ?? '');
    const lines = metas.filter((m) => m.classKey === c.key);
    const total = lines.reduce((a, m) => a.plus(valueToday(p, m.key)), ZERO);
    const items = lines
      .map((m) => ({ m, v: valueToday(p, m.key) }))
      .filter((x) => x.v.gt(0))
      .sort((a, b) => b.v.comparedTo(a.v))
      .map(({ m, v }) => ({
        key: m.key,
        name: m.name,
        sublabel: [m.institution, m.envelope].filter(Boolean).join(' · ') || null,
        color: c.color,
        value: eur(v),
        pct: pct(ratio(v, total)) ?? '0.00',
      }));
    // Donut uniquement : au-delà de 10 lignes, regroupe les parts < 2 % en « Autres (n) » (la légende les liste toutes).
    let donut = items;
    if (items.length > 10) {
      const small = items.filter((i) => dec(i.pct).lt(2));
      if (small.length > 1) {
        const v = small.reduce((a, i) => a.plus(i.value.amount), ZERO);
        donut = [
          ...items.filter((i) => dec(i.pct).gte(2)),
          {
            key: 'autres',
            name: `Autres (${small.length})`,
            sublabel: null,
            color: c.color,
            value: eur(v),
            pct: pct(ratio(v, total)) ?? '0.00',
          },
        ];
      }
    }
    return {
      level,
      class: { key: c.key, name: c.name, color: c.color },
      total: eur(total),
      items,
      donut,
    };
  });
}

/** PRU = base de coût / quantité (identique à 100 % ou à ma quote-part). */
function unitCost(st: LastState | undefined, assetId: string | null) {
  if (!assetId || !st || dec(st.qty).isZero()) return null;
  return { amount: st.cost.div(st.qty).toDecimalPlaces(4).toFixed(), currency: 'EUR' };
}

export function getPositions(deps: Deps, range: Range): PositionsT {
  return memo(deps, `positions:${range}:${deps.clock.today()}`, () => {
    const p = loadPortfolio(deps);
    const s = startIndex(deps, p, range);
    const metas = assetKeys(p);
    const gross = metas.reduce((a, m) => a.plus(valueToday(p, m.key)), ZERO);

    const metrics = (keys: string[], parentValue: Dec | null) => {
      const value = keys.reduce((a, k) => a.plus(valueToday(p, k)), ZERO);
      const cost = keys.reduce((a, k) => a.plus(p.last.get(k)?.cost ?? ZERO), ZERO);
      const g = unrealizedGain(value, cost);
      const perf = aggregate(p, keys, s.index);
      return {
        value: eur(value),
        gain: eur(g.gain),
        gain_pct: pct(g.ratio),
        variation: eur(perf.variation),
        variation_pct: pct(perf.twr),
        allocation_pct: parentValue === null ? '100.00' : pct(ratio(value, parentValue)),
      };
    };

    const classes: PositionClassT[] = [];
    for (const c of p.classes) {
      const members = metas.filter((m) => m.classKey === c.key);
      const open = members.filter((m) => !valueToday(p, m.key).isZero());
      if (open.length === 0) continue;
      const classValue = open.reduce((a, m) => a.plus(valueToday(p, m.key)), ZERO);
      const lines: PositionLineT[] = open
        .map((m) => ({
          id: m.key,
          name: m.name,
          institution: m.institution,
          envelope: m.envelope,
          account_id: m.accountId,
          asset_id: m.assetId,
          quantity: m.assetId ? (p.last.get(m.key)?.qty ?? null) : null,
          unit_cost: unitCost(p.last.get(m.key), m.assetId),
          total_value: eur(p.last.get(m.key)?.total ?? valueToday(p, m.key)),
          share_pct: pct(p.last.get(m.key)?.share ?? ONE) ?? '100.00',
          ...metrics([m.key], classValue),
        }))
        .sort((a, b) => dec(b.value.amount).comparedTo(a.value.amount));
      classes.push({
        key: c.key,
        name: c.name,
        color: c.color,
        ...metrics(
          members.map((m) => m.key),
          gross,
        ),
        lines,
      });
    }
    classes.sort((a, b) => dec(b.value.amount).comparedTo(a.value.amount));
    return {
      range,
      start_date: s.date,
      total: metrics(
        metas.map((m) => m.key),
        null,
      ),
      classes,
    };
  });
}
