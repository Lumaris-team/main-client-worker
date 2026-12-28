import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const { SubjectsFunction } = await import('../src/backend/database/subjects.ts');

test('subject creation preserves trashed references and retries a concurrent id collision', async () => {
  const columns = [
    'subject_id', 'subject_name', 'ed_subject_id', 'ed_subject_code', 'ed_subject_name',
    'ai_comments', 'comments', 'tests_comments', 'methods', 'teacher_notes', 'attachements_id',
    'is_foreign_language', 'foreign_language', 'icon_id', 'chapters_diagram', 'graphs',
    'has_calculator', 'has_converter', 'has_readings', 'exam_templates',
  ];
  const rows = [{ subject_id: 1, subject_name: 'Déjà présent' }];
  const trashedSubjectIds = [5];
  let raceOnce = true;
  const db = {
    prepare(sql) {
      const all = async () => ({ results: sql.includes('table_info(subjects)') ? columns.map((name) => ({ name })) : [] });
      const first = async (params = []) => {
        if (sql.includes('MAX(subject_id)')) {
          const table = sql.match(/FROM (subjects|chapters|trash_chapters)/)?.[1];
          const ids = table === 'subjects' ? rows.map((row) => row.subject_id) : table === 'trash_chapters' ? trashedSubjectIds : [];
          return { m: Math.max(0, ...ids) };
        }
        if (sql.includes('FROM subjects WHERE subject_id')) return rows.find((row) => row.subject_id === params[0]) || null;
        return null;
      };
      const run = async (params = []) => {
        if (!sql.startsWith('INSERT INTO subjects')) return { meta: { changes: 1 } };
        const keys = sql.slice(sql.indexOf('(') + 1, sql.indexOf(')')).split(', ');
        const row = Object.fromEntries(keys.map((key, index) => [key, params[index]]));
        if (raceOnce && row.subject_id === 6) {
          raceOnce = false;
          rows.push({ subject_id: 6, subject_name: 'Créé en parallèle' });
          throw new Error('D1_ERROR: UNIQUE constraint failed: subjects.subject_id');
        }
        if (rows.some((item) => item.subject_id === row.subject_id)) {
          throw new Error('D1_ERROR: UNIQUE constraint failed: subjects.subject_id');
        }
        rows.push(row);
        return { meta: { changes: 1 } };
      };
      return {
        all,
        first: () => first(),
        run: () => run(),
        bind(...params) {
          return {
            all,
            first: () => first(params),
            run: () => run(params),
          };
        },
      };
    },
  };

  const result = await SubjectsFunction({ subjects_data: db }, 'create-subject', 'POST', { fields: { subject_name: 'Mathématiques' } });
  assert.equal(result.subject.subject_id, 7);
  assert.equal(result.subject.subject_name, 'Mathématiques');
  assert.equal(rows.length, 3);
});

test('subject creation stops when it cannot read the existing id range', async () => {
  const columns = ['subject_id', 'subject_name', 'methods', 'teacher_notes', 'attachements_id', 'is_foreign_language', 'foreign_language', 'icon_id', 'chapters_diagram', 'graphs', 'has_calculator', 'has_converter', 'has_readings', 'exam_templates'];
  const db = {
    prepare(sql) {
      return {
        all: async () => ({ results: sql.includes('table_info(subjects)') ? columns.map((name) => ({ name })) : [] }),
        first: async () => {
          if (sql.includes('MAX(subject_id)') && sql.includes('FROM subjects')) throw new Error('D1 connection unavailable');
          return null;
        },
        run: async () => assert.fail('an id must not be inserted after an incomplete range read'),
        bind() { return this; },
      };
    },
  };

  await assert.rejects(
    SubjectsFunction({ subjects_data: db }, 'create-subject', 'POST', { fields: { subject_name: 'Mathématiques' } }),
    /D1 connection unavailable/,
  );
});

test('subject deletion does not hide a failed chapter move or delete the subject', async () => {
  const columns = ['lesson_id', 'lesson_name', 'subject_id', 'body', 'session_date', 'awaiting_evaluation', 'review_plan', 'teacher_notes', 'attachements_id', 'mastery', 'gaps', 'diagram', 'mind_card', 'error_log', 'definitions', 'key_concepts', 'translations', 'lesson_scope', 'evaluations', 'is_book', 'trashed_at'];
  let subjectDeleteCount = 0;
  let batchCount = 0;
  const chapter = { lesson_id: 11, lesson_name: 'Cours', subject_id: 4, body: '' };
  const db = {
    prepare(sql) {
      const statement = {
        all: async () => {
          if (sql.includes('table_info(subjects)')) return { results: ['subject_id', 'subject_name', 'methods', 'teacher_notes', 'attachements_id', 'is_foreign_language', 'foreign_language', 'icon_id', 'chapters_diagram', 'graphs', 'has_calculator', 'has_converter', 'has_readings', 'exam_templates'].map((name) => ({ name })) };
          if (sql.includes('table_info(chapters)') || sql.includes('table_info(trash_chapters)')) return { results: columns.map((name) => ({ name })) };
          if (sql.includes('SELECT lesson_id FROM chapters')) return { results: [{ lesson_id: chapter.lesson_id }] };
          return { results: [] };
        },
        first: async () => sql.includes('SELECT * FROM chapters') ? chapter : null,
        run: async () => {
          if (sql.startsWith('DELETE FROM subjects')) subjectDeleteCount++;
          return { meta: { changes: 1 } };
        },
      };
      return { ...statement, bind: () => statement };
    },
    async batch() {
      batchCount++;
      throw new Error('D1 move transaction failed');
    },
  };

  await assert.rejects(SubjectsFunction({ subjects_data: db }, 'delete-subject', 'POST', { subject_id: 4 }), /D1 move transaction failed/);
  assert.equal(batchCount, 1);
  assert.equal(subjectDeleteCount, 0);
});
