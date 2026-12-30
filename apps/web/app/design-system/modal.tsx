'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function Modal({ titleId, descriptionId, onDismiss, dismissDisabled=false, children }: {
  titleId: string; descriptionId?: string; onDismiss: () => void; dismissDisabled?:boolean; children: (dismiss: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  function dismiss() {
    if (dismissDisabled) return;
    ref.current?.close();
    onDismiss();
  }
  return <dialog ref={ref} className="ap-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); dismiss(); }} onKeyDown={event => event.stopPropagation()}>
    {children(dismiss)}
  </dialog>;
}
