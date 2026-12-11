/**
 * ModuleGrid — reorderable, hideable, responsive grid of module cards.
 *
 * - HTML5 drag & drop, initiated from the card grip; live-reorders with
 *   no-op suppression while dragging, persists on drag end.
 * - Keyboard reordering: focus the grip, arrows move the module.
 * - Order + hidden ids persist in localStorage under `storageKey`, through a
 *   tiny shared layout store (`useModuleLayout`/`setModuleHidden`/`resetModuleLayout`)
 *   so the Settings modal and the grid itself read one source of truth and
 *   same-tab subscribers update together.
 * - Robust against stale payloads: unknown ids are dropped, missing ids are
 *   appended in definition order, duplicates collapse.
 * - Visibility and reset customization lives in Settings → Workspace; the grid
 *   itself stays clean and only renders the current arrangement.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, DragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ModuleCard } from './ModuleCard';
import { ErrorBoundary } from '../shell/ErrorBoundary';

export interface ModuleDef {
  id: string;
  title: string;
  subtitle?: string;
  /** explanation for the header (i) popover */
  info?: ReactNode;
  /** span the full grid width (large editors/viewers) */
  wide?: boolean;
  /** hint for a compact module; currently visual metadata only */
  narrow?: boolean;
  /** hidden in the factory-default layout, before the user stores any customization */
  defaultHidden?: boolean;
  /** small pill next to the title — "beta" for half-verified features, "dev" for tooling */
  badge?: string;
  render: () => ReactNode;
}

/** Minimum layout metadata needed by the shared layout store. */
export type LayoutModuleRef = string | { id: string; defaultHidden?: boolean };

export interface ModuleGridProps {
  modules: ModuleDef[];
  /** localStorage key for order/hidden persistence */
  storageKey: string;
  /** minimum column width in px before the grid wraps (default 300) */
  minColumnWidth?: number;
  gap?: number;
  className?: string;
  /** cards collapsible by default (default true) */
  collapsible?: boolean;
}

interface Layout {
  order: string[];
  hidden: string[];
  /** per-module column span override: 1 = one column, 2 = two columns, 3 = full row.
   *  Absent = the module def's own `wide` flag decides (wide → full, else 1). */
  spans?: Record<string, number>;
}

const VERSION = 1;

function loadLayout(storageKey: string): Layout | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    const order = Array.isArray(p.order) ? p.order.filter((x): x is string => typeof x === 'string') : [];
    const hidden = Array.isArray(p.hidden) ? p.hidden.filter((x): x is string => typeof x === 'string') : [];
    let spans: Record<string, number> | undefined;
    if (typeof p.spans === 'object' && p.spans !== null) {
      spans = {};
      for (const [k, v] of Object.entries(p.spans as Record<string, unknown>)) {
        if (typeof v === 'number' && v >= 1 && v <= 3) spans[k] = Math.round(v);
      }
      if (Object.keys(spans).length === 0) spans = undefined;
    }
    return { order, hidden, spans };
  } catch {
    return null;
  }
}

function saveLayout(storageKey: string, layout: Layout): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ v: VERSION, ...layout }));
  } catch {
    /* quota / privacy mode — layout simply won't persist */
  }
}

function normalizeModuleRefs(refs: readonly LayoutModuleRef[]): { ids: string[]; defaultHidden: Set<string> } {
  const ids: string[] = [];
  const defaultHidden = new Set<string>();
  for (const ref of refs) {
    const id = typeof ref === 'string' ? ref : ref.id;
    if (!ids.includes(id)) ids.push(id);
    if (typeof ref !== 'string' && ref.defaultHidden) defaultHidden.add(id);
  }
  return { ids, defaultHidden };
}

/** Merge a persisted layout with the current module ids, dropping stale data. */
export function reconcileLayout(saved: Layout | null, refs: readonly LayoutModuleRef[]): Layout {
  const { ids, defaultHidden } = normalizeModuleRefs(refs);
  const known = new Set(ids);
  const order: string[] = [];
  if (saved) {
    for (const id of saved.order) {
      if (known.has(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of ids) {
    if (!order.includes(id)) order.push(id);
  }
  const hidden: string[] = [];
  if (saved) {
    for (const id of saved.hidden) {
      if (known.has(id) && !hidden.includes(id)) hidden.push(id);
    }
  } else {
    // Factory-default layout only: opt-in modules start hidden. As soon as any
    // layout is stored, the user's explicit hidden list is the whole truth.
    for (const id of ids) if (defaultHidden.has(id)) hidden.push(id);
  }
  let spans: Record<string, number> | undefined;
  if (saved?.spans) {
    for (const [id, span] of Object.entries(saved.spans)) {
      if (known.has(id)) {
        if (!spans) spans = {};
        spans[id] = span;
      }
    }
  }
  return { order, hidden, spans };
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/* ------------------------------------------------------------------------ */
/* Shared layout store — one source of truth per storageKey                  */
/* ------------------------------------------------------------------------ */

const storeListeners = new Map<string, Set<() => void>>();
// stable-snapshot cache: useSyncExternalStore requires a referentially stable
// snapshot between mutations, so cache by serialized layout + joined ids
const snapshotCache = new Map<string, { rawKey: string; layout: Layout }>();

function emitLayout(storageKey: string): void {
  snapshotCache.delete(storageKey);
  for (const l of storeListeners.get(storageKey) ?? []) l();
}

function subscribeLayout(storageKey: string, listener: () => void): () => void {
  let set = storeListeners.get(storageKey);
  if (!set) {
    set = new Set();
    storeListeners.set(storageKey, set);
  }
  set.add(listener);
  return () => set!.delete(listener);
}

function writeLayout(storageKey: string, layout: Layout): void {
  saveLayout(storageKey, layout);
  emitLayout(storageKey);
}

/** Hide or show one module in a stored layout (used by Settings and the grid). */
export function setModuleHidden(storageKey: string, id: string, hidden: boolean, refs?: readonly LayoutModuleRef[]): void {
  // work against the raw persisted layout so unknown ids survive the round-trip;
  // the first write materializes factory-default hidden ids when callers pass refs
  const raw = loadLayout(storageKey) ?? (refs ? reconcileLayout(null, refs) : { order: [], hidden: [] });
  const hiddenList = hidden
    ? [...new Set([...raw.hidden, id])]
    : raw.hidden.filter((x) => x !== id);
  writeLayout(storageKey, { order: raw.order, hidden: hiddenList, spans: raw.spans });
}

/** Override one module's column span (1 = column, 2 = two columns, 3 = full row).
 *  Pass 0/undefined-ish values as `null` to clear the override and fall back
 *  to the module def's own `wide` flag. */
export function setModuleSpan(storageKey: string, id: string, span: number | null, refs?: readonly LayoutModuleRef[]): void {
  const raw = loadLayout(storageKey) ?? (refs ? reconcileLayout(null, refs) : { order: [], hidden: [] });
  const spans = { ...(raw.spans ?? {}) };
  if (span === null) delete spans[id];
  else spans[id] = Math.min(3, Math.max(1, Math.round(span)));
  writeLayout(storageKey, {
    order: raw.order,
    hidden: raw.hidden,
    spans: Object.keys(spans).length > 0 ? spans : undefined,
  });
}

/** Move a module one position earlier/later in a stored layout. */
export function moveModule(storageKey: string, ids: readonly LayoutModuleRef[], id: string, delta: -1 | 1): void {
  const current = reconcileLayout(loadLayout(storageKey), ids);
  const idx = current.order.indexOf(id);
  const target = idx + delta;
  if (idx === -1 || target < 0 || target >= current.order.length) return;
  const order = [...current.order];
  order.splice(idx, 1);
  order.splice(target, 0, id);
  writeLayout(storageKey, { order, hidden: current.hidden, spans: current.spans });
}

/** Move `dragId` directly before/after `targetId` in a stored layout. */
export function moveModuleRelative(storageKey: string, ids: readonly LayoutModuleRef[], dragId: string, targetId: string, before: boolean): void {
  const current = reconcileLayout(loadLayout(storageKey), ids);
  const next = moveRelative(current.order, dragId, targetId, before);
  if (!sameOrder(next, current.order)) writeLayout(storageKey, { order: next, hidden: current.hidden, spans: current.spans });
}

/** Reset a stored layout to the default order with nothing hidden. */
export function resetModuleLayout(storageKey: string): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    /* ignore */
  }
  emitLayout(storageKey);
}

/** Subscribe to the reconciled layout for a storageKey — updates live across the tab. */
export function useModuleLayout(storageKey: string, refs: readonly LayoutModuleRef[]): Layout {
  const refsKey = refs.map((ref) => typeof ref === 'string' ? `${ref}:` : `${ref.id}:${ref.defaultHidden ? 'h' : ''}`).join(',');
  return useSyncExternalStore(
    (listener) => subscribeLayout(storageKey, listener),
    () => {
      const raw = loadLayout(storageKey);
      const rawKey = `${refsKey}|${JSON.stringify(raw)}`;
      const cached = snapshotCache.get(storageKey);
      if (cached && cached.rawKey === rawKey) return cached.layout;
      const layout = reconcileLayout(raw, refs);
      snapshotCache.set(storageKey, { rawKey, layout });
      return layout;
    },
  );
}

/** Insert `dragId` before/after `targetId` in `order`; no-op-safe. */
function moveRelative(order: string[], dragId: string, targetId: string, before: boolean): string[] {
  if (dragId === targetId) return order;
  const without = order.filter((id) => id !== dragId);
  let idx = without.indexOf(targetId);
  if (idx === -1) return order;
  if (!before) idx += 1;
  without.splice(idx, 0, dragId);
  return without;
}

/** Reading-order aware before/after decision for a grid cell. */
function insertionBefore(x: number, y: number, rect: DOMRect): boolean {
  const midY = rect.top + rect.height / 2;
  const midX = rect.left + rect.width / 2;
  const sameRow = Math.abs(y - midY) < rect.height / 2;
  if (sameRow) return x < midX;
  return y < midY;
}

function spanClass(wide: boolean, override: number | undefined): string {
  const span = override ?? (wide ? 3 : 1);
  if (span >= 3) return ' mx-grid-cell-wide';
  if (span === 2) return ' mx-grid-cell-span2';
  return '';
}

function ModuleBody({ render }: { render: () => ReactNode }): ReactNode {
  return render();
}

function moduleCrashFallback(_error: Error, retry: () => void): ReactNode {
  return (
    <div className="mx-module-crash" role="alert">
      <span>This module crashed —</span>
      <button type="button" className="mx-btn mx-btn-small" onClick={retry}>Retry</button>
    </div>
  );
}

export function ModuleGrid({
  modules,
  storageKey,
  minColumnWidth = 300,
  gap = 12,
  className,
  collapsible = true,
}: ModuleGridProps): ReactNode {
  // collapse duplicate definitions — first one wins
  const uniqueModules = useMemo(() => {
    const seen = new Set<string>();
    return modules.filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
  }, [modules]);
  const byId = useMemo(() => new Map(uniqueModules.map((m) => [m.id, m])), [uniqueModules]);

  const layout = useModuleLayout(storageKey, uniqueModules);
  // latest-layout mirror for the drag handlers — written in an effect, never
  // during render, so the component stays React-Compiler safe
  const layoutRef = useRef(layout);
  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const commit = (next: Layout) => {
    writeLayout(storageKey, next);
  };

  const announceMove = (id: string, order: string[]) => {
    const mod = byId.get(id);
    setAnnouncement(`Moved ${mod?.title ?? id} to position ${order.indexOf(id) + 1} of ${order.length}`);
  };

  const moveOne = (id: string, delta: -1 | 1) => {
    const current = layoutRef.current;
    const idx = current.order.indexOf(id);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= current.order.length) return;
    const order = [...current.order];
    order.splice(idx, 1);
    order.splice(target, 0, id);
    commit({ order, hidden: current.hidden, spans: current.spans });
    // the moved grip keeps focus because React reuses the keyed DOM node
    announceMove(id, order);
  };

  const reorderDuringDrag = (targetId: string, before: boolean) => {
    if (!dragId) return;
    const current = layoutRef.current;
    const next = moveRelative(current.order, dragId, targetId, before);
    if (!sameOrder(next, current.order)) {
      writeLayout(storageKey, { order: next, hidden: current.hidden, spans: current.spans });
    }
  };

  const endDrag = () => {
    if (dragId) saveLayout(storageKey, layoutRef.current);
    setDragId(null);
    setDropTarget(null);
  };

  const onCellDragOver = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragId === targetId) {
      setDropTarget(null);
      return;
    }
    const before = insertionBefore(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    setDropTarget({ id: targetId, before });
    reorderDuringDrag(targetId, before);
  };

  const gripProps = (id: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent<HTMLButtonElement>) => {
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
      const card = e.currentTarget.closest('.mx-card');
      if (card instanceof HTMLElement) {
        const rect = card.getBoundingClientRect();
        try {
          e.dataTransfer.setDragImage(card, e.clientX - rect.left, e.clientY - rect.top);
        } catch {
          /* some browsers restrict setDragImage — default image is fine */
        }
      }
      setDragId(id);
    },
    onDragEnd: endDrag,
    onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        moveOne(id, -1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        moveOne(id, 1);
      }
    },
  });

  const visible = layout.order.filter((id) => !layout.hidden.includes(id) && byId.has(id));

  const gridStyle = {
    '--mx-grid-min-col': `${minColumnWidth}px`,
    '--mx-grid-gap': `${gap}px`,
  } as CSSProperties;

  return (
    <div className="mx-grid-root">
      <div className="mx-sr-only" aria-live="polite">{announcement}</div>
      <div className={`mx-grid-inner${className ? ` ${className}` : ''}`}>
        {visible.length === 0 ? (
          <div className="mx-grid-empty">
            All modules are hidden. Use <strong>Settings → Workspace</strong> to bring them back.
          </div>
        ) : (
          <div className="mx-grid-cells" style={gridStyle}>
            {visible.map((id) => {
              const mod = byId.get(id);
              if (!mod) return null;
              const dropClass = dropTarget && dropTarget.id === id && dragId
                ? dropTarget.before ? ' mx-grid-cell-drop-before' : ' mx-grid-cell-drop-after'
                : '';
              return (
                <div
                  key={id}
                  className={`mx-grid-cell${spanClass(mod.wide ?? false, layout.spans?.[id])}${dragId === id ? ' mx-grid-cell-dragging' : ''}${dropClass}`}
                  onDragOver={(e) => onCellDragOver(e, id)}
                  onDrop={(e) => {
                    e.preventDefault();
                    endDrag();
                  }}
                >
                  <ModuleCard
                    title={mod.title}
                    badge={mod.badge}
                    subtitle={mod.subtitle}
                    info={mod.info}
                    collapsible={collapsible}
                    dragging={dragId === id}
                    dragHandleProps={gripProps(id)}
                  >
                    <ErrorBoundary fallback={moduleCrashFallback}>
                      <ModuleBody render={mod.render} />
                    </ErrorBoundary>
                  </ModuleCard>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
