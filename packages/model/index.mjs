import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  cloudFront, definitions, ec2, instance, internetGateway, lambda, queue, relations,
  securityGroup, topic, validateConfig, volume,
} from './catalog.mjs';
import { cidrRange, validateIngress, validateRoutes } from './network.mjs';
import { validateUsage } from './usage.mjs';

const schema = JSON.parse(readFileSync(new URL('./schemas/architecture.schema.json', import.meta.url), 'utf8'));
const structural = new Ajv2020({ strictRequired: false, allErrors: true }).compile(schema);
import { catalogVersion, regions, serviceCatalog } from './service-catalog.mjs';
export { regions, serviceCatalog };
export function blankSnapshot(region) {
  return {
    schemaVersion: '1.0', catalogVersion, region, nodes: [], groups: [], edges: [],
    workload: {}, constraints: {}, layout: {},
  };
}

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function normalizeQuantities(value) {
  if (Array.isArray(value)) return value.map(normalizeQuantities);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, key === 'value' && typeof value.unit === 'string' && typeof item === 'string' && item.includes('.')
      ? item.replace(/0+$/, '').replace(/\.$/, '')
      : normalizeQuantities(item),
  ]));
}

export function snapshotHashes(snapshot) {
  const { layout: _layout, ...semantic } = snapshot;
  for (const key of ['nodes', 'groups', 'edges']) {
    semantic[key] = semantic[key].map(({ label: _label, description: _description, ...entity }) => entity)
      .sort((a, b) => (a.id > b.id) - (a.id < b.id));
  }
  return { contentHash: digest(snapshot), semanticHash: digest(normalizeQuantities(semantic)),
    workloadHash: digest(normalizeQuantities(snapshot.workload)) };
}

export function validateGraph(snapshot, resolvedCatalog = serviceCatalog) {
  if (!structural(snapshot)) {
    return { valid: false, issues: structural.errors.map(error => ({
      code: 'SCHEMA_INVALID', path: error.instancePath, severity: 'error', message: error.message,
    })) };
  }
  const issues = [];
  const issue = (code, path, entityId, severity = 'error', capabilities) => {
    issues.push({ code, path, entityId, severity, ...(capabilities ? { capabilities } : {}) });
  };
  const groups = new Map(snapshot.groups.map(group => [group.id, group]));
  const nodes = new Map(snapshot.nodes.map(node => [node.id, node]));
  const entityById = new Map([...groups, ...nodes]);
  const ids = new Set();
  function register(entity, path) {
    if (ids.has(entity.id)) issue('DUPLICATE_ID', path + '/id', entity.id);
    ids.add(entity.id);
  }
  if (snapshot.catalogVersion !== resolvedCatalog.version) issue('CATALOG_VERSION_UNKNOWN', '/catalogVersion');
  const zones = new Map();
  const graphZones = new Set();
  const subnetsByVpc = new Map();
  snapshot.groups.forEach((group, index) => {
    const path = '/groups/' + index;
    register(group, path);
    const parent = groups.get(group.parentId);
    if (group.kind === 'vpc' && group.region !== snapshot.region) issue('REGION_MISMATCH', path + '/region', group.id);
    if ((group.kind === 'az' && parent?.kind !== 'vpc') || (group.kind === 'subnet' && parent?.kind !== 'az')) {
      issue('PARENT_KIND_MISMATCH', path + '/parentId', group.id);
    }
    if (group.kind === 'az') {
      const keys = zones.get(group.parentId) ?? new Set();
      if (keys.has(group.zoneKey)) issue('DUPLICATE_AZ', path + '/zoneKey', group.id);
      keys.add(group.zoneKey);
      graphZones.add(group.zoneKey);
      zones.set(group.parentId, keys);
      if (graphZones.size > 2) issue('AZ_LIMIT_EXCEEDED', path + '/zoneKey', group.id);
    }
    if (group.kind === 'vpc' || group.kind === 'subnet') {
      validateConfig(group, path, issue, resolvedCatalog.options, snapshot.region);
      const value = group.config.CidrBlock;
      const range = cidrRange(value);
      if (typeof value === 'string' && !range) issue(group.kind === 'subnet' ? 'SUBNET_CIDR_INVALID' : 'CONFIG_TYPE_OR_RANGE', path + '/config/CidrBlock', group.id);
      if (group.kind === 'subnet' && range && parent?.kind === 'az') {
        const vpcRange = cidrRange(groups.get(parent.parentId)?.config?.CidrBlock);
        if (vpcRange && (range.start < vpcRange.start || range.end > vpcRange.end)) {
          issue('SUBNET_CIDR_INVALID', path + '/config/CidrBlock', group.id);
        }
        const subnetRanges = subnetsByVpc.get(parent.parentId) ?? [];
        if (subnetRanges.some(other => range.start <= other.end && other.start <= range.end)) {
          issue('SUBNET_CIDR_OVERLAP', path + '/config/CidrBlock', group.id);
        }
        subnetRanges.push(range);
        subnetsByVpc.set(parent.parentId, subnetRanges);
      }
    }
  });
  const vpcOf = new Map();
  const azOf = new Map();
  snapshot.nodes.forEach((node, index) => {
    const path = '/nodes/' + index;
    register(node, path);
    if (node.kind !== 'resource') return;
    const definition = definitions.get(node.resourceType);
    if (!definition || [ec2 + 'VPC', ec2 + 'Subnet'].includes(node.resourceType)) {
      issue('RESOURCE_TYPE_UNKNOWN', path + '/resourceType', node.id);
      return;
    }
    validateConfig(node, path, issue, resolvedCatalog.options, snapshot.region);
    const global = node.resourceType === cloudFront;
    if (node.region !== (global ? null : snapshot.region)) issue('RESOURCE_SCOPE_MISMATCH', path + '/region', node.id);
    const placement = node.placement ?? {};
    const az = groups.get(placement.azId);
    const subnets = placement.subnetIds ?? [];
    const subnetZones = subnets.map(id => groups.get(groups.get(id)?.parentId));
    const vpcs = new Set([placement.vpcId, az?.parentId, ...subnetZones.map(zone => zone?.parentId)].filter(Boolean));
    const azIds = new Set([az?.id, ...subnetZones.map(zone => zone?.id)].filter(Boolean));
    const zoneKeys = new Set(subnetZones.map(zone => zone?.zoneKey).filter(Boolean));
    const hasPlacement = Object.keys(placement).length > 0;
    if ((placement.vpcId && groups.get(placement.vpcId)?.kind !== 'vpc') ||
        (placement.azId && (az?.kind !== 'az' || azIds.size > 1)) ||
        subnets.some(id => groups.get(id)?.kind !== 'subnet') || vpcs.size > 1 ||
        (definition.placement === 'none' && hasPlacement) ||
        (['singleSubnet', 'zone'].includes(definition.placement) && subnets.length > 1) ||
        (definition.placement === 'vpc' && (placement.azId || subnets.length)) ||
        (definition.placement === 'twoZones' && (placement.azId || (subnets.length === 2 && zoneKeys.size === 1)))) {
      issue('PLACEMENT_MISMATCH', path + '/placement', node.id);
      return;
    }
    if (vpcs.size === 1) vpcOf.set(node.id, [...vpcs][0]);
    if (azIds.size === 1) azOf.set(node.id, [...azIds][0]);
    if ((definition.placement === 'singleSubnet' && !subnets.length) ||
        (definition.placement === 'zone' && azIds.size !== 1) ||
        (definition.placement === 'twoZones' && zoneKeys.size < 2) ||
        (definition.placement === 'vpc' && !vpcs.size) ||
        (definition.placement === 'optionalSubnets' && hasPlacement && !subnets.length)) {
      issue('PLACEMENT_INCOMPLETE', path + '/placement', node.id, 'warning', ['review']);
    }
  });
  const igwAttachments = new Map();
  const vpcAttachments = new Map();
  const volumeAttachments = new Set();
  const relationKeys = new Set();
  const deliveryTypes = new Map();
  snapshot.edges.forEach((edge, index) => {
    const path = '/edges/' + index;
    register(edge, path);
    const source = entityById.get(edge.sourceId);
    const target = entityById.get(edge.targetId);
    if (!source) issue('REFERENCE_NOT_FOUND', path + '/sourceId', edge.id);
    if (!target) issue('REFERENCE_NOT_FOUND', path + '/targetId', edge.id);
    if (source && target && edge.type !== 'annotates' && (
      edge.direction !== 'forward' || !relations[edge.type]?.some(([from, to]) =>
        from === (source.resourceType ?? source.externalType) && to === target.resourceType))) {
      issue('RELATION_NOT_SUPPORTED', path + '/type', edge.id);
    }
    const sourceVpc = vpcOf.get(edge.sourceId);
    const targetVpc = vpcOf.get(edge.targetId);
    const sourceAz = azOf.get(edge.sourceId);
    const targetAz = azOf.get(edge.targetId);
    if (['securityGroupAssociation', 'forwards'].includes(edge.type)) {
      if (sourceVpc && targetVpc && sourceVpc !== targetVpc) issue('PLACEMENT_MISMATCH', path, edge.id);
      else if (!sourceVpc || !targetVpc) issue('NETWORK_EVIDENCE_MISSING', path, edge.id, 'warning', ['review']);
    }
    if (edge.type === 'attaches' && source?.resourceType === instance && target?.resourceType === volume) {
      if (sourceAz && targetAz && sourceAz !== targetAz) issue('ATTACHMENT_ZONE_MISMATCH', path, edge.id);
      const sourceCount = source.config.Count;
      const targetCount = target.config.Count;
      if (volumeAttachments.has(target.id) ||
          (Number.isSafeInteger(sourceCount) && sourceCount > 0 && Number.isSafeInteger(targetCount) && targetCount > 0 && targetCount % sourceCount !== 0)) {
        issue('ATTACHMENT_CARDINALITY', path, edge.id);
      }
      volumeAttachments.add(target.id);
    }
    if (edge.type === 'vpcAttachment' && source?.resourceType === internetGateway && target?.kind === 'vpc') {
      if (igwAttachments.has(source.id) || vpcAttachments.has(target.id)) {
        issue('ATTACHMENT_CARDINALITY', path, edge.id);
      } else {
        igwAttachments.set(source.id, target.id);
        vpcAttachments.set(target.id, source.id);
      }
    }
    if (source?.resourceType === topic && (edge.type === 'delivers' || edge.type === 'invokes') &&
        [lambda, queue].includes(target?.resourceType)) {
      const type = target.resourceType === queue ? 'sqs' : 'lambda';
      const previous = deliveryTypes.get(source.id);
      if ((previous && previous !== type) || (source.config.DeliveryType != null && source.config.DeliveryType !== type)) {
        issue('RELATION_NOT_SUPPORTED', path + '/targetId', edge.id);
      }
      deliveryTypes.set(source.id, type);
    }
    if (edge.type !== 'annotates') {
      const relationKey = JSON.stringify([edge.sourceId, edge.targetId, edge.type, edge.direction]);
      if (relationKeys.has(relationKey)) issue('DUPLICATE_RELATION', path, edge.id, 'warning', ['review']);
      relationKeys.add(relationKey);
    }
    (edge.billingLegs ?? []).forEach((leg, legIndex) => {
      const legPath = path + '/billingLegs/' + legIndex;
      register(leg, legPath);
      if (edge.type === 'annotates' || !entityById.get(leg.payerResourceId)?.resourceType) {
        issue('BILLING_LEG_INVALID', legPath, edge.id);
      }
    });
  });
  const network = { groups, nodes, igwAttachments, vpcOf };
  snapshot.groups.forEach((group, index) => {
    if (group.kind === 'subnet') validateRoutes(group, '/groups/' + index, network, issue);
  });
  snapshot.nodes.forEach((node, index) => {
    if (node.resourceType === securityGroup) validateIngress(node, '/nodes/' + index, network, issue);
  });
  validateUsage(snapshot, issue);
  for (const id of Object.keys(snapshot.layout)) {
    if (!entityById.has(id)) issue('LAYOUT_REFERENCE_NOT_FOUND', '/layout/' + id, id);
  }
  const valid = issues.every(item => item.severity !== 'error');
  return { valid, schemaVersion: snapshot.schemaVersion, catalogVersion: snapshot.catalogVersion, issues, readiness: {
    cost: valid && snapshot.nodes.some(node => node.kind === 'resource') ? 'partial' : 'unavailable',
    review: valid && snapshot.nodes.length ? 'partial' : 'unavailable',
    agent: valid ? 'partial' : 'unavailable',
  } };
}

export { listTemplates, templateCopy } from './templates.mjs';
export { seedPrices, validatePriceRows, lookupPrice, estimateFoundation, estimateScenarios, tierCharge } from './pricing.mjs';
export { seedCatalog, validateCandidate } from './releases.mjs';

export { reviewArchitecture, ruleDefinitions, ruleSetVersion, ruleManifest } from './rules.mjs';
export { compareArchitecture, findingDelta } from './compare.mjs';
export { knowledgeChunks, knowledgeVersion, fixtureEmbedding, words, vectorLiteral, fuseRankings, validCitations, conflictingClaims } from './knowledge.mjs';
export { localOllamaOrigin, localModelName, ollamaRequest, ollamaModel, ollamaEmbeddings } from './ollama.mjs';
export { agentTools, validateTool, compileProposal } from './agent-contracts.mjs';
export { toolOutputSchemas, validateToolOutput } from './agent-output.mjs';
