import type {
  AccountItemT,
  AllocationT,
  ApiErrorT,
  CashflowT,
  CashflowTrendT,
  HistoryBreakdownT,
  HistoryT,
  ImportBatchItemT,
  PositionsT,
  Range,
  SettingsT,
  SubscriptionListT,
  SubscriptionStatus,
  SummaryT,
  TransactionItemT,
  TransactionListT,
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
  cashflow: (month: string) => request<CashflowT>(`/v1/cashflow${qs({ month })}`),
  trend: (end: string) => request<CashflowTrendT>(`/v1/cashflow/trend${qs({ months: 12, end })}`),
  transactions: (p: {
    q?: string;
    category?: string;
    account?: string;
    from?: string;
    to?: string;
    cursor?: string;
  }) => request<TransactionListT>(`/v1/transactions${qs({ ...p, limit: 40 })}`),
  recategorize: (id: string, category: string | null) =>
    request<TransactionItemT>(`/v1/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ category }),
    }),
  subscriptions: () => request<SubscriptionListT>('/v1/subscriptions'),
  setSubscriptionStatus: (id: string, status: SubscriptionStatus) =>
    request<{ id: string; status: SubscriptionStatus }>(`/v1/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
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
