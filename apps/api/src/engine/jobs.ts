import { and, desc, eq, lt, max, sql } from 'drizzle-orm';
import { parisDate } from '@popoche/core';
import { assets, dailySnapshots, fxRates, jobLocks, prices, type Db } from '@popoche/db';
import { bump, type Deps } from '../deps';
import { scanInbox } from '../imports/inbox';
import { runDetection } from './detection';
import {
  SimulatedFxProvider,
  SimulatedPriceProvider,
  type FxProvider,
  type PriceProvider,
} from './provider';
import { accountsHoldingAssets, accountsWithCurrency, recomputeSnapshots } from './snapshots';

const HOUR = 3_600_000;

/** Verrou anti-chevauchement persistant (valable entre processus). */
export function withLock<T>(
  db: Db,
  name: string,
  ttlMs: number,
  now: Date,
  fn: () => Promise<T>,
): Promise<T | null> {
  const until = new Date(now.getTime() + ttlMs).toISOString();
  db.insert(jobLocks)
    .values({ name, lockedUntil: '1970-01-01T00:00:00.000Z' })
    .onConflictDoNothing()
    .run();
  const res = db
    .update(jobLocks)
    .set({ lockedUntil: until })
    .where(and(eq(jobLocks.name, name), lt(jobLocks.lockedUntil, now.toISOString())))
    .run();
  if (res.changes === 0) return Promise.resolve(null);
  return fn()
    .then((v) => {
      db.update(jobLocks)
        .set({
          lockedUntil: '1970-01-01T00:00:00.000Z',
          lastRunAt: new Date().toISOString(),
          lastStatus: 'ok',
        })
        .where(eq(jobLocks.name, name))
        .run();
      return v;
    })
    .catch((e: unknown) => {
      db.update(jobLocks)
        .set({
          lockedUntil: '1970-01-01T00:00:00.000Z',
          lastRunAt: new Date().toISOString(),
          lastStatus: `erreur : ${e instanceof Error ? e.message : String(e)}`,
        })
        .where(eq(jobLocks.name, name))
        .run();
      throw e;
    });
}

/** Rafraîchissement horaire des prix et taux via les fournisseurs (prix ingérés prioritaires). */
export async function refreshPrices(
  deps: Deps,
  providers: { price: PriceProvider; fx: FxProvider } = {
    price: new SimulatedPriceProvider(),
    fx: new SimulatedFxProvider(),
  },
): Promise<{ prices: number; fx: number }> {
  const { db } = deps.handle;
  const at = deps.clock.now();
  const assetRows = db.select().from(assets).where(eq(assets.valuationMode, 'marche')).all();
  const lastPrices = db
    .select({ assetId: prices.assetId, ts: max(prices.ts) })
    .from(prices)
    .groupBy(prices.assetId)
    .all();
  const lastMap = new Map(lastPrices.map((r) => [r.assetId, r.ts]));
  const provAssets = assetRows.flatMap((a) => {
    const ts = lastMap.get(a.id);
    if (!ts) return [];
    const row = db
      .select({ price: prices.price })
      .from(prices)
      .where(and(eq(prices.assetId, a.id), eq(prices.ts, ts)))
      .get();
    return [
      {
        id: a.id,
        assetClassKey: a.assetClassKey,
        currency: a.currency,
        valuationMode: a.valuationMode,
        reference: { ts, price: row!.price },
      },
    ];
  });
  const pricePoints = await providers.price.fetchLatest(provAssets, at);

  const pairs = db
    .select({ base: fxRates.base, quote: fxRates.quote, ts: max(fxRates.ts) })
    .from(fxRates)
    .groupBy(fxRates.base, fxRates.quote)
    .all()
    .map((p) => {
      const row = db
        .select({ rate: fxRates.rate })
        .from(fxRates)
        .where(and(eq(fxRates.base, p.base), eq(fxRates.quote, p.quote), eq(fxRates.ts, p.ts!)))
        .get();
      return { base: p.base, quote: p.quote, reference: { ts: p.ts!, rate: row!.rate } };
    });
  const fxPoints = await providers.fx.fetchLatest(pairs, at);

  db.transaction((tx) => {
    for (const p of pricePoints) {
      tx.insert(prices)
        .values({
          assetId: p.assetId,
          ts: p.ts,
          date: parisDate(new Date(p.ts)),
          price: p.price,
          granularity: 'horaire',
          origin: providers.price.name,
        })
        .onConflictDoNothing()
        .run();
    }
    for (const f of fxPoints) {
      tx.insert(fxRates)
        .values({
          base: f.base,
          quote: f.quote,
          ts: f.ts,
          date: parisDate(new Date(f.ts)),
          rate: f.rate,
          origin: providers.fx.name,
        })
        .onConflictDoNothing()
        .run();
    }
  });

  if (pricePoints.length + fxPoints.length > 0) {
    const touched = new Set([
      ...accountsHoldingAssets(db, [...new Set(pricePoints.map((p) => p.assetId))]),
      ...accountsWithCurrency(db, [
        ...new Set(fxPoints.flatMap((f) => [f.base, f.quote]).filter((c) => c !== 'EUR')),
      ]),
    ]);
    recomputeSnapshots(db, deps.clock.today(), [...touched]);
    bump(deps);
  }
  return { prices: pricePoints.length, fx: fxPoints.length };
}

/**
 * Compactage : au-delà de 48 h, les points horaires d'un jour sont remplacés
 * par une clôture quotidienne (le dernier point du jour), sauf si une clôture existe déjà.
 */
export function compactPrices(db: Db, now: Date): { removed: number } {
  const cutoff = new Date(now.getTime() - 48 * HOUR).toISOString();
  let removed = 0;
  db.transaction((tx) => {
    const groups = tx
      .select({ assetId: prices.assetId, date: prices.date, lastTs: max(prices.ts) })
      .from(prices)
      .where(and(eq(prices.granularity, 'horaire'), lt(prices.ts, cutoff)))
      .groupBy(prices.assetId, prices.date)
      .all();
    for (const g of groups) {
      const hasDaily = tx
        .select({ id: prices.id })
        .from(prices)
        .where(
          and(
            eq(prices.assetId, g.assetId),
            eq(prices.date, g.date),
            eq(prices.granularity, 'quotidien'),
          ),
        )
        .get();
      const r = tx
        .delete(prices)
        .where(
          and(
            eq(prices.assetId, g.assetId),
            eq(prices.date, g.date),
            eq(prices.granularity, 'horaire'),
            lt(prices.ts, cutoff),
            hasDaily ? sql`1 = 1` : sql`${prices.ts} <> ${g.lastTs}`,
          ),
        )
        .run();
      removed += r.changes;
      if (!hasDaily) {
        tx.update(prices)
          .set({ granularity: 'quotidien' })
          .where(and(eq(prices.assetId, g.assetId), eq(prices.ts, g.lastTs!)))
          .run();
      }
    }
    // Taux de change : même règle, en ne gardant que le dernier taux du jour.
    const fxGroups = tx
      .select({
        base: fxRates.base,
        quote: fxRates.quote,
        date: fxRates.date,
        lastTs: max(fxRates.ts),
      })
      .from(fxRates)
      .where(lt(fxRates.ts, cutoff))
      .groupBy(fxRates.base, fxRates.quote, fxRates.date)
      .all();
    for (const g of fxGroups) {
      const r = tx
        .delete(fxRates)
        .where(
          and(
            eq(fxRates.base, g.base),
            eq(fxRates.quote, g.quote),
            eq(fxRates.date, g.date),
            lt(fxRates.ts, g.lastTs!),
          ),
        )
        .run();
      removed += r.changes;
    }
  });
  return { removed };
}

/** Recalcul complet si le cache ne couvre pas aujourd'hui (changement de jour). */
export function ensureSnapshotsFresh(deps: Deps): boolean {
  const { db } = deps.handle;
  const last = db
    .select({ d: dailySnapshots.date })
    .from(dailySnapshots)
    .orderBy(desc(dailySnapshots.date))
    .limit(1)
    .get();
  if (last && last.d >= deps.clock.today()) return false;
  recomputeSnapshots(db, deps.clock.today());
  runDetection(db, deps.clock.today());
  bump(deps);
  return true;
}

/** Planificateur interne simple : vérifie chaque minute les tâches dues. */
/**
 * `simulatedMarket` : fournisseur simulé (démo, développement). Désactivé en production :
 * les cours viennent alors uniquement de l'ingestion.
 */
export function startScheduler(
  deps: Deps,
  { simulatedMarket }: { simulatedMarket: boolean },
  log: (msg: string) => void = console.log,
): () => void {
  const { db } = deps.handle;
  let lastDay = '';
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const now = deps.clock.now();
      // Chaque minute : le fournisseur ne produit que les heures manquantes (rien si tout est à jour).
      if (simulatedMarket) {
        const r = await withLock(db, 'prices', 10 * 60_000, now, () => refreshPrices(deps));
        if (r && r.prices + r.fx > 0)
          log(`[planificateur] prix simulés : ${r.prices} points, ${r.fx} taux`);
      }
      // Chaque minute : fichiers déposés dans la boîte (D82).
      const inbox = await withLock(db, 'inbox', 10 * 60_000, now, () => scanInbox(deps));
      for (const r of inbox ?? [])
        log(
          `[planificateur] dépôt ${r.connector}/${r.file} : ${r.status}${r.message ? ` (${r.message})` : ''}`,
        );
      const today = deps.clock.today();
      if (today !== lastDay) {
        lastDay = today;
        await withLock(db, 'daily', 30 * 60_000, now, async () => {
          const c = compactPrices(db, now);
          const fresh = ensureSnapshotsFresh(deps);
          log(
            `[planificateur] compactage : ${c.removed} points ; snapshots ${fresh ? 'recalculés' : 'à jour'}`,
          );
        });
      }
    } catch (e) {
      log(`[planificateur] erreur : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 60_000);
  return () => clearInterval(timer);
}
