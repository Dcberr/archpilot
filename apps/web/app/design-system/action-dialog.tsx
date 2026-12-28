'use client';

import { useId } from 'react';
import { Modal } from './modal';
import { Button } from './components';

export type DialogAction = {
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
} & (
  | { field?: never; onConfirm: () => void }
  | { field: { label: string; defaultValue: string; maxLength: number }; onConfirm: (value: string) => void }
);

export function ActionDialog({ action, onDismiss }: { action: DialogAction; onDismiss: () => void }) {
  const titleId = useId();
  const descriptionId = useId();

  return <Modal titleId={titleId} descriptionId={action.description ? descriptionId : undefined} onDismiss={onDismiss}>
    {dismiss => <form onSubmit={event => {
      event.preventDefault();
      if (action.field) {
        const value = String(new FormData(event.currentTarget).get('value') ?? '').trim();
        if (!value) {
          const input = event.currentTarget.elements.namedItem('value') as HTMLInputElement;
          input.setCustomValidity('Vui lòng nhập tên.');
          input.reportValidity();
          return;
        }
        dismiss();
        action.onConfirm(value);
      } else {
        dismiss();
        action.onConfirm();
      }
    }}>
      <h2 id={titleId}>{action.title}</h2>
      {action.description && <p id={descriptionId}>{action.description}</p>}
      {action.field && <label>{action.field.label}<input name="value" defaultValue={action.field.defaultValue}
        maxLength={action.field.maxLength} required autoFocus onInput={event => event.currentTarget.setCustomValidity('')} /></label>}
      <div className="ap-dialog-actions">
        <Button type="button" autoFocus={!action.field} onClick={dismiss}>Hủy</Button>
        <Button type="submit" variant={action.danger ? 'danger' : 'primary'}>{action.confirmLabel}</Button>
      </div>
    </form>}
  </Modal>;
}
