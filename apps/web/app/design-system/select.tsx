'use client';

import { Children, isValidElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

type Choice = { value: string; label: string; disabled?: boolean };
type SelectProps = {
  children: ReactNode;
  id?: string;
  name?: string;
  disabled?: boolean;
  searchLabel?: string;
  allowCustom?: (value: string) => boolean;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  'aria-label'?: string;
  'aria-describedby'?: string;
};

function positionMenu(button: HTMLButtonElement, menu: HTMLSpanElement, choiceCount: number) {
  const { left, top, bottom, width } = button.getBoundingClientRect();
  const gap = 4;
  const below = window.innerHeight - bottom - gap * 2;
  const above = top - gap * 2;
  const flip = below < Math.min(240, choiceCount * 36 + 8) && above > below;
  menu.style.left = left + 'px';
  menu.style.width = width + 'px';
  menu.style.maxHeight = Math.max(0, Math.min(280, flip ? above : below)) + 'px';
  menu.style.top = flip ? 'auto' : bottom + gap + 'px';
  menu.style.bottom = flip ? window.innerHeight - top + gap + 'px' : 'auto';
}

export function Select({ children, id: triggerId, name, value, defaultValue, onValueChange, searchLabel, allowCustom, disabled,
  'aria-label': label, 'aria-describedby': description }: SelectProps) {
  const [query, setQuery] = useState('');
  const choices = Children.toArray(children).flatMap(child => {
    if (!isValidElement<{ value?: string; disabled?: boolean; children: ReactNode }>(child) || child.type !== 'option') return [];
    const text = child.props.children == null ? '' : String(child.props.children);
    return [{ value: child.props.value ?? text, label: text, disabled: child.props.disabled } satisfies Choice];
  });
  const queryText = query.trim();
  const visible = queryText ? choices.filter(choice => choice.label.toLowerCase().includes(queryText.toLowerCase())) : choices;
  if (queryText && !choices.some(choice => choice.value === queryText) && allowCustom?.(queryText)) {
    visible.push({ value: queryText, label: 'Dùng giá trị đã nhập: ' + queryText, disabled: undefined });
  }
  const enabled = visible.flatMap((choice, index) => choice.disabled ? [] : [index]);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const selected = choices.findIndex(choice => choice.value === (value ?? internalValue));
  const current = selected === -1 ? choices.findIndex(choice => !choice.disabled) : selected;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const search = useRef({ value: '', time: 0 });
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function positionOnLayout(event: Event) {
      const menu = popup.current;
      const button = trigger.current;
      if (!menu || !button || (event.target instanceof Node && menu.contains(event.target))) return;
      if (menu.matches(':popover-open')) positionMenu(button,menu,choices.length);
    }
    window.addEventListener('scroll', positionOnLayout, true);
    window.addEventListener('resize', positionOnLayout);
    return () => {
      window.removeEventListener('scroll', positionOnLayout, true);
      window.removeEventListener('resize', positionOnLayout);
    };
  }, [open,choices.length]);

  useEffect(() => {
    if (open && active >= 0) {
      const menu = list.current ?? popup.current;
      const item = document.getElementById(id + '-' + active);
      if (!menu || !item) return;
      const bounds = menu.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      if (row.bottom > bounds.bottom) menu.scrollTop += row.bottom - bounds.bottom;
      else if (row.top < bounds.top) menu.scrollTop -= bounds.top - row.top;
    }
  }, [active, id, open, query]);

  function show(index = enabled.includes(current) ? current : enabled[0]) {
    const menu = popup.current;
    const button = trigger.current;
    if (!menu || !button || button.matches(':disabled') || !enabled.length) return;
    positionMenu(button,menu,choices.length);
    menu.showPopover();
    setOpen(true);
    setActive(index);
    searchInput.current?.focus({ preventScroll: true });
  }

  function close() {
    if (popup.current?.matches(':popover-open')) popup.current.hidePopover();
    setOpen(false);
    setQuery('');
    search.current.value = '';
  }

  function choose(index: number) {
    if (!enabled.includes(index) || trigger.current?.matches(':disabled')) return;
    const next = visible[index].value;
    close();
    if (searchLabel) trigger.current?.focus({ preventScroll: true });
    if (value === undefined) setInternalValue(next);
    if (next !== choices[current]?.value) onValueChange?.(next);
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement | HTMLInputElement>) {
    const editing = event.currentTarget === searchInput.current;
    const key = event.key;
    if (key === 'Tab') { if (!editing) close(); return; }
    if (event.ctrlKey || event.metaKey) return;
    const position = enabled.indexOf(active);
    if (key === 'Escape' && open) {
      close();
      if (editing) trigger.current?.focus({ preventScroll: true });
    } else if (key === 'Enter' || (key === ' ' && !editing)) {
      if (open) choose(active); else show();
    } else if (!editing && (key === 'Home' || key === 'End')) {
      const next = key === 'Home' ? enabled[0] : enabled.at(-1);
      if (open) setActive(next ?? -1); else show(next);
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const offset = key === 'ArrowDown' ? 1 : -1;
      if (open) setActive(enabled[Math.max(0, Math.min(enabled.length - 1, position + offset))] ?? -1);
      else show();
    } else if (!editing && key.length === 1 && !event.altKey) {
      const now = Date.now();
      const typed = key.toLocaleLowerCase();
      const previous = now - search.current.time < 700 ? search.current.value : '';
      const prefix = previous === typed ? typed : previous + typed;
      search.current = { value: prefix, time: now };
      const start = previous === typed ? position + 1 : 0;
      const ordered = [...enabled.slice(start), ...enabled.slice(0, start)];
      const next = ordered.find(index => visible[index].label.toLocaleLowerCase().startsWith(prefix));
      if (open && next !== undefined) setActive(next);
      else if (!open) show(next);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const activeId = open && active >= 0 && visible[active] ? id + '-' + active : undefined;
  const options = visible.map((choice, index) => <span key={choice.value} id={id + '-' + index} role="option"
    aria-selected={choice.value === choices[current]?.value} aria-disabled={choice.disabled || undefined} data-active={index === active}
    onMouseDown={event => event.preventDefault()} onClick={event => {
      event.preventDefault();
      choose(index);
    }}>
    <span className="ap-select-check" aria-hidden="true">{choice.value === choices[current]?.value ? '✓' : ''}</span>
    <span>{choice.label}</span>
  </span>);

  return <span className="ap-select">
    <button type="button" id={triggerId} ref={trigger} className="ap-select-trigger" role="combobox"
      aria-label={label} aria-describedby={description} aria-expanded={open} aria-controls={id}
      aria-activedescendant={searchLabel ? undefined : activeId}
      disabled={disabled || !choices.some(choice => !choice.disabled)} onKeyDown={keyboard}
      onBlur={event => { if (!popup.current?.contains(event.relatedTarget)) close(); }}
      onClick={() => { if (open) close(); else show(); }}>
      <span className="ap-select-value">{choices[current]?.label || 'Chọn mục'}</span>
      <span className="ap-select-chevron" aria-hidden="true" />
    </button>
    {name && <input type="hidden" name={name} value={choices[current]?.value ?? ''} disabled={disabled || current < 0} />}
    <span ref={popup} id={searchLabel ? undefined : id} popover="auto" role={searchLabel ? undefined : 'listbox'}
      aria-label={searchLabel ? undefined : label ?? 'Tùy chọn'} className="ap-select-menu" data-searchable={Boolean(searchLabel)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
      onToggle={event => {
        if (!event.currentTarget.matches(':popover-open')) {
          setOpen(false);
          setQuery('');
          search.current.value = '';
        }
      }}>
      {searchLabel ? <>
        <input ref={searchInput} type="text" role="combobox" aria-label={searchLabel} placeholder={searchLabel}
          aria-autocomplete="list" aria-controls={id} aria-expanded={open} aria-activedescendant={activeId}
          value={query} onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={keyboard} />
        <span ref={list} id={id} role="listbox" aria-label={label ?? 'Tùy chọn'} className="ap-select-results">{options}</span>
        {!visible.length && <small role="status">Không tìm thấy lựa chọn phù hợp.</small>}
      </> : options}
    </span>
  </span>;
}
