import type { SqliteDatabase } from '@popoche/db';
import { matchTransfers } from '@popoche/core';

/** Préfixe des `transfer_group` posés par l'appariement automatique (D86). */
export const AUTO_GROUP = 'auto:';

interface LegRow {
  id: string;
  account_id: string;
  source: string;
  date: string;
  amount: string;
  currency: string;
  type: string;
  transfer_group: string | null;
}

/**
 * Apparie les jambes seules de virement interne, tous lots et sources confondus (D86). Recalculé sur
 * l'ensemble à chaque fois : le résultat ne dépend pas de l'ordre des dépôts. Renvoie le nombre de paires.
 */
export function linkTransfers(sqlite: SqliteDatabase): number {
  const set = sqlite.prepare('UPDATE transactions SET transfer_group = ? WHERE id = ?');
  return sqlite.transaction(() => {
    const rows = sqlite
      .prepare(
        "SELECT * FROM transactions WHERE transfer_group LIKE ? OR (type = 'virement_interne' AND transfer_group IS NULL)",
      )
      .all(`${AUTO_GROUP}%`) as LegRow[];
    const legs = rows.filter((r) => r.type === 'virement_interne');
    const pairs = matchTransfers(
      legs.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        source: r.source,
        date: r.date,
        amount: r.amount,
        currency: r.currency,
      })),
    );
    const want = new Map<string, string>();
    for (const [out, inc] of pairs) {
      want.set(out, AUTO_GROUP + out);
      want.set(inc, AUTO_GROUP + out);
    }
    for (const r of rows) {
      const g = want.get(r.id) ?? null;
      if (g !== r.transfer_group) set.run(g, r.id);
    }
    return pairs.length;
  })();
}
