import test from 'node:test';
import assert from 'node:assert/strict';
import Decimal from 'decimal.js';
import { blankSnapshot, listTemplates, templateCopy, seedPrices, estimateFoundation, estimateScenarios, validateGraph } from './index.mjs';

const q = (value, unit) => ({ value, unit, provenance:'sample' });
const h = value => q(value,'hour/month');
const gb = value => q(value,'GB/month');
const storage = value => q(value,'GB-month');
const req = value => q(value,'count/month');
const units = value => q(value,'request-unit/month');
const profiles = [
  ['VPC NAT','AWS::EC2::NatGateway',{Count:1,ConnectivityType:'public'},{operatingHours:h('730'),processedData:gb('100'),publicIpv4Hours:h('730')},'41'],
  ['EC2','AWS::EC2::Instance',{Count:2,InstanceType:'t3.micro',OperatingSystem:'Linux',PublicIpv4Count:0},{operatingHours:h('730')},'15.184'],
  ['EBS','AWS::EC2::Volume',{Count:2,VolumeType:'gp3',Size:50,Iops:3500,Throughput:150},{provisionedHours:h('730')},'15'],
  ['ALB','AWS::ElasticLoadBalancingV2::LoadBalancer',{Count:1,Type:'application',Scheme:'internal'},{operatingHours:h('730'),lcuHours:q('120','LCU-hour/month')},'17.385'],
  ['S3','AWS::S3::Bucket',{StorageClass:'STANDARD'},{storage:storage('100'),getRequests:req('100000'),putRequests:req('10000')},'2.39'],
  ['CloudFront','AWS::CloudFront::Distribution',{ViewerGeography:'United States'},{dataOut:gb('100'),httpsRequests:req('100000'),httpRequests:req('0')},'8.6'],
  ['API Gateway','AWS::ApiGatewayV2::Api',{ProtocolType:'HTTP'},{billableRequestUnits:units('1000000'),dataOut:gb('100')},'10'],
  ['Lambda','AWS::Lambda::Function',{Architectures:['x86_64'],MemorySize:512},{invocations:req('1000000'),averageDuration:q('100','ms'),billableRequestUnits:units('1000000')},'1.033335'],
  ['RDS','AWS::RDS::DBInstance',{Count:1,Engine:'postgres',DBInstanceClass:'db.t4g.micro',MultiAZ:true,StorageType:'gp3',AllocatedStorage:20},{operatingHours:h('730'),provisionedHours:h('730'),backupStorage:storage('10')},'28.91'],
  ['DynamoDB','AWS::DynamoDB::Table',{BillingMode:'PAY_PER_REQUEST',TableClass:'STANDARD'},{readUnits:units('1000000'),writeUnits:units('1000000'),storage:storage('10')},'3.25'],
  ['SQS','AWS::SQS::Queue',{FifoQueue:false},{requestUnits:units('1000000')},'0.4'],
  ['SNS','AWS::SNS::Topic',{FifoTopic:false,DeliveryType:'sqs'},{publishUnits:units('1000000'),deliveryUnits:units('2000000')},'0.5'],
];
for (const [name,resourceType,config,usageOverrides,expected] of profiles) {
  test(`${name} captured rate fixture (US East) and regional coverage`, () => {
    const graph = blankSnapshot('us-east-1');
    graph.nodes = [{id:'test',kind:'resource',resourceType,config,usageOverrides}];
    const result = estimateFoundation(graph,seedPrices);
    assert.equal(result.status,'complete',JSON.stringify(result.missing));
    assert.equal(result.knownMonthlySubtotal,expected);
    assert.equal(result.annualProjection,new Decimal(expected).times(12).toFixed());
    assert.equal(result.byResource.test,expected);
    graph.region = 'ap-southeast-1';
    const singapore = estimateFoundation(graph,seedPrices);
    assert.equal(singapore.status,'complete',JSON.stringify(singapore.missing));
    assert.ok(singapore.items.every(item => item.source.includes('pricing.us-east-1.amazonaws.com')));
  });
}

for (const entry of listTemplates()) for (const region of ['us-east-1','ap-southeast-1']) {
  test(`${entry.id} ${region} baseline, 2x, 5x scenario matrix`, () => {
    const graph = templateCopy(entry.id,entry.version,region);
    const before = JSON.stringify(graph);
    assert.equal(validateGraph(graph).valid,true);
    const result = estimateScenarios(graph,seedPrices);
    assert.deepEqual(result.map(item => item.trafficMultiplier),['1','2','5']);
    for (const estimate of result) {
      const sum = estimate.items.reduce((total,item) => total.plus(item.subtotal),new Decimal(0));
      assert.ok(sum.eq(estimate.knownMonthlySubtotal));
      assert.equal(estimate.items.length + estimate.missing.length, new Set([...estimate.items,...estimate.missing].map(item => item.id)).size);
      assert.ok(estimate.items.every(item => typeof item.sku === 'string' && item.tiers.length));
      assert.ok(estimate.missing.every(item => item.reason));
    }
    assert.equal(JSON.stringify(graph),before);
  });
}

test('derived traffic recomputes once; explicit and provisioned usage remain fixed', () => {
  const graph = templateCopy('T-02','1','us-east-1');
  const node = graph.nodes.find(item => item.id === 'handler');
  node.usageOverrides.invocations = { ...req('1000000'), provenance:'derived',derivation:{formulaId:'multiply',inputs:['workload.monthlyApplicationRequests'],multiplier:'1'} };
  node.usageOverrides.billableRequestUnits = { ...units('1000000'), provenance:'derived',derivation:{formulaId:'multiply',inputs:['nodes.handler.usageOverrides.invocations'],multiplier:'1'} };
  const result = estimateScenarios(graph,seedPrices);
  assert.deepEqual(result.map(item => item.items.find(meter => meter.meter === 'lambda.requests').quantity),['1000000','2000000','5000000']);
  assert.deepEqual(result.map(item => item.items.find(meter => meter.meter === 'lambda.compute').quantity),['50000','100000','250000']);
});

test('unknown data and unknown configurations never become zero cost', () => {
  const graph = blankSnapshot('us-east-1');
  graph.nodes = [{id:'api',kind:'resource',resourceType:'AWS::ApiGatewayV2::Api',config:{ProtocolType:'HTTP'},usageOverrides:{billableRequestUnits:units('0')}}];
  const result = estimateFoundation(graph,seedPrices);
  assert.equal(result.items.find(item=>item.meter==='apigw.http-requests').subtotal,'0');
  assert.ok(result.missing.some(item=>item.meter==='network.internet-egress'));
  assert.equal(result.status,'partial');
  graph.nodes[0].config.ProtocolType='WS';
  assert.ok(estimateFoundation(graph,seedPrices).missing.some(item=>item.meter==='apigw.http-requests'));
});


test('declared network legs charge distinct meters and suppress duplicated direction/payer', () => {
  const graph = blankSnapshot('us-east-1');
  graph.nodes = [{id:'nat',kind:'resource',resourceType:'AWS::EC2::NatGateway',config:{Count:1,ConnectivityType:'private'},usageOverrides:{operatingHours:h('1')}}];
  graph.edges = [{id:'edge',sourceId:'source',targetId:'target',direction:'forward',billingLegs:[
    {id:'nat-leg',payerResourceId:'nat',chargeType:'natProcessing',direction:'forward',usage:gb('100')},
    {id:'egress-leg',payerResourceId:'nat',chargeType:'internetEgress',direction:'forward',usage:gb('100')},
    {id:'az-leg',payerResourceId:'nat',chargeType:'interAzTransfer',direction:'forward',usage:gb('100')},
    {id:'service-leg',payerResourceId:'nat',chargeType:'serviceTransfer',direction:'forward',usage:gb('100')},
  ]}];
  const result = estimateFoundation(graph,seedPrices);
  assert.equal(result.knownMonthlySubtotal,'14.545');
  assert.equal(result.missing[0].meter,'network.service-transfer');
  graph.edges[0].billingLegs.push({...graph.edges[0].billingLegs[0],id:'duplicate'});
  const duplicate = estimateFoundation(graph,seedPrices);
  assert.ok(duplicate.missing.some(item => item.meter==='vpc.nat-data' && item.reason==='BILLING_METER_AMBIGUOUS'));
  assert.equal(duplicate.items.some(item=>item.meter==='vpc.nat-data'),false);
});

test('empty graph is unavailable, confirmed zero is a modeled result', () => {
  assert.equal(estimateFoundation(blankSnapshot('us-east-1'),seedPrices).status,'unavailable');
  const graph = blankSnapshot('us-east-1');
  graph.nodes = [{id:'queue',kind:'resource',resourceType:'AWS::SQS::Queue',config:{FifoQueue:false},usageOverrides:{requestUnits:units('0')}}];
  const result = estimateFoundation(graph,seedPrices);
  assert.equal(result.status,'complete');
  assert.equal(result.knownMonthlySubtotal,'0');
});
