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
 * - "Customize" affordance toggles visibility per module and resets layout.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, DragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ModuleCard } from './ModuleCard';
import { Switch } from './Switch';

export interface ModuleDef {
  id: string;
  title: string;
  subtitle?: string;
  /** explanation for the header (i) popover */
  info?: string;
  /** span the full grid width (large editors/viewers) */
  wide?: boolean;
  /** hint for a compact module; currently visual metadata only */
  narrow?: boolean;
  render: () => ReactNode;
}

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
    return { order, hidden };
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

/** Merge a persisted layout with the current module ids, dropping stale data. */
export function reconcileLayout(saved: Layout | null, ids: string[]): Layout {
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
  }
  return { order, hidden };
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
export function setModuleHidden(storageKey: string, id: string, hidden: boolean): void {
  // work against the raw persisted layout so unknown ids survive the round-trip
  const raw = loadLayout(storageKey) ?? { order: [], hidden: [] };
  const hiddenList = hidden
    ? [...new Set([...raw.hidden, id])]
    : raw.hidden.filter((x) => x !== id);
  writeLayout(storageKey, { order: raw.order, hidden: hiddenList });
}

/** Move a module one position earlier/later in a stored layout. */
export function moveModule(storageKey: string, ids: string[], id: string, delta: -1 | 1): void {
  const current = reconcileLayout(loadLayout(storageKey), ids);
  const idx = current.order.indexOf(id);
  const target = idx + delta;
  if (idx === -1 || target < 0 || target >= current.order.length) return;
  const order = [...current.order];
  order.splice(idx, 1);
  order.splice(target, 0, id);
  writeLayout(storageKey, { order, hidden: current.hidden });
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
export function useModuleLayout(storageKey: string, ids: string[]): Layout {
  const idsKey = ids.join(',');
  return useSyncExternalStore(
    (listener) => subscribeLayout(storageKey, listener),
    () => {
      const raw = loadLayout(storageKey);
      const rawKey = `${idsKey}|${JSON.stringify(raw)}`;
      const cached = snapshotCache.get(storageKey);
      if (cached && cached.rawKey === rawKey) return cached.layout;
      const layout = reconcileLayout(raw, ids);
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
  const ids = useMemo(() => uniqueModules.map((m) => m.id), [uniqueModules]);
  const byId = useMemo(() => new Map(uniqueModules.map((m) => [m.id, m])), [uniqueModules]);

  const layout = useModuleLayout(storageKey, ids);
  // latest-layout mirror for the drag handlers — written in an effect, never
  // during render, so the component stays React-Compiler safe
  const layoutRef = useRef(layout);
  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; before: boolean } | null>(null);
  const [customizing, setCustomizing] = useState(false);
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
    commit({ order, hidden: current.hidden });
    // the moved grip keeps focus because React reuses the keyed DOM node
    announceMove(id, order);
  };

  const reorderDuringDrag = (targetId: string, before: boolean) => {
    if (!dragId) return;
    const current = layoutRef.current;
    const next = moveRelative(current.order, dragId, targetId, before);
    if (!sameOrder(next, current.order)) {
      writeLayout(storageKey, { order: next, hidden: current.hidden });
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

  const setHidden = (id: string, hide: boolean) => {
    const current = layoutRef.current;
    const hidden = hide ? [...current.hidden, id] : current.hidden.filter((x) => x !== id);
    commit({ order: current.order, hidden });
  };

  const resetLayout = () => {
    resetModuleLayout(storageKey);
  };

  const visible = layout.order.filter((id) => !layout.hidden.includes(id) && byId.has(id));
  const hiddenCount = layout.hidden.length;

  const gridStyle = {
    '--mx-grid-min-col': `${minColumnWidth}px`,
    '--mx-grid-gap': `${gap}px`,
  } as CSSProperties;

  return (
    <div className="mx-grid-root">
      <div className="mx-sr-only" aria-live="polite">{announcement}</div>
      <div className={`mx-grid-inner${className ? ` ${className}` : ''}`}>
        <div className="mx-grid-toolbar">
          <button
            type="button"
            className={`mx-btn mx-btn-small mx-grid-customize${customizing ? ' mx-active' : ''}`}
            aria-expanded={customizing}
            onClick={() => setCustomizing((v) => !v)}
          >
            Customize
          </button>
          {hiddenCount > 0 && <span className="mx-grid-hidden-count">{hiddenCount} hidden</span>}
          <button type="button" className="mx-btn mx-btn-small mx-grid-reset" onClick={resetLayout}>
            Reset layout
          </button>
        </div>

        {customizing && (
          <div className="mx-grid-panel" role="group" aria-label="Customize modules">
            {layout.order.map((id) => {
              const mod = byId.get(id);
              if (!mod) return null;
              const pos = layout.order.indexOf(id);
              return (
                <div key={id} className="mx-grid-panel-row">
                  <span className="mx-grid-panel-moves">
                    <button
                      type="button"
                      className="mx-grid-move"
                      aria-label={`Move ${mod.title} earlier`}
                      disabled={pos === 0}
                      onClick={() => moveOne(id, -1)}
                    >▲</button>
                    <button
                      type="button"
                      className="mx-grid-move"
                      aria-label={`Move ${mod.title} later`}
                      disabled={pos === layout.order.length - 1}
                      onClick={() => moveOne(id, 1)}
                    >▼</button>
                  </span>
                  <Switch
                    size="sm"
                    checked={!layout.hidden.includes(id)}
                    onChange={(on) => setHidden(id, !on)}
                    label={mod.title}
                  />
                </div>
              );
            })}
            <div className="mx-grid-panel-foot">
              <button type="button" className="mx-btn mx-btn-small" onClick={resetLayout}>
                Reset layout
              </button>
            </div>
          </div>
        )}

        {visible.length === 0 ? (
          <div className="mx-grid-empty">
            All modules are hidden. Use <strong>Customize</strong> to bring them back.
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
                  className={`mx-grid-cell${mod.wide ? ' mx-grid-cell-wide' : ''}${dragId === id ? ' mx-grid-cell-dragging' : ''}${dropClass}`}
                  onDragOver={(e) => onCellDragOver(e, id)}
                  onDrop={(e) => {
                    e.preventDefault();
                    endDrag();
                  }}
                >
                  <ModuleCard
                    title={mod.title}
                    subtitle={mod.subtitle}
                    info={mod.info}
                    collapsible={collapsible}
                    dragging={dragId === id}
                    dragHandleProps={gripProps(id)}
                  >
                    {mod.render()}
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
