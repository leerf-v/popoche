# Popoche

> « Les sous-sous dans la popoche. »

Logiciel web personnel de suivi de patrimoine et de flux financiers : ce que je possède, comment ça évolue, d'où vient l'argent et où il va. Alimenté et consulté par des agents autant que par l'humain. Définitions de calcul : [`docs/AGENTS.md`](docs/AGENTS.md) et `/llms.txt`. Choix d'implémentation : [`DECISIONS.md`](DECISIONS.md).

![Patrimoine](docs/screenshots/patrimoine-light-1440.png)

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

Flux : source externe → agent → `POST /v1/ingest` → mouvements, prix, taux, valorisations (vérité) → `packages/core` → snapshots quotidiens (cache) → API de lecture → UI / MCP.

## Agents

- Format d'ingestion : [`docs/INGESTION.md`](docs/INGESTION.md) (JSON et CSV, dry-run, idempotence, annulation).
- Guide et configuration MCP prête à copier : [`docs/AGENTS.md`](docs/AGENTS.md).
- Endpoints : [`docs/API.md`](docs/API.md).
