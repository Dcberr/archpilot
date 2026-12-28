import { canvasMetrics } from '../design-system/canvas-metrics';
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import { entities, groupType, parentOf } from './graph';
import type { Bounds, Entity, Graph } from './types';

// The bundled export uses an in-process worker shim.
const elk = new ELK();

export async function arrange(graph: Graph) {
  const levels = new Map<string | undefined, Entity[]>();
  for (const item of entities(graph)) {
    const parent = parentOf(item);
    const children = levels.get(parent) ?? [];
    children.push(item);
    levels.set(parent, children);
  }
  const layout: Record<string, Bounds> = { ...graph.layout };
  async function layer(parent?: Entity) {
    const members = levels.get(parent?.id) ?? [];
    if (!members.length) return;
    for (const item of members) if (groupType(item)) await layer(item);
    const ids = new Set(members.map(item => item.id));
    const edges = graph.edges.filter(item => item.type !== 'annotates' && ids.has(item.sourceId) && ids.has(item.targetId));
    const result = await elk.layout<ElkNode>({
      id: parent?.id ?? 'studio-root', layoutOptions: {
        'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.spacing.nodeNode': '40',
        'elk.layered.spacing.nodeNodeBetweenLayers': '65', 'elk.padding': '[top=48,left=24,bottom=28,right=24]',
      },
      children: members.map(item => ({ id: item.id, width: layout[item.id]?.width ?? (groupType(item) ? canvasMetrics.layoutGroupMinWidth : canvasMetrics.nodeWidth),
        height: layout[item.id]?.height ?? (groupType(item) ? canvasMetrics.layoutGroupMinHeight : canvasMetrics.nodeHeight) })),
      edges: edges.map(item => ({ id: item.id, sources: [item.sourceId], targets: [item.targetId] })),
    });
    for (const child of result.children ?? []) {
      layout[child.id] = { ...layout[child.id], x: child.x ?? 0, y: child.y ?? 0 };
    }
    if (parent) {
      layout[parent.id] = { ...layout[parent.id], x: layout[parent.id]?.x ?? 0, y: layout[parent.id]?.y ?? 0,
        width: Math.max(220, result.width ?? 0), height: Math.max(130, result.height ?? 0) };
    }
  }
  await layer();
  return { ...graph, layout };
}
