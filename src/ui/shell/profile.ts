/**
 * User profile: everything the app remembers in this browser, exportable as one file.
 *
 * Format answer: a single versioned JSON document (`minix-sync-profile`) holding every
 * `minix-sync:*` localStorage key — favorites, sequencer slots and current sketch, visualizer
 * collapse, module layouts, prefs. JSON because it is human-readable, diffable, future-proof
 * and merges cleanly; binary would buy nothing at this size (a few KB).
 *
 * IMPORTANT: the source of truth day-to-day is still the browser's localStorage. The file
 * is a backup/share artifact — clearing site data erases the live copy, the file restores it.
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

/** every app-owned key — the profile is format-versioned so future keys can migrate */
const PREFIX = 'minix-sync:';

export function exportProfile(): void {
  const keys: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) {
      const v = localStorage.getItem(k);
      if (v != null) keys[k] = v;
    }
  }
  const payload = { app: 'minix-sync', kind: 'profile', v: 1, exportedAt: new Date().toISOString(), keys };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'minix-sync-profile.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

/** restore app keys from a profile file. Merges — never deletes keys the file does not mention. */
export function importProfileText(text: string): { restored: number } | null {
  try {
    const raw = JSON.parse(text) as { kind?: string; keys?: Record<string, string> };
    if (raw.kind !== 'profile' || typeof raw.keys !== 'object' || !raw.keys) return null;
    let restored = 0;
    for (const [k, v] of Object.entries(raw.keys)) {
      if (!k.startsWith(PREFIX) || typeof v !== 'string') continue;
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
