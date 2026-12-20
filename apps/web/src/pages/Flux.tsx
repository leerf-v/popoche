import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import {
  addMonthsToMonth,
  monthBounds,
  todayParis,
  type CashflowT,
  type TransactionItemT,
} from '@popoche/core';
import { Sankey } from '../charts/Sankey';
import { Trend } from '../charts/Trend';
import { IconChevron, IconChevronLeft, IconSearch } from '../components/icons';
import { PageHeader } from '../components/shell';
import {
  Badge,
  EmptyState,
  ErrorState,
  Money,
  Pct,
  Section,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api, type TaxonomyItemT } from '../lib/api';
import { formatDay, formatMonth, share, shareDecimals } from '../lib/format';

export function FluxPage() {
  const search = useSearch({ from: '/app/flux' });
  const navigate = useNavigate({ from: '/flux' });
  const current = todayParis().slice(0, 7);
  const month = search.month ?? current;
  const go = (m: string) =>
    void navigate({
      search: (p) => ({ ...p, month: m === current ? undefined : m }),
      replace: true,
    });
  const cf = useQuery({ queryKey: ['cashflow', month], queryFn: () => api.cashflow(month) });
  const trend = useQuery({ queryKey: ['trend', month], queryFn: () => api.trend(month) });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Flux">
        <div
          className="flex items-center gap-1 rounded-md border border-line bg-surface-2 p-0.5"
          role="group"
          aria-label="Mois"
        >
          <button
            type="button"
            aria-label="Mois précédent"
            onClick={() => go(addMonthsToMonth(month, -1))}
            className="inline-flex size-7 items-center justify-center rounded-[5px] text-ink-2 hover:bg-surface hover:text-ink"
          >
            <IconChevronLeft width={16} height={16} />
          </button>
          <span className="min-w-36 text-center text-sm font-medium capitalize" aria-live="polite">
            {formatMonth(month)}
          </span>
          <button
            type="button"
            aria-label="Mois suivant"
            disabled={month >= current}
            onClick={() => go(addMonthsToMonth(month, 1))}
            className="inline-flex size-7 items-center justify-center rounded-[5px] text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <IconChevron width={16} height={16} />
          </button>
        </div>
      </PageHeader>

      {cf.isError ? (
        <ErrorState error={cf.error} onRetry={() => void cf.refetch()} />
      ) : (
        <Kpis data={cf.data} inProgress={month === current} />
      )}

      <Section title="D’où vient l’argent, où il va">
        {!cf.data ? (
          <Skeleton className="h-[360px] w-full" />
        ) : cf.data.sankey.nodes.length === 0 ? (
          <EmptyState title="Aucun flux ce mois-ci">
            Les revenus et dépenses des comptes courants apparaîtront ici.
          </EmptyState>
        ) : (
          <Sankey data={cf.data.sankey} monthKey={month} />
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Dépenses par catégorie">
          {!cf.data ? <Skeleton className="h-64 w-full" /> : <CategoryBars data={cf.data} />}
        </Section>
        <Section title="Tendance sur 12 mois" aside={<Legend />}>
          {trend.isError ? (
            <ErrorState error={trend.error} />
          ) : !trend.data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <Trend data={trend.data.months} />
          )}
        </Section>
      </div>

      <Transactions month={month} />
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-xs text-ink-2">
      <span className="flex items-center gap-1.5">
        <Swatch color="var(--gain)" /> Revenus
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch color="var(--loss)" /> Dépenses
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-0.5 w-3 rounded-full bg-accent" /> Taux d’épargne
      </span>
    </div>
  );
}

function Kpi({
  label,
  children,
  sub,
  className,
}: {
  label: string;
  children: ReactNode;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col gap-1 border-line px-4 py-4 sm:px-5', className)}>
      <span className="text-sm text-ink-2">{label}</span>
      <span className="text-xl font-semibold tracking-[-0.02em]">{children}</span>
      {sub && <span className="text-xs text-ink-3">{sub}</span>}
    </div>
  );
}

function Kpis({ data, inProgress }: { data: CashflowT | undefined; inProgress: boolean }) {
  if (!data) return <Skeleton className="h-[104px] w-full rounded-[var(--radius-lg)]" />;
  // Mobile : grille 2 × 2 + « Investi » sur toute la largeur ; desktop : une rangée de 5.
  const cell = (i: number) =>
    cx(
      i < 4 && 'border-b lg:border-b-0',
      i % 2 === 0 && i < 4 && 'border-r lg:border-r-0',
      i > 0 && 'lg:border-l',
      i === 4 && 'col-span-2 lg:col-span-1',
    );
  return (
    <section aria-label="Indicateurs du mois" className="card grid grid-cols-2 lg:grid-cols-5">
      <Kpi className={cell(0)} label="Revenus" sub={inProgress ? 'Mois en cours' : undefined}>
        <Money value={data.income.amount} decimals={0} />
      </Kpi>
      <Kpi className={cell(1)} label="Dépenses">
        <Money value={data.expenses.amount} decimals={0} />
      </Kpi>
      <Kpi
        className={cell(2)}
        label="Épargné"
        sub={
          data.for_others.amount !== '0.00' ? (
            <>
              {data.for_others.amount.startsWith('-') ? 'Reçu d’autrui ' : 'Après pour autrui '}
              <Money
                value={data.for_others.amount.replace(/^-/, '')}
                decimals={0}
                className="text-ink-2"
              />
            </>
          ) : undefined
        }
      >
        <Money value={data.saved.amount} decimals={0} signed colored />
      </Kpi>
      <Kpi className={cell(3)} label="Taux d’épargne" sub="épargné / revenus">
        <Pct
          value={data.savings_rate_pct}
          signed={false}
          colored={data.savings_rate_pct !== null && data.savings_rate_pct.startsWith('-')}
        />
      </Kpi>
      <Kpi
        className={cell(4)}
        label="Investi"
        sub={
          <>
            Taux d’investissement{' '}
            <Pct value={data.investment_rate_pct} signed={false} className="text-ink-2" />
          </>
        }
      >
        <Money value={data.invested.amount} decimals={0} />
      </Kpi>
    </section>
  );
}

function CategoryBars({ data }: { data: CashflowT }) {
  const rows = data.expenses_by_category;
  if (rows.length === 0) return <EmptyState title="Aucune dépense ce mois-ci" />;
  const max = rows[0]!.value.amount;
  return (
    <ul
      className="flex flex-col gap-2.5"
      aria-label="Dépenses par catégorie, de la plus élevée à la plus faible"
    >
      {rows.map((r, i) => (
        <li
          key={r.key}
          className="grid grid-cols-[minmax(0,172px)_1fr_auto] items-center gap-3 text-sm fade-in"
          style={{ animationDelay: `${i * 15}ms` }}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Swatch color={r.color} />
            <span className="truncate">{r.name}</span>
          </span>
          <span aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-2">
            <span
              className="block h-full rounded-full"
              style={{ width: `${share(r.value.amount, max) * 100}%`, background: r.color }}
            />
          </span>
          <span className="flex items-baseline gap-2 text-right">
            <Money value={r.value.amount} decimals={0} className="font-medium" />
            <Pct value={r.pct} signed={false} className="w-12 text-xs text-ink-3" />
          </span>
        </li>
      ))}
    </ul>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Transactions({ month }: { month: string }) {
  const search = useSearch({ from: '/app/flux' });
  const navigate = useNavigate({ from: '/flux' });
  const qc = useQueryClient();
  const [text, setText] = useState(search.q ?? '');
  const q = useDebounced(text, 250);
  useEffect(() => {
    if ((search.q ?? '') !== q)
      void navigate({ search: (p) => ({ ...p, q: q || undefined }), replace: true });
  }, [q, search.q, navigate]);

  const { from, to } = monthBounds(month);
  const params = { q: search.q, category: search.cat, account: search.acct, from, to };
  const list = useInfiniteQuery({
    queryKey: ['transactions', params],
    queryFn: ({ pageParam }) => api.transactions({ ...params, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: api.categories,
    staleTime: 300_000,
  });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts, staleTime: 300_000 });
  const recat = useMutation({
    mutationFn: ({ id, category }: { id: string; category: string | null }) =>
      api.recategorize(id, category),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['transactions'] });
      void qc.invalidateQueries({ queryKey: ['cashflow'] });
      void qc.invalidateQueries({ queryKey: ['trend'] });
    },
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const selectCls =
    'h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent-line';

  return (
    <Section title="Transactions">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-0 flex-1 basis-56 items-center">
          <span className="sr-only">Rechercher</span>
          <IconSearch className="pointer-events-none absolute left-2.5 text-ink-3" />
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Rechercher un libellé ou un marchand"
            className="h-8 w-full rounded-md border border-line bg-surface pr-2 pl-8 text-sm outline-none placeholder:text-ink-3 focus:border-accent-line"
          />
        </label>
        <select
          aria-label="Filtrer par catégorie"
          className={selectCls}
          value={search.cat ?? ''}
          onChange={(e) =>
            void navigate({
              search: (p) => ({ ...p, cat: e.target.value || undefined }),
              replace: true,
            })
          }
        >
          <option value="">Toutes les catégories</option>
          <CategoryOptions items={categories.data ?? []} />
        </select>
        <select
          aria-label="Filtrer par compte"
          className={selectCls}
          value={search.acct ?? ''}
          onChange={(e) =>
            void navigate({
              search: (p) => ({ ...p, acct: e.target.value || undefined }),
              replace: true,
            })
          }
        >
          <option value="">Tous les comptes</option>
          {(accounts.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.institution ? ` · ${a.institution}` : ''}
            </option>
          ))}
        </select>
      </div>

      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState title="Aucune transaction">Modifiez les filtres ou changez de mois.</EmptyState>
      ) : (
        <ul className="-mx-2">
          {items.map((t) => (
            <TxRow
              key={t.id}
              t={t}
              categories={categories.data ?? []}
              onCategory={(c) => recat.mutate({ id: t.id, category: c })}
            />
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <button
          type="button"
          onClick={() => void list.fetchNextPage()}
          disabled={list.isFetchingNextPage}
          className="mt-4 h-8 rounded-md border border-line px-3 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          {list.isFetchingNextPage ? 'Chargement…' : 'Afficher plus'}
        </button>
      )}
    </Section>
  );
}

function CategoryOptions({ items }: { items: TaxonomyItemT[] }) {
  return (
    <>
      <optgroup label="Dépenses">
        {items
          .filter((c) => c.kind === 'depense')
          .map((c) => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
      </optgroup>
      <optgroup label="Revenus">
        {items
          .filter((c) => c.kind === 'revenu')
          .map((c) => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
      </optgroup>
    </>
  );
}

const TYPE_LABEL: Record<string, string> = {
  virement_interne: 'Virement interne',
  achat: 'Achat',
  vente: 'Vente',
  apport: 'Apport',
  retrait: 'Retrait',
  dividende: 'Dividende',
  interet: 'Intérêts',
  frais: 'Frais',
  remboursement_dette: 'Remboursement',
};

function TxRow({
  t,
  categories,
  onCategory,
}: {
  t: TransactionItemT;
  categories: TaxonomyItemT[];
  onCategory: (c: string | null) => void;
}) {
  const categorizable = t.type === 'depense' || t.type === 'revenu';
  return (
    <li className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-2 hover:bg-surface-2/60 sm:grid-cols-[56px_minmax(0,1fr)_190px_120px]">
      <span className="num text-xs text-ink-3">{formatDay(t.date)}</span>
      <span className="min-w-0">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">
            {t.merchant ?? t.label ?? TYPE_LABEL[t.type] ?? t.type}
          </span>
          {t.subscription_id && <Badge tone="accent">Abonnement</Badge>}
        </span>
        <span className="block truncate text-xs text-ink-3">
          {t.account.name}
          {t.merchant && t.label ? ` · ${t.label}` : ''}
        </span>
      </span>
      <span className="col-start-2 row-start-2 sm:col-start-auto sm:row-start-auto">
        {categorizable ? (
          <label className="flex items-center gap-2">
            <span className="sr-only">Catégorie</span>
            {t.category && <Swatch color={t.category.color} />}
            <select
              value={t.category?.key ?? ''}
              onChange={(e) => onCategory(e.target.value || null)}
              className={cx(
                'h-7 w-full max-w-[170px] truncate rounded-md border border-transparent bg-transparent text-sm text-ink-2 outline-none hover:border-line focus:border-accent-line',
                !t.category && 'text-ink-3',
              )}
            >
              <option value="">Sans catégorie</option>
              <CategoryOptions items={categories} />
            </select>
          </label>
        ) : (
          <span className="text-sm text-ink-3">{TYPE_LABEL[t.type] ?? t.type}</span>
        )}
      </span>
      <span className="col-start-3 row-span-2 row-start-1 text-right text-sm font-medium sm:col-start-auto sm:row-span-1 sm:row-start-auto">
        <Money
          value={t.amount_eur.amount}
          signed
          colored={t.amount_eur.amount.startsWith('-') ? false : true}
        />
        {t.share_pct && (
          <span className="block text-xs font-normal text-ink-3">
            dont <Pct value={t.share_pct} signed={false} decimals={shareDecimals(t.share_pct)} /> à
            vous
          </span>
        )}
      </span>
    </li>
  );
}
