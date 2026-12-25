import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const {QuizFunction,QuizStore} = await import('../src/backend/quiz/index.ts');

test('a missing directory secret stops creation before any lesson or AI request', async () => {
  const result = await QuizFunction({QUIZ_STORE:{}}, 'create', 'POST', {scope:'chapter',chapter_id:1}, 'creator');
  assert.equal(result.status, 503);
});

test('only the creator registers a quiz, the internal guest check returns only an expiry',async t=>{
  const stores = new Map();
  const env = {
    LUMAQUIZ_DIRECTORY_KEY: 'example',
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
  let attempts=0;
  t.mock.method(globalThis,'fetch',async(_,init)=>{
    assert.equal(JSON.parse(init.body).username,'creator');
    if (!attempts++) return Response.json({ok:false},{status:409});
    return Response.json({ok:true});
  });
  const create = (user,grader_model='org/example:free')=>QuizFunction(env,'create','POST',{
    scope:'chapter',chapter_id:1,grader_provider:'openrouter',grader_model
  },user);
  assert.equal((await create('creator','')).status,400);
  assert.equal((await create('')).status,401);
  const created = await (await create('creator')).json();
  assert.equal(attempts,2);
  assert.equal(created.questions_count,2);
  const {code,fetch_key}=created;
  assert.equal((await QuizFunction(env,'fetch','POST',{code,fetch_key},'creator')).status,403);
  const info=await (await QuizFunction(env,'info','POST',{code},'',true)).json();
  assert.deepEqual(Object.keys(info),['expires_at']);
  assert.ok(info.expires_at>Date.now());
  const get=key=>QuizFunction(env,'fetch','POST',{code,fetch_key:key},'',true);
  assert.equal((await get('bad')).status,404);
  const {quiz}=await (await get(fetch_key)).json();
  assert.equal(quiz.questions[0].correct,false);
  assert.equal(quiz.host,'creator');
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
