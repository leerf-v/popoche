import { asc, isNotNull } from 'drizzle-orm';
import { dec, type Dec, type IsoDate, type MarketData } from '@popoche/core';
import { fxRates, prices, valuations, type Db } from '@popoche/db';

interface DatedSeries {
  dates: IsoDate[];
  values: Dec[];
}

/** Dernière valeur dont la date ≤ `date` (recherche dichotomique). */
function lookup(series: DatedSeries | undefined, date: IsoDate): Dec | null {
  if (!series || series.dates.length === 0) return null;
  let lo = 0;
  let hi = series.dates.length - 1;
  if (series.dates[0]! > date) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (series.dates[mid]! <= date) lo = mid;
    else hi = mid - 1;
  }
  return series.values[lo]!;
}

function build(entries: { key: string; date: IsoDate; value: string }[]): Map<string, DatedSeries> {
  // entries triées par (date, ts) : la dernière d'une date l'emporte.
  const tmp = new Map<string, Map<IsoDate, string>>();
  for (const e of entries) {
    let m = tmp.get(e.key);
    if (!m) tmp.set(e.key, (m = new Map()));
    m.set(e.date, e.value);
  }
  const out = new Map<string, DatedSeries>();
  for (const [k, m] of tmp) {
    const dates = [...m.keys()].sort();
    out.set(k, { dates, values: dates.map((d) => dec(m.get(d)!)) });
  }
  return out;
}

export interface LoadedMarket extends MarketData {
  hasFx(ccy: string): boolean;
}

/**
 * Données de marché en mémoire : prix (ingérés ou simulés) et valeurs unitaires déclarées des actifs ;
 * taux de change vers l'EUR (paire directe ou inverse). Avant le premier taux connu, le premier taux sert de repli.
 */
export function loadMarket(db: Db): LoadedMarket {
  const priceRows = db
    .select({ assetId: prices.assetId, date: prices.date, ts: prices.ts, price: prices.price })
    .from(prices)
    .orderBy(asc(prices.date), asc(prices.ts))
    .all();
  const declared = db
    .select({ assetId: valuations.assetId, date: valuations.date, value: valuations.value })
    .from(valuations)
    .where(isNotNull(valuations.assetId))
    .orderBy(asc(valuations.date))
    .all();
  const priceEntries = [
    ...priceRows.map((r) => ({ key: r.assetId, date: r.date, ts: r.ts, value: r.price })),
    // une valeur déclarée vaut clôture du jour, prioritaire sur un prix du même jour
    ...declared.map((r) => ({ key: r.assetId!, date: r.date, ts: '9999', value: r.value })),
  ].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0,
  );
  const priceSeries = build(priceEntries);

  const fxRows = db.select().from(fxRates).orderBy(asc(fxRates.date), asc(fxRates.ts)).all();
  const fxEntries: { key: string; date: IsoDate; value: string }[] = [];
  for (const r of fxRows) {
    if (r.quote === 'EUR') fxEntries.push({ key: r.base, date: r.date, value: r.rate });
    else if (r.base === 'EUR')
      fxEntries.push({ key: r.quote, date: r.date, value: dec('1').div(r.rate).toFixed() });
  }
  const fxSeries = build(fxEntries);

  return {
    price: (assetId, date) => lookup(priceSeries.get(assetId), date),
    fx: (ccy, date) => {
      if (ccy === 'EUR') return dec('1');
      const s = fxSeries.get(ccy);
      return lookup(s, date) ?? s?.values[0] ?? null;
    },
    hasFx: (ccy) => ccy === 'EUR' || fxSeries.has(ccy),
  };
}
