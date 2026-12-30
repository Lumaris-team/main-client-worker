export const LUMA_DATABASES = [
  {
    "name": "timetable",
    "description": "Planning, tâches, rappels, priorités et modèles.",
    "tables": [
      {
        "name": "methods",
        "description": "Méthodes de travail associées aux tâches.",
        "primaryKey": [],
        "columns": [
          {
            "name": "method_id",
            "type": "INTEGER",
            "description": "Identifiant de la méthode de travail."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "description",
            "type": "TEXT",
            "description": "Description ou aide."
          }
        ]
      },
      {
        "name": "priorities",
        "description": "Niveaux de priorité visuels.",
        "primaryKey": [],
        "columns": [
          {
            "name": "priority_id",
            "type": "INTEGER",
            "description": "Niveau de priorité."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "level",
            "type": "INTEGER",
            "description": "Rang qui ordonne le niveau de priorité."
          }
        ]
      },
      {
        "name": "attention_levels",
        "description": "Niveaux d’attention ou de difficulté.",
        "primaryKey": [],
        "columns": [
          {
            "name": "attention_level_id",
            "type": "INTEGER",
            "description": "Identifiant de attention level, utilisé dans niveaux d’attention ou de difficulté."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "level",
            "type": "INTEGER",
            "description": "Rang qui ordonne le niveau d’attention."
          }
        ]
      },
      {
        "name": "folders",
        "description": "Dossiers de classement du planificateur.",
        "primaryKey": [],
        "columns": [
          {
            "name": "folder_id",
            "type": "INTEGER",
            "description": "Identifiant de folder, utilisé dans dossiers de classement du planificateur."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "icon",
            "type": "TEXT",
            "description": "Icône choisie."
          },
          {
            "name": "parent_id",
            "type": "INTEGER",
            "description": "Dossier parent."
          }
        ]
      },
      {
        "name": "flags",
        "description": "Drapeaux colorés disponibles pour annoter les tâches.",
        "primaryKey": [],
        "columns": [
          {
            "name": "flag_id",
            "type": "INTEGER",
            "description": "Identifiant de flag, utilisé dans drapeaux colorés disponibles pour annoter les tâches."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "icon",
            "type": "TEXT",
            "description": "Icône choisie."
          },
          {
            "name": "description",
            "type": "TEXT",
            "description": "Description ou aide."
          }
        ]
      },
      {
        "name": "labels",
        "description": "Étiquettes personnalisées disponibles pour les tâches.",
        "primaryKey": [],
        "columns": [
          {
            "name": "label_id",
            "type": "INTEGER",
            "description": "Identifiant de label, utilisé dans étiquettes personnalisées disponibles pour les tâches."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "description",
            "type": "TEXT",
            "description": "Description ou aide."
          }
        ]
      },
      {
        "name": "task_types",
        "description": "Types et couleurs des tâches.",
        "primaryKey": [],
        "columns": [
          {
            "name": "type_id",
            "type": "INTEGER",
            "description": "Type de tâche."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "color",
            "type": "TEXT",
            "description": "Couleur associée."
          },
          {
            "name": "description",
            "type": "TEXT",
            "description": "Description ou aide."
          }
        ]
      },
      {
        "name": "templates",
        "description": "Modèles enregistrés pour créer des éléments.",
        "primaryKey": [
          "template_id"
        ],
        "columns": [
          {
            "name": "template_id",
            "type": "INTEGER",
            "description": "Identifiant de template, utilisé dans modèles enregistrés pour créer des éléments."
          },
          {
            "name": "kind",
            "type": "TEXT",
            "description": "Type d’élément créé par le modèle."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "payload",
            "type": "TEXT",
            "description": "Contenu structuré du modèle réutilisable."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          }
        ]
      },
      {
        "name": "events",
        "description": "Événements et tâches ponctuelles.",
        "primaryKey": [
          "task_id"
        ],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Périodes pendant lesquelles l’événement s’applique."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Informations complémentaires structurées sur l’événement."
          },
          {
            "name": "push_tasks",
            "type": "BOOLEAN",
            "description": "Indique les notifications liées à l’événement."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Action Lumaris associée à l’événement."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Indique si l’événement est prévu après les cours."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Moment de la journée associé à l’événement."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Créneau horaire associé à l’événement."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique si l’événement a été validé."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Périodes exclues de la récurrence de l’événement."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          }
        ]
      },
      {
        "name": "repeat_events",
        "description": "Événements répétitifs et leur récurrence.",
        "primaryKey": [
          "task_id"
        ],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Périodes pendant lesquelles l’événement récurrent s’applique."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Informations complémentaires structurées sur l’événement récurrent."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Périodes exclues de la récurrence de l’événement."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Action Lumaris associée à l’événement récurrent."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Indique si l’événement récurrent est prévu après les cours."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Moment de la journée associé à l’événement récurrent."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Créneau horaire associé à l’événement récurrent."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique si l’événement récurrent a été validé."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          }
        ]
      },
      {
        "name": "tasks",
        "description": "Tâches, devoirs locaux et tâches liées aux chapitres.",
        "primaryKey": [
          "task_id"
        ],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "allow_luma_to_do_it",
            "type": "INTEGER",
            "description": "Autorise Luma à exécuter l’action de cette tâche (1=oui, 0=non); ce champ est distinct de is_done et vaut 0 par défaut."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "subject_id",
            "type": "TEXT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "chapter_id",
            "type": "INT",
            "description": "Identifiant de chapter, utilisé dans tâches, devoirs locaux et tâches liées aux chapitres."
          },
          {
            "name": "chapter_part_id",
            "type": "INT",
            "description": "Identifiant de chapter part, utilisé dans tâches, devoirs locaux et tâches liées aux chapitres."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Périodes pendant lesquelles la tâche s’applique."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "type_id",
            "type": "INT",
            "description": "Type de tâche."
          },
          {
            "name": "methods_id",
            "type": "INT",
            "description": "Méthode de travail."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attention_level_id",
            "type": "INT",
            "description": "Identifiant de attention level, utilisé dans tâches, devoirs locaux et tâches liées aux chapitres."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Informations complémentaires structurées sur la tâche."
          },
          {
            "name": "is_homework",
            "type": "BOOLEAN",
            "description": "Indique si la tâche vient d’un devoir."
          },
          {
            "name": "homeworks_id",
            "type": "TEXT",
            "description": "Devoir ÉcoleDirecte associé."
          },
          {
            "name": "push_tasks",
            "type": "TEXT",
            "description": "Indique les notifications liées à la tâche."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Action Lumaris associée à la tâche."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Indique si la tâche est prévue après les cours."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Moment de la journée associé à la tâche."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Créneau horaire associé à la tâche."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique si la tâche a été validée."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Périodes exclues de la récurrence de la tâche."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          },
          {
            "name": "learn_method",
            "type": "TEXT",
            "description": "Méthode d’apprentissage liée à la tâche."
          }
        ]
      },
      {
        "name": "repeat_tasks",
        "description": "Tâches répétitives et leur récurrence.",
        "primaryKey": [
          "task_id"
        ],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "allow_luma_to_do_it",
            "type": "INTEGER",
            "description": "Autorise Luma à exécuter l’action de cette tâche (1=oui, 0=non); ce champ est distinct de is_done et vaut 0 par défaut."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "subject_id",
            "type": "TEXT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "chapter_id",
            "type": "INT",
            "description": "Identifiant de chapter, utilisé dans tâches répétitives et leur récurrence."
          },
          {
            "name": "chapter_part_id",
            "type": "INT",
            "description": "Identifiant de chapter part, utilisé dans tâches répétitives et leur récurrence."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Périodes pendant lesquelles la tâche récurrente s’applique."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "type_id",
            "type": "INT",
            "description": "Type de tâche."
          },
          {
            "name": "methods_id",
            "type": "INT",
            "description": "Méthode de travail."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attention_level_id",
            "type": "INT",
            "description": "Identifiant de attention level, utilisé dans tâches répétitives et leur récurrence."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Informations complémentaires structurées sur la tâche récurrente."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Périodes exclues de la récurrence de la tâche."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Action Lumaris associée à la tâche récurrente."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Indique si la tâche récurrente est prévue après les cours."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Moment de la journée associé à la tâche récurrente."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Créneau horaire associé à la tâche récurrente."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique si la tâche récurrente a été validée."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          }
        ]
      },
      {
        "name": "trash_events",
        "description": "Événements supprimés conservés dans la corbeille.",
        "primaryKey": [],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Données de periods associées à événements supprimés conservés dans la corbeille."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à événements supprimés conservés dans la corbeille."
          },
          {
            "name": "push_tasks",
            "type": "BOOLEAN",
            "description": "Valeur « push tasks » de la ligne, utilisée pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Valeur « linked action » de la ligne, utilisée pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Valeur « after class » de la ligne, utilisée pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Valeur « daypart » de la ligne, utilisée pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Valeur « slot » de la ligne, utilisée pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique l’état « validated » pour événements supprimés conservés dans la corbeille."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Données de excludes periods associées à événements supprimés conservés dans la corbeille."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          },
          {
            "name": "trashed_at",
            "type": "TEXT",
            "description": "Date à laquelle l’événement a été déplacé dans la corbeille."
          }
        ]
      },
      {
        "name": "trash_tasks",
        "description": "Tâches supprimées conservées dans la corbeille.",
        "primaryKey": [],
        "columns": [
          {
            "name": "task_id",
            "type": "INT",
            "description": "Identifiant de tâche ou événement."
          },
          {
            "name": "is_done",
            "type": "BOOLEAN",
            "description": "Indique si l’élément est terminé."
          },
          {
            "name": "allow_luma_to_do_it",
            "type": "INTEGER",
            "description": "Autorise Luma à exécuter l’action de cette tâche (1=oui, 0=non); ce champ est distinct de is_done et vaut 0 par défaut."
          },
          {
            "name": "parenttasks_id",
            "type": "INT",
            "description": "Tâches parentes."
          },
          {
            "name": "subtasks_id",
            "type": "INT",
            "description": "Sous-tâches."
          },
          {
            "name": "linked_tasks_id",
            "type": "INT",
            "description": "Tâches liées."
          },
          {
            "name": "steps",
            "type": "TEXT",
            "description": "Étapes détaillées."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "subject_id",
            "type": "TEXT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "chapter_id",
            "type": "INT",
            "description": "Identifiant de chapter, utilisé dans tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "chapter_part_id",
            "type": "INT",
            "description": "Identifiant de chapter part, utilisé dans tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "periods",
            "type": "TEXT",
            "description": "Données de periods associées à tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "flags_id",
            "type": "INT",
            "description": "Drapeaux associés."
          },
          {
            "name": "labels_id",
            "type": "INT",
            "description": "Étiquettes associées."
          },
          {
            "name": "type_id",
            "type": "INT",
            "description": "Type de tâche."
          },
          {
            "name": "methods_id",
            "type": "INT",
            "description": "Méthode de travail."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "priority_id",
            "type": "INT",
            "description": "Niveau de priorité."
          },
          {
            "name": "attention_level_id",
            "type": "INT",
            "description": "Identifiant de attention level, utilisé dans tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "urls",
            "type": "TEXT",
            "description": "Liens web associés."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "remind",
            "type": "BOOLEAN",
            "description": "Indique si un rappel est actif."
          },
          {
            "name": "remind_date",
            "type": "TEXT",
            "description": "Date du rappel."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "is_homework",
            "type": "BOOLEAN",
            "description": "Indique si la tâche vient d’un devoir."
          },
          {
            "name": "homeworks_id",
            "type": "TEXT",
            "description": "Devoir ÉcoleDirecte associé."
          },
          {
            "name": "push_tasks",
            "type": "TEXT",
            "description": "Valeur « push tasks » de la ligne, utilisée pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "linked_action",
            "type": "TEXT",
            "description": "Valeur « linked action » de la ligne, utilisée pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "duration",
            "type": "INT",
            "description": "Durée prévue."
          },
          {
            "name": "scope",
            "type": "TEXT",
            "description": "Portée du contenu."
          },
          {
            "name": "after_class",
            "type": "INTEGER",
            "description": "Valeur « after class » de la ligne, utilisée pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "daypart",
            "type": "TEXT",
            "description": "Valeur « daypart » de la ligne, utilisée pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "slot",
            "type": "TEXT",
            "description": "Valeur « slot » de la ligne, utilisée pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "validated",
            "type": "INTEGER",
            "description": "Indique l’état « validated » pour tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "frequency",
            "type": "TEXT",
            "description": "Règle de répétition."
          },
          {
            "name": "excludes_periods",
            "type": "TEXT",
            "description": "Données de excludes periods associées à tâches supprimées conservées dans la corbeille."
          },
          {
            "name": "next_date",
            "type": "TEXT",
            "description": "Prochaine date prévue."
          },
          {
            "name": "done_dates",
            "type": "TEXT",
            "description": "Dates de réalisation."
          },
          {
            "name": "trashed_at",
            "type": "TEXT",
            "description": "Date ou heure associée à tâches supprimées conservées dans la corbeille."
          }
        ]
      },
      {
        "name": "device_tokens",
        "description": "Appareils et préférences techniques de notifications.",
        "primaryKey": [],
        "columns": [
          {
            "name": "token_id",
            "type": "INT",
            "description": "Identifiant de token, utilisé dans appareils et préférences techniques de notifications."
          },
          {
            "name": "platform",
            "type": "TEXT",
            "description": "Valeur « platform » de la ligne, utilisée pour appareils et préférences techniques de notifications."
          },
          {
            "name": "push_token",
            "type": "TEXT",
            "description": "Identifiant technique de notification."
          },
          {
            "name": "app_version",
            "type": "TEXT",
            "description": "Valeur « app version » de la ligne, utilisée pour appareils et préférences techniques de notifications."
          },
          {
            "name": "device_name",
            "type": "TEXT",
            "description": "Valeur « device name » de la ligne, utilisée pour appareils et préférences techniques de notifications."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          },
          {
            "name": "last_seen",
            "type": "TEXT",
            "description": "Dernière présence à la synchronisation."
          },
          {
            "name": "disabled",
            "type": "BOOLEAN",
            "description": "Indique l’état « disabled » pour appareils et préférences techniques de notifications."
          }
        ]
      }
    ]
  },
  {
    "name": "subjects_data",
    "description": "Matières, chapitres, contenus de cours et outils pédagogiques.",
    "tables": [
      {
        "name": "subjects",
        "description": "Matières, options pédagogiques et liens ÉcoleDirecte.",
        "primaryKey": [],
        "columns": [
          {
            "name": "subject_id",
            "type": "INT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "subject_name",
            "type": "TEXT",
            "description": "Nom de la matière."
          },
          {
            "name": "ed_subject_id",
            "type": "INT",
            "description": "Identifiant de ed subject, utilisé dans matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "ed_subject_code",
            "type": "TEXT",
            "description": "Valeur « ed subject code » de la ligne, utilisée pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "ed_subject_name",
            "type": "TEXT",
            "description": "Valeur « ed subject name » de la ligne, utilisée pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "tests_comments",
            "type": "TEXT",
            "description": "Valeur « tests comments » de la ligne, utilisée pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "methods",
            "type": "TEXT",
            "description": "Données de methods associées à matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "teacher_notes",
            "type": "TEXT",
            "description": "Notes personnelles de cours."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "is_foreign_language",
            "type": "INTEGER",
            "description": "Indique l’état « is foreign language » pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "foreign_language",
            "type": "TEXT",
            "description": "Valeur « foreign language » de la ligne, utilisée pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "icon_id",
            "type": "TEXT",
            "description": "Identifiant de icon, utilisé dans matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "chapters_diagram",
            "type": "INTEGER",
            "description": "Diagramme des chapitres."
          },
          {
            "name": "graphs",
            "type": "TEXT",
            "description": "Graphiques enregistrés."
          },
          {
            "name": "has_calculator",
            "type": "INTEGER",
            "description": "Indique l’état « has calculator » pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "has_converter",
            "type": "INTEGER",
            "description": "Indique l’état « has converter » pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "has_readings",
            "type": "INTEGER",
            "description": "Indique l’état « has readings » pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "exam_templates",
            "type": "TEXT",
            "description": "Valeur « exam templates » de la ligne, utilisée pour matières, options pédagogiques et liens ÉcoleDirecte."
          },
          {
            "name": "error_log",
            "type": "TEXT",
            "description": "Journal des erreurs de révision de la matière, avec notion, réponse donnée et attendue, gravité et dates."
          }
        ]
      },
      {
        "name": "chapters",
        "description": "Chapitres, cours, évaluations, fiches et progression.",
        "primaryKey": [
          "lesson_id"
        ],
        "columns": [
          {
            "name": "lesson_id",
            "type": "INT",
            "description": "Identifiant du chapitre."
          },
          {
            "name": "lesson_name",
            "type": "TEXT",
            "description": "Nom ou libellé affiché pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "lesson_description",
            "type": "TEXT",
            "description": "Valeur « lesson description » de la ligne, utilisée pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "parents_lessons_id",
            "type": "TEXT",
            "description": "Identifiant de parents lessons, utilisé dans chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "childs_lessons_id",
            "type": "TEXT",
            "description": "Identifiant de childs lessons, utilisé dans chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "subject_id",
            "type": "INT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "tests_date",
            "type": "TEXT",
            "description": "Date du contrôle."
          },
          {
            "name": "body",
            "type": "TEXT",
            "description": "Contenu détaillé du cours."
          },
          {
            "name": "raw_lessons",
            "type": "TEXT",
            "description": "Texte source importé."
          },
          {
            "name": "raw_recorded_lessons",
            "type": "TEXT",
            "description": "Transcription source dictée."
          },
          {
            "name": "flashcards",
            "type": "TEXT",
            "description": "Flashcards du chapitre."
          },
          {
            "name": "tests",
            "type": "TEXT",
            "description": "Évaluations et exercices."
          },
          {
            "name": "tests_results",
            "type": "TEXT",
            "description": "Résultats d’évaluations."
          },
          {
            "name": "linked_files",
            "type": "TEXT",
            "description": "Fichiers liés."
          },
          {
            "name": "linked_quizlets",
            "type": "TEXT",
            "description": "Activités quiz liées."
          },
          {
            "name": "linked_websites",
            "type": "TEXT",
            "description": "Sites liés."
          },
          {
            "name": "is_method",
            "type": "BOOLEAN",
            "description": "Indique l’état « is method » pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "is_yearly",
            "type": "BOOLEAN",
            "description": "Indique l’état « is yearly » pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "methods",
            "type": "TEXT",
            "description": "Données de methods associées à chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "session_date",
            "type": "TEXT",
            "description": "Date ou heure associée à chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "awaiting_evaluation",
            "type": "INTEGER",
            "description": "Valeur « awaiting evaluation » de la ligne, utilisée pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "review_plan",
            "type": "TEXT",
            "description": "Plan de révision."
          },
          {
            "name": "teacher_notes",
            "type": "TEXT",
            "description": "Notes personnelles de cours."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "mastery",
            "type": "TEXT",
            "description": "Niveau de maîtrise."
          },
          {
            "name": "gaps",
            "type": "TEXT",
            "description": "Notions à retravailler."
          },
          {
            "name": "diagram",
            "type": "TEXT",
            "description": "Valeur « diagram » de la ligne, utilisée pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "mind_card",
            "type": "TEXT",
            "description": "Valeur « mind card » de la ligne, utilisée pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "error_log",
            "type": "TEXT",
            "description": "Valeur « error log » de la ligne, utilisée pour chapitres, cours, évaluations, fiches et progression."
          },
          {
            "name": "definitions",
            "type": "TEXT",
            "description": "Définitions du chapitre."
          },
          {
            "name": "key_concepts",
            "type": "TEXT",
            "description": "Notions clés."
          },
          {
            "name": "translations",
            "type": "TEXT",
            "description": "Traductions du contenu."
          },
          {
            "name": "lesson_scope",
            "type": "TEXT",
            "description": "Portée du cours."
          },
          {
            "name": "evaluations",
            "type": "TEXT",
            "description": "Évaluations du chapitre."
          },
          {
            "name": "is_book",
            "type": "INTEGER",
            "description": "Indique l’état « is book » pour chapitres, cours, évaluations, fiches et progression."
          }
        ]
      },
      {
        "name": "generation_jobs",
        "description": "État des générations et traitements de cours.",
        "primaryKey": [],
        "columns": [
          {
            "name": "job_id",
            "type": "INT",
            "description": "Identifiant de job, utilisé dans état des générations et traitements de cours."
          },
          {
            "name": "lesson_id",
            "type": "INT",
            "description": "Identifiant du chapitre."
          },
          {
            "name": "kind",
            "type": "TEXT",
            "description": "Valeur « kind » de la ligne, utilisée pour état des générations et traitements de cours."
          },
          {
            "name": "status",
            "type": "TEXT",
            "description": "État du traitement ou de la séance."
          },
          {
            "name": "payload",
            "type": "TEXT",
            "description": "Données de payload associées à état des générations et traitements de cours."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          },
          {
            "name": "updated_at",
            "type": "TEXT",
            "description": "Date de mise à jour."
          }
        ]
      },
      {
        "name": "trash_chapters",
        "description": "Chapitres supprimés conservés dans la corbeille.",
        "primaryKey": [],
        "columns": [
          {
            "name": "lesson_id",
            "type": "INT",
            "description": "Identifiant du chapitre."
          },
          {
            "name": "lesson_name",
            "type": "TEXT",
            "description": "Nom ou libellé affiché pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "lesson_description",
            "type": "TEXT",
            "description": "Valeur « lesson description » de la ligne, utilisée pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "parents_lessons_id",
            "type": "TEXT",
            "description": "Identifiant de parents lessons, utilisé dans chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "childs_lessons_id",
            "type": "TEXT",
            "description": "Identifiant de childs lessons, utilisé dans chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "subject_id",
            "type": "INT",
            "description": "Identifiant de la matière."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "comments",
            "type": "TEXT",
            "description": "Commentaire Lumaris."
          },
          {
            "name": "tests_date",
            "type": "TEXT",
            "description": "Date du contrôle."
          },
          {
            "name": "body",
            "type": "TEXT",
            "description": "Contenu détaillé du cours."
          },
          {
            "name": "raw_lessons",
            "type": "TEXT",
            "description": "Texte source importé."
          },
          {
            "name": "raw_recorded_lessons",
            "type": "TEXT",
            "description": "Transcription source dictée."
          },
          {
            "name": "flashcards",
            "type": "TEXT",
            "description": "Flashcards du chapitre."
          },
          {
            "name": "tests",
            "type": "TEXT",
            "description": "Évaluations et exercices."
          },
          {
            "name": "tests_results",
            "type": "TEXT",
            "description": "Résultats d’évaluations."
          },
          {
            "name": "linked_files",
            "type": "TEXT",
            "description": "Fichiers liés."
          },
          {
            "name": "linked_quizlets",
            "type": "TEXT",
            "description": "Activités quiz liées."
          },
          {
            "name": "linked_websites",
            "type": "TEXT",
            "description": "Sites liés."
          },
          {
            "name": "is_method",
            "type": "BOOLEAN",
            "description": "Indique l’état « is method » pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "is_yearly",
            "type": "BOOLEAN",
            "description": "Indique l’état « is yearly » pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "methods",
            "type": "TEXT",
            "description": "Données de methods associées à chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "session_date",
            "type": "TEXT",
            "description": "Date ou heure associée à chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "awaiting_evaluation",
            "type": "INTEGER",
            "description": "Valeur « awaiting evaluation » de la ligne, utilisée pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "review_plan",
            "type": "TEXT",
            "description": "Plan de révision."
          },
          {
            "name": "teacher_notes",
            "type": "TEXT",
            "description": "Notes personnelles de cours."
          },
          {
            "name": "attachements_id",
            "type": "TEXT",
            "description": "Références des fichiers joints."
          },
          {
            "name": "mastery",
            "type": "TEXT",
            "description": "Niveau de maîtrise."
          },
          {
            "name": "gaps",
            "type": "TEXT",
            "description": "Notions à retravailler."
          },
          {
            "name": "diagram",
            "type": "TEXT",
            "description": "Valeur « diagram » de la ligne, utilisée pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "mind_card",
            "type": "TEXT",
            "description": "Valeur « mind card » de la ligne, utilisée pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "error_log",
            "type": "TEXT",
            "description": "Valeur « error log » de la ligne, utilisée pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "definitions",
            "type": "TEXT",
            "description": "Définitions du chapitre."
          },
          {
            "name": "key_concepts",
            "type": "TEXT",
            "description": "Notions clés."
          },
          {
            "name": "translations",
            "type": "TEXT",
            "description": "Traductions du contenu."
          },
          {
            "name": "lesson_scope",
            "type": "TEXT",
            "description": "Portée du cours."
          },
          {
            "name": "evaluations",
            "type": "TEXT",
            "description": "Évaluations du chapitre."
          },
          {
            "name": "is_book",
            "type": "INTEGER",
            "description": "Indique l’état « is book » pour chapitres supprimés conservés dans la corbeille."
          },
          {
            "name": "trashed_at",
            "type": "TEXT",
            "description": "Date ou heure associée à chapitres supprimés conservés dans la corbeille."
          }
        ]
      }
    ]
  },
  {
    "name": "school_data",
    "description": "Notes, planning et devoirs synchronisés depuis ÉcoleDirecte.",
    "tables": [
      {
        "name": "ed_marks",
        "description": "Notes et moyennes synchronisées ou manuelles.",
        "primaryKey": [],
        "columns": [
          {
            "name": "mark_id",
            "type": "INT",
            "description": "Identifiant de mark, utilisé dans notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "periode",
            "type": "TEXT",
            "description": "Période scolaire."
          },
          {
            "name": "matiere",
            "type": "TEXT",
            "description": "Matière de la note."
          },
          {
            "name": "titre",
            "type": "TEXT",
            "description": "Titre de l’évaluation."
          },
          {
            "name": "note",
            "type": "TEXT",
            "description": "Note obtenue."
          },
          {
            "name": "note_sur",
            "type": "TEXT",
            "description": "Barème maximal."
          },
          {
            "name": "coefficient",
            "type": "TEXT",
            "description": "Coefficient de calcul."
          },
          {
            "name": "non_significatif",
            "type": "BOOLEAN",
            "description": "Valeur « non significatif » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "date",
            "type": "TEXT",
            "description": "Date de l’élément."
          },
          {
            "name": "date_saisie",
            "type": "TEXT",
            "description": "Valeur « date saisie » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "classe_moyenne",
            "type": "TEXT",
            "description": "Valeur « classe moyenne » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "classe_min",
            "type": "TEXT",
            "description": "Valeur « classe min » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "classe_max",
            "type": "TEXT",
            "description": "Valeur « classe max » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "commentaire",
            "type": "TEXT",
            "description": "Commentaire de l’évaluation."
          },
          {
            "name": "source",
            "type": "TEXT",
            "description": "Valeur « source » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "is_new",
            "type": "BOOLEAN",
            "description": "Indique l’état « is new » pour notes et moyennes synchronisées ou manuelles."
          },
          {
            "name": "signature",
            "type": "TEXT",
            "description": "Valeur « signature » de la ligne, utilisée pour notes et moyennes synchronisées ou manuelles."
          }
        ]
      },
      {
        "name": "ed_timetable",
        "description": "Emploi du temps ÉcoleDirecte normalisé.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "INTEGER",
            "description": "Identifiant technique unique."
          },
          {
            "name": "payload",
            "type": "TEXT",
            "description": "Données de payload associées à emploi du temps ÉcoleDirecte normalisé."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          }
        ]
      },
      {
        "name": "ed_homeworks",
        "description": "Devoirs ÉcoleDirecte, contenu, matière, dates et changements.",
        "primaryKey": [
          "id_devoir"
        ],
        "columns": [
          {
            "name": "id_devoir",
            "type": "TEXT",
            "description": "Valeur « ID devoir » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "date",
            "type": "TEXT",
            "description": "Date de l’élément."
          },
          {
            "name": "signature",
            "type": "TEXT",
            "description": "Valeur « signature » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "done",
            "type": "INTEGER",
            "description": "Indique si le devoir est terminé."
          },
          {
            "name": "is_new",
            "type": "INTEGER",
            "description": "Indique l’état « is new » pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "deleted",
            "type": "INTEGER",
            "description": "Valeur « deleted » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "first_seen",
            "type": "TEXT",
            "description": "Première détection du devoir."
          },
          {
            "name": "last_seen",
            "type": "TEXT",
            "description": "Dernière présence à la synchronisation."
          },
          {
            "name": "last_changed",
            "type": "TEXT",
            "description": "Dernière modification détectée."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "content_signature",
            "type": "TEXT",
            "description": "Valeur « content signature » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "prev_raw",
            "type": "TEXT",
            "description": "Valeur « prev raw » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          },
          {
            "name": "task_change_sig",
            "type": "TEXT",
            "description": "Valeur « task change sig » de la ligne, utilisée pour devoirs ÉcoleDirecte, contenu, matière, dates et changements."
          }
        ]
      }
    ]
  },
  {
    "name": "emails",
    "description": "Courriels importés et répartis dans les catégories Lumaris.",
    "tables": [
      {
        "name": "accounts",
        "description": "Comptes et configurations de messagerie reliés.",
        "primaryKey": [],
        "columns": [
          {
            "name": "received_at",
            "type": "TEXT",
            "description": "Valeur « received at » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "message_id",
            "type": "TEXT",
            "description": "Identifiant de message, utilisé dans comptes et configurations de messagerie reliés."
          },
          {
            "name": "sender",
            "type": "TEXT",
            "description": "Expéditeur du courriel."
          },
          {
            "name": "recipients",
            "type": "TEXT",
            "description": "Destinataires du courriel."
          },
          {
            "name": "cc",
            "type": "TEXT",
            "description": "Valeur « cc » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "bcc",
            "type": "TEXT",
            "description": "Valeur « bcc » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "html_body",
            "type": "TEXT",
            "description": "Valeur « html body » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "headers",
            "type": "TEXT",
            "description": "En-têtes techniques du message."
          },
          {
            "name": "attachements",
            "type": "TEXT",
            "description": "Valeur « attachements » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "size",
            "type": "REAL",
            "description": "Taille du fichier."
          },
          {
            "name": "subdomain",
            "type": "TEXT",
            "description": "Valeur « subdomain » de la ligne, utilisée pour comptes et configurations de messagerie reliés."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à comptes et configurations de messagerie reliés."
          }
        ]
      },
      {
        "name": "important",
        "description": "Courriels marqués comme importants.",
        "primaryKey": [],
        "columns": [
          {
            "name": "received_at",
            "type": "TEXT",
            "description": "Valeur « received at » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "message_id",
            "type": "TEXT",
            "description": "Identifiant de message, utilisé dans courriels marqués comme importants."
          },
          {
            "name": "sender",
            "type": "TEXT",
            "description": "Expéditeur du courriel."
          },
          {
            "name": "recipients",
            "type": "TEXT",
            "description": "Destinataires du courriel."
          },
          {
            "name": "cc",
            "type": "TEXT",
            "description": "Valeur « cc » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "bcc",
            "type": "TEXT",
            "description": "Valeur « bcc » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "html_body",
            "type": "TEXT",
            "description": "Valeur « html body » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "headers",
            "type": "TEXT",
            "description": "En-têtes techniques du message."
          },
          {
            "name": "attachements",
            "type": "TEXT",
            "description": "Valeur « attachements » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "size",
            "type": "REAL",
            "description": "Taille du fichier."
          },
          {
            "name": "subdomain",
            "type": "TEXT",
            "description": "Valeur « subdomain » de la ligne, utilisée pour courriels marqués comme importants."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à courriels marqués comme importants."
          }
        ]
      },
      {
        "name": "other",
        "description": "Courriels classés dans les autres messages.",
        "primaryKey": [],
        "columns": [
          {
            "name": "received_at",
            "type": "TEXT",
            "description": "Valeur « received at » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "message_id",
            "type": "TEXT",
            "description": "Identifiant de message, utilisé dans courriels classés dans les autres messages."
          },
          {
            "name": "sender",
            "type": "TEXT",
            "description": "Expéditeur du courriel."
          },
          {
            "name": "recipients",
            "type": "TEXT",
            "description": "Destinataires du courriel."
          },
          {
            "name": "cc",
            "type": "TEXT",
            "description": "Valeur « cc » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "bcc",
            "type": "TEXT",
            "description": "Valeur « bcc » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "html_body",
            "type": "TEXT",
            "description": "Valeur « html body » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "headers",
            "type": "TEXT",
            "description": "En-têtes techniques du message."
          },
          {
            "name": "attachements",
            "type": "TEXT",
            "description": "Valeur « attachements » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "size",
            "type": "REAL",
            "description": "Taille du fichier."
          },
          {
            "name": "subdomain",
            "type": "TEXT",
            "description": "Valeur « subdomain » de la ligne, utilisée pour courriels classés dans les autres messages."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à courriels classés dans les autres messages."
          }
        ]
      },
      {
        "name": "personal",
        "description": "Courriels personnels.",
        "primaryKey": [],
        "columns": [
          {
            "name": "received_at",
            "type": "TEXT",
            "description": "Valeur « received at » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "message_id",
            "type": "TEXT",
            "description": "Identifiant de message, utilisé dans courriels personnels."
          },
          {
            "name": "sender",
            "type": "TEXT",
            "description": "Expéditeur du courriel."
          },
          {
            "name": "recipients",
            "type": "TEXT",
            "description": "Destinataires du courriel."
          },
          {
            "name": "cc",
            "type": "TEXT",
            "description": "Valeur « cc » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "bcc",
            "type": "TEXT",
            "description": "Valeur « bcc » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "html_body",
            "type": "TEXT",
            "description": "Valeur « html body » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "headers",
            "type": "TEXT",
            "description": "En-têtes techniques du message."
          },
          {
            "name": "attachements",
            "type": "TEXT",
            "description": "Valeur « attachements » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "size",
            "type": "REAL",
            "description": "Taille du fichier."
          },
          {
            "name": "subdomain",
            "type": "TEXT",
            "description": "Valeur « subdomain » de la ligne, utilisée pour courriels personnels."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à courriels personnels."
          }
        ]
      },
      {
        "name": "support",
        "description": "Messages de support Lumaris.",
        "primaryKey": [],
        "columns": [
          {
            "name": "received_at",
            "type": "TEXT",
            "description": "Valeur « received at » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "message_id",
            "type": "TEXT",
            "description": "Identifiant de message, utilisé dans messages de support Lumaris."
          },
          {
            "name": "sender",
            "type": "TEXT",
            "description": "Expéditeur du courriel."
          },
          {
            "name": "recipients",
            "type": "TEXT",
            "description": "Destinataires du courriel."
          },
          {
            "name": "cc",
            "type": "TEXT",
            "description": "Valeur « cc » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "bcc",
            "type": "TEXT",
            "description": "Valeur « bcc » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "subject",
            "type": "TEXT",
            "description": "Matière du devoir."
          },
          {
            "name": "text_body",
            "type": "TEXT",
            "description": "Corps texte du message."
          },
          {
            "name": "html_body",
            "type": "TEXT",
            "description": "Valeur « html body » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "headers",
            "type": "TEXT",
            "description": "En-têtes techniques du message."
          },
          {
            "name": "attachements",
            "type": "TEXT",
            "description": "Valeur « attachements » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "raw",
            "type": "TEXT",
            "description": "Contenu source synchronisé."
          },
          {
            "name": "size",
            "type": "REAL",
            "description": "Taille du fichier."
          },
          {
            "name": "subdomain",
            "type": "TEXT",
            "description": "Valeur « subdomain » de la ligne, utilisée pour messages de support Lumaris."
          },
          {
            "name": "ai_comments",
            "type": "TEXT",
            "description": "Analyse ou commentaire IA."
          },
          {
            "name": "additional_data",
            "type": "TEXT",
            "description": "Données de additional data associées à messages de support Lumaris."
          }
        ]
      }
    ]
  },
  {
    "name": "settings",
    "description": "Préférences, profil, notifications et options du compte.",
    "tables": [
      {
        "name": "customization",
        "description": "Apparence, couleurs, polices et préférences visuelles.",
        "primaryKey": [
          "setting"
        ],
        "columns": [
          {
            "name": "setting",
            "type": "TEXT",
            "description": "Nom de la préférence."
          },
          {
            "name": "default_light",
            "type": "TEXT",
            "description": "Valeur « default light » de la ligne, utilisée pour apparence, couleurs, polices et préférences visuelles."
          },
          {
            "name": "default_dark",
            "type": "TEXT",
            "description": "Valeur « default dark » de la ligne, utilisée pour apparence, couleurs, polices et préférences visuelles."
          },
          {
            "name": "preferences",
            "type": "TEXT",
            "description": "Valeur « preferences » de la ligne, utilisée pour apparence, couleurs, polices et préférences visuelles."
          },
          {
            "name": "older_choice",
            "type": "TEXT",
            "description": "Valeur « older choice » de la ligne, utilisée pour apparence, couleurs, polices et préférences visuelles."
          },
          {
            "name": "active",
            "type": "TEXT",
            "description": "État ou valeur active."
          },
          {
            "name": "created_at",
            "type": "TIMESTAMP",
            "description": "Date de création."
          },
          {
            "name": "updated_at",
            "type": "TIMESTAMP",
            "description": "Date de mise à jour."
          }
        ]
      },
      {
        "name": "workspace_prefs",
        "description": "Préférences clé/valeur, dont les plans IA.",
        "primaryKey": [
          "user_id",
          "setting"
        ],
        "columns": [
          {
            "name": "user_id",
            "type": "TEXT",
            "description": "Identifiant du compte propriétaire."
          },
          {
            "name": "setting",
            "type": "TEXT",
            "description": "Nom de la préférence."
          },
          {
            "name": "default_value",
            "type": "TEXT",
            "description": "Valeur initiale."
          },
          {
            "name": "value",
            "type": "TEXT",
            "description": "Valeur active ou enregistrée."
          },
          {
            "name": "active",
            "type": "TEXT",
            "description": "État ou valeur active."
          },
          {
            "name": "updated_at",
            "type": "TIMESTAMP",
            "description": "Date de mise à jour."
          }
        ]
      },
      {
        "name": "securities",
        "description": "Préférences de sécurité du compte.",
        "primaryKey": [],
        "columns": [
          {
            "name": "security",
            "type": "TEXT",
            "description": "Valeur « security » de la ligne, utilisée pour préférences de sécurité du compte."
          },
          {
            "name": "default_medium",
            "type": "TEXT",
            "description": "Valeur « default medium » de la ligne, utilisée pour préférences de sécurité du compte."
          },
          {
            "name": "default_hard",
            "type": "TEXT",
            "description": "Valeur « default hard » de la ligne, utilisée pour préférences de sécurité du compte."
          },
          {
            "name": "preferences",
            "type": "TEXT",
            "description": "Valeur « preferences » de la ligne, utilisée pour préférences de sécurité du compte."
          },
          {
            "name": "older_choice",
            "type": "TEXT",
            "description": "Valeur « older choice » de la ligne, utilisée pour préférences de sécurité du compte."
          },
          {
            "name": "active",
            "type": "TEXT",
            "description": "État ou valeur active."
          }
        ]
      },
      {
        "name": "account_profile",
        "description": "Nom affiché et profil du compte.",
        "primaryKey": [
          "user_id"
        ],
        "columns": [
          {
            "name": "user_id",
            "type": "TEXT",
            "description": "Identifiant du compte propriétaire."
          },
          {
            "name": "first_name",
            "type": "TEXT",
            "description": "Prénom du profil."
          },
          {
            "name": "last_name",
            "type": "TEXT",
            "description": "Nom de famille du profil."
          },
          {
            "name": "updated_at",
            "type": "TIMESTAMP",
            "description": "Date de mise à jour."
          }
        ]
      },
      {
        "name": "account_notifications",
        "description": "Notifications Lumaris et leur état de lecture.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "user_id",
            "type": "TEXT",
            "description": "Identifiant du compte propriétaire."
          },
          {
            "name": "kind",
            "type": "TEXT",
            "description": "Valeur « kind » de la ligne, utilisée pour notifications Lumaris et leur état de lecture."
          },
          {
            "name": "title",
            "type": "TEXT",
            "description": "Titre affiché."
          },
          {
            "name": "body",
            "type": "TEXT",
            "description": "Contenu détaillé du cours."
          },
          {
            "name": "link",
            "type": "TEXT",
            "description": "Lien associé."
          },
          {
            "name": "read_at",
            "type": "TIMESTAMP",
            "description": "Date de lecture."
          },
          {
            "name": "created_at",
            "type": "TIMESTAMP",
            "description": "Date de création."
          }
        ]
      }
    ]
  },
  {
    "name": "storage",
    "description": "Métadonnées de fichiers et conversations de l’assistant standard.",
    "tables": [
      {
        "name": "artificial-intelligence",
        "description": "Index des conversations de l’assistant IA standard.",
        "primaryKey": [
          "conversation_id"
        ],
        "columns": [
          {
            "name": "conversation_id",
            "type": "TEXT",
            "description": "Identifiant de conversation, utilisé dans index des conversations de l’assistant IA standard."
          },
          {
            "name": "status",
            "type": "TEXT",
            "description": "État du traitement ou de la séance."
          },
          {
            "name": "created_at",
            "type": "TIMESTAMP",
            "description": "Date de création."
          }
        ]
      },
      {
        "name": "files",
        "description": "Métadonnées, chemins, tailles et dates de fichiers.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "path",
            "type": "TEXT",
            "description": "Chemin de classement."
          },
          {
            "name": "name",
            "type": "TEXT",
            "description": "Nom affiché."
          },
          {
            "name": "size",
            "type": "INTEGER",
            "description": "Taille du fichier."
          },
          {
            "name": "last_modified",
            "type": "TEXT",
            "description": "Date de modification de la source."
          },
          {
            "name": "created",
            "type": "TEXT",
            "description": "Valeur « created » de la ligne, utilisée pour métadonnées, chemins, tailles et dates de fichiers."
          },
          {
            "name": "source",
            "type": "TEXT",
            "description": "Valeur « source » de la ligne, utilisée pour métadonnées, chemins, tailles et dates de fichiers."
          },
          {
            "name": "remote_path",
            "type": "TEXT",
            "description": "Chemin dans le stockage distant."
          }
        ]
      }
    ]
  },
  {
    "name": "learning",
    "description": "Séances d’apprentissage, résultats et progression.",
    "tables": [
      {
        "name": "learning_sessions",
        "description": "Séances, scores, réponses et synthèses.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "subject_id",
            "type": "INTEGER",
            "description": "Identifiant de la matière."
          },
          {
            "name": "subject_name",
            "type": "TEXT",
            "description": "Nom de la matière."
          },
          {
            "name": "chapter_id",
            "type": "INTEGER",
            "description": "Identifiant de chapter, utilisé dans séances, scores, réponses et synthèses."
          },
          {
            "name": "chapter_name",
            "type": "TEXT",
            "description": "Nom du chapitre."
          },
          {
            "name": "activity_type",
            "type": "TEXT",
            "description": "Valeur « activity type » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "method",
            "type": "TEXT",
            "description": "Valeur « method » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "status",
            "type": "TEXT",
            "description": "État du traitement ou de la séance."
          },
          {
            "name": "difficulty",
            "type": "INTEGER",
            "description": "Valeur « difficulty » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "duration_seconds",
            "type": "INTEGER",
            "description": "Durée de séance en secondes."
          },
          {
            "name": "correct_count",
            "type": "INTEGER",
            "description": "Nombre de réponses correctes."
          },
          {
            "name": "question_count",
            "type": "INTEGER",
            "description": "Nombre de questions."
          },
          {
            "name": "score",
            "type": "REAL",
            "description": "Score obtenu."
          },
          {
            "name": "points",
            "type": "INTEGER",
            "description": "Points obtenus."
          },
          {
            "name": "content_json",
            "type": "TEXT",
            "description": "Valeur « content json » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "progress_json",
            "type": "TEXT",
            "description": "Valeur « progress json » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "answers_json",
            "type": "TEXT",
            "description": "Valeur « answers json » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "metrics_json",
            "type": "TEXT",
            "description": "Valeur « metrics json » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "summary",
            "type": "TEXT",
            "description": "Résumé de la séance."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          },
          {
            "name": "updated_at",
            "type": "TEXT",
            "description": "Date de mise à jour."
          },
          {
            "name": "completed_at",
            "type": "TEXT",
            "description": "Valeur « completed at » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "saved_at",
            "type": "TEXT",
            "description": "Valeur « saved at » de la ligne, utilisée pour séances, scores, réponses et synthèses."
          },
          {
            "name": "linked_tasks_id",
            "type": "INTEGER",
            "description": "Tâches liées."
          }
        ]
      },
      {
        "name": "learning_session_events",
        "description": "Questions, réponses et étapes détaillées d’une séance.",
        "primaryKey": [
          "event_id"
        ],
        "columns": [
          {
            "name": "event_id",
            "type": "INTEGER",
            "description": "Identifiant de event, utilisé dans questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "session_id",
            "type": "TEXT",
            "description": "Identifiant de session, utilisé dans questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "step_index",
            "type": "INTEGER",
            "description": "Position de l’étape."
          },
          {
            "name": "event_type",
            "type": "TEXT",
            "description": "Type d’événement d’apprentissage."
          },
          {
            "name": "question_id",
            "type": "TEXT",
            "description": "Identifiant de question, utilisé dans questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "answer_json",
            "type": "TEXT",
            "description": "Valeur « answer json » de la ligne, utilisée pour questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "is_correct",
            "type": "INTEGER",
            "description": "Indique l’état « is correct » pour questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "quality",
            "type": "INTEGER",
            "description": "Valeur « quality » de la ligne, utilisée pour questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "difficulty",
            "type": "INTEGER",
            "description": "Valeur « difficulty » de la ligne, utilisée pour questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "response_seconds",
            "type": "INTEGER",
            "description": "Valeur « response seconds » de la ligne, utilisée pour questions, réponses et étapes détaillées d’une séance."
          },
          {
            "name": "points",
            "type": "INTEGER",
            "description": "Points obtenus."
          },
          {
            "name": "feedback",
            "type": "TEXT",
            "description": "Retour pédagogique."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          }
        ]
      }
    ]
  },
  {
    "name": "luma_data",
    "description": "Données Lumaris du domaine luma_data.",
    "tables": [
      {
        "name": "luma_messages",
        "description": "Lignes de luma_messages utilisées par luma_data.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "role",
            "type": "TEXT",
            "description": "Valeur « role » de la ligne, utilisée pour lignes de luma_messages utilisées par luma_data."
          },
          {
            "name": "content",
            "type": "TEXT",
            "description": "Texte descriptif ou contenu de lignes de luma_messages utilisées par luma_data."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          }
        ]
      },
      {
        "name": "luma_turns",
        "description": "Lignes de luma_turns utilisées par luma_data.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "user_id",
            "type": "TEXT",
            "description": "Identifiant du compte propriétaire."
          },
          {
            "name": "state",
            "type": "TEXT",
            "description": "Valeur « state » de la ligne, utilisée pour lignes de luma_turns utilisées par luma_data."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          },
          {
            "name": "updated_at",
            "type": "TEXT",
            "description": "Date de mise à jour."
          }
        ]
      },
      {
        "name": "luma_pending_actions",
        "description": "Lignes de luma_pending_actions utilisées par luma_data.",
        "primaryKey": [
          "id"
        ],
        "columns": [
          {
            "name": "id",
            "type": "TEXT",
            "description": "Identifiant technique unique."
          },
          {
            "name": "user_id",
            "type": "TEXT",
            "description": "Identifiant du compte propriétaire."
          },
          {
            "name": "database_name",
            "type": "TEXT",
            "description": "Valeur « database name » de la ligne, utilisée pour lignes de luma_pending_actions utilisées par luma_data."
          },
          {
            "name": "table_name",
            "type": "TEXT",
            "description": "Valeur « table name » de la ligne, utilisée pour lignes de luma_pending_actions utilisées par luma_data."
          },
          {
            "name": "row_key_json",
            "type": "TEXT",
            "description": "Valeur « row key json » de la ligne, utilisée pour lignes de luma_pending_actions utilisées par luma_data."
          },
          {
            "name": "changes_json",
            "type": "TEXT",
            "description": "Valeur « changes json » de la ligne, utilisée pour lignes de luma_pending_actions utilisées par luma_data."
          },
          {
            "name": "summary",
            "type": "TEXT",
            "description": "Résumé de la séance."
          },
          {
            "name": "status",
            "type": "TEXT",
            "description": "État du traitement ou de la séance."
          },
          {
            "name": "expires_at",
            "type": "TEXT",
            "description": "Valeur « expires at » de la ligne, utilisée pour lignes de luma_pending_actions utilisées par luma_data."
          },
          {
            "name": "created_at",
            "type": "TEXT",
            "description": "Date de création."
          }
        ]
      }
    ]
  }
] as const;

export function lumaTable(database: string, table: string) {
  const db = LUMA_DATABASES.find(item => item.name === database);
  return db?.tables.find(item => item.name === table) || null;
}
