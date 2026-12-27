import { readFileSync } from 'node:fs';
import { regions } from './service-catalog.mjs';

const specifications = [
  ['T-01', 'Static Website', 'static-website', 'User → CloudFront → private S3 origin', ['Single viewer geography', 'Sample storage and request counts']],
  ['T-02', 'Serverless Web API', 'serverless-web-api', 'User → HTTP API → Lambda → DynamoDB', ['Sample monthly requests and duration', 'Billable HTTP request units require confirmation']],
  ['T-03', 'Three-tier Web Application', 'three-tier-web', 'ALB → EC2 with EBS → PostgreSQL', ['Two logical AZs', 'Sample hours and capacity; network routes remain unknown']],
].map(([id, name, file, flow, assumptions]) => ({
  id, name, version: '1', flow, assumptions, regions, source: 'ArchPilot MVP template',
  snapshot: JSON.parse(readFileSync(new URL('./data/' + file + '.json', import.meta.url), 'utf8')),
}));

const staticV2 = structuredClone(specifications[0]);
staticV2.version = '2';
staticV2.snapshot.nodes.find(node => node.resourceType === 'AWS::CloudFront::Distribution').config.ViewerGeography = 'Asia Pacific';
staticV2.assumptions = ['Asia Pacific viewer geography', 'Sample storage and request counts'];
const sampleUsage = (value, unit) => ({ value, unit, provenance:'sample' });
const trafficUsage = (value, unit, multiplier) => ({ value, unit, provenance:'derived',
  derivation:{ formulaId:'multiply',inputs:['workload.monthlyApplicationRequests'],multiplier } });
const staticV3 = structuredClone(staticV2);
staticV3.version = '3';
staticV3.snapshot.workload.monthlyApplicationRequests = sampleUsage('100000','count/month');
const cdn = staticV3.snapshot.nodes.find(node=>node.id==='cdn');
cdn.usageOverrides.httpsRequests = trafficUsage('100000','count/month','1');
cdn.usageOverrides.httpRequests = sampleUsage('0','count/month');
staticV3.snapshot.nodes.find(node=>node.id==='bucket').usageOverrides.getRequests = trafficUsage('20000','count/month','0.2');
staticV3.assumptions = [...staticV2.assumptions,'One HTTPS request per application request; 20% origin GET; transfer and storage fixed in scenarios'];
const serverlessV2 = structuredClone(specifications[1]);
serverlessV2.version = '2';
const httpApi = serverlessV2.snapshot.nodes.find(node=>node.id==='api');
httpApi.usageOverrides = { billableRequestUnits:trafficUsage('1000000','request-unit/month','1') };
const handler = serverlessV2.snapshot.nodes.find(node=>node.id==='handler');
handler.usageOverrides.invocations = trafficUsage('1000000','count/month','1');
handler.usageOverrides.billableRequestUnits = trafficUsage('1000000','request-unit/month','1');
const table = serverlessV2.snapshot.nodes.find(node=>node.id==='table');
table.config.TableClass = 'STANDARD';
table.usageOverrides.readUnits = trafficUsage('1000000','request-unit/month','1');
table.usageOverrides.writeUnits = trafficUsage('500000','request-unit/month','0.5');
serverlessV2.assumptions = ['One HTTP billable unit and Lambda invocation/request unit per application request','One read unit and 0.5 write units per application request; storage fixed','API transfer remains unknown'];
const versions = [...specifications, staticV2, staticV3, serverlessV2];

export function listTemplates() {
  return structuredClone([staticV3, serverlessV2, specifications[2]]);
}
export function templateCopy(id, version, region) {
  const entry = versions.find(item => item.id === id && item.version === version);
  if (!entry || !regions.includes(region)) return null;
  const snapshot = structuredClone(entry.snapshot);
  snapshot.region = region;
  for (const entity of [...snapshot.groups, ...snapshot.nodes]) {
    if (entity.region) entity.region = region;
  }
  return snapshot;
}
