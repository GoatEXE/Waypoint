import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { KebabHorizontalIcon } from '@primer/octicons-react';

export function ActionMenu({ label, children, className = '' }: { label: string; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    const menu = panel.current;
    if (!open || !menu || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, rect.right - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(6, rect.bottom + menu.offsetHeight + 10 > innerHeight ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!panel.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false);
    };
    const resize = () => setOpen(false);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('focusin', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('focusin', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  return <>
    <button type="button" className="icon-btn action-trigger" ref={trigger} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen(!open)}><KebabHorizontalIcon /></button>
    {open && createPortal(<div className={'thread-menu-pop action-pop ' + className} role="menu" aria-label={label} ref={panel} onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
        items[(items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }}>{children(close)}</div>, document.body)}
  </>;
}
