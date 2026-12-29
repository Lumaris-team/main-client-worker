# Luma · protocole et intégration

## Chemin d’une demande

1. Le client authentifié envoie `POST /api/luma/turn` avec le texte reconnu ou écrit. L’audio brut ne va pas dans D1.
2. `main-client-worker` passe à `luma-client-worker` la liste complète des D1 accessibles, avec leurs noms et usages seulement. Les tables et colonnes n’arrivent qu’après sélection.
3. Luma choisit les bases et tables nécessaires; le worker principal valide jusqu’à douze bases et douze tables par étape dans `src/backend/luma/catalog.ts`, puis envoie leurs colonnes non sensibles avec types et descriptions.
4. Les lectures sont générées depuis des colonnes connues, des filtres paramétrés et un maximum de dix lignes. Aucun SQL ne vient du modèle.
5. Pour une écriture, le worker principal n’accepte que les champs sûrs de `WRITE_COLUMNS`. Une seconde génération, dans le contexte `ai.luma_guard`, doit approuver la modification ou la création avec un modèle différent. La politique `read_only` refuse l’écriture, `confirm_written` affiche des boutons, `confirm_voice` attend oui/non à l’oral et `direct` lance automatiquement la confirmation après que la phrase « je regarde… » a été présentée ou dite. Chaque proposition expire après cinq minutes.
6. `POST /api/luma/confirm` applique une seule ligne ou une création métier après `confirm: true`; une annulation, un conflit ou un refus n’écrit pas de donnée. Les suppressions ne sont pas un outil disponible.

## Stockage

- `luma_data.luma_messages` conserve l’unique conversation; l’app et le site la rechargent avec `GET /api/luma/history`.
- `luma_data.luma_turns` conserve seulement l’étape interne en cours.
- `luma_data.luma_pending_actions` conserve les propositions avec leur compte propriétaire, leur expiration et leur statut.
- `lumaris-luma` contient des embeddings et des identifiants de message, dans l’index du compte Cloudflare du client. L’index est provisionné par `update-client-account`.
- `POST /api/luma/reset` efface conversation, étapes, confirmations et vecteurs associés.

L’historique récent est limité à six messages de 1 200 caractères; la mémoire Vectorize fournit au plus trois extraits de 500 caractères. Les tours abandonnés et validations expirées sont purgés au prochain tour.

Les D1 internes de Luma restent listées dans le catalogue initial. `luma_messages` peut être lue pour la conversation; `luma_turns` et `luma_pending_actions` sont toujours masquées. Toutes les autres tables cataloguées peuvent être lues et leurs colonnes non sensibles peuvent être proposées à l’écriture si la session les possède. Les clés, secrets, jetons et tables techniques restent bloqués même en mode direct.

Les créations structurées couvrent `timetable.tasks`, `repeat_tasks`, `events`, `repeat_events`, ainsi que `school_data.ed_marks`. Luma peut d’abord demander le schéma complet pour expliquer les champs; les dates, le contenu de l’évaluation, le barème et le coefficient sont conservés dans la proposition afin d’être visibles avant l’enregistrement.

## Réglages IA

`ai.luma` contrôle l’ordre des modèles et `use_search` pour les réponses vocales. `ai.luma_guard` contrôle la vérification indépendante; le modèle de contrôle par défaut est Workers AI Llama 3.3 70B. Si la vérification échoue, n’est pas JSON, ou choisit le même identifiant de modèle que Luma, la modification est refusée.

## Contrats de service

- `LUMA_CLIENT` : liaison interne depuis `main-client-worker` vers `luma-client-worker`.
- `AI_CLIENT` : génération via `ai-client-worker`; contexte IA `luma` ou `luma_guard`.
- `luma_data` : base commune aux deux workers, résolue par nom dans l’architecture D1 de `update-client-account`.
- `POST /api/luma/transcribe` : transcription audio courte via Groq Whisper pour les navigateurs sans API Speech; l’app iPhone utilise Speech et AVAudioEngine.

Maintenir `catalog.ts` en phase avec `update-client-account/src/database/schema.ts` lorsqu’une table ou une colonne Lumaris change.
