import DecimalBase from 'decimal.js';

/** Décimal de calcul. Jamais de `number` pour l'argent ou les quantités. */
export const D = DecimalBase.clone({
  precision: 40,
  rounding: DecimalBase.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);
export const ONE = new D(1);
export const HUNDRED = new D(100);

export function dec(v: string | Dec | null | undefined): Dec {
  if (v === null || v === undefined || v === '') return ZERO;
  return v instanceof D ? v : new D(v);
}

/** Représentation canonique sans exposant ni zéros superflus (stockage TEXT). */
export function decStr(v: Dec): string {
  const s = v.toFixed();
  if (!s.includes('.')) return s === '-0' ? '0' : s;
  const t = s.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}

/** Arrondi d'exposition (frontière API) : montants au centime. */
export function money(v: Dec): string {
  const s = v.toFixed(2);
  return s === '-0.00' ? '0.00' : s;
}

/** Pourcentage exposé (unités de pourcent, 2 décimales), ou null si non défini. */
export function pct(ratio: Dec | null): string | null {
  if (ratio === null || !ratio.isFinite()) return null;
  const s = ratio.times(HUNDRED).toFixed(2);
  return s === '-0.00' ? '0.00' : s;
}

export function sum(values: Iterable<Dec>): Dec {
  let acc = ZERO;
  for (const v of values) acc = acc.plus(v);
  return acc;
}

/** Ratio a/b, null si b nul. */
export function ratio(a: Dec, b: Dec): Dec | null {
  return b.isZero() ? null : a.div(b);
}
