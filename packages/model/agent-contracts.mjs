import Ajv from 'ajv';
import { randomUUID } from 'node:crypto';
import { validateGraph, snapshotHashes } from './index.mjs';
const ajv=new Ajv({allErrors:true,strict:false});
const string={type:'string',minLength:1,maxLength:2000};
const id={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'};
const ids={type:'array',items:id,maxItems:32,uniqueItems:true};
const record={type:'object'};
const obj=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
const op=(name,properties,required)=>obj({op:{const:name},...properties},['op',...required]);
const operations={type:'array',minItems:1,maxItems:100,items:{oneOf:[
  op('addResource',{resource:record},['resource']),op('removeResource',{resourceId:id},['resourceId']),
  op('updateResourceConfig',{resourceId:id,changes:record},['resourceId','changes']),
  op('addGroup',{group:record},['group']),op('removeGroup',{groupId:id},['groupId']),
  op('setPlacement',{resourceId:id,placement:{type:['object','null']}},['resourceId','placement']),
  op('addConnection',{connection:record},['connection']),op('removeConnection',{connectionId:id},['connectionId']),
  op('updateUsage',{targetScope:{enum:['workload','resource','edge']},targetId:id,usageKey:id,quantity:{type:['object','null']}},['targetScope','usageKey','quantity']),
  op('updateConstraints',{changes:record},['changes']),
]}};
const reference={type:'string',minLength:1,maxLength:128};
const limit={type:'integer',minimum:1,maximum:8};
const tools=[
  ['get_architecture','Read the captured architecture or a candidate in this run.',obj({snapshotRef:reference,selectResourceIds:ids,includeUsage:{type:'boolean'},detailLevel:{enum:['summary','detail']}})],
  ['search_service_catalog','Search registered AWS resources and configuration fields.',obj({query:string,resourceTypes:{type:'array',items:string,maxItems:12},limit},['query'])],
  ['search_aws_docs','Retrieve source-linked curated AWS knowledge.',obj({query:string,serviceTags:ids,pillarTags:ids,limit},['query'])],
  ['search_templates','Find supported architecture templates.',obj({useCase:string,limit},['useCase'])],
  ['estimate_cost','Calculate a captured snapshot or candidate with pinned pricing.',obj({snapshotRef:reference,scenario:{enum:['1','2','5']}},[])],
  ['explain_cost_item','Get exact priced meter evidence from this run.',obj({estimateId:reference,meterIdentity:reference},['estimateId','meterIdentity'])],
  ['compare_cost','Compare two cost estimates from this run.',obj({baselineEstimateId:reference,candidateEstimateId:reference},['baselineEstimateId','candidateEstimateId'])],
  ['analyze_risks','Evaluate eight deterministic architecture rules.',obj({snapshotRef:reference,estimateId:reference},[])],
  ['get_finding_details','Read exact evidence from a review in this run.',obj({reviewId:reference,fingerprint:reference},['reviewId','fingerprint'])],
  ['compare_reviews','Compare reviews of captured graphs in this run.',obj({baselineReviewId:reference,candidateReviewId:reference},['baselineReviewId','candidateReviewId'])],
  ['validate_architecture','Validate a candidate or typed operation batch.',obj({snapshotRef:reference,operations},[])],
  ['propose_changes','Create a preview only. Never applies changes.',obj({operations,rationale:string,assumptions:{type:'array',items:string,maxItems:8}},['operations','rationale'])],
];
export const agentTools=tools.map(([name,description,parameters])=>({name,description,parameters}));
const validators=new Map(agentTools.map(tool=>[tool.name,ajv.compile(tool.parameters)]));
const validateOperations=ajv.compile(operations);
export function validateTool(name,args) {
  const validate=validators.get(name);
  if(!validate)return {valid:false,code:'TOOL_NOT_ALLOWED'};
  return validate(args)?{valid:true}:{valid:false,code:'TOOL_INPUT_INVALID'};
}
const fail=message=>{throw new Error(message);};
export function compileProposal(base,ops,catalog,allocate=randomUUID) {
  if(!validateOperations(ops))return {valid:false,issues:[{code:'OPERATION_SCHEMA_INVALID'}]};
  const candidate=structuredClone(base), mapping=new Map();
  const occupied=new Set([...candidate.nodes,...candidate.groups,...candidate.edges].map(entity=>entity.id));
  try {
    for(const operation of ops) {
      const entity=operation.resource??operation.group??operation.connection;
      if(!entity)continue;
      if(typeof entity.id!=='string'||!/^temp-[A-Za-z0-9_-]{1,100}$/.test(entity.id)||mapping.has(entity.id)||occupied.has(entity.id))fail('TEMP_ID_INVALID');
      const allocated=allocate();if(occupied.has(allocated))fail('DUPLICATE_ID');occupied.add(allocated);mapping.set(entity.id,allocated);
    }
    const ref=value=>typeof value==='string'?mapping.get(value)??value:value;
    function remap(value,key='') {
      if(Array.isArray(value))return value.map(item=>remap(item,key));
      if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([field,item])=>[field,remap(item,field)]));
      if(['id','resourceId','groupId','connectionId','targetId','sourceId','parentId','vpcId','azId','subnetIds','payerResourceId','source'].includes(key))return ref(value);
      if(key==='inputs'&&typeof value==='string')return value.split('.').map((part,index)=>index===1?ref(part):part).join('.');
      return value;
    }
    const find=(items,key)=>items.find(item=>item.id===key)??fail('REFERENCE_NOT_FOUND');
    const remove=(items,key)=>{find(items,key);return items.filter(item=>item.id!==key);};
    const merge=(target,changes)=>({...target,...changes});
    for(const operation of ops.map(item=>remap(item))) {
      switch(operation.op) {
        case 'addResource': if(operation.resource.kind!=='resource')fail('RESOURCE_KIND_INVALID');candidate.nodes.push(operation.resource);break;
        case 'addGroup': candidate.groups.push(operation.group);break;
        case 'addConnection': candidate.edges.push(operation.connection);break;
        case 'removeResource': candidate.nodes=remove(candidate.nodes,operation.resourceId);candidate.edges=candidate.edges.filter(edge=>edge.sourceId!==operation.resourceId&&edge.targetId!==operation.resourceId);delete candidate.layout[operation.resourceId];break;
        case 'removeGroup': candidate.groups=remove(candidate.groups,operation.groupId);candidate.edges=candidate.edges.filter(edge=>edge.sourceId!==operation.groupId&&edge.targetId!==operation.groupId);delete candidate.layout[operation.groupId];break;
        case 'removeConnection': candidate.edges=remove(candidate.edges,operation.connectionId);break;
        case 'updateResourceConfig': {const entity=find(candidate.nodes,operation.resourceId);entity.config=merge(entity.config,operation.changes);break;}
        case 'setPlacement': {const entity=find(candidate.nodes,operation.resourceId);if(operation.placement===null)delete entity.placement;else entity.placement=operation.placement;break;}
        case 'updateConstraints': candidate.constraints=merge(candidate.constraints,operation.changes);break;
        case 'updateUsage': {
          const target=operation.targetScope==='workload'?candidate:find(operation.targetScope==='resource'?candidate.nodes:candidate.edges,operation.targetId);
          const field=operation.targetScope==='resource'?'usageOverrides':operation.targetScope==='edge'?'usage':'workload';
          target[field]=merge(target[field],{});
          if(operation.quantity===null)delete target[field][operation.usageKey];else target[field][operation.usageKey]=operation.quantity;
          break;
        }
      }
    }
    // Changing membership invalidates affirmative completeness unless the batch explicitly reconfirms it.
    for(const [type,field] of [['securityGroupAssociation','SecurityGroupAssociationsState'],['forwards','TargetMembershipState']])for(const entity of candidate.nodes) {
      if(entity.config?.[field]!=='known')continue;
      const members=graph=>graph.edges.filter(edge=>edge.type===type&&edge.sourceId===entity.id).map(edge=>edge.targetId).sort().join('|');
      if(members(base)!==members(candidate)&&!ops.some(operation=>operation.op==='updateResourceConfig'&&ref(operation.resourceId)===entity.id&&operation.changes[field]==='known'))entity.config[field]='unknown';
    }
    const validation=validateGraph(candidate,catalog);
    if(!validation.valid)return {valid:false,issues:validation.issues};
    return {valid:true,candidate,validation,idMap:Object.fromEntries(mapping),hashes:snapshotHashes(candidate)};
  } catch(error) {return {valid:false,issues:[{code:error instanceof Error?error.message:'INVALID_OPERATION'}]};}
}
