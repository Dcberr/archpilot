import { isIP } from 'node:net';
import { internetGateway, natGateway, owns, securityGroup } from './catalog.mjs';

export function cidrRange(value) {
  if (typeof value !== 'string') return;
  const [ip, length, extra] = value.split('/');
  if (extra !== undefined || isIP(ip) !== 4 || !/^\d{1,2}$/.test(length ?? '')) return;
  const prefix = Number(length);
  if (prefix > 32) return;
  const address = ip.split('.').reduce((total, octet) => total * 256 + Number(octet), 0);
  const size = 2 ** (32 - prefix);
  if (address % size === 0) return { start: address, end: address + size - 1 };
}

function validIngressCidr(value) {
  if (typeof value !== 'string') return false;
  const [ip, length, extra] = value.split('/');
  if (isIP(ip) === 4) return Boolean(cidrRange(value));
  return extra === undefined && isIP(ip) === 6 && /^\d{1,3}$/.test(length ?? '') && Number(length) <= 128;
}

const routeTypes = { internetGateway, natGateway };
const routeKeys = ['destinationCidr', 'targetType', 'targetId'];
const ingressKeys = ['protocol', 'fromPort', 'toPort', 'sourceType', 'source'];
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
const port = value => Number.isInteger(value) && value >= 0 && value <= 65535;
const record = value => value && typeof value === 'object' && !Array.isArray(value);

export function validateRoutes(group, groupPath, context, issue) {
  const { Routes, RoutesState } = group.config;
  const path = groupPath + '/config/Routes';
  if (RoutesState !== 'known' || Routes == null) {
    issue('NETWORK_EVIDENCE_MISSING', path, group.id, 'warning', ['review']);
  }
  if (!Array.isArray(Routes)) return;
  const destinations = new Set();
  const subnetVpc = context.groups.get(group.parentId)?.parentId;
  Routes.forEach((route, index) => {
    const at = path + '/' + index;
    if (!record(route) || Object.keys(route).some(key => !routeKeys.includes(key))) {
      issue('CONFIG_TYPE_OR_RANGE', at, group.id);
      return;
    }
    const destination = cidrRange(route.destinationCidr);
    if (!destination) {
      issue('ROUTE_DESTINATION_INVALID', at + '/destinationCidr', group.id);
    } else {
      const key = `${destination.start}:${destination.end}`;
      if (destinations.has(key)) issue('ROUTE_DESTINATION_DUPLICATE', at + '/destinationCidr', group.id);
      destinations.add(key);
    }
    if (route.targetType === 'local') {
      if (route.targetId != null) issue('ROUTE_TARGET_MISMATCH', at + '/targetId', group.id);
      return;
    }
    if (!owns(routeTypes, route.targetType)) {
      issue('ROUTE_TARGET_MISMATCH', at + '/targetType', group.id);
      return;
    }
    if (!id(route.targetId) || context.nodes.get(route.targetId)?.resourceType !== routeTypes[route.targetType]) {
      issue('ROUTE_TARGET_MISMATCH', at + '/targetId', group.id);
      return;
    }
    const targetVpc = route.targetType === 'internetGateway'
      ? context.igwAttachments.get(route.targetId)
      : context.vpcOf.get(route.targetId);
    if (subnetVpc && targetVpc && subnetVpc !== targetVpc) {
      issue('ROUTE_TARGET_MISMATCH', at + '/targetId', group.id);
    } else if (!targetVpc) {
      issue('NETWORK_EVIDENCE_MISSING', at + '/targetId', group.id, 'warning', ['review']);
    }
  });
}

export function validateIngress(node, nodePath, context, issue) {
  const { IngressRules, IngressState } = node.config;
  const path = nodePath + '/config/IngressRules';
  if (IngressState !== 'known' || IngressRules == null) {
    issue('NETWORK_EVIDENCE_MISSING', path, node.id, 'warning', ['review']);
  }
  if (!Array.isArray(IngressRules)) return;
  IngressRules.forEach((rule, index) => {
    const at = path + '/' + index;
    if (!record(rule) || Object.keys(rule).some(key => !ingressKeys.includes(key))) {
      issue('CONFIG_TYPE_OR_RANGE', at, node.id);
      return;
    }
    if (!['tcp', 'udp', 'all'].includes(rule.protocol)) {
      issue('CONFIG_TYPE_OR_RANGE', at + '/protocol', node.id);
    } else if (rule.protocol === 'all' ? rule.fromPort !== null || rule.toPort !== null
      : !port(rule.fromPort) || !port(rule.toPort) || rule.fromPort > rule.toPort) {
      issue('CONFIG_TYPE_OR_RANGE', at + '/fromPort', node.id);
    }
    if (rule.sourceType === 'cidr') {
      if (!validIngressCidr(rule.source)) issue('CONFIG_TYPE_OR_RANGE', at + '/source', node.id);
    } else if (rule.sourceType === 'securityGroup') {
      if (!id(rule.source) || context.nodes.get(rule.source)?.resourceType !== securityGroup) {
        issue('REFERENCE_NOT_FOUND', at + '/source', node.id);
        return;
      }
      const sourceVpc = context.vpcOf.get(rule.source);
      const ownerVpc = context.vpcOf.get(node.id);
      if (sourceVpc && ownerVpc && sourceVpc !== ownerVpc) issue('PLACEMENT_MISMATCH', at + '/source', node.id);
      else if (!sourceVpc || !ownerVpc) issue('NETWORK_EVIDENCE_MISSING', at + '/source', node.id, 'warning', ['review']);
    } else {
      issue('CONFIG_TYPE_OR_RANGE', at + '/sourceType', node.id);
    }
  });
}
