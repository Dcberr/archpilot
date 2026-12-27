import Decimal from 'decimal.js';
import { resolveUsagePlan } from './resolve-usage.mjs';
import { serviceCatalog } from './service-catalog.mjs';

const D = Decimal.clone({ precision: 100, rounding: Decimal.ROUND_HALF_EVEN });
const D0 = new D(0);
const product = (...values) => values.some(value => value === null) ? null : values.reduce((total, value) => total.times(value), new D(1));
const number = value => value == null ? null : new D(value);
const chargeMeters = {
  natProcessing: 'vpc.nat-data', cloudFrontDelivery: 'cloudfront.viewer-data-out',
  internetEgress: 'network.internet-egress', interAzTransfer: 'network.inter-az', serviceTransfer: 'network.service-transfer',
};
const aggregateLegs = new Set(['vpc.nat-data', 'cloudfront.viewer-data-out', 'network.internet-egress']);

export function planMeters(snapshot, monthHours = '730', trafficMultiplier = '1') {
  const {resources, legs} = resolveUsagePlan(snapshot, trafficMultiplier);
  const plans = [];
  const byId = new Map(snapshot.nodes.map(node => [node.id, node]));
  const billedLegs = new Map();
  const duplicates = new Set();
  for (const edge of snapshot.edges) {
    for (const leg of edge.billingLegs ?? []) {
      const meter = chargeMeters[leg.chargeType];
      const endpoints = leg.direction === 'reverse' ? [edge.targetId, edge.sourceId] : [edge.sourceId, edge.targetId];
      const key = JSON.stringify([...endpoints, leg.payerResourceId, leg.chargeType]);
      if (billedLegs.has(key)) { duplicates.add(key); }
      else billedLegs.set(key, { edge, leg, meter });
    }
  }
  const legOwners = new Set([...billedLegs.values()].map(({leg,meter}) => JSON.stringify([leg.payerResourceId,meter])));
  const directOwners = new Set();
  const add = (node, meter, quantity, details = {}) => {
    const plan = { id: details.billingLegId ? 'leg:' + details.billingLegId : 'resource:' + node.id + ':' + meter,
      resourceId: node.id, meter, quantity: quantity?.toFixed() ?? null, config: node.config ?? {}, ...details };
    if (!details.billingLegId && aggregateLegs.has(meter)) {
      const owner = JSON.stringify([node.id,meter]);
      if (legOwners.has(owner)) {
        if (!details.explicit) return;
        plan.reason = 'BILLING_METER_AMBIGUOUS';
        directOwners.add(owner);
      }
    }
    plans.push(plan);
  };
  for (const node of snapshot.nodes.filter(item => item.kind === 'resource')) {
    const c = node.config;
    const usage = resources[node.id];
    const val = key => number(usage[key]?.value);
    const count = number(c.Count);
    const overrides = node.usageOverrides ?? {};
    const explicit = key => Object.hasOwn(overrides,key);
    const hours = val('operatingHours');
    const duration = hours !== null && hours.lte(monthHours) ? hours : null;
    const provisionedHours = val('provisionedHours');
    const fraction = provisionedHours !== null && provisionedHours.lte(monthHours) ? provisionedHours.div(monthHours) : null;
    switch (node.resourceType) {
      case 'AWS::EC2::Instance':
        add(node,'ec2.compute-hours',product(count,duration));
        add(node,'vpc.public-ipv4',explicit('publicIpv4Hours') ? val('publicIpv4Hours') : product(number(c.PublicIpv4Count),duration));
        break;
      case 'AWS::EC2::Volume': {
        add(node,'ebs.gp3-storage',explicit('storage') ? val('storage') : product(count,number(c.Size),fraction));
        const iops = explicit('additionalIops') ? val('additionalIops') : c.Iops == null ? null : D.max(D0,new D(c.Iops).minus(3000));
        const throughput = explicit('additionalThroughput') ? val('additionalThroughput') : c.Throughput == null ? null : D.max(D0,new D(c.Throughput).minus(125));
        add(node,'ebs.gp3-iops',product(count,fraction,iops));
        add(node,'ebs.gp3-throughput',product(count,fraction,throughput)?.div(1024) ?? null);
        break;
      }
      case 'AWS::EC2::NatGateway':
        add(node,'vpc.nat-hours',product(count,duration));
        add(node,'vpc.public-ipv4',explicit('publicIpv4Hours') ? val('publicIpv4Hours') : c.ConnectivityType === 'private' ? D0 : null);
        add(node,'vpc.nat-data',val('processedData'),{explicit:explicit('processedData')});
        break;
      case 'AWS::ElasticLoadBalancingV2::LoadBalancer':
        add(node,'alb.hours',product(count,duration));
        add(node,'alb.lcu',trafficMultiplier !== '1' && usage.lcuHours?.resolution !== 'derived' ? null : val('lcuHours'));
        add(node,'vpc.public-ipv4',explicit('publicIpv4Hours') ? val('publicIpv4Hours') : c.Scheme === 'internal' ? D0 : null);
        break;
      case 'AWS::S3::Bucket':
        add(node,'s3.standard-storage',val('storage')); add(node,'s3.get',val('getRequests')); add(node,'s3.put',val('putRequests')); break;
      case 'AWS::CloudFront::Distribution':
        add(node,'cloudfront.viewer-data-out',val('dataOut'),{explicit:explicit('dataOut')});
        add(node,'cloudfront.http-requests',val('httpRequests')); add(node,'cloudfront.https-requests',val('httpsRequests')); break;
      case 'AWS::ApiGatewayV2::Api':
        add(node,'apigw.http-requests',val('billableRequestUnits'));
        add(node,'network.internet-egress',val('dataOut'),{explicit:explicit('dataOut')}); break;
      case 'AWS::Lambda::Function':
        add(node,'lambda.requests',val('billableRequestUnits'));
        add(node,'lambda.compute',product(val('invocations'),val('averageDuration'),number(c.MemorySize))?.div(1024).div(1000) ?? null); break;
      case 'AWS::RDS::DBInstance':
        add(node,'rds.postgres-instance',product(count,duration));
        add(node,'rds.storage',explicit('storage') ? val('storage') : product(count,number(c.AllocatedStorage),fraction));
        add(node,'rds.backup',val('backupStorage')); break;
      case 'AWS::DynamoDB::Table':
        add(node,'dynamodb.read',val('readUnits')); add(node,'dynamodb.write',val('writeUnits')); add(node,'dynamodb.storage',val('storage')); break;
      case 'AWS::SQS::Queue': add(node,'sqs.standard-requests',val('requestUnits')); break;
      case 'AWS::SNS::Topic': add(node,'sns.standard-publish',val('publishUnits')); add(node,'sns.delivery',val('deliveryUnits')); break;
      default: {
        const definition = serviceCatalog.resources.find(item => item.type === node.resourceType);
        for (const meter of definition?.pricingDimensions ?? []) add(node,meter,null);
      }
    }
  }
  for (const [key, {edge, leg, meter}] of billedLegs) {
    const node = byId.get(leg.payerResourceId);
    if (!node) continue;
    const owner = JSON.stringify([node.id,meter]);
    const ambiguous = duplicates.has(key) || directOwners.has(owner);
    add(node,meter,number(legs[leg.id]?.value),{ edgeId:edge.id, billingLegId:leg.id,
      ...(ambiguous ? {reason:'BILLING_METER_AMBIGUOUS'} : {}) });
  }
  return plans;
}
