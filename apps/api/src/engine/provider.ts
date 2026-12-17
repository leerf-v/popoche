import { D, dec, type Dec } from '@popoche/core';

/** Point de prix produit par un fournisseur (devise de cotation de l'actif). */
export interface PricePoint {
  assetId: string;
  ts: string;
  price: string;
}

export interface ProviderAsset {
  id: string;
  assetClassKey: string;
  currency: string;
  valuationMode: 'marche' | 'declare';
  /** Dernier prix connu, point de départ de la simulation (un fournisseur réel l'ignorerait). */
  reference?: { ts: string; price: string };
}

/** Interface de fournisseur de prix (fournisseurs réels à brancher derrière). */
export interface PriceProvider {
  readonly name: string;
  supports(asset: ProviderAsset): boolean;
  fetchLatest(assets: ProviderAsset[], at: Date): Promise<PricePoint[]>;
  fetchHistory(asset: ProviderAsset, from: Date, to: Date): Promise<PricePoint[]>;
}

export interface FxPoint {
  base: string;
  quote: string;
  ts: string;
  rate: string;
}

export interface FxPair {
  base: string;
  quote: string;
  reference?: { ts: string; rate: string };
}

export interface FxProvider {
  readonly name: string;
  supports(pair: FxPair): boolean;
  fetchLatest(pairs: FxPair[], at: Date): Promise<FxPoint[]>;
  fetchHistory(pair: FxPair, from: Date, to: Date): Promise<FxPoint[]>;
}

const HOUR = 3_600_000;

/** Volatilité annuelle plausible par classe d'actifs (D41). */
const VOLATILITY: Record<string, string> = {
  crypto: '0.65',
  actions_etf: '0.18',
  fonds: '0.12',
  obligations: '0.06',
  metaux: '0.15',
  immobilier: '0.05',
};

/** Hash 32 bits (FNV-1a) → réel uniforme déterministe dans ]0, 1[. */
function uniform(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h + 0.5) / 4_294_967_296;
}

/**
 * Bruit gaussien déterministe (Box-Muller). Le `number` est un tirage aléatoire, jamais un montant :
 * il est immédiatement converti en décimal avec une précision bornée.
 */
function gaussian(seed: string): Dec {
  const u1 = uniform(`${seed}|a`);
  const u2 = uniform(`${seed}|b`);
  return new D((Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)).toFixed(8));
}

function step(price: Dec, sigmaAnnual: Dec, hours: number, seed: string): Dec {
  const sigma = sigmaAnnual.times(new D(hours).div(8760).sqrt());
  return price.times(sigma.times(gaussian(seed)).exp()).toDecimalPlaces(6);
}

function hoursBetween(fromExclusive: Date, to: Date, maxHours: number): Date[] {
  const start = Math.max(
    Math.floor(fromExclusive.getTime() / HOUR) * HOUR + HOUR,
    Math.floor(to.getTime() / HOUR) * HOUR - (maxHours - 1) * HOUR,
  );
  const out: Date[] = [];
  for (let t = start; t <= to.getTime(); t += HOUR) out.push(new Date(t));
  return out;
}

/** Fournisseur simulé : marche aléatoire log-normale à graine fixe. Aucun appel réseau. */
export class SimulatedPriceProvider implements PriceProvider {
  readonly name = 'simule';
  constructor(private readonly seed = 'popoche') {}

  supports(asset: ProviderAsset): boolean {
    return asset.valuationMode === 'marche' && !!asset.reference;
  }

  async fetchLatest(assets: ProviderAsset[], at: Date): Promise<PricePoint[]> {
    const out: PricePoint[] = [];
    for (const a of assets) {
      if (!this.supports(a)) continue;
      const sigma = dec(VOLATILITY[a.assetClassKey] ?? '0.10');
      let price = dec(a.reference!.price);
      for (const h of hoursBetween(new Date(a.reference!.ts), at, 48)) {
        price = step(price, sigma, 1, `${this.seed}|${a.id}|${h.toISOString()}`);
        out.push({ assetId: a.id, ts: h.toISOString(), price: price.toFixed() });
      }
    }
    return out;
  }

  async fetchHistory(asset: ProviderAsset, from: Date, to: Date): Promise<PricePoint[]> {
    if (!asset.reference) return [];
    const sigma = dec(VOLATILITY[asset.assetClassKey] ?? '0.10');
    let price = dec(asset.reference.price);
    const out: PricePoint[] = [];
    for (let t = from.getTime(); t <= to.getTime(); t += 24 * HOUR) {
      const ts = new Date(t).toISOString();
      price = step(price, sigma, 24, `${this.seed}|${asset.id}|${ts}`);
      out.push({ assetId: asset.id, ts, price: price.toFixed() });
    }
    return out;
  }
}

export class SimulatedFxProvider implements FxProvider {
  readonly name = 'simule';
  constructor(private readonly seed = 'popoche') {}

  supports(pair: FxPair): boolean {
    return !!pair.reference;
  }

  async fetchLatest(pairs: FxPair[], at: Date): Promise<FxPoint[]> {
    const out: FxPoint[] = [];
    for (const p of pairs) {
      if (!this.supports(p)) continue;
      let rate = dec(p.reference!.rate);
      for (const h of hoursBetween(new Date(p.reference!.ts), at, 48)) {
        rate = step(rate, dec('0.07'), 1, `${this.seed}|${p.base}${p.quote}|${h.toISOString()}`);
        out.push({ base: p.base, quote: p.quote, ts: h.toISOString(), rate: rate.toFixed() });
      }
    }
    return out;
  }

  async fetchHistory(pair: FxPair, from: Date, to: Date): Promise<FxPoint[]> {
    if (!pair.reference) return [];
    let rate = dec(pair.reference.rate);
    const out: FxPoint[] = [];
    for (let t = from.getTime(); t <= to.getTime(); t += 24 * HOUR) {
      const ts = new Date(t).toISOString();
      rate = step(rate, dec('0.07'), 24, `${this.seed}|${pair.base}${pair.quote}|${ts}`);
      out.push({ base: pair.base, quote: pair.quote, ts, rate: rate.toFixed() });
    }
    return out;
  }
}
