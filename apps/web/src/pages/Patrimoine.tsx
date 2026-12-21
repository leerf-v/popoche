import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Donut } from '../charts/Donut';
import {
  EvolutionChart,
  REST_FILL,
  shade,
  type StackData,
  type StackSeries,
} from '../charts/EvolutionChart';
import { IconChevron } from '../components/icons';
import { PageHeader, PeriodPicker } from '../components/shell';
import type { SummaryT } from '@popoche/core';
import {
  EmptyState,
  ErrorState,
  Hint,
  Money,
  Pct,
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
      <Allocation
        cls={cls}
        onDrill={(k) => void navigate({ search: (p) => ({ ...p, cls: k }), resetScroll: false })}
      />
    </div>
  );
}

/**
 * Évolution du patrimoine sur la période, puis ses deux causes en plus discret (D95, D96) :
 * l'épargne (argent venu de l'extérieur) et le rendement (ce que les avoirs ont rapporté).
 */
function PeriodChange({ summary, range }: { summary: SummaryT; range: string }) {
  const r = roundParts(summary.change.amount, [summary.net_flows.amount, summary.variation.amount]);
  return (
    <div className="fade-in pb-1 sm:text-right">
      <p className="mb-1 text-sm text-ink-2">Évolution {RANGE_LABEL[range]}</p>
      <p className="text-xl font-semibold tracking-[-0.02em]">
        <Money value={r.total} decimals={0} signed colored />
      </p>
      <div className="mt-2 inline-grid grid-cols-[auto_auto_auto] items-baseline gap-x-3 gap-y-0.5 text-[0.8125rem] text-ink-3">
        <Hint
          className="col-span-3 grid grid-cols-subgrid"
          tip={
            <>
              Argent entré moins argent sorti : revenus − dépenses, apports − retraits. Les
              virements entre vos comptes n’en font pas partie.
            </>
          }
        >
          <span className="text-left">Épargne</span>
          <span />
          <Money value={r.parts[0]!} decimals={0} signed className="text-right text-ink-2" />
        </Hint>
        <Hint
          className="col-span-3 grid grid-cols-subgrid"
          tip={
            <>
              Ce que vos avoirs ont rapporté : cours, intérêts, dividendes, moins les frais. Le %
              est pondéré dans le temps (TWR), comparable à un indice.
            </>
          }
        >
          <span className="text-left">Rendement</span>
          <Pct value={summary.variation_pct} colored className="text-right text-[0.92em]" />
          <Money value={r.parts[1]!} decimals={0} signed colored className="text-right" />
        </Hint>
      </div>
    </div>
  );
}

function Evolution() {
  const { range, metric = 'net', cls, view, unit } = useSearch({ from: '/app/' });
  const navigate = useNavigate({ from: '/' });
  const detail = view === 'detail';
  const eur = unit !== 'pct';
  const set = (patch: Record<string, string | undefined>) =>
    void navigate({ search: (p) => ({ ...p, ...patch }), replace: true, resetScroll: false });

  const history = useQuery({
    queryKey: ['history', range, metric],
    queryFn: () => api.history(range, metric),
    // Garde la courbe affichée pendant le chargement : pas de démontage, pas de saut de hauteur.
    placeholderData: (prev) => prev,
  });
  // Chargé d'avance : la vue Détail se dessine sans attente sur la courbe existante.
  const breakdown = useQuery({
    queryKey: ['history-breakdown', range, cls ?? null],
    queryFn: () => api.historyBreakdown(range, cls),
    placeholderData: (prev) => prev,
  });
  const [active, setActive] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  const data = breakdown.data;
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
  const stackReady = detail && !!data && points.length >= 2 && series.length > 0;
  const stack: StackData | null = useMemo(
    () =>
      stackReady
        ? {
            series,
            points,
            unit: eur ? 'eur' : 'pct',
            withLine: eur && !cls,
            // Sans l'unité : € ↔ % fait glisser les bandes au lieu de les redessiner.
            key: `${range}-${cls ?? 'root'}`,
          }
        : null,
    [stackReady, series, points, eur, cls, range],
  );

  const drill = (key: string) => {
    setHighlight(null);
    setActive(null);
    void navigate({ search: (p) => ({ ...p, cls: key }), resetScroll: false });
  };

  let body;
  if (history.isError)
    body = <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  else if (!history.data) body = <Skeleton className="h-[300px] w-full" />;
  else if (history.data.points.length < 2)
    body = (
      <EmptyState title="Pas encore d’historique">
        Les sous-sous arrivent : importez des mouvements pour voir la courbe se dessiner.
      </EmptyState>
    );
  else
    body = (
      <EvolutionChart
        line={{
          points: history.data.points,
          startValue: history.data.start_value,
          granularity: history.data.granularity,
        }}
        stack={stack}
        height={300}
        label={
          detail
            ? data?.class
              ? `Évolution des lignes ${data.class.name} dans le patrimoine`
              : 'Évolution du patrimoine par classe'
            : `Évolution du patrimoine ${metric === 'net' ? 'net' : 'brut'}`
        }
        lineKey={`${history.data.range}-${history.data.metric}`}
        active={active}
        onActive={setActive}
        highlight={highlight}
        onHighlight={setHighlight}
        onSelect={drill}
      />
    );

  const withContrib = !!history.data?.points.every((p) => p.contributed !== null);

  return (
    <section className="card p-4 sm:p-6" aria-label="Évolution du patrimoine">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-h-8 items-center gap-1 text-lg font-semibold tracking-[-0.015em]">
          {detail && cls ? (
            <nav aria-label="Niveau affiché" className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  void navigate({ search: (p) => ({ ...p, cls: undefined }), resetScroll: false })
                }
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
              value={eur ? 'eur' : 'pct'}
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
            onChange={(v) => {
              setActive(null);
              setHighlight(null);
              set({ view: v === 'detail' ? 'detail' : undefined });
            }}
            options={[
              { value: 'total', label: 'Total' },
              { value: 'detail', label: 'Détail' },
            ]}
          />
        </div>
      </header>
      <div
        className={cx(
          // Sur mobile, le graphe va d'un bord à l'autre de la carte.
          '-mx-4 transition-opacity duration-150 sm:mx-0',
          detail && breakdown.isPlaceholderData && 'opacity-60',
        )}
      >
        {body}
      </div>
      {detail && breakdown.isError && (
        <ErrorState error={breakdown.error} onRetry={() => void breakdown.refetch()} />
      )}
      {detail && stack && data ? (
        <BreakdownLegend
          names={shown.map(({ s }) => s)}
          series={series}
          point={points[active ?? points.length - 1]!}
          className={data.class?.name ?? null}
          active={active}
          highlight={highlight}
          onHighlight={setHighlight}
          onDrill={drill}
        />
      ) : (
        !detail &&
        withContrib && (
          <p className="mt-3 flex gap-x-5 text-xs text-ink-3">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-3 rounded-full bg-[var(--chart-line)]" />
              Patrimoine
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-3 rounded-full bg-[var(--text-3)] opacity-60" />
              Sans rendement
            </span>
          </p>
        )
      )}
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

function BreakdownLegend({
  names,
  series,
  point,
  className,
  active,
  highlight,
  onHighlight,
  onDrill,
}: {
  names: { key: string; name: string; sublabel: string | null }[];
  series: StackSeries[];
  point: { t: string; total: string; class_total: string | null; values: string[]; pcts: string[] };
  className: string | null;
  active: number | null;
  highlight: string | null;
  onHighlight: (k: string | null) => void;
  onDrill: (k: string) => void;
}) {
  return (
    <div className="fade-in">
      <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-line pt-3">
        <p className="text-xs text-ink-3">
          {active === null ? 'Aujourd’hui' : `Au ${formatFullDay(point.t)}`} · actifs hors dettes
        </p>
        <p className="flex gap-3 text-xs text-ink-3">
          {className && point.class_total !== null && (
            <span>
              {className} <Money value={point.class_total} decimals={0} className="text-ink" />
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
        {names.map((s, i) => {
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
              onPointerEnter={() => onHighlight(s.key)}
              onPointerLeave={() => onHighlight(null)}
            >
              {sv.clickable ? (
                <button
                  type="button"
                  className={cx(rowCls, 'hover:bg-surface-2')}
                  onClick={() => onDrill(s.key)}
                  onFocus={() => onHighlight(s.key)}
                  onBlur={() => onHighlight(null)}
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
