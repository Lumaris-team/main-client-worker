import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const {QuizFunction,QuizStore} = await import('../src/backend/quiz/index.ts');

test('a missing quiz store stops creation before any lesson or AI request', async () => {
  const result = await QuizFunction({}, 'create', 'POST', {scope:'chapter',chapter_id:1}, 'creator');
  assert.equal(result.status, 503);
});

test('only the creator registers a quiz, the internal guest check returns only an expiry',async t=>{
  const stores = new Map();
  const env = {
    QUIZ_STORE: {
      idFromName: code=>code,
      get(code) {
        if (!stores.has(code)) {
          let saved;
          const state = {storage:{
            get: async()=>saved, put:async(_,v)=>{saved=v;}, delete:async()=>{saved=undefined;}, setAlarm:async()=>{}
          }};
          const store=new QuizStore(state);
          stores.set(code,{fetch:(url,opts)=>store.fetch(new Request(url,opts))});
        }
        return stores.get(code);
      }
    },
    subjects_data:{prepare:()=>({bind:()=>({first:async()=>({lesson_name:'Géographie',body:'La Terre'})})})},
    AI_CLIENT:{fetch:async()=>Response.json({ok:true,response:JSON.stringify({questions:[
      {type:'truefalse',prompt:'Invalid'},
      {type:'truefalse',prompt:'La Terre est plate ?',correct:'Faux'},
      {type:'choice',prompt:'Capitale ?',options:['Vienne','Paris'],correct:1}
    ]})})}
  };
  let attempts=0, published;
  const confirm = body => QuizFunction(env,'confirm','POST',body,'');
  t.mock.method(globalThis,'fetch',async(_,init)=>{
    const sent = JSON.parse(init.body);
    assert.equal(sent.username,'creator');
    if (!attempts++) return Response.json({ok:false},{status:409});
    // The site calls the account back before listing the code.
    published = {code:sent.code,proof:sent.proof};
    assert.equal((await confirm({...published,proof:'wrong'})).status,404);
    assert.equal((await confirm({code:sent.code})).status,404);
    const answer = await confirm(published);
    assert.equal(answer.status,200);
    assert.deepEqual(await answer.json(),{confirmed:true});
    return Response.json({ok:true});
  });
  const create = (user,grader_model='org/example:free')=>QuizFunction(env,'create','POST',{
    scope:'chapter',chapter_id:1,grader_provider:'openrouter',grader_model,
    knowledge_report:{enabled:true}
  },user);
  assert.equal((await create('creator','')).status,400);
  assert.equal((await create('')).status,401);
  const created = await (await create('creator')).json();
  assert.equal(attempts,2);
  assert.equal(created.questions_count,2);
  const {code,fetch_key}=created;
  assert.equal(JSON.stringify(created).includes(published.proof),false);
  const clock = t.mock.method(Date,'now',()=>new Date().getTime()+3*60*1000);
  assert.equal((await confirm(published)).status,404);
  clock.mock.restore();
  assert.equal((await QuizFunction(env,'fetch','POST',{code,fetch_key},'creator')).status,403);
  const info=await (await QuizFunction(env,'info','POST',{code},'',true)).json();
  assert.deepEqual(Object.keys(info),['expires_at']);
  assert.ok(info.expires_at>Date.now());
  const get=key=>QuizFunction(env,'fetch','POST',{code,fetch_key:key},'',true);
  assert.equal((await get('bad')).status,404);
  const {quiz}=await (await get(fetch_key)).json();
  assert.equal(quiz.questions[0].correct,false);
  assert.equal(quiz.host,'creator');
  assert.deepEqual(quiz.knowledge_report,{enabled:true});
  let grading;
  env.AI_CLIENT.fetch=async req=>{
    grading=await req.json();
    return Response.json({ok:true,response:JSON.stringify({score:85})});
  };
  const grade = await QuizFunction(env,'grade','POST',{code,fetch_key,question:{prompt:'Q'},answer:'A'},'',true);
  assert.equal(grade.status,200);
  assert.equal(grading.userId,'creator');
  assert.deepEqual(grading.plan.providers,[{
    provider:'openrouter',model:'org/example:free',use_search:false,halt_on_error:true,enabled:true
  }]);
});

test('knowledge report is internal, opt-in and uses one player-specific prompt with the chosen AI plan', async () => {
  const savedQuiz = {
    code: '123456', fetch_key: 'secret-key', created_at: Date.now(), host: 'creator', title: 'SVT',
    knowledge_report: { enabled: true },
    grader_plan: { providers: [{ provider: 'groq', model: 'llama-3.3-70b-versatile', enabled: true }] },
    questions: [
      { id: 0, type: 'choice', prompt: 'Que fait la chlorophylle ?', options: ['Elle absorbe la lumière', 'Elle produit des racines'], correct: 0 },
      { id: 1, type: 'written', prompt: 'Décris la photosynthèse.', expected: 'Conversion de lumière en énergie chimique.' },
    ],
  };
  const store = new QuizStore({ storage: {
    get: async () => savedQuiz,
    put: async () => {}, delete: async () => {}, setAlarm: async () => {},
  } });
  let aiRequest;
  const env = {
    QUIZ_STORE: { idFromName: code => code, get: () => ({ fetch: request => store.fetch(request) }) },
    AI_CLIENT: { fetch: async request => {
      aiRequest = await request.json();
      return Response.json({ ok: true, response: JSON.stringify({ report: 'Revois le rôle de la chlorophylle, puis reformule les étapes de la photosynthèse.' }) });
    } },
  };
  const denied = await QuizFunction(env, 'report', 'POST', { code: '123456', fetch_key: 'secret-key' }, 'creator');
  assert.equal(denied.status, 403);
  const disabled = await QuizFunction(env, 'report', 'POST', { code: '123456', fetch_key: 'bad' }, '', true);
  assert.equal(disabled.status, 404);
  const result = await QuizFunction(env, 'report', 'POST', {
    code: '123456', fetch_key: 'secret-key', pseudo: 'Alice',
    responses: [
      { question_id: 0, answer: 1, correct: false, feedback: 'La chlorophylle capte la lumière.' },
      { question_id: 1, answer: 'La chlorophylle transforme le CO2 en plante.', correct: false },
    ],
  }, '', true);
  assert.equal(result.status, 200);
  assert.match((await result.json()).report, /chlorophylle/);
  assert.equal(aiRequest.plan.providers[0].provider, 'groq');
  assert.match(aiRequest.prompt, /La chlorophylle transforme le CO2 en plante/);
  assert.match(aiRequest.prompt, /La chlorophylle capte la lumière/);
  assert.doesNotMatch(aiRequest.prompt, /réponse d'un autre joueur/i);
});

test('knowledge report requires the quiz creator to enable it', async () => {
  const savedQuiz = { code: '123456', fetch_key: 'secret-key', created_at: Date.now(), knowledge_report: { enabled: false }, questions: [{ id: 0, type: 'truefalse', prompt: 'Q', correct: true }] };
  const store = new QuizStore({ storage: { get: async () => savedQuiz, put: async () => {}, delete: async () => {}, setAlarm: async () => {} } });
  const env = { QUIZ_STORE: { idFromName: code => code, get: () => ({ fetch: request => store.fetch(request) }) }, AI_CLIENT: { fetch: async () => { throw new Error('must not call AI'); } } };
  const result = await QuizFunction(env, 'report', 'POST', { code: '123456', fetch_key: 'secret-key', responses: [] }, '', true);
  assert.equal(result.status, 403);
});
