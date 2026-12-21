/** Règle de classement (D87) : un motif sur le libellé → une catégorie et/ou un marchand. */
export interface Rule {
  id: string;
  pattern: string;
  isRegex: boolean;
  /** Catégorie imposée, et son type : une règle de dépense ne classe que des dépenses. */
  category: { key: string; kind: 'depense' | 'revenu' } | null;
  merchant: string | null;
  /** Filtres facultatifs (D91) : montant absolu dans [min, max], compte précis. */
  amountMin?: string | null;
  amountMax?: string | null;
  accountId?: string | null;
}

/** Texte comparé sans casse ni accents. */
export function foldText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Motif invalide (regex) : message d'erreur, sinon null. */
export function invalidPattern(pattern: string, isRegex: boolean): string | null {
  if (pattern.trim() === '') return 'Motif vide.';
  if (!isRegex) return null;
  try {
    new RegExp(pattern, 'iu');
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Compile les règles une fois ; renvoie la première qui s'applique à la ligne. */
export function ruleMatcher(rules: Rule[]) {
  const compiled = rules.map((r) => {
    const rx = r.isRegex ? new RegExp(r.pattern, 'iu') : null;
    const needle = foldText(r.pattern);
    return { r, test: (text: string) => (rx ? rx.test(text) : foldText(text).includes(needle)) };
  });
  return (line: {
    type: string;
    label: string | null;
    merchant: string | null;
    amount?: string | null;
    accountId?: string | null;
  }): Rule | null => {
    if (line.type !== 'depense' && line.type !== 'revenu') return null;
    const text = [line.label, line.merchant].filter(Boolean).join(' ');
    if (!text) return null;
    const abs = line.amount ? Math.abs(Number(line.amount)) : null;
    for (const { r, test } of compiled) {
      if (r.category && r.category.kind !== line.type) continue;
      if (r.accountId && line.accountId !== r.accountId) continue;
      if (r.amountMin && (abs === null || abs < Number(r.amountMin))) continue;
      if (r.amountMax && (abs === null || abs > Number(r.amountMax))) continue;
      if (test(text)) return r;
    }
    return null;
  };
}

/** Clé de regroupement d'une ligne « à classer » : marchand, sinon libellé sans numéros. */
export function unclassifiedKey(label: string | null, merchant: string | null): string {
  const base = merchant ?? label ?? '';
  return (
    base
      .split(/[|]/)[0]!
      .replace(/\S*\d{3,}\S*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .slice(0, 4)
      .join(' ') || '—'
  );
}
