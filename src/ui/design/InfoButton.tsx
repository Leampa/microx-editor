/**
 * Small circular (i) button that toggles an accessible popover explanation.
 * Closes on Escape, on outside pointer-down, or when toggled again. Positioned
 * below the button by default, flips horizontal alignment with `align`.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface InfoButtonProps {
  /** popover content — plain string or rich nodes */
  children: ReactNode;
  /** optional heading inside the popover */
  title?: string;
  /** horizontal alignment of the popover relative to the button */
  align?: 'start' | 'end';
  /** accessible label override */
  ariaLabel?: string;
}

export function InfoButton({ children, title, align = 'start', ariaLabel }: InfoButtonProps): ReactNode {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span className="mx-info" ref={rootRef}>
      <button
        type="button"
        className={`mx-info-btn${open ? ' mx-open' : ''}`}
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={ariaLabel ?? (title ? `About: ${title}` : 'More information')}
        onClick={() => setOpen((v) => !v)}
      >
        i
      </button>
      {open && (
        <span className={`mx-info-pop mx-info-${align}`} id={popoverId} role="note">
          {title && <span className="mx-info-title">{title}</span>}
          <span className="mx-info-body">{children}</span>
        </span>
      )}
    </span>
  );
}
