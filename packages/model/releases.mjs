import { readFileSync } from 'node:fs';
import { serviceCatalog } from './service-catalog.mjs';
import { createHash } from 'node:crypto';
import { validatePriceRows, additionalSelectors } from './pricing.mjs';

export const seedCatalog = JSON.parse(readFileSync(new URL('./data/catalog-source.json', import.meta.url), 'utf8'));

// The remaining UI fields are explicit ArchPilot design overlays. Validate the
// CloudFormation-backed field names against each captured provider schema.
const providerFields = {
  'AWS::EC2::VPC': ['CidrBlock','EnableDnsSupport','EnableDnsHostnames'],
  'AWS::EC2::Subnet': ['CidrBlock'],
  'AWS::EC2::SecurityGroup': ['SecurityGroupIngress'],
  'AWS::EC2::InternetGateway': ['InternetGatewayId'],
  'AWS::EC2::NatGateway': ['ConnectivityType'],
  'AWS::EC2::Instance': ['InstanceType'],
  'AWS::EC2::Volume': ['VolumeType','Size','Iops','Throughput'],
  'AWS::ElasticLoadBalancingV2::LoadBalancer': ['Type','Scheme'],
  'AWS::S3::Bucket': ['PublicAccessBlockConfiguration'],
  'AWS::CloudFront::Distribution': ['DistributionConfig'],
  'AWS::ApiGatewayV2::Api': ['ProtocolType'],
  'AWS::Lambda::Function': ['MemorySize','Architectures'],
  'AWS::RDS::DBInstance': ['Engine','DBInstanceClass','MultiAZ','StorageType','AllocatedStorage','StorageEncrypted','PubliclyAccessible','BackupRetentionPeriod','Port'],
  'AWS::DynamoDB::Table': ['BillingMode','TableClass'],
  'AWS::SQS::Queue': ['FifoQueue'],
  'AWS::SNS::Topic': ['FifoTopic'],
};

export function validateCatalogEvidence(rows) {
  const expected = serviceCatalog.regions.flatMap(region => serviceCatalog.resources.filter(resource => resource.type.startsWith('AWS::'))
    .map(resource => region + ':' + resource.type));
  if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error('Incomplete regional schema evidence');
  const keys = new Set();
  for (const row of rows) {
    const key = row.region + ':' + row.resourceType;
    if (keys.has(key) || !expected.includes(key) || !Array.isArray(row.fields) || !row.fields.length ||
        !row.fields.every(field => typeof field === 'string') ||
        !providerFields[row.resourceType]?.every(field => row.fields.includes(field)) ||
        !/^[a-f0-9]{64}$/.test(row.sourceSha256) || !/^[a-f0-9]{64}$/.test(row.providerSchemaSha256) ||
        row.source !== 'https://schema.cloudformation.' + row.region + '.amazonaws.com/CloudformationSchema.zip') {
      throw new Error('Invalid regional schema evidence: ' + key);
    }
    keys.add(key);
  }
  return rows;
}

export const seedOptions = JSON.parse(readFileSync(new URL('./data/catalog-options.json', import.meta.url), 'utf8'));

export function validateRegionalOptions(options) {
  const expected = serviceCatalog.regions.flatMap(region => ['InstanceType','DBInstanceClass'].map(field => region + ':' + field));
  const keys = new Set();
  if (!Array.isArray(options) || options.length !== 4) throw new Error('Missing regional option sets');
  for (const item of options) {
    const key = item.region + ':' + item.field;
    const ec2 = item.field === 'InstanceType';
    const service = ec2 ? 'AmazonEC2' : 'AmazonRDS';
    if (!expected.includes(key) || keys.has(key) ||
        item.resourceType !== (ec2 ? 'AWS::EC2::Instance' : 'AWS::RDS::DBInstance') ||
        !Array.isArray(item.values) || !item.values.length || new Set(item.values).size !== item.values.length ||
        !item.values.every(value => typeof value === 'string' && (ec2 ? /^[a-z0-9-]+\.[a-z0-9]+$/ : /^db\.[a-z0-9-]+\.[a-z0-9]+$/).test(value)) ||
        !/^[a-f0-9]{64}$/.test(item.sourceSha256) ||
        item.source !== 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/' + service + '/current/' + item.region + '/index.json') {
      throw new Error('Invalid option evidence: ' + key);
    }
    keys.add(key);
  }
  return options;
}

export function buildCatalogRelease(candidate) {
  const options = [...candidate.options, {
    region: 'global', resourceType: 'AWS::CloudFront::Distribution', field: 'ViewerGeography',
    values: [...new Set(candidate.prices.filter(row => row.region === 'global').map(row => row.geography))].sort(),
  }];
  const content = { definitionVersion: serviceCatalog.version, families: serviceCatalog.families,
    resources: serviceCatalog.resources, regions: serviceCatalog.regions, relations: serviceCatalog.relations,
    evidence: candidate.catalog, options };
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  }
  const digest = createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');
  return { ...content, version: serviceCatalog.version + '@' + digest };
}

export function validateCandidate(candidate) {
  validateCatalogEvidence(candidate.catalog);
  validatePriceRows(candidate.prices);
  validateRegionalOptions(candidate.options);
  for (const region of serviceCatalog.regions) {
    if (candidate.prices.filter(row => row.region === region).length !== 9 + additionalSelectors.length) throw new Error('Missing required pricing meters: ' + region);
  }
  const geographies = [...new Set(candidate.prices.filter(row => row.region === 'global').map(row => row.geography))];
  if (!geographies.length || geographies.some(geo => candidate.prices.filter(row => row.geography === geo && row.region === 'global').length !== 3)) throw new Error('Incomplete CloudFront geography groups');
  return candidate;
}
