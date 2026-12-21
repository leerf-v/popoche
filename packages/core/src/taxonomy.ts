import type { CategoryKind } from './enums';

export interface TaxonomyDefault {
  key: string;
  name: string;
  color: string;
}

/** Classes d'actifs par défaut (données, éditables). Couleurs ≥ 3:1 sur fonds clair et sombre. */
export const DEFAULT_ASSET_CLASSES: TaxonomyDefault[] = [
  { key: 'liquidites', name: 'Liquidités', color: '#7A8494' },
  { key: 'epargne', name: 'Épargne', color: '#3E9A8F' },
  { key: 'actions_etf', name: 'Actions & ETF', color: '#4C7FD0' },
  { key: 'fonds', name: 'Fonds', color: '#8A6AC8' },
  { key: 'obligations', name: 'Obligations', color: '#74904A' },
  { key: 'crypto', name: 'Crypto', color: '#C7731F' },
  { key: 'immobilier', name: 'Immobilier', color: '#B86A4B' },
  { key: 'metaux', name: 'Métaux précieux', color: '#9A8433' },
  { key: 'autres', name: 'Autres', color: '#8A8A8B' },
];

export const DEFAULT_CATEGORIES: (TaxonomyDefault & { kind: CategoryKind })[] = [
  { kind: 'depense', key: 'loyer', name: 'Loyer', color: '#4F6F99' },
  { kind: 'depense', key: 'logement', name: 'Logement', color: '#6E8FB5' },
  { kind: 'depense', key: 'alimentation', name: 'Alimentation', color: '#479563' },
  { kind: 'depense', key: 'restaurants_sorties', name: 'Restaurants & sorties', color: '#C9744A' },
  { kind: 'depense', key: 'transports', name: 'Transports', color: '#4E95A3' },
  { kind: 'depense', key: 'sante', name: 'Santé', color: '#C56A8F' },
  { kind: 'depense', key: 'shopping', name: 'Shopping', color: '#B07AA8' },
  { kind: 'depense', key: 'loisirs_culture', name: 'Loisirs & culture', color: '#9479B8' },
  { kind: 'depense', key: 'telecom_numerique', name: 'Télécom & numérique', color: '#5690B5' },
  { kind: 'depense', key: 'voyages', name: 'Voyages', color: '#3F9494' },
  { kind: 'depense', key: 'impots_taxes', name: 'Impôts & taxes', color: '#7F8A99' },
  { kind: 'depense', key: 'frais_bancaires', name: 'Frais bancaires', color: '#A87C50' },
  { kind: 'depense', key: 'cadeaux_dons', name: 'Cadeaux & dons', color: '#CC6666' },
  { kind: 'depense', key: 'divers', name: 'Divers', color: '#8A8A8B' },
  { kind: 'depense', key: 'a_classer', name: 'Autre', color: '#948E88' },
  { kind: 'revenu', key: 'salaire', name: 'Salaire', color: '#3F9C6E' },
  { kind: 'revenu', key: 'primes', name: 'Primes', color: '#64954F' },
  { kind: 'revenu', key: 'remboursements', name: 'Remboursements', color: '#8E86C2' },
  { kind: 'revenu', key: 'autres_revenus', name: 'Autres revenus', color: '#7F8D36' },
];

/** Classe par défaut de la ligne « trésorerie » d'un compte, selon son rôle. */
export const DEFAULT_CASH_CLASS: Record<string, string> = {
  courant: 'liquidites',
  epargne: 'epargne',
  investissement: 'liquidites',
  dette: 'autres',
};

/** Fonds de référence des thèmes (doivent rester synchronisés avec apps/web/src/styles/tokens.css). */
export const THEME_BACKGROUNDS = {
  light: ['#FAF8F5', '#FFFFFF'],
  dark: ['#161513', '#1E1D1A'],
} as const;

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminance relative WCAG d'une couleur `#RRGGBB`. */
export function luminance(hex: string): number {
  const n = (i: number) => channel(parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * n(1) + 0.7152 * n(3) + 0.0722 * n(5);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
