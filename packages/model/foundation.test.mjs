import test from 'node:test';
import assert from 'node:assert/strict';
import { listTemplates, templateCopy, validateGraph, seedPrices, seedCatalog, validateCandidate, estimateFoundation, tierCharge, lookupPrice } from './index.mjs';
import { resolveUsage } from './resolve-usage.mjs';

import { seedOptions } from './releases.mjs';

const q = (value, unit, provenance = value === null ? 'unknown' : 'user') => ({ value, unit, provenance });

test('all three versioned templates validate in both regions and copies are independent', () => {
  assert.equal(listTemplates().length, 3);
  for (const item of listTemplates()) {
    for (const region of ['us-east-1', 'ap-southeast-1']) {
      const snapshot = templateCopy(item.id, item.version, region);
      assert.equal(validateGraph(snapshot).valid, true);
      snapshot.nodes[0].label = 'modified';
      assert.notEqual(templateCopy(item.id,item.version,region).nodes[0].label,'modified');
    }
  }
  assert.equal(templateCopy('T-99','1','us-east-1'), null);
});

test('resolver honors override zero and unknown, exact decimal derived traffic, and no inference from app request count', () => {
  const graph = templateCopy('T-02','1','us-east-1');
  const handler = graph.nodes.find(node => node.id === 'handler');
  handler.usageOverrides.invocations = { ...q('999','count/month','derived'), derivation: {
    formulaId:'multiply',inputs:['workload.monthlyApplicationRequests'],multiplier:'0.1',
  }};
  graph.workload.monthlyApplicationRequests = q('1.25','count/month');
  assert.equal(resolveUsage(graph,'2').handler.invocations.value,'0.25');
  assert.equal(resolveUsage(graph).api.requests.value,null);
  handler.usageOverrides.invocations = q('0','count/month');
  assert.equal(resolveUsage(graph,'5').handler.invocations.value,'0');
  graph.workload.monthlyApplicationRequests = q(null,'count/month');
  handler.usageOverrides.invocations = { ...q('999','count/month','derived'), derivation: {
    formulaId:'multiply',inputs:['workload.monthlyApplicationRequests'],multiplier:'1',
  }};
  assert.equal(resolveUsage(graph).handler.invocations.value,null);
});

test('public captured price candidates and schema evidence cover both regions; gaps reject publication', () => {
  assert.equal(validateCandidate({prices:seedPrices,catalog:seedCatalog,options:seedOptions}).prices.length,92);
  assert.equal(seedCatalog.length,32);
  assert.throws(() => validateCandidate({prices:seedPrices.slice(1),catalog:seedCatalog,options:seedOptions}));
  assert.throws(() => validateCandidate({prices:seedPrices,catalog:seedCatalog.slice(1),options:seedOptions}));
  assert.equal(lookupPrice(seedPrices,'us-east-1','ec2.compute-hours',{InstanceType:'m5.large',OperatingSystem:'Linux'}).reason,'UNVERIFIED_SELECTOR');
});

test('marginal tier math and exact coverage reject gaps', () => {
  const bands = [
    {rateCode:'a',beginRange:'0',endRange:'10',pricePerUnit:{USD:'0.1'}},
    {rateCode:'b',beginRange:'10',endRange:'Inf',pricePerUnit:{USD:'0.02'}},
  ];
  assert.equal(tierCharge('12.5',bands).subtotal,'1.05');
  assert.equal(tierCharge('0',bands).subtotal,'0');
  assert.throws(() => tierCharge('12.5',[bands[0],{...bands[1],beginRange:'11'}]));
});

test('EC2 and gp3 half-month calculations preserve source units and partial status', () => {
  const graph = templateCopy('T-03','1','us-east-1');
  const instance = graph.nodes.find(node => node.id === 'app-a');
  const disk = graph.nodes.find(node => node.id === 'volume-a');
  graph.nodes = [instance,disk];
  instance.usageOverrides.operatingHours = q('365','hour/month');
  disk.config.Iops = 4000;
  disk.config.Throughput = 250;
  disk.usageOverrides.provisionedHours = q('365','hour/month');
  const result = estimateFoundation(graph,seedPrices);
  assert.equal(result.status,'partial');
  const byMeter = Object.fromEntries(result.items.map(item => [item.meter,item.subtotal]));
  assert.equal(byMeter['ec2.compute-hours'],'3.796');
  assert.equal(byMeter['ebs.gp3-storage'],'0.8');
  assert.equal(byMeter['ebs.gp3-iops'],'2.5');
  assert.equal(byMeter['ebs.gp3-throughput'],'2.5');
  assert.equal(result.knownMonthlySubtotal,'9.596');
  disk.usageOverrides.provisionedHours = q(null,'hour/month');
  assert.ok(estimateFoundation(graph,seedPrices).missing.some(item => item.meter === 'ebs.gp3-storage'));
});

test('aggregated tier charges preserve the sum of resource allocations and reject duplicate meter IDs', async () => {
  const { aggregateMeterCharges } = await import('./pricing.mjs');
  const dimensions = [
    {rateCode:'a',beginRange:'0',endRange:'10',pricePerUnit:{USD:'0.1'}},
    {rateCode:'b',beginRange:'10',endRange:'Inf',pricePerUnit:{USD:'0.02'}},
  ];
  const result = aggregateMeterCharges([{id:'a',quantity:'10'},{id:'b',quantity:'10'}],dimensions);
  assert.equal(result.subtotal,'1.2');
  assert.deepEqual(result.allocations,[{id:'a',subtotal:'0.6'},{id:'b',subtotal:'0.6'}]);
  assert.throws(() => aggregateMeterCharges([{id:'a',quantity:'1'},{id:'a',quantity:'2'}],dimensions));
});

test('published catalog release is content-addressed and validates regional option evidence', async () => {
  const {buildCatalogRelease, validateRegionalOptions} = await import('./releases.mjs');
  const release = buildCatalogRelease(validateCandidate({prices:seedPrices,catalog:seedCatalog,options:seedOptions}));
  assert.match(release.version,/^example-v1@[a-f0-9]{64}$/);
  const graph = templateCopy('T-03','1','us-east-1');
  graph.catalogVersion = release.version;
  assert.equal(validateGraph(graph,release).valid,true);
  assert.equal(validateGraph(graph).valid,false);
  assert.throws(() => validateRegionalOptions(seedOptions.slice(1)));
  const forged = structuredClone(seedOptions);
  forged[0].values.push('bad option');
  assert.throws(() => validateRegionalOptions(forged));
});
test('CloudFront geography is independent of project region and unknown geography remains unavailable', () => {
  const a = lookupPrice(seedPrices,'us-east-1','cloudfront.viewer-data-out',{ViewerGeography:'Asia Pacific'});
  const b = lookupPrice(seedPrices,'ap-southeast-1','cloudfront.viewer-data-out',{ViewerGeography:'Asia Pacific'});
  assert.equal(a.row.sku,b.row.sku);
  assert.notEqual(a.row.sku,lookupPrice(seedPrices,'us-east-1','cloudfront.viewer-data-out',{ViewerGeography:'United States'}).row.sku);
  assert.equal(lookupPrice(seedPrices,'us-east-1','cloudfront.viewer-data-out',{}).reason,'MISSING_GEOGRAPHY');
  assert.equal(lookupPrice(seedPrices,'us-east-1','cloudfront.viewer-data-out',{ViewerGeography:'Any'}).reason,'PRICE_UNAVAILABLE');
  assert.equal(lookupPrice(seedPrices,'us-east-1','cloudfront.viewer-data-out',{ViewerGeography:'Asia Pacific'},{currency:'EUR'}).reason,'UNSUPPORTED_PRICE_CONTEXT');
});
test('shared S3 tiers aggregate once across resources and allocate to each payer', () => {
  const graph = templateCopy('T-01','2','us-east-1');
  const bucket = graph.nodes.find(node=>node.id==='bucket');
  const price = lookupPrice(seedPrices,'us-east-1','s3.standard-storage',bucket.config).row;
  const threshold = price.dimensions[0].endRange;
  bucket.usageOverrides.storage = q(threshold,'GB-month');
  graph.nodes.push({...structuredClone(bucket),id:'bucket2'});
  const estimate = estimateFoundation(graph,seedPrices);
  const group = estimate.pricingGroups.find(item=>item.meter==='s3.standard-storage');
  assert.equal(group.allocations.length,2);
  assert.equal(group.subtotal,tierCharge(String(Number(threshold)*2),price.dimensions).subtotal);
  assert.equal(estimate.items.filter(item=>item.meter==='s3.standard-storage').length,2);
});
test('CloudFront resource and edge duplicate ownership is suppressed; edge-only ownership is attributed', () => {
  const graph=templateCopy('T-01','2','us-east-1');
  const cdn=graph.nodes.find(item=>item.id==='cdn');
  graph.edges.push({id:'delivery',sourceId:'cdn',targetId:'user',type:'invokes',direction:'forward',
    billingLegs:[{id:'leg',chargeType:'cloudFrontDelivery',payerResourceId:'cdn',direction:'forward',usage:q('100','GB/month')}]});
  const ambiguous=estimateFoundation(graph,seedPrices);
  assert.equal(ambiguous.items.filter(item=>item.meter==='cloudfront.viewer-data-out').length,0);
  assert.equal(ambiguous.missing.filter(item=>item.reason==='BILLING_METER_AMBIGUOUS').length,2);
  delete cdn.usageOverrides.dataOut;
  const resolved=estimateFoundation(graph,seedPrices);
  const item=resolved.items.find(item=>item.meter==='cloudfront.viewer-data-out');
  assert.equal(item.edgeId,'delivery'); assert.equal(item.billingLegId,'leg');
  graph.edges.push({...structuredClone(graph.edges.at(-1)),id:'duplicate',billingLegs:[{...graph.edges.at(-1).billingLegs[0],id:'leg2'}]});
  assert.equal(estimateFoundation(graph,seedPrices).items.filter(item=>item.meter==='cloudfront.viewer-data-out').length,0);
});
