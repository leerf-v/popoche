import * as Dialog from '@radix-ui/react-dialog';
import * as Tooltip from '@radix-ui/react-tooltip';
import type { SubscriptionItemT } from '@popoche/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type ChargeInputT, type MatchInputT } from '../lib/api';
import { formatDay, formatMoney } from '../lib/format';
import { cx } from './ui';

type Freq = SubscriptionItemT['frequency'];
export const FREQ_LABEL: Record<Freq, string> = {
  hebdomadaire: 'Hebdomadaire',
  mensuel: 'Mensuelle',
  trimestriel: 'Trimestrielle',
  annuel: 'Annuelle',
};
const FREQS = Object.keys(FREQ_LABEL) as Freq[];
export const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/** « le 1er », « le 15 », « le lundi », « le 15 mars ». */
export function dueLabel(s: Pick<SubscriptionItemT, 'frequency' | 'due_day' | 'due_month'>) {
  if (s.frequency === 'hebdomadaire') return `le ${WEEKDAYS[s.due_day - 1] ?? ''}`;
  const d = s.due_day === 1 ? '1er' : String(s.due_day);
  if (s.frequency === 'annuel' && s.due_month) return `le ${d} ${MONTHS[s.due_month - 1]}`;
  return `le ${d}`;
}

const inputCls =
  'h-9 w-full min-w-0 rounded-md border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent-line';
const btn =
  'h-9 rounded-md border border-line px-4 text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40';

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-sm text-ink-2">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 border-t border-line pt-4 first:border-0 first:pt-0">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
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

const decimal = (s: string) => s.trim().replace(',', '.') || null;

function initial(charge: SubscriptionItemT | null) {
  const rule = charge?.rules[0];
  return {
    name: charge?.name ?? '',
    category: charge?.category?.key ?? '',
    expected: charge?.expected_amount ?? '',
    pattern: rule?.pattern ?? '',
    is_regex: rule?.is_regex ?? false,
    amount_min: rule?.amount_min ?? '',
    amount_max: rule?.amount_max ?? '',
    account_id: rule?.account_id ?? '',
    split: charge?.split ?? false,
    frequency: (charge?.frequency ?? 'mensuel') as Freq,
    due_day: charge && !charge.due_day_auto ? String(charge.due_day) : '',
    due_month: charge?.due_month ? String(charge.due_month) : '',
    ended: !!charge?.ended_on,
    ended_on: charge?.ended_on ?? new Date().toISOString().slice(0, 10),
  };
}

/**
 * Fenêtre « Ajouter / Modifier une charge » (D91) : la dépense logique (Charge), les paiements réels
 * qui la composent (règle, avec aperçu en direct) et son échéance (récurrence, jour).
 * Montée à chaque ouverture : le formulaire part toujours de l'état enregistré.
 */
export function ChargeDialog({
  charge,
  onClose,
}: {
  charge: SubscriptionItemT | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, staleTime: 300_000 });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.accounts, staleTime: 300_000 });
  const rule = charge?.rules[0];
  const [f, setF] = useState(() => initial(charge));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const match: MatchInputT = {
    pattern: f.pattern.trim(),
    is_regex: f.is_regex,
    amount_min: decimal(f.amount_min),
    amount_max: decimal(f.amount_max),
    account_id: f.account_id || null,
  };
  const debounced = useDebounced(match, 300);
  const preview = useQuery({
    queryKey: ['rule-preview', debounced, charge?.merchant],
    queryFn: () => api.previewMatch({ ...debounced, merchant: charge?.merchant }),
    enabled: debounced.pattern.length > 0,
  });

  const refresh = () => {
    for (const k of ['subscriptions', 'rules', 'cashflow', 'trend'])
      void qc.invalidateQueries({ queryKey: [k] });
  };
  const fields = (): ChargeInputT => ({
    name: f.name.trim(),
    category: f.category || null,
    frequency: f.frequency,
    due_day: f.due_day ? Number(f.due_day) : null,
    due_month: f.due_month ? Number(f.due_month) : null,
    expected_amount: decimal(f.expected),
    split: f.split,
    ended_on: f.ended ? f.ended_on : null,
  });
  const save = useMutation({
    mutationFn: () => {
      const ruleChanged =
        !rule ||
        rule.pattern !== match.pattern ||
        rule.is_regex !== match.is_regex ||
        (rule.amount_min ?? null) !== match.amount_min ||
        (rule.amount_max ?? null) !== match.amount_max ||
        (rule.account_id ?? null) !== match.account_id;
      return charge
        ? api.updateCharge(charge.id, {
            ...fields(),
            ...(match.pattern && ruleChanged ? { match } : {}),
          })
        : api.createCharge({ ...fields(), ...match });
    },
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCharge(charge!.id),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const advanced = !!(f.is_regex || f.amount_min || f.amount_max || f.account_id || f.split);
  const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] fade-in" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] w-[min(94vw,560px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-line bg-surface shadow-pop fade-in">
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="border-b border-line px-6 py-4">
              <Dialog.Title className="text-lg font-semibold">
                {charge ? 'Modifier la charge' : 'Ajouter une charge'}
              </Dialog.Title>
              <Dialog.Description className="text-sm text-ink-2">
                Une dépense qui revient, et les paiements de tes relevés qui la composent.
              </Dialog.Description>
            </div>
            <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 py-5">
              <Part title="Charge">
                <Field label="Nom">
                  <input
                    required
                    value={f.name}
                    onChange={(e) => set({ name: e.target.value })}
                    placeholder="ex. Loyer"
                    className={inputCls}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Catégorie">
                    <select
                      value={f.category}
                      onChange={(e) => set({ category: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">Inchangée</option>
                      {(cats.data ?? [])
                        .filter((c) => c.kind === 'depense')
                        .map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Field label="Montant attendu" hint="Indicatif : ne change aucun calcul.">
                    <input
                      inputMode="decimal"
                      value={f.expected}
                      onChange={(e) => set({ expected: e.target.value })}
                      placeholder={charge?.amount.amount ?? 'ex. 960'}
                      className={inputCls}
                    />
                  </Field>
                </div>
              </Part>

              <Part title="Paiements reconnus">
                <Field
                  label={f.is_regex ? 'Le libellé correspond à (regex)' : 'Le libellé contient'}
                  hint="La partie qui ne change pas d’un relevé à l’autre (majuscules et accents ignorés)."
                >
                  <input
                    required={!charge || !!rule}
                    value={f.pattern}
                    onChange={(e) => set({ pattern: e.target.value })}
                    placeholder="ex. NOM DU BAILLEUR"
                    className={cx(inputCls, f.is_regex && 'font-mono')}
                  />
                </Field>
                {charge && !rule && !f.pattern && (
                  <p className="text-xs text-ink-3">
                    Reconnue automatiquement par Popoche (« {charge.merchant} »). Indique un libellé
                    pour la reconnaître toi-même.
                  </p>
                )}
                <details open={advanced} className="text-sm">
                  <summary className="cursor-pointer text-ink-2 select-none hover:text-ink">
                    Options avancées
                  </summary>
                  <div className="mt-3 flex flex-col gap-3">
                    <label className="flex items-center gap-2 text-ink-2">
                      <input
                        type="checkbox"
                        checked={f.is_regex}
                        onChange={(e) => set({ is_regex: e.target.checked })}
                      />
                      Expression régulière (regex)
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Montant minimal">
                        <input
                          inputMode="decimal"
                          value={f.amount_min}
                          onChange={(e) => set({ amount_min: e.target.value })}
                          placeholder="ex. 900"
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Montant maximal">
                        <input
                          inputMode="decimal"
                          value={f.amount_max}
                          onChange={(e) => set({ amount_max: e.target.value })}
                          placeholder="ex. 1000"
                          className={inputCls}
                        />
                      </Field>
                    </div>
                    <Field label="Compte">
                      <select
                        value={f.account_id}
                        onChange={(e) => set({ account_id: e.target.value })}
                        className={inputCls}
                      >
                        <option value="">Tous les comptes</option>
                        {(accounts.data ?? [])
                          .filter((a) => a.role === 'courant')
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                              {a.institution ? ` · ${a.institution}` : ''}
                            </option>
                          ))}
                      </select>
                    </Field>
                    <label className="flex items-center gap-2 text-ink-2">
                      <input
                        type="checkbox"
                        checked={f.split}
                        onChange={(e) => set({ split: e.target.checked })}
                      />
                      Peut être payée en plusieurs fois
                    </label>
                  </div>
                </details>
                {match.pattern && (
                  <div
                    className="rounded-md bg-surface-2 px-3 py-2.5 text-sm"
                    aria-live="polite"
                    aria-label="Aperçu des paiements reconnus"
                  >
                    {preview.isError ? (
                      <p className="text-loss">{preview.error.message}</p>
                    ) : !preview.data ? (
                      <p className="text-ink-3">Recherche…</p>
                    ) : (
                      <>
                        <p className="font-medium">
                          {preview.data.count === 0
                            ? 'Aucun paiement trouvé'
                            : `${plural(preview.data.count, 'paiement')} trouvé${preview.data.count > 1 ? 's' : ''}`}
                        </p>
                        <ul className="mt-1.5 flex flex-col gap-1">
                          {preview.data.recent.map((r, i) => (
                            <li key={i} className="flex items-center gap-2 text-xs text-ink-2">
                              <span className="num w-12 shrink-0 text-ink-3">
                                {formatDay(r.date)}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{r.label}</span>
                              <span className="num shrink-0">
                                {formatMoney(r.amount, { decimals: 2 })}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {preview.data.other_charges.length > 0 && (
                          <p className="mt-2 text-xs text-loss">
                            Déjà rattachés à une autre charge :{' '}
                            {preview.data.other_charges
                              .map((o) => `${o.name} (${o.count})`)
                              .join(', ')}
                            . Précise le libellé ou indique une plage de montant.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </Part>

              <Part title="Échéance">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Récurrence">
                    <select
                      value={f.frequency}
                      onChange={(e) => set({ frequency: e.target.value as Freq, due_day: '' })}
                      className={inputCls}
                    >
                      {FREQS.map((k) => (
                        <option key={k} value={k}>
                          {FREQ_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label={f.frequency === 'hebdomadaire' ? 'Jour' : 'Jour d’échéance'}
                    hint={
                      charge && !f.due_day
                        ? `Déduit des paiements : ${dueLabel(charge)}.`
                        : 'Chaque paiement compte pour l’échéance la plus proche.'
                    }
                  >
                    <select
                      value={f.due_day}
                      onChange={(e) => set({ due_day: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">Automatique</option>
                      {f.frequency === 'hebdomadaire'
                        ? WEEKDAYS.map((w, i) => (
                            <option key={w} value={i + 1}>
                              {w}
                            </option>
                          ))
                        : Array.from({ length: 31 }, (_, i) => (
                            <option key={i} value={i + 1}>
                              {i === 0 ? '1er' : i + 1}
                            </option>
                          ))}
                    </select>
                  </Field>
                  {(f.frequency === 'annuel' || f.frequency === 'trimestriel') && (
                    <Field label={f.frequency === 'annuel' ? 'Mois' : 'Premier mois du cycle'}>
                      <select
                        value={f.due_month}
                        onChange={(e) => set({ due_month: e.target.value })}
                        className={inputCls}
                      >
                        <option value="">Automatique</option>
                        {MONTHS.map((m, i) => (
                          <option key={m} value={i + 1}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
                {charge && (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <label className="flex items-center gap-2 text-ink-2">
                      <input
                        type="checkbox"
                        role="switch"
                        checked={f.ended}
                        onChange={(e) => set({ ended: e.target.checked })}
                      />
                      Charge terminée
                    </label>
                    {f.ended && (
                      <label className="flex items-center gap-2 text-ink-2">
                        depuis le
                        <input
                          type="date"
                          value={f.ended_on}
                          onChange={(e) => set({ ended_on: e.target.value })}
                          className={cx(inputCls, 'w-40')}
                        />
                      </label>
                    )}
                  </div>
                )}
              </Part>
            </div>
            <div className="flex flex-col gap-3 border-t border-line px-6 py-4">
              {save.isError && <p className="text-sm text-loss">{save.error.message}</p>}
              <div className="flex items-center justify-between gap-3">
                {charge ? (
                  confirmDelete ? (
                    <span className="flex items-center gap-2 text-sm">
                      <span className="text-ink-2">
                        {charge.origin === 'detection'
                          ? 'Ne plus la suivre ?'
                          : 'Supprimer cette charge ?'}
                      </span>
                      <button
                        type="button"
                        onClick={() => remove.mutate()}
                        className="h-8 rounded-md bg-loss px-3 text-white hover:opacity-90"
                      >
                        Supprimer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="text-ink-2 hover:text-ink"
                      >
                        Non
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="text-sm text-ink-3 hover:text-loss"
                    >
                      {charge.origin === 'detection'
                        ? 'Ce n’est pas une charge'
                        : 'Supprimer la charge'}
                    </button>
                  )
                ) : (
                  <span />
                )}
                <span className="flex gap-2">
                  <button type="button" onClick={onClose} className={btn}>
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={save.isPending}
                    className={cx(btn, 'border-line-strong font-medium text-ink')}
                  >
                    {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </span>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Première lettre du nom, en majuscule : « L » pour Loyer, « É » pour Électricité. */
export function initials(name: string): string {
  const first = [...name.replace(/[^\p{L}\p{N}]/gu, '')][0];
  return first ? first.toUpperCase() : '·';
}

const chipStyle = (color: string) => ({
  background: `color-mix(in srgb, ${color} 24%, var(--surface))`,
  color: `color-mix(in srgb, ${color} 55%, var(--text))`,
  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 35%, transparent)`,
});

/** Pastille d'une charge : initiales sur sa couleur de catégorie, infobulle au survol et au focus. */
function ChargeChip({
  s,
  amount,
  onSelect,
}: {
  s: SubscriptionItemT;
  amount: number;
  onSelect: () => void;
}) {
  const color = s.category?.color ?? 'var(--text-3)';
  return (
    <Tooltip.Root delayDuration={100}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          aria-label={`${s.name}, ${formatMoney(String(amount), { decimals: 0 })}`}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-transform outline-none hover:scale-110 focus-visible:ring-2 focus-visible:ring-accent-line"
          style={chipStyle(color)}
        >
          {initials(s.name)}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={6}
          className="z-50 min-w-40 rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-pop fade-in"
        >
          <p className="flex items-center justify-between gap-3">
            <span className="font-medium">{s.name}</span>
            <span className="num font-semibold">
              {formatMoney(String(amount), { decimals: 0 })}
            </span>
          </p>
          <p className="text-xs text-ink-3">
            {FREQ_LABEL[s.frequency]}, {dueLabel(s)}
            {s.category ? ` · ${s.category.name}` : ''}
          </p>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Ligne de la liste latérale : pastille, nom, échéance, montant. */
function ChargeLine({ s, amount }: { s: SubscriptionItemT; amount: number }) {
  return (
    <li className="flex items-center gap-2.5 py-1.5">
      <span
        aria-hidden
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
        style={chipStyle(s.category?.color ?? 'var(--text-3)')}
      >
        {initials(s.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{s.name}</span>
        <span className="block truncate text-xs text-ink-3">
          {FREQ_LABEL[s.frequency]}, {dueLabel(s)}
        </span>
      </span>
      <span className="num shrink-0 text-sm font-medium">
        {formatMoney(String(amount), { decimals: 0 })}
      </span>
    </li>
  );
}

/**
 * Mois type (D91) : une case par jour, chaque charge active placée à son jour d'échéance habituel
 * sous forme de pastille (initiales, couleur de sa catégorie). Survol ou focus : le détail ; clic sur
 * un jour : ses charges.
 */
export function TypicalMonth({
  items,
  upcoming,
}: {
  items: SubscriptionItemT[];
  upcoming: { date: string; subscription_id: string; name: string; amount: { amount: string } }[];
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const active = items.filter((s) => s.status === 'actif' || s.status === 'a_arreter');
  const monthly = active.filter((s) => s.frequency === 'mensuel');
  const others = active.filter((s) => s.frequency === 'trimestriel' || s.frequency === 'annuel');
  const weekly = active.filter((s) => s.frequency === 'hebdomadaire');
  const amount = (s: SubscriptionItemT) => Number(s.expected_amount ?? s.amount.amount);
  const byDay = new Map<number, SubscriptionItemT[]>();
  for (const s of [...monthly, ...others])
    byDay.set(s.due_day, [...(byDay.get(s.due_day) ?? []), s]);
  for (const l of byDay.values()) l.sort((a, b) => amount(b) - amount(a));
  const total =
    monthly.reduce((a, s) => a + amount(s), 0) +
    weekly.reduce((a, s) => a + (amount(s) * 52) / 12, 0);
  const list = selected ? (byDay.get(selected) ?? []) : [];
  const byId = new Map(items.map((s) => [s.id, s]));
  const next = upcoming.slice(0, 3);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink-2">
          Total d’un mois type{' '}
          <span className="num ml-1 text-base font-semibold text-ink">
            {formatMoney(String(total), { decimals: 0 })}
          </span>
          {others.length > 0 && (
            <span className="text-xs text-ink-3"> · hors charges trimestrielles et annuelles</span>
          )}
        </p>
        {/* Mobile : une liste par jour, plus lisible qu'une grille serrée. */}
        <ul className="flex flex-col divide-y divide-line md:hidden" aria-label="Charges par jour">
          {[...byDay.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([d, charges]) => (
              <li key={d} className="flex items-start gap-3 py-2">
                <span className="num w-8 shrink-0 pt-1 text-sm font-medium text-ink-2">
                  {d === 1 ? '1er' : d}
                </span>
                <ul className="flex min-w-0 flex-1 flex-col">
                  {charges.map((s) => (
                    <ChargeLine key={s.id} s={s} amount={amount(s)} />
                  ))}
                </ul>
              </li>
            ))}
        </ul>
        <ol className="hidden grid-cols-7 gap-1.5 md:grid" aria-label="Jours du mois type">
          {Array.from({ length: 31 }, (_, i) => {
            const d = i + 1;
            const charges = byDay.get(d) ?? [];
            const shown = charges.slice(0, charges.length > 3 ? 2 : 3);
            const more = charges.length - shown.length;
            const isSel = selected === d;
            return (
              <li
                key={d}
                onClick={() => charges.length && setSelected(isSel ? null : d)}
                className={cx(
                  'flex min-h-12 flex-col gap-1 rounded-md border p-1 transition-colors sm:min-h-14 sm:p-1.5',
                  charges.length
                    ? 'cursor-pointer border-line bg-surface-2/60 hover:border-line-strong'
                    : 'border-transparent',
                  isSel && 'border-accent-line',
                )}
              >
                <span
                  className={cx(
                    'num text-[11px] leading-none',
                    charges.length ? 'font-medium text-ink-2' : 'text-ink-3',
                  )}
                >
                  {d}
                </span>
                {charges.length === 1 && (
                  <span className="flex items-center gap-1.5">
                    <ChargeChip
                      s={charges[0]!}
                      amount={amount(charges[0]!)}
                      onSelect={() => setSelected(d)}
                    />
                    <span className="num hidden truncate text-xs font-medium text-ink-2 md:inline">
                      {formatMoney(String(amount(charges[0]!)), { decimals: 0 })}
                    </span>
                  </span>
                )}
                {charges.length > 1 && (
                  <span className="flex flex-wrap items-center gap-0.5">
                    {shown.map((s) => (
                      <ChargeChip
                        key={s.id}
                        s={s}
                        amount={amount(s)}
                        onSelect={() => setSelected(d)}
                      />
                    ))}
                    {more > 0 && (
                      <span className="num px-0.5 text-[10px] font-medium text-ink-3">+{more}</span>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="hidden flex-col gap-1 md:flex lg:border-l lg:border-line lg:pl-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">
            {selected ? `Le ${selected === 1 ? '1er' : selected}` : 'Prochains prélèvements'}
          </p>
          {selected && (
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="text-xs text-ink-3 hover:text-ink"
            >
              Fermer
            </button>
          )}
        </div>
        {selected ? (
          <ul className="flex flex-col divide-y divide-line">
            {list.map((s) => (
              <ChargeLine key={s.id} s={s} amount={amount(s)} />
            ))}
          </ul>
        ) : next.length === 0 ? (
          <p className="text-sm text-ink-3">Aucun prélèvement dans les 30 jours.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {next.map((u) => {
              const s = byId.get(u.subscription_id);
              return (
                <li
                  key={`${u.subscription_id}-${u.date}`}
                  className="flex items-center gap-2.5 py-1.5"
                >
                  <span className="num w-12 shrink-0 text-xs text-ink-3">{formatDay(u.date)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{s?.name ?? u.name}</span>
                  <span className="num shrink-0 text-sm font-medium">
                    {formatMoney(u.amount.amount, { decimals: 0 })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
