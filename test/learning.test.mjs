import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const { LearningFunction, insertGenerationJob, recommendedLearningDifficulty } = await import('../src/backend/learning/index.ts');

const learningWithScores = (scores) => ({
  learning: {
    prepare(sql) {
      assert.match(sql, /SELECT score FROM learning_sessions/);
      return { bind: () => ({ all: async () => ({ results: scores.map((score) => ({ score })) }) }) };
    },
  },
});

test('guided difficulty adapts to repeated results while respecting explicit choices', async () => {
  assert.equal(await recommendedLearningDifficulty(learningWithScores([96, 91, 94]), { lesson_id: 3, mastery: { avg: 93 } }), 5);
  assert.equal(await recommendedLearningDifficulty(learningWithScores([91, 88]), { lesson_id: 3, mastery: { avg: 86 } }), 4);
  assert.equal(await recommendedLearningDifficulty(learningWithScores([28, 35, 40]), { lesson_id: 3, mastery: { avg: 38 } }), 2);
  assert.equal(await recommendedLearningDifficulty(learningWithScores([]), { lesson_id: 3, mastery: { avg: null } }), 3);
  assert.equal(await recommendedLearningDifficulty(learningWithScores([]), { lesson_id: 3 }, 7), 5);
});

test('unknown inherited method names are rejected before reaching the AI provider', async () => {
  const extraColumns = ['session_date', 'awaiting_evaluation', 'review_plan', 'teacher_notes', 'attachements_id', 'mastery', 'gaps', 'diagram', 'mind_card', 'error_log', 'definitions', 'key_concepts', 'translations', 'lesson_scope', 'evaluations', 'is_book'];
  const chapter = { lesson_id: 41, subject_id: 9, lesson_name: 'Chapitre' };
  const env = {
    AI_CLIENT: {},
    subjects_data: {
      prepare(sql) {
        return {
          bind() {
            return {
              all: async () => ({ results: sql.includes('pragma') ? extraColumns.map((name) => ({ name })) : [] }),
              first: async () => sql.includes('FROM chapters') ? chapter : null,
              run: async () => ({ success: true }),
            };
          },
        };
      },
    },
  };
  for (const method of ['__proto__', 'constructor', 'toString']) {
    await assert.rejects(
      LearningFunction(env, 'learn', 'POST', { lesson_id: chapter.lesson_id, method }),
      /Unknown learn method/
    );
  }
});

test('course generation job allocation retries a colliding max id', async () => {
  const ids = [1];
  let raceOnce = true;
  const env = {
    subjects_data: {
      prepare(sql) {
        return {
          first: async () => ({ id: Math.max(...ids) + 1 }),
          bind(id, lessonId, payload) {
            return {
              run: async () => {
                assert.match(sql, /INSERT INTO generation_jobs/);
                if (raceOnce && id === 2) {
                  raceOnce = false;
                  ids.push(2);
                  throw new Error('D1_ERROR: UNIQUE constraint failed: generation_jobs.job_id');
                }
                assert.equal(lessonId, 17);
                assert.equal(payload, '{"outline":[]}');
                ids.push(id);
                return { meta: { changes: 1 } };
              },
            };
          },
        };
      },
    },
  };
  assert.equal(await insertGenerationJob(env, 17, '{"outline":[]}'), 3);
  assert.deepEqual(ids, [1, 2, 3]);
});
