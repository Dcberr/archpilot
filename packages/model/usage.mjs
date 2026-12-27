import { api, cloudFront, definitions, lambda, natGateway, owns, topic } from './catalog.mjs';

const count = 'count/month';
const units = 'request-unit/month';
const transfer = 'GB/month';
const rootUnits = { monthlyApplicationRequests: count, operatingHours: 'hour/month' };
const edgeUnits = { requests: count, averagePayload: 'KB/request', dataOut: transfer, processedData: transfer, transferVolume: transfer };
const constraintUnits = { monthlyBudget: 'USD/month', expectedPeakRps: 'request/s', availabilityTarget: 'percent', rto: 'minute', rpo: 'minute' };
const legUnits = { usage: transfer };
const zero = value => /^0(?:\.0+)?$/.test(value);
function above(value, wholeLimit) {
  const [whole, fraction = '0'] = value.split('.');
  return BigInt(whole) > BigInt(wholeLimit) || (BigInt(whole) === BigInt(wholeLimit) && BigInt(fraction) > 0n);
}

const formulas = {
  sum: (output, inputs, multiplier) => multiplier === undefined && inputs.every(unit => unit === output),
  multiply: (output, inputs, multiplier) => inputs.length === 1 && multiplier !== undefined &&
    (inputs[0] === output || (inputs[0] === count && output === units)),
  divide: (output, inputs, multiplier) => inputs.length === 1 && inputs[0] === output && multiplier !== undefined && !zero(multiplier),
  ceilChunks: (output, inputs, multiplier) => output === units && inputs.length === 2 &&
    inputs[0] === count && inputs[1] === 'KB/request' && multiplier !== undefined && !zero(multiplier),
  proportionalAllocation: (output, inputs, multiplier) => inputs.length === 1 && output === inputs[0] &&
    multiplier !== undefined && !above(multiplier, 1),
};

export function validateUsage(snapshot, issue) {
  const quantities = new Map();
  const scopes = new Map();
  const billingKeys = new Set();
  function addScope(prefix, path, values, expected, entityId, capabilities = ['cost']) {
    scopes.set(prefix, expected);
    for (const [key, quantity] of Object.entries(values)) {
      const fieldPath = path + '/' + key;
      if (!owns(expected, key)) {
        issue('USAGE_KEY_UNKNOWN', fieldPath, entityId);
      } else if (quantity.unit !== expected[key] || (key === 'availabilityTarget' &&
          quantity.value !== null && above(quantity.value, 100))) {
        issue('USAGE_UNIT_INVALID', fieldPath + (quantity.unit !== expected[key] ? '/unit' : '/value'), entityId);
      }
      const entry = { quantity, path: fieldPath, entityId, capabilities, dependencies: [], dependents: [], remaining: 0,
        unknown: quantity.provenance === 'unknown' };
      quantities.set(prefix + '.' + key, entry);
      if (quantity.derivation && quantity.provenance !== 'derived') {
        issue('USAGE_FORMULA_INVALID', fieldPath + '/derivation', entityId);
      }
      if (entry.unknown) issue('USAGE_INPUT_UNKNOWN', fieldPath, entityId, 'warning', capabilities);
    }
  }
  addScope('workload', '/workload', snapshot.workload, rootUnits);
  addScope('constraints', '/constraints', Object.fromEntries(Object.entries(snapshot.constraints)
    .filter(([key]) => owns(constraintUnits, key))), constraintUnits, undefined,
  ['review']);
  const nodes = new Map(snapshot.nodes.map(node => [node.id, node]));
  snapshot.nodes.forEach((node, index) => {
    if (node.kind !== 'resource') return;
    const definition = definitions.get(node.resourceType);
    if (!definition) return;
    const path = '/nodes/' + index + '/usageOverrides';
    const values = node.usageOverrides ?? {};
    addScope('nodes.' + node.id + '.usageOverrides', path, values, definition.usage, node.id);
    for (const key of definition.costUsage) {
      const quantity = values[key] ?? (rootUnits[key] === definition.usage[key] ? snapshot.workload[key] : undefined);
      if (!quantity) issue('REQUIRED_FIELD_MISSING', path + '/' + key, node.id, 'warning', ['cost']);
    }
    if (node.resourceType === api && !values.billableRequestUnits && !values.requests) {
      issue('REQUIRED_FIELD_MISSING', path + '/billableRequestUnits', node.id, 'warning', ['cost']);
    }
    if (node.resourceType === lambda && !values.billableRequestUnits) {
      issue('BILLING_BASIS_UNVERIFIED', path + '/billableRequestUnits', node.id, 'warning', ['cost']);
    }
    if (node.resourceType === topic && values.deliveryUnits && node.config.DeliveryType == null) {
      issue('REQUIRED_FIELD_MISSING', '/nodes/' + index + '/config/DeliveryType', node.id, 'warning', ['cost']);
    }
  });
  snapshot.edges.forEach((edge, index) => {
    const path = '/edges/' + index;
    addScope('edges.' + edge.id + '.usage', path + '/usage', edge.usage ?? {}, edgeUnits, edge.id);
    (edge.billingLegs ?? []).forEach((leg, legIndex) => {
      const at = path + '/billingLegs/' + legIndex;
      addScope('billingLegs.' + leg.id, at, { usage: leg.usage }, legUnits, leg.id);
      const payer = nodes.get(leg.payerResourceId);
      const nat = leg.chargeType === 'natProcessing';
      const cdn = leg.chargeType === 'cloudFrontDelivery';
      if ((nat && payer?.resourceType !== natGateway) || (cdn && payer?.resourceType !== cloudFront)) {
        issue('BILLING_LEG_INVALID', at + '/payerResourceId', leg.id);
      }
      const endpoints = leg.direction === 'forward' ? [edge.sourceId, edge.targetId] : [edge.targetId, edge.sourceId];
      const key = JSON.stringify([...endpoints, leg.payerResourceId, leg.chargeType]);
      if (billingKeys.has(key) ||
          (nat && payer?.usageOverrides?.processedData) ||
          (cdn && payer?.usageOverrides?.dataOut) ||
          (leg.chargeType === 'internetEgress' && payer?.resourceType === api && payer.usageOverrides?.dataOut)) {
        issue('BILLING_METER_AMBIGUOUS', at, leg.id, 'warning', ['cost']);
      }
      billingKeys.add(key);
    });
  });

  for (const entry of quantities.values()) {
    const { quantity, path, entityId, capabilities } = entry;
    if (quantity.provenance !== 'derived') continue;
    const { formulaId, inputs, multiplier } = quantity.derivation;
    const inputUnits = [];
    for (const [index, reference] of inputs.entries()) {
      const split = reference.lastIndexOf('.');
      const scope = scopes.get(reference.slice(0, split));
      const key = reference.slice(split + 1);
      if (split < 0 || !scope || !owns(scope, key)) {
        issue('USAGE_REFERENCE_INVALID', path + '/derivation/inputs/' + index, entityId);
        continue;
      }
      inputUnits.push(scope[key]);
      const dependency = quantities.get(reference);
      if (dependency) {
        entry.dependencies.push(dependency);
        dependency.dependents.push(entry);
        entry.remaining++;
      } else {
        entry.unknown = true;
      }
    }
    if (!owns(formulas, formulaId) ||
        (inputUnits.length === inputs.length && !formulas[formulaId](quantity.unit, inputUnits, multiplier))) {
      issue('USAGE_FORMULA_INVALID', path + '/derivation', entityId);
    }
    if (entry.unknown) issue('USAGE_INPUT_UNKNOWN', path, entityId, 'warning', capabilities);
  }

  const ready = [...quantities.values()].filter(entry => entry.remaining === 0);
  for (let index = 0; index < ready.length; index++) {
    const entry = ready[index];
    if (!entry.unknown && entry.dependencies.some(dependency => dependency.unknown)) {
      entry.unknown = true;
      issue('USAGE_INPUT_UNKNOWN', entry.path, entry.entityId, 'warning', entry.capabilities);
    }
    for (const dependent of entry.dependents) {
      if (--dependent.remaining === 0) ready.push(dependent);
    }
  }
  // Follow each residual branch iteratively. Only dependencies on the active path form a cycle.
  const visited = new Set();
  const active = new Set();
  const reported = new Set();
  for (const root of quantities.values()) {
    if (root.remaining === 0 || visited.has(root)) continue;
    const stack = [{ entry: root, next: 0 }];
    active.add(root);
    while (stack.length) {
      const frame = stack.at(-1);
      const child = frame.entry.dependencies[frame.next++];
      if (!child) {
        active.delete(frame.entry);
        visited.add(frame.entry);
        stack.pop();
      } else if (active.has(child) && !reported.has(child)) {
        issue('USAGE_DERIVATION_CYCLE', child.path + '/derivation', child.entityId);
        reported.add(child);
      } else if (child.remaining > 0 && !active.has(child) && !visited.has(child)) {
        active.add(child);
        stack.push({ entry: child, next: 0 });
      }
    }
  }
}
