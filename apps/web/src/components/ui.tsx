import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as Tooltip from '@radix-ui/react-tooltip';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { MASK, formatMoney, formatPct, tone } from '../lib/format';
import { usePrefs } from '../lib/prefs';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

/** Montant : masqué en mode discret (les pourcentages restent visibles). */
export function Money({
  value,
  decimals = 2,
  signed = false,
  colored = false,
  className,
}: {
  value: string;
  decimals?: number;
  signed?: boolean;
  colored?: boolean;
  className?: string;
}) {
  const { discreet } = usePrefs();
  const t = tone(value);
  return (
    <span
      className={cx(
        'num whitespace-nowrap',
        colored && t === 'gain' && 'text-gain',
        colored && t === 'loss' && 'text-loss',
        className,
      )}
      aria-label={discreet ? 'Montant masqué' : undefined}
    >
      {discreet ? MASK : formatMoney(value, { decimals, signed })}
    </span>
  );
}

export function Pct({
  value,
  signed = true,
  colored = false,
  decimals,
  className,
}: {
  value: string | null;
  signed?: boolean;
  colored?: boolean;
  decimals?: number;
  className?: string;
}) {
  const t = tone(value);
  return (
    <span
      className={cx(
        'num whitespace-nowrap',
        colored && t === 'gain' && 'text-gain',
        colored && t === 'loss' && 'text-loss',
        className,
      )}
    >
      {formatPct(value, { signed, decimals })}
    </span>
  );
}

/** Paire « montant · % » signée et colorée (gains/pertes toujours doublés d'un signe). */
export function Delta({
  amount,
  pct,
  decimals = 2,
  className,
}: {
  amount: string;
  pct: string | null;
  decimals?: number;
  className?: string;
}) {
  return (
    <span className={cx('inline-flex items-baseline gap-2', className)}>
      <Money value={amount} decimals={decimals} signed colored />
      <Pct value={pct} colored className="text-[0.92em]" />
    </span>
  );
}

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Root delayDuration={150}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={`Définition : ${label}`}
          className="inline-flex size-4 items-center justify-center rounded-full border border-line-strong text-xs leading-none font-semibold text-ink-3 hover:text-ink-2"
        >
          ?
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          className="z-50 max-w-64 rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink-2 shadow-pop fade-in"
        >
          {children}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * Élément porteur d'une explication : infobulle sobre au survol, au focus clavier et au toucher,
 * sans icône. L'élément entier est la cible.
 */
export function Hint({
  tip,
  children,
  className,
}: {
  tip: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen} delayDuration={150}>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          onClick={() => setOpen((o) => !o)}
          className={cx('cursor-help rounded-sm', className)}
        >
          {children}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="bottom"
          align="end"
          sideOffset={6}
          className="z-50 max-w-64 rounded-md border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-ink-2 shadow-pop fade-in"
        >
          {tip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  stretch = false,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly { value: T; label: ReactNode; title?: string }[];
  label: string;
  size?: 'sm' | 'md';
  /** Sur mobile, occupe toute la largeur (segments égaux). */
  stretch?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      aria-label={label}
      className={cx(
        'inline-flex shrink-0 items-center rounded-md border border-line bg-surface-2 p-0.5',
        stretch && 'w-full sm:w-auto',
        className,
      )}
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          title={o.title}
          className={cx(
            'num rounded-[5px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink',
            'data-[state=on]:bg-surface data-[state=on]:text-ink data-[state=on]:shadow-[0_0_0_1px_var(--border),0_1px_1px_rgb(0_0_0/0.04)]',
            size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
            stretch && 'flex-1 px-0 sm:flex-none sm:px-3',
          )}
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />;
}

export function Section({
  title,
  aside,
  children,
  className,
}: {
  /** Sans titre : l'en-tête ne garde que `aside`, aligné à droite. */
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('card p-4 sm:p-6', className)}>
      {(title || aside) && (
        <header className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-3">
          {title ? (
            <h2 className="text-lg font-semibold tracking-[-0.015em]">{title}</h2>
          ) : (
            <span />
          )}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="max-w-sm text-sm text-ink-2">{children}</p>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-md border border-loss/30 bg-loss-soft px-4 py-3 text-sm"
    >
      <p className="font-medium text-loss">
        {e?.body?.message ?? (error instanceof Error ? error.message : 'Erreur inattendue.')}
      </p>
      {e?.body?.hint && <p className="text-ink-2">{e.body.hint}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="text-sm font-medium text-ink underline underline-offset-2"
        >
          Réessayer
        </button>
      )}
    </div>
  );
}

export function Swatch({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('inline-block size-2.5 shrink-0 rounded-[3px]', className)}
      style={{ background: color }}
    />
  );
}

export function Badge({
  children,
  tone: t = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'loss' | 'gain';
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap',
        t === 'neutral' && 'bg-surface-2 text-ink-2',
        t === 'accent' && 'bg-accent-soft text-accent',
        t === 'loss' && 'bg-loss-soft text-loss',
        t === 'gain' && 'bg-gain-soft text-gain',
        className,
      )}
    >
      {children}
    </span>
  );
}
