'use client';
import type { Graph, Entity, CatalogResource } from './types';

type Quantity = { value: string | null; unit: string; provenance: string; note?: string };
function QuantityInput({ name, unit, value, update }: {
  name: string; unit: string; value: unknown; update: (quantity: Quantity | undefined) => void;
}) {
  const quantity = value as Quantity | undefined;
  return <div className="studio-quantity"><label>{name} · {unit}
    <input type="text" inputMode="decimal" value={quantity?.value ?? ''} placeholder={quantity ? 'Chưa biết' : 'Chưa khai báo'}
      disabled={quantity?.provenance === 'derived'} onChange={event => {
        const input = event.target.value;
        update({ value: input === '' ? null : input, unit, provenance: input === '' ? 'unknown' : 'user' });
      }} /></label>
    <small>{quantity?.provenance ?? 'inherit / unset'}</small>
    <button type="button" onClick={() => update({ value: null, unit, provenance: 'unknown' })}>Unknown</button>
    <button type="button" onClick={() => update(undefined)}>Bỏ override</button>
  </div>;
}

export function WorkloadPanel({ graph, active, resource, commit }: {
  graph: Graph; active?: Entity; resource?: CatalogResource; commit: (value: Graph) => void;
}) {
  function change(scope: 'workload' | 'constraints', key: string, value: unknown) {
    const next = { ...graph[scope] };
    if (value === undefined) delete next[key]; else next[key] = value;
    commit({ ...graph, [scope]: next });
  }
  const root = { monthlyApplicationRequests: 'count/month', operatingHours: 'hour/month' };
  const constraints = { monthlyBudget: 'USD/month', expectedPeakRps: 'request/s', availabilityTarget: 'percent', rto: 'minute', rpo: 'minute' };
  return <details><summary>Workload & yêu cầu</summary>
    {Object.entries(root).map(([key, unit]) => <QuantityInput key={key} name={key} unit={unit} value={graph.workload[key]}
      update={value => change('workload', key, value)} />)}
    <label>Availability<select value={String(graph.constraints.availabilityRequirement ?? 'unknown')}
      onChange={e => change('constraints', 'availabilityRequirement', e.target.value)}>
      <option>unknown</option><option>standard</option><option>high</option>
    </select></label>
    {Object.entries(constraints).map(([key, unit]) => <QuantityInput key={key} name={key} unit={unit} value={graph.constraints[key]}
      update={value => change('constraints', key, value)} />)}
    {['requiresEncryption', 'requiresRecovery', 'allowsPublicAccess'].map(key => <label key={key}>{key}
      <select value={graph.constraints[key] == null ? '' : String(graph.constraints[key])}
        onChange={e => change('constraints', key, e.target.value === '' ? null : e.target.value === 'true')}>
        <option value="">Unknown</option><option value="true">true</option><option value="false">false</option>
      </select></label>)}
    {active && resource && <><h3>{active.label} · Overrides</h3>
      {Object.entries(resource.usage).map(([key, unit]) => <QuantityInput key={active.id + key} name={key} unit={unit}
        value={active.usageOverrides?.[key]} update={value => {
          const usageOverrides = { ...active.usageOverrides };
          if (value === undefined) delete usageOverrides[key]; else usageOverrides[key] = value;
          commit({ ...graph, nodes: graph.nodes.map(node => node.id === active.id ? { ...node, usageOverrides } : node) });
        }} />)}
    </>}
  </details>;
}
