# Ingestion — format normé

Popoche ne se connecte à aucune banque. Un **addon ou un agent externe** transforme n'importe quelle source (export bancaire, API d'un courtier, relevé d'exchange…) vers ce format, puis le pousse à l'API. Tout le reste (valeurs, performances, flux, abonnements) est recalculé à partir de ces données.

- `POST /v1/ingest` — lot JSON (une ou plusieurs entités).
- `POST /v1/ingest/csv?entity=<entité>&source=<source>` — même schéma, à plat, une entité par CSV.
- `GET /v1/ingest/schema` — JSON Schema complet du lot.
- `GET /v1/import-batches` — journal ; `DELETE /v1/import-batches/{id}` — annulation complète d'un lot.

Authentification : `Authorization: Bearer <jeton>` avec le scope `write` (Réglages › Accès API).

## Règles générales

| Règle | Détail |
|---|---|
| Idempotence | Chaque élément porte un `external_id` **stable**, unique **par `source`**. Ré-envoyer le même élément ne crée rien (`unchanged`) ; le modifier le met à jour (`updated`). Prix et taux sont dédoublonnés par clé naturelle (actif + horodatage, paire + horodatage). |
| Références | Les éléments se référencent par `external_id` (`account_external_id`, `asset_external_id`, `institution_external_id`) au sein de la même `source`, dans le même lot ou un lot antérieur. Ordre de traitement : institutions → accounts → assets → transactions → prices → fx_rates → valuations → subscriptions. |
| Décimaux | **Toujours en chaînes** : `"1234.56"`, `"-0.5"`, point décimal, sans séparateur de milliers. Un nombre JSON est refusé (précision). |
| Dates | `AAAA-MM-JJ` (fuseau Europe/Paris). Horodatages : ISO 8601 (`2026-12-16T17:30:00Z`) ou date seule pour une valeur du jour. |
| Devises | Codes en majuscules (`EUR`, `USD`). Montants stockés dans leur devise, convertis en EUR au taux du jour. |
| Taxonomies | Classes d'actifs et catégories par **clé** (`crypto`, `alimentation`…). Clé inconnue → erreur listant les clés valides. |
| Erreurs | Un élément invalide **ne bloque pas** les autres, sauf avec `atomic=true` (tout ou rien). |
| Essai | `dry_run=true` : tout est validé et compté (créé / modifié / inchangé), rien n'est écrit. **Commencez toujours par là.** |

## Signes

- `amount` = impact **signé** sur la trésorerie du compte, **frais inclus** : négatif = sortie (dépense, achat), positif = entrée (revenu, vente).
- `quantity` = variation **signée** de la détention : positive = entrée (achat, apport de titres), négative = sortie (vente).
- `fee` = part de frais incluse dans `amount` (positive). Les frais sont cumulés et affichés à part, jamais déduits des performances.
- `unit_price` = prix unitaire **hors frais** (sert au PRU), dans la devise de la transaction.

| Type | `amount` | `quantity` | Remarque |
|---|---|---|---|
| `achat` | ≤ 0 | > 0 | `asset_external_id` obligatoire ; `amount = −(quantité × prix + frais)` |
| `vente` | ≥ 0 | < 0 | `amount = quantité × prix − frais` |
| `apport` | ≥ 0 | > 0 si titres | Argent ou titres qui entrent depuis l'extérieur |
| `retrait` | ≤ 0 | < 0 si titres | |
| `virement_interne` | ± | ± si titres | Deux jambes (une par compte) avec le **même `transfer_group`**. Exclu des revenus et dépenses. |
| `dividende` | ≥ 0 | — | Avec `asset_external_id` : rendement de la ligne |
| `interet` | ≥ 0 | — | Rendement de la trésorerie |
| `frais` | ≤ 0 | — | Frais isolés (garde, réseau…) |
| `revenu` | ≥ 0 | — | Sur un compte courant : compte dans les revenus |
| `depense` | ± | — | Sur un compte courant : compte dans les dépenses (un remboursement marchand peut être positif). Sans catégorie → `a_classer`. |
| `remboursement_dette` | ≤ 0 | — | Échéance de prêt depuis le compte courant |

## Entités

### institutions
| Champ | Requis | Description |
|---|---|---|
| `external_id` | oui | |
| `name` | oui | |
| `type` | non | Libre : banque, courtier, exchange, wallet, assureur… |

### accounts
| Champ | Requis | Description |
|---|---|---|
| `external_id` | oui | |
| `institution_external_id` | non | Absent pour un wallet self-custody |
| `name` | oui | |
| `envelope` | non | Libre : PEA, CTO, PEE, livret, courant, exchange, wallet… |
| `role` | oui | `courant` · `epargne` · `investissement` · `dette`. Fixé à la création ; modifiable ensuite dans Réglages. |
| `currency` | non | Défaut `EUR` |
| `asset_class` | non | Classe de la ligne « trésorerie / valeur déclarée » du compte (défaut : `liquidites` pour courant et investissement, `epargne` pour épargne) |
| `hidden` | non | Pris en compte à la création seulement |
| `liability` | non | Pour `role = dette` : `initial_capital`, `rate` (%), `duration_months`, `start_date`, `schedule` (`[{ date, capital_remaining }]`) |

### assets
| Champ | Requis | Description |
|---|---|---|
| `external_id`, `name` | oui | |
| `isin`, `ticker`, `symbol` | non | Identifiants |
| `asset_class` | oui | Clé de classe |
| `currency` | oui | Devise de cotation |
| `valuation_mode` | non | `marche` (défaut, prix rafraîchis) ou `declare` (valeurs déclarées : FCPE, immobilier…) |

### transactions
`external_id`, `account_external_id`, `date`, `type`, `amount` (requis) · `asset_external_id`, `quantity`, `unit_price`, `currency`, `fee`, `label`, `merchant`, `category`, `transfer_group` (optionnels). Une catégorie modifiée dans l'interface n'est plus écrasée par une ré-ingestion.

### prices
`asset_external_id`, `timestamp`, `price` (requis) · `granularity` (`horaire` | `quotidien`, déduite si absente). Les prix poussés sont **prioritaires** sur ceux du fournisseur.

### fx_rates
`base`, `quote`, `timestamp`, `rate` : unités de `quote` pour 1 `base` (USD→EUR : `0.92`).

### valuations
`external_id`, `account_external_id`, `date`, `value` · `asset_external_id` optionnel.
- **Sans actif** : solde total du compte en fin de journée (compte courant, livret, PEE sans détail, immobilier). La première valorisation d'un compte est son solde d'ouverture (compté comme apport).
- **Avec actif** : valeur unitaire déclarée (ex. valeur liquidative d'un FCPE).
- Pour un compte `dette` : capital restant dû (positif).

### subscriptions
`external_id`, `merchant`, `amount`, `frequency` (`hebdomadaire` | `mensuel` | `trimestriel` | `annuel`) · `name`, `category`, `currency`, `status`, `last_date`. Un abonnement déjà détecté pour le même marchand est adopté. La détection automatique tourne après chaque ingestion de transactions.

## Exemple JSON

```json
{
  "source": "ma-banque",
  "label": "Relevé de juin",
  "institutions": [{ "external_id": "bk", "name": "Ma Banque", "type": "banque" }],
  "accounts": [
    { "external_id": "cc", "institution_external_id": "bk", "name": "Compte courant", "role": "courant" },
    { "external_id": "cto", "institution_external_id": "bk", "name": "Compte-titres", "envelope": "CTO", "role": "investissement" }
  ],
  "assets": [{ "external_id": "world", "name": "ETF MSCI World", "isin": "FR0000000101", "asset_class": "actions_etf", "currency": "EUR" }],
  "valuations": [{ "external_id": "cc-open", "account_external_id": "cc", "date": "2026-06-01", "value": "2500.00" }],
  "transactions": [
    { "external_id": "sal-06", "account_external_id": "cc", "date": "2026-06-27", "type": "revenu", "amount": "3450.00", "category": "salaire", "label": "Salaire" },
    { "external_id": "cb-123", "account_external_id": "cc", "date": "2026-06-05", "type": "depense", "amount": "-42.90", "category": "alimentation", "merchant": "Marché" },
    { "external_id": "vir-1-out", "account_external_id": "cc", "date": "2026-06-03", "type": "virement_interne", "amount": "-200.00", "transfer_group": "vir-1" },
    { "external_id": "vir-1-in", "account_external_id": "cto", "date": "2026-06-03", "type": "virement_interne", "amount": "200.00", "transfer_group": "vir-1" },
    { "external_id": "ach-1", "account_external_id": "cto", "date": "2026-06-04", "type": "achat", "asset_external_id": "world", "quantity": "1.9", "unit_price": "104.20", "amount": "-198.98", "fee": "1.00" }
  ],
  "prices": [{ "asset_external_id": "world", "timestamp": "2026-06-30", "price": "106.10" }]
}
```

```bash
curl -X POST 'http://localhost:8787/v1/ingest?dry_run=true' \
  -H "Authorization: Bearer $POPOCHE_TOKEN" -H 'Content-Type: application/json' \
  -d @lot.json
```

Réponse :

```json
{
  "dry_run": true, "atomic": false, "batch_id": null, "applied": false,
  "stats": { "transactions": { "created": 5, "updated": 0, "unchanged": 0, "errors": 0 } },
  "errors": []
}
```

Erreur par élément :

```json
{ "entity": "transactions", "index": 2, "external_id": "ach-1", "code": "sign_mismatch",
  "message": "Quantité d’achat positive attendue.", "path": "quantity",
  "hint": "Un achat augmente la détention : quantity > 0." }
```

Codes : `validation_error`, `reference_not_found`, `sign_mismatch`, `unknown_category`, `unknown_asset_class`, `invalid_liability`, `invalid_pair`, `db_error`.

## CSV

Mêmes champs que le JSON, **à plat**, une ligne par élément. Séparateur `,` ou `;` (détecté sur l'en-tête), guillemets RFC 4180, UTF-8. Cellule vide = champ absent. Le passif d'un compte (`liability`) n'existe qu'en JSON.

```bash
curl -X POST 'http://localhost:8787/v1/ingest/csv?entity=transactions&source=ma-banque&dry_run=true' \
  -H "Authorization: Bearer $POPOCHE_TOKEN" -H 'Content-Type: text/csv' --data-binary @transactions.csv
```

`transactions.csv` :

```csv
external_id;account_external_id;date;type;amount;category;merchant;label
cb-124;cc;2026-06-07;depense;-12.50;restaurants_sorties;Café des Arts;"Déjeuner; à emporter"
cb-125;cc;2026-06-08;depense;-64.10;alimentation;Carrefour;Courses
rmb-1;cc;2026-06-12;revenu;21.00;remboursements;;Remboursement santé
```

`prices.csv` :

```csv
asset_external_id,timestamp,price
world,2026-06-30,106.10
world,2026-07-01T15:00:00Z,106.42
```

`accounts.csv` :

```csv
external_id,institution_external_id,name,envelope,role,currency,asset_class
cc,bk,Compte courant,courant,courant,EUR,
pea,bk,PEA,PEA,investissement,EUR,
```

## Annulation d'un lot

`DELETE /v1/import-batches/{id}` rejoue le journal du lot à l'envers : éléments créés supprimés, éléments modifiés restaurés, puis recalcul. Si un élément créé par ce lot est encore utilisé par un lot plus récent (ex. un compte), l'annulation est refusée (`409 batch_in_use`) : annulez d'abord les lots plus récents.
