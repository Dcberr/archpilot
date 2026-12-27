import Decimal from 'decimal.js';
import { definitions } from './catalog.mjs';

const D = Decimal.clone({ precision: 100, rounding: Decimal.ROUND_HALF_EVEN });
const operations = {
  sum: values => values.reduce((total, value) => total.plus(value), new D(0)),
  multiply: ([value], factor) => value.times(factor),
  divide: ([value], factor) => value.div(factor),
  ceilChunks: ([count, payload], size) => count.times(D.max(1, payload.div(size).ceil())),
  proportionalAllocation: ([value], factor) => value.times(factor),
};

export function resolveUsagePlan(snapshot, trafficMultiplier = '1') {
  const scale = new D(trafficMultiplier);
  if (!scale.isFinite() || scale.lt(0)) throw new Error('Invalid traffic multiplier');
  const entries = new Map();
  const add = (prefix, values) => {
    for (const [key, value] of Object.entries(values ?? {})) entries.set(prefix + '.' + key, value);
  };
  add('workload', snapshot.workload);
  for (const [key, value] of Object.entries(snapshot.constraints)) {
    if (value && typeof value === 'object' && 'unit' in value) add('constraints', { [key]: value });
  }
  for (const node of snapshot.nodes) add('nodes.' + node.id + '.usageOverrides', node.usageOverrides);
  for (const edge of snapshot.edges) {
    add('edges.' + edge.id + '.usage', edge.usage);
    for (const leg of edge.billingLegs ?? []) add('billingLegs.' + leg.id, { usage: leg.usage });
  }
  const cache = new Map();
  const active = new Set();
  function resolve(key) {
    if (cache.has(key)) return cache.get(key);
    if (active.has(key)) throw new Error('Cyclic usage dependency');
    const input = entries.get(key);
    if (!input) return null;
    active.add(key);
    let value = input.value === null ? null : new D(input.value);
    if (input.provenance === 'derived') {
      const { formulaId, inputs, multiplier } = input.derivation;
      const operation = Object.hasOwn(operations, formulaId) ? operations[formulaId] : null;
      const dependencies = inputs.map(resolve);
      value = operation && dependencies.every(item => item?.value !== null && item?.value !== undefined)
        ? operation(dependencies.map(item => new D(item.value)), multiplier === undefined ? undefined : new D(multiplier)) : null;
    } else if (key === 'workload.monthlyApplicationRequests' && value !== null) {
      value = value.times(scale);
    }
    const resolved = { value: value?.toFixed() ?? null, unit: input.unit, provenance: input.provenance,
      resolution: value === null ? 'unknown' : input.provenance === 'derived' ? 'derived' : 'explicit', inputRef: key };
    active.delete(key);
    cache.set(key, resolved);
    return resolved;
  }
  const resources = {};
  for (const node of snapshot.nodes) {
    const usage = definitions.get(node.resourceType)?.usage ?? {};
    resources[node.id] = Object.fromEntries(Object.entries(usage).map(([key, unit]) => {
      const explicit = resolve('nodes.' + node.id + '.usageOverrides.' + key);
      const inherited = key === 'operatingHours' ? resolve('workload.operatingHours') : null;
      return [key, explicit ?? (inherited?.unit === unit ? { ...inherited, resolution: inherited.value === null ? 'unknown' : 'inherited' }
        : { value: null, unit, provenance: 'unknown', resolution: 'unknown' })];
    }));
  }
  const legs = Object.fromEntries(snapshot.edges.flatMap(edge => (edge.billingLegs ?? []).map(leg => [leg.id, resolve('billingLegs.' + leg.id + '.usage')])));
  return { resources, legs };
}

export function resolveUsage(snapshot, trafficMultiplier = '1') {
  return resolveUsagePlan(snapshot, trafficMultiplier).resources;
}
