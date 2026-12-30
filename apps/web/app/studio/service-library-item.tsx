'use client';

import { useEffect, useId, useRef } from 'react';
import { Button } from '../design-system/components';
import { Modal } from '../design-system/modal';
import { ResourceIcon } from '../design-system/resource-icon';
import { serviceGuide } from './service-guide';
import { configCopy, meterNames } from './field-copy';
import type { CatalogResource } from './types';

export function ServiceLibraryItem({ resource, useCase, locked, onOpen }: {
  resource: CatalogResource; useCase?: string; locked: boolean; onOpen: () => void;
}) {
  const tooltipId = useId();
  const row = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const description = serviceGuide.get(resource.type)?.summary ?? useCase ?? resource.name;

  function hide() {
    clearTimeout(timer.current);
    const hint = tooltip.current;
    if (hint?.matches(':popover-open')) hint.hidePopover();
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  function show() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const hint = tooltip.current;
      const button = row.current;
      if (!hint || !button || hint.matches(':popover-open') || !button.getClientRects().length) return;
      const bounds = button.getBoundingClientRect();
      hint.showPopover();
      const { width, height } = hint.getBoundingClientRect();
      const gap = 8;
      const placeRight = bounds.right + gap + width <= window.innerWidth - gap;
      hint.style.left = (placeRight ? bounds.right + gap : Math.max(gap, Math.min(bounds.left, window.innerWidth - width - gap))) + 'px';
      const top = placeRight ? bounds.top : bounds.bottom + gap;
      hint.style.top = Math.max(gap, Math.min(top, window.innerHeight - height - gap)) + 'px';
    }, 230);
  }

  function deferHide() {
    clearTimeout(timer.current);
    timer.current = setTimeout(hide, 160);
  }

  return <div className="studio-palette-item">
    <button ref={row} type="button" draggable={!locked} aria-haspopup="dialog" aria-describedby={tooltipId}
      onPointerEnter={event => { if (event.pointerType !== 'touch') show(); }}
      onPointerLeave={deferHide} onFocus={show} onBlur={hide}
      onKeyDown={event => { if (event.key === 'Escape') hide(); }}
      onDragStart={event => {
        hide();
        event.dataTransfer.setData('application/archpilot-resource', resource.type);
        event.dataTransfer.effectAllowed = 'copy';
      }} onClick={event => { event.currentTarget.focus(); hide(); onOpen(); }}>
      <ResourceIcon resourceType={resource.type} fallback={resource.icon} />{resource.name}
    </button>
    <span id={tooltipId} ref={tooltip} role="tooltip" popover="manual" className="studio-service-tooltip"
      onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={deferHide}>{description}</span>
  </div>;
}

export function ServiceGuideDialog({ resource, useCase, region, locked, onDismiss, onAdd }: {
  resource: CatalogResource; useCase?: string; region: string; locked: boolean; onDismiss: () => void; onAdd: () => void;
}) {
  const id = useId();
  const guide = serviceGuide.get(resource.type);
  return <Modal titleId={id} onDismiss={onDismiss}>{dismiss => <div className="studio-service-dialog">
    <div className="studio-service-dialog-heading">
      <ResourceIcon resourceType={resource.type} fallback={resource.icon} />
      <div><h2 id={id}>{resource.name}</h2>
        <p>{resource.scope === 'global' ? 'Phạm vi toàn cầu' : resource.scope === 'logical' ? 'Nhóm trong sơ đồ' : region}</p></div>
    </div>
    <div><h3>Công dụng</h3><p>{guide?.summary ?? useCase}</p></div>
    {guide && <>
      <div><h3>Khi nào nên dùng</h3><p>{guide.when}</p></div>
      <div><h3>Thường dùng cùng</h3><ul>{guide.pairs.map(pair => <li key={pair}>{pair}</li>)}</ul></div>
    </>}
    <details><summary>Cấu hình và chi phí</summary>
      <h3>Cấu hình được hỗ trợ</h3>
      {resource.fields.length?<ul>{resource.fields.map(field=><li key={field.key}>{configCopy.get(field.key)?.label??field.key}</li>)}</ul>:<p>Không có cấu hình riêng.</p>}
      <h3>Hạng mục tính phí</h3>
      {resource.pricingDimensions.length?<ul>{resource.pricingDimensions.map(meter=><li key={meter}>{meterNames.get(meter)??meter}</li>)}</ul>:<p>Không có hạng mục tính phí trực tiếp trong mô hình hiện tại.</p>}
    </details>
    <a href={guide?.docsUrl ?? resource.docsUrl} target="_blank" rel="noreferrer">Tài liệu AWS ↗</a>
    <div className="ap-dialog-actions">
      <Button type="button" onClick={dismiss} autoFocus>Đóng</Button>
      <Button type="button" variant="primary" disabled={locked} onClick={() => { dismiss(); onAdd(); }}>Thêm vào canvas</Button>
    </div>
  </div>}</Modal>;
}
