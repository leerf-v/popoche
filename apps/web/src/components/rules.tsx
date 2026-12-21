import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type RuleInputT, type TaxonomyItemT } from '../lib/api';
import { ErrorState, Skeleton, Swatch, cx } from './ui';

const inputCls =
  'h-8 min-w-0 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent-line';
const btnCls =
  'h-8 rounded-md border border-line px-3 text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40';

export function CategoryOptions({ items }: { items: TaxonomyItemT[] }) {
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

/** Après une règle : tout ce qui dépend du classement est relu (elle s'applique à l'historique). */
function useInvalidateClassification() {
  const qc = useQueryClient();
  return () => {
    for (const k of ['rules', 'unclassified', 'cashflow', 'trend', 'subscriptions'])
      void qc.invalidateQueries({ queryKey: [k] });
  };
}

/** Formulaire de règle : « libellé contient X (ou regex) → catégorie et/ou abonnement ». */
export function RuleForm({
  initial,
  onDone,
  submitLabel = 'Ajouter la règle',
}: {
  initial?: Partial<RuleInputT>;
  onDone?: () => void;
  submitLabel?: string;
}) {
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, staleTime: 300_000 });
  const refresh = useInvalidateClassification();
  const [pattern, setPattern] = useState(initial?.pattern ?? '');
  const [isRegex, setIsRegex] = useState(initial?.is_regex ?? false);
  const [category, setCategory] = useState(initial?.category ?? '');
  const [merchant, setMerchant] = useState(initial?.merchant ?? '');
  const create = useMutation({
    mutationFn: () =>
      api.createRule({
        pattern: pattern.trim(),
        is_regex: isRegex,
        category: category || null,
        merchant: merchant.trim() || null,
      }),
    onSuccess: () => {
      refresh();
      setPattern('');
      setCategory('');
      setMerchant('');
      onDone?.();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 basis-48 items-center gap-2">
          <span className="shrink-0 text-sm text-ink-2">
            Libellé {isRegex ? 'correspond à' : 'contient'}
          </span>
          <input
            required
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder={isRegex ? 'ex. streaming|video' : 'ex. epicerie'}
            className={cx(inputCls, 'flex-1', isRegex && 'font-mono')}
          />
        </label>
        <label className="flex items-center gap-1.5 text-sm text-ink-2">
          <input type="checkbox" checked={isRegex} onChange={(e) => setIsRegex(e.target.checked)} />
          Regex
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-2">→</span>
        <select
          aria-label="Catégorie"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className={inputCls}
        >
          <option value="">Catégorie inchangée</option>
          <CategoryOptions items={cats.data ?? []} />
        </select>
        <input
          aria-label="Abonnement ou marchand"
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          placeholder="Abonnement (ex. Netflix)"
          className={cx(inputCls, 'basis-48')}
        />
        <button
          type="submit"
          className={cx(btnCls, 'font-medium text-ink')}
          disabled={create.isPending}
        >
          {create.isPending ? 'Application…' : submitLabel}
        </button>
      </div>
      {create.isError && <p className="text-sm text-loss">{create.error.message}</p>}
    </form>
  );
}

/** Liste ordonnée des règles : la première qui correspond l'emporte. */
export function RulesList() {
  const q = useQuery({ queryKey: ['rules'], queryFn: api.rules });
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories, staleTime: 300_000 });
  const refresh = useInvalidateClassification();
  const move = useMutation({
    mutationFn: ({ id, position }: { id: string; position: number }) =>
      api.patchRule(id, { position }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteRule(id),
    onSuccess: refresh,
  });
  const cat = (key: string | null) => cats.data?.find((c) => c.key === key);
  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <Skeleton className="h-24" />;
  if (q.data.length === 0)
    return (
      <p className="text-sm text-ink-2">
        Aucune règle. Les dépenses gardent la catégorie donnée à l’import.
      </p>
    );
  return (
    <ol className="flex flex-col">
      {q.data.map((r, i) => (
        <li
          key={r.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 last:border-0"
        >
          <span className="num w-5 text-xs text-ink-3">{i + 1}</span>
          <span className="min-w-0 flex-1 text-sm">
            <span className="text-ink-2">{r.is_regex ? 'correspond à ' : 'contient '}</span>
            <span className={cx('font-medium', r.is_regex && 'font-mono')}>{r.pattern}</span>
            <span className="text-ink-2"> → </span>
            {r.category && (
              <span className="inline-flex items-center gap-1.5">
                {cat(r.category) && <Swatch color={cat(r.category)!.color} />}
                {cat(r.category)?.name ?? r.category}
              </span>
            )}
            {r.category && r.merchant && <span className="text-ink-2"> · </span>}
            {r.merchant && <span>abonnement {r.merchant}</span>}
          </span>
          <span className="num text-xs text-ink-3">{r.matches} lignes</span>
          <span className="flex gap-1">
            <button
              type="button"
              aria-label="Monter"
              disabled={i === 0}
              onClick={() => move.mutate({ id: r.id, position: i - 1 })}
              className={cx(btnCls, 'h-7 px-2')}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Descendre"
              disabled={i === q.data.length - 1}
              onClick={() => move.mutate({ id: r.id, position: i + 1 })}
              className={cx(btnCls, 'h-7 px-2')}
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => remove.mutate(r.id)}
              className="h-7 rounded-md px-2 text-sm text-ink-2 hover:bg-loss-soft hover:text-loss"
            >
              Supprimer
            </button>
          </span>
        </li>
      ))}
    </ol>
  );
}
