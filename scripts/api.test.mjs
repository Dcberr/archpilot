import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../packages/model/index.mjs';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { pool } from './database.mjs';

test('HTTP project ownership, validation, CAS, idempotency, scoped versions and restore', async t => {
  let logs = '';
  function startApi() {
    const child=spawn(process.execPath,['--import','tsx','src/main.ts'],{
      cwd:new URL('../apps/api/',import.meta.url),
      env:{...process.env,APP_PROFILE:'local-fast',API_PORT:'18080'},stdio:['ignore','pipe','pipe'],
    });
    for (const stream of [child.stdout,child.stderr]) stream.on('data',data=>{logs+=data;});
    return child;
  }
  let app=startApi();
  t.after(async () => {
    app.kill();
    await pool.end();
  });
  const origin = 'http://127.0.0.1:18080';
  async function api(path, status, { actor = 'dev-alice', method = 'GET', body, key } = {}) {
    const response = await fetch(origin + '/api/v1' + path, {
      method, headers: {
        ...(actor ? { Authorization: 'Bearer ' + actor } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { 'Idempotency-Key': key } : {}),
      }, body: JSON.stringify(body),
    });
    assert.equal(response.status, status, status === response.status ? undefined : await response.clone().text());
    return status === 204 ? null : response.json();
  }
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    ready = await fetch(origin + '/health/ready').then(res => res.ok).catch(() => false);
    if (!ready) await setTimeout(100);
  }
  assert.ok(ready && app.exitCode === null, logs);
  const vector = await pool.query("SELECT '[1,2]'::vector <-> '[1,3]'::vector AS distance");
  assert.equal(vector.rows[0].distance, 1);
  await api('/catalog/services', 401, { actor: '' });
  const catalog = await api('/catalog/services?version=example-v1&region=us-east-1', 200);
  assert.equal(catalog.version, 'example-v1');
  assert.equal(catalog.families.length, 12);
  assert.equal(catalog.resources.filter(resource => resource.type.startsWith('AWS::')).length, 16);
  assert.equal(catalog.resources.find(resource => resource.type === 'logical:az').kind, 'az');
  const lambdaDetails = await api('/catalog/resources/' + encodeURIComponent('AWS::Lambda::Function'), 200);
  assert.deepEqual(lambdaDetails.resource.fields.find(field => field.key === 'MemorySize'), {
    key: 'MemorySize', kind: 'integer', min: 128, max: 10240, requiredForCost: true,
  });
  assert.ok((await api('/catalog/relationships', 200)).relations.invokes.some(pair => pair[1] === 'AWS::Lambda::Function'));
  await api('/catalog/services?version=unknown', 404);
  await api('/catalog/services?region=eu-west-1', 400);
  const publishedCatalog = await api('/catalog/services', 200);
  assert.match(publishedCatalog.version, /^example-v1@[a-f0-9]{64}$/);
  const options = await api('/catalog/options?region=us-east-1&version=' + encodeURIComponent(publishedCatalog.version), 200);
  assert.ok(options.options.some(item => item.field === 'InstanceType' && item.values.includes('t3.micro')));
  assert.ok(options.options.some(item => item.field === 'DBInstanceClass' && item.values.includes('db.t4g.micro')));
  assert.ok(options.options.some(item => item.field === 'ViewerGeography' && item.values.includes('Asia Pacific')));
  assert.ok(options.options.every(item => item.region === 'us-east-1' || item.region === 'global'));
  assert.deepEqual(await api('/catalog/services?version=' + encodeURIComponent(publishedCatalog.version), 200), publishedCatalog);
  const originalPointers = (await pool.query('SELECT kind,release_id FROM data_release_pointers ORDER BY kind')).rows;
  const candidateDir = await mkdtemp(join(tmpdir(), 'archpilot-invalid-release-'));
  try {
    const filename = join(candidateDir, 'candidate.json');
    await writeFile(filename, JSON.stringify({prices:[],catalog:[],options:[]}));
    const invalid = spawnSync(process.execPath, ['scripts/publish-data.mjs', filename], {env:process.env, encoding:'utf8'});
    assert.notEqual(invalid.status,0);
    assert.deepEqual((await pool.query('SELECT kind,release_id FROM data_release_pointers ORDER BY kind')).rows, originalPointers);
  } finally {
    await rm(candidateDir,{recursive:true,force:true});
  }
  const library = await api('/templates', 200);
  assert.equal(library.items.length, 3);
  const copied = await api('/projects', 201, { method: 'POST', body: { name:'Template copy', region:'us-east-1', templateId:'T-03', templateVersion:'1' } });
  assert.equal(copied.templateVersion, '1');
  const copiedDraft = await api('/projects/' + copied.id + '/draft', 200);
  assert.equal(copiedDraft.snapshot.region, 'us-east-1');
  assert.equal(copiedDraft.snapshot.catalogVersion, publishedCatalog.version);
  assert.ok(copiedDraft.snapshot.groups.length);
  const foundation = await api('/projects/' + copied.id + '/estimate-foundation', 200);
  assert.equal(foundation.status, 'partial');
  const pinned = await api('/projects/' + copied.id + '/estimate-foundation?pricingSnapshotId=' + foundation.pricingSnapshotId, 200);
  assert.equal(pinned.knownMonthlySubtotal, foundation.knownMonthlySubtotal);
  assert.deepEqual(pinned.pricingGroups, foundation.pricingGroups);
  await api('/projects/' + copied.id + '/estimate-foundation?pricingSnapshotId=unknown', 404);
  await api('/catalog/services?version=example-v1@unknown', 404);
  const rdsPrice = await api('/catalog/pricing?region=us-east-1&meter=rds.postgres-instance&dbInstanceClass=db.t4g.micro&multiAZ=true',200);
  assert.equal(rdsPrice.row.attributes.deploymentOption,'Multi-AZ');
  assert.equal(rdsPrice.row.dimensions[0].pricePerUnit.USD,'0.0320000000');
  const snsPrice = await api('/catalog/pricing?region=ap-southeast-1&meter=sns.delivery&deliveryType=lambda',200);
  assert.equal(snsPrice.row.attributes.endpointType,'AWS Lambda');
  assert.equal(snsPrice.row.dimensions[0].pricePerUnit.USD,'0.0000000000');

  const costPath = '/projects/' + copied.id + '/cost-estimates';
  const cost = await api(costPath,201,{method:'POST',body:{pricingSnapshotId:foundation.pricingSnapshotId}});
  assert.equal(cost.knownMonthlySubtotal,foundation.knownMonthlySubtotal);
  assert.equal(cost.pricingSnapshotId,foundation.pricingSnapshotId);
  assert.equal(cost.snapshotId,copiedDraft.snapshotId);
  assert.equal((await api(costPath,201,{method:'POST',body:{pricingSnapshotId:foundation.pricingSnapshotId}})).id,cost.id);
  assert.deepEqual(await api(costPath+'/'+cost.id,200),cost);
  await api(costPath+'/'+cost.id,404,{actor:'dev-bob'});
  await api(costPath,404,{actor:'dev-bob',method:'POST',body:{}});
  await api(costPath,400,{method:'POST',body:{pricingSnapshotId:42}});
  await api(costPath,404,{method:'POST',body:{pricingSnapshotId:'missing'}});
  const scenario = await api(costPath+'/scenarios',201,{method:'POST',body:{pricingSnapshotId:cost.pricingSnapshotId}});
  assert.equal(scenario.pricingSnapshotId,cost.pricingSnapshotId);
  assert.deepEqual(scenario.scenarios.map(item=>item.trafficMultiplier),['1','2','5']);
  assert.equal(scenario.scenarios[0].knownMonthlySubtotal,cost.knownMonthlySubtotal);
  assert.equal(scenario.scenarios[0].knownMonthlyDelta,'0');
  assert.equal(scenario.scenarios[1].knownMonthlyDelta,null);
  assert.deepEqual(await api(costPath+'/'+scenario.id,200),scenario);
  assert.equal((await pool.query('SELECT count(*)::int AS total FROM cost_estimates WHERE project_id=$1',[copied.id])).rows[0].total,2);
  const layoutOnly = structuredClone(copiedDraft.snapshot);
  const layoutId = Object.keys(layoutOnly.layout)[0];
  layoutOnly.layout[layoutId].x += 1;
  const movedDraft = await api('/projects/'+copied.id+'/draft',200,{method:'PUT',body:{expectedRevision:copiedDraft.revision,snapshot:layoutOnly}});
  const moved = await api(costPath,201,{method:'POST',body:{pricingSnapshotId:cost.pricingSnapshotId}});
  assert.notEqual(moved.id,cost.id);
  assert.equal(moved.snapshotId,movedDraft.snapshotId);
  assert.equal(moved.calculationHash,cost.calculationHash);
  assert.equal(moved.calculationCacheHit,true);
  assert.equal(moved.knownMonthlySubtotal,cost.knownMonthlySubtotal);



  // Sprint 6 review, version comparison, ownership and snapshot export.
  const basePath = '/projects/'+copied.id;
  const reviewPath = basePath+'/reviews';
  const manifest = await api('/catalog/rulesets/sprint6-v1/rules',200);
  assert.equal(manifest.items.length,8);
  const review = await api(reviewPath,201,{method:'POST',body:{expectedRevision:movedDraft.revision,estimateId:moved.id}});
  assert.equal(review.coverage.ruleCount,8);
  assert.ok(review.findings.some(item=>item.ruleId==='SEC-02'));
  assert.ok(review.results.some(item=>item.status==='unknown'));
  assert.equal((await api(reviewPath,201,{method:'POST',body:{expectedRevision:movedDraft.revision,estimateId:moved.id}})).id,review.id);
  assert.equal((await api(reviewPath+'/'+review.id,200)).stale,false);
  assert.equal((await api(reviewPath,200)).review.id,review.id);
  await api(reviewPath,404,{actor:'dev-bob'});
  await api(reviewPath+'/'+review.id,404,{actor:'dev-bob'});
  await api(reviewPath,409,{method:'POST',body:{expectedRevision:999}});
  await api(reviewPath,404,{method:'POST',body:{expectedRevision:movedDraft.revision,estimateId:'other'}});
  await api(reviewPath,400,{method:'POST',body:{expectedRevision:movedDraft.revision,ruleSetVersion:'unknown'}});
  const savedVersion = await api(basePath+'/versions',201,{method:'POST',body:{expectedRevision:movedDraft.revision,name:'Review baseline'}});
  const improved = structuredClone(movedDraft.snapshot);
  improved.nodes.find(node=>node.id==='app-sg').config.IngressRules=[];
  for(const id of ['app-a','app-b']) improved.nodes.find(node=>node.id===id).config.SecurityGroupAssociationsState='known';
  const candidate = await api(basePath+'/draft',200,{method:'PUT',body:{expectedRevision:movedDraft.revision,snapshot:improved}});
  const historical = await api(reviewPath+'/'+review.id,200);
  assert.equal(historical.stale,true);
  assert.deepEqual(historical.results,review.results);
  await api(reviewPath,409,{method:'POST',body:{expectedRevision:candidate.revision,estimateId:moved.id}});
  const compareInput = {baseline:{versionId:savedVersion.id},candidate:{expectedRevision:candidate.revision}};
  const comparison = await api(basePath+'/compare',201,{method:'POST',body:compareInput});
  assert.ok(comparison.changes.some(change=>change.id==='app-sg'&&change.change==='modified'));
  assert.ok(comparison.findings.some(change=>change.ruleId==='SEC-02'&&change.change==='resolved'));
  assert.equal(comparison.baseline.estimate.pricingSnapshotId,comparison.candidate.estimate.pricingSnapshotId);
  assert.equal(comparison.baseline.review.ruleSetVersion,comparison.candidate.review.ruleSetVersion);
  assert.equal((await api(basePath+'/draft',200)).revision,candidate.revision);
  await api(basePath+'/compare',404,{actor:'dev-bob',method:'POST',body:compareInput});
  const exported = await api(basePath+'/export?versionId='+savedVersion.id,200);
  assert.deepEqual(exported,movedDraft.snapshot);
  const report = await api(basePath+'/export?format=report&versionId='+savedVersion.id,200);
  assert.deepEqual(report.snapshot,exported);
  assert.equal(report.analysis.review.semanticHash,review.semanticHash);
  assert.equal(report.analysis.estimate.id,report.analysis.review.estimateId);
  assert.equal(report.reportVersion,'1.0');
  await api(basePath+'/export?expectedRevision='+candidate.revision,404,{actor:'dev-bob'});
  await api(basePath+'/export?expectedRevision='+movedDraft.revision,409);
  assert.equal((await api(basePath+'/export?expectedRevision='+candidate.revision,200)).schemaVersion,'1.0');
  await api(basePath+'/versions/'+savedVersion.id+'/restore',200,{method:'POST',body:{expectedRevision:candidate.revision}});
  assert.equal((await api(reviewPath+'/'+review.id,200)).stale,false);
  await assert.rejects(pool.query('UPDATE architecture_reviews SET result=result WHERE project_id=$1 AND id=$2',[copied.id,review.id]));
  // Restart the test API and re-read the immutable review and restored graph from PostgreSQL.
  const stopped=once(app,'exit');app.kill();await stopped;
  app=startApi();
  let healthy=false;
  for(let attempt=0;attempt<60&&!healthy;attempt++) {
    healthy=await fetch(origin+'/health/ready').then(response=>response.ok).catch(()=>false);
    if(!healthy)await setTimeout(100);
  }
  assert.ok(healthy,logs);
  const persisted=await api(reviewPath+'/'+review.id,200);
  assert.deepEqual(persisted.results,review.results);
  assert.equal(persisted.stale,false);
  assert.deepEqual((await api(basePath+'/draft',200)).snapshot,movedDraft.snapshot);
  console.log('Sprint 6 API restart and restore rehearsal passed.');
  console.log('Sprint 6 review/compare/export: idempotency, ownership, revision, stable finding transitions, immutable history and restore passed.');

  assert.ok(Number(foundation.knownMonthlySubtotal) > 0);
  assert.ok((await api('/catalog/sources', 200)).evidence.length === 32);
  // Publish a differently ordered copy of the same captured prices. The old snapshot must remain readable.
  const activePrice = (await pool.query("SELECT payload FROM data_releases WHERE kind='pricing' AND id=$1",[foundation.pricingSnapshotId])).rows[0].payload;
  const reordered = [...activePrice].reverse();
  const newId = digest(reordered);
  try {
    await pool.query("INSERT INTO data_releases(kind,id,payload) VALUES ('pricing',$1,$2) ON CONFLICT DO NOTHING",[newId,JSON.stringify(reordered)]);
    await pool.query("UPDATE data_release_pointers SET release_id=$1 WHERE kind='pricing'",[newId]);
    const latest = await api('/projects/' + copied.id + '/estimate-foundation',200);
    assert.equal((await api(reviewPath+'/'+review.id,200)).stale,true);
    assert.equal(latest.pricingSnapshotId,newId);
    assert.equal((await api('/projects/' + copied.id + '/estimate-foundation?pricingSnapshotId=' + foundation.pricingSnapshotId,200)).pricingSnapshotId,foundation.pricingSnapshotId);
  } finally {
    await pool.query("UPDATE data_release_pointers SET release_id=$1 WHERE kind='pricing'",[foundation.pricingSnapshotId]);
  }
  await api('/projects/' + copied.id, 204, { method: 'DELETE' });
  await api('/projects', 401, { actor: '' });
  const name = 'Sprint 2 integration ' + randomUUID();
  const project = await api('/projects', 201, { method: 'POST', body: { name, region: 'us-east-1' } });
  const base = '/projects/' + project.id;
  await api(base, 404, { actor: 'dev-bob' });
  await api(base + '/draft', 404, { actor: 'dev-bob' });
  const renamed = await api(base, 200, { method: 'PATCH', body: { name: name + ' renamed' } });
  const search = await api('/projects?q=' + encodeURIComponent(name), 200);
  assert.equal(search.items[0].name, renamed.name);
  const draft = await api(base + '/draft', 200);
  assert.equal(draft.revision, 0);
  const snapshot = JSON.parse(await readFile(new URL('../tests/fixtures/serverless-web-api.json', import.meta.url), 'utf8'));
  snapshot.region = 'us-east-1';
  for (const node of snapshot.nodes) if (node.region) node.region = snapshot.region;
  await api(base + '/draft', 422, { method: 'PUT', body: { expectedRevision: 0, snapshot: {} } });
  const handlerIndex = snapshot.nodes.findIndex(node => node.id === 'handler');
  const invalidConfig = structuredClone(snapshot);
  invalidConfig.nodes[handlerIndex].config.MemorySize = 100;
  const invalidUsage = structuredClone(snapshot);
  invalidUsage.nodes[handlerIndex].usageOverrides.averageDuration.unit = 'hour/month';
  const invalidRoute = JSON.parse(await readFile(new URL('../tests/fixtures/three-tier-web.json', import.meta.url), 'utf8'));
  const subnetIndex = invalidRoute.groups.findIndex(group => group.id === 'public-a');
  invalidRoute.groups[subnetIndex].config.RoutesState = 'known';
  invalidRoute.groups[subnetIndex].config.Routes = [
    { destinationCidr: '0.0.0.0/0', targetType: 'internetGateway', targetId: 'missing' },
  ];
  for (const [invalid, code, path] of [
    [invalidConfig, 'CONFIG_TYPE_OR_RANGE', '/nodes/' + handlerIndex + '/config/MemorySize'],
    [invalidUsage, 'USAGE_UNIT_INVALID', '/nodes/' + handlerIndex + '/usageOverrides/averageDuration/unit'],
    [invalidRoute, 'ROUTE_TARGET_MISMATCH', '/groups/' + subnetIndex + '/config/Routes/0/targetId'],
  ]) {
    const rejected = await api(base + '/draft', 422, { method: 'PUT', body: { expectedRevision: 0, snapshot: invalid } });
    assert.equal(rejected.code, 'GRAPH_INVALID');
    assert.ok(rejected.details.issues.some(issue => issue.code === code && issue.path === path && issue.severity === 'error'));
  }
  assert.equal((await api(base + '/draft', 200)).revision, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM snapshots WHERE project_id=$1', [project.id])).rows[0].count, 1);
  snapshot.nodes[handlerIndex].usageOverrides.averageDuration = { value: null, unit: 'ms', provenance: 'unknown' };
  const body = { expectedRevision: 0, snapshot };
  const key = randomUUID();
  const saved = await api(base + '/draft', 200, { method: 'PUT', body, key });
  assert.equal(saved.revision, 1);
  assert.ok(saved.validation.issues.some(issue => issue.code === 'USAGE_INPUT_UNKNOWN' && issue.severity === 'warning'));
  assert.equal(saved.validation.readiness.cost, 'partial');
  assert.deepEqual(await api(base + '/draft', 200, { method: 'PUT', body, key }), saved);
  assert.equal((await api(base + '/draft', 409, { method: 'PUT', body: { ...body, expectedRevision: 1 }, key })).code, 'IDEMPOTENCY_CONFLICT');
  const version = await api(base + '/versions', 201, { method: 'POST', body: { expectedRevision: 1, name: 'Baseline' } });
  const history = await api(base + '/versions', 200);
  assert.equal(history.items[0].id, version.id);
  await api(base + '/versions/' + version.id, 404, { actor: 'dev-bob' });

  // A version saved before stricter validation remains readable, with restore validation at the current boundary.
  const legacy = (await pool.query(
    'INSERT INTO snapshots(project_id,payload,content_hash,semantic_hash,workload_hash) VALUES ($1,$2,$3,$3,$3) RETURNING id',
    [project.id, invalidConfig, randomUUID()],
  )).rows[0];
  const oldVersion = (await pool.query(
    "INSERT INTO versions(project_id,snapshot_id,name,revision) VALUES ($1,$2,'Legacy',0) RETURNING id",
    [project.id, legacy.id],
  )).rows[0];
  assert.deepEqual((await api(base + '/versions/' + oldVersion.id, 200)).snapshot, invalidConfig);
  assert.equal((await api(base + '/versions/' + oldVersion.id + '/restore', 422, {
    method: 'POST', body: { expectedRevision: 1 },
  })).code, 'GRAPH_INVALID');
  assert.equal((await api(base + '/draft', 200)).revision, 1);

  const blank = draft.snapshot;
  const responses = await Promise.all(Array.from({ length: 2 }, () => fetch(origin + '/api/v1' + base + '/draft', {
    method: 'PUT', headers: { Authorization: 'Bearer dev-alice', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: 1, snapshot: blank }),
  })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const restored = await api(base + '/versions/' + version.id + '/restore', 200, {
    method: 'POST', body: { expectedRevision: 2 }, key: randomUUID(),
  });
  assert.equal(restored.revision, 3);
  assert.deepEqual(restored.snapshot, snapshot);
  const original = await api(base + '/versions/' + version.id, 200);
  assert.equal(original.revision, 1);
  assert.deepEqual(original.snapshot, snapshot);
  await assert.rejects(pool.query('UPDATE snapshots SET semantic_hash=$1 WHERE project_id=$2 AND id=$3',
    ['tampered', project.id, version.snapshotId]), /immutable/);
  await api(base, 204, { method: 'DELETE' });
  await api(base, 404);
});
