import type { CatalogResource, Entity, Graph, Placement, Point, ServiceCatalog } from './types';

export const id = () => crypto.randomUUID();
export const entities = (graph: Graph) => [...graph.groups, ...graph.nodes];
export const groupType = (entity: Entity) => ['vpc', 'az', 'subnet'].includes(entity.kind);
export const getEntity = (graph: Graph, entityId?: string | null) => entities(graph).find(item => item.id === entityId);
export function parentOf(entity: Entity) {
  if (groupType(entity)) return entity.parentId;
  const place = entity.placement;
  if (!place) return;
  return place.subnetIds?.length === 1 ? place.subnetIds[0] : place.azId ?? place.vpcId;
}
export function world(graph: Graph, entity: Entity): Point {
  const seen = new Set<string>();
  const point = { x: 0, y: 0 };
  let current: Entity | undefined = entity;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const local = graph.layout[current.id];
    point.x += local?.x ?? 0;
    point.y += local?.y ?? 0;
    current = getEntity(graph, parentOf(current));
  }
  return point;
}

export function placeIn(graph: Graph, kind: string, parent?: Entity): Placement | undefined {
  if (!parent) return undefined;
  if (parent.kind === 'vpc' && ['vpc', 'twoZones', 'optionalSubnets'].includes(kind)) return { vpcId: parent.id };
  if (parent.kind === 'az' && kind === 'zone') return { vpcId: parent.parentId, azId: parent.id };
  if (parent.kind !== 'subnet' || !['singleSubnet', 'zone', 'twoZones', 'optionalSubnets'].includes(kind)) return undefined;
  const az = getEntity(graph, parent.parentId);
  return { vpcId: az?.parentId, subnetIds: [parent.id] };
}

export function compatibleParent(graph: Graph, resource: Pick<CatalogResource, 'kind' | 'placement'>, parent?: Entity) {
  if (resource.kind === 'az') return parent?.kind === 'vpc';
  if (resource.kind === 'subnet') return parent?.kind === 'az';
  if (!parent) return true;
  return resource.kind === 'resource' && Boolean(placeIn(graph, resource.placement, parent));
}

export function addEntity(graph: Graph, resource: CatalogResource, point: Point, parent?: Entity) {
  const entityId = id();
  const config = Object.fromEntries(resource.fields.filter(field => field.fixed !== undefined).map(field => [field.key, field.fixed]));
  const entity: Entity = { id: entityId, label: resource.name, kind: resource.kind };
  if (resource.kind === 'az') {
    entity.zoneKey = unusedZone(graph, parent?.id);
  } else {
    entity.resourceType = resource.type;
    entity.config = config;
  }
  if (resource.kind === 'vpc') entity.region = graph.region;
  if (resource.kind === 'az' || resource.kind === 'subnet') entity.parentId = parent?.id;
  if (resource.kind === 'resource') {
    entity.region = resource.scope === 'global' ? null : graph.region;
    const placement = placeIn(graph, resource.placement, parent);
    if (placement) entity.placement = placement;
  }
  const field = groupType(entity) ? 'groups' : 'nodes';
  const size = resource.kind === 'vpc' ? { width: 710, height: 455 } :
    resource.kind === 'az' ? { width: 540, height: 340 } :
      resource.kind === 'subnet' ? { width: 335, height: 215 } : {};
  return { entity, graph: { ...graph, [field]: [...graph[field], entity], layout: { ...graph.layout, [entityId]: { ...point, ...size } } } };
}

function unusedZone(graph: Graph, vpcId?: string) {
  const existing = graph.groups.filter(item => item.kind === 'az');
  const used = new Set(existing.filter(item => item.parentId === vpcId).map(item => item.zoneKey));
  return [...new Set([...existing.map(item => item.zoneKey), 'az-a', 'az-b'])].find(key => key && !used.has(key)) ?? 'az-b';
}

export function updateEntity(graph: Graph, entity: Entity) {
  const field = groupType(entity) ? 'groups' : 'nodes';
  return { ...graph, [field]: graph[field].map(item => item.id === entity.id ? entity : item) };
}

export function invalidateRelationCompleteness(before: Graph, after: Graph): Graph {
  const fields = {securityGroupAssociation:'SecurityGroupAssociationsState',forwards:'TargetMembershipState'} as const;
  const affected = new Map<string,Set<string>>();
  for (const type of Object.keys(fields) as (keyof typeof fields)[]) {
    const old = new Set(before.edges.filter(link=>link.type===type).map(link=>link.sourceId+'|'+link.targetId));
    const next = new Set(after.edges.filter(link=>link.type===type).map(link=>link.sourceId+'|'+link.targetId));
    for (const key of [...old,...next]) if (old.has(key)!==next.has(key)) {
      const source = key.split('|')[0];
      const changed = affected.get(source) ?? new Set<string>();
      changed.add(fields[type]);affected.set(source,changed);
    }
  }
  if (!affected.size) return after;
  return {...after,nodes:after.nodes.map(node=>{
    const keys=affected.get(node.id);
    if(!keys||!node.config)return node;
    const changed=[...keys].filter(key=>node.config?.[key]==='known');
    return changed.length?{...node,config:{...node.config,...Object.fromEntries(changed.map(key=>[key,'unknown']))}}:node;
  })};
}

export function removeEntity(graph: Graph, selection: string) {
  const removed = new Set([selection]);
  // The graph hierarchy is VPC → AZ → Subnet. Process descendants before clearing placement.
  for (const kind of ['az', 'subnet']) {
    for (const group of graph.groups) if (group.kind === kind && group.parentId && removed.has(group.parentId)) removed.add(group.id);
  }
  const filterConfig = (entity: Entity) => {
    if (!entity.config) return entity;
    const { Routes, IngressRules } = entity.config;
    const routes = Array.isArray(Routes) ? Routes.filter(rule => !removed.has(rule.targetId)) : Routes;
    const ingress = Array.isArray(IngressRules) ? IngressRules.filter(rule => rule.sourceType !== 'securityGroup' || !removed.has(rule.source)) : IngressRules;
    return {
      ...entity, config: { ...entity.config,
        ...(Routes !== routes && Array.isArray(Routes) && Array.isArray(routes) && Routes.length !== routes.length ? { Routes: routes, RoutesState: 'unknown' } : {}),
        ...(IngressRules !== ingress && Array.isArray(IngressRules) && Array.isArray(ingress) && IngressRules.length !== ingress.length
          ? { IngressRules: ingress, IngressState: 'unknown' } : {}),
      },
    };
  };
  const layout = Object.fromEntries(Object.entries(graph.layout).filter(([key]) => !removed.has(key)));
  const nodes = graph.nodes.filter(item => !removed.has(item.id)).map(item => {
    const next = filterConfig(item);
    const place = next.placement;
    if (!place) return next;
    const oldParent = parentOf(next);
    const { placement: _omitted, ...unplaced } = next;
    const placement = {
      ...(place.vpcId && !removed.has(place.vpcId) ? { vpcId: place.vpcId } : {}),
      ...(place.azId && !removed.has(place.azId) ? { azId: place.azId } : {}),
      ...(place.subnetIds?.some(value => !removed.has(value)) ? { subnetIds: place.subnetIds.filter(value => !removed.has(value)) } : {}),
    };
    const updated = Object.keys(placement).length ? { ...unplaced, placement } : unplaced;
    if (oldParent && oldParent !== parentOf(updated)) {
      const origin = world(graph, item);
      const newParent = getEntity(graph, parentOf(updated));
      const base = newParent ? world(graph, newParent) : { x: 0, y: 0 };
      layout[item.id] = { ...layout[item.id], x: origin.x - base.x, y: origin.y - base.y };
    }
    return updated;
  });
  const removedNodes = new Set(graph.nodes.filter(node => removed.has(node.id)).map(node => node.id));
  const keptEdges = graph.edges.filter(link => ![link.id, link.sourceId, link.targetId].some(value => removed.has(value)));
  const keptIds = new Set(keptEdges.map(link => link.id));
  const removedEdges = new Set(graph.edges.filter(link => !keptIds.has(link.id)).map(link => link.id));
  const removedLegs = new Set(graph.edges.flatMap(link => (link.billingLegs ?? [])
    .filter(leg => removedEdges.has(link.id) || removed.has(leg.payerResourceId)).map(leg => leg.id)));
  function missingRef(reference: string) {
    const [scope, target] = reference.split('.');
    return (scope === 'nodes' && removedNodes.has(target)) ||
      (scope === 'edges' && removedEdges.has(target)) || (scope === 'billingLegs' && removedLegs.has(target));
  }
  function preserveUnknown(value: unknown) {
    if (!value || typeof value !== 'object' || !('derivation' in value)) return value;
    const quantity = value as { unit: unknown; derivation?: { inputs?: string[] } };
    return quantity.derivation?.inputs?.some(missingRef)
      ? { value: null, unit: quantity.unit, provenance: 'unknown', note: 'Nguồn workload đã bị xoá.' }
      : value;
  }
  const updateUsage = (values: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, preserveUnknown(value)]));
  const edges = keptEdges.map(link => ({
    ...link,
    ...(link.usage ? { usage: updateUsage(link.usage) } : {}),
    ...(link.billingLegs ? { billingLegs: link.billingLegs.filter(leg => !removedLegs.has(leg.id))
      .map(leg => ({ ...leg, usage: preserveUnknown(leg.usage) })) } : {}),
  }));
  const groups = graph.groups.filter(item => !removed.has(item.id)).map(filterConfig);
  return {
    ...graph, nodes: nodes.map(item => item.usageOverrides ? { ...item, usageOverrides: updateUsage(item.usageOverrides) } : item),
    groups, edges, layout, workload: updateUsage(graph.workload), constraints: updateUsage(graph.constraints),
  };
}

export function relationOptions(catalog: ServiceCatalog, source?: Entity, target?: Entity) {
  if (!source || !target || source.id === target.id) return [];
  const sourceType = source.resourceType ?? source.externalType;
  const types = Object.entries(catalog.relations).filter(([type, pairs]) => {
    if (['forwards', 'securityGroupAssociation'].includes(type) && source.placement?.vpcId &&
        target.placement?.vpcId && source.placement.vpcId !== target.placement.vpcId) return false;
    if (type === 'attaches' && source.placement?.azId && target.placement?.azId &&
        source.placement.azId !== target.placement.azId) return false;
    return pairs.some(([from, to]) => from === sourceType && to === target.resourceType);
  }).map(([type]) => type);
  return [...types, 'annotates'];
}
