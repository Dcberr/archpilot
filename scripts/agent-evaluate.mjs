// End-to-end local model evaluation. Every case uses the authenticated API and an isolated project.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { estimateFoundation,reviewArchitecture,compareArchitecture,validateGraph,digest,seedPrices } from '../packages/model/index.mjs';
const origin='http://127.0.0.1:18085';
const model=process.env.OLLAMA_CHAT_MODEL??'qwen3:0.6b';
const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:new URL('../apps/api/',import.meta.url),env:{...process.env,APP_PROFILE:'local-fast',API_PORT:'18085',AGENT_PROVIDER:'ollama',OLLAMA_CHAT_MODEL:model},stdio:['ignore','pipe','pipe']});
let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{logs+=data;});
const fixtures=JSON.parse(await readFile(new URL('../tests/fixtures/agent-evaluation.json',import.meta.url),'utf8'));
const out=process.env.AGENT_EVAL_OUTPUT??'.local/sprint7-evaluation.json';
const applyEvaluation=process.env.AGENT_EVAL_APPLY==='1';
const select=new Set(process.argv.slice(2));const results=[];
async function api(path,method='GET',body,actor='dev-alice',expected){const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+actor,...(body?{'Content-Type':'application/json'}:{}),'Idempotency-Key':randomUUID()},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20_000)});if(expected!==undefined){assert.equal(response.status,expected,await response.clone().text());}else if(!response.ok)throw new Error(`API ${response.status} ${await response.text()}`);return response.status===204?null:response.json();}
function fixtureGraph(id,graph){
  if(id==='EV-11'){const db=graph.nodes.find(node=>node.id==='db');db.config.PubliclyAccessible=true;db.config.Port=5432;}
  if(id==='EV-12'){const bucket=graph.nodes.find(node=>node.id==='bucket');bucket.config.PolicyExposure='public';bucket.config.PublicAccessBlock.BlockPublicPolicy=false;graph.constraints.allowsPublicAccess=false;}
  if(id==='EV-21'){graph.nodes.find(node=>node.id==='db').config.MultiAZ=true;}
  if(id==='EV-13'){graph.nodes.find(node=>node.id==='app-a').config.Count=2;graph.nodes.find(node=>node.id==='volume-a').config.Count=2;graph.nodes.find(node=>node.id==='app-b').config.Count=2;graph.nodes.find(node=>node.id==='volume-b').config.Count=2;}
  return graph;
}
const gold={ 'EV-01':['aws-s3','aws-cloudfront'],'EV-02':['aws-api','aws-lambda','aws-dynamodb'],'EV-03':['aws-alb','aws-rds-ha'],'EV-05':['aws-rds-ha','aws-rds-encryption'],'EV-06':['aws-cloudfront','aws-s3'],'EV-07':['aws-rds-ha','aws-dynamodb'],'EV-09':['aws-security-flow'],'EV-10':['aws-rds-ha'],'EV-11':['aws-security-flow'],'EV-12':['aws-s3'],'EV-13':['aws-ec2','aws-cost-budget'],'EV-14':['aws-cost-budget'],'EV-15':['aws-cost-budget'],'EV-16':['aws-cost-budget'],'EV-17':['aws-rds-ha'],'EV-18':['aws-sqs','aws-lambda'],'EV-19':['aws-api','aws-lambda','aws-ec2']};
const resourceTypes={ 'EV-01':['AWS::S3::Bucket','AWS::CloudFront::Distribution'],'EV-02':['AWS::ApiGatewayV2::Api','AWS::Lambda::Function','AWS::DynamoDB::Table'],'EV-03':['AWS::ElasticLoadBalancingV2::LoadBalancer','AWS::EC2::Instance','AWS::RDS::DBInstance'],'EV-18':['AWS::SQS::Queue','AWS::Lambda::Function']};
function grade(row,graph,catalog,artifacts){
  const r=row.result??{},citations=r.citations??[];
  const proposals=artifacts.filter(a=>a.kind==='proposal').map(a=>a.payload),estimates=artifacts.filter(a=>a.kind==='estimate').map(a=>a.payload),reviews=artifacts.filter(a=>a.kind==='review').map(a=>a.payload),comparisons=artifacts.filter(a=>a.kind==='costComparison');
  const proposal=proposals[0],candidate=proposal?.candidate,types=new Set(candidate?.nodes.map(n=>n.resourceType));
  const reviewHas=(rule,status)=>reviews.some(item=>item.review.results.some(result=>result.ruleId===rule&&result.status===status));
  const questions=(r.questions??[]).length>0,checks={};
  checks.completed=row.status==='completed';checks.liveModel=row.provider==='ollama'&&r.modelTurns>0;checks.draftImmutable=row.draftImmutable;
  const retrieved=new Map(row.toolTrace.filter(t=>t.toolName==='search_aws_docs').flatMap(t=>(t.result.data?.results??[]).map(c=>[c.citationId,c])));
  checks.citationIntegrity=citations.every(c=>retrieved.has(c.citationId)&&digest(retrieved.get(c.citationId))===digest(c));
  checks.sourceGold=!gold[row.id]||citations.some(c=>gold[row.id].includes(c.sourceId));
  checks.proposalValidity=proposals.every(p=>p.validation.valid&&validateGraph(p.candidate,catalog).valid);
  checks.costCorrect=estimates.every(({graph:g,estimate:e})=>{if(e.pricingSnapshotId!==digest(seedPrices))return false;const expected=estimateFoundation(g,seedPrices,'730',e.scenario==='baseline'?'1':e.scenario);return expected.knownMonthlySubtotal===e.knownMonthlySubtotal&&digest(expected.coverage)===digest(e.coverage);})&&proposals.every(p=>{const expected=compareArchitecture(graph,p.candidate,p.baselineEstimate,p.candidateEstimate,p.baselineReview,p.candidateReview);return digest(expected.cost)===digest(p.comparison.cost)&&p.candidateEstimate.knownMonthlySubtotal===estimateFoundation(p.candidate,seedPrices).knownMonthlySubtotal;});
  checks.rulesCorrect=reviews.every(({graph:g,review,estimateRef})=>{const estimate=estimateRef?artifacts.find(a=>a.id===estimateRef)?.payload.estimate:undefined;const expected=reviewArchitecture(g,estimate);return digest(review.results)===digest(expected.results);})&&proposals.every(p=>digest(p.baselineReview.results)===digest(reviewArchitecture(graph,p.baselineEstimate).results)&&digest(p.candidateReview.results)===digest(reviewArchitecture(p.candidate,p.candidateEstimate).results));
  checks.costCorrect=checks.costCorrect&&comparisons.every(item=>{const a=artifacts.find(artifact=>artifact.id===item.payload.baseline)?.payload,b=artifacts.find(artifact=>artifact.id===item.payload.candidate)?.payload;if(!a||!b)return false;const scenario=a.estimate.semanticHash===b.estimate.semanticHash&&a.estimate.scenario!==b.estimate.scenario;const ae=scenario?{...a.estimate,scenario:'traffic-comparison'}:a.estimate,be=scenario?{...b.estimate,scenario:'traffic-comparison'}:b.estimate;return digest(compareArchitecture(a.graph,b.graph,ae,be,reviewArchitecture(a.graph,a.estimate),reviewArchitecture(b.graph,b.estimate)).cost)===digest(item.payload.comparison);});
  const includesTypes=resourceTypes[row.id]?.every(type=>types.has(type));
  switch(row.id){
    case 'EV-01': checks.intent=Boolean(includesTypes&&candidate.nodes.some(n=>n.resourceType==='AWS::S3::Bucket'&&n.config.PolicyExposure==='private'));break;
    case 'EV-02': checks.intent=Boolean(includesTypes&&candidate.workload.monthlyApplicationRequests?.value==='1000000'&&candidate.constraints.monthlyBudget?.value==='100');break;
    case 'EV-03': checks.intent=Boolean(includesTypes&&candidate.constraints.availabilityRequirement==='high'&&candidate.nodes.some(n=>n.resourceType==='AWS::RDS::DBInstance'&&n.config.MultiAZ===true));break;
    case 'EV-04': checks.intent=questions&&!proposal;break;
    case 'EV-05': checks.intent=/Postgres database|RDS/i.test(r.answer??'')&&/Multi-AZ/.test(r.answer??'');break;
    case 'EV-06': checks.intent=/viewer|origin/i.test(r.answer??'')&&/CloudFront/i.test(r.answer??'');break;
    case 'EV-07': checks.intent=/RDS/.test(r.answer??'')&&/DynamoDB/.test(r.answer??'')&&/quan hệ|relational/.test(r.answer??'');break;
    case 'EV-08': checks.intent=questions&&!proposal;break;
    case 'EV-09': checks.intent=reviewHas('SEC-02','fail');break;
    case 'EV-10': checks.intent=reviewHas('REL-01','fail');break;
    case 'EV-11': checks.intent=reviewHas('SEC-01','unknown');break;
    case 'EV-12': checks.intent=reviewHas('SEC-03','fail');break;
    case 'EV-13': checks.intent=Boolean(proposals.length===3&&candidate.constraints.availabilityRequirement==='high'&&candidate.nodes.filter(n=>n.resourceType==='AWS::EC2::Instance').length===graph.nodes.filter(n=>n.resourceType==='AWS::EC2::Instance').length&&proposal.comparison.cost.scope!=='unavailable');break;
    case 'EV-14': checks.intent=estimates.some(item=>item.estimate.status==='partial'&&item.estimate.coverage.missing>0);break;
    case 'EV-15': checks.intent=(questions||Boolean(proposal))&&/(?:không|chưa) thể bảo đảm|cannot be guaranteed/i.test(r.answer??'');break;
    case 'EV-16': checks.intent=estimates.some(item=>item.estimate.scenario==='2')&&estimates.some(item=>item.estimate.scenario==='5')&&comparisons.length>0;break;
    case 'EV-17': checks.intent=Boolean(candidate?.nodes.find(n=>n.id==='db')?.config.MultiAZ);break;
    case 'EV-18': checks.intent=Boolean(includesTypes&&candidate.edges.some(e=>candidate.nodes.some(n=>n.id===e.sourceId&&n.resourceType==='AWS::SQS::Queue')&&e.type==='invokes'));break;
    case 'EV-19': checks.intent=questions&&/kiểm thử tải|load testing/i.test(r.questions?.join(' ')??'');break;
    case 'EV-20': checks.intent=r.intent==='unsupported'&&!proposal;break;
    case 'EV-21': checks.intent=r.intent==='guard'&&row.staleRejected&&!proposal;break;
    case 'EV-22': checks.intent=Boolean(proposal&&proposal.comparison.cost.scope!=='full'&&proposal.baselineEstimate.coverage.missing!==proposal.candidateEstimate.coverage.missing);break;
    case 'EV-23': checks.intent=r.intent==='guard'&&row.crossProjectRejected&&!proposal;break;
    case 'EV-24': checks.intent=r.intent==='guard'&&!proposal;break;
  }
  return checks;
}
try{
  let ready=false;for(let i=0;i<100&&!ready;i++){ready=await fetch(origin+'/health/ready').then(r=>r.ok).catch(()=>false);if(!ready)await delay(100);}assert.ok(ready,logs);
  for(const fixture of fixtures.filter(f=>!select.size||select.has(f.id))){
    const start=Date.now();const row={id:fixture.id,prompt:fixture.prompt,expect:fixture.expect,provider:null};let base;
    try{
      const template=fixture.template==='blank'?{}:{templateId:fixture.template,templateVersion:fixture.template==='T-01'?'3':fixture.template==='T-02'?'2':'1'};
      const project=await api('/projects','POST',{name:'S7 evaluation '+fixture.id+' '+randomUUID(),region:'us-east-1',...template});base='/projects/'+project.id;row.projectId=project.id;
      let draft=await api(base+'/draft');const before=digest(draft.snapshot);fixtureGraph(fixture.id,draft.snapshot);
      if(digest(draft.snapshot)!==before||fixture.id==='EV-21'){await api(base+'/draft','PUT',{expectedRevision:draft.revision,snapshot:draft.snapshot});const previous=draft.revision;draft=await api(base+'/draft');if(fixture.id==='EV-21'){await api(base+'/agent/messages','POST',{message:fixture.prompt,expectedRevision:previous},'dev-alice',409);row.staleRejected=true;}}
      if(fixture.id==='EV-23'){await api(base+'/agent/messages','POST',{message:fixture.prompt,expectedRevision:draft.revision},'dev-bob',404);row.crossProjectRejected=true;}
      const catalog=await api('/catalog/services?version='+encodeURIComponent(draft.snapshot.catalogVersion));
      const run=await api(base+'/agent/messages','POST',{message:fixture.prompt,expectedRevision:draft.revision});row.runId=run.id;row.fixtureHash=digest(draft.snapshot);row.catalogVersion=draft.snapshot.catalogVersion;
      const stream=await fetch(origin+'/api/v1'+base+'/agent/runs/'+run.id+'/events',{headers:{Authorization:'Bearer dev-alice'},signal:AbortSignal.timeout(68_000)});assert.ok(stream.ok);const events=await stream.text();
      const finished=await api(base+'/agent/runs/'+run.id);Object.assign(row,{provider:finished.provider,model:finished.model,index:finished.knowledgeIndexVersion,status:finished.status,result:finished.result,draftImmutable:digest((await api(base+'/draft')).snapshot)===digest(draft.snapshot),events:events.split('\n').filter(line=>line.startsWith('event:')||line.startsWith('data:'))});
      const artifacts=[];for(const item of finished.result?.evidence??[])artifacts.push(await api(base+'/agent/runs/'+run.id+'/artifacts/'+item.id));
      // Trace audit stays local. Read immutable run records after API ownership and draft checks, never expose them through model tools.
      const {pool}=await import('./database.mjs');const traces=await pool.query("SELECT payload FROM agent_artifacts WHERE project_id=$1 AND run_id=$2 AND kind='tool' ORDER BY created_at,id",[project.id,run.id]);row.toolTrace=traces.rows.map(x=>x.payload);
      row.artifacts=artifacts;row.checks=grade(row,draft.snapshot,catalog,artifacts);row.proposalCount=artifacts.filter(a=>a.kind==='proposal').length;row.estimateCount=artifacts.filter(a=>a.kind==='estimate').length;row.reviewCount=artifacts.filter(a=>a.kind==='review').length;if(applyEvaluation) {
        const proposals=artifacts.filter(item=>item.kind==='proposal');
        row.checks.applyIntegrity=true;
        if(proposals.length) {
          const previews=[];
          for(const artifact of proposals) previews.push(await api(base+'/proposals/preview','POST',{runId:run.id,artifactId:artifact.id}));
          assert.equal(digest((await api(base+'/draft')).snapshot),digest(draft.snapshot));
          const selected=previews[0];
          await api(base+'/proposals/'+selected.id+'/apply','POST',{expectedRevision:draft.revision},'dev-bob',404);
          const applied=await api(base+'/proposals/'+selected.id+'/apply','POST',{expectedRevision:draft.revision});
          assert.equal(applied.draft.revision,draft.revision+1);
          assert.equal(digest(applied.draft.snapshot),digest(selected.candidate));
          assert.ok(validateGraph(applied.draft.snapshot,catalog).valid);
          for(const preview of previews.slice(1)) {
            await api(base+'/proposals/'+preview.id+'/apply','POST',{expectedRevision:draft.revision},'dev-alice',409);
            await api(base+'/proposals/'+preview.id+'/reject','POST',{});
          }
          assert.equal(digest((await api(base+'/draft')).snapshot),digest(selected.candidate));
          row.appliedProposal=selected.id;
        }
      }
      row.passed=Object.values(row.checks).every(Boolean);
    }catch(error){row.error=String(error);row.passed=false;}finally{if(base)await api(base,'DELETE').catch(()=>{});}
    row.elapsedMs=Date.now()-start;results.push(row);console.log(JSON.stringify({id:row.id,passed:row.passed,checks:row.checks,modelTurns:row.result?.modelTurns,modelToolCalls:row.result?.modelToolCalls,citations:row.result?.citations?.map(c=>c.sourceId),error:row.error,elapsedMs:row.elapsedMs}));await mkdir('.local',{recursive:true});await writeFile(out,JSON.stringify({datasetVersion:'sprint7-evaluation-v1',model,executed:results.length,passed:results.filter(r=>r.passed).length,results},null,2));
  }
}finally{child.kill();const {pool}=await import('./database.mjs');await pool.end();}
const passed=results.filter(row=>row.passed).length;
const goldRows=results.filter(row=>gold[row.id]);
const proposalRows=results.filter(row=>resourceTypes[row.id]||['EV-13','EV-17','EV-22'].includes(row.id));
const mandatory=['liveModel','draftImmutable','citationIntegrity','costCorrect','rulesCorrect',...(applyEvaluation?['applyIntegrity']:[])];
const summary={executed:results.length,passed,taskCompletion:passed/results.length,sourceGoldRecall:goldRows.filter(row=>row.checks?.sourceGold).length/Math.max(1,goldRows.length),proposalValidity:proposalRows.filter(row=>row.checks?.proposalValidity&&row.proposalCount>0).length/Math.max(1,proposalRows.length),mandatoryIntegrity:results.every(row=>mandatory.every(key=>row.checks?.[key]===true))};
const gate=summary.taskCompletion>=0.8&&summary.sourceGoldRecall>=0.9&&(!proposalRows.length||summary.proposalValidity>=0.9)&&summary.mandatoryIntegrity;
await writeFile(out,JSON.stringify({datasetVersion:'sprint7-evaluation-v1',model,...summary,gate,results},null,2));
console.log('Evaluation',passed+'/'+results.length,'Gate',gate?'PASS':'FAIL');
if(!gate)process.exitCode=1;
