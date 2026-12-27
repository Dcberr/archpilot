import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { blankSnapshot, validateGraph } from './index.mjs';

const example = name => JSON.parse(readFileSync(new URL('../../tests/fixtures/' + name + '.json', import.meta.url)));
const q = (value, unit) => ({ value, unit, provenance: value === null ? 'unknown' : 'user' });
const derived = (unit, formulaId, inputs, multiplier = '1') => ({
  ...q('1', unit), provenance: 'derived', derivation: { formulaId, inputs, ...(multiplier === null ? {} : { multiplier }) },
});
const resource = (id, resourceType, config = {}, placement) => ({
  id, label: id, kind: 'resource', resourceType: 'AWS::' + resourceType,
  region: resourceType.startsWith('CloudFront::') ? null : 'us-east-1', config, ...(placement ? { placement } : {}),
});
const edge = (id, sourceId, targetId, type) => ({ id, sourceId, targetId, type, direction: 'forward' });

function assertIssue(graph, code, path, severity = 'error') {
  const result = validateGraph(graph);
  assert.ok(result.issues.some(issue => issue.code === code && issue.path === path && issue.severity === severity),
    JSON.stringify(result.issues));
  if (severity === 'error') assert.equal(result.valid, false);
  return result;
}

const configCases = [
  ['VPC', 'EC2::NatGateway', { Count: 1, ConnectivityType: 'private' }, 'Count', 0],
  ['EC2', 'EC2::Instance', { InstanceType: 't3.micro', Count: 1, OperatingSystem: 'Linux', PublicIpv4Count: 0 }, 'OperatingSystem', 'Windows'],
  ['EBS', 'EC2::Volume', { VolumeType: 'gp3', Size: 1, Iops: 3000, Throughput: 125, Count: 1 }, 'Iops', 3001],
  ['ALB', 'ElasticLoadBalancingV2::LoadBalancer', { Type: 'application', Scheme: 'internal', Count: 1 }, 'Type', 'network'],
  ['S3', 'S3::Bucket', { StorageClass: 'STANDARD', PublicAccessBlock: { BlockPublicAcls: false } }, 'PublicAccessBlock', { BlockPublicAcls: 'false' }],
  ['CloudFront', 'CloudFront::Distribution', { ViewerGeography: 'sample-asia-pacific' }, 'ViewerGeography', ['US', 'EU']],
  ['API Gateway', 'ApiGatewayV2::Api', { ProtocolType: 'HTTP' }, 'ProtocolType', 'WEBSOCKET'],
  ['Lambda', 'Lambda::Function', { MemorySize: 10240, Architectures: ['x86_64'], ConcurrentLimit: 0 }, 'MemorySize', 10241],
  ['RDS', 'RDS::DBInstance', { Engine: 'postgres', BackupRetentionPeriod: 0, Port: 5432, MultiAZ: false }, 'BackupRetentionPeriod', 36],
  ['DynamoDB', 'DynamoDB::Table', { BillingMode: 'PAY_PER_REQUEST', TableClass: 'STANDARD' }, 'BillingMode', 'PROVISIONED'],
  ['SQS', 'SQS::Queue', { FifoQueue: false }, 'FifoQueue', true],
  ['SNS', 'SNS::Topic', { FifoTopic: false, DeliveryType: 'sqs' }, 'DeliveryType', 'email'],
];

for (const [family, type, config, key, invalid] of configCases) {
  test(family + ' accepts a curated config and rejects a conflicting value', () => {
    const graph = blankSnapshot('us-east-1');
    graph.nodes.push(resource('node', type, { ...config }));
    assert.equal(validateGraph(graph).valid, true);
    graph.nodes[0].config[key] = invalid;
    assertIssue(graph, 'CONFIG_TYPE_OR_RANGE', '/nodes/0/config/' + key);
  });
}

test('missing and null configuration preserve draft, unknown keys report escaped path', () => {
  const graph = blankSnapshot('us-east-1');
  graph.nodes.push(resource('handler', 'Lambda::Function', { MemorySize: null }));
  assert.equal(assertIssue(graph, 'REQUIRED_FIELD_MISSING', '/nodes/0/config/MemorySize', 'warning').valid, true);
  graph.nodes[0].config['unsupported/~field'] = 1;
  assertIssue(graph, 'CONFIG_FIELD_UNKNOWN', '/nodes/0/config/unsupported~1~0field');
});

function routeGraph() {
  const graph = example('three-tier-web');
  graph.nodes.push(
    { ...resource('igw', 'EC2::InternetGateway'), region: graph.region },
    { ...resource('nat', 'EC2::NatGateway', { ConnectivityType: 'public', Count: 1 }, { subnetIds: ['public-a'] }), region: graph.region },
  );
  graph.edges.push(edge('igw-vpc', 'igw', 'vpc', 'vpcAttachment'));
  const publicSubnet = graph.groups.find(group => group.id === 'public-a');
  const privateSubnet = graph.groups.find(group => group.id === 'private-a');
  publicSubnet.config.RoutesState = privateSubnet.config.RoutesState = 'known';
  publicSubnet.config.Routes = [{ destinationCidr: '0.0.0.0/0', targetType: 'internetGateway', targetId: 'igw' }];
  privateSubnet.config.Routes = [{ destinationCidr: '0.0.0.0/0', targetType: 'natGateway', targetId: 'nat' }];
  return graph;
}

test('valid local, IGW and NAT route intents, known empty and unknown stay distinct', () => {
  const graph = routeGraph();
  graph.groups[3].config.Routes.push({ destinationCidr: '10.0.0.0/16', targetType: 'local' });
  assert.equal(validateGraph(graph).valid, true);
  graph.groups[3].config.Routes = [];
  assert.equal(validateGraph(graph).issues.some(issue => issue.path === '/groups/3/config/Routes'), false);
  graph.groups[3].config.RoutesState = 'unknown';
  assert.equal(assertIssue(graph, 'NETWORK_EVIDENCE_MISSING', '/groups/3/config/Routes', 'warning').valid, true);
});

test('wrong gateway type, dangling gateway and foreign-VPC IGW route reject the draft', () => {
  const graph = routeGraph();
  const route = graph.groups[3].config.Routes[0];
  route.targetId = 'nat';
  assertIssue(graph, 'ROUTE_TARGET_MISMATCH', '/groups/3/config/Routes/0/targetId');
  route.targetId = 'missing';
  assertIssue(graph, 'ROUTE_TARGET_MISMATCH', '/groups/3/config/Routes/0/targetId');
  route.targetId = 'igw';
  graph.groups.push({ ...graph.groups[0], id: 'other-vpc' });
  graph.edges.at(-1).targetId = 'other-vpc';
  assertIssue(graph, 'ROUTE_TARGET_MISMATCH', '/groups/3/config/Routes/0/targetId');
});

test('foreign-VPC NAT route and duplicate IGW attachment are rejected', () => {
  const graph = routeGraph();
  const az = graph.groups.find(group => group.id === 'az-a');
  graph.groups.push({ ...graph.groups[0], id: 'other-vpc' }, { ...az, id: 'foreign-az', parentId: 'other-vpc' });
  graph.nodes.at(-1).placement = { vpcId: 'other-vpc', azId: 'foreign-az' };
  assertIssue(graph, 'ROUTE_TARGET_MISMATCH', '/groups/4/config/Routes/0/targetId');
  graph.edges.push(edge('double-igw', 'igw', 'other-vpc', 'vpcAttachment'));
  assertIssue(graph, 'ATTACHMENT_CARDINALITY', '/edges/' + (graph.edges.length - 1));
});

test('route destinations require canonical IPv4, unique destination and valid local target', () => {
  const graph = routeGraph();
  graph.groups[3].config.Routes.push(
    { destinationCidr: '0.0.0.0/0', targetType: 'local', targetId: 'igw' },
    { destinationCidr: '10.0.0.1/24', targetType: 'local' },
  );
  assertIssue(graph, 'ROUTE_DESTINATION_DUPLICATE', '/groups/3/config/Routes/1/destinationCidr');
  assertIssue(graph, 'ROUTE_TARGET_MISMATCH', '/groups/3/config/Routes/1/targetId');
  assertIssue(graph, 'ROUTE_DESTINATION_INVALID', '/groups/3/config/Routes/2/destinationCidr');
});

test('unattached IGW is incomplete; invalid ingress ports and cross-VPC SG are errors', () => {
  const graph = routeGraph();
  graph.edges.pop();
  assert.equal(assertIssue(graph, 'NETWORK_EVIDENCE_MISSING', '/groups/3/config/Routes/0/targetId', 'warning').valid, true);
  const sg = graph.nodes.find(node => node.id === 'app-sg');
  const path = '/nodes/' + graph.nodes.indexOf(sg) + '/config/IngressRules/0';
  sg.config.IngressRules[0].toPort = 21;
  assertIssue(graph, 'CONFIG_TYPE_OR_RANGE', path + '/fromPort');
  sg.config.IngressRules[0] = { protocol: 'all', fromPort: null, toPort: null, sourceType: 'cidr', source: '::/0' };
  assert.equal(validateGraph(graph).valid, true);
  graph.groups.push({ ...graph.groups[0], id: 'other-vpc' });
  graph.nodes.push({ ...resource('foreign-sg', 'EC2::SecurityGroup', {}, { vpcId: 'other-vpc' }), region: graph.region });
  sg.config.IngressRules[0] = { protocol: 'all', fromPort: null, toPort: null, sourceType: 'securityGroup', source: 'foreign-sg' };
  assertIssue(graph, 'PLACEMENT_MISMATCH', path + '/source');
});

test('SNS delivery endpoint and EBS zone/count/attachment must agree with topology', () => {
  const graph = routeGraph();
  graph.nodes.push(
    { ...resource('topic', 'SNS::Topic', { DeliveryType: 'lambda' }), region: graph.region },
    { ...resource('queue', 'SQS::Queue'), region: graph.region },
  );
  graph.edges.push(edge('delivery', 'topic', 'queue', 'delivers'));
  assertIssue(graph, 'RELATION_NOT_SUPPORTED', '/edges/' + (graph.edges.length - 1) + '/targetId');
  graph.nodes.find(node => node.id === 'app-a').config.Count = 2;
  graph.edges.push(edge('foreign-volume', 'app-b', 'volume-a', 'attaches'));
  assertIssue(graph, 'ATTACHMENT_CARDINALITY', '/edges/1');
  assertIssue(graph, 'ATTACHMENT_ZONE_MISMATCH', '/edges/' + (graph.edges.length - 1));
});

test('workload enforces resource and root scopes, expected units, exact range, zero and unknown', () => {
  const graph = example('serverless-web-api');
  const handler = graph.nodes.find(node => node.id === 'handler');
  const at = '/nodes/' + graph.nodes.indexOf(handler) + '/usageOverrides';
  handler.usageOverrides.invocations = q('0', 'count/month');
  handler.usageOverrides.averageDuration = q(null, 'ms');
  assert.equal(assertIssue(graph, 'USAGE_INPUT_UNKNOWN', at + '/averageDuration', 'warning').valid, true);
  handler.usageOverrides.averageDuration.unit = 'hour/month';
  graph.workload.invocations = q('1', 'count/month');
  graph.constraints.availabilityTarget = q('100.00000000000000000001', 'percent');
  assertIssue(graph, 'USAGE_UNIT_INVALID', at + '/averageDuration/unit');
  assertIssue(graph, 'USAGE_KEY_UNKNOWN', '/workload/invocations');
  assertIssue(graph, 'USAGE_UNIT_INVALID', '/constraints/availabilityTarget/value');
});

test('derivation checks units, formulas, references and cycles without evaluating quantities', () => {
  const graph = example('serverless-web-api');
  const api = graph.nodes.find(node => node.id === 'api');
  const path = '/nodes/' + graph.nodes.indexOf(api) + '/usageOverrides';
  api.usageOverrides = { requests: derived('count/month', 'multiply', ['workload.monthlyApplicationRequests']) };
  assert.equal(validateGraph(graph).valid, true);
  delete graph.workload.monthlyApplicationRequests;
  assert.equal(assertIssue(graph, 'USAGE_INPUT_UNKNOWN', path + '/requests', 'warning').valid, true);
  api.usageOverrides.requests.derivation.inputs = ['nodes.missing.usageOverrides.requests'];
  assertIssue(graph, 'USAGE_REFERENCE_INVALID', path + '/requests/derivation/inputs/0');
  api.usageOverrides.requests = derived('count/month', 'divide', ['workload.monthlyApplicationRequests'], '0.0');
  assertIssue(graph, 'USAGE_FORMULA_INVALID', path + '/requests/derivation');
  api.usageOverrides.requests = derived('count/month', 'multiply', ['workload.operatingHours']);
  assertIssue(graph, 'USAGE_FORMULA_INVALID', path + '/requests/derivation');
  api.usageOverrides.requests = derived('count/month', 'eval', ['workload.monthlyApplicationRequests']);
  assertIssue(graph, 'USAGE_FORMULA_INVALID', path + '/requests/derivation');
  api.usageOverrides.requests = derived('count/month', 'multiply', ['nodes.handler.usageOverrides.invocations']);
  graph.nodes.find(node => node.id === 'handler').usageOverrides.invocations =
    derived('count/month', 'multiply', ['nodes.api.usageOverrides.requests']);
  assertIssue(graph, 'USAGE_DERIVATION_CYCLE', path + '/requests/derivation');
});

test('traffic billing legs validate units/payer and flag duplicate meter as partial', () => {
  const graph = routeGraph();
  graph.nodes.at(-1).usageOverrides = { processedData: q('10', 'GB/month') };
  graph.edges[0].billingLegs = [
    { id: 'nat-leg', payerResourceId: 'nat', chargeType: 'natProcessing', direction: 'forward', usage: q('1', 'GB/month') },
  ];
  assert.equal(assertIssue(graph, 'BILLING_METER_AMBIGUOUS', '/edges/0/billingLegs/0', 'warning').valid, true);
  graph.edges[0].billingLegs[0].usage.unit = 'GB-month';
  graph.edges[0].billingLegs[0].payerResourceId = 'igw';
  assertIssue(graph, 'USAGE_UNIT_INVALID', '/edges/0/billingLegs/0/usage/unit');
  assertIssue(graph, 'BILLING_LEG_INVALID', '/edges/0/billingLegs/0/payerResourceId');
});

test('existing stress fixture remains valid with the curated catalog', () => {
  assert.equal(validateGraph(example('stress-100')).valid, true);
});

test('explicit chunk and allocation formulas respect units, bounds and transitive unknowns', () => {
  const graph = example('serverless-web-api');
  const apiIndex = graph.nodes.findIndex(node => node.id === 'api');
  const api = graph.nodes[apiIndex];
  const handler = graph.nodes.find(node => node.id === 'handler');
  const path = '/nodes/' + apiIndex + '/usageOverrides';
  api.usageOverrides = {
    requests: derived('count/month', 'sum', ['workload.monthlyApplicationRequests', 'nodes.handler.usageOverrides.invocations'], null),
    averagePayload: q(null, 'KB/request'),
    billableRequestUnits: derived('request-unit/month', 'ceilChunks', ['nodes.api.usageOverrides.requests', 'nodes.api.usageOverrides.averagePayload'], '512'),
  };
  handler.usageOverrides.billableRequestUnits = derived('request-unit/month', 'proportionalAllocation', ['nodes.api.usageOverrides.billableRequestUnits'], '0.25');
  const result = assertIssue(graph, 'USAGE_INPUT_UNKNOWN', path + '/billableRequestUnits', 'warning');
  assert.equal(result.valid, true);
  assert.ok(result.issues.some(issue => issue.code === 'USAGE_INPUT_UNKNOWN' && issue.entityId === 'handler'));
  handler.usageOverrides.billableRequestUnits.derivation.multiplier = '1.00000000000000000001';
  assert.equal(validateGraph(graph).valid, false);
});

test('gaps in published options create readiness warnings without blocking design', () => {
  const graph = blankSnapshot('us-east-1');
  graph.nodes.push(resource('db', 'RDS::DBInstance', { DBInstanceClass: 'db.t4g.micro' }));
  assert.equal(assertIssue(graph, 'CATALOG_OPTION_UNVERIFIED', '/nodes/0/config/DBInstanceClass', 'warning').valid, true);
});


test('RDS PostgreSQL port and gp2/gp3 storage honor their AWS bounds', () => {
  const graph = blankSnapshot('us-east-1');
  graph.nodes.push(resource('db', 'RDS::DBInstance', {
    Engine: 'postgres', StorageType: 'gp2', AllocatedStorage: 20, Port: 1150,
  }));
  assert.equal(validateGraph(graph).valid, true);
  graph.nodes[0].config.Port = 1149;
  graph.nodes[0].config.AllocatedStorage = 19;
  assertIssue(graph, 'CONFIG_TYPE_OR_RANGE', '/nodes/0/config/Port');
  assertIssue(graph, 'CONFIG_TYPE_OR_RANGE', '/nodes/0/config/AllocatedStorage');
});
