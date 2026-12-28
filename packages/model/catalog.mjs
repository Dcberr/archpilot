export const ec2 = 'AWS::EC2::';
export const api = 'AWS::ApiGatewayV2::Api';
export const lambda = 'AWS::Lambda::Function';
export const queue = 'AWS::SQS::Queue';
export const topic = 'AWS::SNS::Topic';
export const s3 = 'AWS::S3::Bucket';
export const rds = 'AWS::RDS::DBInstance';
export const cloudFront = 'AWS::CloudFront::Distribution';
export const alb = 'AWS::ElasticLoadBalancingV2::LoadBalancer';
export const instance = ec2 + 'Instance';
export const volume = ec2 + 'Volume';
export const securityGroup = ec2 + 'SecurityGroup';
export const internetGateway = ec2 + 'InternetGateway';
export const natGateway = ec2 + 'NatGateway';
export const dynamo = 'AWS::DynamoDB::Table';

const field = (check, metadata) => Object.assign(check, { metadata });
const oneOf = (...options) => field(value => options.includes(value), { kind: 'enum', options });
const integer = (min, max = Number.MAX_SAFE_INTEGER) => field(
  value => Number.isSafeInteger(value) && value >= min && value <= max, { kind: 'integer', min, max },
);
const string = field(value => typeof value === 'string' && value.trim().length > 0, { kind: 'string' });
const pattern = expression => field(value => typeof value === 'string' && expression.test(value),
  { kind: 'string', pattern: expression.source });
const boolean = field(value => typeof value === 'boolean', { kind: 'boolean' });
const array = field(value => Array.isArray(value), { kind: 'json' });
const complete = oneOf('known', 'unknown');
const isObject = value => value !== null && typeof value === 'object' && !array(value);
export const owns = (value, key) => Object.hasOwn(value, key);

const count = integer(1);
const hours = 'hour/month';
const requests = 'count/month';
const units = 'request-unit/month';
const storage = 'GB-month';
const transfer = 'GB/month';
const accessFields = ['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'];
const publicAccessBlock = field(value => isObject(value) &&
  Object.keys(value).every(key => accessFields.includes(key) && boolean(value[key])), { kind: 'json' });

function definition(config, usage = {}, costFields = [], costUsage = [], placement = 'none') {
  return { config, usage, costFields, costUsage, placement };
}

// Sprint 2 domain definitions for example-v1. Dynamic SKU/Region options belong to published catalog releases.
export const definitions = new Map([
  [ec2 + 'VPC', definition({ CidrBlock: string, EnableDnsSupport: boolean, EnableDnsHostnames: boolean })],
  [ec2 + 'Subnet', definition({ CidrBlock: string, SubnetType: oneOf('public', 'private', 'unknown'), RoutesState: complete, Routes: array })],
  [securityGroup, definition({ IngressState: complete, IngressRules: array }, {}, [], [], 'vpc')],
  [internetGateway, definition({})],
  [natGateway, definition({ Count: count, ConnectivityType: oneOf('public', 'private') },
    { operatingHours: hours, processedData: transfer, publicIpv4Hours: hours }, ['Count', 'ConnectivityType'], ['operatingHours', 'processedData'], 'singleSubnet')],
  [instance, definition({
    InstanceType: pattern(/^[a-z][a-z0-9-]*\.[a-z0-9]+$/), Count: count, OperatingSystem: oneOf('Linux'), PublicIpv4Count: integer(0), SecurityGroupAssociationsState: complete,
  }, { operatingHours: hours, publicIpv4Hours: hours }, ['InstanceType', 'Count', 'OperatingSystem'], ['operatingHours'], 'singleSubnet')],
  [volume, definition({
    VolumeType: oneOf('gp3'), Size: integer(1, 65_536), Iops: integer(3_000, 80_000), Throughput: integer(125, 2_000), Count: count,
  }, { storage, provisionedHours: hours, additionalIops: 'IOPS', additionalThroughput: 'MB/s' },
  ['VolumeType', 'Size', 'Iops', 'Throughput', 'Count'], [], 'zone')],
  [alb, definition({ Type: oneOf('application'), Scheme: oneOf('internet-facing', 'internal'), Count: count, TargetMembershipState: complete },
    { operatingHours: hours, lcuHours: 'LCU-hour/month', publicIpv4Hours: hours }, ['Type', 'Count'], ['operatingHours', 'lcuHours'], 'twoZones')],
  [s3, definition({
    StorageClass: oneOf('STANDARD'), PublicAccessBlock: publicAccessBlock,
    PolicyExposure: oneOf('public', 'private', 'unknown'), OriginAccessMode: oneOf('privateOAC', 'public', 'unknown'),
  }, { storage, getRequests: requests, putRequests: requests }, ['StorageClass'], ['storage', 'getRequests', 'putRequests'])],
  [cloudFront, definition({ ViewerGeography: string, CachePolicyIntent: string },
    { dataOut: transfer, httpRequests: requests, httpsRequests: requests }, ['ViewerGeography'], ['dataOut', 'httpRequests', 'httpsRequests'])],
  [api, definition({ ProtocolType: oneOf('HTTP') }, {
    requests, billableRequestUnits: units, averagePayload: 'KB/request', dataOut: transfer,
  }, ['ProtocolType'])],
  [lambda, definition({
    MemorySize: integer(128, 10_240), Architectures: field(value => array(value) && value.length === 1 && value[0] === 'x86_64', { kind: 'json', fixed: ['x86_64'] }),
    ConcurrentLimit: integer(0),
  }, { invocations: requests, averageDuration: 'ms', billableRequestUnits: units, averagePayload: 'KB/request' },
  ['MemorySize', 'Architectures'], ['invocations', 'averageDuration'], 'optionalSubnets')],
  [rds, definition({
    Engine: oneOf('postgres'), DBInstanceClass: pattern(/^db\.[a-z0-9-]+\.[a-z0-9]+$/), MultiAZ: boolean, StorageType: oneOf('gp2', 'gp3'),
    AllocatedStorage: integer(20, 65_536), StorageEncrypted: boolean, PubliclyAccessible: boolean, BackupRetentionPeriod: integer(0, 35),
    Count: count, Port: integer(1150, 65_535), SecurityGroupAssociationsState: complete,
  }, { operatingHours: hours, provisionedHours: hours, storage, backupStorage: storage },
  ['Engine', 'DBInstanceClass', 'MultiAZ', 'StorageType', 'AllocatedStorage', 'Count'], ['operatingHours'], 'twoZones')],
  [dynamo, definition({ BillingMode: oneOf('PAY_PER_REQUEST'), TableClass: oneOf('STANDARD') },
    { readUnits: units, writeUnits: units, storage }, ['BillingMode'], ['readUnits', 'writeUnits', 'storage'])],
  [queue, definition({ FifoQueue: oneOf(false) }, { requestUnits: units, averagePayload: 'KB/request' }, ['FifoQueue'], ['requestUnits'])],
  [topic, definition({ FifoTopic: oneOf(false), DeliveryType: oneOf('sqs', 'lambda') },
    { publishUnits: units, deliveryUnits: units }, ['FifoTopic'], ['publishUnits'])],
]);

const regionDependent = new Map([
  [instance, 'InstanceType'],
  [rds, 'DBInstanceClass'],
  [cloudFront, 'ViewerGeography'],
]);

export function validateConfig(entity, entityPath, issue, catalogOptions = [], region) {
  const definition = definitions.get(entity.resourceType);
  if (!definition) return;
  const { config } = entity;
  const path = entityPath + '/config';
  for (const [key, value] of Object.entries(config)) {
    const fieldPath = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
    if (!owns(definition.config, key)) {
      issue('CONFIG_FIELD_UNKNOWN', fieldPath, entity.id);
    } else if (value !== null && !definition.config[key](value)) {
      issue(key === 'CidrBlock' && entity.kind === 'subnet' ? 'SUBNET_CIDR_INVALID' : 'CONFIG_TYPE_OR_RANGE', fieldPath, entity.id);
    }
  }
  for (const key of definition.costFields) {
    if (config[key] == null) issue('REQUIRED_FIELD_MISSING', path + '/' + key, entity.id, 'warning', ['cost']);
  }
  const option = regionDependent.get(entity.resourceType);
  if (option && definition.config[option](config[option]) &&
      !(entity.resourceType === instance && config[option] === 't3.micro') &&
      !catalogOptions.some(item => item.resourceType === entity.resourceType && item.field === option &&
        (item.region === region || item.region === 'global') && item.values.includes(config[option]))) {
    issue('CATALOG_OPTION_UNVERIFIED', path + '/' + option, entity.id, 'warning', ['cost']);
  }
  if (entity.resourceType === volume) {
    const { Size, Iops, Throughput } = config;
    if (integer(1, 65_536)(Size) && integer(3_000, 80_000)(Iops) && Iops > Math.max(3_000, Size * 500)) {
      issue('CONFIG_TYPE_OR_RANGE', path + '/Iops', entity.id);
    }
    if (integer(3_000, 80_000)(Iops) && integer(125, 2_000)(Throughput) && Throughput > Iops / 4) {
      issue('CONFIG_TYPE_OR_RANGE', path + '/Throughput', entity.id);
    }
  }
}

const targets = [s3, rds, dynamo];
const compute = [instance, lambda];
const pairs = ([sources, targets]) => sources.flatMap(source => targets.map(target => [source, target]));
export const relations = {
  invokes: [['user', api], ...pairs([[api, queue, topic], [lambda]])],
  reads: pairs([compute, targets]),
  writes: pairs([compute, targets]),
  publishes: pairs([compute, [queue, topic]]),
  consumes: pairs([compute, [queue]]),
  delivers: pairs([[topic], [queue, lambda]]),
  forwards: [[alb, instance]],
  origin: [[cloudFront, s3]],
  attaches: [[instance, volume]],
  securityGroupAssociation: pairs([[instance, alb, rds, lambda], [securityGroup]]),
  vpcAttachment: [[internetGateway, ec2 + 'VPC']],
};
