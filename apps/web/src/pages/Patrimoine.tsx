import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { Donut } from '../charts/Donut';
import { LineChart } from '../charts/LineChart';
import { IconChevron } from '../components/icons';
import { PageHeader, PeriodPicker } from '../components/shell';
import {
  Delta,
  EmptyState,
  ErrorState,
  Money,
  Segmented,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api } from '../lib/api';
import { formatFullDay, formatPct } from '../lib/format';

const RANGE_LABEL: Record<string, string> = {
  '1J': 'sur 24 h',
  '7J': 'sur 7 jours',
  '1M': 'sur 1 mois',
  '3M': 'sur 3 mois',
  '6M': 'sur 6 mois',
  YTD: 'depuis le 1er janvier',
  '1A': 'sur 1 an',
  TOUT: 'depuis le début',
};

export function PatrimoinePage() {
  const { range, metric = 'net', cls } = useSearch({ from: '/app/' });
  const navigate = useNavigate({ from: '/' });
  const summary = useQuery({ queryKey: ['summary', range], queryFn: () => api.summary(range) });
  const history = useQuery({
    queryKey: ['history', range, metric],
    queryFn: () => api.history(range, metric),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Patrimoine">
        <PeriodPicker />
      </PageHeader>

      {/* 1. Chiffre héros */}
      <section
        aria-label="Patrimoine net"
        className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4"
      >
        {summary.isError ? (
          <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
        ) : !summary.data ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-12 w-72" />
            <Skeleton className="h-4 w-56" />
          </div>
        ) : (
          <>
            <div className="fade-in">
              <p className="mb-1 text-sm text-ink-2">Patrimoine net</p>
              <p className="num text-display leading-[var(--leading-tight)] font-semibold tracking-[var(--tracking-hero)]">
                <Money value={summary.data.net.amount} decimals={0} />
              </p>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
                <span>
                  Brut <Money value={summary.data.gross.amount} decimals={0} className="text-ink" />
                </span>
                <span aria-hidden className="text-ink-3">
                  ·
                </span>
                <span>
                  Dettes{' '}
                  <Money value={summary.data.debts.amount} decimals={0} className="text-ink" />
                </span>
              </p>
            </div>
            <div className="fade-in pb-1 text-left sm:text-right">
              <p className="mb-1 text-sm text-ink-2">Variation {RANGE_LABEL[range]}</p>
              <Delta
                amount={summary.data.variation.amount}
                pct={summary.data.variation_pct}
                decimals={0}
                className="text-xl font-semibold tracking-[-0.02em]"
              />
              <p className="mt-1 text-xs text-ink-3">
                {summary.data.start_date
                  ? `Hors apports et retraits, depuis le ${formatFullDay(summary.data.start_date)}`
                  : 'Hors apports et retraits'}
              </p>
            </div>
          </>
        )}
      </section>

      {/* 2. Courbe d'évolution */}
      <section className="card p-4 sm:p-6" aria-label="Évolution du patrimoine">
        <header className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-[-0.015em]">Évolution</h2>
          <Segmented
            size="sm"
            label="Série affichée"
            value={metric}
            onChange={(m) =>
              void navigate({
                search: (p) => ({ ...p, metric: m === 'net' ? undefined : m }),
                replace: true,
              })
            }
            options={[
              { value: 'net', label: 'Net' },
              { value: 'brut', label: 'Brut' },
            ]}
          />
        </header>
        {history.isError ? (
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        ) : !history.data ? (
          <Skeleton className="h-[300px] w-full" />
        ) : history.data.points.length < 2 ? (
          <EmptyState title="Pas encore d’historique">
            Les sous-sous arrivent : importez des mouvements pour voir la courbe se dessiner.
          </EmptyState>
        ) : (
          <LineChart
            points={history.data.points}
            startValue={history.data.start_value}
            granularity={history.data.granularity}
            height={300}
            label={`Évolution du patrimoine ${metric === 'net' ? 'net' : 'brut'}`}
            animateKey={`${range}-${metric}`}
          />
        )}
      </section>

      {/* 3. Répartition */}
      <Allocation cls={cls} onDrill={(k) => void navigate({ search: (p) => ({ ...p, cls: k }) })} />
    </div>
  );
}

function Allocation({
  cls,
  onDrill,
}: {
  cls: string | undefined;
  onDrill: (cls: string | undefined) => void;
}) {
  const q = useQuery({ queryKey: ['allocation', cls ?? null], queryFn: () => api.allocation(cls) });
  const [highlight, setHighlight] = useState<string | null>(null);
  const data = q.data;

  return (
    <section className="card p-4 sm:p-6" aria-label="Répartition">
      <header className="mb-4 flex min-h-8 items-center justify-between gap-3">
        <nav
          aria-label="Fil d’Ariane"
          className="flex items-center gap-1 text-lg font-semibold tracking-[-0.015em]"
        >
          {cls ? (
            <>
              <button
                type="button"
                onClick={() => onDrill(undefined)}
                className="text-ink-3 transition-colors hover:text-ink"
              >
                Tout
              </button>
              <IconChevron width={16} height={16} className="text-ink-3" />
              <span>{data?.class?.name ?? '…'}</span>
            </>
          ) : (
            <span>Répartition</span>
          )}
        </nav>
        <span className="text-xs text-ink-3">
          {cls ? 'Part de la classe' : 'Part des actifs, hors dettes'}
        </span>
      </header>
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !data ? (
        <div className="grid items-center gap-8 md:grid-cols-[260px_1fr]">
          <Skeleton className="mx-auto size-[240px] rounded-full" />
          <div className="flex flex-col gap-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState title="Rien dans la popoche pour l’instant">
          Ajoutez des comptes et des mouvements via l’API d’ingestion.
        </EmptyState>
      ) : (
        <div className="grid items-center gap-6 md:grid-cols-[260px_1fr] md:gap-10">
          <div className="mx-auto">
            <Donut
              items={data.donut}
              total={data.total.amount}
              totalLabel={cls ? (data.class?.name ?? '') : 'Total des actifs'}
              size={240}
              onSelect={cls ? undefined : (k) => onDrill(k)}
              highlight={highlight}
              onHighlight={setHighlight}
              animateKey={cls ?? 'root'}
            />
          </div>
          <ul className="flex flex-col" aria-label="Légende">
            {data.items.map((item) => {
              const content = (
                <>
                  <Swatch color={item.color} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    {item.sublabel && (
                      <span className="block truncate text-xs text-ink-3">{item.sublabel}</span>
                    )}
                  </span>
                  <Money value={item.value.amount} decimals={0} className="text-sm" />
                  <span className="num w-16 text-right text-sm text-ink-2">
                    {formatPct(item.pct, { signed: false })}
                  </span>
                  {!cls && <IconChevron width={14} height={14} className="text-ink-3" />}
                </>
              );
              const cls2 = cx(
                'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors duration-150',
                highlight === item.key && 'bg-surface-2',
              );
              return (
                <li
                  key={item.key}
                  onPointerEnter={() => setHighlight(item.key)}
                  onPointerLeave={() => setHighlight(null)}
                  className="border-b border-line last:border-0"
                >
                  {cls ? (
                    <div className={cls2}>{content}</div>
                  ) : (
                    <button
                      type="button"
                      className={cx(cls2, 'hover:bg-surface-2')}
                      onClick={() => onDrill(item.key)}
                      onFocus={() => setHighlight(item.key)}
                      onBlur={() => setHighlight(null)}
                    >
                      {content}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
