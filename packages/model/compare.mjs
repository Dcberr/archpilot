import Decimal from 'decimal.js';
const D = Decimal.clone({precision:100,rounding:Decimal.ROUND_HALF_EVEN});
import { digest, snapshotHashes } from './index.mjs';

function changes(before, after) {
  return [...new Set([...Object.keys(before),...Object.keys(after)])].sort().filter(key=>digest(before[key] ?? null)!==digest(after[key] ?? null) || Object.hasOwn(before,key)!==Object.hasOwn(after,key))
    .map(key=>({field:key,before:before[key]??null,after:after[key]??null}));
}
function graphDelta(before,after) {
  const result = [];
  for (const collection of ['groups','nodes','edges']) {
    const left = new Map(before[collection].map(entity=>[entity.id,entity]));
    const right = new Map(after[collection].map(entity=>[entity.id,entity]));
    for (const id of [...new Set([...left.keys(),...right.keys()])].sort()) {
      const a = left.get(id), b = right.get(id);
      const fields = changes(a??{},b??{}).flatMap(change=>{
        if (!['config','usageOverrides','usage','placement'].includes(change.field)) return [change];
        if (change.before && change.after && typeof change.before==='object' && typeof change.after==='object' && !Array.isArray(change.before) && !Array.isArray(change.after)) {
          return changes(change.before,change.after).map(field=>({...field,field:change.field+'.'+field.field}));
        }
        return [change];
      });
      if (!a || !b || fields.length) result.push({collection,id,label:b?.label??a?.label??id,change:!a?'added':!b?'removed':'modified',fields});
    }
  }
  return result;
}
function costDelta(a,b) {
  const available = estimate=>['complete','partial'].includes(estimate.status);
  const compatible = ['pricingSnapshotId','calculatorVersion','mappingVersion','catalogVersion','currency','monthHours','scenario','region'].every(key=>a[key]===b[key]);
  if (!compatible || !available(a) || !available(b)) return {scope:'unavailable',knownMonthlyDelta:null,matchedGroups:0};
  if (a.status==='complete' && b.status==='complete') return {scope:'full',knownMonthlyDelta:new D(b.knownMonthlySubtotal).minus(a.knownMonthlySubtotal).toFixed(),matchedGroups:null};
  // Compare only complete common aggregation pools. A missing member makes tier allocation provisional.
  const left = new Map(a.pricingGroups.filter(group=>!group.provisional).map(group=>[group.key,group]));
  const common = b.pricingGroups.filter(group=>!group.provisional && left.has(group.key));
  const sum = common.reduce((total,group)=>total.plus(group.subtotal).minus(left.get(group.key).subtotal),new D(0));
  return {scope:common.length?'matched':'unavailable',knownMonthlyDelta:common.length?sum.toFixed():null,matchedGroups:common.length};
}
export function findingDelta(a,b,after) {
  const comparable = a.ruleSetVersion===b.ruleSetVersion && a.catalogVersion===b.catalogVersion;
  const right = new Map(b.results.map(result=>[result.fingerprint,result]));
  const left = new Map(a.results.map(result=>[result.fingerprint,result]));
  const ids = new Set([...after.nodes,...after.groups].map(entity=>entity.id));
  const transitions = [];
  for (const fingerprint of [...new Set([...left.keys(),...right.keys()])].sort()) {
    const x=left.get(fingerprint), y=right.get(fingerprint);
    if (x?.status!=='fail' && y?.status!=='fail' && !(x?.status==='unknown' && y?.status==='pass') && !(x?.status==='pass' && y?.status==='unknown')) continue;
    const result=y??x;
    let change;
    if (!comparable || result.ruleId==='COST-01' && a.pricingSnapshotId!==b.pricingSnapshotId) change='incomparable';
    else if (x?.status==='fail') change=y?.status==='fail'?'persistent':y?.status==='pass'?'resolved':y?.status==='not_applicable'?'applicability_changed':!y && x.primaryResourceId && !ids.has(x.primaryResourceId)?'target_removed':'needs_reassessment';
    else if (y?.status==='fail') change=x?.status==='unknown'?'newly_evaluated':'new';
    else change=y?.status==='unknown'?'evidence_lost':'newly_evaluated';
    transitions.push({fingerprint,ruleId:result.ruleId,title:result.title,resourceId:result.primaryResourceId,change,before:x?.status??null,after:y?.status??null});
  }
  return transitions;
}
export function compareArchitecture(before,after,baselineEstimate,candidateEstimate,baselineReview,candidateReview) {
  return {changes:graphDelta(before,after),workload:changes(before.workload,after.workload),constraints:changes(before.constraints,after.constraints),
    context:{baseline:{region:before.region,catalogVersion:before.catalogVersion,...snapshotHashes(before)},candidate:{region:after.region,catalogVersion:after.catalogVersion,...snapshotHashes(after)}},
    cost:costDelta(baselineEstimate,candidateEstimate),findings:findingDelta(baselineReview,candidateReview,after)};
}
