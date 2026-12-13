/**
 * Portable Patch7A workspace: everything the app remembers in this browser, exportable
 * as one versioned JSON file.
 *
 * The payload holds app-owned localStorage keys — favorites, sequencer slots and current
 * sketch, the current program edit-buffer autosave, visualizer collapse, module layout,
 * theme and shell prefs. JSON because it is human-readable, diffable, future-proof and
 * merges cleanly; binary would buy nothing at this size (a few KB).
 *
 * IMPORTANT: the source of truth day-to-day is still the browser's localStorage. The file
 * is a backup/share artifact — clearing site data erases the live copy, the file restores it.
 * It never transmits anything to the synth and never implies a flash write.
 */

import { parseSlots } from '../seq/types';
import { downloadBlob } from '../download';

export const FAVORITES_KEY = 'minix-sync:favorites';

export interface FavoriteEntry {
  /** stable identity: kind + slot label (factory slots never move) */
  key: string;
  name: string;
  addedAt: number;
}

export function readFavorites(): FavoriteEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]') as FavoriteEntry[];
    return Array.isArray(raw) ? raw.filter((f) => f && typeof f.key === 'string') : [];
  } catch {
    return [];
  }
}

export function writeFavorites(favs: FavoriteEntry[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favs));
  } catch {
    /* quota */
  }
}

export function toggleFavorite(entry: Omit<FavoriteEntry, 'addedAt'>): FavoriteEntry[] {
  const favs = readFavorites();
  const i = favs.findIndex((f) => f.key === entry.key);
  if (i >= 0) favs.splice(i, 1);
  else favs.push({ ...entry, addedAt: Date.now() });
  writeFavorites(favs);
  return favs;
}

/**
 * App-owned storage. Most keys predate the Patch7A rename and intentionally keep the
 * stable `minix-sync:` prefix so existing users do not lose data. A few older subsystem
 * keys did not use that prefix; include them explicitly instead of migrating live storage.
 */
const PREFIX = 'minix-sync:';
const EXTRA_KEYS = new Set([
  'microx-editor:theme',
  'modern-v2',
]);
const WORKSPACE_KIND = 'patch7a-workspace';
const LEGACY_PROFILE_KIND = 'profile';

function isWorkspaceKey(key: string): boolean {
  return key.startsWith(PREFIX) || EXTRA_KEYS.has(key);
}

export function exportWorkspace(): void {
  const keys: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && isWorkspaceKey(k)) {
      const v = localStorage.getItem(k);
      if (v != null) keys[k] = v;
    }
  }
  const now = new Date();
  const payload = { app: 'patch7a', kind: WORKSPACE_KIND, v: 2, exportedAt: now.toISOString(), keys };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `patch7a-workspace-${now.toISOString().slice(0, 10)}.json`);
}

/** remove only Patch7A-owned browser storage keys */
export function clearWorkspaceStorage(): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && isWorkspaceKey(key)) keys.push(key);
  }
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage may be unavailable — the reload fallback still works */
    }
  }
}

function validStoredJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function validSlotsDocument(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/** restore app keys from a workspace/profile file. Merges — never deletes keys the file does not mention. */
export function importWorkspaceText(text: string): { restored: number; skipped: number } | null {
  try {
    const raw = JSON.parse(text) as { kind?: string; keys?: unknown };
    if ((raw.kind !== WORKSPACE_KIND && raw.kind !== LEGACY_PROFILE_KIND) || typeof raw.keys !== 'object' || !raw.keys || Array.isArray(raw.keys)) return null;
    let restored = 0;
    let skipped = 0;
    for (const [k, v] of Object.entries(raw.keys as Record<string, unknown>)) {
      const valid = isWorkspaceKey(k)
        && typeof v === 'string'
        && v.length <= 2_000_000
        && validStoredJson(v)
        && (!k.endsWith('-slots') || validSlotsDocument(v));
      if (!valid) {
        skipped++;
        continue;
      }
      try {
        localStorage.setItem(k, k.endsWith('-slots') ? JSON.stringify(parseSlots(v)) : v);
        restored++;
      } catch {
        skipped++;
      }
    }
    return { restored, skipped };
  } catch {
    return null;
  }
}
