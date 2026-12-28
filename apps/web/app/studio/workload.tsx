'use client';

import { useId } from 'react';
import { Button, StatusBadge } from '../design-system/components';
import { Select } from '../design-system/select';
import { unitLabel, usageCopy } from './field-copy';
import type { Graph, Entity, CatalogResource } from './types';

type Quantity = { value: string | null; unit: string; provenance: 'user' | 'sample' | 'derived' | 'unknown'; note?: string };

function QuantityInput({ name, unit, value, update, usesProjectHours, projectHours }: {
  name: string; unit: string; value: unknown; update: (quantity: Quantity | undefined) => void;
  usesProjectHours?: boolean; projectHours?: Quantity;
}) {
  const id = useId();
  const quantity = value as Quantity | undefined;
  const copy = usageCopy.get(name);
  const label = copy?.label ?? name;
  const derived = quantity?.provenance === 'derived';
  const inherited = usesProjectHours && !quantity;
  const inheritedValue = projectHours?.provenance !== 'derived' ? projectHours?.value : undefined;
  const note = inherited
    ? (projectHours?.value != null || projectHours?.provenance === 'derived'
        ? 'Đang dùng số giờ hoạt động của dự án.' : 'Dự án chưa có số giờ hoạt động đã biết.')
    : derived ? 'Giá trị được tính theo công thức từ các chỉ số khác.'
    : quantity?.provenance === 'sample' ? 'Giá trị mẫu từ kiến trúc mẫu.'
    : quantity?.provenance === 'unknown' ? (usesProjectHours ? 'Đã đánh dấu chưa biết. Không dùng giờ của dự án.' : 'Đã đánh dấu giá trị chưa biết.')
    : undefined;
  const hint = name === 'operatingHours' && !usesProjectHours
    ? 'Áp dụng cho tài nguyên tính phí theo giờ khi chưa nhập số giờ riêng.'
    : copy?.hint;
  const help = [hint, note].filter(Boolean);
  const canMarkUnknown = quantity?.provenance !== 'unknown';
  const placeholder = inherited ? 'Nhập số giờ riêng'
    : derived ? 'Chưa có kết quả tính' : quantity ? 'Chưa biết' : 'Chưa khai báo';

  return <div className="studio-quantity">
    <label className="studio-field-label">
      <span className="studio-field-caption">{label}<small className="studio-field-unit">{unitLabel(unit)}</small></span>
      <input aria-label={label} aria-describedby={help.length ? id : undefined}
        type="text" inputMode="decimal" value={quantity?.value ?? ''} placeholder={placeholder}
        readOnly={derived} onChange={event => {
          const input = event.target.value;
          update({ value: input === '' ? null : input, unit, provenance: input === '' ? 'unknown' : 'user' });
        }} />
    </label>
    {help.length > 0 && <div id={id} className="studio-field-help">{help.map(line => <small key={line}>{line}</small>)}
      {inherited && inheritedValue != null && <StatusBadge tone="info">{inheritedValue} {unitLabel(unit)}</StatusBadge>}
    </div>}
    {(canMarkUnknown || quantity) && <div className="studio-quantity-actions">
      {canMarkUnknown && <Button type="button" variant="ghost" aria-label={label + ': đánh dấu chưa biết'}
        onClick={() => update({ value: null, unit, provenance: 'unknown' })}>Đánh dấu chưa biết</Button>}
      {quantity && <Button type="button" variant="ghost" aria-label={label + (usesProjectHours ? ': dùng giờ của dự án' : ': xóa giá trị')}
        onClick={() => update(undefined)}>{usesProjectHours ? 'Dùng giờ của dự án' : 'Xóa giá trị'}</Button>}
    </div>}
  </div>;
}

const workloadUnits = { monthlyApplicationRequests: 'count/month', operatingHours: 'hour/month' };
const constraintUnits = { monthlyBudget: 'USD/month', expectedPeakRps: 'request/s', availabilityTarget: 'percent', rto: 'minute', rpo: 'minute' };
const requirementLabels = {
  requiresEncryption: 'Bắt buộc mã hóa dữ liệu',
  requiresRecovery: 'Bắt buộc có phương án khôi phục',
  allowsPublicAccess: 'Cho phép truy cập công khai',
};

export function WorkloadPanel({ graph, active, resource, commit, locked }: {
  graph: Graph; active?: Entity; resource?: CatalogResource; commit: (value: Graph) => void; locked: boolean;
}) {
  function change(scope: 'workload' | 'constraints', key: string, value: unknown) {
    const next = { ...graph[scope] };
    if (value === undefined) delete next[key]; else next[key] = value;
    commit({ ...graph, [scope]: next });
  }
  const resourceUsage = Object.entries(resource?.usage ?? {});
  return <details className="studio-workload"><summary><span className="studio-section-title">Lưu lượng và yêu cầu</span></summary>
    <fieldset disabled={locked}><legend>Mức sử dụng của dự án</legend>
      {Object.entries(workloadUnits).map(([key, unit]) => <QuantityInput key={key} name={key} unit={unit} value={graph.workload[key]}
        update={value => change('workload', key, value)} />)}
    </fieldset>
    <fieldset disabled={locked}><legend>Ngân sách và yêu cầu vận hành</legend>
      {Object.entries(constraintUnits).map(([key, unit]) => <QuantityInput key={key} name={key} unit={unit} value={graph.constraints[key]}
        update={value => change('constraints', key, value)} />)}
      <label>Mức yêu cầu về tính sẵn sàng<Select value={String(graph.constraints.availabilityRequirement ?? 'unknown')}
        onValueChange={next => change('constraints', 'availabilityRequirement', next)}>
        <option value="unknown">Chưa xác định</option><option value="standard">Tiêu chuẩn</option><option value="high">Cao</option>
      </Select></label>
      {Object.entries(requirementLabels).map(([key, label]) => <label key={key}>{label}
        <Select value={graph.constraints[key] == null ? '' : String(graph.constraints[key])}
          onValueChange={next => change('constraints', key, next === '' ? null : next === 'true')}>
          <option value="">Chưa xác định</option><option value="true">Có</option><option value="false">Không</option>
        </Select></label>)}
    </fieldset>
    {active && resourceUsage.length > 0 && <fieldset disabled={locked}><legend>Mức sử dụng riêng: {active.label}</legend>
      {resourceUsage.map(([key, unit]) => <QuantityInput key={active.id + ':' + key} name={key} unit={unit}
        usesProjectHours={key === 'operatingHours' && unit === workloadUnits.operatingHours}
        projectHours={graph.workload.operatingHours as Quantity | undefined}
        value={active.usageOverrides?.[key]} update={value => {
          const usageOverrides = { ...active.usageOverrides };
          if (value === undefined) delete usageOverrides[key]; else usageOverrides[key] = value;
          commit({ ...graph, nodes: graph.nodes.map(node => node.id === active.id ? { ...node, usageOverrides } : node) });
        }} />)}
    </fieldset>}
  </details>;
}
