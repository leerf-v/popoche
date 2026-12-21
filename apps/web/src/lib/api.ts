import type {
  AccountItemT,
  AllocationT,
  ApiErrorT,
  CashflowT,
  CashflowTrendT,
  HistoryBreakdownT,
  HistoryT,
  ImportBatchItemT,
  FreshnessItemT,
  PositionsT,
  Range,
  RuleItemT,
  SettingsT,
  SubscriptionItemT,
  SubscriptionListT,
  SubscriptionStatus,
  SummaryT,
} from '@popoche/core';

/** Client de l'API publique : l'UI n'a pas d'autre source de données. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorT['error'] | null,
  ) {
    super(body?.message ?? `Erreur ${status}`);
  }
}

export const UNAUTHORIZED_EVENT = 'popoche:unauthorized';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
  });
  if (res.status === 401 && !path.startsWith('/v1/auth/'))
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorT | null;
    throw new ApiError(res.status, body?.error ?? null);
  }
  return (await res.json()) as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export type AllocationResponse = AllocationT & { donut: AllocationT['items'] };
export interface TaxonomyItemT {
  key: string;
  name: string;
  color: string;
  order: number;
  kind?: 'depense' | 'revenu';
}
export interface ChargeInputT {
  name: string;
  category: string | null;
  frequency: SubscriptionItemT['frequency'];
  due_day: number | null;
  due_month: number | null;
  expected_amount: string | null;
  split: boolean;
  ended_on: string | null;
}
export interface MatchInputT {
  pattern: string;
  is_regex: boolean;
  amount_min: string | null;
  amount_max: string | null;
  account_id: string | null;
}
export interface RuleInputT {
  pattern: string;
  is_regex: boolean;
  category: string | null;
  merchant: string | null;
  position?: number;
}
export interface TokenItemT {
  id: string;
  name: string;
  scopes: ('read' | 'write')[];
  created_at: string;
  last_used_at: string | null;
  prefix: string;
}

export const api = {
  session: () => request<{ authenticated: boolean }>('/v1/auth/session'),
  login: (password: string) =>
    request<{ authenticated: boolean }>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ authenticated: boolean }>('/v1/auth/logout', { method: 'POST' }),

  summary: (range: Range) => request<SummaryT>(`/v1/summary${qs({ range })}`),
  history: (range: Range, metric: 'net' | 'brut') =>
    request<HistoryT>(`/v1/history${qs({ range, metric })}`),
  historyBreakdown: (range: Range, cls: string | undefined) =>
    request<HistoryBreakdownT>(`/v1/history/breakdown${qs({ range, class: cls })}`),
  allocation: (cls?: string) =>
    request<AllocationResponse>(
      `/v1/allocation${qs(cls ? { level: 'asset', class: cls } : { level: 'class' })}`,
    ),
  positions: (range: Range) => request<PositionsT>(`/v1/positions${qs({ range })}`),
  cashflow: (p: { month?: string; months?: number; year?: string }) =>
    request<CashflowT>(`/v1/cashflow${qs(p)}`),
  trend: (end: string) => request<CashflowTrendT>(`/v1/cashflow/trend${qs({ months: 12, end })}`),
  rules: () => request<RuleItemT[]>('/v1/rules'),
  createRule: (r: RuleInputT) =>
    request<RuleItemT>('/v1/rules', { method: 'POST', body: JSON.stringify(r) }),
  patchRule: (id: string, patch: Partial<RuleInputT>) =>
    request<RuleItemT>(`/v1/rules/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteRule: (id: string) =>
    request<{ deleted: boolean }>(`/v1/rules/${id}`, { method: 'DELETE' }),
  freshness: () => request<FreshnessItemT[]>('/v1/freshness'),
  subscriptions: () => request<SubscriptionListT>('/v1/subscriptions'),
  setSubscriptionStatus: (id: string, status: SubscriptionStatus) =>
    request<{ id: string; status: SubscriptionStatus }>(`/v1/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  createCharge: (c: ChargeInputT & MatchInputT) =>
    request<{ id: string }>('/v1/subscriptions', { method: 'POST', body: JSON.stringify(c) }),
  updateCharge: (
    id: string,
    c: Partial<ChargeInputT> & { status?: SubscriptionStatus; match?: MatchInputT | null },
  ) =>
    request<{ id: string }>(`/v1/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(c),
    }),
  deleteCharge: (id: string) =>
    request<{ deleted: boolean }>(`/v1/subscriptions/${id}`, { method: 'DELETE' }),
  previewMatch: (m: MatchInputT & { merchant?: string }) =>
    request<{
      count: number;
      recent: { date: string; amount: string; label: string; account: string }[];
      other_charges: { name: string; count: number }[];
    }>(
      `/v1/rules/preview${qs({
        pattern: m.pattern,
        is_regex: m.is_regex ? 'true' : undefined,
        amount_min: m.amount_min,
        amount_max: m.amount_max,
        account_id: m.account_id,
        merchant: m.merchant,
      })}`,
    ),
  assetClasses: () => request<TaxonomyItemT[]>('/v1/asset-classes'),
  categories: () => request<TaxonomyItemT[]>('/v1/categories'),
  patchTaxonomy: (
    kind: 'asset-classes' | 'categories',
    key: string,
    patch: { name?: string; color?: string; order?: number },
  ) =>
    request<TaxonomyItemT>(`/v1/${kind}/${key}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  accounts: () => request<AccountItemT[]>('/v1/accounts'),
  patchAccount: (
    id: string,
    patch: {
      role?: AccountItemT['role'];
      hidden?: boolean;
      ownership?: AccountItemT['ownership'];
    },
  ) =>
    request<AccountItemT>(`/v1/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  settings: () => request<SettingsT>('/v1/settings'),
  patchSettings: (patch: Partial<SettingsT>) =>
    request<SettingsT>('/v1/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  tokens: () => request<TokenItemT[]>('/v1/tokens'),
  createToken: (name: string, scopes: ('read' | 'write')[]) =>
    request<TokenItemT & { token: string }>('/v1/tokens', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),
  revokeToken: (id: string) =>
    request<{ revoked: boolean }>(`/v1/tokens/${id}`, { method: 'DELETE' }),
  batches: () => request<ImportBatchItemT[]>('/v1/import-batches'),
  cancelBatch: (id: string) =>
    request<{ cancelled: boolean; reverted: number }>(`/v1/import-batches/${id}`, {
      method: 'DELETE',
    }),
};
