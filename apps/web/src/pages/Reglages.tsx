import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  ACCOUNT_ROLES,
  D,
  ROLE_LABELS,
  todayParis,
  type AccountItemT,
  type ImportBatchItemT,
} from '@popoche/core';
import { RuleForm, RulesList } from '../components/rules';
import { PageHeader } from '../components/shell';
import {
  Badge,
  ErrorState,
  Money,
  Pct,
  Section,
  Segmented,
  Skeleton,
  Swatch,
  cx,
} from '../components/ui';
import { api, type TaxonomyItemT } from '../lib/api';
import { shareDecimals } from '../lib/format';
import { usePrefs, type ThemePref } from '../lib/prefs';

const inputCls =
  'h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent-line';
const btnCls =
  'h-8 rounded-md border border-line px-3 text-sm text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40';
const dateTime = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
});

const SECTIONS = [
  { id: 'regles', label: 'Règles' },
  { id: 'taxonomies', label: 'Classes et catégories' },
  { id: 'comptes', label: 'Comptes' },
  { id: 'api', label: 'Accès API' },
  { id: 'imports', label: 'Journal des imports' },
  { id: 'analyse', label: 'Analyse' },
  { id: 'apparence', label: 'Apparence' },
  { id: 'export', label: 'Export' },
];

export function ReglagesPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Réglages">
        <button
          type="button"
          className={btnCls}
          onClick={async () => {
            await api.logout();
            qc.clear();
            void navigate({ to: '/connexion' });
          }}
        >
          Se déconnecter
        </button>
      </PageHeader>
      <nav aria-label="Sections des réglages" className="-mt-2 flex gap-1 overflow-x-auto pb-1">
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="h-8 shrink-0 rounded-md px-3 text-sm leading-8 text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            {s.label}
          </a>
        ))}
      </nav>
      <Rules />
      <Taxonomies />
      <Accounts />
      <Tokens />
      <Imports />
      <Analysis />
      <Appearance />
      <Section title="Export des données" className="scroll-mt-20">
        <div id="export" className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-sm text-ink-2">
            Toute la source de vérité (comptes, mouvements, prix, taux, valorisations, abonnements,
            taxonomies) au format JSON, pour la sauvegarde et la portabilité.
          </p>
          <a
            href="/v1/export"
            download
            className={cx(btnCls, 'inline-flex items-center font-medium text-ink')}
          >
            Télécharger l’export JSON
          </a>
        </div>
      </Section>
    </div>
  );
}

function TaxonomyList({
  kind,
  items,
}: {
  kind: 'asset-classes' | 'categories';
  items: TaxonomyItemT[];
}) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      key,
      patch,
    }: {
      key: string;
      patch: { name?: string; color?: string; order?: number };
    }) => api.patchTaxonomy(kind, key, patch),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const move = (i: number, dir: -1 | 1) => {
    const a = items[i];
    const b = items[i + dir];
    if (!a || !b) return;
    m.mutate({ key: a.key, patch: { order: b.order } });
    m.mutate({ key: b.key, patch: { order: a.order } });
  };
  return (
    <ul className="flex flex-col">
      {items.map((c, i) => (
        <li
          key={c.key}
          className="flex items-center gap-2 border-b border-line py-1.5 last:border-0"
        >
          <label className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-surface-2">
            <span className="sr-only">Couleur de {c.name}</span>
            <Swatch color={c.color} className="size-4 rounded-[4px]" />
            <input
              type="color"
              defaultValue={c.color}
              onBlur={(e) =>
                e.target.value.toUpperCase() !== c.color.toUpperCase() &&
                m.mutate({ key: c.key, patch: { color: e.target.value.toUpperCase() } })
              }
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
          <input
            aria-label={`Nom de ${c.key}`}
            defaultValue={c.name}
            onBlur={(e) =>
              e.target.value.trim() &&
              e.target.value !== c.name &&
              m.mutate({ key: c.key, patch: { name: e.target.value.trim() } })
            }
            className={cx(
              inputCls,
              'min-w-0 flex-1 border-transparent bg-transparent hover:border-line',
            )}
          />
          <div className="flex shrink-0">
            <button
              type="button"
              aria-label={`Monter ${c.name}`}
              disabled={i === 0}
              onClick={() => move(i, -1)}
              className="size-7 rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`Descendre ${c.name}`}
              disabled={i === items.length - 1}
              onClick={() => move(i, 1)}
              className="size-7 rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink disabled:opacity-30"
            >
              ↓
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Rules() {
  return (
    <Section title="Règles de classement" className="scroll-mt-20">
      <div id="regles" className="flex flex-col gap-5">
        <p className="max-w-2xl text-sm text-ink-2">
          Facultatif : le classement est automatique. Une règle force la catégorie ou l’abonnement
          des lignes dont le libellé contient un motif, sur tout l’historique.
        </p>
        <RulesList />
        <div className="rounded-md border border-line p-3">
          <RuleForm />
        </div>
      </div>
    </Section>
  );
}

function Taxonomies() {
  const classes = useQuery({ queryKey: ['asset-classes'], queryFn: api.assetClasses });
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  return (
    <Section title="Classes d’actifs et catégories" className="scroll-mt-20">
      <div id="taxonomies" className="grid gap-8 lg:grid-cols-3">
        <div>
          <h3 className="mb-2 text-sm font-medium text-ink-2">Classes d’actifs</h3>
          {classes.data ? (
            <TaxonomyList kind="asset-classes" items={classes.data} />
          ) : (
            <Skeleton className="h-64" />
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-ink-2">Catégories de dépenses</h3>
          {cats.data ? (
            <TaxonomyList kind="categories" items={cats.data.filter((c) => c.kind === 'depense')} />
          ) : (
            <Skeleton className="h-64" />
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-ink-2">Catégories de revenus</h3>
          {cats.data ? (
            <TaxonomyList kind="categories" items={cats.data.filter((c) => c.kind === 'revenu')} />
          ) : (
            <Skeleton className="h-32" />
          )}
        </div>
      </div>
    </Section>
  );
}

/** Quote-part datée : périodes « à partir du … : x % ». Avant la première : 100 %. */
function OwnershipEditor({
  account,
  onSave,
  onCancel,
  pending,
}: {
  account: AccountItemT;
  onSave: (o: AccountItemT['ownership']) => void;
  onCancel: () => void;
  pending: boolean;
}) {
  const [rows, setRows] = useState(
    account.ownership.map((p) => ({ from: p.from, pct: new D(p.share).times(100).toFixed() })),
  );
  const valid = rows.every(
    (r) =>
      /^\d{4}-\d{2}-\d{2}$/.test(r.from) &&
      /^\d+([.,]\d+)?$/.test(r.pct) &&
      new D(r.pct.replace(',', '.')).lte(100),
  );
  const set = (i: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="col-span-full rounded-lg bg-surface-2/60 p-3 text-sm">
      <p className="mb-2 text-ink-2">
        Part du compte qui vous appartient. Avant la première date : 100 %. Tous les chiffres du
        compte sont ramenés à cette part.
      </p>
      <ul className="mb-2 flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <span className="text-ink-3">À partir du</span>
            <input
              type="date"
              aria-label="Date de début"
              value={r.from}
              onChange={(e) => set(i, { from: e.target.value })}
              className={inputCls}
            />
            <input
              inputMode="decimal"
              aria-label="Quote-part en pourcent"
              value={r.pct}
              onChange={(e) => set(i, { pct: e.target.value })}
              className={cx(inputCls, 'num w-20 text-right')}
            />
            <span className="text-ink-3">%</span>
            <button
              type="button"
              onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              className="text-ink-3 hover:text-ink"
            >
              Retirer
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setRows((rs) => [...rs, { from: todayParis(), pct: '50' }])}
          className="text-ink-2 hover:text-ink"
        >
          + Ajouter une période
        </button>
        <span className="flex-1" />
        <button type="button" onClick={onCancel} className="text-ink-2 hover:text-ink">
          Annuler
        </button>
        <button
          type="button"
          disabled={!valid || pending}
          onClick={() =>
            onSave(
              rows.map((r) => ({
                from: r.from,
                share: new D(r.pct.replace(',', '.')).div(100).toFixed(),
              })),
            )
          }
          className="rounded-md bg-ink px-3 py-1.5 font-medium text-surface disabled:opacity-40"
        >
          Enregistrer
        </button>
      </div>
    </div>
  );
}

function Accounts() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['accounts'], queryFn: api.accounts });
  const m = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: {
        role?: AccountItemT['role'];
        hidden?: boolean;
        ownership?: AccountItemT['ownership'];
      };
    }) => api.patchAccount(id, patch),
    onSuccess: () => void qc.invalidateQueries(),
  });
  return (
    <Section title="Comptes" className="scroll-mt-20">
      <div id="comptes">
        {q.isError ? (
          <ErrorState error={q.error} />
        ) : !q.data ? (
          <Skeleton className="h-64" />
        ) : (
          <ul className="flex flex-col">
            {q.data.map((a) => (
              <li
                key={a.id}
                className={cx(
                  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line py-2.5 last:border-0 sm:grid-cols-[minmax(0,1fr)_120px_90px_150px_110px]',
                  a.hidden && 'opacity-60',
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{a.name}</span>
                  <span className="block truncate text-xs text-ink-3">
                    {[a.institution, a.envelope, a.currency !== 'EUR' ? a.currency : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="text-right text-sm">
                  <Money value={a.value.amount} />
                  {a.share_pct !== '100.00' && (
                    <span className="block text-xs text-ink-3">
                      <Pct
                        value={a.share_pct}
                        signed={false}
                        decimals={shareDecimals(a.share_pct)}
                      />{' '}
                      de <Money value={a.total_value.amount} />
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-expanded={editing === a.id}
                  aria-label={`Quote-part de ${a.name}`}
                  onClick={() => setEditing(editing === a.id ? null : a.id)}
                  className={cx(inputCls, 'num text-right')}
                >
                  <Pct value={a.share_pct} signed={false} decimals={shareDecimals(a.share_pct)} />
                </button>
                <select
                  aria-label={`Rôle de ${a.name}`}
                  value={a.role}
                  onChange={(e) =>
                    m.mutate({ id: a.id, patch: { role: e.target.value as AccountItemT['role'] } })
                  }
                  className={inputCls}
                >
                  {ACCOUNT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <label className="flex items-center justify-end gap-2 text-sm text-ink-2">
                  <input
                    type="checkbox"
                    checked={!a.hidden}
                    onChange={(e) => m.mutate({ id: a.id, patch: { hidden: !e.target.checked } })}
                    className="size-4 accent-[var(--accent)]"
                  />
                  Visible
                </label>
                {editing === a.id && (
                  <OwnershipEditor
                    account={a}
                    onSave={(ownership) =>
                      m.mutate(
                        { id: a.id, patch: { ownership } },
                        { onSuccess: () => setEditing(null) },
                      )
                    }
                    onCancel={() => setEditing(null)}
                    pending={m.isPending}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

type Access = 'read' | 'write';
const ACCESS: Record<Access, { label: string; detail: string }> = {
  read: {
    label: 'read',
    detail: 'Consulter uniquement. Aucune donnée ne peut être ajoutée, modifiée ni supprimée.',
  },
  write: {
    label: 'write',
    detail:
      'Consulter et modifier : importer, annuler des lots, changer comptes et réglages. Seule la gestion des jetons reste réservée à l’interface.',
  },
};
const accessOf = (scopes: readonly string[]): Access =>
  scopes.includes('write') ? 'write' : 'read';

/** Toujours read et write : actif = plein avec ✓, inactif = vide, barré, avec ✕. */
function Scope({ name, on }: { name: string; on: boolean }) {
  return (
    <span
      className={cx(
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-xs font-medium',
        on ? 'bg-accent-soft text-accent' : 'border border-line text-ink-3 line-through',
      )}
    >
      <span aria-hidden>{on ? '✓' : '✕'}</span>
      {name}
    </span>
  );
}

function AccessBadge({ access }: { access: Access }) {
  return (
    <span
      className="inline-flex gap-1"
      aria-label={access === 'write' ? 'read et write' : 'read seulement'}
    >
      <Scope name="read" on />
      <Scope name="write" on={access === 'write'} />
    </span>
  );
}

/** Presse-papiers : l'API moderne n'existe qu'en contexte sécurisé (HTTPS, localhost). Repli pour HTTP sur le LAN. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Repli ci-dessous.
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function Tokens() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tokens'], queryFn: api.tokens });
  const [name, setName] = useState('');
  const [access, setAccess] = useState<Access>('read');
  const [created, setCreated] = useState<{ token: string; name: string; access: Access } | null>(
    null,
  );
  const [copy, setCopy] = useState<'idle' | 'ok' | 'fail'>('idle');
  const create = useMutation({
    mutationFn: () =>
      api.createToken(name.trim(), access === 'write' ? ['read', 'write'] : ['read']),
    onSuccess: (t) => {
      setCreated({ token: t.token, name: name.trim(), access });
      setCopy('idle');
      setName('');
      void qc.invalidateQueries({ queryKey: ['tokens'] });
    },
  });
  const revoke = useMutation({
    mutationFn: api.revokeToken,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tokens'] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate();
  };
  return (
    <Section title="Accès API" className="scroll-mt-20">
      <div id="api" className="flex flex-col gap-4">
        <p className="max-w-2xl text-sm text-ink-2">
          Jetons pour les agents (MCP, addons d’import). Documentation :{' '}
          <a href="/docs" className="text-accent underline underline-offset-2">
            /docs
          </a>{' '}
          ·{' '}
          <a href="/llms.txt" className="text-accent underline underline-offset-2">
            /llms.txt
          </a>
        </p>
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Nom du jeton"
            placeholder="Nom du jeton (ex. agent-import)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={cx(inputCls, 'w-64')}
          />
          <Segmented
            label="Droits du jeton"
            value={access}
            onChange={setAccess}
            options={[
              { value: 'read', label: ACCESS.read.label },
              { value: 'write', label: ACCESS.write.label },
            ]}
          />
          <button
            type="submit"
            disabled={!name.trim() || create.isPending}
            className={cx(btnCls, 'font-medium text-ink')}
          >
            Créer le jeton
          </button>
        </form>
        <p className={cx('-mt-2 text-sm', 'text-ink-3')}>{ACCESS[access].detail}</p>
        {created && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-md border border-accent-line/50 bg-accent-soft px-3 py-3 text-sm"
          >
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Jeton « {created.name} » créé</span>
              <AccessBadge access={created.access} />
            </p>
            <p>Copiez-le maintenant : il ne sera plus affiché.</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-surface px-2 py-1 font-mono text-xs break-all select-all">
                {created.token}
              </code>
              <button
                type="button"
                className={cx(btnCls, copy === 'ok' && 'text-gain')}
                onClick={() =>
                  void copyText(created.token).then((ok) => setCopy(ok ? 'ok' : 'fail'))
                }
              >
                {copy === 'ok' ? 'Copié ✓' : 'Copier'}
              </button>
              <button type="button" className={btnCls} onClick={() => setCreated(null)}>
                J’ai copié
              </button>
            </div>
            {copy === 'fail' && (
              <p className="text-loss">
                Copie automatique impossible : sélectionnez le jeton puis ⌘C.
              </p>
            )}
          </div>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col">
            {q.data.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center gap-3 border-b border-line py-2 text-sm last:border-0"
              >
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{t.name}</span>{' '}
                  <code className="text-xs text-ink-3">{t.prefix}…</code>
                </span>
                <AccessBadge access={accessOf(t.scopes)} />
                <span className="text-xs text-ink-3">
                  {t.last_used_at
                    ? `Utilisé le ${dateTime.format(new Date(t.last_used_at))}`
                    : 'Jamais utilisé'}
                </span>
                <button
                  type="button"
                  onClick={() => revoke.mutate(t.id)}
                  className="h-7 rounded-md px-2 text-sm text-loss hover:bg-loss-soft"
                >
                  Révoquer
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function statsLine(b: ImportBatchItemT): string {
  let c = 0;
  let u = 0;
  let n = 0;
  let e = 0;
  for (const s of Object.values(b.stats)) {
    c += s.created;
    u += s.updated;
    n += s.unchanged;
    e += s.errors;
  }
  return `${c} créés · ${u} modifiés · ${n} inchangés${e ? ` · ${e} erreurs` : ''}`;
}

function Imports() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['batches'], queryFn: api.batches });
  const [confirm, setConfirm] = useState<ImportBatchItemT | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelBatch(id),
    onSuccess: () => {
      setConfirm(null);
      void qc.invalidateQueries();
    },
  });
  return (
    <Section title="Journal des imports" className="scroll-mt-20">
      <div id="imports">
        {q.isError ? (
          <ErrorState error={q.error} />
        ) : !q.data ? (
          <Skeleton className="h-40" />
        ) : q.data.length === 0 ? (
          <p className="text-sm text-ink-2">Aucun lot importé.</p>
        ) : (
          <ul className="flex flex-col">
            {q.data.map((b) => (
              <li
                key={b.id}
                className={cx(
                  'flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5 last:border-0',
                  b.status === 'annule' && 'opacity-55',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {b.label ?? 'Lot sans libellé'}
                  </span>
                  <span className="block truncate text-xs text-ink-3">
                    {dateTime.format(new Date(b.created_at))} · source {b.source}
                    {b.token_name ? ` · ${b.token_name}` : ''}
                  </span>
                </span>
                <span className="num text-xs text-ink-2">{statsLine(b)}</span>
                {b.status === 'annule' ? (
                  <Badge>Annulé</Badge>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirm(b)}
                    className="h-7 rounded-md px-2 text-sm text-ink-2 hover:bg-loss-soft hover:text-loss"
                  >
                    Annuler le lot
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog.Root open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] fade-in" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-surface p-6 shadow-pop fade-in">
            <Dialog.Title className="text-lg font-semibold">Annuler ce lot ?</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-ink-2">
              « {confirm?.label ?? 'Lot sans libellé'} » sera entièrement retiré : créations
              supprimées, modifications restaurées. Les chiffres seront recalculés.
            </Dialog.Description>
            {cancel.isError && (
              <div className="mt-3">
                <ErrorState error={cancel.error} />
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Dialog.Close className={btnCls}>Garder</Dialog.Close>
              <button
                type="button"
                disabled={cancel.isPending}
                onClick={() => confirm && cancel.mutate(confirm.id)}
                className="h-8 rounded-md bg-loss px-3 text-sm font-medium text-white disabled:opacity-50 dark:text-[var(--bg)]"
              >
                {cancel.isPending ? 'Annulation…' : 'Annuler le lot'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}

function Analysis() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const [draft, setDraft] = useState<string | null>(null);
  const saved = q.data?.analysis_start ?? '';
  const value = draft ?? saved;
  const m = useMutation({
    mutationFn: (analysis_start: string | null) => api.patchSettings({ analysis_start }),
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries();
    },
  });
  return (
    <Section title="Analyse" className="scroll-mt-20">
      <div id="analyse">
        <Row label="Date de début d’analyse">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Date de début d’analyse"
              value={value}
              max={todayParis()}
              onChange={(e) => setDraft(e.target.value)}
              className={inputCls}
            />
            <button
              type="button"
              className={btnCls}
              disabled={m.isPending || value === saved}
              onClick={() => m.mutate(value || null)}
            >
              Enregistrer
            </button>
            {saved && (
              <button
                type="button"
                className={btnCls}
                disabled={m.isPending}
                onClick={() => m.mutate(null)}
              >
                Retirer
              </button>
            )}
          </div>
        </Row>
        <p className="pt-2 text-sm text-ink-3">
          La période « Tout » part de cette date. Sans date, elle part du premier mouvement. Les
          données plus anciennes sont conservées.
        </p>
        {m.isError && <p className="pt-2 text-sm text-loss">{(m.error as Error).message}</p>}
      </div>
    </Section>
  );
}

function Appearance() {
  const { theme, setTheme, discreet, toggleDiscreet } = usePrefs();
  return (
    <Section title="Apparence" className="scroll-mt-20">
      <div id="apparence">
        <Row label="Thème">
          <Segmented<ThemePref>
            label="Thème"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: 'Système' },
              { value: 'light', label: 'Clair' },
              { value: 'dark', label: 'Sombre' },
            ]}
          />
        </Row>
        <Row label="Mode discret (touche D)">
          <Segmented
            label="Mode discret"
            value={discreet ? 'on' : 'off'}
            onChange={(v) => (v === 'on') !== discreet && toggleDiscreet()}
            options={[
              { value: 'off', label: 'Montants visibles' },
              { value: 'on', label: 'Montants masqués' },
            ]}
          />
        </Row>
      </div>
    </Section>
  );
}
