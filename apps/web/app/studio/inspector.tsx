'use client';
import { useId, useState } from 'react';
import type { CatalogResource, Entity } from './types';
import type { CatalogField } from '@archpilot/model';

export function ConfigField({ field, value, onChange, available = [] }: { field: CatalogField; value: unknown; onChange: (value: unknown) => void; available?: string[] }) {
  const listId = useId();
  const name = field.key + (field.requiredForCost ? ' · chi phí' : '');
  if (field.fixed !== undefined && (value === undefined || JSON.stringify(value) === JSON.stringify(field.fixed))) {
    return <label>{name}<output>{value === undefined ? 'Chưa khai báo' : JSON.stringify(value)}</output></label>;
  }
  if (field.kind === 'enum' || field.kind === 'boolean') {
    const options = field.kind === 'boolean' ? [true, false] : field.options ?? [];
    return <label>{name}<select value={value == null ? '' : JSON.stringify(value)}
      onChange={e => onChange(e.target.value ? JSON.parse(e.target.value) : null)}>
      <option value="">Chưa biết</option>
      {options.map(option => <option value={JSON.stringify(option)} key={String(option)}>{String(option)}</option>)}
    </select></label>;
  }
  if (field.kind === 'json') return <JsonField key={JSON.stringify(value)} name={name} value={value} onChange={onChange} />;
  return <label>{name}<input type={field.kind === 'integer' ? 'number' : 'text'} min={field.min} max={field.max}
    list={available.length ? listId : undefined} placeholder="Chưa biết" value={value == null ? '' : String(value)}
    onChange={e => onChange(e.target.value === '' ? null : field.kind === 'integer' ? Number(e.target.value) : e.target.value)} />{available.length > 0 && <datalist id={listId}>{available.map(option => <option key={option} value={option} />)}</datalist>}</label>;
}
function JsonField({ name, value, onChange }: { name: string; value: unknown; onChange: (value: unknown) => void }) {
  const serialized = value == null ? '' : JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState(serialized);
  const [error, setError] = useState(false);
  return <label>{name}<textarea rows={3} value={draft} aria-invalid={error} onChange={e => setDraft(e.target.value)} onBlur={() => {
    if (draft === serialized) return;
    try { onChange(draft.trim() ? JSON.parse(draft) : null); setError(false); }
    catch { setError(true); }
  }} />{error && <small role="alert">JSON không hợp lệ. Bản hợp lệ gần nhất được giữ lại.</small>}</label>;
}

export function ConfigInspector({ entity, resource, onChange, options = [] }: {
  entity: Entity; resource?: CatalogResource; onChange: (entity: Entity) => void; options?: { field: string; values: string[] }[];
}) {
  return <>
    <label>Tên thành phần<input value={entity.label} required onChange={e => onChange({ ...entity, label: e.target.value })} /></label>
    {entity.kind === 'az' && <label>Zone key<input value={entity.zoneKey ?? ''}
      onChange={e => onChange({ ...entity, zoneKey: e.target.value })} /></label>}
    {resource?.fields.map(field => <ConfigField key={entity.id + ':' + field.key} field={field} value={entity.config?.[field.key]} available={options.find(option => option.field === field.key)?.values}
      onChange={value => onChange({ ...entity, config: { ...entity.config, [field.key]: value } })} />)}
    {resource && Object.entries(resource.usage).length > 0 && <details>
      <summary>Đơn vị workload</summary>
      <dl>{Object.entries(resource.usage).map(([key, unit]) => <div key={key}><dt>{key}</dt><dd>{unit}</dd></div>)}</dl>
    </details>}
  </>;
}
