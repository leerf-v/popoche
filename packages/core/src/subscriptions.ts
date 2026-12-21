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

/**
 * Mois couvert par chaque échéance mensuelle (D90) : un loyer payé le 30/11 couvre décembre. On cherche le
 * plus petit décalage (0 à 15 jours) qui donne un mois différent à chaque échéance ; sinon, le mois du paiement.
 */
export function coverMonths(dates: IsoDate[]): string[] {
  for (let offset = 0; offset <= 15; offset++) {
    const months = dates.map((d) => addDays(d, offset).slice(0, 7));
    if (new Set(months).size === months.length) return months;
  }
  return dates.map((d) => d.slice(0, 7));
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

/** Montant le plus fréquent d'une série (au centime) ; à égalité, le plus récent. */
function modalAmount(list: ChargeInput[]): string {
  const n = new Map<string, { count: number; last: number }>();
  list.forEach((c, i) => {
    const k = dec(c.amount).toFixed(2);
    const cur = n.get(k) ?? { count: 0, last: -1 };
    n.set(k, { count: cur.count + 1, last: i });
  });
  return [...n.entries()].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last)[0]![0];
}

/**
 * Regroupe les variantes d'un même marchand (D92) : « NUAGE.COM/BILL OMEGA », « NUAGE OMEGA »… Deux
 * groupes fusionnent s'ils partagent leur premier mot (3 lettres au moins) et leur montant le plus
 * fréquent, au centime : une marque facture le même prix, des courses varient. Clé : celle du groupe
 * au paiement le plus récent.
 */
function mergeVariants(groups: Map<string, ChargeInput[]>): Map<string, ChargeInput[]> {
  const byBrand = new Map<string, string[]>();
  for (const list of groups.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  for (const [k, list] of groups) {
    const first = k.split(' ')[0] ?? '';
    if (first.length < 3) continue;
    const b = `${first} ${modalAmount(list.slice(-6))}`;
    byBrand.set(b, [...(byBrand.get(b) ?? []), k]);
  }
  for (const keys of byBrand.values()) {
    if (keys.length < 2) continue;
    const latest = (k: string) => groups.get(k)!.reduce((m, c) => (c.date > m ? c.date : m), '');
    keys.sort((a, b) => latest(b).localeCompare(latest(a)));
    const [main, ...rest] = keys;
    for (const k of rest) {
      groups.set(main!, [...groups.get(main!)!, ...groups.get(k)!]);
      groups.delete(k);
    }
  }
  return groups;
}

/**
 * Série la plus récente d'un groupe de paiements (D92). En remontant depuis le dernier paiement au
 * prix habituel : un paiement hors cadence (achat ponctuel, autre série) est sauté, une échéance
 * sautée (jusqu'à deux d'affilée) ne coupe pas la série, un changement de prix est admis s'il tombe
 * à l'échéance et que les deux prix se répètent. Une série noyée dans des paiements sautés (courses
 * fréquentes au même magasin) est écartée.
 */
function detectRun(
  all: ChargeInput[],
  today: IsoDate,
): Omit<DetectedSubscription, 'merchantKey'> | null {
  const usual = dec(modalAmount(all.slice(-6)));
  const list = all.filter((c) => withinAmount(usual, dec(c.amount)));
  const intervals: number[] = [];
  for (let i = 1; i < list.length; i++) {
    const gap = diffDays(list[i - 1]!.date, list[i]!.date);
    if (gap > 0) intervals.push(gap);
  }
  if (intervals.length === 0) return null;
  const rule = RULES.find((r) => Math.abs(median(intervals.slice(-6)) - r.days) <= r.tolerance);
  if (!rule) return null;
  const repeats = (amount: string) =>
    all.filter((c) => withinAmount(dec(amount), dec(c.amount))).length >= 2;

  let start = all.length - 1;
  while (start > 0 && !withinAmount(usual, dec(all[start]!.amount))) start--;
  const run: ChargeInput[] = [all[start]!];
  let skipped = 0;
  for (let i = start - 1; i >= 0; i--) {
    const cur = all[i]!;
    const next = run[0]!;
    const gap = diffDays(cur.date, next.date);
    const k = Math.round(gap / rule.days);
    if (k > 3 && gap - 3 * rule.days > rule.tolerance) break; // trop loin : fin de la série
    const onTime = k >= 1 && Math.abs(gap - k * rule.days) <= rule.tolerance * k;
    const sameAmount = withinAmount(dec(cur.amount), dec(next.amount));
    const priceChange =
      !sameAmount &&
      k === 1 &&
      onTime &&
      run.length >= 2 &&
      repeats(cur.amount) &&
      withinAmount(dec(run[1]!.amount), dec(next.amount));
    if (onTime && (sameAmount || priceChange)) run.unshift(cur);
    else skipped += 1;
  }
  if (run.length < rule.minOccurrences || skipped > run.length) return null;
  const last = run[run.length - 1]!;
  const nextDate = nextChargeDate(last.date, rule.frequency);
  return {
    merchant: last.merchant,
    category: last.category,
    frequency: rule.frequency,
    amount: last.amount,
    lastDate: last.date,
    nextDate,
    occurrences: run.length,
    chargeIds: run.map((c) => c.id),
    history: amountHistory(run),
    overdue: diffDays(nextChargeDate(nextDate, rule.frequency), today) > rule.tolerance,
  };
}

/**
 * Détection des prélèvements récurrents (D92) : même marchand (variantes regroupées), montant stable
 * (±15 % d'un prélèvement au suivant), intervalle régulier, au moins 3 occurrences (2 en annuel).
 * En remontant depuis le plus récent : un achat ponctuel au montant différent est ignoré, une
 * échéance sautée (jusqu'à deux d'affilée) ne coupe pas la série. Arrêté après deux échéances
 * manquées, pas une seule (un paiement peut arriver en retard dans les relevés).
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
  mergeVariants(groups);

  const out: DetectedSubscription[] = [];
  for (const [key, group] of groups) {
    group.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Plusieurs séries chez un même marchand (impôt mensualisé et taxe, deux abonnements) : jusqu'à 3.
    let remaining = group;
    const series: DetectedSubscription[] = [];
    for (let pass = 0; pass < 3 && remaining.length >= 2; pass++) {
      const found = detectRun(remaining, today);
      if (!found) break;
      const used = new Set(found.chargeIds);
      remaining = remaining.filter((c) => !used.has(c.id));
      // Une autre série ne compte que si elle a son propre prix et court en même temps que la
      // première (deux impôts mensualisés) ; sinon c'est l'ancien prix d'une même charge.
      const first = series[0];
      if (first) {
        const firstStart = group.find((c) => c.id === first.chargeIds[0])!.date;
        if (
          series.some((o) => withinAmount(dec(o.amount), dec(found.amount))) ||
          found.lastDate < firstStart
        )
          continue;
      }
      const suffix = first ? ` (${dec(found.amount).toFixed(2).replace('.', ',')} €)` : '';
      series.push({
        ...found,
        merchantKey: first ? merchantKey(`${key}${suffix}`) : key,
        merchant: `${found.merchant}${suffix}`,
      });
    }
    out.push(...series);
  }
  return out.sort((a, b) => a.merchantKey.localeCompare(b.merchantKey));
}

/**
 * Nom affiché par défaut d'une charge (D94) : le libellé du marchand, nettoyé de façon purement
 * générique (espaces, ponctuation de bord, références et numéros ; casse adoucie s'il est tout en
 * majuscules). Aucune table de noms : l'utilisateur ou un agent peut renommer.
 */
export function displayName(merchant: string): string {
  const clean = merchant
    .replace(/[*_]+/g, ' ')
    .replace(/\S*\d{4,}\S*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-·.,:;|]+|[\s\-·.,:;|]+$/g, '')
    .trim();
  if (!clean) return merchant.trim();
  const letters = clean.replace(/[^\p{L}]/gu, '');
  if (letters && letters === letters.toUpperCase())
    return clean
      .toLowerCase()
      .replace(/(^|[\s\-/'(])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return clean;
}
