import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { useEffect, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { RANGES, type Range } from '@popoche/core';
import { UNAUTHORIZED_EVENT, api } from '../lib/api';
import { usePrefs, type ThemePref } from '../lib/prefs';
import {
  IconEye,
  IconEyeOff,
  IconFlows,
  IconInvest,
  IconMoon,
  IconSettings,
  IconSubs,
  IconSun,
  IconSystem,
  IconWealth,
} from './icons';
import { Segmented, cx } from './ui';

const NAV: {
  to: '/' | '/investissements' | '/flux' | '/abonnements';
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}[] = [
  { to: '/', label: 'Patrimoine', icon: IconWealth },
  { to: '/investissements', label: 'Investissements', icon: IconInvest },
  { to: '/flux', label: 'Flux', icon: IconFlows },
  { to: '/abonnements', label: 'Abonnements', icon: IconSubs },
];

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-baseline gap-[3px] text-[17px] font-semibold tracking-[-0.03em] text-ink',
        className,
      )}
    >
      Popoche
      <span aria-hidden className="size-[5px] translate-y-[-1px] rounded-full bg-accent-line" />
    </span>
  );
}

function IconButton({
  label,
  shortcut,
  onClick,
  children,
  pressed,
}: {
  label: string;
  shortcut?: string;
  onClick?: () => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  return (
    <Tooltip.Root delayDuration={300}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={label}
          aria-pressed={pressed}
          className={cx(
            'inline-flex size-8 items-center justify-center rounded-md text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink',
            pressed && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent',
          )}
        >
          {children}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          className="z-50 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink-2 shadow-pop"
        >
          {label}
          {shortcut && (
            <kbd className="ml-2 rounded border border-line px-1 font-sans text-xs text-ink-3">
              {shortcut}
            </kbd>
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function DiscreetToggle() {
  const { discreet, toggleDiscreet } = usePrefs();
  return (
    <IconButton
      label={discreet ? 'Afficher les montants' : 'Masquer les montants'}
      shortcut="D"
      onClick={toggleDiscreet}
      pressed={discreet}
    >
      {discreet ? <IconEyeOff /> : <IconEye />}
    </IconButton>
  );
}

const THEMES: { value: ThemePref; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] =
  [
    { value: 'system', label: 'Système', icon: IconSystem },
    { value: 'light', label: 'Clair', icon: IconSun },
    { value: 'dark', label: 'Sombre', icon: IconMoon },
  ];

export function ThemeMenu() {
  const { theme, setTheme } = usePrefs();
  const Current = THEMES.find((t) => t.value === theme)!.icon;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="Thème"
          className="inline-flex size-8 items-center justify-center rounded-md text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
        >
          <Current />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-36 rounded-md border border-line bg-surface p-1 shadow-pop fade-in"
        >
          <DropdownMenu.RadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemePref)}>
            {THEMES.map((t) => (
              <DropdownMenu.RadioItem
                key={t.value}
                value={t.value}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[state=checked]:text-ink"
              >
                <t.icon width={16} height={16} />
                <span className="flex-1">{t.label}</span>
                <DropdownMenu.ItemIndicator>
                  <span className="size-1.5 rounded-full bg-accent-line" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Sélecteur de période partagé (stocké dans l'URL). */
export function PeriodPicker({ className }: { className?: string }) {
  const { range } = useSearch({ strict: false }) as { range?: Range };
  const navigate = useNavigate();
  return (
    <Segmented
      label="Période"
      value={range ?? '1A'}
      onChange={(r) =>
        void navigate({
          to: '.',
          search: (prev: Record<string, unknown>) => ({ ...prev, range: r }),
          replace: true,
          resetScroll: false,
        })
      }
      options={RANGES.map((r) => ({ value: r, label: r }))}
      stretch
      className={className}
    />
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <h1 className="text-xl font-semibold tracking-[-0.02em]">{title}</h1>
      {children && (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{children}</div>
      )}
    </div>
  );
}

function useAuthGuard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const session = useQuery({ queryKey: ['session'], queryFn: api.session, staleTime: 60_000 });
  useEffect(() => {
    // Ne rediriger que sur une réponse à jour, jamais sur un « non connecté » en cache en cours de vérification.
    if (session.data && !session.data.authenticated && !session.isFetching)
      void navigate({ to: '/connexion' });
  }, [session.data, session.isFetching, navigate]);
  useEffect(() => {
    const onUnauthorized = () => {
      qc.clear();
      void navigate({ to: '/connexion' });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [navigate, qc]);
  return session.data?.authenticated === true;
}

export function AppShell() {
  const authed = useAuthGuard();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const keep = (prev: Record<string, unknown>) => ({ range: prev.range });

  return (
    <Tooltip.Provider>
      <div className="min-h-dvh md:grid md:grid-cols-[232px_1fr]">
        {/* Barre latérale (desktop) */}
        <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line px-4 py-6 md:flex">
          <Link to="/" search={keep} className="mb-8 px-2">
            <Wordmark />
          </Link>
          <nav aria-label="Navigation principale" className="flex flex-col gap-0.5">
            {NAV.map((n) => {
              const active = n.to === '/' ? path === '/' : path.startsWith(n.to);
              return (
                <Link
                  key={n.to}
                  to={n.to}
                  search={keep}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'relative flex h-9 items-center gap-3 rounded-md px-2 text-sm font-medium transition-colors duration-150',
                    active
                      ? 'bg-surface-2 text-ink'
                      : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  {active && (
                    <span
                      aria-hidden
                      className="absolute top-2 bottom-2 -left-4 w-[2px] rounded-full bg-accent-line"
                    />
                  )}
                  <n.icon className={active ? 'text-accent' : 'text-ink-3'} />
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto">
            <Link
              to="/reglages"
              search={keep}
              aria-current={path.startsWith('/reglages') ? 'page' : undefined}
              className={cx(
                'flex h-9 items-center gap-3 rounded-md px-2 text-sm transition-colors duration-150',
                path.startsWith('/reglages')
                  ? 'bg-surface-2 text-ink'
                  : 'text-ink-3 hover:bg-surface-2 hover:text-ink',
              )}
            >
              <IconSettings width={16} height={16} />
              Réglages
            </Link>
          </div>
        </aside>

        <div className="min-w-0 pb-24 md:pb-0">
          {/* En-tête */}
          <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md">
            <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-8">
              <Link to="/" search={keep} className="md:hidden">
                <Wordmark />
              </Link>
              <div className="hidden md:block" />
              <div className="flex items-center gap-1">
                <DiscreetToggle />
                <ThemeMenu />
                <Link
                  to="/reglages"
                  search={keep}
                  aria-label="Réglages"
                  className="inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink md:hidden"
                >
                  <IconSettings width={17} height={17} />
                </Link>
              </div>
            </div>
          </header>

          <main className="mx-auto max-w-[1200px] px-4 pt-6 pb-12 sm:px-8 sm:pt-8">
            {authed ? <Outlet /> : null}
          </main>
        </div>

        {/* Barre d'onglets (mobile) */}
        <nav
          aria-label="Navigation principale"
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-bg/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
        >
          {NAV.map((n) => {
            const active = n.to === '/' ? path === '/' : path.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                search={keep}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium',
                  active ? 'text-accent' : 'text-ink-3',
                )}
              >
                <n.icon width={20} height={20} />
                {n.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </Tooltip.Provider>
  );
}
