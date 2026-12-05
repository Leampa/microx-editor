/**
 * Lightweight toast notifications — bottom-right stack, aria-live polite,
 * auto-dismiss (errors linger longer). Non-intrusive: compact width, offset
 * from the PERF rail collapse toggle.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export type ToastKind = 'ok' | 'info' | 'warn' | 'err';
export interface Toast { id: number; text: string; kind: ToastKind }

const ICONS: Record<ToastKind, string> = { ok: '✓', info: 'i', warn: '⚠', err: '✗' };

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = nextId.current++;
    setToasts((ts) => [...ts.slice(-4), { id, text, kind }]);
    const ttl = kind === 'err' ? 6000 : 3500;
    window.setTimeout(() => dismiss(id), ttl);
  }, [dismiss]);

  return { toasts, push, dismiss };
}

export function ToastStack({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }): ReactNode {
  const liveRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // announce the newest toast through the visually hidden live region
    const last = toasts.at(-1);
    if (last && liveRef.current) liveRef.current.textContent = last.text;
  }, [toasts]);

  return (
    <>
      <div ref={liveRef} className="mx-sr-only" aria-live="polite" />
      <div className="toast-stack" role="group" aria-label="Notifications">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span className="toast-icon" aria-hidden="true">{ICONS[t.kind]}</span>
            <span className="toast-text">{t.text}</span>
            <button type="button" className="toast-dismiss" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>×</button>
          </div>
        ))}
      </div>
    </>
  );
}
