import type { CatalogResource, Region, ServiceCatalog } from '@archpilot/model';
export type { CatalogResource, Region, ServiceCatalog };

export type Point = { x: number; y: number };
export type Bounds = Point & { width?: number; height?: number };
export type Placement = { vpcId?: string; azId?: string; subnetIds?: string[] };
export type Entity = {
  id: string; label: string; kind: 'resource' | 'external' | 'note' | 'vpc' | 'az' | 'subnet';
  resourceType?: string; region?: Region | null; config?: Record<string, unknown>; parentId?: string;
  zoneKey?: string; placement?: Placement; externalType?: string; usageOverrides?: Record<string, unknown>;
};
export type Link = {
  id: string; sourceId: string; targetId: string; type: string; direction: 'forward' | 'bidirectional'; label?: string;
  usage?: Record<string, unknown>; billingLegs?: { id: string; payerResourceId: string; usage: unknown }[];
};
export type Graph = {
  schemaVersion: '1.0'; catalogVersion: string; region: Region;
  nodes: Entity[]; groups: Entity[]; edges: Link[]; layout: Record<string, Bounds>;
  workload: Record<string, unknown>; constraints: Record<string, unknown>;
};
export type Issue = { code: string; path: string; entityId?: string; severity: string; message?: string };
export type Draft = { revision: number; snapshot: Graph; validation?: { valid: boolean; issues: Issue[] } };
export type Version = { id: string; name: string; revision: number };
