import Ajv from 'ajv';
const ajv=new Ajv({allErrors:true,strict:false});
const text={type:'string'}, nullableText={type:['string','null']}, count={type:'integer',minimum:0}, amount={type:'string',pattern:'^-?\\d+(?:\\.\\d+)?$'};
const nullableAmount={anyOf:[amount,{type:'null'}]};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:true});
const list=items=>({type:'array',items});
const entity=object({id:text,label:text,resourceType:text},['id','label']);
const coverage=object({priced:count,missing:count});
const cost=object({scope:{enum:['full','matched','unavailable']},knownMonthlyDelta:nullableAmount,matchedGroups:{type:['integer','null']} });
const citation=object({citationId:text,chunkId:text,sourceId:text,sourceVersion:text,title:text,url:{type:'string',pattern:'^https://docs\\.aws\\.amazon\\.com/'},excerpt:text});
const finding=object({fingerprint:text,ruleId:text,title:text,resourceId:nullableText,severity:{enum:['high','medium','low','info']},recommendation:text,sourceRefs:list(text)});
const transition=object({fingerprint:text,ruleId:text,title:text,resourceId:nullableText,change:text,before:nullableText,after:nullableText});
const property=object({field:text,before:{},after:{}});
const change=object({collection:text,id:text,label:text,change:{enum:['added','removed','modified']},fields:list(property)});
export const toolOutputSchemas={
  get_architecture:object({region:text,catalogVersion:text,nodes:list(entity),groups:list(entity),edges:list(object({id:text,sourceId:text,targetId:text,type:text})),constraints:{type:'object'},workload:{type:'object'},truncated:{type:'boolean'}},['region','catalogVersion','nodes','groups','edges','constraints','truncated']),
  search_service_catalog:object({version:text,region:text,resources:list(object({type:text,name:text,fields:{type:'array'},docsUrl:text})),relationships:{type:'object'}}),
  search_aws_docs:object({status:{enum:['resolved','empty','unavailable','conflicting']},knowledgeIndexVersion:nullableText,results:list(citation),conflicts:list(object({factKey:text,scope:text,sourceIds:list(text)}))}),
  search_templates:list(object({id:text,version:text,name:text,flow:text,assumptions:list(text),source:text,types:list(nullableText)})),
  estimate_cost:object({status:{enum:['complete','partial','unavailable']},currency:{const:'USD'},knownMonthlySubtotal:amount,annualProjection:amount,coverage,pricingSnapshotId:text,scenario:text,byService:{type:'object',additionalProperties:amount},scope:text}),
  explain_cost_item:object({id:text,resourceId:text,meter:text,quantity:amount,unit:text,subtotal:amount,sku:text,source:text,tiers:{type:'array'}}),
  compare_cost:object({...cost.properties,currency:{const:'USD'},pricingSnapshotId:text,workload:list(property),constraints:list(property)}),
  analyze_risks:object({status:{enum:['partial','complete']},coverage:object({ruleCount:count,pass:count,fail:count,unknown:count,not_applicable:count}),ruleSetVersion:text,findings:list(finding),unknownResults:list(object({ruleId:text,title:text,resourceId:nullableText,reasonCode:text,missingFields:{type:'array'}}))}),
  get_finding_details:object({fingerprint:text,ruleId:text,status:{enum:['pass','fail','unknown','not_applicable']},evidence:{type:'array'},resourceIds:list(text),sourceRefs:list(text),recommendation:text}),
  compare_reviews:list(transition),
  validate_architecture:object({valid:{type:'boolean'}}),
  propose_changes:object({status:{const:'preview'},rationale:text,validation:object({valid:{const:true}}),changes:list(change),constraints:list(property),workload:list(property),cost,findings:list(transition),candidateCoverage:coverage,candidateEstimate:object({status:text,knownMonthlySubtotal:amount,currency:{const:'USD'},coverage}),baselineEstimate:object({status:text,knownMonthlySubtotal:amount,currency:{const:'USD'},coverage}),assumptions:list(text)}),
};
const validators=new Map(Object.entries(toolOutputSchemas).map(([name,schema])=>[name,ajv.compile(schema)]));
const envelope=ajv.compile({type:'object',properties:{status:{enum:['ok','partial','error']},data:{},artifactRef:{type:'string',pattern:'^[a-f0-9]{64}$'},code:text},required:['status'],additionalProperties:false});
export function validateToolOutput(name,result){
  const validate=validators.get(name);if(!validate||!envelope(result))return false;
  if(result.status==='error')return typeof result.code==='string'&&!result.artifactRef;
  return result.data!==undefined&&validate(result.data);
}
