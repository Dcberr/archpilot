import test from 'node:test';
import assert from 'node:assert/strict';
import { agentTools, validateTool, compileProposal, templateCopy, blankSnapshot, serviceCatalog, knowledgeChunks, fixtureEmbedding, vectorLiteral, fuseRankings, validCitations, localOllamaOrigin, localModelName } from './index.mjs';

test('12 allowlisted tools reject unknown fields, scope override and unlisted names',()=>{
  assert.equal(agentTools.length,12);
  assert.equal(validateTool('get_architecture',{}).valid,true);
  assert.equal(validateTool('estimate_cost',{projectId:'other'}).valid,false);
  assert.equal(validateTool('execute_sql',{}).code,'TOOL_NOT_ALLOWED');
  assert.equal(validateTool('search_aws_docs',{query:'RDS',limit:99}).valid,false);
  assert.equal(validateTool('propose_changes',{operations:[{op:'rawPatch'}],rationale:'bad'}).valid,false);
});
test('proposal compiler preserves base and validates RDS Multi-AZ change',()=>{
  const graph=templateCopy('T-03','1','us-east-1'),before=structuredClone(graph);
  const candidate=compileProposal(graph,[{op:'updateResourceConfig',resourceId:'db',changes:{MultiAZ:true}}],serviceCatalog);
  assert.equal(candidate.valid,true,JSON.stringify(candidate.issues));assert.equal(candidate.candidate.nodes.find(node=>node.id==='db').config.MultiAZ,true);assert.deepEqual(graph,before);
  assert.equal(compileProposal(graph,[{op:'updateResourceConfig',resourceId:'db',changes:{MultiAZ:'yes'}}],serviceCatalog).valid,false);
  assert.equal(compileProposal(graph,[{op:'updateResourceConfig',resourceId:'unknown',changes:{MultiAZ:true}}],serviceCatalog).valid,false);
});
test('temporary IDs remap across an atomic batch with no base mutation',()=>{
  const graph=blankSnapshot('us-east-1');const ops=[
    {op:'addResource',resource:{id:'temp-api',kind:'resource',label:'HTTP API',resourceType:'AWS::ApiGatewayV2::Api',region:graph.region,config:{ProtocolType:'HTTP'}}},
    {op:'addResource',resource:{id:'temp-lambda',kind:'resource',label:'Lambda',resourceType:'AWS::Lambda::Function',region:graph.region,config:{MemorySize:128,Architectures:['x86_64']}}},
    {op:'addConnection',connection:{id:'temp-link',sourceId:'temp-api',targetId:'temp-lambda',type:'invokes',direction:'forward'}},
  ];let number=0;const result=compileProposal(graph,ops,serviceCatalog,()=>`new-${++number}`);
  assert.equal(result.valid,true,JSON.stringify(result.issues));assert.equal(result.candidate.edges[0].sourceId,result.idMap['temp-api']);assert.equal(graph.nodes.length,0);
  assert.equal(compileProposal(graph,[...ops,ops[0]],serviceCatalog).valid,false);
  assert.equal(compileProposal(graph,[ops[2]],serviceCatalog).valid,false);
});
test('proposal rejects unsupported resource and config and dangling group references',()=>{
  const graph=templateCopy('T-03','1','us-east-1');
  assert.equal(compileProposal(graph,[{op:'addResource',resource:{id:'temp-eks',kind:'resource',label:'EKS',resourceType:'AWS::EKS::Cluster',region:graph.region,config:{}}}],serviceCatalog).valid,false);
  assert.equal(compileProposal(graph,[{op:'removeGroup',groupId:'vpc'}],serviceCatalog).valid,false);
  assert.equal(compileProposal(graph,[{op:'updateConstraints',changes:{adminSecret:true}}],serviceCatalog).valid,false);
});
test('knowledge corpus stable public URLs, vectors and source filters',()=>{
  const chunks=knowledgeChunks();assert.equal(chunks.length,16);assert.deepEqual(chunks,knowledgeChunks());assert.ok(chunks.every(chunk=>chunk.metadata.url.startsWith('https://docs.aws.amazon.com/')));
  assert.equal(fixtureEmbedding('RDS mã hóa database').length,96);assert.throws(()=>vectorLiteral([NaN],1));assert.throws(()=>vectorLiteral([0],1));assert.throws(()=>vectorLiteral([1],2));
  const first=chunks[0],second=chunks[1];assert.equal(fuseRankings([first,second],[second],2)[0].id,second.id);
  const citation={citationId:'known',url:first.metadata.url};assert.deepEqual(validCitations(['known'],[citation]),[citation]);assert.throws(()=>validCitations(['invented'],[citation]));
});
test('local endpoints and names reject cloud fallback and arbitrary URLs',()=>{
  assert.equal(localOllamaOrigin('http://127.0.0.1:11434'),'http://127.0.0.1:11434');assert.throws(()=>localOllamaOrigin('https://api.example.com'));assert.throws(()=>localOllamaOrigin('http://127.0.0.1:11434/foo'));assert.throws(()=>localModelName('gpt-cloud:latest'));
});

import { conflictingClaims, validateToolOutput, toolOutputSchemas } from './index.mjs';
test('scope-aware contradictory claims require uncertainty; unrelated scope does not conflict',()=>{
  const chunk=(sourceId,scope,value)=>({metadata:{sourceId,claims:[{factKey:'network.publicAccess',scope,value}]}});
  assert.deepEqual(conflictingClaims([chunk('a','design',true),chunk('b','deployed',false)]),[]);
  assert.deepEqual(conflictingClaims([chunk('a','design',true),chunk('b','design',false)]),[{factKey:'network.publicAccess',scope:'design',sourceIds:['a','b']}]);
});
test('output contracts reject forged/malformed artifacts and enforce canonical data',()=>{
  assert.equal(Object.keys(toolOutputSchemas).length,12);
  assert.equal(validateToolOutput('estimate_cost',{status:'ok',data:{price:'1'}}),false);
  assert.equal(validateToolOutput('compare_cost',{status:'ok',artifactRef:'forged',data:{}}),false);
  assert.equal(validateToolOutput('get_architecture',{status:'error',code:'REFERENCE_NOT_FOUND',artifactRef:'f'.repeat(64)}),false);
  assert.equal(validateToolOutput('search_aws_docs',{status:'partial',data:{status:'empty',knowledgeIndexVersion:null,results:[],conflicts:[]}}),true);
});
