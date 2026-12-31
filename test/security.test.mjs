import test from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
const {AccountFunction} = await import('../src/backend/settings/account.ts');
const {ServerSettingsFunction} = await import('../src/backend/settings/server.ts');

const HASH = 'pbkdf2-sha256$6$100000$salt$key';

// `passwords` holds the current clear values, only to answer /password/verify.
function account({hash = HASH, passwords = {student:'ancien-secret',parent:'parent-secret'}} = {}) {
  const stored = [];
  const env = {
    settings: {},
    AUTH_CLIENT_WORKER: {async fetch(url, init) {
      const path = new URL(url).pathname, body = JSON.parse(init.body);
      if (path === '/api/password/verify') return Response.json({}, {status:passwords[body.role] === body.password ? 200 : 403});
      if (path === '/api/password/hash') return hash ? Response.json({hash}) : new Response(null,{status:404});
      return Response.json({revoked:true});
    }},
    UPDATER: {async fetch(url, init) {
      stored.push({name:new URL(url).pathname.split('/').pop(), value:JSON.parse(init.body).value});
      return Response.json({set:true});
    }},
  };
  const post = (path, body) => AccountFunction(env, path, 'POST', body, {sub:'camille',role:'student'}, '192.0.2.1');
  return {stored, post};
}

test('only the hash of a new password reaches the secret store', async () => {
  const {stored, post} = account();
  assert.deepEqual(await post('/password',{current:'ancien-secret',next:'nouveau-secret'}),{changed:true});
  assert.deepEqual(await post('/parents-password',{next:'autre-secret'}),{changed:true});
  assert.deepEqual(stored,[{name:'MAIN_PASSWORD',value:HASH},{name:'PARENTS_PASSWORD',value:HASH}]);
});

test('nothing is stored when the password cannot be hashed', async () => {
  for (const hash of [null,'nouveau-secret']) {
    const {stored, post} = account({hash});
    assert.equal((await post('/password',{current:'ancien-secret',next:'nouveau-secret'})).error,'update_failed');
    assert.equal((await post('/parents-password',{next:'autre-secret'})).error,'update_failed');
    assert.deepEqual(stored,[]);
  }
});

test('wrong, weak, short or shared passwords are refused before any write', async () => {
  const {stored, post} = account();
  const change = async (current, next) => (await post('/password',{current,next})).error;
  assert.equal(await change('mauvais','nouveau-secret'),'wrong_password');
  assert.equal(await change('ancien-secret','court'),'invalid_new_password');
  assert.equal(await change('ancien-secret','motdepasse123'),'weak_password');
  assert.equal(await change('ancien-secret','camille2026'),'weak_password');
  assert.equal(await change('ancien-secret','parent-secret'),'password_shared');
  assert.equal(await change({$ne:''},'nouveau-secret'),'missing_current_password');
  assert.deepEqual(stored,[]);
});

test('internal failure details stay in the logs', async t => {
  const logged = t.mock.method(console,'warn',() => {});
  const detail = 'D1_ERROR: no such table accounts at /Users/private/path';
  const env = {UPDATER:{async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/all') return Response.json({
      workers:[{name:'ai-client-worker',exists:true,error:detail}],
      storage:{errors:[detail],missing_tables:[]},
    });
    if (path === '/resources') return Response.json({secrets_store:{error:detail}});
    return Response.json({result:{status:'error',message:detail,errors:[detail]}});
  }}};
  const diagnostics = await ServerSettingsFunction(env,'/diagnostics','GET');
  const action = await ServerSettingsFunction(env,'/action','POST',{action:'main'});
  for (const {body} of [diagnostics,action]) assert.equal(JSON.stringify(body).includes('D1_ERROR'),false);
  assert.equal(diagnostics.body.workers[0].error,'step_failed');
  assert.equal(diagnostics.body.storage.errors.length,1);
  assert.equal(action.body.result.result.status,'error');
  assert.ok(logged.mock.callCount() > 0);
});
