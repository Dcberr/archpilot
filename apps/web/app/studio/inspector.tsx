'use client';

import { useId, useState } from 'react';
import { Select } from '../design-system/select';
import type { CatalogField } from '@archpilot/model';
import { configCopy, configValueLabel, unitLabel, usageCopy } from './field-copy';
import type { CatalogResource, Entity } from './types';

function ConfigField({ field, value, onChange, available = [] }: {
  field: CatalogField; value: unknown; onChange: (value: unknown) => void; available?: string[];
}) {
  const id = useId();
  const copy = configCopy.get(field.key);
  const name = copy?.label ?? field.key;
  const hint = [copy?.hint, field.requiredForCost ? 'Dùng để ước tính chi phí.' : undefined].filter(Boolean).join(' ');
  const description = hint ? id + '-hint' : undefined;
  const fixed = field.fixed !== undefined && (value === undefined || JSON.stringify(value) === JSON.stringify(field.fixed));
  const options = field.kind === 'boolean' ? [true, false] : field.options ?? [];

  if (available.length > 0) {
    const current = typeof value === 'string' ? value : '';
    const values = [...new Set(current ? [...available, current] : available)];
    const pattern = field.pattern ? new RegExp(field.pattern) : undefined;
    return <div className="studio-field" data-studio-config={field.key}>
      <label htmlFor={id}>{name}</label>
      <Select id={id} aria-label={name} aria-describedby={description} searchLabel="Tìm trong danh mục"
        value={current} allowCustom={next => !pattern || pattern.test(next)} onValueChange={next => onChange(next || null)}>
        <option value="">{value === undefined ? 'Chưa khai báo' : 'Chưa biết'}</option>
        {values.map(option => <option key={option} value={option}>{option}</option>)}
      </Select>
      {hint && <small id={description}>{hint}</small>}
    </div>;
  }

  return <div className="studio-field" data-studio-config={field.key}>
    <label className="studio-field-label">
      <span className="studio-field-caption">{name}{copy?.unit && <small className="studio-field-unit">{copy.unit}</small>}</span>
      {fixed ? <output>{value === undefined ? 'Chưa khai báo' : configValueLabel(value)}</output>
        : field.kind === 'enum' || field.kind === 'boolean' ? <Select aria-label={name} aria-describedby={description}
            value={value == null ? '' : JSON.stringify(value)} onValueChange={next => onChange(next ? JSON.parse(next) : null)}>
            <option value="">{value === undefined ? 'Chưa khai báo' : 'Chưa biết'}</option>
            {options.map(option => <option value={JSON.stringify(option)} key={String(option)}>{configValueLabel(option)}</option>)}
          </Select>
        : field.kind === 'json' ? <JsonField key={JSON.stringify(value)} name={name} description={description} value={value} onChange={onChange} />
        : <input aria-label={name} aria-describedby={description} type={field.kind === 'integer' ? 'number' : 'text'}
            min={field.min} max={field.max}
            placeholder={value === null ? 'Chưa biết' : 'Chưa khai báo'} value={value == null ? '' : String(value)}
            onChange={e => onChange(e.target.value === '' ? null : field.kind === 'integer' ? Number(e.target.value) : e.target.value)} />}
    </label>
    {hint && <small id={description}>{hint}</small>}
  </div>;
}

function JsonField({ name, description, value, onChange }: {
  name: string; description?: string; value: unknown; onChange: (value: unknown) => void;
}) {
  const serialized = value == null ? '' : JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState(serialized);
  const [error, setError] = useState(false);
  const errorId = useId();
  return <>
    <textarea className="ap-code" rows={3} value={draft} aria-label={name}
      aria-describedby={[description, error ? errorId : undefined].filter(Boolean).join(' ') || undefined}
      aria-invalid={error} onChange={e => setDraft(e.target.value)} onBlur={() => {
        if (draft === serialized) return;
        try { onChange(draft.trim() ? JSON.parse(draft) : null); setError(false); }
        catch { setError(true); }
      }} />
    {error && <small role="alert" id={errorId}>JSON không hợp lệ. Bản hợp lệ gần nhất được giữ lại.</small>}
  </>;
}

export function ConfigInspector({ entity, resource, onChange, options = [] }: {
  entity: Entity; resource?: CatalogResource; onChange: (entity: Entity) => void; options?: { field: string; values: string[] }[];
}) {
  const fields = [...(resource?.fields ?? [])];
  const completeness = ['AWS::EC2::Instance','AWS::RDS::DBInstance'].includes(entity.resourceType ?? '') ? 'SecurityGroupAssociationsState'
    : entity.resourceType === 'AWS::ElasticLoadBalancingV2::LoadBalancer' ? 'TargetMembershipState' : undefined;
  if (completeness && !fields.some(field=>field.key===completeness)) fields.push({key:completeness,kind:'enum',options:['known','unknown'],requiredForCost:false});
  return <>
    <label>Tên thành phần<input value={entity.label} required onChange={e => onChange({ ...entity, label: e.target.value })} /></label>
    {entity.kind === 'az' && <label>Mã vùng sẵn sàng<input value={entity.zoneKey ?? ''} placeholder="Ví dụ: az-a"
      onChange={e => onChange({ ...entity, zoneKey: e.target.value })} /></label>}
    {fields.map(field => <ConfigField key={entity.id + ':' + field.key} field={field} value={entity.config?.[field.key]}
      available={options.find(option => option.field === field.key)?.values}
      onChange={value => onChange({ ...entity, config: { ...entity.config, [field.key]: value } })} />)}
    {resource && Object.keys(resource.usage).length > 0 && <details>
      <summary>Chỉ số sử dụng và đơn vị</summary>
      <dl className="studio-unit-list">{Object.entries(resource.usage).map(([key, unit]) => <div key={key}>
        <dt>{usageCopy.get(key)?.label ?? key}</dt><dd>{unitLabel(unit)}</dd>
      </div>)}</dl>
    </details>}
  </>;
}
