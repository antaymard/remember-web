# Backend v2

Ce que le futur front appelle (`api.v2.*`). Les fonctions à la racine de `convex/` sont celles du POC : elles restent en service jusqu'à la bascule.

| Module | Pour |
| --- | --- |
| `moments` | créer, modifier, lire, lister, supprimer un souvenir ; brouillons ; souvenirs ouverts par d'autres |
| `sheets`, `links` | fiches personne, lieu, objet ; liens libres entre fiches |
| `explore` | recherche filtrée, accueil (`surface`), plongée (`dive`), « il y a un an » (`onThisDay`) |
| `collections` | regroupements déduits, à garder ou séparer |
| `sharing`, `people` | partage ; invitations, contacts, fiche reliée à un compte |
| `exchanges`, `stories` | anecdotes, part personnelle, clin d'œil ; plusieurs récits d'un même moment |
| `contexts` | contextes de vie, « où en était chacun » |
| `masked`, `maskedCode` | souvenirs masqués et leur code |
| `medias`, `files` | envoi, liens de lecture signés |
| `suggest`, `ai` | lieu, personnes et météo proposés ; récit dicté → souvenir ; recherche en langage naturel |
| `me`, `push` | profil, réglages, nouvelles ; notifications de la PWA |

Le contenu d'un souvenir est une liste ordonnée de `blocks` (texte, citation, médias). Chaque mise en page en dérive.

## Règles d'accès

- Tout est privé. Un accès est une ligne dans `shares`.
- Un brouillon ou un souvenir masqué ne s'ouvre à personne d'autre, même partagé.
- Une fiche personne ne se partage jamais. Un invité ne voit que le nom des présents, ni l'émotion ni les thèmes.
- Relier une fiche à un compte n'ouvre aucun ancien souvenir, sauf choix explicite.
- Une photo se lit par un lien signé d'une heure. L'original, qui contient le GPS, reste à son auteur.

## Migrer les données du POC

Les champs du POC ne sont ni modifiés ni supprimés ; la v2 remplit des champs et des tables à côté. À essayer d'abord sur un déploiement de développement chargé avec un export de la production.

1. Sauvegarder : `npx convex export --prod --path sauvegarde.zip`
2. Déployer : `npx convex deploy`. Rien ne change pour le POC, et ce qu'il écrit ensuite passe aussi en v2.
3. Migrer : `npx convex run --prod v2/migrations:run`. Peut être relancé.
4. Vérifier chaque table (`users`, `persons`, `places`, `things`, `moments`) :
   `npx convex run --prod v2/migrations:check '{"table":"moments"}'`
   Attendu : `not_migrated: 0` et `problems: []`. Si `next_cursor` n'est pas nul, relancer avec `"cursor"`. `medias_outside_r2` compte les photos qui ne sont pas dans le dossier R2 de leur propriétaire : à regarder avant l'étape 6.
5. Fabriquer les tailles d'image manquantes : `npx convex run --prod v2/migrations:makeMissingVariants`

À la bascule, quand plus personne n'utilise le POC :

6. Couper l'accès public du bucket R2. **Avant cela, les photos restent lisibles par leur URL publique.**
7. Supprimer les fonctions et les champs du POC (`medias`, `present_persons`, `shared_with_users`, `description`…) dans une seconde migration.

Une fiche modifiée en v2 (`v2_edited_at`) n'est plus modifiable depuis le POC, pour ne rien écraser.

## Variables d'environnement

Celles du POC (`R2_*`, `MISTRAL_API_KEY`, `VOICE_SERVER_*`), plus, facultatives : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (notifications) et `MISTRAL_MODEL`.

## Tests

`yarn test`
