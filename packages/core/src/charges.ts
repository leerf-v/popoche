import { dec, ZERO } from './decimal';
import { addDays, addMonths, diffDays, type IsoDate } from './dates';
import type { Frequency } from './enums';

/** Paiement d'une charge récurrente : montant positif payé, négatif = remboursement. */
export interface ChargePayment {
  id: string;
  date: IsoDate;
  amount: string;
}

export interface DueRule {
  frequency: Frequency;
  /** Jour d'échéance (1–31, ramené au dernier jour des mois courts) ; hebdomadaire : 1 = lundi … 7. */
  dueDay: number;
  /** Mois d'échéance (1–12) pour l'annuel et le trimestriel (premier mois du cycle). */
  dueMonth?: number | null;
  /** Les paiements d'une même échéance s'additionnent (paiement en plusieurs fois). */
  split?: boolean;
}

export interface Assignment {
  /** Échéance théorique rattachée (AAAA-MM-JJ), ou null : paiement en plus, sans échéance libre. */
  due: IsoDate | null;
}

const PERIOD_DAYS: Record<Frequency, number> = {
  hebdomadaire: 7,
  mensuel: 30.44,
  trimestriel: 91.31,
  annuel: 365.25,
};

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, lastDay(y, m))).padStart(2, '0')}`;

/**
 * Jour d'échéance habituel (D91) : médiane circulaire des jours de paiement, pour que des paiements
 * le 30 et le 1er donnent le 31 ou le 1er, pas le 15.
 */
export function inferDueDay(dates: IsoDate[], frequency: Frequency = 'mensuel'): number {
  if (dates.length === 0) return 1;
  if (frequency === 'hebdomadaire') {
    const days = dates.map((d) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);
    return circularMedian(days, 7);
  }
  return circularMedian(
    dates.map((d) => Number(d.slice(8, 10))),
    31,
  );
}

function circularMedian(values: number[], n: number): number {
  let best = 1;
  let bestCost = Infinity;
  for (let c = 1; c <= n; c++) {
    const cost = values.reduce((s, v) => {
      const d = Math.abs(v - c);
      return s + Math.min(d, n - d);
    }, 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = c;
    }
  }
  return best;
}

/** Mois d'échéance habituel (annuel, trimestriel) : médiane circulaire des mois de paiement. */
export function inferDueMonth(dates: IsoDate[]): number {
  return dates.length
    ? circularMedian(
        dates.map((d) => Number(d.slice(5, 7))),
        12,
      )
    : 1;
}

/** Échéances théoriques couvrant [from, to] (élargies d'une période de chaque côté). */
export function dueDates(rule: DueRule, from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  if (rule.frequency === 'hebdomadaire') {
    let d = addDays(from, -7);
    const wd = ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    d = addDays(d, (rule.dueDay - wd + 7) % 7);
    for (; d <= addDays(to, 7); d = addDays(d, 7)) out.push(d);
    return out;
  }
  const step = rule.frequency === 'mensuel' ? 1 : rule.frequency === 'trimestriel' ? 3 : 12;
  const anchor = rule.frequency === 'mensuel' ? 1 : (rule.dueMonth ?? 1);
  let y = Number(from.slice(0, 4)) - 1;
  let m = anchor;
  const end = addMonths(to, step);
  for (;;) {
    const d = iso(y, m, rule.dueDay);
    if (d > end) break;
    if (d >= addMonths(from, -step)) out.push(d);
    m += step;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
  }
  return out;
}

/**
 * Rattache chaque paiement à l'échéance théorique la plus proche (D91), dans une fenêtre de ± une
 * demi-période ; une échéance ne reçoit qu'un paiement, sauf paiement en plusieurs fois. Si l'échéance
 * la plus proche est prise, le paiement va à la plus proche encore libre ; sinon il est « en plus »
 * (due = null). Un remboursement se rattache à l'échéance la plus proche, qu'il réduit.
 */
export function assignPayments(payments: ChargePayment[], rule: DueRule): Map<string, Assignment> {
  const out = new Map<string, Assignment>();
  if (payments.length === 0) return out;
  const sorted = [...payments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const dues = dueDates(rule, sorted[0]!.date, sorted[sorted.length - 1]!.date);
  const half = PERIOD_DAYS[rule.frequency] / 2;
  const taken = new Set<IsoDate>();
  const near = (date: IsoDate) =>
    dues
      .map((d) => ({ d, dist: Math.abs(diffDays(date, d)), after: d >= date }))
      .filter((x) => x.dist <= half)
      .sort((a, b) => a.dist - b.dist || Number(b.after) - Number(a.after));
  for (const p of sorted) {
    const cands = near(p.date);
    if (dec(p.amount).lte(ZERO) || rule.split) {
      const c = cands[0];
      out.set(p.id, { due: c?.d ?? null });
      if (c && dec(p.amount).gt(ZERO)) taken.add(c.d);
      continue;
    }
    const free = cands.find((c) => !taken.has(c.d));
    if (free) taken.add(free.d);
    out.set(p.id, { due: free?.d ?? null });
  }
  return out;
}

/** Période couverte par une échéance : son mois (AAAA-MM), ou la date elle-même en hebdomadaire. */
export function periodOf(due: IsoDate, frequency: Frequency): string {
  return frequency === 'hebdomadaire' ? due : due.slice(0, 7);
}
