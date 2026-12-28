import Decimal from 'decimal.js';
const D = Decimal.clone({precision:100,rounding:Decimal.ROUND_HALF_EVEN});
import { isIP } from 'node:net';
import { digest, snapshotHashes } from './index.mjs';
import { alb, instance, rds, s3 } from './catalog.mjs';

export const ruleSetVersion = 'sprint6-v1';
const networkSource = 'https://docs.aws.amazon.com/wellarchitected/latest/framework/sec05-bp02.html';
const definitions = [
  ['SEC-01', 'security', rds, 'RDS có đường truy cập từ Internet', 'high', 'Tắt truy cập công khai nếu không cần thiết; dùng subnet riêng và giới hạn ingress tới cổng DB.', networkSource],
  ['SEC-02', 'security', instance, 'Chính sách SSH cho phép nguồn công khai', 'high', 'Giới hạn SSH đến nguồn quản trị được phê duyệt hoặc dùng Session Manager khi đủ điều kiện.', networkSource],
  ['SEC-03', 'security', s3, 'Chính sách S3 khai báo quyền truy cập công khai', 'high', 'Kiểm tra phạm vi nội dung công khai; ưu tiên bucket riêng, Block Public Access và CloudFront OAC.', 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html'],
  ['SEC-04', 'security', rds, 'RDS chưa mã hóa theo yêu cầu', 'high', 'Bật mã hóa cho thiết kế mới; lập kế hoạch KMS và migration khi đã có dữ liệu.', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html'],
  ['REL-01', 'reliability', rds, 'RDS chưa đáp ứng yêu cầu Multi-AZ', 'high', 'Chọn Multi-AZ, kiểm tra subnet khác AZ và tính lại chi phí.', 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel10-bp01.html'],
  ['REL-02', 'reliability', alb, 'Application tier chỉ có một vùng sẵn sàng', 'high', 'Bổ sung nhóm EC2 ở AZ khác, kiểm tra ALB targets, routing và trạng thái ứng dụng.', 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel10-bp01.html'],
  ['REL-03', 'reliability', rds, 'RDS chưa bật sao lưu tự động', 'high', 'Chọn thời gian lưu backup theo mục tiêu phục hồi và kiểm thử khôi phục.', 'https://docs.aws.amazon.com/wellarchitected/latest/framework/rel09.html'],
  ['COST-01', 'cost_optimization', null, 'Chi phí ước tính vượt ngân sách tháng', 'medium', 'Kiểm tra các chi phí chính, bổ sung dữ liệu còn thiếu và so sánh phương án cùng bảng giá.', 'https://docs.aws.amazon.com/wellarchitected/latest/framework/cost01.html'],
];
const requiredFacts = {
  'SEC-01':['PubliclyAccessible','Port','placement','RoutesState','Routes','vpcAttachment','SecurityGroupAssociationsState','IngressState','IngressRules'],
  'SEC-02':['SecurityGroupAssociationsState','IngressState','IngressRules'],
  'SEC-03':['PolicyExposure','PublicAccessBlock','OriginAccessMode','allowsPublicAccess'],
  'SEC-04':['requiresEncryption','StorageEncrypted'],
  'REL-01':['availabilityRequirement','MultiAZ'],
  'REL-02':['availabilityRequirement','TargetMembershipState','forwards','Count','placement','zoneKey'],
  'REL-03':['requiresRecovery','BackupRetentionPeriod'],
  'COST-01':['monthlyBudget','compatibleEstimate','pricingGroups'],
};
const checkTitles = {
  'SEC-01':'Truy cập Internet của RDS','SEC-02':'Phạm vi truy cập SSH','SEC-03':'Quyền truy cập công khai của S3',
  'SEC-04':'Mã hóa dữ liệu RDS','REL-01':'Triển khai Multi-AZ của RDS','REL-02':'Phân bố vùng sẵn sàng của application tier',
  'REL-03':'Sao lưu tự động RDS','COST-01':'Ngân sách hằng tháng',
};
export const ruleDefinitions = definitions.map(([id,pillar,targetType,title,severity,recommendation,source]) => Object.freeze({
  id, version:'1', pillar, targetType, title, checkTitle:checkTitles[id], severity, recommendation, sourceRefs:[source], priority:'P0',
  instanceKind:targetType===alb?'tier':targetType?'resource':'project',requiredFacts:requiredFacts[id],predicateId:id,remediationRefs:[id+'-remediation'],
  supportedCatalogRange:'example-v1',status:'active',
}));
export const ruleManifest = Object.freeze({version:ruleSetVersion,engineVersion:ruleSetVersion,rules:ruleDefinitions});
const complete = value => value === 'known';
const state = condition => condition == null ? 'unknown' : condition ? 'fail' : 'pass';
const and = (...values) => values.includes(false) ? false : values.every(value => value === true) ? true : null;
const knownBoolean = value => typeof value === 'boolean' ? value : null;
function publicCidr(rule, ipv4Only) {
  if (rule.sourceType !== 'cidr') return false;
  const [address, prefix] = rule.source.split('/');
  return Number(prefix) === 0 && (address === '0.0.0.0' || (!ipv4Only && isIP(address) === 6));
}
function fact(entity, key, value, path) {
  return { entityId: entity?.id ?? null, factKey:key, fieldPath:path ?? (entity ? '/config/' + key : '/constraints/' + key), observedValue:value ?? null, provenance:'declared' };
}
function required(requirement, violation) {
  return requirement === false ? 'not_applicable' : requirement === true ? state(violation) : 'unknown';
}
function buildFacts(graph) {
  const entities = new Map([...graph.nodes, ...graph.groups].map(item => [item.id,item]));
  const outgoing = new Map();
  for (const edge of graph.edges.slice().sort((a,b)=>a.id.localeCompare(b.id))) {
    const key = edge.sourceId + ':' + edge.type;
    const list = outgoing.get(key) ?? [];
    list.push(edge); outgoing.set(key,list);
  }
  return { entities, links:(id,type) => outgoing.get(id + ':' + type) ?? [] };
}
function ingress(node, port, facts, ipv4Only = false) {
  const edges = facts.links(node.id,'securityGroupAssociation');
  const groups = edges.map(edge => facts.entities.get(edge.targetId));
  const evidence = [fact(node,'SecurityGroupAssociationsState',node.config.SecurityGroupAssociationsState)];
  let allKnown = complete(node.config.SecurityGroupAssociationsState);
  let witness = false;
  let unsupportedIpv6 = false;
  for (const group of groups) {
    const { IngressState, IngressRules } = group.config;
    evidence.push(fact(group,'IngressState',IngressState),fact(group,'IngressRules',IngressRules));
    if (!complete(IngressState) || !Array.isArray(IngressRules)) { allKnown = false; continue; }
    if (port == null) { allKnown = false; continue; }
    for (const rule of IngressRules) {
      if (!(rule.protocol === 'all' || (rule.protocol === 'tcp' && rule.fromPort <= port && rule.toPort >= port))) continue;
      if (publicCidr(rule,ipv4Only)) witness = true;
      else if (ipv4Only && publicCidr(rule,false)) unsupportedIpv6 = true;
    }
  }
  return { value:witness ? true : allKnown && !unsupportedIpv6 ? false : null, unsupportedIpv6, evidence, resourceIds:groups.map(group=>group.id), edgeIds:edges.map(edge=>edge.id) };
}
function route(node,facts) {
  const subnetIds = node.placement?.subnetIds ?? [];
  let allKnown = subnetIds.length >= 2;
  let witness = false;
  const evidence = [];
  const resourceIds = [...subnetIds];
  const edgeIds = [];
  for (const id of subnetIds) {
    const subnet = facts.entities.get(id);
    const vpc = facts.entities.get(subnet?.parentId)?.parentId;
    const { RoutesState, Routes } = subnet?.config ?? {};
    evidence.push(fact(subnet,'RoutesState',RoutesState),fact(subnet,'Routes',Routes));
    if (!complete(RoutesState) || !Array.isArray(Routes)) { allKnown = false; continue; }
    for (const entry of Routes) {
      if (entry.destinationCidr !== '0.0.0.0/0' || entry.targetType !== 'internetGateway') continue;
      const attachment = facts.links(entry.targetId,'vpcAttachment').find(edge => vpc && edge.targetId === vpc);
      resourceIds.push(entry.targetId);
      if (attachment) { witness = true; edgeIds.push(attachment.id); }
      else allKnown = false;
    }
  }
  return { value:witness ? true : allKnown ? false : null, evidence, resourceIds, edgeIds };
}
function evaluate(def,node,graph,facts,estimate) {
  const cfg = node?.config ?? {};
  const c = graph.constraints;
  const evidence = [];
  const resourceIds = node ? [node.id] : [];
  const edgeIds = [];
  const config = key => { evidence.push(fact(node,key,cfg[key])); return cfg[key]; };
  const constraint = key => { evidence.push(fact(null,key,c[key])); return c[key]; };
  const merge = detail => { evidence.push(...detail.evidence); resourceIds.push(...detail.resourceIds); edgeIds.push(...detail.edgeIds); return detail.value; };
  let status, severity = def.severity, reasonCode;
  switch (def.id) {
    case 'SEC-01': {
      const accessible = knownBoolean(config('PubliclyAccessible'));
      const port = config('Port');
      const path = merge(route(node,facts));
      const inbound = ingress(node,port,facts,true);
      const policy = merge(inbound);
      status = state(and(accessible,path,policy));
      if (accessible !== false && inbound.unsupportedIpv6 && status !== 'fail') status = 'unknown';
      break;
    }
    case 'SEC-02': status = state(merge(ingress(node,22,facts))); break;
    case 'SEC-03': {
      const policy = config('PolicyExposure');
      const bpa = config('PublicAccessBlock');
      config('OriginAccessMode');
      const allowed = constraint('allowsPublicAccess');
      const guarded = ['BlockPublicAcls','IgnorePublicAcls','BlockPublicPolicy','RestrictPublicBuckets'].every(key => bpa?.[key] === true);
      status = policy === 'private' && guarded ? 'pass' : policy === 'public' && !guarded ? 'fail' : 'unknown';
      if (status === 'fail' && allowed !== false) severity = 'medium';
      break;
    }
    case 'SEC-04': {
      const encryption = config('StorageEncrypted');
      status = required(constraint('requiresEncryption'), encryption == null ? null : !encryption); break;
    }
    case 'REL-01': {
      const ha = constraint('availabilityRequirement'); const multi = config('MultiAZ');
      status = required(ha === 'high' ? true : ha === 'standard' ? false : null,multi == null ? null : !multi); break;
    }
    case 'REL-02': {
      const ha = constraint('availabilityRequirement');
      const membership = config('TargetMembershipState');
      const edges = facts.links(node.id,'forwards');
      const zones = new Set();
      let allKnown = complete(membership) && edges.length > 0;
      for (const edge of edges) {
        const target = facts.entities.get(edge.targetId);
        edgeIds.push(edge.id); resourceIds.push(target.id);
        const subnet = facts.entities.get(target.placement?.subnetIds?.[0]);
        const zone = facts.entities.get(subnet?.parentId);
        evidence.push(fact(target,'Count',target.config.Count),fact(target,'placement',target.placement,'/placement'),fact(zone,'zoneKey',zone?.zoneKey,'/zoneKey'));
        if (target.config.Count > 0 && zone?.zoneKey) { zones.add(zone.parentId + ':' + zone.zoneKey); resourceIds.push(subnet.id,zone.id); }
        else allKnown = false;
      }
      status = required(ha === 'high' ? true : ha === 'standard' ? false : null,zones.size >= 2 ? false : allKnown && zones.size === 1 ? true : null);
      break;
    }
    case 'REL-03': {
      const recovery = constraint('requiresRecovery'); const retention = config('BackupRetentionPeriod');
      status = required(recovery,retention == null ? null : retention === 0); break;
    }
    case 'COST-01': {
      const budget = constraint('monthlyBudget');
      const amount = budget?.provenance === 'derived' ? null : budget?.value;
      const compatible = estimate?.semanticHash === snapshotHashes(graph).semanticHash && estimate?.catalogVersion === graph.catalogVersion &&
        estimate?.currency === 'USD' && estimate?.scenario === 'baseline' && estimate?.trafficMultiplier === '1';
      evidence.push({ factKey:'estimate',entityId:null,fieldPath:null,provenance:'calculated',observedValue:estimate ? { id:estimate.id ?? null,pricingSnapshotId:estimate.pricingSnapshotId,subtotal:estimate.knownMonthlySubtotal,status:estimate.status,coverage:estimate.coverage,provisional:estimate.pricingGroups?.some(group=>group.provisional) ?? true } : null });
      if (!budget) status = 'not_applicable';
      else if (amount == null || budget.unit !== 'USD/month' || !compatible || !['complete','partial'].includes(estimate.status)) status = 'unknown';
      else {
        const above = new D(estimate.knownMonthlySubtotal).gt(amount);
        const provisional = !Array.isArray(estimate.pricingGroups) || estimate.pricingGroups.some(group=>group.provisional);
        status = estimate.status === 'complete' ? state(above) : above && !provisional ? 'fail' : 'unknown';
        if (above && status === 'unknown') reasonCode = 'PROVISIONAL_ABOVE_BUDGET';
      }
      break;
    }
  }
  return {status,severity,reasonCode,evidence,resourceIds:[...new Set(resourceIds)].sort(),edgeIds:[...new Set(edgeIds)].sort()};
}
export function reviewArchitecture(graph, estimate) {
  const facts = buildFacts(graph);
  const results = [];
  for (const def of ruleDefinitions) {
    const targets = def.targetType ? graph.nodes.filter(node=>node.resourceType === def.targetType).sort((a,b)=>a.id.localeCompare(b.id)) : [null];
    for (const target of targets.length ? targets : [null]) {
      const instanceKey = target?.id ?? (def.targetType ? 'none' : 'project:monthly-budget');
      let detail;
      try { detail = def.targetType && !target ? {status:'not_applicable',reasonCode:'TARGET_ABSENT',evidence:[],resourceIds:[],edgeIds:[]} : evaluate(def,target,graph,facts,estimate); }
      catch { detail = { status:'unknown',reasonCode:'EVALUATION_ERROR',evidence:[],resourceIds:target?[target.id]:[],edgeIds:[] }; }
      const { severity,...rest } = detail;
      results.push({ ...rest, ruleId:def.id,ruleVersion:def.version,instanceKey,primaryResourceId:target?.id ?? null,
        fingerprint:digest([def.id,instanceKey]),title:detail.status==='fail'?def.title:def.checkTitle,pillar:def.pillar,recommendation:def.recommendation,sourceRefs:def.sourceRefs,
        ...(detail.status === 'fail' ? {severity} : {}),reasonCode:detail.reasonCode ?? ({pass:'PREDICATE_SATISFIED',fail:'DECLARED_RISK',unknown:'EVIDENCE_MISSING',not_applicable:'REQUIREMENT_NOT_APPLICABLE'})[detail.status],
        missingFields:detail.status === 'unknown' ? detail.evidence.filter(item=>item.observedValue == null || item.observedValue === 'unknown').map(item=>({entityId:item.entityId,fieldPath:item.fieldPath})) : [],
        limitations:['Đánh giá dữ liệu khai báo trong thiết kế; trạng thái triển khai và kiểm thử thực tế chưa được xác minh.'] });
    }
  }
  const coverage = {ruleCount:ruleDefinitions.length,instanceCount:results.length,pass:0,fail:0,unknown:0,not_applicable:0,executionErrors:results.filter(result=>result.reasonCode==='EVALUATION_ERROR').length,unassessedPillars:['operational_excellence','performance_efficiency','sustainability']};
  for (const result of results) coverage[result.status]++;
  return {ruleSetVersion,engineVersion:ruleSetVersion,semanticHash:snapshotHashes(graph).semanticHash,catalogVersion:graph.catalogVersion,
    status:coverage.unknown ? 'partial' : 'complete',results,coverage,findings:results.filter(result=>result.status==='fail').sort((a,b)=>a.severity.localeCompare(b.severity)||a.ruleId.localeCompare(b.ruleId))};
}
