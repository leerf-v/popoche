import { D } from '@popoche/core';

/**
 * Formatage fr-FR des chaînes décimales de l'API (affichage uniquement, aucun calcul métier).
 * Séparateur de milliers : espace fine insécable ; décimales : virgule ; signe moins typographique.
 */
const NNBSP = ' ';
const MINUS = '−';

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
}

/** Arrondi d'affichage puis formatage : « 12 345 » ou « 12 345,67 ». */
export function formatNumber(value: string, decimals = 2): string {
  const d = new D(value).toDecimalPlaces(decimals);
  const neg = d.isNegative() && !d.isZero();
  const [i, f] = d.abs().toFixed(decimals).split('.') as [string, string | undefined];
  return `${neg ? MINUS : ''}${group(i)}${f ? `,${f}` : ''}`;
}

/** Quantité : jusqu'à 8 décimales, zéros superflus retirés (« 1 760 », « 0,07697425 »). */
export function formatQuantity(value: string): string {
  const s = formatNumber(value, 8);
  return s.includes(',') ? s.replace(/0+$/, '').replace(/,$/, '') : s;
}

/** Quote-part « 50 % » si entière, sinon « 33,33 % ». */
export const shareDecimals = (pct: string | null): number =>
  pct !== null && /\.00$/.test(pct) ? 0 : 2;

export function formatMoney(
  value: string,
  opts: { decimals?: number; signed?: boolean; currency?: string } = {},
): string {
  const decimals = opts.decimals ?? 2;
  const d = new D(value).toDecimalPlaces(decimals);
  const sign = opts.signed && d.gt(0) ? '+' : '';
  return `${sign}${formatNumber(value, decimals)}${NNBSP}${opts.currency === 'USD' ? '$' : '€'}`;
}

/** « +3,42 % » ; signé par défaut. */
export function formatPct(
  value: string | null,
  opts: { signed?: boolean; decimals?: number } = {},
): string {
  if (value === null) return '—';
  const decimals = opts.decimals ?? 2;
  const d = new D(value).toDecimalPlaces(decimals);
  const sign = (opts.signed ?? true) && d.gt(0) ? '+' : '';
  return `${sign}${formatNumber(value, decimals)}${NNBSP}%`;
}

/**
 * Arrondi d'affichage d'une somme et de ses parties : les parties arrondies s'additionnent
 * exactement au total arrondi (la plus grande erreur d'arrondi absorbe l'écart).
 */
export function roundParts(
  total: string,
  parts: string[],
  decimals = 0,
): { total: string; parts: string[] } {
  const t = new D(total).toDecimalPlaces(decimals);
  const r = parts.map((p) => new D(p).toDecimalPlaces(decimals));
  const unit = new D(10).pow(-decimals);
  let gap = t.minus(r.reduce((a, b) => a.plus(b), new D(0)));
  while (!gap.isZero() && r.length > 0) {
    const step = gap.isPositive() ? unit : unit.neg();
    // La partie dont l'arrondi s'est le plus éloigné dans le sens opposé à l'écart.
    let best = 0;
    let bestErr = new D(-Infinity);
    r.forEach((v, i) => {
      const err = new D(parts[i]!).minus(v).times(step.isPositive() ? 1 : -1);
      if (err.gt(bestErr)) {
        bestErr = err;
        best = i;
      }
    });
    r[best] = r[best]!.plus(step);
    gap = gap.minus(step);
  }
  return { total: t.toFixed(decimals), parts: r.map((v) => v.toFixed(decimals)) };
}

export type Tone = 'gain' | 'loss' | 'neutral';
export function tone(value: string | null): Tone {
  if (value === null) return 'neutral';
  const d = new D(value);
  return d.isZero() ? 'neutral' : d.isPositive() ? 'gain' : 'loss';
}

/** Largeur relative pour un graphique (affichage). */
export function share(value: string, max: string): number {
  const m = new D(max);
  if (m.isZero()) return 0;
  return Math.max(0, Math.min(1, new D(value).abs().div(m.abs()).toNumber()));
}

export const toNumber = (value: string): number => new D(value).toNumber();

const monthFmt = new Intl.DateTimeFormat('fr-FR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const dayFmt = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const fullDayFmt = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const hourFmt = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Paris',
});

const utc = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
export const formatMonth = (month: string) => monthFmt.format(utc(`${month}-01`));
export const formatDay = (iso: string) => dayFmt.format(utc(iso)).replace('.', '');
export const formatFullDay = (iso: string) => fullDayFmt.format(utc(iso));
export const formatShortMonth = (month: string) =>
  shortMonthFmt.format(utc(`${month}-01`)).replace('.', '');
export const formatHour = (iso: string) => hourFmt.format(new Date(iso));
export const formatMonthYearShort = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(utc(iso))
    .replace('.', '');

export const MASK = '••••';
export const formatMonthYY = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    .format(utc(iso))
    .replace('.', '');
