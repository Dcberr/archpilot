import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Button({ variant = 'secondary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}) {
  return <button data-variant={variant} {...props} />;
}

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'unknown';

export function StatusBadge({ tone, children, className = '', live = false }: {
  tone: StatusTone; children: ReactNode; className?: string; live?: boolean;
}) {
  return <span className={['ap-status', className].filter(Boolean).join(' ')} data-tone={tone}
    aria-live={live ? 'polite' : undefined}>{children}</span>;
}
