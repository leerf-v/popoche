import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import { z } from 'zod';
import { RANGES } from '@popoche/core';
import { AppShell } from './components/shell';
import { AbonnementsPage } from './pages/Abonnements';
import { FluxPage } from './pages/Flux';
import { InvestissementsPage } from './pages/Investissements';
import { LoginPage } from './pages/Login';
import { PatrimoinePage } from './pages/Patrimoine';
import { ReglagesPage } from './pages/Reglages';

/** L'état de la période et des filtres vit dans l'URL. */
const rootSearch = z.object({ range: z.enum(RANGES).catch('1A') });

const rootRoute = createRootRoute({ component: Outlet, validateSearch: rootSearch });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/connexion',
  component: LoginPage,
});

const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppShell });

export const patrimoineRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  validateSearch: z.object({
    metric: z.enum(['net', 'brut']).optional().catch(undefined),
    cls: z.string().optional().catch(undefined),
    view: z.enum(['detail']).optional().catch(undefined),
    unit: z.enum(['pct']).optional().catch(undefined),
  }),
  component: PatrimoinePage,
});

export const investissementsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/investissements',
  validateSearch: z.object({
    view: z.enum(['tableau', 'comparer']).optional().catch(undefined),
    cmp: z.enum(['variation', 'gain']).optional().catch(undefined),
    m: z.enum(['gain', 'variation', 'repartition']).optional().catch(undefined),
  }),
  component: InvestissementsPage,
});

export const fluxRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/flux',
  validateSearch: z.object({
    month: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .optional()
      .catch(undefined),
    period: z.enum(['3m', '12m', 'annee']).optional().catch(undefined),
    year: z
      .string()
      .regex(/^\d{4}$/)
      .optional()
      .catch(undefined),
  }),
  component: FluxPage,
});

export const abonnementsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/abonnements',
  component: AbonnementsPage,
});
export const reglagesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/reglages',
  component: ReglagesPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([
    patrimoineRoute,
    investissementsRoute,
    fluxRoute,
    abonnementsRoute,
    reglagesRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
