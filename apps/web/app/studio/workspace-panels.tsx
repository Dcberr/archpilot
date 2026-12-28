'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';

const preferenceKey = 'archpilot-studio-panels';
const minWidth = 280;
const maxWidth = 480;
const defaultWidth = 336;
const step = 16;
const clamp = (width: number) => Math.max(minWidth, Math.min(maxWidth, Math.round(width)));

type Preferences = { collapsed: boolean; width: number };
const defaults: Preferences = { collapsed: false, width: defaultWidth };

export function useWorkspacePanels() {
  const [preferences, setPreferences] = useState(defaults);
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
      if (stored && typeof stored.collapsed === 'boolean' && Number.isFinite(stored.width)) {
        setPreferences({ collapsed: stored.collapsed, width: clamp(stored.width) });
      }
    } catch { /* Use defaults when browser storage is unavailable or invalid. */ }
  }, []);

  function save(next: Preferences) {
    setPreferences(next);
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* Session still works. */ }
  }

  const width = preview ?? preferences.width;
  return {
    collapsed: preferences.collapsed,
    toggleLibrary: () => save({ ...preferences, collapsed: !preferences.collapsed }),
    style: { '--inspector-width': width + 'px' } as CSSProperties,
    separator: <div className="studio-resize" role="separator" tabIndex={0}
      aria-label="Chiều rộng Inspector" aria-controls="studio-inspector" aria-orientation="vertical"
      aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={width + ' px'}
      title="Kéo để đổi chiều rộng. Dùng phím mũi tên hoặc Home / End."
      onKeyDown={event => {
        const sizes: Record<string, number> = {
          ArrowLeft: width + step, ArrowRight: width - step, Home: minWidth, End: maxWidth,
        };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        save({ ...preferences, width: clamp(sizes[event.key]) });
      }}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, width };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start?.id === event.pointerId) setPreview(clamp(start.width + start.x - event.clientX));
      }}
      onPointerUp={event => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        drag.current = null;
        setPreview(undefined);
        save({ ...preferences, width: clamp(start.width + start.x - event.clientX) });
      }}
      onLostPointerCapture={event => {
        if (drag.current?.id === event.pointerId) {
          drag.current = null;
          setPreview(undefined);
        }
      }}
    />,
  };
}
