import { ZERO, dec, ratio, sum, type Dec } from './decimal';
import type { AccountRole, TransactionType } from './enums';

/** Transaction d'un compte courant, montant converti en EUR et ramené à ma quote-part. */
export interface CashflowTx {
  type: TransactionType;
  amountEur: string;
  category: string | null;
  /** Le compte n'est pas détenu à 100 % à cette date. */
  shared?: boolean;
  /** Pour un virement interne : compte, rôle et montant (EUR, ma quote-part) de la jambe opposée. */
  counterpartAccountId: string | null;
  counterpartRole: AccountRole | null;
  counterpartAmountEur?: string | null;
}

export interface CashflowLabels {
  category(key: string): { name: string; color: string };
  account(id: string): { name: string; color: string };
}

export interface SankeyNode {
  id: string;
  label: string;
  color: string;
  side: 'source' | 'center' | 'target';
  value: Dec;
}

export interface SankeyLink {
  source: string;
  target: string;
  value: Dec;
}

export interface MonthlyCashflow {
  income: Dec;
  expenses: Dec;
  saved: Dec;
  savingsRate: Dec | null;
  invested: Dec;
  investmentRate: Dec | null;
  incomeByCategory: { key: string; value: Dec }[];
  expensesByCategory: { key: string; value: Dec }[];
  investedByAccount: { accountId: string; value: Dec }[];
  debtRepayment: Dec;
  /** Net versé pour autrui (positif) ou reçu d'autrui (négatif) via les comptes partagés (D76). */
  forOthers: Dec;
  nodes: SankeyNode[];
  links: SankeyLink[];
}

const SAVINGS_ROLES: AccountRole[] = ['epargne', 'investissement'];

function addTo(map: Map<string, Dec>, key: string, v: Dec): void {
  map.set(key, (map.get(key) ?? ZERO).plus(v));
}

function sorted(map: Map<string, Dec>): { key: string; value: Dec }[] {
  return [...map.entries()]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value.comparedTo(a.value) || a.key.localeCompare(b.key));
}

/**
 * Flux d'un mois sur les comptes courants, à ma quote-part. Les virements internes sont exclus des
 * revenus et dépenses ; « investi » = ma part des virements nets vers les comptes d'épargne et
 * d'investissement. « Pour autrui » = ce qui quitte mon patrimoine via un compte partagé : part
 * d'autrui de mes virements, moins ma part des apports d'autrui, plus `ownershipOut` (cessions de quote-part).
 */
export function computeCashflow(
  txs: CashflowTx[],
  labels: CashflowLabels,
  ownershipOut: Dec = ZERO,
): MonthlyCashflow {
  const income = new Map<string, Dec>();
  const expenses = new Map<string, Dec>();
  const invested = new Map<string, Dec>();
  let debt = ZERO;
  let others = ownershipOut;

  for (const t of txs) {
    const a = dec(t.amountEur);
    if (t.type === 'revenu') addTo(income, t.category ?? 'autres_revenus', a);
    else if (t.type === 'depense') addTo(expenses, t.category ?? 'a_classer', a.neg());
    else if (t.type === 'virement_interne' && t.counterpartRole && t.counterpartAccountId) {
      const cp = t.counterpartAmountEur == null ? a.neg() : dec(t.counterpartAmountEur);
      if (SAVINGS_ROLES.includes(t.counterpartRole)) {
        addTo(invested, t.counterpartAccountId, cp);
        others = others.minus(a.plus(cp)); // ce qui sort ici sans arriver chez moi
      } else if (t.counterpartRole === 'courant' && t.counterpartAmountEur != null) {
        others = others.minus(a); // chaque jambe courante compte une fois
      }
    } else if ((t.type === 'apport' || t.type === 'retrait') && t.shared) {
      others = others.minus(a); // apport d'un autre détenteur : ma part m'arrive d'autrui
    } else if (t.type === 'remboursement_dette') debt = debt.plus(a.neg());
  }

  others = others.toDecimalPlaces(2); // bruit des conversions : rien en dessous du centime
  const incomeList = sorted(income).filter((x) => !x.value.isZero());
  const expenseList = sorted(expenses).filter((x) => !x.value.isZero());
  const investList = sorted(invested).filter((x) => !x.value.isZero());
  const totalIncome = sum(incomeList.map((x) => x.value));
  const totalExpenses = sum(expenseList.map((x) => x.value));
  const totalInvested = sum(investList.map((x) => x.value));
  const saved = totalIncome.minus(totalExpenses).minus(others);

  // Sankey : sources → « Revenus du mois » → destinations.
  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];
  const center = 'center';
  let inflow = ZERO;
  for (const x of incomeList.filter((v) => v.value.gt(0))) {
    const c = labels.category(x.key);
    nodes.push({
      id: `in:${x.key}`,
      label: c.name,
      color: c.color,
      side: 'source',
      value: x.value,
    });
    links.push({ source: `in:${x.key}`, target: center, value: x.value });
    inflow = inflow.plus(x.value);
  }
  if (others.lt(0)) {
    const v = others.neg();
    nodes.push({
      id: 'others',
      label: 'Reçu d’autrui',
      color: '#A39A8E',
      side: 'source',
      value: v,
    });
    links.push({ source: 'others', target: center, value: v });
    inflow = inflow.plus(v);
  }
  let outflow = ZERO;
  const targets: SankeyNode[] = [];
  for (const x of expenseList.filter((v) => v.value.gt(0))) {
    const c = labels.category(x.key);
    targets.push({
      id: `out:${x.key}`,
      label: c.name,
      color: c.color,
      side: 'target',
      value: x.value,
    });
    outflow = outflow.plus(x.value);
  }
  // Placements : seul le net de la période sort (D89). Un retrait d'un compte d'épargne n'est jamais
  // un revenu ; il compense d'abord les versements sur les autres comptes (réallocation), au prorata.
  const placed = investList.filter((x) => x.value.gt(0));
  const placedSum = sum(placed.map((x) => x.value));
  const netPlaced = totalInvested.gt(0) ? totalInvested : ZERO;
  for (const x of placed) {
    const v = placedSum.isZero() ? ZERO : x.value.times(netPlaced).div(placedSum);
    if (!v.gt(0)) continue;
    const acc = labels.account(x.key);
    targets.push({
      id: `acct:${x.key}`,
      label: acc.name,
      color: acc.color,
      side: 'target',
      value: v,
    });
    outflow = outflow.plus(v);
  }
  if (others.gt(0)) {
    targets.push({
      id: 'others',
      label: 'Pour autrui',
      color: '#A39A8E',
      side: 'target',
      value: others,
    });
    outflow = outflow.plus(others);
  }
  if (debt.gt(0)) {
    targets.push({
      id: 'debt',
      label: 'Remboursement de dettes',
      color: '#8A8A8B',
      side: 'target',
      value: debt,
    });
    outflow = outflow.plus(debt);
  }
  // À gauche, seulement l'argent venu de l'extérieur. Sorties > revenus : le manque est un déficit,
  // à part (jamais compté dans les revenus), couvert par l'épargne ou le solde des comptes courants.
  const balance = inflow.minus(outflow);
  const deficit = balance.lt(0) ? balance.neg() : ZERO;
  if (deficit.gt(0)) {
    nodes.push({
      id: 'deficit',
      label: 'Déficit, couvert par l’épargne',
      color: '#C4554D',
      side: 'source',
      value: deficit,
    });
    links.push({ source: 'deficit', target: center, value: deficit });
  }
  const shown = inflow.gt(0) || deficit.gt(0);
  if (shown) {
    nodes.push({
      id: center,
      label: 'Revenus du mois',
      color: '#7A8494',
      side: 'center',
      value: inflow,
    });
  }
  if (balance.gt(0)) {
    targets.push({
      id: 'stay',
      label: 'Resté sur les comptes courants',
      color: '#7A8494',
      side: 'target',
      value: balance,
    });
  }
  for (const t of targets) {
    nodes.push(t);
    links.push({ source: center, target: t.id, value: t.value });
  }

  return {
    income: totalIncome,
    expenses: totalExpenses,
    saved,
    savingsRate: ratio(saved, totalIncome),
    invested: totalInvested,
    investmentRate: ratio(totalInvested, totalIncome),
    incomeByCategory: incomeList,
    expensesByCategory: expenseList,
    investedByAccount: investList.map((x) => ({ accountId: x.key, value: x.value })),
    debtRepayment: debt,
    forOthers: others,
    nodes: shown ? nodes : [],
    links: shown ? links : [],
  };
}
