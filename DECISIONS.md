# DECISIONS.md

Choix d’implémentation et leurs alternatives écartées. Format : contexte → décision (alternative écartée).

## Outillage

- **D1 — Versions majeures.** Le registre propose des majeures très récentes (TS 7, Vite 8, Vitest 5, Hono 5, Zod 4). → On épingle des majeures éprouvées : TS 5.9, Vite 6, Vitest 3, Hono 4, `@hono/zod-openapi` 0.19 + Zod 3.25, ESLint 9. Exception : visx 4 (seule majeure compatible React 19). (Écarté : dernières majeures, moins de recul.)
- **D2 — Packages en source.** `core` et `db` exportent directement leur TypeScript (`main: src/index.ts`) ; dev via `tsx`/Vite, prod via un bundle `esbuild` de l'API. (Écarté : `tsc -b` avec sorties `.d.ts` par package, plus de plomberie.)
- **D3 — SQLite via `better-sqlite3`.** Pilote synchrone, mature, binaires précompilés. (Écarté : `node:sqlite`, encore expérimental et non supporté par Drizzle.)
- **D4 — Dépendances ajoutées hors stack imposée** : `decimal.js` (calculs exacts), `@node-rs/argon2` (hachage du mot de passe, binaire précompilé), `@hono/node-server` (serveur Node pour Hono), `@hono/swagger-ui` (page `/docs`), `@fontsource-variable/inter` (police auto-hébergée, aucun appel réseau), `esbuild` (bundle prod de l'API), `tsx` (exécution TS), `@visx/*` + `d3-sankey` + `d3-shape` (dépendance transitive de visx utilisée pour les courbes).

## Modèle et ingestion

- **D10 — Identifiants ASCII.** Les énumérations d'API sont en ASCII (`depense`, `interet`, `epargne`, `a_arreter`, `declare`…) ; les libellés accentués vivent dans l'UI. (Écarté : accents dans les valeurs, fragiles pour les agents et les URL.)
- **D11 — Montants et quantités signés.** `amount` = impact signé sur la trésorerie du compte (frais inclus, négatif = sortie) ; `quantity` = variation signée de la détention (positive = entrée). `fee` est la part de frais, informative. Le validateur vérifie la cohérence type/signe et renvoie un `hint`. (Écarté : montants toujours positifs + signe déduit du type, ambigu pour les virements.)
- **D12 — Ligne = (compte, actif).** Une ligne d'investissement est une position d'un actif dans un compte ; la trésorerie d'un compte est la ligne (compte, ∅). Un même ETF dans le PEA et le CTO donne deux lignes (sous-texte établissement · enveloppe). (Écarté : agrégation par actif, qui perd l'enveloppe.)
- **D13 — Classe de la ligne « trésorerie ».** Chaque compte porte une `asset_class` pour sa ligne sans instrument (défaut selon le rôle : courant → Liquidités, épargne → Épargne). Permet un PEE ou un bien immobilier en valorisation déclarée sans instrument.
- **D14 — Valorisation d'un actif = prix déclaré.** Une `valuation` portant un actif est une valeur unitaire (ex. valeur liquidative d'un FCPE) et sert de prix ; une `valuation` sans actif est le solde total du compte à cette date (fin de journée). Valeur du compte sans instrument = dernière valorisation + somme des montants postérieurs.
- **D15 — Idempotence des prix et taux.** Clé naturelle (actif, horodatage) et (paire, horodatage) ; `external_id` optionnel. (Écarté : `external_id` obligatoire sur chaque point de prix, verbeux et inutile.)
- **D16 — Références aux taxonomies par clé.** Classes et catégories sont référencées par `key` (`crypto`, `alimentation`…). Clé inconnue → erreur avec la liste des clés valides en `hint`. Taxonomies éditables (nom, couleur, ordre) mais pas créées via l'API en V1 (seuls GET et PATCH sont exposés).
- **D17 — Annulation d'un lot.** Chaque écriture d'un lot est journalisée (`import_changes` : création ou état précédent). L'annulation rejoue le journal à l'envers ; refusée avec erreur structurée si une ligne créée est encore référencée par un autre lot.
- **D18 — Jetons API.** Jetons à forte entropie (`pop_…`) stockés en SHA-256 ; argon2 réservé au mot de passe (secret à faible entropie). Le seed utilise `POPOCHE_TOKEN` s'il est défini ; sinon il se connecte par mot de passe, crée un jeton `seed` à scope `write`, puis ingère en Bearer (chemin agent). Interface : chaque jeton affiche toujours `read` et `write`, le scope absent barré.

- **D18b — Rôle et visibilité appartiennent à l'utilisateur.** Après création d'un compte, une ré-ingestion ne modifie plus `role` ni `hidden` (réglés dans l'interface). Un compte masqué sort de tous les agrégats (patrimoine, positions, flux) mais ses transactions restent listées.
- **D19 — Prix « date seule ».** Horodatés à minuit (Paris) de la date donnée ; tout point horaire ultérieur du même jour le complète. (Écarté : 16 h UTC, qui plaçait le cours du jour dans le futur et bloquait le fournisseur horaire.)

## Calculs

- **D20 — Flux par ligne.** Flux de la ligne actif : achat/apport = +q×prix (cours de la transaction), vente/retrait = −q×prix, dividende rattaché à un actif = −montant (la valeur part vers la trésorerie). Flux de la ligne trésorerie : tous les montants sauf `interet` et `dividende` sans actif (rendement). Aux niveaux compte/classe/global, les flux internes se compensent ; les frais restent un flux sortant, donc **non déduits** de la variation.
- **D21 — Dettes.** Valeur d'une ligne de dette = −capital restant dû ; toute variation de capital est un flux : une dette n'a jamais de « variation de marché ». Le remboursement sur le compte courant est un flux sortant ; le coût des intérêts apparaît donc comme une dépense, pas comme une contre-performance.
- **D22 — Première valorisation = apport.** Le solde d'ouverture d'un compte (première valorisation d'une ligne partie de zéro) est compté comme flux entrant, pour ne pas apparaître comme un gain.
- **D23 — TWR, cas limite de la sortie totale.** Convention par défaut : flux en début de journée. Si la ligne est soldée dans la journée (V_jour = 0) ou si `V_veille + F_jour ≤ 0`, on applique la convention fin de journée `r = (V_jour − F_jour)/V_veille − 1` (et `r = 0` si `V_veille = 0`). Sans cela, une vente totale donnerait −100 %.
- **D24 — PRU en EUR.** PRU = moyenne pondérée des coûts d'achat convertis en EUR au taux du jour d'achat, hors frais ; remis à zéro quand la quantité revient à 0. La +/− value € inclut donc l'effet de change.
- **D25 — +/− value agrégée.** Classe/global : somme des +/− values € des lignes, rapportée à la somme des bases de coût (q×PRU pour les lignes cotées, apports nets pour les lignes sans instrument).
- **D26 — Répartition d'une ligne** = valeur / valeur de sa classe (niveau parent) ; d'une classe = valeur / total des actifs.
- **D27 — Début de période.** Valeur de départ = clôture de la veille du premier jour : 1J = hier, 7J = J−7, 1M/3M/6M/1A = même quantième, YTD = 31/12, TOUT = 0 avant le premier mouvement.
- **D28 — Lignes soldées.** Masquées dans les positions (valeur nulle), mais leurs flux et performances restent dans les agrégats de classe et global sur la période.
- **D29 — Investi et Sankey.** Investi = −Σ montants des virements internes des comptes courants dont la jambe opposée (`transfer_group`) est sur un compte épargne/investissement. Le Sankey ventile les destinations positives par compte ; une destination nette négative (retrait d'épargne) devient une source « Puisé dans l'épargne », comme l'excédent dépenses > revenus. Les remboursements de dette (ni dépense ni investissement) forment un nœud de destination « Remboursement de dettes », sinon le solde « Resté sur les comptes courants » serait faux.
- **D30 — Détection d'abonnements.** Sur les dépenses des comptes courants ayant un marchand ; montant ±15 % d'un prélèvement au suivant (une hausse ne casse pas la série) ; intervalles hebdo 7 j ±2, mensuel 30,4 j ±5, trimestriel 91 j ±10, annuel 365 j ±15 ; ≥ 3 occurrences (2 en annuel). Un abonnement déclaré par un agent est rattaché par marchand. Historique des montants recalculé à partir des prélèvements. Détecté mais en retard de plus d'un intervalle + tolérance → `arrete`.
- **D31 — Série échantillonnée.** Au-delà d'un an, un point par semaine (dernier jour de la semaine), plus le dernier point. 1J : un point par heure sur 24 h.

## Moteur

- **D40 — Recalcul « incrémental » par compte.** Une écriture recalcule entièrement les comptes touchés (un prix touche les comptes qui détiennent l'actif). Coût mesuré négligeable (< 1 s pour 3 ans). (Écarté : recalcul à partir de la date minimale, plus fragile pour un gain nul à cette échelle.)
- **D41 — Fournisseur simulé.** Marche aléatoire log-normale à graine fixe (hash actif + heure), volatilité par classe. Il ne complète que les heures postérieures au dernier prix connu ; un prix ingéré au même horodatage gagne toujours.
- **D41b — Aucune donnée inventée en production.** Le fournisseur simulé ne tourne que hors production (`NODE_ENV`) : en production, prix et taux viennent uniquement de l'ingestion. (Écarté : le garder avec des données réelles, il ajoutait de faux cours aux actifs réels.)

- **D42 — Rafraîchissement chaque minute.** Le planificateur interroge le fournisseur chaque minute ; celui-ci ne produit que les heures manquantes (aucun effet si tout est à jour). Plus simple qu'un calage sur l'heure pleine, et un seed est complété sans attendre.
- **D43 — Montants exposés au centime, pourcentages à 2 décimales.** La frontière API arrondit ; l'UI affiche ces valeurs telles quelles (héros arrondis à l'euro). Ainsi UI, API et MCP montrent des chiffres identiques (tests dédiés).

## Interface

- **D50 — Sélecteur de période** affiché sur Patrimoine et Investissements seulement (Flux a son sélecteur de mois, Abonnements n'a pas de période) ; la valeur vit dans l'URL et suit la navigation.
- **D51 — Regroupement « Autres (n) » du donut calculé par l'API** (`allocation.donut`), pour qu'aucun calcul ne vive dans le front.
- **D52 — Sankey sur mobile** : version compacte sans défilement (libellés sur deux lignes, hauteur accrue) plutôt qu'un défilement horizontal qui masquait les destinations.
- **D53 — Transactions de la page Flux** limitées au mois sélectionné (cohérence avec les indicateurs) ; l'API permet toute plage.
- **D54 — Mode discret** : touche « D » ; police Inter auto-hébergée ; icônes SVG dessinées à la main (aucune bibliothèque d'icônes).
- **D55 — E2E sur le build de production** (API qui sert le front) avec une base dédiée peuplée par le seed via l'API ; animations coupées (`reducedMotion`) pour des captures stables.

## Livraison

- **D56 — CI GitHub Actions.** À chaque push : typecheck, lint, tests (`ci.yml`, job `check`) ; puis, sur `main` uniquement, build de l’image publiée sur GHCR avec deux tags : `latest` (déployé) et le SHA du commit (retour arrière). E2E hors CI (navigateurs, durée).
- **D57 — Déploiement manuel en pull.** Le serveur n’est pas exposé : Portainer lit `docker-compose.yml` depuis le dépôt et l’on déclenche « Pull and redeploy » à la main. (Écarté : webhook, qui exige un serveur joignable ; Watchtower ou GitOps en polling, mise à jour non choisie.)
- **D58 — Un seul compose, configuré par l’environnement.** Image GHCR, mot de passe (`POPOCHE_PASSWORD`) et dossier de données (`POPOCHE_DATA_DIR`, volume nommé par défaut) fournis par Portainer : aucune valeur propre au serveur dans le dépôt.
- **D60 — Secrets locaux dans `.env`.** `POPOCHE_URL` et `POPOCHE_TOKEN` dans un `.env` à la racine (ignoré par git et Docker, modèle `.env.example`), chargé par `tsx --env-file-if-exists` pour `pnpm mcp`. (Écarté : dépendance `dotenv`, inutile avec Node 22.)
- **D59 — Garde-fou anti-fuite.** Hook pre-commit (fichiers ignorés forcés, liste locale de termes, gitleaks), action gitleaks et push protection GitHub.

## Modèle de données simplifié

- **D70 — Simplicité d'abord.** Popoche gère des quantités et leurs mouvements, puis les valorise. Aucun type de produit financier, aucune fiscalité, aucun cas particulier par plateforme : un nouveau produit ne demande aucune évolution du code.
- **D71 — Mouvement de ligne.** Un mouvement = date · compte · actif · delta de quantité (+ entrée, − sortie) · prix unitaire. Quantité détenue = Σ deltas. Une quantité reçue sans paiement (intérêts en nature, titre offert) a un prix unitaire de 0. Un échange = deux mouvements (+ actif acheté, − actif cédé).
- **D72 — PRU frais inclus, aucune notion de frais.** Prix unitaire = coût réel payé / quantité reçue, frais inclus. PRU = moyenne pondérée des entrées ; une sortie ne le modifie pas. Les frais n'existent pas dans Popoche : colonne « Frais » et champ `fee` supprimés (remplace D11 pour `fee`). (Écarté : PRU hors frais avec frais affichés à part.)
- **D73 — Prix publics, sinon plateforme.** Les plateformes donnent les quantités, à leur rythme. Les prix viennent de sources publiques rafraîchies en continu (cours, taux de change), recherchées par ISIN ou symbole ; à défaut (fonds non cotés), de la valeur déclarée par la plateforme. La date du dernier prix est affichée s'il n'est pas récent.
- **D74 — Quantité de la plateforme = contrôle.** La quantité affichée par la plateforme sert à vérifier la somme des mouvements ; un écart est signalé.
- **D75 — Quote-part de détention datée, par compte.** Chaque compte porte des périodes `{from, share}` (défaut 100 %). Tout chiffre affiché = chiffre du compte × quote-part à la date. Un changement de quote-part est un flux, pas une performance. Une part différente pour une partie du compte → compte séparé à l'import. Un seul utilisateur : aucun autre propriétaire modélisé (remplace l'exclusion « partage, foyer » pour ce seul point). (Écarté : quote-part par transaction, qui impose une comptabilité en parts.)

- **D76 — « Pour autrui ».** Ce qui quitte mon patrimoine via un compte partagé est une sortie, comme une dépense : part d'autrui de mes virements vers ce compte, moins ma part des apports d'un autre détenteur (`apport` sur un compte partagé), plus les cessions de quote-part ((s_avant − s_après) × valeur de la veille). Net positif → destination « Pour autrui » du Sankey ; négatif → source « Reçu d'autrui ». Épargné = revenus − dépenses − pour autrui. Investi = ma part de la jambe épargne/investissement. Aucune catégorie à saisir.
- **D77 — Affichage de la quote-part.** Partout, la valeur est ma part ; une ligne ou un compte détenu en partie affiche en dessous « 50 % de [valeur totale] ». Transactions : montant total et « dont 50 % à vous ». Abonnements : ma part du montant, historique des prix en montants totaux (un changement de quote-part n'est pas une hausse). La colonne « Frais » devient « PRU » (avec la quantité détenue).
- **D78 — Frais isolés = performance.** Un `frais` sur un placement (garde, réseau) réduit la performance, ce n'est plus un retrait (remplace D20 pour ce point). Sur un compte courant, un frais bancaire reste une `depense`.
- **D79 — Date de début d'analyse.** Réglage global (`settings.analysis_start`, Réglages › Analyse) : la période TOUT part de cette date au lieu du premier mouvement. Simple borne d'affichage et de calcul de période : les données antérieures restent en base et dans les cumuls (valeur, PRU, +/− value).
- **D80 — Évolution détaillée.** La carte Évolution bascule entre « Total » (courbe) et « Détail » (aires empilées des actifs hors dettes, par classe ; un clic descend dans une classe, en phase avec la Répartition). En € au niveau d'une classe : ses lignes seules (progression) ; en % : ses lignes + « Reste du patrimoine » (part de chaque ligne dans le total). Les lignes d'une classe prennent des nuances de sa couleur. Au-delà de 8 lignes, celles qui ne dépassent jamais 2 % de la classe sont regroupées. Une valeur négative (découvert) réduit la pile sans passer sous zéro.
- **D81 — Itérer en local sur les vraies données.** La base de dev (`data/popoche.db`, ignorée) reçoit les mêmes lots d'ingestion que la prod : mêmes chiffres, chaque changement se voit avant de committer ; on ne pousse et ne déploie qu'une version validée. Aucun cours simulé par défaut, en dev comme en prod (`POPOCHE_SIMULATED_MARKET=on` pour une démo). Les données fictives (`scripts/seed`) ne servent plus qu'aux tests E2E et aux captures du dépôt public, et refusent de tourner hors E2E (`POPOCHE_E2E=1`) : plus de commande `pnpm seed`.

## Pipeline d'import

- **D82 — Une seule pipeline : déposer → interpréter → ingérer.** Les données des établissements n'entrent que par la **boîte de dépôt** (`<données>/inbox/<connecteur>/`). On y dépose le fichier exporté, tel quel. Popoche lui applique son connecteur et ingère le lot en tout ou rien (`atomic`). Le fichier ingéré va dans `done/` (archive brute, horodatée), un fichier refusé dans `failed/` avec son rapport `<fichier>.erreurs.json`. Un fichier modifié depuis moins de 5 s attend le scan suivant (copie en cours). Le planificateur (D42) scanne la boîte chaque minute. Aucune IA dans la pipeline : un humain ou un agent ne fait que **déposer** (copie dans le dossier, `POST /v1/inbox/{connecteur}` ou outil MCP). `POST /v1/ingest` reste la couche en dessous, utilisée par les connecteurs et pour ce qui n'a pas de fichier (valorisation déclarée d'un bien). Les prix publics suivent leur propre chemin (D73). (Écarté : agrégateur DSP2 comme socle, qui remplace une dépendance par une autre avec une couverture partielle ; agent qui se connecte aux sites, fragile et qui manipule les identifiants ; IA qui interprète chaque fichier, non déterministe.)
- **D83 — Connecteur = un dossier, un type de fichier.** `connectors/<connecteur>/` contient `README.md` (où obtenir le fichier, ce qu'il contient, comment il est lu) et `connector.ts` (fonction pure `parse(fichier) → lot normé` : ni I/O ni dépendance, `external_id` déterministes, catégories incluses ; Popoche lui fournit les lecteurs de formats courants, CSV, JSON, XLSX, et le connecteur ne fait que la correspondance). Un établissement qui fournit deux exports a deux connecteurs. Le connecteur déclare sa `source` (partageable entre connecteurs d'un même établissement, imposée au lot) et sa cadence attendue (ex. 30 jours). Chargé à l'exécution, rechargé quand il change (Node 22 lit le TypeScript sans compilation) ; un connecteur invalide est signalé et ses fichiers attendent. Écrire un connecteur se fait une fois, par un humain ou un agent ; ensuite tout est déterministe.
- **D84 — Connecteurs réels hors dépôt.** Les connecteurs vivent dans `<données>/connectors/` (ignoré par git, volume en prod) : ils nomment des établissements réels. Le dépôt ne contient que le contrat et un connecteur fictif de test. (Écarté pour l'instant : publier des connecteurs dans un dépôt séparé.)
- **D85 — Fraîcheur.** Pour chaque compte visible : date de la dernière transaction ou valorisation, date du dernier lot appliqué de sa source, cadence de ses connecteurs. `a_rafraichir` si ni donnée ni import depuis plus d'une cadence ; `sans_connecteur` si aucun connecteur n'a cette source. Un compte clos se masque. Exposée par l'API (`GET /v1/freshness`) et le MCP. Popoche n'envoie aucune notification : c'est l'agent qui lit la fraîcheur et rappelle à l'humain quel export déposer.

## Idées écartées

- E2E dans la CI.
- Courbe « valeur vs capital investi ».
- Total des prélèvements des 30 prochains jours (calcul en front, non demandé).
- Points horaires de démonstration poussés par le seed (le fournisseur simulé les produit dans la journée).
- Création de classes/catégories via l'API (seulement GET/PATCH en V1).
- Regroupement des positions par établissement ou enveloppe.
- Quote-part par ligne ou par transaction (un compte séparé suffit).
- Dépôt par e-mail (une adresse dont les pièces jointes arrivent dans la boîte de dépôt) : simple raccourci, à rouvrir si besoin.
- Agrégateur DSP2 comme source optionnelle qui déposerait des fichiers dans la boîte.
