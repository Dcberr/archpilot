import { digest, validateGraph, compileProposal, estimateFoundation, reviewArchitecture, compareArchitecture, snapshotHashes, listTemplates, validateTool, validateToolOutput, ruleSetVersion, words, type Snapshot, type ServiceCatalog, type PriceRow, type Citation } from '@archpilot/model';
import type { Pool } from 'pg';
import { retrieve, type Index } from './retrieval.js';

type Artifact={kind:string;payload:Record<string,unknown>};
export type ToolEnvelope={status:'ok'|'partial'|'error';data?:unknown;artifactRef?:string;code?:string};
export class Dispatcher {
  private artifacts=new Map<string,Artifact>();
  readonly citations=new Map<string,Citation>();
  readonly retrievalStates=new Set<string>();
  readonly conflicts: {factKey:string;scope:string;sourceIds:string[]}[]=[];
  readonly evidence: {kind:string;id:string;data:unknown}[]=[];
  constructor(private pool:Pool,private graph:Snapshot,private catalog:ServiceCatalog,private prices:PriceRow[],private pricingId:string,private index:Index|undefined,private origin:string,private persist:(id:string,kind:string,payload:unknown)=>Promise<void>) {}
  private get(id:unknown,kind:string) {
    const artifact=typeof id==='string'?this.artifacts.get(id):undefined;
    if(artifact?.kind!==kind)throw new Error('AGENT_AUTH_SCOPE');
    return artifact.payload;
  }
  private snapshot(ref:unknown):Snapshot {
    if(ref===undefined||ref==='base')return this.graph;
    return this.get(ref,'proposal').candidate as Snapshot;
  }
  private async save(kind:string,payload:Record<string,unknown>,summary:unknown):Promise<ToolEnvelope> {
    const id=digest([kind,payload]);
    await this.persist(id,kind,payload);this.artifacts.set(id,{kind,payload});
    if(!this.evidence.some(item=>item.id===id))this.evidence.push({kind,id,data:summary});
    return {status:'ok',artifactRef:id,data:summary};
  }
  private estimate(graph:Snapshot,scenario='1') {
    return {...estimateFoundation(graph,this.prices,'730',scenario),...snapshotHashes(graph),region:graph.region,catalogVersion:graph.catalogVersion,pricingSnapshotId:this.pricingId,calculatorVersion:'sprint5-v1',mappingVersion:'sprint5-v1',scenario:scenario==='1'?'baseline':scenario};
  }
  async call(name:string,input:unknown,signal:AbortSignal):Promise<ToolEnvelope> {
    const result=await this.execute(name,input,signal);
    if(result.status==='error'&&result.code==='TOOL_NOT_ALLOWED')return result;
    if(!validateToolOutput(name,JSON.parse(JSON.stringify(result)))) {
      if(result.artifactRef){this.artifacts.delete(result.artifactRef);const index=this.evidence.findIndex(item=>item.id===result.artifactRef);if(index>=0)this.evidence.splice(index,1);}
      return {status:'error',code:'TOOL_OUTPUT_INVALID'};
    }
    return result;
  }
  private async execute(name:string,input:unknown,signal:AbortSignal):Promise<ToolEnvelope> {
    signal.throwIfAborted();const valid=validateTool(name,input);
    if(!valid.valid)return {status:'error',code:valid.code};
    const args=input as Record<string,unknown>;
    const limit=Number(args.limit??6);
    try {
      switch(name) {
        case 'get_architecture': {
          const graph=this.snapshot(args.snapshotRef);
          const ids=args.selectResourceIds as string[]|undefined;
          if(ids?.some(id=>![...graph.nodes,...graph.groups].some(node=>node.id===id)))return {status:'error',code:'REFERENCE_NOT_FOUND'};
          const selected=new Set(ids??[]);
          if(ids)for(const kind of ['az','subnet'])for(const group of graph.groups)if(group.kind===kind&&selected.has(String(group.parentId)))selected.add(group.id);
          const scopedNodes=graph.nodes.filter(node=>{
            if(!ids||selected.has(node.id))return true;
            const placement=node.placement as {vpcId?:string;azId?:string;subnetIds?:string[]}|undefined;
            return [placement?.vpcId,placement?.azId,...(placement?.subnetIds??[])].some(id=>id&&selected.has(id));
          });
          const scopedIds=new Set([...selected,...scopedNodes.map(node=>node.id)]);
          const groupIds=new Set(selected);
          for(const node of scopedNodes){const placement=node.placement as {vpcId?:string;azId?:string;subnetIds?:string[]}|undefined;for(const id of [placement?.vpcId,placement?.azId,...(placement?.subnetIds??[])])if(id)groupIds.add(id);}
          for(const kind of ['subnet','az'])for(const group of graph.groups)if(group.kind===kind&&groupIds.has(group.id)&&typeof group.parentId==='string')groupIds.add(group.parentId);
          const scopedGroups=graph.groups.filter(group=>!ids||groupIds.has(group.id));
          const scopedEdges=graph.edges.filter(edge=>!ids||scopedIds.has(String(edge.sourceId))||scopedIds.has(String(edge.targetId)));
          const nodes=scopedNodes.slice(0,30).map(node=>args.detailLevel==='detail'&&args.includeUsage!==false?node:{id:node.id,label:node.label,resourceType:node.resourceType,placement:node.placement,...(args.detailLevel==='detail'?{config:node.config}:{}),...(args.includeUsage===true?{usageOverrides:node.usageOverrides}:{})});
          const edges=scopedEdges.slice(0,40).map(edge=>{if(args.includeUsage!==false)return edge;const {usage:_usage,billingLegs:_billingLegs,...rest}=edge;return rest;});
          const data={region:graph.region,catalogVersion:graph.catalogVersion,nodes,groups:scopedGroups.slice(0,20),edges,constraints:graph.constraints,...(args.includeUsage!==false?{workload:graph.workload}:{}),truncated:scopedNodes.length>30||scopedGroups.length>20||scopedEdges.length>40,validation:validateGraph(graph,this.catalog).readiness};
          const summary={region:graph.region,nodeCount:graph.nodes.length,edgeCount:graph.edges.length,nodes:scopedNodes.slice(0,30).map(node=>({id:node.id,label:node.label,resourceType:node.resourceType,config:node.config})),constraints:graph.constraints};
          const saved=await this.save('architecture',{graph},summary);
          return {...saved,data};
        }
        case 'search_service_catalog': {
          const search=words(String(args.query));const types=args.resourceTypes as string[]|undefined;
          const resources=this.catalog.resources.filter(resource=>!types||types.includes(resource.type)).map(resource=>({resource,score:search.filter(word=>words([resource.type,resource.name,resource.familyId,resource.role].join(' ')).includes(word)).length})).filter(item=>types||item.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(item=>item.resource);
          return {status:'ok',data:{version:this.catalog.version,region:this.graph.region,resources,relationships:this.catalog.relations}};
        }
        case 'search_aws_docs': {
          const result=await retrieve(this.pool,this.index,this.origin,String(args.query),args.serviceTags as string[]|undefined,args.pillarTags as string[]|undefined,limit,signal);
          this.retrievalStates.add(result.status);this.conflicts.push(...result.conflicts);
          const results=result.results.map(citation=>{
            const existing=[...this.citations.values()].find(item=>item.chunkId===citation.chunkId);
            if(existing)return existing;
            const scoped={...citation,citationId:'S'+(this.citations.size+1)};
            this.citations.set(scoped.citationId,scoped);return scoped;
          });
          return {status:result.status==='resolved'?'ok':'partial',data:{...result,results}};
        }
        case 'search_templates': {
          const query=words(String(args.useCase));
          return {status:'ok',data:listTemplates().map(template=>({template,score:query.filter(word=>words([template.name,template.flow,...template.assumptions].join(' ')).includes(word)).length})).sort((a,b)=>b.score-a.score).slice(0,limit).map(({template})=>({id:template.id,version:template.version,name:template.name,flow:template.flow,assumptions:template.assumptions,source:template.source,types:template.snapshot.nodes.map(node=>node.resourceType??null)}))};
        }
        case 'estimate_cost': {
          const graph=this.snapshot(args.snapshotRef);const estimate=this.estimate(graph,String(args.scenario??'1'));
          const summary={status:estimate.status,currency:estimate.currency,knownMonthlySubtotal:estimate.knownMonthlySubtotal,annualProjection:estimate.annualProjection,coverage:estimate.coverage,pricingSnapshotId:this.pricingId,scenario:estimate.scenario,byService:estimate.byService,scope:estimate.scope};
          return this.save('estimate',{graph,estimate},summary);
        }
        case 'explain_cost_item': {
          const {estimate}=this.get(args.estimateId,'estimate') as {estimate:ReturnType<Dispatcher['estimate']>};
          const item=(estimate.items as {id:string}[]).find(item=>item.id===args.meterIdentity);
          return item?{status:'ok',data:item}:{status:'error',code:'METER_NOT_FOUND'};
        }
        case 'analyze_risks': {
          const graph=this.snapshot(args.snapshotRef);
          const estimate=args.estimateId?this.get(args.estimateId,'estimate').estimate:undefined;
          if(estimate&&(estimate as {semanticHash:string}).semanticHash!==snapshotHashes(graph).semanticHash)return {status:'error',code:'ESTIMATE_INCOMPATIBLE'};
          const review={...reviewArchitecture(graph,estimate),pricingSnapshotId:this.pricingId};
          return this.save('review',{graph,review,estimateRef:args.estimateId??null},{status:review.status,coverage:review.coverage,ruleSetVersion,findings:review.findings.slice(0,12).map(item=>({fingerprint:item.fingerprint,ruleId:item.ruleId,title:item.title,resourceId:item.primaryResourceId??null,resourceLabel:graph.nodes.find(node=>node.id===item.primaryResourceId)?.label,severity:item.severity,recommendation:item.recommendation,sourceRefs:item.sourceRefs})),unknownResults:review.results.filter(item=>item.status==='unknown').slice(0,12).map(item=>({ruleId:item.ruleId,title:item.title,resourceId:item.primaryResourceId??null,resourceLabel:graph.nodes.find(node=>node.id===item.primaryResourceId)?.label,reasonCode:item.reasonCode,missingFields:item.missingFields}))});
        }
        case 'get_finding_details': {
          const {review}=this.get(args.reviewId,'review') as {review:ReturnType<typeof reviewArchitecture>};
          const result=review.results.find(item=>item.fingerprint===args.fingerprint);
          return result?{status:'ok',data:result}:{status:'error',code:'FINDING_NOT_FOUND'};
        }
        case 'compare_cost': {
          const a=this.get(args.baselineEstimateId,'estimate') as {graph:Snapshot;estimate:ReturnType<Dispatcher['estimate']>};
          const b=this.get(args.candidateEstimateId,'estimate') as typeof a;
          const scenarioComparison=a.estimate.semanticHash===b.estimate.semanticHash&&a.estimate.scenario!==b.estimate.scenario;
          const left=scenarioComparison?{...a.estimate,scenario:'traffic-comparison'}:a.estimate,right=scenarioComparison?{...b.estimate,scenario:'traffic-comparison'}:b.estimate;
          const comparison=compareArchitecture(a.graph,b.graph,left,right,reviewArchitecture(a.graph,a.estimate),reviewArchitecture(b.graph,b.estimate));
          return this.save('costComparison',{baseline:args.baselineEstimateId,candidate:args.candidateEstimateId,comparison:comparison.cost},{...comparison.cost,currency:'USD',pricingSnapshotId:this.pricingId,workload:comparison.workload,constraints:comparison.constraints,baselineScenario:a.estimate.scenario,candidateScenario:b.estimate.scenario,scalingPolicy:scenarioComparison?'Derived traffic scales; explicit quantities and provisioned capacity remain fixed.':undefined});
        }
        case 'compare_reviews': {
          const a=this.get(args.baselineReviewId,'review') as {graph:Snapshot;review:ReturnType<typeof reviewArchitecture>};
          const b=this.get(args.candidateReviewId,'review') as typeof a;
          const comparison=compareArchitecture(a.graph,b.graph,this.estimate(a.graph),this.estimate(b.graph),a.review,b.review);
          return this.save('reviewComparison',{baseline:args.baselineReviewId,candidate:args.candidateReviewId,findings:comparison.findings},comparison.findings);
        }
        case 'validate_architecture': {
          const graph=this.snapshot(args.snapshotRef);
          if(args.operations){const result=compileProposal(graph,args.operations,this.catalog);return {status:result.valid?'ok':'error',...(!result.valid?{code:'PROPOSAL_INVALID'}:{}),data:{valid:result.valid,validation:result.validation,issues:result.issues}};}
          const validation=validateGraph(graph,this.catalog);return {status:validation.valid?'ok':'error',...(!validation.valid?{code:'INVALID_ARCHITECTURE'}:{}),data:validation};
        }
        case 'propose_changes': {
          const result=compileProposal(this.graph,args.operations,this.catalog);
          if(!result.valid||!result.candidate)return {status:'error',code:'PROPOSAL_INVALID',data:result.issues};
          const candidate=result.candidate;
          const baselineEstimate=this.estimate(this.graph),candidateEstimate=this.estimate(candidate);
          const baselineReview={...reviewArchitecture(this.graph,baselineEstimate),pricingSnapshotId:this.pricingId},candidateReview={...reviewArchitecture(candidate,candidateEstimate),pricingSnapshotId:this.pricingId};
          const comparison=compareArchitecture(this.graph,candidate,baselineEstimate,candidateEstimate,baselineReview,candidateReview);
          const summary={status:'preview',rationale:args.rationale,validation:result.validation,changes:comparison.changes.slice(0,30),constraints:comparison.constraints,workload:comparison.workload,cost:comparison.cost,findings:comparison.findings.slice(0,20),candidateCoverage:candidateEstimate.coverage,candidateEstimate:{status:candidateEstimate.status,knownMonthlySubtotal:candidateEstimate.knownMonthlySubtotal,currency:candidateEstimate.currency,coverage:candidateEstimate.coverage},baselineEstimate:{status:baselineEstimate.status,knownMonthlySubtotal:baselineEstimate.knownMonthlySubtotal,currency:baselineEstimate.currency,coverage:baselineEstimate.coverage},assumptions:args.assumptions??[]};
          return this.save('proposal',{candidate,operations:args.operations,idMap:result.idMap,validation:result.validation,comparison,baselineEstimate,candidateEstimate,baselineReview,candidateReview},summary);
        }
      }
      return {status:'error',code:'TOOL_NOT_ALLOWED'};
    } catch(error) {
      if(signal.aborted)throw error;
      return {status:'error',code:error instanceof Error&&error.message==='AGENT_AUTH_SCOPE'?'AGENT_AUTH_SCOPE':'TOOL_EXECUTION_FAILED'};
    }
  }
}
