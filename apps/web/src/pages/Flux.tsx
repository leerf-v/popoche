import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode } from 'react';
import { addMonthsToMonth, todayParis, type CashflowT, type SettingsT } from '@popoche/core';
import { Sankey } from '../charts/Sankey';
import { Trend } from '../charts/Trend';
import { IconChevron, IconChevronLeft } from '../components/icons';
import { PageHeader } from '../components/shell';
import {
  EmptyState,
  Segmented,
  ErrorState,
  Money,
  Pct,
  Section,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api } from '../lib/api';
import { formatMonth, formatShortMonth, share } from '../lib/format';

type Period = 'mois' | '3m' | '12m' | 'annee';
const PERIODS: { value: Period; label: string; title: string }[] = [
  { value: 'mois', label: 'Mois', title: 'Un mois précis' },
  { value: '3m', label: '3 mois', title: 'Moyenne mensuelle des 3 derniers mois complets' },
  { value: '12m', label: '12 mois', title: 'Moyenne mensuelle des 12 derniers mois complets' },
  { value: 'annee', label: 'Année', title: 'Moyenne mensuelle d’une année civile' },
];

/** Mois de la période, pour le titre : « mars 2026 » ou « sept. 2026 → nov. 2026 ». */
function periodLabel(cf: CashflowT | undefined): string {
  if (!cf) return '';
  if (cf.months === 1) return formatMonth(cf.month);
  return `Moyenne mensuelle · ${formatShortMonth(cf.from_month)} ${cf.from_month.slice(0, 4)} → ${formatShortMonth(cf.month)} ${cf.month.slice(0, 4)}`;
}

function Stepper({
  label,
  text,
  onPrev,
  onNext,
  nextDisabled,
}: {
  label: string;
  text: string;
  onPrev: () => void;
  onNext: () => void;
  nextDisabled: boolean;
}) {
  return (
    <div
      className="flex items-center gap-1 rounded-md border border-line bg-surface-2 p-0.5"
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        aria-label={`${label} précédent`}
        onClick={onPrev}
        className="inline-flex size-7 items-center justify-center rounded-[5px] text-ink-2 hover:bg-surface hover:text-ink"
      >
        <IconChevronLeft width={16} height={16} />
      </button>
      <span className="min-w-24 text-center text-sm font-medium capitalize" aria-live="polite">
        {text}
      </span>
      <button
        type="button"
        aria-label={`${label} suivant`}
        disabled={nextDisabled}
        onClick={onNext}
        className="inline-flex size-7 items-center justify-center rounded-[5px] text-ink-2 hover:bg-surface hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
      >
        <IconChevron width={16} height={16} />
      </button>
    </div>
  );
}

export function FluxPage() {
  const search = useSearch({ from: '/app/flux' });
  const navigate = useNavigate({ from: '/flux' });
  // Le mois en cours est incomplet : Flux s'arrête au dernier mois complet (D88).
  const current = addMonthsToMonth(todayParis().slice(0, 7), -1);
  const year = new Date().getFullYear().toString();
  const period: Period = search.period ?? 'mois';
  const month = search.month ?? current;
  const selectedYear = search.year ?? year;
  const set = (p: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...p }), replace: true, resetScroll: false });
  const query =
    period === 'mois'
      ? { month }
      : period === 'annee'
        ? { year: selectedYear }
        : { months: period === '3m' ? 3 : 12 };
  const cf = useQuery({ queryKey: ['cashflow', query], queryFn: () => api.cashflow(query) });
  const trendEnd = period === 'mois' ? month : (cf.data?.month ?? current);
  const trend = useQuery({ queryKey: ['trend', trendEnd], queryFn: () => api.trend(trendEnd) });
  const average = (cf.data?.months ?? 1) > 1;
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const hidden = settings.data?.hidden_categories ?? [];
  const saveHidden = useMutation({
    mutationFn: (keys: string[]) => api.patchSettings({ hidden_categories: keys }),
    onMutate: (keys) =>
      qc.setQueryData(['settings'], (old: SettingsT | undefined) =>
        old ? { ...old, hidden_categories: keys } : old,
      ),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings'] }),
  });
  const setHidden = (keys: string[]) => saveHidden.mutate(keys);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Flux">
        {/* Sélecteur de période fixe à droite ; le choix du mois ou de l’année s’ajoute à sa gauche. */}
        <div className="flex w-full flex-wrap-reverse items-center justify-end gap-2 sm:w-auto">
          {period === 'mois' && (
            <Stepper
              label="Mois"
              text={formatMonth(month)}
              onPrev={() => set({ month: addMonthsToMonth(month, -1) })}
              onNext={() => {
                const m = addMonthsToMonth(month, 1);
                set({ month: m === current ? undefined : m });
              }}
              nextDisabled={month >= current}
            />
          )}
          {period === 'annee' && (
            <Stepper
              label="Année"
              text={selectedYear}
              onPrev={() => set({ year: String(Number(selectedYear) - 1) })}
              onNext={() => {
                const y = String(Number(selectedYear) + 1);
                set({ year: y === year ? undefined : y });
              }}
              nextDisabled={selectedYear >= year}
            />
          )}
          <Segmented
            label="Période"
            value={period}
            onChange={(v) => set({ period: v === 'mois' ? undefined : v })}
            options={PERIODS}
          />
        </div>
      </PageHeader>
      <p className="-mt-3 text-sm text-ink-2" aria-live="polite">
        {periodLabel(cf.data)}
        {average && ' : montants par mois, taux sur toute la période.'}
      </p>

      {cf.isError ? (
        <ErrorState error={cf.error} onRetry={() => void cf.refetch()} />
      ) : (
        <Kpis data={cf.data} />
      )}

      <Section aside={<CategoryFilter hidden={hidden} onChange={setHidden} />}>
        {!cf.data ? (
          <Skeleton className="h-[360px] w-full" />
        ) : cf.data.sankey.nodes.length === 0 ? (
          <EmptyState title="Aucun flux sur cette période">
            Les revenus et dépenses des comptes courants apparaîtront ici.
          </EmptyState>
        ) : (
          <Sankey
            data={withoutHidden(cf.data.sankey, hidden)}
            monthKey={`${cf.data.from_month}:${cf.data.month}:${hidden.join(',')}`}
          />
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Dépenses par catégorie">
          {!cf.data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <CategoryBars data={cf.data} hidden={hidden} />
          )}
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

function Kpis({ data }: { data: CashflowT | undefined }) {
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
      <Kpi className={cell(0)} label="Revenus">
        <Money value={data.income.amount} decimals={0} />
      </Kpi>
      <Kpi className={cell(1)} label="Dépenses">
        <Money value={data.expenses.amount} decimals={0} />
      </Kpi>
      <Kpi
        className={cell(2)}
        label="Épargné"
        sub={
          data.saved.amount.startsWith('-') ? (
            <span className="text-loss">Déficit : sorties &gt; revenus</span>
          ) : data.for_others.amount !== '0.00' ? (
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

/** Masque des catégories du Sankey (affichage seulement : le nœud central garde le total exact). */
function withoutHidden(data: CashflowT['sankey'], hidden: string[]): CashflowT['sankey'] {
  if (hidden.length === 0) return data;
  const gone = new Set(hidden.flatMap((k) => [`in:${k}`, `out:${k}`]));
  return {
    nodes: data.nodes.filter((n) => !gone.has(n.id)),
    links: data.links.filter((l) => !gone.has(l.source) && !gone.has(l.target)),
  };
}

/** Liste à cocher des catégories affichées dans Flux ; le choix est mémorisé dans les réglages. */
function CategoryFilter({
  hidden,
  onChange,
}: {
  hidden: string[];
  onChange: (keys: string[]) => void;
}) {
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, staleTime: 300_000 });
  const toggle = (key: string, shown: boolean) =>
    onChange(shown ? hidden.filter((k) => k !== key) : [...hidden, key]);
  const group = (kind: 'revenu' | 'depense', label: string) => (
    <DropdownMenu.Group>
      <DropdownMenu.Label className="px-2 pt-2 pb-1 text-xs font-medium text-ink-3">
        {label}
      </DropdownMenu.Label>
      {(cats.data ?? [])
        .filter((c) => c.kind === kind)
        .map((c) => (
          <DropdownMenu.CheckboxItem
            key={c.key}
            checked={!hidden.includes(c.key)}
            onCheckedChange={(v) => toggle(c.key, v === true)}
            onSelect={(e) => e.preventDefault()}
            className="flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[state=checked]:text-ink"
          >
            <span className="flex size-4 items-center justify-center rounded-[4px] border border-line">
              <DropdownMenu.ItemIndicator>
                <span className="block size-2 rounded-[2px] bg-accent-line" />
              </DropdownMenu.ItemIndicator>
            </span>
            <Swatch color={c.color} />
            <span className="flex-1">{c.name}</span>
          </DropdownMenu.CheckboxItem>
        ))}
    </DropdownMenu.Group>
  );
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="h-8 rounded-md border border-line px-3 text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
        >
          Catégories
          {hidden.length > 0 ? ` · ${hidden.length} masquée${hidden.length > 1 ? 's' : ''}` : ''}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 max-h-[70vh] min-w-56 overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-pop fade-in"
        >
          {group('revenu', 'Revenus')}
          {group('depense', 'Dépenses')}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function CategoryBars({ data, hidden }: { data: CashflowT; hidden: string[] }) {
  const rows = data.expenses_by_category.filter((r) => !hidden.includes(r.key));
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
