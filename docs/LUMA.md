# Luma · protocole et intégration

## Chemin d’une demande

1. Le client authentifié envoie `POST /api/luma/turn` avec le texte reconnu ou écrit. Ni l’audio ni le texte ne vont dans D1.
2. `main-client-worker` passe à `luma-client-worker` la liste complète des D1 accessibles, avec leurs noms et usages seulement. Les tables et colonnes n’arrivent qu’après sélection.
3. Luma choisit les bases et tables nécessaires; le worker principal valide jusqu’à douze bases et douze tables par étape dans `src/backend/luma/catalog.ts`, puis envoie leurs colonnes non sensibles avec types et descriptions.
4. Les lectures sont générées depuis des colonnes connues, des filtres paramétrés et un maximum de dix lignes. Aucun SQL ne vient du modèle.
5. Pour une écriture, le worker principal n’accepte que les champs sûrs de `WRITE_COLUMNS`. Une seconde génération, dans le contexte `ai.luma_guard`, doit approuver la modification ou la création avec un modèle différent. La politique `read_only` refuse l’écriture, `confirm_written` affiche des boutons, `confirm_voice` attend oui/non à l’oral et `direct` lance automatiquement la confirmation après que la phrase « je regarde… » a été présentée ou dite. Chaque proposition expire après cinq minutes.
6. `POST /api/luma/confirm` applique une seule ligne ou une création métier après `confirm: true`; une annulation, un conflit ou un refus n’écrit pas de donnée. Les suppressions ne sont pas un outil disponible.

## Stockage

- `GET /api/luma/conversations` et `GET /api/luma/conversations/<id>` lisent l’AI Gateway, seul endroit où les discussions sont gardées. Si elle est illisible, une erreur est affichée.
- Aucune question ni réponse n’est écrite dans D1 ou Vectorize. `GET /api/luma/history` répond une liste vide pour les apps déjà installées.
- `luma_data.luma_pending_actions` contient seulement la modification qui attend une confirmation, pendant cinq minutes.
- `POST /api/luma/reset` supprime de la Gateway la conversation indiquée par `conversation_id` et signale un échec.

Le client envoie ses huit derniers messages dans `recent`, limités à 600 caractères chacun.

`luma_data` n’est jamais proposée à Luma. Toutes les autres tables cataloguées peuvent être lues et leurs colonnes non sensibles peuvent être proposées à l’écriture si la session les possède. Les clés, secrets, jetons et tables techniques restent bloqués même en mode direct.

Les créations structurées couvrent `timetable.tasks`, `repeat_tasks`, `events`, `repeat_events`, ainsi que `school_data.ed_marks`. Luma peut d’abord demander le schéma complet pour expliquer les champs; les dates, le contenu de l’évaluation, le barème et le coefficient sont conservés dans la proposition afin d’être visibles avant l’enregistrement.

## Parents

L’élève choisit le nombre de questions des parents avec la préférence `luma.parent.quota` : `{ "limit": nombre ou null, "period": "day" ou "week" }`. `null` signifie sans limite, `0` coupe Luma pour les parents. `GET /api/luma/parent-quota` renvoie la règle et le nombre déjà utilisé.

Le compteur est vérifié et augmenté par une seule requête SQL, avec les jours et semaines de l’heure française. Une question dont la lecture demande deux appels ne compte qu’une fois : le premier appel remet un ticket à usage unique, valable dix minutes. Une erreur du serveur rend la question. Les parents ne peuvent ni lire ni modifier ce réglage.

## Réponse en deux appels

`POST /api/luma/turn` peut répondre `type: research`. Le client rappelle alors la même route avec `execute_plan` (parents) ou avec `execute_turn_id` et `databases` (élève). Le site et les trois apps suivent cette règle.

## Réglages IA

`ai.luma` contrôle l’ordre des modèles et `use_search` pour les réponses vocales. `ai.luma_guard` contrôle la vérification indépendante; le modèle de contrôle par défaut est Workers AI Llama 3.3 70B. Si la vérification échoue, n’est pas JSON, ou choisit le même identifiant de modèle que Luma, la modification est refusée.

## Contrats de service

- `LUMA_CLIENT` : liaison interne depuis `main-client-worker` vers `luma-client-worker`.
- `AI_CLIENT` : génération via `ai-client-worker`; contexte IA `luma` ou `luma_guard`.
- `luma_data` : base commune aux deux workers, résolue par nom dans l’architecture D1 de `update-client-account`.
- `POST /api/luma/transcribe` : transcription audio courte via Groq Whisper pour les navigateurs sans API Speech; l’app iPhone utilise Speech et AVAudioEngine.

Maintenir `catalog.ts` en phase avec `update-client-account/src/database/schema.ts` lorsqu’une table ou une colonne Lumaris change.
