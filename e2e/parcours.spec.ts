import { expect, test, type Page } from '@playwright/test';
import type { CashflowT, SubscriptionListT, SummaryT, TransactionListT } from '@popoche/core';
import { formatMoney, formatPct } from '../apps/web/src/lib/format';

async function api<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as T;
}

test.describe('Patrimoine', () => {
  test('chiffres de l’UI identiques à l’API, période dans l’URL, drill-down', async ({ page }) => {
    await page.goto('/?range=1A');
    const summary = await api<SummaryT>(page, '/v1/summary?range=1A');
    const hero = page.getByRole('region', { name: 'Patrimoine net' });
    await expect(hero).toContainText(formatMoney(summary.net.amount, { decimals: 0 }));
    await expect(hero).toContainText(formatMoney(summary.gross.amount, { decimals: 0 }));
    await expect(hero).toContainText(formatMoney(summary.debts.amount, { decimals: 0 }));
    await expect(hero).toContainText(formatPct(summary.variation_pct));

    await page.getByRole('radio', { name: 'TOUT' }).click();
    await expect(page).toHaveURL(/range=TOUT/);
    const all = await api<SummaryT>(page, '/v1/summary?range=TOUT');
    await expect(hero).toContainText(formatPct(all.variation_pct));

    await page
      .getByRole('list', { name: 'Légende' })
      .getByRole('button', { name: /Crypto/ })
      .click();
    await expect(page).toHaveURL(/cls=crypto/);
    await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toContainText('Tout');
    await expect(page.getByRole('list', { name: 'Légende' })).toContainText('Bitcoin');
  });

  test('mode discret : montants masqués, pourcentages visibles, choix mémorisé', async ({
    page,
  }) => {
    await page.goto('/?range=1A');
    const summary = await api<SummaryT>(page, '/v1/summary?range=1A');
    const hero = page.getByRole('region', { name: 'Patrimoine net' });
    await expect(hero).toContainText(formatMoney(summary.net.amount, { decimals: 0 }));
    await page.keyboard.press('d');
    await expect(hero).not.toContainText(formatMoney(summary.net.amount, { decimals: 0 }));
    await expect(hero).toContainText('••••');
    await expect(hero).toContainText(formatPct(summary.variation_pct));
    await page.reload();
    await expect(page.getByRole('region', { name: 'Patrimoine net' })).toContainText('••••');
    await page.keyboard.press('d');
    await expect(page.getByRole('region', { name: 'Patrimoine net' })).not.toContainText('••••');
  });
});

test('Investissements : tableau trié, infobulles, vue Comparer', async ({ page }) => {
  await page.goto('/investissements?range=1A');
  const table = page.getByRole('table');
  await expect(table.getByRole('rowheader', { name: 'Global' })).toBeVisible();
  await table.getByRole('button', { name: 'Variation 1A', exact: true }).click();
  await expect(table.getByRole('columnheader', { name: /Variation 1A/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  await page.getByRole('radio', { name: 'Comparer' }).click();
  await expect(page).toHaveURL(/view=comparer/);
  await expect(
    page.getByRole('list', { name: 'Classement des lignes' }).getByRole('listitem').first(),
  ).toBeVisible();
});

test('Flux : indicateurs = API, Sankey, recatégorisation', async ({ page }) => {
  const prev = new Date();
  prev.setMonth(prev.getMonth() - 1);
  const month = prev.toISOString().slice(0, 7);
  await page.goto(`/flux?range=1A&month=${month}`);
  const cf = await api<CashflowT>(page, `/v1/cashflow?month=${month}`);
  const kpis = page.getByRole('region', { name: 'Indicateurs du mois' });
  await expect(kpis).toContainText(formatMoney(cf.income.amount, { decimals: 0 }));
  await expect(kpis).toContainText(formatMoney(cf.expenses.amount, { decimals: 0 }));
  await expect(kpis).toContainText(formatPct(cf.savings_rate_pct, { signed: false }));
  await expect(page.getByRole('img', { name: /Sankey des flux/ })).toBeVisible();

  const list = await api<TransactionListT>(
    page,
    `/v1/transactions?type=depense&from=${month}-01&to=${month}-28&limit=1`,
  );
  const tx = list.items[0]!;
  const target = tx.category?.key === 'divers' ? 'cadeaux_dons' : 'divers';
  const row = page
    .getByRole('listitem')
    .filter({ hasText: tx.merchant ?? tx.label ?? '' })
    .first();
  await row.getByRole('combobox').selectOption(target);
  await expect
    .poll(
      async () =>
        (
          await api<TransactionListT>(
            page,
            `/v1/transactions?q=${encodeURIComponent(tx.merchant ?? '')}&from=${tx.date}&to=${tx.date}`,
          )
        ).items.find((t) => t.id === tx.id)?.category?.key,
    )
    .toBe(target);
});

test('Abonnements : « À arrêter » mis en évidence et persistant', async ({ page }) => {
  await page.goto('/abonnements?range=1A');
  const data = await api<SubscriptionListT>(page, '/v1/subscriptions');
  await expect(page.getByRole('region', { name: 'Totaux' })).toContainText(
    formatMoney(data.totals.monthly.amount, { decimals: 0 }),
  );
  const sub = data.items.find((i) => i.status === 'actif')!;
  const row = page
    .getByRole('listitem')
    .filter({ hasText: sub.name })
    .filter({ has: page.getByRole('button', { name: /^(À arrêter|Garder)$/ }) });
  await row.getByRole('button', { name: 'À arrêter' }).click();
  await expect(row.getByRole('button', { name: 'Garder' })).toBeVisible();
  await expect(row.getByText('À arrêter', { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByRole('button', { name: 'Garder' })).toBeVisible();
  await row.getByRole('button', { name: 'Garder' }).click();
  await expect(row.getByRole('button', { name: 'À arrêter' })).toBeVisible();
});

test('Réglages : jeton créé une seule fois puis révoqué', async ({ page }) => {
  await page.goto('/reglages?range=1A');
  await page.getByRole('textbox', { name: 'Nom du jeton' }).fill('e2e-agent');
  await page.getByRole('button', { name: 'Créer le jeton' }).click();
  await expect(page.getByRole('status')).toContainText('pop_');
  await page.getByRole('button', { name: 'J’ai copié' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'e2e-agent' });
  await row.getByRole('button', { name: 'Révoquer' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'e2e-agent' })).toHaveCount(0);
});
