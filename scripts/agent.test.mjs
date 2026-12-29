import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { pool } from './database.mjs';

const origin='http://127.0.0.1:18083';
test('Agent queued run, persisted SSE, scoped tools, retrieval, proposal and cancellation',async t=>{
  const app=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('../apps/api/',import.meta.url),env:{...process.env,APP_PROFILE:'local-fast',API_PORT:'18083',AGENT_PROVIDER:'mock'},stdio:['ignore','pipe','pipe']});
  let logs='';for(const stream of [app.stdout,app.stderr])stream.on('data',data=>{logs+=data;});
  t.after(async()=>{app.kill();await pool.end();});
  let ready=false;for(let i=0;i<60&&!ready;i++){ready=await fetch(origin+'/health/ready').then(response=>response.ok).catch(()=>false);if(!ready)await delay(100);}assert.ok(ready,logs);
  async function api(path,status,method='GET',body,actor='dev-alice',key){
    const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+actor,...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});assert.equal(response.status,status,await response.clone().text());return status===204?null:response.json();
  }
  const project=await api('/projects',201,'POST',{name:'Sprint 7 smoke '+randomUUID(),region:'us-east-1',templateId:'T-03',templateVersion:'1'});
  const base='/projects/'+project.id, path=base+'/agent';
  const draft=await api(base+'/draft',200);
  const input={message:'Đánh giá rủi ro, chi phí và bật MultiAZ RDS',expectedRevision:draft.revision};const key=randomUUID();
  await api(path+'/messages',404,'POST',input,'dev-bob',key);
  await api(path+'/messages',409,'POST',{...input,expectedRevision:999},'dev-alice',randomUUID());
  const run=await api(path+'/messages',201,'POST',input,'dev-alice',key);
  assert.equal((await api(path+'/messages',201,'POST',input,'dev-alice',key)).id,run.id);
  await api(path+'/messages',409,'POST',{...input,message:'Different'},'dev-alice',key);
  await api(path+'/runs/'+run.id,404,'GET',undefined,'dev-bob');
  const stream=await fetch(origin+'/api/v1'+path+'/runs/'+run.id+'/events',{headers:{Authorization:'Bearer dev-alice'},signal:AbortSignal.timeout(30_000)});
  assert.equal(stream.status,200);assert.match(stream.headers.get('content-type'),/text\/event-stream/);const events=await stream.text();
  assert.match(events,/event: run\.completed/);assert.match(events,/event: tool\.started/);assert.match(events,/event: tool\.completed/);
  const eventIds=[...events.matchAll(/^id: (\d+)$/gm)].map(match=>Number(match[1]));assert.ok(eventIds.length>=5&&eventIds.every((id,index)=>index===0||id>eventIds[index-1]));
  const resumed=await fetch(origin+'/api/v1'+path+'/runs/'+run.id+'/events',{headers:{Authorization:'Bearer dev-alice','Last-Event-ID':String(eventIds.at(-2))}});
  const tail=await resumed.text();assert.match(tail,/run\.completed/);assert.ok(!tail.includes('run.queued'));
  const finished=await api(path+'/runs/'+run.id,200);
  assert.equal(finished.status,'completed',JSON.stringify(finished));assert.equal(finished.provider,'mock');assert.ok(finished.result.citations.length);assert.ok(finished.result.citations.every(citation=>citation.url.startsWith('https://docs.aws.amazon.com/')));
  const {evidence}=finished.result;assert.ok(evidence.some(item=>item.kind==='estimate'));assert.ok(evidence.some(item=>item.kind==='review'));const proposal=evidence.find(item=>item.kind==='proposal');assert.ok(proposal);
  const preview=await api(path+'/runs/'+run.id+'/artifacts/'+proposal.id,200);assert.equal(preview.payload.candidate.nodes.find(node=>node.id==='db').config.MultiAZ,true);
  await api(path+'/runs/'+run.id+'/artifacts/'+proposal.id,404,'GET',undefined,'dev-bob');
  assert.deepEqual((await api(base+'/draft',200)).snapshot,draft.snapshot);
  // Simulate lease loss from a crashed worker. The next lease must reclaim the queued work once.
  const orphan=(await pool.query(`INSERT INTO agent_runs(project_id,conversation_id,snapshot_id,revision,request_key,request_hash,input,context,status,deadline,lease_token,lease_until,attempts) SELECT project_id,conversation_id,snapshot_id,revision,$3,$4,input,context,'running',now()+interval '30 seconds',gen_random_uuid(),now()-interval '1 second',1 FROM agent_runs WHERE project_id=$1 AND id=$2 RETURNING id`,[project.id,run.id,randomUUID(),'orphan-test'])).rows[0];
  const replay=await fetch(origin+'/api/v1'+path+'/runs/'+orphan.id+'/events',{headers:{Authorization:'Bearer dev-alice'},signal:AbortSignal.timeout(30_000)});
  assert.match(await replay.text(),/"attempt":2/);
  assert.equal((await api(path+'/runs/'+orphan.id,200)).status,'completed');
  assert.equal((await pool.query('SELECT attempts FROM agent_runs WHERE project_id=$1 AND id=$2',[project.id,orphan.id])).rows[0].attempts,2);
  const second=await api(path+'/messages',201,'POST',{message:'Explain CloudFront',expectedRevision:draft.revision,conversationId:run.conversationId},'dev-alice',randomUUID());
  const cancelled=await api(path+'/runs/'+second.id+'/cancel',200,'POST',{});assert.equal(cancelled.status,'cancelled');
  await delay(600);assert.equal((await api(path+'/runs/'+second.id,200)).status,'cancelled');
  assert.equal((await api(path+'/messages',200)).items.length,3);
  await api(base,204,'DELETE');
  console.log('Agent fixture: bilingual sources, exact domain evidence, immutable preview, SSE replay, ownership, idempotency and cancellation passed.');
});
