/**
 * FocusOverlay — shared fullscreen shell for grid focus mode (arp/seq).
 *
 * Orientation-agnostic: it simply takes over the viewport, so rotating the phone
 * naturally gives the wide layout without any Screen Orientation API forcing.
 * Portaled to document.body to escape card stacking contexts; locks body scroll,
 * traps Tab inside, closes on Escape/backdrop, and restores focus to whatever
 * opened it. Pure shell — the grid components own their content and editing logic.
 */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './focusoverlay.css';

export interface FocusOverlayProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

export function FocusOverlay({ title, onClose, children }: FocusOverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // focus the first interactive control inside, falling back to the panel itself
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey, true);
      returnFocus?.focus();
    };
  }, [onClose]);

  const trapTab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className="focus-overlay-backdrop"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="focus-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={trapTab}
      >
        <div className="focus-overlay-bar">
          <strong className="focus-overlay-title">{title}</strong>
          <button type="button" className="focus-overlay-close" onClick={onClose} aria-label="close focus mode">
            ✕ close
          </button>
        </div>
        <div className="focus-overlay-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
