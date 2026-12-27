export type Region = 'ap-southeast-1' | 'us-east-1';
export type GraphEntity = { id: string; kind?: string; resourceType?: string; [key: string]: unknown };
export type Snapshot = {
  schemaVersion: '1.0';
  catalogVersion: string;
  region: Region;
  nodes: GraphEntity[];
  groups: GraphEntity[];
  edges: GraphEntity[];
  workload: Record<string, unknown>;
  constraints: Record<string, unknown>;
  layout: Record<string, unknown>;
};
export const regions: readonly Region[];
export function blankSnapshot(region: Region): Snapshot;
export function digest(value: unknown): string;
export function snapshotHashes(snapshot: Snapshot): { contentHash: string; semanticHash: string; workloadHash: string };
export function validateGraph(snapshot: unknown, catalog?: ServiceCatalog): {
  valid: boolean;
  schemaVersion?: string;
  catalogVersion?: string;
  issues: { code: string; path: string; severity: string; entityId?: string; message?: string; capabilities?: string[] }[];
  readiness?: { cost: string; review: string; agent: string };
};

export type CatalogField = {
  key: string; kind: 'enum' | 'boolean' | 'integer' | 'string' | 'json'; options?: (string | boolean)[];
  fixed?: string | boolean | string[]; min?: number; max?: number; pattern?: string; requiredForCost: boolean;
};
export type CatalogResource = {
  type: string; familyId: string; name: string; role: string; kind: 'resource' | 'vpc' | 'subnet' | 'az';
  scope: 'regional' | 'global' | 'logical'; placement: string; fields: CatalogField[]; usage: Record<string, string>;
  regions: Region[]; availability: string; pricingDimensions: string[]; pricingCoverage: string; docsUrl: string; icon: string;
};
export type ServiceCatalog = {
  version: string; regions: Region[]; evidence?: unknown[]; options?: { region: string; resourceType: string; field: string; values: string[]; source?: string; sourceSha256?: string }[];
  families: { id: string; name: string; category: string; icon: string; useCase: string; docsUrl: string }[];
  resources: CatalogResource[]; relations: Record<string, [string, string][]>;
};
export const serviceCatalog: ServiceCatalog;
export type Template = { id: string; name: string; version: string; flow: string; assumptions: string[]; regions: readonly Region[]; source: string; snapshot: Snapshot };
export function listTemplates(): Template[];
export function templateCopy(id: unknown, version: unknown, region: Region): Snapshot | null;
export type PriceRow = { region: Region | 'global'; geography?: string; publicationDate: string; meter: string; sku: string; source: string; sourceSha256: string; offerVersion: string; effectiveDate: string; attributes: Record<string,string>; dimensions: { rateCode: string; beginRange: string; endRange: string; unit: string; pricePerUnit: { USD: string } }[] };
export const seedPrices: PriceRow[];
export const seedCatalog: unknown[];
export function estimateFoundation(snapshot: Snapshot, rows: PriceRow[], monthHours?: string, trafficMultiplier?: string): { currency: string; status: string; knownMonthlySubtotal: string; annualProjection: string; coverage: { priced: number; missing: number }; trafficMultiplier: string; byResource: Record<string,string>; byService: Record<string,string>; items: unknown[]; missing: unknown[]; monthHours: string; scope: string };

export function lookupPrice(rows: PriceRow[], region: Region, meter: string, config?: Record<string,unknown>, context?: { currency?: string; term?: string; asOf?: string }): { row?: PriceRow; reason?: string };

export function estimateScenarios(snapshot: Snapshot, rows: PriceRow[]): (ReturnType<typeof estimateFoundation> & { changes: { id: string; resourceId: string; meter: string; baselineQuantity: string | null; scenarioQuantity: string | null }[]; comparable: boolean; knownMonthlyDelta: string | null; scalingPolicy: string })[];
