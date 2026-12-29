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

export type RuleStatus = 'pass' | 'fail' | 'unknown' | 'not_applicable';
export type RuleEvidence = { entityId: string | null; factKey: string; fieldPath: string | null; observedValue: unknown; provenance: string };
export type RuleResult = { ruleId: string; ruleVersion: string; instanceKey: string; primaryResourceId: string | null; fingerprint: string; title: string; pillar: string; recommendation: string; sourceRefs: string[]; status: RuleStatus; severity?: 'high' | 'medium'; reasonCode: string; evidence: RuleEvidence[]; resourceIds: string[]; edgeIds: string[]; limitations: string[]; missingFields: { entityId: string | null; fieldPath: string | null }[] };
export type ArchitectureReview = { ruleSetVersion: string; engineVersion: string; semanticHash: string; catalogVersion: string; status: 'partial' | 'complete'; results: RuleResult[]; findings: RuleResult[]; coverage: { ruleCount: number; instanceCount: number; pass: number; fail: number; unknown: number; not_applicable: number; executionErrors: number; unassessedPillars: string[] } };
export type RuleDefinition = { id: string; version: string; pillar: string; targetType: string | null; title: string; severity: string; recommendation: string; sourceRefs: string[]; priority: string };
export const ruleSetVersion: string;
export const ruleDefinitions: RuleDefinition[];
export const ruleManifest: {version:string;engineVersion:string;rules:RuleDefinition[]};
export function reviewArchitecture(snapshot: Snapshot, estimate?: unknown): ArchitectureReview;
export type PropertyChange = { field: string; before: unknown; after: unknown };
export type ArchitectureComparison = { changes: { collection: string; id: string; label: string; change: 'added' | 'removed' | 'modified'; fields: PropertyChange[] }[]; workload: PropertyChange[]; constraints: PropertyChange[]; context: { baseline: { region: string; catalogVersion: string; semanticHash: string }; candidate: { region: string; catalogVersion: string; semanticHash: string } }; cost: { scope: 'full' | 'matched' | 'unavailable'; knownMonthlyDelta: string | null; matchedGroups: number | null }; findings: { fingerprint: string; ruleId: string; title: string; resourceId: string | null; change: string; before: RuleStatus | null; after: RuleStatus | null }[] };
export function compareArchitecture(before: Snapshot, after: Snapshot, baselineEstimate: unknown, candidateEstimate: unknown, baselineReview: unknown, candidateReview: unknown): ArchitectureComparison;
export type KnowledgeMetadata = {sourceId:string;title:string;url:string;serviceTags:string[];pillarTags:string[];aliases:string;sourceVersion:string;sourceType:string;regionScopes:string[];contentHash:string};
export type KnowledgeChunk = {id:string;metadata:KnowledgeMetadata;content:string;score?:number};
export type Citation = {citationId:string;chunkId:string;title:string;url:string;sourceId:string;sourceVersion:string;excerpt:string;score?:number};
export function knowledgeChunks():KnowledgeChunk[];
export const knowledgeVersion:string;
export function words(text:string):string[];
export function fixtureEmbedding(text:string):number[];
export function vectorLiteral(vector:number[],dimension:number):string;
export function fuseRankings(lexical:KnowledgeChunk[],semantic:KnowledgeChunk[],limit?:number):KnowledgeChunk[];
export function validCitations(ids:unknown,evidence:Citation[]):Citation[];
export function localOllamaOrigin(value?:string):string;
export function localModelName(value:unknown):string;
export function ollamaRequest(origin:string,path:string,body:unknown,signal?:AbortSignal):Promise<Response>;
export function ollamaModel(origin:string,model:string,signal?:AbortSignal):Promise<{model:string;digest:string}>;
export function ollamaEmbeddings(origin:string,model:string,texts:string[],signal?:AbortSignal):Promise<number[][]>;
export type AgentTool = {name:string;description:string;parameters:Record<string,unknown>};
export const agentTools:AgentTool[];
export function validateTool(name:string,args:unknown):{valid:boolean;code?:string};
export function compileProposal(base:Snapshot,ops:unknown,catalog:ServiceCatalog,allocate?:()=>string):{valid:boolean;candidate?:Snapshot;validation?:ReturnType<typeof validateGraph>;idMap?:Record<string,string>;hashes?:ReturnType<typeof snapshotHashes>;issues?:unknown[]};
export const toolOutputSchemas:Record<string,unknown>;
export function validateToolOutput(name:string,result:unknown):boolean;

export function conflictingClaims(chunks:KnowledgeChunk[]):{factKey:string;scope:string;sourceIds:string[]}[];
