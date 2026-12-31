import { test } from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';

const { aiModels } = await import('../src/backend/ai_client.ts');
const env = (body, status = 200) => ({ AI_CLIENT: { fetch: async () => Response.json(body, { status }) } });

test('a refused catalog keeps its readable reason', async () => {
  const result = await aiModels(env({ ok:false, error:'Groq : clé API non configurée', models:[] }, 400), 'groq');
  assert.equal(result.error, 'Groq : clé API non configurée');
});

test('an internal failure of the AI worker still throws', async () => {
  await assert.rejects(aiModels(env({ error:'service_unavailable' }, 500), 'groq'));
});
