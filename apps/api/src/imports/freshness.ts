import { addDays, parisDate, type FreshnessItemT } from '@popoche/core';
import type { Deps } from '../deps';
import { loadConnectors } from './connectors';

type Row = {
  id: string;
  name: string;
  source: string;
  institution: string | null;
  last_data_date: string | null;
  last_import_at: string | null;
};

/**
 * Fraîcheur par compte visible (D85) : dernière donnée, dernier import de la source, cadence des
 * connecteurs de cette source. À rafraîchir si ni donnée ni import depuis plus d'une cadence.
 */
export async function getFreshness(deps: Deps): Promise<FreshnessItemT[]> {
  const connectors = deps.imports
    ? [...(await loadConnectors(deps.imports.connectorsDir)).values()].filter((c) => !c.error)
    : [];
  const rows = deps.handle.sqlite
    .prepare(
      `SELECT a.id, a.name, a.source, i.name AS institution,
         (SELECT MAX(d) FROM (
            SELECT MAX(date) AS d FROM transactions WHERE account_id = a.id
            UNION ALL SELECT MAX(substr(date, 1, 10)) FROM valuations WHERE account_id = a.id)
         ) AS last_data_date,
         (SELECT MAX(created_at) FROM import_batches b WHERE b.source = a.source AND b.status = 'applique')
           AS last_import_at
       FROM accounts a LEFT JOIN institutions i ON i.id = a.institution_id
       WHERE a.hidden = 0
       ORDER BY i.name, a.name`,
    )
    .all() as Row[];
  const today = deps.clock.today();
  return rows.map((r) => {
    const own = connectors.filter((c) => c.source === r.source);
    const cadence = own.length > 0 ? Math.min(...own.map((c) => c.cadence_days)) : null;
    const importDate = r.last_import_at ? parisDate(new Date(r.last_import_at)) : null;
    const reference = [r.last_data_date, importDate]
      .filter((d): d is string => !!d)
      .sort()
      .pop();
    const status =
      cadence === null
        ? 'sans_connecteur'
        : reference && reference >= addDays(today, -cadence)
          ? 'a_jour'
          : 'a_rafraichir';
    return {
      account_id: r.id,
      account: r.name,
      institution: r.institution,
      source: r.source,
      connectors: own.map((c) => c.id),
      last_data_date: r.last_data_date,
      last_import_at: r.last_import_at,
      cadence_days: cadence,
      status,
    };
  });
}
