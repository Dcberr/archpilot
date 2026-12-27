import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { blankSnapshot, snapshotHashes, validateGraph } from './index.mjs';

const example = name => JSON.parse(readFileSync(new URL('../../tests/fixtures/' + name + '.json', import.meta.url)));
test('blank and each Sprint 1 graph validate', () => {
  const fixtures = [blankSnapshot('us-east-1'), ...['static-website', 'serverless-web-api', 'three-tier-web'].map(example)];
  for (const fixture of fixtures) {
    const result = validateGraph(fixture);
    assert.equal(result.valid, true, JSON.stringify(result.issues));
  }
});
test('dangling edges, duplicate IDs and unsupported relationship pairs fail', () => {
  const graph = example('serverless-web-api');
  graph.edges[0].targetId = 'missing';
  graph.edges[1].id = graph.nodes[0].id;
  graph.edges[2].type = 'origin';
  const result = validateGraph(graph);
  assert.equal(result.valid, false);
  for (const code of ['DUPLICATE_ID', 'REFERENCE_NOT_FOUND', 'RELATION_NOT_SUPPORTED']) {
    assert.ok(result.issues.some(item => item.code === code));
  }
});
test('layout changes invalidate content hash but preserve semantic hash', () => {
  const graph = example('serverless-web-api');
  const original = snapshotHashes(graph);
  graph.layout = {};
  graph.nodes.reverse();
  graph.nodes[0].label = 'Renamed';
  const changed = snapshotHashes(graph);
  assert.notEqual(original.contentHash, changed.contentHash);
  assert.equal(original.semanticHash, changed.semanticHash);
});

test('subnet CIDRs must fit the parent VPC and cannot overlap', () => {
  const graph = example('three-tier-web');
  const subnets = graph.groups.filter(group => group.kind === 'subnet');
  subnets[1].config.CidrBlock = subnets[0].config.CidrBlock;
  subnets[2].config.CidrBlock = '192.168.0.0/24';
  const result = validateGraph(graph);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => issue.code === 'SUBNET_CIDR_OVERLAP'));
  assert.ok(result.issues.some(issue => issue.code === 'SUBNET_CIDR_INVALID'));
});
