# Popoche

> « Les sous-sous dans la popoche. »

Logiciel web personnel de suivi de patrimoine et de flux financiers : ce que je possède, comment ça évolue, d'où vient l'argent et où il va. Alimenté et consulté par des agents autant que par l'humain. Définitions de calcul : [`docs/AGENTS.md`](docs/AGENTS.md) et `/llms.txt`. Choix d'implémentation : [`DECISIONS.md`](DECISIONS.md).

![Patrimoine](docs/screenshots/patrimoine-light-1440.png)

## Import des données

Une seule façon d'alimenter Popoche, en trois temps :

```
1. Déposer       2. Interpréter            3. Ingérer
fichier exporté → connecteur de la source → API normée → base
(humain ou agent)  (code, sans IA)          (dry-run, puis écriture)
```

1. **Déposer** : on exporte le fichier depuis le site de l'établissement et on le pose, tel quel, dans `inbox/<connecteur>/`. Un humain ou un agent peut le faire : copie dans le dossier, `POST /v1/inbox/{connecteur}`, ou outil MCP.
2. **Interpréter** : Popoche repère le fichier et lui applique le connecteur de cette source, qui le traduit en lot au [format normé](docs/INGESTION.md).
3. **Ingérer** : tout ou rien. S'il n'y a aucune erreur, le lot est écrit et le fichier archivé dans `done/`. Sinon, rien n'est écrit et le fichier va dans `failed/`, avec son rapport d'erreurs à côté.

Un **connecteur** est un dossier par type de fichier :

```
connectors/<connecteur>/
  README.md      où obtenir le fichier, ce qu'il contient, comment il est lu
  connector.ts   parse(fichier) → lot normé (fonction pure, déterministe)
```

Il s'écrit une fois, puis chaque nouveau dépôt est ingéré sans intervention. Un virement entre deux établissements arrive en deux jambes, une par connecteur : Popoche les apparie seul (montant opposé, à quelques jours d'écart). Les connecteurs et la boîte de dépôt vivent à côté de la base (`data/connectors/`, `data/inbox/`, ou le volume `/data` en prod), hors dépôt : ils nomment des établissements réels. Le contrat est décrit dans [`docs/INGESTION.md`](docs/INGESTION.md#connecteurs).

**Classement** : automatique, sans travail pour l'utilisateur. Popoche suit des totaux, pas des tickets de caisse : chaque dépense ou revenu importé reçoit une catégorie (connecteur, puis règles facultatives de Réglages : « le libellé contient X » ou regex → catégorie et/ou abonnement) et ne compte que dans les totaux par catégorie et par mois. Ce qui n'est pas reconnu va dans « Autre ». Un agent IA peut améliorer le classement en créant des règles (MCP), appliquées à tout l'historique.

**Fraîcheur** : pour chaque compte, Popoche expose la date de la dernière donnée reçue et la cadence attendue (`GET /v1/freshness`, MCP). Un agent la lit et rappelle quel export déposer. Popoche, lui, n'envoie aucune notification.

Les prix et taux de change publics ont leur propre chemin. Ils ne passent pas par la boîte de dépôt.

## Démarrer

Prérequis : Node.js 22+, pnpm 9 (`corepack enable`).

```bash
pnpm install
```

```bash
pnpm dev
```

API sur http://localhost:8787 (doc : `/docs`, spec : `/v1/openapi.json`, agents : `/llms.txt`), interface sur http://localhost:5173. Mot de passe de développement : `popoche` (variable `POPOCHE_PASSWORD`).

La base locale (`data/popoche.db`) s'alimente comme la prod, **via l'API d'ingestion** ([`docs/INGESTION.md`](docs/INGESTION.md)) : envoyer les mêmes lots en local et en prod garde les deux identiques, et chaque changement d'interface se voit sur les vraies données avant déploiement. Aucun cours n'est inventé, en dev comme en prod (démo seulement : `POPOCHE_SIMULATED_MARKET=on`).

Pour un agent (MCP) vers un autre serveur, avec un jeton (Réglages › Accès API) :

```bash
cp .env.example .env
```

Renseigner `POPOCHE_URL` et `POPOCHE_TOKEN` dans `.env` (ignoré par git et Docker), lu par `pnpm mcp`.

Activer le garde-fou de commit (fichiers privés, termes listés dans un `.leak-denylist` local, secrets via [gitleaks](https://github.com/gitleaks/gitleaks)) :

```bash
git config core.hooksPath .githooks
```

## Commandes

| | |
|---|---|
| `pnpm dev` | API + front en développement |
| `pnpm recompute` | Reconstruit le cache (snapshots, abonnements) depuis la source de vérité |
| `pnpm test` | Tests unitaires (calculs) et d'intégration (API, MCP, docs) |
| `pnpm test:e2e` | Build + Playwright : parcours clés et captures `docs/screenshots/` |
| `pnpm check` | Typecheck + lint + tests (comme la CI) |
| `pnpm lint` · `pnpm -r typecheck` | Qualité |
| `pnpm build && pnpm start` | Production : l'API sert le front buildé |
| `pnpm mcp` | Serveur MCP (stdio) |

## Déploiement

**CI** (`.github/workflows/ci.yml`) : chaque push lance typecheck, lint et tests ; sur `main`, l’image est publiée sur `ghcr.io/leerf-v/popoche` (tags `latest` et SHA du commit).

**CD** (manuel, serveur non exposé) : une stack Portainer en mode *Repository* lit `docker-compose.yml` sur `main`. Pour déployer : *Pull and redeploy* avec *Re-pull image*.

Variables (dans Portainer, jamais dans le dépôt) :

| | |
|---|---|
| `POPOCHE_PASSWORD` | Obligatoire |
| `POPOCHE_DATA_DIR` | Dossier hôte de la base (défaut : volume `popoche-data`) |
| `POPOCHE_SECURE_COOKIES` | `true` derrière HTTPS |

La base SQLite (`popoche.db` + `-wal` + `-shm`) est créée au premier démarrage. Sauvegarde : copie de ces fichiers, ou export JSON dans Réglages.

En production, aucun cours n'est simulé : prix et taux de change viennent uniquement de l'ingestion ([`docs/INGESTION.md`](docs/INGESTION.md)).

**Repartir de zéro** : arrêter la stack, supprimer `popoche.db`, `popoche.db-wal` et `popoche.db-shm` dans le dossier de données, relancer. Recréer ensuite les jetons API (Réglages › Accès API).

## Architecture

```
apps/api      Hono + OpenAPI : auth, ingestion, moteur de snapshots, planificateur, lecture ; sert le front
apps/web      React + Vite + TanStack Router/Query + Tailwind + Radix + visx/d3-sankey
apps/mcp      Serveur MCP fin au-dessus de l'API
packages/core Domaine pur : schémas Zod, calculs (valeur, PRU, +/− value, TWR, flux, Sankey, abonnements)
packages/db   Schéma Drizzle (SQLite), migrations, taxonomies par défaut
scripts/seed  Données fictives des tests E2E et des captures (jamais vers une vraie base)
docs/         INGESTION.md · API.md · AGENTS.md · screenshots/
```

Flux : fichier déposé → connecteur → `POST /v1/ingest` → mouvements, prix, taux, valorisations (vérité) → `packages/core` → snapshots quotidiens (cache) → API de lecture → UI / MCP.

## Agents

- Format d'ingestion : [`docs/INGESTION.md`](docs/INGESTION.md) (JSON et CSV, dry-run, idempotence, annulation).
- Rôle d'un agent dans l'import : déposer les fichiers et rappeler les comptes à rafraîchir (voir « Import des données »).
- Guide et configuration MCP prête à copier : [`docs/AGENTS.md`](docs/AGENTS.md).
- Endpoints : [`docs/API.md`](docs/API.md).
