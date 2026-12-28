import test from 'node:test';
import assert from 'node:assert/strict';
import { blankSnapshot, templateCopy, reviewArchitecture, snapshotHashes, validateGraph, compareArchitecture, ruleDefinitions } from './index.mjs';
import { findingDelta } from './compare.mjs';

const three = () => templateCopy('T-03','1','us-east-1');
const bucket = () => templateCopy('T-01','1','us-east-1');
const node=(graph,id)=>graph.nodes.find(item=>item.id===id);
const config=(graph,id,changes)=>Object.assign(node(graph,id).config,changes);
const constraint=(graph,changes)=>Object.assign(graph.constraints,changes);
const ingress=(source='0.0.0.0/0',protocol='tcp',fromPort=22,toPort=22)=>({protocol,sourceType:'cidr',source,fromPort,toPort});
const budget=value=>({value,unit:'USD/month',provenance:value===null?'unknown':'user'});
const estimate=(graph,status='complete',subtotal='120',provisional=false)=>({semanticHash:snapshotHashes(graph).semanticHash,catalogVersion:graph.catalogVersion,currency:'USD',scenario:'baseline',trafficMultiplier:'1',status,knownMonthlySubtotal:subtotal,pricingGroups:[{key:'x',subtotal,provisional}],coverage:{priced:1,missing:status==='partial'?1:0}});
function network(graph) {
  config(graph,'db',{PubliclyAccessible:true,Port:5432});
  node(graph,'db').placement.subnetIds=['public-a','public-b'];
  graph.nodes.push({id:'igw',kind:'resource',resourceType:'AWS::EC2::InternetGateway',region:graph.region,label:'IGW',config:{}});
  graph.edges.push({id:'attach-igw',sourceId:'igw',targetId:'vpc',type:'vpcAttachment',direction:'forward'},{id:'db-sg',sourceId:'db',targetId:'app-sg',type:'securityGroupAssociation',direction:'forward'});
  config(graph,'app-sg',{IngressRules:[ingress('0.0.0.0/0','tcp',5432,5432)]});
  Object.assign(graph.groups.find(group=>group.id==='public-a').config,{RoutesState:'known',Routes:[{destinationCidr:'0.0.0.0/0',targetType:'internetGateway',targetId:'igw'}]});
}
const bpa=Object.fromEntries(['BlockPublicAcls','IgnorePublicAcls','BlockPublicPolicy','RestrictPublicBuckets'].map(key=>[key,true]));
const cases = [
  ['RT-01','SEC-01','db',three,network,'fail'],
  ['RT-02','SEC-01','db',three,g=>config(g,'db',{PubliclyAccessible:false}),'pass'],
  ['RT-03','SEC-01','db',three,g=>config(g,'db',{PubliclyAccessible:true}),'unknown'],
  ['RT-04','SEC-01','none',bucket,()=>{},'not_applicable'],
  ['RT-05','SEC-02','app-a',three,()=>{},'fail'],
  ['RT-06','SEC-02','app-a',three,g=>config(g,'app-sg',{IngressRules:[ingress('0:0:0:0:0:0:0:0/0','all',null,null)]}),'fail'],
  ['RT-07','SEC-02','app-a',three,g=>{config(g,'app-a',{SecurityGroupAssociationsState:'known'});config(g,'app-sg',{IngressRules:[ingress('10.0.0.0/24')]});},'pass'],
  ['RT-08','SEC-02','app-a',three,g=>config(g,'app-sg',{IngressState:'unknown'}),'unknown'],
  ['RT-09','SEC-02','none',bucket,()=>{},'not_applicable'],
  ['RT-10','SEC-03','bucket',bucket,g=>{config(g,'bucket',{PolicyExposure:'public',PublicAccessBlock:{}});constraint(g,{allowsPublicAccess:false});},'fail','high'],
  ['RT-11','SEC-03','bucket',bucket,g=>config(g,'bucket',{PolicyExposure:'private',PublicAccessBlock:bpa}),'pass'],
  ['RT-12','SEC-03','bucket',bucket,g=>config(g,'bucket',{PolicyExposure:null,PublicAccessBlock:{}}),'unknown'],
  ['RT-13','SEC-03','bucket',bucket,g=>{config(g,'bucket',{PolicyExposure:'public',PublicAccessBlock:{}});constraint(g,{allowsPublicAccess:true});},'fail','medium'],
  ['RT-14','SEC-03','none',three,()=>{},'not_applicable'],
  ['RT-15','SEC-04','db',three,g=>{constraint(g,{requiresEncryption:true});config(g,'db',{StorageEncrypted:false});},'fail'],
  ['RT-16','SEC-04','db',three,g=>{constraint(g,{requiresEncryption:true});config(g,'db',{StorageEncrypted:true});},'pass'],
  ['RT-17','SEC-04','db',three,g=>constraint(g,{requiresEncryption:null}),'unknown'],
  ['RT-18','SEC-04','db',three,g=>constraint(g,{requiresEncryption:false}),'not_applicable'],
  ['RT-19','REL-01','db',three,g=>{constraint(g,{availabilityRequirement:'high'});config(g,'db',{MultiAZ:false});},'fail'],
  ['RT-20','REL-01','db',three,g=>{constraint(g,{availabilityRequirement:'high'});config(g,'db',{MultiAZ:true});},'pass'],
  ['RT-21','REL-01','db',three,g=>{constraint(g,{availabilityRequirement:'high'});config(g,'db',{MultiAZ:null});},'unknown'],
  ['RT-22','REL-01','db',three,g=>constraint(g,{availabilityRequirement:'standard'}),'not_applicable'],
  ['RT-23','REL-02','alb',three,g=>{constraint(g,{availabilityRequirement:'high'});config(g,'alb',{TargetMembershipState:'known'});g.edges=g.edges.filter(e=>e.id!=='alb-b');},'fail'],
  ['RT-24','REL-02','alb',three,g=>constraint(g,{availabilityRequirement:'high'}),'pass'],
  ['RT-25','REL-02','alb',three,g=>{constraint(g,{availabilityRequirement:'high'});g.edges=g.edges.filter(e=>e.id!=='alb-b');},'unknown'],
  ['RT-26','REL-02','alb',three,g=>constraint(g,{availabilityRequirement:'standard'}),'not_applicable'],
  ['RT-27','REL-03','db',three,g=>{constraint(g,{requiresRecovery:true});config(g,'db',{BackupRetentionPeriod:0});},'fail'],
  ['RT-28','REL-03','db',three,g=>{constraint(g,{requiresRecovery:true});config(g,'db',{BackupRetentionPeriod:7});},'pass'],
  ['RT-29','REL-03','db',three,g=>{constraint(g,{requiresRecovery:true});config(g,'db',{BackupRetentionPeriod:null});},'unknown'],
  ['RT-30','REL-03','db',three,g=>constraint(g,{requiresRecovery:false}),'not_applicable'],
  ['RT-31','COST-01','project:monthly-budget',three,g=>constraint(g,{monthlyBudget:budget('100')}),'fail','medium',g=>estimate(g)],
  ['RT-32','COST-01','project:monthly-budget',three,g=>constraint(g,{monthlyBudget:budget('100')}),'pass',undefined,g=>estimate(g,'complete','100')],
  ['RT-33','COST-01','project:monthly-budget',three,g=>constraint(g,{monthlyBudget:budget('100')}),'unknown',undefined,g=>estimate(g,'partial','60')],
  ['RT-34','COST-01','project:monthly-budget',three,g=>constraint(g,{monthlyBudget:budget('100')}),'fail','medium',g=>estimate(g,'partial','120')],
  ['RT-35','COST-01','project:monthly-budget',three,g=>constraint(g,{monthlyBudget:budget('100')}),'unknown',undefined,g=>estimate(g,'partial','120',true)],
  ['RT-36','COST-01','project:monthly-budget',three,g=>delete g.constraints.monthlyBudget,'not_applicable'],
];
for (const [id,rule,target,fixture,mutate,expected,severity,cost] of cases) test(`${id} ${rule} ${expected}`,()=>{
  const graph=fixture();mutate(graph);assert.equal(validateGraph(graph).valid,true,JSON.stringify(validateGraph(graph).issues.filter(issue=>issue.severity==='error')));
  const review=reviewArchitecture(graph,cost?.(graph));
  const result=review.results.find(result=>result.ruleId===rule&&result.instanceKey===target);
  assert.equal(result?.status,expected,JSON.stringify(result));
  assert.ok(result.sourceRefs.every(source=>source.startsWith('https://docs.aws.amazon.com/')));
  if(severity)assert.equal(result.severity,severity);
  if(expected!=='fail')assert.equal(result.severity,undefined);
  assert.equal(review.coverage.ruleCount,8);
});

test('public policy witness survives other unknown groups; guarded public S3 intent is unknown',()=>{
  const graph=three();
  graph.nodes.push({...node(graph,'app-sg'),id:'unknown-sg',config:{IngressState:'unknown'}});
  graph.edges.push({id:'extra',sourceId:'app-a',targetId:'unknown-sg',type:'securityGroupAssociation',direction:'forward'});
  const result=reviewArchitecture(graph).results.find(result=>result.ruleId==='SEC-02'&&result.instanceKey==='app-a');
  assert.equal(result.status,'fail');assert.ok(result.resourceIds.includes('unknown-sg'));
  const s3=bucket();config(s3,'bucket',{PolicyExposure:'public',PublicAccessBlock:bpa});
  assert.equal(reviewArchitecture(s3).results.find(result=>result.ruleId==='SEC-03').status,'unknown');
});
test('review identity survives layout and supporting relationships; stale cost is unknown',()=>{
  const graph=three();constraint(graph,{monthlyBudget:budget('100')});
  const cost=estimate(graph);const baseline=reviewArchitecture(graph,cost);
  graph.layout[Object.keys(graph.layout)[0]].x+=20;
  assert.deepEqual(reviewArchitecture(graph,cost),baseline);
  config(graph,'db',{MultiAZ:true});
  assert.equal(reviewArchitecture(graph,cost).results.find(result=>result.ruleId==='COST-01').status,'unknown');
  assert.equal(ruleDefinitions.length,8);
});
test('comparison distinguishes repair, removal, relaxed requirements and lost evidence',()=>{
  const before=three();constraint(before,{availabilityRequirement:'high',requiresEncryption:true});
  const base=reviewArchitecture(before);
  const fixed=structuredClone(before);config(fixed,'db',{MultiAZ:true});
  assert.equal(findingDelta(base,reviewArchitecture(fixed),fixed).find(item=>item.ruleId==='REL-01').change,'resolved');
  const relaxed=structuredClone(before);constraint(relaxed,{availabilityRequirement:'standard'});
  assert.equal(findingDelta(base,reviewArchitecture(relaxed),relaxed).find(item=>item.ruleId==='REL-01').change,'applicability_changed');
  const unknown=structuredClone(before);config(unknown,'db',{MultiAZ:null});
  assert.equal(findingDelta(base,reviewArchitecture(unknown),unknown).find(item=>item.ruleId==='REL-01').change,'needs_reassessment');
  const removed=blankSnapshot(before.region);
  assert.equal(findingDelta(base,reviewArchitecture(removed),removed).find(item=>item.ruleId==='REL-01').change,'target_removed');
});
test('compare matches complete price pools and excludes provisional or missing groups',()=>{
  const a=three(),b=structuredClone(a);config(b,'db',{MultiAZ:true});constraint(b,{requiresEncryption:true});
  const ae=estimate(a,'partial','120'),be=estimate(b,'partial','150');
  const delta=compareArchitecture(a,b,ae,be,reviewArchitecture(a),reviewArchitecture(b));
  assert.equal(delta.changes.find(change=>change.id==='db').change,'modified');assert.equal(delta.cost.knownMonthlyDelta,'30');assert.equal(delta.cost.scope,'matched');
  be.pricingGroups[0].provisional=true;
  assert.equal(compareArchitecture(a,b,ae,be,reviewArchitecture(a),reviewArchitecture(b)).cost.knownMonthlyDelta,null);
});

test('100-node fixture review is deterministic and independently evaluates all rules', async ()=>{
  const {readFile}=await import('node:fs/promises');
  const graph=JSON.parse(await readFile(new URL('../../tests/fixtures/stress-100.json',import.meta.url),'utf8'));
  assert.equal(validateGraph(graph).valid,true);
  const start=performance.now();const baseline=reviewArchitecture(graph);const elapsed=performance.now()-start;
  const reordered=structuredClone(graph);reordered.nodes.reverse();reordered.edges.reverse();reordered.groups.reverse();
  assert.deepEqual(reviewArchitecture(reordered),baseline);
  assert.equal(baseline.coverage.ruleCount,8);
  assert.ok(elapsed<1000,`Review elapsed ${elapsed} ms`);
});
test('different ruleset cannot mark a finding resolved',()=>{
  const before=three();constraint(before,{availabilityRequirement:'high'});
  const after=structuredClone(before);config(after,'db',{MultiAZ:true});
  const a=reviewArchitecture(before), b={...reviewArchitecture(after),ruleSetVersion:'other'};
  assert.equal(findingDelta(a,b,after).find(item=>item.ruleId==='REL-01').change,'incomparable');
});
test('rule evaluation error is isolated from other valid results',()=>{
  const graph=three();constraint(graph,{monthlyBudget:budget('100')});
  const malformed={...estimate(graph),knownMonthlySubtotal:'invalid'};
  const review=reviewArchitecture(graph,malformed);
  assert.equal(review.results.find(result=>result.ruleId==='COST-01').reasonCode,'EVALUATION_ERROR');
  assert.ok(review.findings.some(result=>result.ruleId==='SEC-02'));
});

test('INT-01 through INT-03: template review coverage and linked security/reliability evidence',()=>{
  const staticReview=reviewArchitecture(bucket());
  assert.equal(staticReview.results.find(result=>result.ruleId==='SEC-03').status,'pass');
  assert.equal(staticReview.findings.length,0);
  const serverless=reviewArchitecture(templateCopy('T-02','1','us-east-1'));
  assert.equal(serverless.findings.length,0);
  assert.ok(serverless.results.filter(result=>result.ruleId!=='COST-01').every(result=>result.status==='not_applicable'));
  const insecure=reviewArchitecture(three());
  assert.deepEqual(new Set(insecure.findings.map(result=>result.ruleId)),new Set(['SEC-02','SEC-04','REL-01','REL-03']));
  assert.ok(insecure.findings.every(result=>result.evidence.length&&result.resourceIds.length&&result.recommendation&&result.sourceRefs.length));
});
