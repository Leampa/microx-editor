/**
 * User preferences for the PATCH:7A shell — density, pinned header parameter,
 * discard confirmation, auto-connect. Module-level store + useSyncExternalStore,
 * persisted (versioned) in localStorage; density is applied to <html data-density>.
 */
import { useSyncExternalStore } from 'react';
import type { ParamField } from '../../core/spec';

export interface Prefs {
  density: 'comfortable' | 'compact';
  /** `${byte}:${repeat ?? 0}` of the spec field pinned in the header, or null */
  pinnedParam: string | null;
  confirmDiscard: boolean;
  autoConnect: boolean;
}

const DEFAULTS: Prefs = {
  density: 'comfortable',
  pinnedParam: null,
  confirmDiscard: true,
  autoConnect: true,
};

const STORAGE_KEY = 'minix-sync:prefs';
const STORAGE_VERSION = 1;

/** Stable key for a spec field, as stored in `prefs.pinnedParam`.
 *  Uses the spec id (`table:byte[.bit]`) — byte:repeat is NOT unique because
 *  bit-packed parameters share one byte (e.g. OCTAVE/RESOLUTION on byte 99),
 *  which both keyed pinned-param selects with duplicate React keys and
 *  resolved pinned bit-fields to the wrong parameter. */
export function fieldKey(f: ParamField): string {
  return f.id;
}

function load(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULTS };
    const p = parsed as Record<string, unknown>;
    return {
      density: p.density === 'compact' ? 'compact' : 'comfortable',
      pinnedParam: typeof p.pinnedParam === 'string' && /^\d+:\d+(\.\d+)?$/.test(p.pinnedParam) ? p.pinnedParam : null,
      confirmDiscard: typeof p.confirmDiscard === 'boolean' ? p.confirmDiscard : true,
      autoConnect: typeof p.autoConnect === 'boolean' ? p.autoConnect : true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(state: Prefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, ...state }));
  } catch {
    /* quota / privacy mode — prefs just won't persist */
  }
}

function applyDensity(state: Prefs): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.density = state.density;
}

let state: Prefs = load();
const listeners = new Set<() => void>();

function emit(): void {
  applyDensity(state);
  persist(state);
  for (const l of listeners) l();
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  if (state[key] === value) return;
  state = { ...state, [key]: value };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Non-reactive read — for click-time checks (confirm dialogs, auto-connect). */
export function getPrefs(): Prefs {
  return state;
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

// apply density as soon as this module is imported
applyDensity(state);
