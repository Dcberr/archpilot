import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createServer } from 'node:net';

test('Unavailable local inference leaves deterministic design operations available', async t=>{
  // An isolated listener that rejects connections provides a deterministic unavailable provider.
  const unavailable=createServer(socket=>socket.destroy());
  await new Promise(resolve=>unavailable.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:18086';
  const app=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('../apps/api/',import.meta.url),
    env:{...process.env,APP_PROFILE:'local-fast',API_PORT:'18086',AGENT_PROVIDER:'ollama',
      OLLAMA_BASE_URL:'http://127.0.0.1:'+unavailable.address().port,OLLAMA_CHAT_MODEL:'qwen3:0.6b'},stdio:['ignore','pipe','pipe']});
  let logs='',project;
  for(const stream of [app.stdout,app.stderr])stream.on('data',data=>{logs+=data;});
  async function api(path,status,method='GET',body) {
    const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer dev-alice',
      'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(response.status,status,await response.clone().text());
    return status===204?null:response.json();
  }
  t.after(async()=>{
    try{if(project)await api('/projects/'+project.id,204,'DELETE');}finally{app.kill();unavailable.close();}
  });
  let ready=false;
  for(let i=0;i<80&&!ready;i++){ready=await fetch(origin+'/health/ready').then(response=>response.ok).catch(()=>false);if(!ready)await delay(100);}
  assert.ok(ready&&app.exitCode===null,logs);
  project=await api('/projects',201,'POST',{name:'Provider outage rehearsal '+randomUUID(),region:'us-east-1',templateId:'T-03',templateVersion:'1'});
  const path='/projects/'+project.id;
  const draft=await api(path+'/draft',200);
  await api(path+'/agent/messages',503,'POST',{message:'Review this architecture',expectedRevision:draft.revision});
  assert.deepEqual((await api(path+'/agent/messages',200)).items,[]);
  const estimate=await api(path+'/cost-estimates',201,'POST',{expectedRevision:draft.revision});
  assert.ok(estimate.pricingSnapshotId);
  const review=await api(path+'/reviews',201,'POST',{expectedRevision:draft.revision,estimateId:estimate.id});
  assert.equal(review.coverage.ruleCount,8);
  assert.deepEqual((await api(path+'/draft',200)).snapshot,draft.snapshot);
  assert.ok(logs.includes('"status":503'));
  assert.ok(!logs.includes('Review this architecture')&&!logs.includes('Bearer dev-alice'));
});
