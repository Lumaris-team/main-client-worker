import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const {acceptTransport,acceptsFileGrant,acceptsPublicRoute,readBody} = await import('../src/backend/auth/http.ts');
const {portableTable,schoolData} = await import('../src/backend/database/privacy.ts');
const {ExportFunction,ImportFunction} = await import('../src/backend/database/transfer.ts');
const {privacySettings} = await import('../src/backend/settings/privacy.ts');

test('only account public APIs are forwarded, with explicit browser origins',()=>{
  const valid = origin=>acceptTransport(new Request("https://account.test/api/",{headers:{origin}}));
  assert.equal(valid("https://lumaris.fr.eu.org"),true);
  assert.equal(valid("https://other.test"),false);
  assert.equal(valid("null"),false);
  assert.equal(acceptsPublicRoute("/api/ai/chat","POST"),true);
  assert.equal(acceptsPublicRoute("/api/ai/run","POST"),false);
  assert.equal(acceptsPublicRoute("/api/ai/translate","POST"),true);
  assert.equal(acceptsPublicRoute("/api/ai/translate","GET"),false);
  assert.equal(acceptsPublicRoute("/api/files/state/test","GET"),false);
  assert.equal(acceptsPublicRoute("/api/settings/credentials/store/MAIN_PASSWORD","PUT"),false);
  assert.equal(acceptsPublicRoute("/api/settings/credentials/ai-client-worker/OPENAI_API_TOKEN","PUT"),true);
  assert.equal(acceptsPublicRoute("/api/settings/credentials/ed-client-worker/ED_USERNAME","PUT"),false);
  assert.equal(acceptsPublicRoute("/api/ed/import","POST"),true);
  assert.equal(acceptsPublicRoute("/api/ed/timetable","GET"),true);
  assert.equal(acceptsPublicRoute("/api/ed/homeworks/pending","GET"),true);
  assert.equal(acceptsPublicRoute("/api/ed/homeworks/queue-done","POST"),true);
  assert.equal(acceptsPublicRoute("/api/ed/homeworks/done","POST"),true);
  assert.equal(acceptsPublicRoute("/api/ed/session/full","POST"),false);
  assert.equal(acceptsPublicRoute("/api/ed/files/list/E","GET"),false);
  assert.equal(acceptsFileGrant("/api/ed/files/list/E","GET",""),false);
});
test('body limits also cover streamed requests and preserve multipart fields',async()=>{
  const req = body=>new Request('https://account.test/',{method:"POST",body});
  await assert.rejects(readBody(req('x'.repeat(17000)),'/api/auth/remember'),RangeError);
  const form=new FormData();
  form.set("name","Mathématiques");
  assert.equal((await readBody(req(form),'/api/files/upload')).get('name'),'Mathématiques');
});
test('export, import and mirror skip service state and the privacy choice',async()=>{
  for (const name of ['Ed_SESSION','ed_device','ed_imports','privacy_choices','device_tokens','ai_provider_secrets','ai_provider_usage_daily','_cf_META']) {
    assert.equal(portableTable(name),false);
  }
  const db={prepare:sql=>{
    assert.ok(!sql.includes('ed_session'));
    return {all:async()=>({results:sql.includes('sqlite_master')?[{name:'ed_session'},{name:'learning_sessions'}]:[{id:1}]})};
  }};
  const result=await ExportFunction({learning:db});
  assert.deepEqual(result.databases.learning,{learning_sessions:[{id:1}]});
  const imported=await ImportFunction({learning:db},'POST',{databases:{learning:{ed_session:[{id:1}]}}});
  assert.equal(imported.rows,0);
  assert.deepEqual(JSON.parse(JSON.stringify(schoolData({data:[{
    token:"hidden",gtk:"hidden",cookies:["hidden"],username:"hidden",idCompte:12,
    nomProf:"hidden",note:10,date:"2026-12-01",matiere:{nom:"Mathématiques"}
  }]}))),{data:[{note:10,date:"2026-12-01",matiere:{nom:"Mathématiques"}}]});
});
test('automatic homework analysis requires a positive preference',async()=>{
  let homework_ai=0;
  const env = {school_data:{prepare:()=>({run:async()=>{},bind:value=>({run:async()=>{homework_ai=value;}}),first:async()=>({homework_ai})})}};
  assert.equal((await privacySettings(env,'GET',{})).homeworkAI,false);
  for (const homeworkAI of [true,false]) assert.equal((await privacySettings(env,'PUT',{homeworkAI})).homeworkAI,homeworkAI);
  assert.ok((await privacySettings(env,'DELETE',{})).error);
});
