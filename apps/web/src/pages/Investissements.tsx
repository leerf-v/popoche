import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState, type ReactNode } from 'react';
import { D, type PositionClassT, type PositionLineT, type PositionsT } from '@popoche/core';
import { DivergingBars } from '../charts/DivergingBars';
import { IconArrowDown, IconArrowUp, IconChevron } from '../components/icons';
import { PageHeader, PeriodPicker } from '../components/shell';
import {
  Delta,
  EmptyState,
  ErrorState,
  InfoTip,
  Money,
  Pct,
  Segmented,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api } from '../lib/api';
import { formatQuantity, share, shareDecimals } from '../lib/format';

type Metrics = PositionsT['total'];
type SortKey = 'name' | 'value' | 'gain' | 'variation' | 'allocation' | 'unit_cost';
type Sort = { key: SortKey; dir: 'asc' | 'desc' };

const GAIN_TIP =
  '« Le joueur » : ce que vous avez gagné ou perdu sur la ligne par rapport à votre prix de revient (PRU, frais inclus), quelle que soit la période.';
const VAR_TIP =
  '« Le jeu » : comment la ligne a évolué sur la période choisie, indépendamment de vos apports, achats et ventes (rendement pondéré dans le temps).';

const PRU_TIP =
  'Prix de revient unitaire : ce que vous a coûté en moyenne chaque unité détenue, frais inclus. Sous le PRU, la quantité détenue (votre part).';

/** Petits prix (crypto, fractions) : plus de décimales pour rester lisibles. */
const unitDecimals = (v: string) => (new D(v).abs().lt(10) ? 4 : 2);
const formatQty = (q: string | null) => (q === null ? '' : formatQuantity(q));

const sub = (l: PositionLineT) => [l.institution, l.envelope].filter(Boolean).join(' · ');

function metricValue(m: Metrics & { name?: string }, key: SortKey): string | null {
  switch (key) {
    case 'name':
      return null;
    case 'value':
      return m.value.amount;
    case 'gain':
      return m.gain.amount;
    case 'variation':
      return m.variation.amount;
    case 'allocation':
      return m.allocation_pct;
    case 'unit_cost':
      return 'unit_cost' in m ? ((m as PositionLineT).unit_cost?.amount ?? null) : null;
  }
}

/** Tri de présentation au sein d'un niveau (les valeurs viennent telles quelles de l'API). */
function sortRows<T extends Metrics & { name: string }>(rows: T[], sort: Sort): T[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === 'name') return dir * a.name.localeCompare(b.name, 'fr');
    const va = metricValue(a, sort.key);
    const vb = metricValue(b, sort.key);
    if (va === null) return 1;
    if (vb === null) return -1;
    return dir * new D(va).comparedTo(vb);
  });
}

const RANGE_SHORT: Record<string, string> = {
  '1J': '1J',
  '7J': '7J',
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  YTD: 'YTD',
  '1A': '1A',
  TOUT: 'tout',
};

export function InvestissementsPage() {
  const {
    range,
    view = 'tableau',
    cmp = 'variation',
    m = 'variation',
  } = useSearch({ from: '/app/investissements' });
  const navigate = useNavigate({ from: '/investissements' });
  const q = useQuery({ queryKey: ['positions', range], queryFn: () => api.positions(range) });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Investissements">
        <Segmented
          label="Vue"
          value={view}
          onChange={(v) =>
            void navigate({
              search: (p) => ({ ...p, view: v === 'tableau' ? undefined : v }),
              replace: true,
              resetScroll: false,
            })
          }
          options={[
            { value: 'tableau', label: 'Tableau' },
            { value: 'comparer', label: 'Comparer' },
          ]}
        />
        <PeriodPicker />
      </PageHeader>

      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <div className="card flex flex-col gap-3 p-6">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      ) : q.data.classes.length === 0 ? (
        <div className="card">
          <EmptyState title="Aucune ligne">
            Les positions apparaîtront après l’ingestion de comptes et de mouvements.
          </EmptyState>
        </div>
      ) : view === 'comparer' ? (
        <Compare
          data={q.data}
          metric={cmp}
          onMetric={(c) =>
            void navigate({
              search: (p) => ({ ...p, cmp: c === 'variation' ? undefined : c }),
              replace: true,
              resetScroll: false,
            })
          }
          range={range}
        />
      ) : (
        <>
          <div className="hidden md:block">
            <TreeTable data={q.data} range={range} />
          </div>
          <div className="md:hidden">
            <MobileCards
              data={q.data}
              metric={m}
              onMetric={(x) =>
                void navigate({
                  search: (p) => ({ ...p, m: x === 'variation' ? undefined : x }),
                  replace: true,
                  resetScroll: false,
                })
              }
              range={range}
            />
          </div>
        </>
      )}
    </div>
  );
}

function HeaderCell({
  label,
  k,
  sort,
  onSort,
  tip,
  align = 'right',
  className,
}: {
  label: ReactNode;
  k: SortKey;
  sort: Sort;
  onSort: (k: SortKey) => void;
  tip?: string;
  align?: 'left' | 'right';
  className?: string;
}) {
  const active = sort.key === k;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cx(
        'px-3 py-3 font-medium',
        align === 'right' ? 'text-right' : 'text-left',
        className,
      )}
    >
      <span
        className={cx('inline-flex items-center gap-1.5', align === 'right' && 'flex-row-reverse')}
      >
        <button
          type="button"
          onClick={() => onSort(k)}
          className={cx(
            'inline-flex items-center gap-1 text-xs tracking-wide uppercase transition-colors',
            active ? 'text-ink' : 'text-ink-3 hover:text-ink-2',
          )}
        >
          {label}
          <span className={cx('inline-flex w-3', !active && 'opacity-0')}>
            {sort.dir === 'asc' ? <IconArrowUp /> : <IconArrowDown />}
          </span>
        </button>
        {tip && <InfoTip label={String(label)}>{tip}</InfoTip>}
      </span>
    </th>
  );
}

/** Ligne détenue en partie : « 50 % de 1 234 € » sous ma part. */
function ShareNote({ line }: { line: PositionLineT }) {
  if (line.share_pct === '100.00') return null;
  return (
    <span className="block text-xs whitespace-nowrap text-ink-3">
      <Pct value={line.share_pct} signed={false} decimals={shareDecimals(line.share_pct)} /> de{' '}
      <Money value={line.total_value.amount} />
    </span>
  );
}

function MetricCells({
  m,
  maxAlloc,
  strong = false,
  line,
}: {
  m: Metrics;
  maxAlloc: string;
  strong?: boolean;
  line?: PositionLineT;
}) {
  return (
    <>
      <td className={cx('px-3 py-2.5 text-right', strong && 'font-semibold')}>
        <Money value={m.value.amount} />
        {line && <ShareNote line={line} />}
      </td>
      <td className="px-3 py-2.5 text-right">
        <Delta amount={m.gain.amount} pct={m.gain_pct} className="justify-end" />
      </td>
      <td className="px-3 py-2.5 text-right">
        <Delta amount={m.variation.amount} pct={m.variation_pct} className="justify-end" />
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center justify-end gap-2">
          <span className="num w-14 text-right text-ink-2">
            <Pct value={m.allocation_pct} signed={false} />
          </span>
          <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
            <span
              className="block h-full rounded-full bg-ink-3"
              style={{ width: `${share(m.allocation_pct ?? '0', maxAlloc) * 100}%` }}
            />
          </span>
        </div>
      </td>
      <td className="px-3 py-2.5 pr-6 text-right text-ink-2">
        {line?.unit_cost ? (
          <>
            <Money value={line.unit_cost.amount} decimals={unitDecimals(line.unit_cost.amount)} />
            <span className="block text-xs whitespace-nowrap text-ink-3">
              × {formatQty(line.quantity)}
            </span>
          </>
        ) : (
          <span className="text-ink-3">—</span>
        )}
      </td>
    </>
  );
}

function TreeTable({ data, range }: { data: PositionsT; range: string }) {
  const [sort, setSort] = useState<Sort>({ key: 'value', dir: 'desc' });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const onSort = (k: SortKey) =>
    setSort((s) =>
      s.key === k
        ? { key: k, dir: s.dir === 'desc' ? 'asc' : 'desc' }
        : { key: k, dir: k === 'name' ? 'asc' : 'desc' },
    );
  const classes = useMemo(() => sortRows(data.classes, sort), [data.classes, sort]);
  const toggle = (k: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="card">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Positions : global, classes d’actifs et lignes, triables par colonne.
        </caption>
        <thead className="sticky top-14 z-10 bg-surface/95 backdrop-blur-sm">
          <tr className="border-b border-line">
            <HeaderCell
              label="Nom"
              k="name"
              sort={sort}
              onSort={onSort}
              align="left"
              className="pl-6"
            />
            <HeaderCell label="Valeur" k="value" sort={sort} onSort={onSort} />
            <HeaderCell label="+/− value" k="gain" sort={sort} onSort={onSort} tip={GAIN_TIP} />
            <HeaderCell
              label={`Variation ${RANGE_SHORT[range]}`}
              k="variation"
              sort={sort}
              onSort={onSort}
              tip={VAR_TIP}
            />
            <HeaderCell label="Répartition" k="allocation" sort={sort} onSort={onSort} />
            <HeaderCell
              label="PRU"
              k="unit_cost"
              sort={sort}
              onSort={onSort}
              tip={PRU_TIP}
              className="pr-6"
            />
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-line bg-surface-2/60">
            <th scope="row" className="py-3 pr-3 pl-6 text-left font-semibold">
              Global
            </th>
            <MetricCells m={data.total} maxAlloc="100" strong />
          </tr>
          {classes.map((c) => {
            const open = !collapsed.has(c.key);
            const lines = sortRows(c.lines, sort);
            const maxLine = lines.reduce(
              (mx, l) => (new D(l.allocation_pct ?? '0').gt(mx) ? (l.allocation_pct ?? '0') : mx),
              '0',
            );
            return (
              <ClassRows
                key={c.key}
                c={c}
                open={open}
                onToggle={() => toggle(c.key)}
                lines={lines}
                maxLine={maxLine}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ClassRows({
  c,
  open,
  onToggle,
  lines,
  maxLine,
}: {
  c: PositionClassT;
  open: boolean;
  onToggle: () => void;
  lines: PositionLineT[];
  maxLine: string;
}) {
  return (
    <>
      <tr className="border-b border-line">
        <th scope="row" className="py-2.5 pr-3 pl-3 text-left font-semibold">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex items-center gap-2"
          >
            <IconChevron
              width={14}
              height={14}
              className={cx('text-ink-3 transition-transform duration-150', open && 'rotate-90')}
            />
            <Swatch color={c.color} />
            {c.name}
            <span className="text-xs font-normal text-ink-3">{c.lines.length}</span>
          </button>
        </th>
        <MetricCells m={c} maxAlloc="100" strong />
      </tr>
      {open &&
        lines.map((l) => (
          <tr
            key={l.id}
            className="border-b border-line transition-colors duration-150 last:border-0 hover:bg-surface-2/60"
          >
            <th scope="row" className="py-2.5 pr-3 pl-14 text-left font-normal">
              <span className="block max-w-[240px] truncate font-medium">{l.name}</span>
              {sub(l) && (
                <span className="block max-w-[240px] truncate text-xs text-ink-3">{sub(l)}</span>
              )}
            </th>
            <MetricCells m={l} maxAlloc={maxLine} line={l} />
          </tr>
        ))}
    </>
  );
}

function MobileCards({
  data,
  metric,
  onMetric,
  range,
}: {
  data: PositionsT;
  metric: 'gain' | 'variation' | 'repartition';
  onMetric: (m: 'gain' | 'variation' | 'repartition') => void;
  range: string;
}) {
  const show = (m: Metrics) =>
    metric === 'gain' ? (
      <Delta amount={m.gain.amount} pct={m.gain_pct} />
    ) : metric === 'variation' ? (
      <Delta amount={m.variation.amount} pct={m.variation_pct} />
    ) : (
      <Pct value={m.allocation_pct} signed={false} />
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Segmented
          size="sm"
          label="Métrique affichée"
          value={metric}
          onChange={onMetric}
          options={[
            { value: 'gain', label: '+/− value' },
            { value: 'variation', label: `Variation ${RANGE_SHORT[range]}` },
            { value: 'repartition', label: 'Répartition' },
          ]}
        />
        <InfoTip label="Métriques">{metric === 'gain' ? GAIN_TIP : VAR_TIP}</InfoTip>
      </div>
      <div className="card flex items-center justify-between px-4 py-3">
        <span className="font-semibold">Global</span>
        <span className="flex flex-col items-end text-sm">
          <Money value={data.total.value.amount} className="font-semibold" />
          {show(data.total)}
        </span>
      </div>
      {data.classes.map((c) => (
        <section key={c.key} className="card" aria-label={c.name}>
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="flex items-center gap-2 font-semibold">
              <Swatch color={c.color} />
              {c.name}
            </span>
            <span className="flex flex-col items-end text-sm">
              <Money value={c.value.amount} className="font-semibold" />
              {show(c)}
            </span>
          </header>
          <ul>
            {c.lines.map((l) => (
              <li
                key={l.id}
                className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 last:border-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{l.name}</span>
                  <span className="block truncate text-xs text-ink-3">{sub(l)}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-sm">
                  <Money value={l.value.amount} />
                  <ShareNote line={l} />
                  <span className="text-xs">{show(l)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Compare({
  data,
  metric,
  onMetric,
  range,
}: {
  data: PositionsT;
  metric: 'variation' | 'gain';
  onMetric: (m: 'variation' | 'gain') => void;
  range: string;
}) {
  const rows = useMemo(() => {
    const lines = data.classes.flatMap((c) => c.lines);
    const val = (l: PositionLineT) => (metric === 'variation' ? l.variation_pct : l.gain_pct);
    return lines
      .filter((l) => val(l) !== null)
      .sort((a, b) => new D(val(b)!).comparedTo(val(a)!))
      .map((l) => ({ id: l.id, name: l.name, sub: sub(l), value: val(l) }));
  }, [data, metric]);
  return (
    <section className="card p-4 sm:p-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold tracking-[-0.015em]">
            {metric === 'variation' ? `Variation ${RANGE_SHORT[range]}` : '+/− value'}
          </h2>
          <InfoTip label="Métrique">{metric === 'variation' ? VAR_TIP : GAIN_TIP}</InfoTip>
        </div>
        <Segmented
          size="sm"
          label="Métrique comparée"
          value={metric}
          onChange={onMetric}
          options={[
            { value: 'variation', label: 'Variation %' },
            { value: 'gain', label: '+/− value %' },
          ]}
        />
      </header>
      {rows.length === 0 ? (
        <EmptyState title="Rien à comparer sur cette période" />
      ) : (
        <DivergingBars rows={rows} label="Classement des lignes" />
      )}
    </section>
  );
}
