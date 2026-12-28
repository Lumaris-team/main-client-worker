# Luma · protocole et intégration

## Chemin d’une demande

1. Le client authentifié envoie `POST /api/luma/turn` avec le texte reconnu ou écrit. L’audio brut ne va pas dans D1.
2. `main-client-worker` passe à `luma-client-worker` les noms et usages des D1 accessibles, sans tables ni colonnes. Les bases globales du service de messagerie ne sont pas liées au worker client et ne sont donc pas annoncées comme accessibles.
3. Luma choisit au plus deux bases; le worker principal renvoie uniquement les noms et usages des tables de ces bases. Luma choisit ensuite au plus deux tables, que le worker principal valide dans `src/backend/luma/catalog.ts` avant d’envoyer leurs colonnes non sensibles.
4. Les lectures sont générées depuis des colonnes connues, des filtres paramétrés et un maximum de cinq lignes. Aucun SQL ne vient du modèle.
5. Pour une écriture, le worker principal n’accepte que les champs listés dans `WRITE_COLUMNS`. Une seconde génération, dans le contexte `ai.luma_guard`, doit approuver la modification avec un modèle différent. La réponse contient un aperçu et expire après cinq minutes.
6. `POST /api/luma/confirm` n’applique qu’une seule ligne après `confirm: true`; une annulation ou un refus n’écrit pas de donnée. Les suppressions ne sont pas un outil disponible.

## Stockage

- `luma_data.luma_messages` conserve l’unique conversation; l’app et le site la rechargent avec `GET /api/luma/history`.
- `luma_data.luma_turns` conserve seulement l’étape interne en cours.
- `luma_data.luma_pending_actions` conserve les propositions avec leur compte propriétaire, leur expiration et leur statut.
- `lumaris-luma` contient des embeddings et des identifiants de message, dans l’index du compte Cloudflare du client. L’index est provisionné par `update-client-account`.
- `POST /api/luma/reset` efface conversation, étapes, confirmations et vecteurs associés.

L’historique récent est limité à six messages de 1 200 caractères; la mémoire Vectorize fournit au plus trois extraits de 500 caractères. Les tours abandonnés et validations expirées sont purgés au prochain tour.

Les D1 internes de Luma restent listées dans le catalogue initial. Seule `luma_messages` peut être choisie par une commande de lecture; les états d’exécution et la file de confirmation ne sont pas des outils.

## Réglages IA

`ai.luma` contrôle l’ordre des modèles et `use_search` pour les réponses vocales. `ai.luma_guard` contrôle la vérification indépendante; le modèle de contrôle par défaut est Workers AI Llama 3.3 70B. Si la vérification échoue, n’est pas JSON, ou choisit le même identifiant de modèle que Luma, la modification est refusée.

## Contrats de service

- `LUMA_CLIENT` : liaison interne depuis `main-client-worker` vers `luma-client-worker`.
- `AI_CLIENT` : génération via `ai-client-worker`; contexte IA `luma` ou `luma_guard`.
- `luma_data` : base commune aux deux workers, résolue par nom dans l’architecture D1 de `update-client-account`.
- `POST /api/luma/transcribe` : transcription audio courte via Groq Whisper pour les navigateurs sans API Speech; l’app iPhone utilise Speech et AVAudioEngine.

Maintenir `catalog.ts` en phase avec `update-client-account/src/database/schema.ts` lorsqu’une table ou une colonne Lumaris change.
