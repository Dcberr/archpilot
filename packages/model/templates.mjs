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
const versions = [...specifications, staticV2];

export function listTemplates() {
  return structuredClone([staticV2, ...specifications.slice(1)]);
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
