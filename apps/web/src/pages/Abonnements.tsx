import * as Tooltip from '@radix-ui/react-tooltip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SubscriptionItemT, SubscriptionListT, SubscriptionStatus } from '@popoche/core';
import { ChargeDialog, FREQ_LABEL, TypicalMonth, dueLabel } from '../components/charges';
import { PageHeader } from '../components/shell';
import { EmptyState, ErrorState, Money, Section, Skeleton, cx } from '../components/ui';
import { api } from '../lib/api';
import {
  formatDay,
  formatFullDay,
  formatMoney,
  formatMonth,
  formatShortMonth,
} from '../lib/format';

const formatMonthShort = (iso: string) => formatShortMonth(iso.slice(0, 7));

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
    onSettled: () => void qc.invalidateQueries({ queryKey: ['subscriptions'] }),
  });
  const setStatus = (id: string, status: SubscriptionStatus) => mutate.mutate({ id, status });
  // null = fermée ; 'new' = ajout ; sinon la charge modifiée.
  const [editing, setEditing] = useState<SubscriptionItemT | 'new' | null>(null);

  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  const main = data?.items.filter((i) => i.status === 'actif' || i.status === 'a_arreter') ?? [];
  const ended = data?.items.filter((i) => i.status === 'arrete') ?? [];
  const detected = data?.items.filter((i) => i.status === 'detecte') ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Abonnements et charges fixes">
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="h-8 rounded-md border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-surface-2"
        >
          Ajouter une charge
        </button>
      </PageHeader>
      {editing && (
        <ChargeDialog
          key={editing === 'new' ? 'new' : editing.id}
          charge={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      <section aria-label="Totaux" className="card grid grid-cols-3 divide-x divide-line">
        {[
          {
            label: 'Par mois',
            node: data ? <Money value={data.totals.monthly.amount} decimals={0} /> : null,
          },
          {
            label: 'Charges actives',
            node: data ? <span className="num">{data.totals.active_count}</span> : null,
          },
          {
            label: 'Prochain prélèvement',
            node: data ? (
              data.upcoming[0] ? (
                <span className="flex items-baseline gap-2">
                  <Money value={data.upcoming[0].amount.amount} decimals={0} />
                  <span className="truncate text-sm font-normal text-ink-2">
                    {data.upcoming[0].name}, le {formatDay(data.upcoming[0].date)}
                  </span>
                </span>
              ) : (
                <span className="text-sm font-normal text-ink-3">Aucun dans les 30 jours</span>
              )
            ) : null,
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

      <StaleBanner items={data?.items ?? []} />

      <Section title="Mois type">
        {!data ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <TypicalMonth items={data.items} upcoming={data.upcoming} />
        )}
      </Section>

      <Section title="Charges" aside={<ScheduleLegend />}>
        {!data ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : main.length === 0 ? (
          <EmptyState title="Aucune charge suivie">
            Ajoute ton loyer, une assurance ou un abonnement : Popoche reconnaît ensuite chaque
            paiement.
          </EmptyState>
        ) : (
          <ul className="-mx-2 flex flex-col gap-1">
            {main.map((s) => (
              <ChargeCard key={s.id} s={s} onEdit={() => setEditing(s)} />
            ))}
          </ul>
        )}
        {ended.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-ink-2 select-none hover:text-ink">
              Charges terminées ({ended.length})
            </summary>
            <ul className="mt-2 flex flex-col">
              {ended.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-2 text-ink-3">
                  <span className="flex-1 truncate">{s.name}</span>
                  <span>
                    {s.ended_on
                      ? `Terminée le ${formatFullDay(s.ended_on)}`
                      : `Dernier paiement ${s.last_date ? formatFullDay(s.last_date) : '—'}`}
                  </span>
                  <Money value={s.amount.amount} />
                  <button
                    type="button"
                    onClick={() => setEditing(s)}
                    className="h-7 rounded-md px-2 text-ink-2 hover:bg-surface-2 hover:text-ink"
                  >
                    Modifier
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>
      {detected.length > 0 && (
        <Section
          title="À vérifier"
          aside={
            <span className="text-xs text-ink-3">
              Peu de paiements encore : actives d’elles-mêmes au 4e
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
                    <Money value={s.amount.amount} /> · {FREQ_LABEL[s.frequency].toLowerCase()},{' '}
                    {dueLabel(s)} · {s.charges.length} paiements
                  </p>
                </div>
                <div className="ml-12 flex gap-2 sm:ml-0">
                  <button
                    type="button"
                    onClick={() => setStatus(s.id, 'ignore')}
                    className="h-8 rounded-md px-3 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                  >
                    Ce n’est pas une charge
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
    </div>
  );
}

type Instalment = SubscriptionItemT['schedule'][number];

const DOT: Record<Instalment['status'], string> = {
  payee: 'bg-gain',
  montant_different: 'bg-accent-line',
  manquante: 'bg-loss',
  en_attente: 'border border-dashed border-line-strong',
};
const STATUS_TEXT: Record<Instalment['status'], string> = {
  payee: 'Payée',
  montant_different: 'Montant différent',
  manquante: 'Manquante',
  en_attente: 'En attente',
};
const eur = (v: string) => formatMoney(v, { decimals: 2 });
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Explication d'une échéance, en clair. */
function instalmentText(e: Instalment): string {
  const month = formatMonth(e.month);
  switch (e.status) {
    case 'payee':
      return `Payée le ${formatDay(e.paid_on!)} · ${eur(e.amount!)}`;
    case 'montant_different':
      return `Payée le ${formatDay(e.paid_on!)} : ${eur(e.amount!)}${e.reference ? ` au lieu de ${eur(e.reference)}` : ''}`;
    case 'manquante':
      return `Aucun paiement trouvé pour ${month}`;
    case 'en_attente':
      return 'Pas encore dans tes relevés : le paiement est récent ou l’export n’est pas à jour';
  }
}

/** Une échéance : carré coloré, infobulle au survol, au focus et au toucher. */
function InstalmentDot({ e }: { e: Instalment }) {
  return (
    <Tooltip.Root delayDuration={80}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          role="listitem"
          aria-label={`${formatMonth(e.month)} : ${STATUS_TEXT[e.status]}. ${instalmentText(e)}`}
          className="inline-flex size-4 items-center justify-center rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-accent-line"
        >
          <span className={cx('block size-2.5 rounded-[3px]', DOT[e.status])} />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={4}
          className="z-50 max-w-64 rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-pop fade-in"
        >
          <p className="flex items-center gap-2 font-medium">
            <span className={cx('block size-2.5 rounded-[3px]', DOT[e.status])} />
            {cap(formatMonth(e.month))} · {STATUS_TEXT[e.status].toLowerCase()}
          </p>
          <p className="mt-0.5 text-xs text-ink-2">{instalmentText(e)}</p>
          <p className="mt-0.5 text-xs text-ink-3">Échéance du {formatDay(e.due)}</p>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Légende des carrés d'échéance. */
function ScheduleLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
      <span>12 dernières échéances :</span>
      {(Object.keys(STATUS_TEXT) as Instalment['status'][]).map((k) => (
        <span key={k} className="flex items-center gap-1">
          <span className={cx('block size-2.5 rounded-[3px]', DOT[k])} />
          {STATUS_TEXT[k].toLowerCase()}
        </span>
      ))}
    </span>
  );
}

/** Hausse de prix récente (12 derniers mois), tirée de l'historique des montants. */
function PriceBadge({ s }: { s: SubscriptionItemT }) {
  const c = s.latest_change;
  if (!c?.change_pct || c.change_pct.startsWith('-') || Number(c.change_pct) < 1) return null;
  const since = new Date(c.date);
  if (Date.now() - since.getTime() > 365 * 86_400_000) return null;
  return (
    <span
      title={`Le montant a augmenté de ${c.change_pct} % le ${formatDay(c.date)}`}
      className="num shrink-0 rounded-full bg-loss-soft px-1.5 py-0.5 text-[11px] font-medium text-loss"
    >
      +{Math.round(Number(c.change_pct))} % depuis {formatMonthShort(c.date)}
    </span>
  );
}

/** Données d'un compte qui s'arrêtent : ses échéances récentes sont en attente, pas manquantes. */
function StaleBanner({ items }: { items: SubscriptionItemT[] }) {
  const f = useQuery({ queryKey: ['freshness'], queryFn: api.freshness, staleTime: 300_000 });
  const stale = (f.data ?? []).filter((a) => a.status === 'a_rafraichir' && a.last_data_date);
  if (stale.length === 0 || items.length === 0) return null;
  return (
    <p
      className="rounded-md border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2"
      role="status"
    >
      {stale.map((a, i) => (
        <span key={a.account_id}>
          {i > 0 && ' · '}
          Données de <span className="font-medium text-ink">{a.institution ?? a.account}</span>{' '}
          arrêtées au {formatDay(a.last_data_date!)}
        </span>
      ))}
      . Les échéances suivantes restent « en attente » jusqu’au prochain export.
    </p>
  );
}

/** Carte d'une charge : l'essentiel, ses 12 dernières échéances, et « Modifier ». */
function ChargeCard({ s, onEdit }: { s: SubscriptionItemT; onEdit: () => void }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-md px-2 py-3 hover:bg-surface-2/60 md:grid-cols-[auto_minmax(0,1.3fr)_140px_minmax(0,180px)_110px_auto]">
      <Monogram name={s.name} color={s.category?.color ?? 'var(--text-3)'} />
      <div className="min-w-0">
        <p className="flex items-center gap-2">
          <span className="truncate font-medium">{s.name}</span>
          <PriceBadge s={s} />
        </p>
        <p className="truncate text-xs text-ink-3">
          {s.category?.name ?? 'Sans catégorie'} · {FREQ_LABEL[s.frequency].toLowerCase()},{' '}
          {dueLabel(s)}
          {s.rules[0] && ` · libellé « ${s.rules[0].pattern} »`}
        </p>
      </div>
      <p className="text-right text-sm md:text-left">
        <Money value={s.expected_amount ?? s.amount.amount} className="font-medium" />
        {s.expected_amount && <span className="ml-1 text-xs text-ink-3">attendu</span>}
      </p>
      <span
        className="col-start-2 flex items-center md:col-start-auto"
        role="list"
        aria-label={`Échéances de ${s.name}`}
      >
        {s.schedule.map((e) => (
          <InstalmentDot key={e.due} e={e} />
        ))}
      </span>
      <p className="col-start-3 row-start-2 text-right text-sm md:col-start-auto md:row-start-auto">
        <Money value={s.annual_cost.amount} decimals={0} className="font-medium" />
        <span className="ml-1 text-xs text-ink-3">/ an</span>
      </p>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Modifier ${s.name}`}
        className="col-span-3 h-8 justify-self-start rounded-md border border-line px-3 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink md:col-span-1 md:justify-self-end"
      >
        Modifier
      </button>
    </li>
  );
}
