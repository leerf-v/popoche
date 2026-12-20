/** Résumé du domaine et des endpoints pour les agents (GET /llms.txt). */
export function llmsTxt(): string {
  return `# Popoche

> Logiciel personnel de suivi de patrimoine et de flux financiers. API agent-first : tout chiffre de l'interface est obtenable ici, à l'identique. Langue : français. Devise de référence : EUR. Fuseau : Europe/Paris.

Authentification : \`Authorization: Bearer <jeton>\` (scopes \`read\` pour GET, \`write\` pour le reste ; jetons créés dans Réglages › Accès API).
Montants : chaînes décimales (\`"1234.56"\`), jamais de nombres JSON. Dates : ISO 8601. Pourcentages : unités de pourcent (\`"3.42"\` = 3,42 %).
Erreurs : \`{ "error": { "code", "message", "path", "hint" } }\` — le \`hint\` dit comment corriger.

## Définitions

- Patrimoine brut = somme des valeurs des actifs. Dettes = capitaux restant dus. Net = brut − dettes.
- Valeur d'une ligne cotée = quantité × dernier prix × taux de change. Compte sans instrument = dernier solde/valorisation + mouvements postérieurs.
- Quote-part : chaque compte a une part de détention datée (100 % par défaut). Tous les chiffres sont ma part ; total_value et share_pct donnent la valeur réelle et la part. Un changement de part est un flux, pas une performance.
- +/− value (« le joueur ») = valeur − quantité × PRU ; PRU = coût moyen payé par unité, frais inclus (pas de notion de frais). Indépendante de la période.
- Variation (« le jeu ») = valeur fin − valeur début − flux nets ; en % = TWR chaîné jour par jour, r = V / (V_veille + F) − 1. Même formule ligne, classe, global.
- Répartition = valeur / total des actifs du niveau parent ; dettes exclues.
- Revenus/dépenses = transactions de type revenu/depense sur les comptes courants ; virements internes exclus. Épargné = revenus − dépenses − pour autrui. Taux d'épargne = épargné / revenus. Investi = ma part des virements nets des comptes courants vers épargne et investissement. Pour autrui (for_others) = part d'autrui de mes versements vers un compte partagé − ma part des apports d'autrui + cessions de quote-part.
- Abonnements : coût annualisé = montant × occurrences/an ; détection : même marchand, montant ±15 %, intervalle régulier, ≥ 3 occurrences (2 en annuel).
- Périodes : 1J 7J 1M 3M 6M YTD 1A TOUT (TOUT part de la date de début d'analyse si elle est réglée : GET/PATCH /v1/settings).

## Lecture

- GET /v1/summary?range=1A — net, brut, dettes, variation (€, %)
- GET /v1/history?range=1A&metric=net|brut — série (horaire 1J, quotidienne, hebdomadaire > 1 an)
- GET /v1/history/breakdown?range=1A&class= — composition des actifs dans le temps (par classe, ou par ligne d'une classe + reste du patrimoine), valeurs et parts du total
- GET /v1/allocation?level=class | ?level=asset&class=crypto — répartition
- GET /v1/positions?range=1A — arbre global → classes → lignes (valeur, PRU, +/− value, variation, répartition, quote-part)
- GET /v1/cashflow?month=2026-12 — revenus, dépenses, épargné, investi, taux, Sankey
- GET /v1/cashflow/trend?months=12 — tendance mensuelle
- GET /v1/transactions?q=&category=&account=&from=&to=&cursor= — transactions paginées
- GET /v1/subscriptions — abonnements, totaux, prélèvements à 30 jours
- GET /v1/accounts, /v1/asset-classes, /v1/categories — référentiels
- GET /v1/export — export complet JSON

## Écriture

- Données d'un établissement : déposer le fichier exporté, tel quel — POST /v1/inbox/{connecteur}?name=fichier (corps brut). Popoche l'interprète et l'ingère (tout ou rien). GET /v1/connectors : connecteurs, où obtenir chaque fichier (readme), dépôts en attente ou refusés.
- GET /v1/freshness — par compte : dernière donnée, dernier import, cadence, statut (a_jour, a_rafraichir, sans_connecteur). Rappeler à l'humain les exports à déposer.
- POST /v1/ingest?dry_run=true — lot JSON (institutions, accounts, assets, transactions, prices, fx_rates, valuations, subscriptions), idempotent par (source, external_id). Toujours tester en dry_run d'abord.
- POST /v1/ingest/csv?entity=transactions&source=… — même schéma à plat.
- GET /v1/ingest/schema — JSON Schema du lot.
- Aucun cours n'est simulé en production : poussez les prices des actifs cotés et les fx_rates vers EUR de toute autre devise.
- GET /v1/import-batches, DELETE /v1/import-batches/{id} — journal et annulation d'un lot.
- PATCH /v1/transactions/{id} {category} — recatégoriser.
- PATCH /v1/subscriptions/{id} {status} — detecte | actif | a_arreter | arrete | ignore.

## Documentation

- Spécification : /v1/openapi.json — documentation lisible : /docs
- Guide agent : docs/AGENTS.md — format d'ingestion : docs/INGESTION.md
`;
}
