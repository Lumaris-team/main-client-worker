import test from 'node:test';
import assert from 'node:assert/strict';
import {megaFilesProxy,megaFileUploadStream} from '../src/backend/mega_client.ts';
import {aiProxy} from '../src/backend/ai_client.ts';

for (const [service,proxy] of [['MEGA_CLIENT',megaFilesProxy],['AI_CLIENT',aiProxy]]) {
  test(service + ' forwards a multipart file without altering bytes or reusing the boundary', async () => {
    const headers = new Headers({'Content-Type':'multipart/form-data; boundary=old'});
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array([0,194,225,255])]),'été.bin');
    form.set('relativePath','Dossier/été.bin');
    const env = { [service]: { async fetch(request) {
      assert.notEqual(request.headers.get('Content-Type'),headers.get('Content-Type'));
      const incoming = await request.formData();
      assert.equal(incoming.get('relativePath'),'Dossier/été.bin');
      assert.deepEqual([...new Uint8Array(await incoming.get('file').arrayBuffer())],[0,194,225,255]);
      return Response.json({success:true});
    }} };
    assert.deepEqual(await proxy(env,'upload','POST',form,headers),{success:true});
  });
}
test('MEGA refuses logical failures even with an HTTP 200',async()=>{
  const env={ MEGA_CLIENT: {fetch:async()=>Response.json({success:false,error:'offline'})}};
  await assert.rejects(megaFilesProxy(env,'list','GET'),/offline/);
});

test('MEGA preserves 404 and 400 statuses on proxied errors',async()=>{
  for (const status of [400,404]) {
    const env={ MEGA_CLIENT: {fetch:async()=>Response.json({success:false,error:'missing'},{status})}};
    await assert.rejects(megaFilesProxy(env,'read/missing','GET'),err=>err.status===status && /missing/.test(err.message));
  }
});

test('MEGA file proxy forwards the originating client IP without adding it to request bodies',async()=>{
  const seen=[];
  const env={MEGA_CLIENT:{fetch:async request=>{seen.push(request);return Response.json({success:true});}}};
  await megaFilesProxy(env,'list/files','GET',null,new Headers(),'192.0.2.19');
  await megaFileUploadStream(env,'files/a.bin',new Uint8Array([1,2]),2,'192.0.2.19');
  assert.equal(seen[0].headers.get('X-Lumaris-Client-IP'),'192.0.2.19');
  assert.equal(seen[1].headers.get('X-Lumaris-Client-IP'),'192.0.2.19');
  assert.equal(await seen[0].text(),'');
});
