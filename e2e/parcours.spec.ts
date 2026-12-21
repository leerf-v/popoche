import { expect, test, type Page } from '@playwright/test';
import type { CashflowT, RuleItemT, SubscriptionListT, SummaryT } from '@popoche/core';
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

test('Flux : indicateurs = API, Sankey, aucune transaction affichée', async ({ page }) => {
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
  await expect(page.getByText('À classer')).toHaveCount(0);
  await expect(page.getByText('D’où vient l’argent')).toHaveCount(0);
  await page.getByRole('button', { name: /^Catégories/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Logement' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Catégories · 1 masquée' })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await api<{ hidden_categories: string[] }>(page, '/v1/settings')).hidden_categories,
    )
    .toEqual(['logement']);
  await expect(kpis).toContainText(formatMoney(cf.expenses.amount, { decimals: 0 }));
  await page.getByRole('radio', { name: '12 mois' }).click();
  await expect(page).toHaveURL(/period=12m/);
  await expect(page.getByText(/Moyenne mensuelle/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transactions' })).toHaveCount(0);
});

test('Réglages : une règle reclasse l’historique', async ({ page }) => {
  await page.goto('/reglages?range=1A');
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Règles de classement' }) });
  await section.getByRole('textbox').first().fill('Netflix');
  await section.getByRole('combobox', { name: 'Catégorie' }).selectOption('loisirs_culture');
  await section.getByRole('button', { name: 'Ajouter la règle' }).click();
  await expect(section.getByRole('listitem').filter({ hasText: 'Netflix' })).toBeVisible();
  await expect
    .poll(async () => (await api<RuleItemT[]>(page, '/v1/rules'))[0]?.matches ?? 0)
    .toBeGreaterThan(0);
});

test('Charges : fenêtre Modifier, aperçu des paiements, mois type', async ({ page }) => {
  await page.goto('/abonnements?range=1A');
  await expect(page.getByRole('heading', { name: 'Mois type' })).toBeVisible();
  const data = await api<SubscriptionListT>(page, '/v1/subscriptions');
  const sub = data.items.find((i) => i.status === 'actif')!;
  await page.getByRole('button', { name: `Modifier ${sub.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifier la charge' });
  await expect(dialog.getByText('Paiements reconnus')).toBeVisible();
  await dialog.getByRole('textbox', { name: /Le libellé contient/ }).fill(sub.merchant);
  await expect(dialog.getByLabel('Aperçu des paiements reconnus')).toContainText(
    /paiements? trouvés?/,
  );
  await dialog.getByRole('textbox', { name: /Montant attendu/ }).fill('9.99');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const d = await api<SubscriptionListT>(page, '/v1/subscriptions');
      return d.items.find((i) => i.id === sub.id)?.expected_amount;
    })
    .toBe('9.99');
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
