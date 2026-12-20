import { dec } from './decimal';
import { diffDays, type IsoDate } from './dates';

/** Jambe de virement interne sans contrepartie connue. */
export interface TransferLeg {
  id: string;
  accountId: string;
  /** Source du lot : un établissement voit ses deux comptes, ses virements restent entre eux d'abord. */
  source: string;
  date: IsoDate;
  amount: string;
  currency: string;
}

/** Écart maximal, en jours, entre les deux jambes d'un virement apparié automatiquement (D86). */
export const TRANSFER_WINDOW_DAYS = 7;

/**
 * Apparie les jambes seules (D86) : une sortie et une entrée de montant opposé, même devise, sur deux
 * comptes différents, à au plus `window` jours d'écart. Priorité aux paires d'une même source (un
 * virement entre deux comptes d'un même établissement), puis à la plus proche dans le temps, puis à
 * la plus ancienne. Déterministe. Renvoie [sortie, entrée].
 */
export function matchTransfers(
  legs: TransferLeg[],
  window = TRANSFER_WINDOW_DAYS,
): [string, string][] {
  const incoming = new Map<string, TransferLeg[]>();
  for (const l of legs) {
    const a = dec(l.amount);
    if (a.gt(0)) {
      const k = `${l.currency} ${a.toFixed()}`;
      incoming.set(k, [...(incoming.get(k) ?? []), l]);
    }
  }
  const cands: { other: number; gap: number; out: TransferLeg; in: TransferLeg }[] = [];
  for (const out of legs) {
    const a = dec(out.amount);
    if (!a.lt(0)) continue;
    for (const inc of incoming.get(`${out.currency} ${a.neg().toFixed()}`) ?? []) {
      if (inc.accountId === out.accountId) continue;
      const gap = Math.abs(diffDays(out.date, inc.date));
      if (gap <= window)
        cands.push({ other: inc.source === out.source ? 0 : 1, gap, out, in: inc });
    }
  }
  cands.sort(
    (x, y) =>
      x.other - y.other ||
      x.gap - y.gap ||
      x.out.date.localeCompare(y.out.date) ||
      x.out.id.localeCompare(y.out.id) ||
      x.in.id.localeCompare(y.in.id),
  );
  const used = new Set<string>();
  const pairs: [string, string][] = [];
  for (const c of cands) {
    if (used.has(c.out.id) || used.has(c.in.id)) continue;
    used.add(c.out.id);
    used.add(c.in.id);
    pairs.push([c.out.id, c.in.id]);
  }
  return pairs;
}
