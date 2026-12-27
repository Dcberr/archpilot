import Decimal from 'decimal.js';
import { readFileSync } from 'node:fs';
import { planMeters } from './meter-plan.mjs';

const D = Decimal.clone({ precision: 100, rounding: Decimal.ROUND_HALF_EVEN });
const D0 = new D(0);
export const seedPrices = JSON.parse(readFileSync(new URL('./data/pricing-seed.json', import.meta.url), 'utf8'));
const decimal = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value);
const expectedUnits = {
  'ec2.compute-hours': ['Hrs'], 'ebs.gp3-storage': ['GB-Mo'], 'ebs.gp3-iops': ['IOPS-Mo'],
  'ebs.gp3-throughput': ['GiBps-mo'], 'lambda.requests': ['Request', 'Requests'],
  'lambda.compute': ['Lambda-GB-Second'], 's3.standard-storage': ['GB-Mo'], 's3.get': ['Request', 'Requests'], 's3.put': ['Request', 'Requests'],
  'cloudfront.viewer-data-out': ['GB'], 'cloudfront.http-requests': ['Requests'], 'cloudfront.https-requests': ['Requests'],
};
export const additionalSelectors = JSON.parse(readFileSync(new URL('./data/sprint5-selectors.json', import.meta.url), 'utf8'));
function additionalSelector(row) {
  const a = row.attributes ?? {};
  const usage = (a.usagetype ?? '').replace(row.region === 'ap-southeast-1' ? /^APS1-/ : /^USE1-/, '');
  return additionalSelectors.find(selector => selector.meter === row.meter && selector.service === row.serviceCode &&
    (row.region === 'ap-southeast-1' ? selector.singaporeUsage ?? selector.usage : selector.usage) === usage && (!selector.family || selector.family === row.productFamily) &&
    Object.entries(selector.attributes).every(([key,value]) => a[key] === value));
}
function matchesSelector(row) {
  const a = row.attributes ?? {};
  const usage = a.usagetype ?? '';
  switch (row.meter) {
    case 'ec2.compute-hours':
      return row.serviceCode === 'AmazonEC2' && row.productFamily === 'Compute Instance' &&
        a.instanceType === 't3.micro' && a.operatingSystem === 'Linux' && a.tenancy === 'Shared' &&
        a.preInstalledSw === 'NA' && a.capacitystatus === 'Used' && a.marketoption === 'OnDemand' &&
        a.operation === 'RunInstances' && usage.endsWith('BoxUsage:t3.micro');
    case 'ebs.gp3-storage': case 'ebs.gp3-iops': case 'ebs.gp3-throughput': {
      const suffix = { 'ebs.gp3-storage':'EBS:VolumeUsage.gp3', 'ebs.gp3-iops':'EBS:VolumeP-IOPS.gp3', 'ebs.gp3-throughput':'EBS:VolumeP-Throughput.gp3' };
      return row.serviceCode === 'AmazonEC2' && a.volumeApiName === 'gp3' && usage.endsWith(suffix[row.meter]);
    }
    case 'lambda.requests': return row.serviceCode === 'AWSLambda' && a.group === 'AWS-Lambda-Requests' && usage.endsWith('Request');
    case 'lambda.compute': return row.serviceCode === 'AWSLambda' && a.group === 'AWS-Lambda-Duration' && usage.endsWith('Lambda-GB-Second');
    case 's3.standard-storage': return row.serviceCode === 'AmazonS3' && row.productFamily === 'Storage' &&
      a.storageClass === 'General Purpose' && ['TimedStorage-ByteHrs','APS1-TimedStorage-ByteHrs'].includes(usage);
    case 's3.put': return row.serviceCode === 'AmazonS3' && a.group === 'S3-API-Tier1' && usage.endsWith('Requests-Tier1');
    case 's3.get': return row.serviceCode === 'AmazonS3' && a.group === 'S3-API-Tier2' && usage.endsWith('Requests-Tier2');
    case 'cloudfront.viewer-data-out':
      return row.serviceCode === 'AmazonCloudFront' && row.region === 'global' &&
        a.fromLocation === row.geography && a.fromLocationType === 'AWS Edge Location' &&
        a.transferType === 'CloudFront Outbound' && a.toLocation === 'External' && usage.endsWith('-DataTransfer-Out-Bytes');
    case 'cloudfront.http-requests': case 'cloudfront.https-requests':
      return row.serviceCode === 'AmazonCloudFront' && row.region === 'global' && a.location === row.geography &&
        a.locationType === 'AWS Edge Location' && usage.endsWith(row.meter === 'cloudfront.http-requests' ? '-Requests-Tier1' : '-Requests-Tier2-HTTPS');
    default: return Boolean(additionalSelector(row));
  }
}

export function validatePriceRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Empty pricing candidate');
  const keys = new Set();
  for (const row of rows) {
    const global = row.meter.startsWith('cloudfront.');
    const selector = additionalSelector(row);
    const key = (global ? row.geography : row.region) + ':' + row.meter + ':' + JSON.stringify(selector?.config ?? {});
    const source = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/' + row.serviceCode + '/current/' +
      (global ? '' : row.region + '/') + 'index.json';
    if (keys.has(key) || !(global ? row.region === 'global' && typeof row.geography === 'string' && row.geography.length : ['us-east-1','ap-southeast-1'].includes(row.region)) || !(Object.hasOwn(expectedUnits, row.meter) || selector) ||
        (!global && row.attributes?.regionCode !== row.region && !(row.meter === 'network.inter-az' && row.attributes?.fromRegionCode === row.region && row.attributes?.toRegionCode === row.region) && !(row.meter === 'network.internet-egress' && row.attributes?.fromRegionCode === row.region)) || !matchesSelector(row) || row.offerTermCode !== 'JRTCKXETXF' || !row.sku ||
        !row.offerVersion || !Number.isFinite(Date.parse(row.publicationDate)) || !Number.isFinite(Date.parse(row.effectiveDate)) || !/^[a-f0-9]{64}$/.test(row.sourceSha256) ||
        row.source !== source) {
      throw new Error('Invalid or ambiguous price group: ' + key);
    }
    keys.add(key);
    if (!Array.isArray(row.dimensions) || !row.dimensions.length) throw new Error('Missing price dimensions');
    for (const dim of row.dimensions) {
      if (!(expectedUnits[row.meter] ?? selector.units).includes(dim.unit) || dim.unit !== row.dimensions[0].unit || !decimal(dim.pricePerUnit?.USD)) throw new Error('Invalid pricing unit or currency: ' + key + ' ' + dim.unit);
    }
    tierCharge('0', row.dimensions);
  }
  return rows;
}

export function tierCharge(quantity, dimensions) {
  if (!decimal(quantity)) throw new Error('Invalid quantity');
  const total = new D(quantity);
  let previous = new D(0);
  let subtotal = new D(0);
  const bands = [];
  for (const [index, band] of dimensions.entries()) {
    if (!decimal(band.beginRange) || !(band.endRange === 'Inf' || decimal(band.endRange)) ||
        !decimal(band.pricePerUnit?.USD) || !band.rateCode) throw new Error('Invalid price tier');
    const start = new D(band.beginRange);
    const end = new D(band.endRange === 'Inf' ? Infinity : band.endRange);
    if (!start.eq(previous) || !end.gt(start) || (!end.isFinite() && index !== dimensions.length - 1)) throw new Error('Invalid tier coverage');
    const used = D.max(0, D.min(total, end).minus(start));
    const charge = used.times(band.pricePerUnit.USD);
    subtotal = subtotal.plus(charge);
    bands.push({ rateCode: band.rateCode, quantity: used.toFixed(), rate: band.pricePerUnit.USD, subtotal: charge.toFixed() });
    previous = end;
  }
  if (previous.isFinite()) throw new Error('Pricing tiers must cover all quantities');
  return { subtotal: subtotal.toFixed(), bands };
}

const indexes = new WeakMap();
export function priceIndex(rows) {
  if (indexes.has(rows)) return indexes.get(rows);
  const value = new Map();
  for (const row of rows) {
    if (!matchesSelector(row)) continue;
    const key = JSON.stringify([row.region, row.geography ?? null, row.meter]);
    const matches = value.get(key) ?? [];
    matches.push(row);
    value.set(key, matches);
  }
  // Cache only immutable snapshots; mutable callers receive a fresh index.
  if (Object.isFrozen(rows)) indexes.set(rows, value);
  return value;
}

export function lookupPrice(rows, region, meter, config = {}, context = {}) {
  if (context.currency && context.currency !== 'USD' || context.term && context.term !== 'OnDemand') return { reason: 'UNSUPPORTED_PRICE_CONTEXT' };
  if (meter === 'ec2.compute-hours' && (config.InstanceType !== 't3.micro' || config.OperatingSystem !== 'Linux')) return { reason: 'UNVERIFIED_SELECTOR' };
  if (meter.startsWith('ebs.') && config.VolumeType !== 'gp3') return { reason: 'UNVERIFIED_SELECTOR' };
  if (meter.startsWith('lambda.') && !(Array.isArray(config.Architectures) && config.Architectures.length === 1 && config.Architectures[0] === 'x86_64')) return { reason: 'UNVERIFIED_SELECTOR' };
  if (meter.startsWith('s3.') && config.StorageClass !== 'STANDARD') return { reason: 'UNVERIFIED_SELECTOR' };
  const global = meter.startsWith('cloudfront.');
  if (global && !config.ViewerGeography) return { reason: 'MISSING_GEOGRAPHY' };
  const key = JSON.stringify([global ? 'global' : region, global ? config.ViewerGeography : null, meter]);
  const matches = (priceIndex(rows).get(key) ?? []).filter(row => row.offerTermCode === 'JRTCKXETXF' &&
    Object.entries(additionalSelector(row)?.config ?? {}).every(([key,value]) => config[key] === value) &&
    (!context.asOf || Date.parse(row.effectiveDate) <= Date.parse(context.asOf)));
  return matches.length === 1 ? { row: matches[0] } : { reason: matches.length ? 'AMBIGUOUS_PRICE' : 'PRICE_UNAVAILABLE' };
}

export function estimateFoundation(snapshot, rows, monthHours = '730', trafficMultiplier = '1') {
  if (!decimal(monthHours) || new D(monthHours).lte(0)) throw new Error('Invalid billing month');
  const items = [];
  const missing = [];
  const groups = new Map();
  for (const plan of planMeters(snapshot, monthHours, trafficMultiplier)) {
    const {config, reason, ...meter} = plan;
    const match = lookupPrice(rows, snapshot.region, meter.meter, config);
    const problem = reason ?? (meter.quantity === null ? 'MISSING_INPUT' : match.reason);
    if (problem) { missing.push({ ...meter, reason: problem }); continue; }
    const row = match.row;
    const key = JSON.stringify([row.region, row.geography ?? null, row.meter, row.sku, row.offerTermCode,
      row.offerVersion, row.sourceSha256, row.dimensions[0].unit]);
    const group = groups.get(key) ?? { row, meters: [] };
    group.meters.push(meter);
    groups.set(key,group);
  }
  let subtotal = new D(0);
  const pricingGroups = [];
  for (const [key,{row,meters}] of groups) {
    meters.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    // The MVP models gross on-demand rates without assuming account-level free usage.
    const excludesAllowance = ['dynamodb.storage','sns.standard-publish'].includes(row.meter) &&
      new D(row.dimensions[0].pricePerUnit.USD).isZero() && row.dimensions[0].endRange !== 'Inf';
    const allowance = excludesAllowance ? new D(row.dimensions[0].endRange) : D0;
    const dimensions = excludesAllowance ? row.dimensions.slice(1).map(band => ({ ...band,
      beginRange:new D(band.beginRange).minus(allowance).toFixed(),
      endRange:band.endRange === 'Inf' ? 'Inf' : new D(band.endRange).minus(allowance).toFixed() })) : row.dimensions;
    const charge = aggregateMeterCharges(meters,dimensions);
    subtotal = subtotal.plus(charge.subtotal);
    pricingGroups.push({ key, sku:row.sku, meter:row.meter, region:row.region, geography:row.geography,
      unit:row.dimensions[0].unit, excludedFreeAllowance:allowance.toFixed(), provisional:missing.some(item => item.meter === row.meter), ...charge });
    for (const [index,meter] of meters.entries()) {
      items.push({ ...meter, unit:row.dimensions[0].unit, sku:row.sku, source:row.source,
        sourceSha256:row.sourceSha256, offerVersion:row.offerVersion, effectiveDate:row.effectiveDate,
        aggregationKey:key, subtotal:charge.allocations[index].subtotal, tiers:charge.bands.map((band,tierIndex) => ({...band, ...charge.tierAllocations[tierIndex].allocations[index]})) });
    }
  }
  const byResource = Object.create(null);
  const byService = Object.create(null);
  for (const item of items) {
    const family = item.meter.split('.')[0];
    byResource[item.resourceId] = new D(byResource[item.resourceId] ?? 0).plus(item.subtotal).toFixed();
    byService[family] = new D(byService[family] ?? 0).plus(item.subtotal).toFixed();
  }
  return { byResource, byService, currency:'USD', status:items.length ? (missing.length ? 'partial' : 'complete') : (missing.length || !snapshot.nodes.some(node=>node.kind === 'resource') ? 'unavailable' : 'complete'), knownMonthlySubtotal:subtotal.toFixed(), annualProjection:subtotal.times(12).toFixed(), coverage:{ priced:items.length, missing:missing.length }, trafficMultiplier,
    items, missing, pricingGroups, monthHours, scope:'Architecture-only tiers; modeled on-demand meters only; exclusions include tax, free-tier allowances, account-wide discounts and unmodeled features' };
}

// Scope key must identify a common account/region/meter/SKU billing pool.
export function aggregateMeterCharges(meters, dimensions) {
  const seen = new Set();
  const quantities = meters.map(meter => {
    if (!meter.id || seen.has(meter.id) || !decimal(meter.quantity)) throw new Error('Duplicate or invalid meter');
    seen.add(meter.id);
    return new D(meter.quantity);
  });
  const total = quantities.reduce((sum, value) => sum.plus(value), new D(0));
  const charge = tierCharge(total.toFixed(), dimensions);
  const subtotal = new D(charge.subtotal);
  let remaining = subtotal;
  const allocations = meters.map((meter, index) => {
    const amount = total.isZero() ? new D(0) : index === meters.length - 1
      ? remaining : D.min(remaining, subtotal.times(quantities[index]).div(total).toDecimalPlaces(30, D.ROUND_DOWN));
    remaining = remaining.minus(amount);
    return { id: meter.id, subtotal: amount.toFixed() };
  });
  const tierAllocations = charge.bands.map(band => {
    let remainingCharge = new D(band.subtotal);
    let remainingQuantity = new D(band.quantity);
    return { rateCode: band.rateCode, allocations: meters.map((meter,index) => {
      const last = index === meters.length - 1;
      const quantity = total.isZero() ? D0 : last ? remainingQuantity
        : D.min(remainingQuantity,new D(band.quantity).times(quantities[index]).div(total).toDecimalPlaces(30,D.ROUND_DOWN));
      const amount = total.isZero() ? D0 : last ? remainingCharge
        : D.min(remainingCharge,new D(band.subtotal).times(quantities[index]).div(total).toDecimalPlaces(30,D.ROUND_DOWN));
      remainingQuantity = remainingQuantity.minus(quantity);
      remainingCharge = remainingCharge.minus(amount);
      return { id: meter.id, quantity: quantity.toFixed(), subtotal: amount.toFixed() };
    }) };
  });
  return { ...charge, quantity: total.toFixed(), allocations, tierAllocations };
}

export function estimateScenarios(snapshot, rows) {
  const result = ['1','2','5'].map(multiplier => estimateFoundation(snapshot, rows, '730', multiplier));
  const baseline = result[0];
  return result.map(estimate => {
    const coverageKey = value => JSON.stringify([value.items.map(item => item.id + ':' + item.aggregationKey).sort(), value.missing.map(item => item.id + ':' + item.reason).sort()]);
    const compatible = coverageKey(estimate) === coverageKey(baseline);
    const quantities = new Map([...baseline.items,...baseline.missing].map(item => [item.id,item.quantity]));
    const changes = [...estimate.items,...estimate.missing].filter(item => item.quantity !== quantities.get(item.id)).map(item => ({ id:item.id, resourceId:item.resourceId, meter:item.meter, baselineQuantity:quantities.get(item.id) ?? null, scenarioQuantity:item.quantity }));
    return { ...estimate, changes, comparable:compatible, knownMonthlyDelta:compatible ? new D(estimate.knownMonthlySubtotal).minus(baseline.knownMonthlySubtotal).toFixed() : null,
      scalingPolicy:'Scale application requests and re-evaluate derived quantities; explicit quantities and capacity stay fixed; non-derived LCU is unknown in traffic scenarios.' };
  });
}
