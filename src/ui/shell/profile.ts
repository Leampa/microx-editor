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
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `patch7a-workspace-${now.toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** restore app keys from a workspace/profile file. Merges — never deletes keys the file does not mention. */
export function importWorkspaceText(text: string): { restored: number } | null {
  try {
    const raw = JSON.parse(text) as { kind?: string; keys?: Record<string, string> };
    if ((raw.kind !== WORKSPACE_KIND && raw.kind !== LEGACY_PROFILE_KIND) || typeof raw.keys !== 'object' || !raw.keys) return null;
    let restored = 0;
    for (const [k, v] of Object.entries(raw.keys)) {
      if (!isWorkspaceKey(k) || typeof v !== 'string') continue;
      try {
        localStorage.setItem(k, v);
        restored++;
      } catch {
        /* quota — skip */
      }
    }
    return { restored };
  } catch {
    return null;
  }
}
