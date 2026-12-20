import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  diffDays,
  todayParis,
  type SubscriptionItemT,
  type SubscriptionListT,
  type SubscriptionStatus,
} from '@popoche/core';
import { Sparkline } from '../charts/Sparkline';
import { PageHeader } from '../components/shell';
import { Badge, EmptyState, ErrorState, Money, Section, Skeleton, cx } from '../components/ui';
import { api } from '../lib/api';
import {
  formatDay,
  formatFullDay,
  formatMoney,
  formatMonthYearShort,
  formatPct,
} from '../lib/format';
import { usePrefs } from '../lib/prefs';

const FREQ: Record<SubscriptionItemT['frequency'], string> = {
  hebdomadaire: '/ sem.',
  mensuel: '/ mois',
  trimestriel: '/ trim.',
  annuel: '/ an',
};

function Monogram({ name, color }: { name: string; color: string }) {
  const letters = name
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-sm font-semibold text-white"
      style={{ background: color }}
    >
      {letters || '·'}
    </span>
  );
}

export function AbonnementsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['subscriptions'], queryFn: api.subscriptions });
  const mutate = useMutation({
    mutationFn: ({ id, status }: { id: string; status: SubscriptionStatus }) =>
      api.setSubscriptionStatus(id, status),
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: ['subscriptions'] });
      const prev = qc.getQueryData<SubscriptionListT>(['subscriptions']);
      if (prev)
        qc.setQueryData<SubscriptionListT>(['subscriptions'], {
          ...prev,
          items: prev.items.map((i) => (i.id === id ? { ...i, status } : i)),
        });
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(['subscriptions'], ctx.prev),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
  const setStatus = (id: string, status: SubscriptionStatus) => mutate.mutate({ id, status });

  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  const main = data?.items.filter((i) => i.status === 'actif' || i.status === 'a_arreter') ?? [];
  const stopped = data?.items.filter((i) => i.status === 'arrete') ?? [];
  const detected = data?.items.filter((i) => i.status === 'detecte') ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Abonnements" />

      <section aria-label="Totaux" className="card grid grid-cols-3 divide-x divide-line">
        {[
          {
            label: 'Par mois',
            node: data ? <Money value={data.totals.monthly.amount} decimals={0} /> : null,
          },
          {
            label: 'Par an',
            node: data ? <Money value={data.totals.annual.amount} decimals={0} /> : null,
          },
          {
            label: 'Actifs',
            node: data ? <span className="num">{data.totals.active_count}</span> : null,
          },
        ].map((k) => (
          <div key={k.label} className="flex flex-col gap-1 px-4 py-4 sm:px-6">
            <span className="text-sm text-ink-2">{k.label}</span>
            <span className="text-xl font-semibold tracking-[-0.02em]">
              {k.node ?? <Skeleton className="h-7 w-20" />}
            </span>
          </div>
        ))}
      </section>

      {data && <Upcoming data={data} />}

      {detected.length > 0 && (
        <Section
          title="Détectés, à confirmer"
          aside={
            <span className="text-xs text-ink-3">
              Prélèvements récurrents repérés dans vos dépenses
            </span>
          }
        >
          <ul className="flex flex-col">
            {detected.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0"
              >
                <Monogram name={s.name} color={s.category?.color ?? 'var(--text-3)'} />
                <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-auto">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="text-xs text-ink-3">
                    <Money value={s.amount.amount} /> {FREQ[s.frequency]} · {s.charges.length}{' '}
                    prélèvements
                  </p>
                </div>
                <div className="ml-12 flex gap-2 sm:ml-0">
                  <button
                    type="button"
                    onClick={() => setStatus(s.id, 'ignore')}
                    className="h-8 rounded-md px-3 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                  >
                    Ignorer
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatus(s.id, 'actif')}
                    className="h-8 rounded-md border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-surface-2"
                  >
                    Confirmer
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="Abonnements"
        aside={<span className="text-xs text-ink-3">Triés par coût annualisé</span>}
      >
        {!data ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : main.length === 0 ? (
          <EmptyState title="Aucun abonnement suivi">
            Confirmez un abonnement détecté ou déclarez-en via l’API.
          </EmptyState>
        ) : (
          <ul className="-mx-2 flex flex-col gap-1">
            {main.map((s) => (
              <SubRow
                key={s.id}
                s={s}
                onToggleStop={() =>
                  setStatus(s.id, s.status === 'a_arreter' ? 'actif' : 'a_arreter')
                }
              />
            ))}
          </ul>
        )}
        {stopped.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-ink-2 select-none hover:text-ink">
              Arrêtés ({stopped.length})
            </summary>
            <ul className="mt-2 flex flex-col">
              {stopped.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-2 text-ink-3">
                  <span className="flex-1 truncate">{s.name}</span>
                  <span>Dernier prélèvement {s.last_date ? formatFullDay(s.last_date) : '—'}</span>
                  <Money value={s.amount.amount} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>
    </div>
  );
}

function SubRow({ s, onToggleStop }: { s: SubscriptionItemT; onToggleStop: () => void }) {
  const stop = s.status === 'a_arreter';
  const change = s.latest_change;
  return (
    <li
      className={cx(
        'relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-md px-2 py-3 md:grid-cols-[auto_minmax(0,1.4fr)_120px_130px_80px_110px_auto]',
        stop ? 'bg-loss-soft' : 'hover:bg-surface-2/60',
      )}
    >
      {stop && (
        <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-loss" />
      )}
      <Monogram name={s.name} color={s.category?.color ?? 'var(--text-3)'} />
      <div className="min-w-0">
        <p className="flex items-center gap-2">
          <span className="truncate font-medium">{s.name}</span>
          {stop && <Badge tone="loss">À arrêter</Badge>}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
          <span>{s.category?.name ?? 'Sans catégorie'}</span>
          {s.share_pct && (
            <span>· quote-part {formatPct(s.share_pct, { signed: false, decimals: 0 })}</span>
          )}
          {change && change.change_pct && !change.change_pct.startsWith('-') && (
            <Badge tone="loss" className="h-[18px]">
              {formatPct(change.change_pct, { decimals: 0 })} depuis{' '}
              {formatMonthYearShort(change.date)}
            </Badge>
          )}
        </p>
      </div>
      <p className="text-right text-sm md:text-left">
        <Money value={s.amount.amount} className="font-medium" />
        <span className="ml-1 text-xs text-ink-3">{FREQ[s.frequency]}</span>
      </p>
      <p className="col-start-2 text-xs whitespace-nowrap text-ink-3 md:col-start-auto md:text-sm md:text-ink-2">
        {s.next_date ? <>Prochain : {formatDay(s.next_date)}</> : '—'}
      </p>
      <div className="hidden md:block">
        <Sparkline
          values={s.charges.map((c) => c.amount)}
          label={`Historique du prix de ${s.name}`}
        />
      </div>
      <p className="col-start-3 row-start-2 text-right text-sm md:col-start-auto md:row-start-auto">
        <Money value={s.annual_cost.amount} decimals={0} className="font-medium" />
        <span className="ml-1 text-xs text-ink-3">/ an</span>
      </p>
      <button
        type="button"
        onClick={onToggleStop}
        aria-pressed={stop}
        className={cx(
          'col-span-3 h-8 justify-self-start rounded-md px-3 text-sm font-medium transition-colors duration-150 md:col-span-1 md:justify-self-end',
          stop
            ? 'bg-loss text-white hover:opacity-90 dark:text-[var(--bg)]'
            : 'border border-line text-ink-2 hover:border-loss/50 hover:text-loss',
        )}
      >
        {stop ? 'Garder' : 'À arrêter'}
      </button>
    </li>
  );
}

/** Frise compacte des prélèvements des 30 prochains jours. */
function Upcoming({ data }: { data: SubscriptionListT }) {
  const { discreet } = usePrefs();
  const today = todayParis();
  if (data.upcoming.length === 0) return null;
  const pos = (d: string) => (diffDays(today, d) / 30) * 100;
  const weeks = [0, 7, 14, 21, 28].map((n) => addDays(today, n));
  return (
    <Section
      title="30 prochains jours"
      aside={<span className="text-sm text-ink-2">{data.upcoming.length} prélèvements</span>}
    >
      <div className="relative mx-2 mt-2 mb-1 h-24" role="list" aria-label="Prélèvements à venir">
        <div aria-hidden className="absolute top-10 right-0 left-0 h-px bg-line-strong" />
        {weeks.map((w) => (
          <span
            key={w}
            aria-hidden
            className="absolute top-14 -translate-x-1/2 text-xs whitespace-nowrap text-ink-3"
            style={{ left: `${pos(w)}%` }}
          >
            {formatDay(w)}
          </span>
        ))}
        {data.upcoming.map((u, i) => {
          const sameDay = data.upcoming.slice(0, i).filter((x) => x.date === u.date).length;
          return (
            <div
              role="listitem"
              key={`${u.subscription_id}-${u.date}`}
              className="group absolute -translate-x-1/2"
              style={{ left: `${pos(u.date)}%`, top: 34 - sameDay * 12 }}
              title={`${u.name} · ${formatFullDay(u.date)}`}
            >
              <span className="block size-3 rounded-full border-2 border-surface bg-accent-line shadow-[0_0_0_1px_var(--accent-line)]" />
              <span className="sr-only">
                {u.name}, {formatFullDay(u.date)},{' '}
                {discreet ? 'montant masqué' : formatMoney(u.amount.amount)}
              </span>
            </div>
          );
        })}
      </div>
      <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {data.upcoming.map((u) => (
          <li
            key={`${u.subscription_id}-${u.date}-l`}
            className="flex items-center gap-3 border-b border-line py-1.5"
          >
            <span className="num w-14 text-xs text-ink-3">{formatDay(u.date)}</span>
            <span className="flex-1 truncate">{u.name}</span>
            <Money value={u.amount.amount} className="text-ink-2" />
          </li>
        ))}
      </ul>
    </Section>
  );
}
