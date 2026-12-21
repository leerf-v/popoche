# Ingestion — format normé

Popoche ne se connecte à aucune banque. Les données entrent par une seule pipeline : on **dépose** le fichier exporté par l'établissement, un **connecteur** le traduit vers ce format, puis Popoche l'**ingère** (voir [Connecteurs](#connecteurs)). Ce format est aussi accessible directement par l'API. Tout le reste (valeurs, performances, flux, abonnements) est recalculé à partir de ces données.

- `POST /v1/ingest` — lot JSON (une ou plusieurs entités).
- `POST /v1/ingest/csv?entity=<entité>&source=<source>` — même schéma, à plat, une entité par CSV.
- `GET /v1/ingest/schema` — JSON Schema complet du lot.
- `GET /v1/import-batches` — journal ; `DELETE /v1/import-batches/{id}` — annulation complète d'un lot.

Authentification : `Authorization: Bearer <jeton>`. Jetons créés dans Réglages › Accès API : `read` (consulter) ou `write` (consulter **et** modifier : ingérer, annuler un lot, changer comptes et réglages ; seuls les jetons restent réservés à l'interface). L'ingestion exige `write`.

## Démarrer

1. Créer un jeton `write` dans Réglages › Accès API, puis le copier dans `.env` à la racine du dépôt (modèle : `.env.example`, fichier ignoré par git et Docker) :

```bash
cp .env.example .env
```

Renseigner `POPOCHE_URL` (ex. `http://<serveur>:8787`) et `POPOCHE_TOKEN`.

2. Charger `.env` dans le shell, puis envoyer un lot **en dry-run** :

```bash
set -a; source .env; set +a
```

```bash
curl -X POST "$POPOCHE_URL/v1/ingest?dry_run=true" -H "Authorization: Bearer $POPOCHE_TOKEN" -H 'Content-Type: application/json' -d @lot.json
```

3. Si `errors` est vide, renvoyer sans `dry_run`. Vérifier dans l'interface ou via `GET /v1/summary`.
4. En cas d'erreur de fond : annuler le lot (`DELETE /v1/import-batches/{id}`), corriger, renvoyer.

## Règles générales

| Règle | Détail |
|---|---|
| Idempotence | Chaque élément porte un `external_id` **stable**, unique **par `source`**. Ré-envoyer le même élément ne crée rien (`unchanged`) ; le modifier le met à jour (`updated`). Prix et taux sont dédoublonnés par clé naturelle (actif + horodatage, paire + horodatage). |
| Références | Les éléments se référencent par `external_id` (`account_external_id`, `asset_external_id`, `institution_external_id`) au sein de la même `source`, dans le même lot ou un lot antérieur. Ordre de traitement : institutions → accounts → assets → transactions → prices → fx_rates → valuations → subscriptions. |
| Décimaux | **Toujours en chaînes** : `"1234.56"`, `"-0.5"`, point décimal, sans séparateur de milliers. Un nombre JSON est refusé (précision). |
| Dates | `AAAA-MM-JJ` (fuseau Europe/Paris). Horodatages : ISO 8601 (`2026-12-16T17:30:00Z`) ou date seule pour une valeur du jour. |
| Devises | Codes en majuscules (`EUR`, `USD`). Montants stockés dans leur devise, convertis en EUR au taux du jour. |
| Cours et taux | En production, **aucun cours n'est inventé** : la valeur d'un actif coté vient des `prices` poussés (le dernier connu fait foi), et toute devise autre que l'EUR exige des `fx_rates` vers l'EUR (sinon la valorisation échoue). Le fournisseur simulé ne tourne qu'en développement. |
| Taxonomies | Classes d'actifs et catégories par **clé** (`crypto`, `alimentation`…). Clé inconnue → erreur listant les clés valides. |
| Erreurs | Un élément invalide **ne bloque pas** les autres, sauf avec `atomic=true` (tout ou rien). |
| Essai | `dry_run=true` : tout est validé et compté (créé / modifié / inchangé), rien n'est écrit. **Commencez toujours par là.** |

## Signes

- `amount` = impact **signé** sur la trésorerie du compte : négatif = sortie (dépense, achat), positif = entrée (revenu, vente).
- `quantity` = variation **signée** de la détention : positive = entrée (achat, apport de titres), négative = sortie (vente).
- **Pas de frais dans Popoche.** Pour un achat, `amount` est le coût réellement payé : le PRU est frais inclus (PRU = Σ coûts des entrées / Σ quantités entrées).
- `unit_price` = prix unitaire, pour les apports et retraits de titres. Une quantité reçue sans paiement (intérêts en nature, titre offert) : `apport` avec `unit_price: "0"`.

| Type | `amount` | `quantity` | Remarque |
|---|---|---|---|
| `achat` | ≤ 0 | > 0 | `asset_external_id` obligatoire ; `amount = −coût payé` |
| `vente` | ≥ 0 | < 0 | `amount = montant reçu` |
| `apport` | ≥ 0 | > 0 si titres | Argent ou titres qui entrent depuis l'extérieur |
| `retrait` | ≤ 0 | < 0 si titres | |
| `virement_interne` | ± | ± si titres | Deux jambes (une par compte) avec le **même `transfer_group`**. Sans `transfer_group`, Popoche cherche lui-même la jambe opposée (voir « Virements entre établissements »). Exclu des revenus et dépenses. |
| `dividende` | ≥ 0 | — | Avec `asset_external_id` : rendement de la ligne |
| `interet` | ≥ 0 | — | Rendement de la trésorerie |
| `frais` | ≤ 0 | — | Coût isolé d'un placement (garde, réseau…) : réduit la performance, n'est pas un retrait |
| `revenu` | ≥ 0 | — | Sur un compte courant : compte dans les revenus |
| `depense` | ± | — | Sur un compte courant : compte dans les dépenses (un remboursement marchand peut être positif). Sans catégorie → `a_classer` (affichée « Autre »). |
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
| `ownership` | non | Quote-part de détention datée : `[{ "from": "2026-01-01", "share": "0.5" }]` (`share` entre `"0"` et `"1"`). Avant la première date : 100 %. Tous les chiffres du compte sont ramenés à cette part. Prise en compte à la création seulement ; modifiable ensuite dans Réglages. Une part différente pour une partie du compte → deux comptes. |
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
`external_id`, `account_external_id`, `date`, `type`, `amount` (requis) · `asset_external_id`, `quantity`, `unit_price`, `currency`, `label`, `merchant`, `category`, `transfer_group` (optionnels). Pour une dépense ou un revenu, les règles de classement (D87) passent avant `category` et `merchant` : la première dont le motif figure dans `label` (ou `merchant`) l'emporte. Une catégorie modifiée à la main n'est écrasée ni par une règle ni par une ré-ingestion.

### prices
`asset_external_id`, `timestamp`, `price` (requis) · `granularity` (`horaire` | `quotidien`, déduite si absente). Seule source de cours en production : pousser au moins un prix par actif `marche`, puis régulièrement. En développement, ils priment sur le fournisseur simulé.

### fx_rates
`base`, `quote`, `timestamp`, `rate` : unités de `quote` pour 1 `base` (USD→EUR : `0.92`). Obligatoire dès qu'un compte, un actif ou une transaction est dans une autre devise que l'EUR, à une date antérieure ou égale au premier mouvement.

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
    { "external_id": "ach-1", "account_external_id": "cto", "date": "2026-06-04", "type": "achat", "asset_external_id": "world", "quantity": "1.9", "amount": "-198.98" }
  ],
  "prices": [{ "asset_external_id": "world", "timestamp": "2026-06-30", "price": "106.10" }]
}
```

```bash
curl -X POST "$POPOCHE_URL/v1/ingest?dry_run=true" \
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
curl -X POST "$POPOCHE_URL/v1/ingest/csv?entity=transactions&source=ma-banque&dry_run=true" \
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

## Virements entre établissements

Chaque établissement ne voit qu'une jambe d'un virement vers un autre établissement. Le connecteur la déclare `virement_interne` **sans** `transfer_group`. Après chaque lot, Popoche apparie les jambes seules, toutes sources confondues : une sortie et une entrée de **montant opposé**, même devise, sur deux comptes différents, à **7 jours** d'écart au plus. Priorité aux paires d'une même source (deux comptes d'un même établissement), puis à la plus proche dans le temps. Le `transfer_group` posé commence par `auto:`. L'appariement est recalculé sur l'ensemble à chaque lot et à chaque annulation : il ne dépend pas de l'ordre des dépôts.

Une jambe restée seule (compte non suivi dans Popoche) est un mouvement vers ou depuis l'extérieur : elle n'est ni un revenu ni une dépense.

## Annulation d'un lot

`DELETE /v1/import-batches/{id}` rejoue le journal du lot à l'envers : éléments créés supprimés, éléments modifiés restaurés, puis recalcul. Si un élément créé par ce lot est encore utilisé par un lot plus récent (ex. un compte), l'annulation est refusée (`409 batch_in_use`) : annulez d'abord les lots plus récents.

Le lot reste au journal avec le statut `annule`. Les abonnements **détectés** automatiquement n'appartiennent à aucun lot : une annulation ne les supprime pas (ils passent `arrete` faute de prélèvements). Pour repartir d'une base vierge, voir le README (« Repartir de zéro »).

## Connecteurs

Un connecteur traduit **un type de fichier** d'un établissement (son export officiel) en lot normé. Il s'écrit une fois. Ensuite, chaque fichier déposé est ingéré sans intervention ni IA.

Dossier de données (à côté de la base ; `POPOCHE_CONNECTORS_DIR` et `POPOCHE_INBOX_DIR` pour d'autres emplacements) :

```
<données>/
  connectors/<connecteur>/
    README.md      où obtenir le fichier, ce qu'il contient, comment il est lu
    connector.ts   le code de lecture
  inbox/<connecteur>/          déposer ici (copie, POST /v1/inbox/{connecteur}?name=…, ou MCP deposit_file)
  inbox/<connecteur>/done/     fichiers ingérés (archive brute, horodatée)
  inbox/<connecteur>/failed/   fichiers refusés + <fichier>.erreurs.json
```

Contrat de `connector.ts` (aucun import nécessaire) :

```ts
export default {
  source: 'banque-alpha', // source des lots ; partageable entre connecteurs d'un même établissement
  cadence_days: 30, // fréquence attendue des dépôts (fraîcheur)
  accepts: (name: string) => name.endsWith('.csv'), // optionnel
  // Fonction pure : ni réseau ni disque. `read` : text, csv, table, json, xlsx, xlsb, excelDate.
  parse: (file: Uint8Array, name: string, read: Readers) => ({
    accounts: [/* … */],
    transactions: [/* … external_id déterministes, catégorie incluse */],
  }),
};
```

Règles :
- **Un type de fichier par connecteur** : un établissement qui fournit deux exports a deux connecteurs (même `source` s'ils alimentent les mêmes comptes).
- **Déterministe** : le même fichier donne toujours le même lot, et ses `external_id` stables rendent un nouveau dépôt idempotent (un relevé qui chevauche le précédent ne crée pas de doublons).
- **Tout ou rien** : une seule erreur et le fichier est refusé, sans rien écrire. On corrige le connecteur, puis on redépose le fichier.
- **Aucun nom réel dans le dépôt** : les connecteurs vivent dans le dossier de données, pas dans le code de Popoche. Un connecteur modifié est rechargé sans redémarrage.

Le planificateur traite la boîte chaque minute ; un dépôt par l'API est traité aussitôt et la réponse donne le résultat (`ingere` ou `refuse`, statistiques et erreurs). `GET /v1/connectors` liste les connecteurs, leur README et les fichiers en attente ou refusés.

Fraîcheur : `GET /v1/freshness` donne, par compte visible, la date de la dernière donnée, la date du dernier import de sa source, la cadence et un statut (`a_jour`, `a_rafraichir`, `sans_connecteur`).
