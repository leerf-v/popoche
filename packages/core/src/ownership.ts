import { ONE, ZERO, dec, type Dec } from './decimal';
import type { IsoDate } from './dates';
import type { DayPoint, PositionSeries } from './positions';

/**
 * Quote-part de détention datée d'un compte (D75) : périodes { from, share }, share ∈ [0, 1].
 * Avant la première période, ou sans période : 100 %.
 */
export interface OwnershipPeriod {
  from: IsoDate;
  share: string;
}

export function sortOwnership(periods: OwnershipPeriod[]): OwnershipPeriod[] {
  return [...periods].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** Quote-part applicable à une date. `periods` triées par date. */
export function shareAt(periods: OwnershipPeriod[], date: IsoDate): Dec {
  let s = ONE;
  for (const p of periods) {
    if (p.from <= date) s = dec(p.share);
    else break;
  }
  return s;
}

/** Point d'une série à ma quote-part, avec la valeur totale du compte. */
export interface OwnedPoint extends DayPoint {
  share: Dec;
  totalEur: Dec;
}

export interface OwnedSeries extends Omit<PositionSeries, 'points'> {
  points: OwnedPoint[];
}

/**
 * Ramène une série à ma quote-part : valeur, quantité, base de coût × quote-part.
 * Flux : quote-part × flux du jour, plus la cession (ou l'acquisition) de quote-part
 * sur la valeur de la veille : (s − s_veille) × V_veille. Le TWR est ainsi inchangé :
 * un changement de quote-part est un flux, jamais une performance.
 */
export function applyOwnership(series: PositionSeries, periods: OwnershipPeriod[]): OwnedSeries {
  const sorted = sortOwnership(periods);
  let prevShare: Dec | null = null;
  let prevValue = ZERO;
  const points: OwnedPoint[] = series.points.map((p) => {
    const s = shareAt(sorted, p.date);
    const transfer = prevShare === null ? ZERO : s.minus(prevShare).times(prevValue);
    prevShare = s;
    prevValue = p.valueEur;
    return {
      date: p.date,
      quantity: p.quantity.times(s),
      valueCcy: p.valueCcy.times(s),
      valueEur: p.valueEur.times(s),
      flowEur: p.flowEur.times(s).plus(transfer),
      costEur: p.costEur.times(s),
      share: s,
      totalEur: p.valueEur,
    };
  });
  return { ...series, points };
}

/**
 * Valeur cédée à autrui par les changements de quote-part entre `from` et `to` inclus
 * (positive = sortie de mon patrimoine). `valueBefore(date)` = valeur totale du compte la veille.
 */
export function ownershipTransfers(
  periods: OwnershipPeriod[],
  from: IsoDate,
  to: IsoDate,
  valueBefore: (date: IsoDate) => Dec,
): Dec {
  const sorted = sortOwnership(periods);
  let out = ZERO;
  let prev = ONE;
  for (const p of sorted) {
    const s = dec(p.share);
    if (p.from >= from && p.from <= to) out = out.plus(prev.minus(s).times(valueBefore(p.from)));
    prev = s;
  }
  return out;
}

/** Lecture tolérante de la colonne JSON `ownership` (triée). */
export function parseOwnership(json: string | null | undefined): OwnershipPeriod[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return sortOwnership(
      v.filter(
        (p): p is OwnershipPeriod =>
          typeof p === 'object' &&
          p !== null &&
          typeof (p as OwnershipPeriod).from === 'string' &&
          typeof (p as OwnershipPeriod).share === 'string',
      ),
    );
  } catch {
    return [];
  }
}
