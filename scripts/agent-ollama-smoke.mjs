// Explicit local-only smoke, run after starting Ollama and publishing the live knowledge index.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
const origin='http://127.0.0.1:18084';
const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('../apps/api/',import.meta.url),env:{...process.env,APP_PROFILE:'local-fast',API_PORT:'18084',AGENT_PROVIDER:'ollama',OLLAMA_CHAT_MODEL:process.env.OLLAMA_CHAT_MODEL??'qwen3:0.6b'},stdio:['ignore','pipe','pipe']});
let logs='',projectPath;for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{logs+=data;});
async function api(path,method='GET',body,key){const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer dev-alice',...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});if(!response.ok)throw new Error('API '+response.status+' '+await response.text());return response.status===204?null:response.json();}
try {
  let ready=false;for(let i=0;i<80&&!ready;i++){ready=await fetch(origin+'/health/ready').then(response=>response.ok).catch(()=>false);if(!ready)await delay(100);}assert.ok(ready,logs);
  const project=await api('/projects','POST',{name:'Local Ollama Sprint 7 '+randomUUID(),region:'us-east-1',templateId:'T-03',templateVersion:'1'});projectPath='/projects/'+project.id;
  const draft=await api(projectPath+'/draft');
  const run=await api(projectPath+'/agent/messages','POST',{expectedRevision:draft.revision,message:'Call search_aws_docs with query "RDS encryption", serviceTags ["rds"]. Explain RDS encryption from the returned sources in Vietnamese, then provide final JSON with citationIds.'},randomUUID());
  assert.equal(run.provider,'ollama');assert.ok(run.knowledgeIndexVersion);
  const stream=await fetch(origin+'/api/v1'+projectPath+'/agent/runs/'+run.id+'/events',{headers:{Authorization:'Bearer dev-alice'},signal:AbortSignal.timeout(68_000)});assert.ok(stream.ok);const events=await stream.text();
  const result=await api(projectPath+'/agent/runs/'+run.id);
  console.log(JSON.stringify({provider:result.provider,model:result.model,index:result.knowledgeIndexVersion,status:result.status,events:events.split('\n').filter(line=>line.startsWith('event:')||line.startsWith('data:')).slice(0,40),result:result.result},null,2));
  assert.equal(result.status,'completed');assert.match(events,/"origin":"model","toolName":"search_aws_docs"/);assert.ok(result.result.citations?.length,'Real model must return source-grounded evidence');assert.deepEqual((await api(projectPath+'/draft')).snapshot,draft.snapshot);
  const cancelled=await api(projectPath+'/agent/messages','POST',{expectedRevision:draft.revision,message:'Review the architecture and compare costs.'},randomUUID());
  let observed=cancelled;for(let i=0;i<30&&observed.status==='queued';i++){await delay(50);observed=await api(projectPath+'/agent/runs/'+cancelled.id);}
  assert.equal(observed.status,'running');
  const cancel=await api(projectPath+'/agent/runs/'+cancelled.id+'/cancel','POST',{});assert.equal(cancel.status,'cancelled');await delay(800);assert.equal((await api(projectPath+'/agent/runs/'+cancelled.id)).status,'cancelled');
  console.log('Ollama Agent real-tool stream and cancellation passed.');
}finally{if(projectPath)await api(projectPath,'DELETE').catch(()=>{});child.kill();}
