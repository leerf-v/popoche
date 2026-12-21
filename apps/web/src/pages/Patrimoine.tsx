import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Donut } from '../charts/Donut';
import { LineChart } from '../charts/LineChart';
import { REST_FILL, StackedChart, shade, type StackSeries } from '../charts/StackedChart';
import { IconChevron } from '../components/icons';
import { PageHeader, PeriodPicker } from '../components/shell';
import type { SummaryT } from '@popoche/core';
import {
  Delta,
  EmptyState,
  ErrorState,
  InfoTip,
  Money,
  Segmented,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api } from '../lib/api';
import { formatFullDay, formatPct, roundParts } from '../lib/format';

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
  const { range, cls } = useSearch({ from: '/app/' });
  const navigate = useNavigate({ from: '/' });
  const summary = useQuery({ queryKey: ['summary', range], queryFn: () => api.summary(range) });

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
            <PeriodChange summary={summary.data} range={range} />
          </>
        )}
      </section>

      {/* 2. Courbe d'évolution */}
      <Evolution />

      {/* 3. Répartition */}
      <Allocation cls={cls} onDrill={(k) => void navigate({ search: (p) => ({ ...p, cls: k }) })} />
    </div>
  );
}

/**
 * Évolution du patrimoine sur la période, décomposée en ses deux causes :
 * l'argent venu de l'extérieur et ce que les avoirs ont rapporté (D95).
 */
function PeriodChange({ summary, range }: { summary: SummaryT; range: string }) {
  const r = roundParts(summary.change.amount, [summary.net_flows.amount, summary.variation.amount]);
  return (
    <div className="fade-in pb-1 sm:text-right">
      <p className="mb-1 text-sm text-ink-2">Évolution {RANGE_LABEL[range]}</p>
      <p className="text-xl font-semibold tracking-[-0.02em]">
        <Money value={r.total} decimals={0} signed colored />
      </p>
      <dl className="mt-2 grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_auto]">
        <dt className="flex items-center gap-1.5 text-ink-2 sm:justify-end">
          Épargne et apports nets
          <InfoTip label="Épargne et apports nets">
            L’argent venu de l’extérieur, moins celui qui en est sorti : revenus − dépenses, apports
            − retraits. Les virements entre vos comptes et les achats de titres n’en font pas
            partie.
          </InfoTip>
        </dt>
        <dd className="text-right">
          <Money value={r.parts[0]!} decimals={0} signed className="text-ink" />
        </dd>
        <dt className="flex items-center gap-1.5 text-ink-2 sm:justify-end">
          Performance des placements
          <InfoTip label="Performance des placements">
            Ce que vos avoirs ont rapporté : cours, intérêts et dividendes, moins les frais. Le %
            est pondéré dans le temps (TWR) : il ne dépend pas de vos apports et se compare à un
            indice.
          </InfoTip>
        </dt>
        <dd className="text-right">
          <Delta amount={r.parts[1]!} pct={summary.variation_pct} decimals={0} />
        </dd>
      </dl>
    </div>
  );
}

function Evolution() {
  const { metric = 'net', cls, view, unit } = useSearch({ from: '/app/' });
  const navigate = useNavigate({ from: '/' });
  const detail = view === 'detail';
  const set = (patch: Record<string, string | undefined>) =>
    void navigate({ search: (p) => ({ ...p, ...patch }), replace: true });

  return (
    <section className="card p-4 sm:p-6" aria-label="Évolution du patrimoine">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-h-8 items-center gap-1 text-lg font-semibold tracking-[-0.015em]">
          {detail && cls ? (
            <nav aria-label="Niveau affiché" className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void navigate({ search: (p) => ({ ...p, cls: undefined }) })}
                className="text-ink-3 transition-colors hover:text-ink"
              >
                Évolution
              </button>
              <IconChevron width={16} height={16} className="text-ink-3" />
              <ClassName cls={cls} />
            </nav>
          ) : (
            <h2>Évolution</h2>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {detail ? (
            <Segmented
              size="sm"
              label="Unité"
              value={unit === 'pct' ? 'pct' : 'eur'}
              onChange={(u) => set({ unit: u === 'pct' ? 'pct' : undefined })}
              options={[
                { value: 'eur', label: '€', title: 'Montants empilés' },
                { value: 'pct', label: '%', title: 'Part du patrimoine (actifs)' },
              ]}
            />
          ) : (
            <Segmented
              size="sm"
              label="Série affichée"
              value={metric}
              onChange={(m) => set({ metric: m === 'net' ? undefined : m })}
              options={[
                { value: 'net', label: 'Net' },
                { value: 'brut', label: 'Brut' },
              ]}
            />
          )}
          <Segmented
            size="sm"
            label="Vue"
            value={detail ? 'detail' : 'total'}
            onChange={(v) => set({ view: v === 'detail' ? 'detail' : undefined })}
            options={[
              { value: 'total', label: 'Total' },
              { value: 'detail', label: 'Détail' },
            ]}
          />
        </div>
      </header>
      {detail ? <Breakdown /> : <TotalCurve />}
    </section>
  );
}

function ClassName({ cls }: { cls: string }) {
  const q = useQuery({
    queryKey: ['allocation', cls],
    queryFn: () => api.allocation(cls),
  });
  return <span>{q.data?.class?.name ?? '…'}</span>;
}

function TotalCurve() {
  const { range, metric = 'net' } = useSearch({ from: '/app/' });
  const history = useQuery({
    queryKey: ['history', range, metric],
    queryFn: () => api.history(range, metric),
  });
  if (history.isError)
    return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  if (!history.data) return <Skeleton className="h-[300px] w-full" />;
  if (history.data.points.length < 2)
    return (
      <EmptyState title="Pas encore d’historique">
        Les sous-sous arrivent : importez des mouvements pour voir la courbe se dessiner.
      </EmptyState>
    );
  const contributed = history.data.points.every((p) => p.contributed !== null);
  return (
    <>
      <LineChart
        points={history.data.points}
        startValue={history.data.start_value}
        granularity={history.data.granularity}
        height={300}
        label={`Évolution du patrimoine ${metric === 'net' ? 'net' : 'brut'}`}
        animateKey={`${range}-${metric}`}
      />
      {contributed && (
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-3">
          <span className="inline-flex items-center gap-2">
            <svg width="16" height="2" aria-hidden>
              <line x1="0" x2="16" y1="1" y2="1" stroke="var(--chart-line)" strokeWidth="2" />
            </svg>
            Patrimoine {metric === 'net' ? 'net' : 'brut'}
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="16" height="2" aria-hidden>
              <line
                x1="0"
                x2="16"
                y1="1"
                y2="1"
                stroke="var(--text-3)"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
            </svg>
            Capital apporté · l’écart est la performance des placements
          </span>
        </p>
      )}
    </>
  );
}

function Breakdown() {
  const { range, cls, unit } = useSearch({ from: '/app/' });
  const navigate = useNavigate({ from: '/' });
  const q = useQuery({
    queryKey: ['history-breakdown', range, cls ?? null],
    queryFn: () => api.historyBreakdown(range, cls),
    placeholderData: (prev) => prev,
  });
  const [active, setActive] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const data = q.data;
  const eur = unit !== 'pct';
  // En € au niveau d'une classe : ses lignes seules (progression) ; en % : avec le reste du
  // patrimoine (part de chaque ligne dans le total).
  const shown = useMemo(
    () =>
      data
        ? data.series.map((s, i) => ({ s, i })).filter(({ s }) => !(eur && s.kind === 'rest'))
        : [],
    [data, eur],
  );
  const points = useMemo(
    () =>
      data?.points.map((p) => ({
        ...p,
        values: shown.map(({ i }) => p.values[i]!),
        pcts: shown.map(({ i }) => p.pcts[i]!),
      })) ?? [],
    [data, shown],
  );
  const series: StackSeries[] = useMemo(() => {
    if (!data) return [];
    let line = 0;
    return shown.map(({ s }) => ({
      key: s.key,
      name: s.name,
      fill:
        s.kind === 'rest'
          ? REST_FILL
          : s.kind === 'other'
            ? shade(s.color, 7)
            : s.kind === 'line'
              ? shade(s.color, line++)
              : s.color,
      clickable: s.kind === 'class',
    }));
  }, [data, shown]);

  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!data) return <Skeleton className="h-[300px] w-full" />;
  if (data.points.length < 2 || data.series.length === 0)
    return (
      <EmptyState title="Pas encore d’historique">
        Importez des mouvements pour voir la composition du patrimoine évoluer.
      </EmptyState>
    );

  const drill = (key: string) => {
    setHighlight(null);
    setActive(null);
    void navigate({ search: (p) => ({ ...p, cls: key }) });
  };
  const point = points[active ?? points.length - 1]!;
  const stale = q.isPlaceholderData;

  return (
    <div className={cx('transition-opacity duration-150', stale && 'opacity-60')}>
      <StackedChart
        series={series}
        points={points}
        unit={eur ? 'eur' : 'pct'}
        height={300}
        label={
          data.class
            ? `Évolution des lignes ${data.class.name} dans le patrimoine`
            : 'Évolution du patrimoine par classe'
        }
        animateKey={`${range}-${cls ?? 'root'}-${unit ?? 'eur'}`}
        active={active}
        onActive={setActive}
        highlight={highlight}
        onHighlight={setHighlight}
        onSelect={drill}
      />
      <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-line pt-3">
        <p className="text-xs text-ink-3">
          {active === null ? 'Aujourd’hui' : `Au ${formatFullDay(point.t)}`} · actifs hors dettes
        </p>
        <p className="flex gap-3 text-xs text-ink-3">
          {data.class && point.class_total !== null && (
            <span>
              {data.class.name}{' '}
              <Money value={point.class_total} decimals={0} className="text-ink" />
            </span>
          )}
          <span>
            Patrimoine <Money value={point.total} decimals={0} className="text-ink" />
          </span>
        </p>
      </div>
      <ul
        aria-label="Légende"
        className="mt-1 grid grid-cols-1 gap-x-6 md:grid-cols-2 2xl:grid-cols-3"
      >
        {shown.map(({ s }, i) => {
          const sv = series[i]!;
          const content = (
            <>
              <Swatch color={sv.fill} className="size-3" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{s.name}</span>
                {s.sublabel && (
                  <span className="block truncate text-xs text-ink-3">{s.sublabel}</span>
                )}
              </span>
              <span className="flex flex-col items-end">
                <Money value={point.values[i]!} decimals={0} className="text-sm" />
                <span className="num text-xs text-ink-3">
                  {formatPct(point.pcts[i]!, { signed: false, decimals: 1 })}
                </span>
              </span>
              {sv.clickable && <IconChevron width={14} height={14} className="text-ink-3" />}
            </>
          );
          const rowCls = cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors duration-150',
            highlight === s.key && 'bg-surface-2',
            highlight !== null && highlight !== s.key && 'opacity-60',
          );
          return (
            <li
              key={s.key}
              onPointerEnter={() => setHighlight(s.key)}
              onPointerLeave={() => setHighlight(null)}
            >
              {sv.clickable ? (
                <button
                  type="button"
                  className={cx(rowCls, 'hover:bg-surface-2')}
                  onClick={() => drill(s.key)}
                  onFocus={() => setHighlight(s.key)}
                  onBlur={() => setHighlight(null)}
                >
                  {content}
                </button>
              ) : (
                <div className={rowCls}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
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
  const data = useMemo(() => {
    if (!q.data || !cls) return q.data;
    // Lignes d'une classe : mêmes nuances que l'évolution détaillée.
    const tint = new Map(q.data.items.map((it, i) => [it.key, shade(it.color, i)]));
    const paint = <T extends { key: string; color: string }>(it: T): T => ({
      ...it,
      color: tint.get(it.key) ?? shade(it.color, 7),
    });
    return { ...q.data, items: q.data.items.map(paint), donut: q.data.donut.map(paint) };
  }, [q.data, cls]);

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
        <div className="grid items-center gap-6 md:grid-cols-[260px_minmax(0,1fr)] md:gap-10">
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
