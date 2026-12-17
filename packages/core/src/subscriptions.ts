import { D, dec, type Dec } from './decimal';
import { addDays, addMonths, diffDays, type IsoDate } from './dates';
import { OCCURRENCES_PER_YEAR, type Frequency } from './enums';

/** Prélèvement candidat : dépense d'un compte courant, montant positif en EUR. */
export interface ChargeInput {
  id: string;
  date: IsoDate;
  merchant: string;
  amount: string;
  category: string | null;
}

interface FrequencyRule {
  frequency: Frequency;
  days: number;
  tolerance: number;
  minOccurrences: number;
}

/** Règles de fréquence (tolérances hebdo et trimestrielle : D30). */
const RULES: FrequencyRule[] = [
  { frequency: 'hebdomadaire', days: 7, tolerance: 2, minOccurrences: 3 },
  { frequency: 'mensuel', days: 30.44, tolerance: 5, minOccurrences: 3 },
  { frequency: 'trimestriel', days: 91.31, tolerance: 10, minOccurrences: 3 },
  { frequency: 'annuel', days: 365.25, tolerance: 15, minOccurrences: 2 },
];

export const AMOUNT_TOLERANCE = new D('0.15');

export interface AmountChange {
  date: IsoDate;
  from: string;
  to: string;
}

export interface DetectedSubscription {
  merchantKey: string;
  merchant: string;
  category: string | null;
  frequency: Frequency;
  amount: string;
  lastDate: IsoDate;
  nextDate: IsoDate;
  occurrences: number;
  chargeIds: string[];
  history: AmountChange[];
  /** Plus aucun prélèvement attendu : en retard de plus d'un intervalle + tolérance. */
  overdue: boolean;
}

export function merchantKey(merchant: string): string {
  return merchant
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function nextChargeDate(last: IsoDate, frequency: Frequency): IsoDate {
  switch (frequency) {
    case 'hebdomadaire':
      return addDays(last, 7);
    case 'mensuel':
      return addMonths(last, 1);
    case 'trimestriel':
      return addMonths(last, 3);
    case 'annuel':
      return addMonths(last, 12);
  }
}

export function toleranceDays(frequency: Frequency): number {
  return RULES.find((r) => r.frequency === frequency)!.tolerance;
}

/** Coût annualisé = montant × occurrences par an. */
export function annualCost(amount: Dec, frequency: Frequency): Dec {
  return amount.times(OCCURRENCES_PER_YEAR[frequency]);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function withinAmount(prev: Dec, next: Dec): boolean {
  if (prev.isZero()) return next.isZero();
  return next.minus(prev).abs().div(prev).lte(AMOUNT_TOLERANCE);
}

/** Historique des changements de montant d'une suite de prélèvements triés. */
export function amountHistory(charges: { date: IsoDate; amount: string }[]): AmountChange[] {
  const out: AmountChange[] = [];
  for (let i = 1; i < charges.length; i++) {
    const a = dec(charges[i - 1]!.amount);
    const b = dec(charges[i]!.amount);
    if (!a.eq(b))
      out.push({ date: charges[i]!.date, from: charges[i - 1]!.amount, to: charges[i]!.amount });
  }
  return out;
}

/**
 * Détection des prélèvements récurrents : même marchand, montant stable (±15 % d'un prélèvement au suivant),
 * intervalle régulier, au moins 3 occurrences (2 en annuel). On retient la série récente la plus longue.
 */
export function detectSubscriptions(
  charges: ChargeInput[],
  today: IsoDate,
): DetectedSubscription[] {
  const groups = new Map<string, ChargeInput[]>();
  for (const c of charges) {
    if (!c.merchant.trim() || dec(c.amount).lte(0)) continue;
    const k = merchantKey(c.merchant);
    const g = groups.get(k);
    if (g) g.push(c);
    else groups.set(k, [c]);
  }

  const out: DetectedSubscription[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Remonte depuis le prélèvement le plus récent tant que montant et intervalle restent cohérents.
    const intervals: number[] = [];
    for (let i = 1; i < list.length; i++)
      intervals.push(diffDays(list[i - 1]!.date, list[i]!.date));
    if (intervals.length === 0) continue;
    const recent = intervals.slice(-6);
    const med = median(recent);
    const rule = RULES.find((r) => Math.abs(med - r.days) <= r.tolerance);
    if (!rule) continue;

    const run: ChargeInput[] = [list[list.length - 1]!];
    for (let i = list.length - 2; i >= 0; i--) {
      const cur = list[i]!;
      const next = run[0]!;
      const gap = diffDays(cur.date, next.date);
      if (Math.abs(gap - rule.days) > rule.tolerance) break;
      if (!withinAmount(dec(cur.amount), dec(next.amount))) break;
      run.unshift(cur);
    }
    if (run.length < rule.minOccurrences) continue;

    const last = run[run.length - 1]!;
    const nextDate = nextChargeDate(last.date, rule.frequency);
    out.push({
      merchantKey: key,
      merchant: last.merchant,
      category: last.category,
      frequency: rule.frequency,
      amount: last.amount,
      lastDate: last.date,
      nextDate,
      occurrences: run.length,
      chargeIds: run.map((c) => c.id),
      history: amountHistory(run),
      overdue: diffDays(nextDate, today) > rule.tolerance,
    });
  }
  return out.sort((a, b) => a.merchantKey.localeCompare(b.merchantKey));
}
