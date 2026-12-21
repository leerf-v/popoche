# Guide pour les agents

Popoche est **alimenté** et **consulté** par des agents autant que par son utilisateur. Ce guide résume ce qu'il faut savoir pour lire et écrire correctement. Les définitions de calcul de référence sont servies par l'API sur `/llms.txt`.

## Se connecter

1. Créer un jeton dans **Réglages › Accès API** : `read` pour consulter, `write` pour aussi modifier (ingestion, annulation de lots, réglages ; la gestion des jetons reste réservée à l'interface). Le jeton n'est affiché qu'une fois.
2. Le ranger dans `.env` à la racine du dépôt (`POPOCHE_URL`, `POPOCHE_TOKEN` ; modèle `.env.example`, ignoré par git et Docker). `pnpm mcp` le lit ; une variable déjà définie dans le shell est prioritaire.
3. HTTP : `Authorization: Bearer <jeton>` sur `$POPOCHE_URL/v1/...` — ou passer par le serveur MCP.

### Serveur MCP (stdio)

Configuration prête à copier (Claude Code : `.mcp.json` à la racine d'un projet, ou `claude mcp add`). Avec un `.env` renseigné, le bloc `env` est inutile :

```json
{
  "mcpServers": {
    "popoche": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/chemin/vers/popoche", "mcp"],
      "env": { "POPOCHE_URL": "http://localhost:8787", "POPOCHE_TOKEN": "pop_..." }
    }
  }
}
```

```bash
claude mcp add popoche --env POPOCHE_URL=http://localhost:8787 --env POPOCHE_TOKEN=pop_... -- pnpm --silent --dir /chemin/vers/popoche mcp
```

Outils : `get_summary`, `get_history`, `get_history_breakdown`, `get_positions`, `get_cashflow`, `list_transactions`, `list_subscriptions`, `get_ingest_schema`, `ingest`. Chaque outil renvoie exactement la réponse JSON de l'API (mêmes chiffres que l'interface). `ingest` est en **dry-run par défaut** : il faut `dry_run: false` pour écrire.

## Concepts

| Concept | À retenir |
|---|---|
| Compte | Un rôle : `courant` (flux du quotidien), `epargne`, `investissement`, `dette`. Seuls les comptes courants alimentent revenus et dépenses. |
| Ligne | Un actif **dans un compte** (le même ETF dans un PEA et un CTO = deux lignes). La trésorerie ou la valeur déclarée d'un compte est sa ligne sans actif. |
| Classe d'actifs | Taxonomie éditable (`liquidites`, `epargne`, `actions_etf`, `fonds`, `obligations`, `crypto`, `immobilier`, `metaux`, `autres`). |
| Patrimoine | Brut = somme des actifs ; dettes = capitaux restant dus ; **net = brut − dettes**. |
| Quote-part | Part du compte qui m'appartient, datée (100 % par défaut). **Tous les chiffres sont ma part** ; `total_value` et `share_pct` donnent la valeur réelle du compte et la part. |
| +/− value | « Le joueur » : valeur − quantité × PRU (PRU = coût moyen payé par unité, frais inclus). Ne dépend pas de la période. |
| Évolution | Net fin − net début (`change`) = épargne et apports nets (`net_flows`) + variation, au centime. |
| Variation | « Le jeu » : valeur fin − valeur début − flux nets ; en % : TWR chaîné jour par jour. Neutralise apports, retraits, achats et ventes. Dividendes et intérêts sont du rendement. |
| Flux | Revenus/dépenses = types `revenu`/`depense` sur comptes courants ; virements internes exclus ; épargné = revenus − dépenses − pour autrui ; investi = ma part des virements nets vers épargne/investissement ; pour autrui = ce qui quitte mon patrimoine via un compte partagé. |
| Abonnement | Attribut orthogonal à la catégorie. Détecté automatiquement (même marchand, montant ±15 %, intervalle régulier) ou déclaré. |

## Lire

- « Combien je possède ? » → `get_summary` (`net`, `gross`, `debts`).
- « Comment ça évolue ? » → `get_history` (`contributed` = capital apporté) + `get_summary` (`change` = `net_flows` + `variation`, `variation_pct`).
- « Quelle part pèsent mes fonds / cette ligne dans le temps ? » → `get_history_breakdown` (avec `class` pour le détail par ligne).
- « Quelle ligne performe ? » → `get_positions` : comparer `variation_pct` (marché, sur la période) et `gain_pct` (prix de revient).
- « Où part l'argent ? » → `get_cashflow` (`expenses_by_category`, `sankey`), `list_transactions`.
- « Quels abonnements couper ? » → `list_subscriptions` (`annual_cost`, `latest_change`, statut `a_arreter`).

Les montants sont des **chaînes** : ne les convertissez pas en flottants pour calculer ; si un chiffre manque, demandez-le à l'API plutôt que de le recalculer.

## Écrire (import)

Pour les données d'un établissement, le rôle de l'agent s'arrête au **dépôt** : poser le fichier exporté dans la boîte du bon connecteur (outil MCP `deposit_file` ou `POST /v1/inbox/{connecteur}`) sans le transformer, puis lire la réponse (`ingere` ou `refuse` avec les erreurs). Popoche interprète et ingère seul ([connecteurs](INGESTION.md#connecteurs)). Pour savoir quoi demander à l'humain, lire la **fraîcheur** (`get_freshness`) et lister les comptes `a_rafraichir` avec l'export attendu (README du connecteur, `list_connectors`).

Envoi direct d'un lot normé (ce qui n'a pas de fichier, ou en attendant les connecteurs) :


1. `get_ingest_schema` pour connaître le format exact (ou `docs/INGESTION.md`).
2. Choisir une `source` stable (ex. `banque-x-export`) et des `external_id` **stables et déterministes** (identifiant de la source, ou hash date + montant + libellé). C'est ce qui garantit l'idempotence.
3. Envoyer d'abord en **dry-run** ; lire `stats` et `errors[].hint` ; corriger.
4. Envoyer pour de bon (`dry_run: false`), idéalement `atomic: true` pour un relevé complet.
5. En cas d'erreur de fond, annuler le lot (`DELETE /v1/import-batches/{id}`) plutôt que de bricoler des corrections.

Bonnes pratiques :
- Fournir la **catégorie** avec chaque dépense et revenu si la source la donne ; sinon `a_classer` (affichée « Autre »). Améliorer le classement est le travail de l'agent, jamais de l'humain : lire `GET /v1/unclassified`, puis créer des règles (`POST /v1/rules`) plutôt que de reclasser des lignes une à une.
- Charges récurrentes (D90–D94) : Popoche les repère et les active seul ; leur nom par défaut est le libellé bancaire nettoyé, sans table de noms. À l'import, l'agent peut les nommer et les classer (`update_charge`, ou `PATCH /v1/subscriptions/{id}` `{ name, category }`), et en déclarer d'autres (`create_charge`). Ne jamais modifier un montant.
- Virement interne : deux jambes avec le même `transfer_group` ; une jambe vers un autre établissement se déclare sans `transfer_group`, Popoche l'apparie (D86).
- Décimaux en chaînes, signes conformes au tableau de `docs/INGESTION.md`.
- Pour un compte sans détail de transactions (PEE, immobilier), pousser des `valuations` régulières.
- **Aucun cours n'est simulé en production** : pousser les `prices` de chaque actif coté (puis régulièrement) et les `fx_rates` vers l'EUR de chaque autre devise, sinon la valeur est fausse ou la valorisation échoue.
