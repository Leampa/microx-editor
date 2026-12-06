/**
 * Browser-session autosave for the RAM edit buffer.
 * This is deliberately app-level crash/refresh protection: it never talks to
 * MIDI and never implies that anything was written to the synth's flash.
 */

export const SESSION_STORAGE_KEY = 'minix-sync:session';
/** Program data is small (444 bytes); keep a hard ceiling so a corrupt/mistaken consumer cannot fill storage. */
export const SESSION_MAX_DATA_BYTES = 8192;

export interface SessionSnapshot {
  v: 1;
  savedAt: number;
  name: string;
  dirty: boolean;
  /** base64-encoded internal patch bytes */
  data: string;
}

function bytesToBase64(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 256) {
    binary += String.fromCharCode(...data.subarray(i, i + 256));
  }
  return btoa(binary);
}

function base64ToBytes(data: string): Uint8Array | null {
  try {
    const binary = atob(data);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function saveSessionSnapshot(input: { name: string; dirty: boolean; data: Uint8Array }): SessionSnapshot | null {
  if (input.data.length === 0 || input.data.length > SESSION_MAX_DATA_BYTES) return null;
  const snapshot: SessionSnapshot = {
    v: 1,
    savedAt: Date.now(),
    name: input.name,
    dirty: input.dirty,
    data: bytesToBase64(input.data),
  };
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(snapshot));
    return snapshot;
  } catch {
    /* quota / privacy mode — autosave is best-effort and must never interrupt editing */
    return null;
  }
}

export function loadSessionSnapshot(): SessionSnapshot | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    if (p.v !== 1) return null;
    if (typeof p.savedAt !== 'number' || !Number.isFinite(p.savedAt)) return null;
    if (typeof p.name !== 'string' || typeof p.dirty !== 'boolean' || typeof p.data !== 'string') return null;
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(p.data) || p.data.length > SESSION_MAX_DATA_BYTES * 2) return null;
    return { v: 1, savedAt: p.savedAt, name: p.name, dirty: p.dirty, data: p.data };
  } catch {
    return null;
  }
}

export function sessionSnapshotBytes(snapshot: SessionSnapshot): Uint8Array | null {
  const bytes = base64ToBytes(snapshot.data);
  if (!bytes || bytes.length === 0 || bytes.length > SESSION_MAX_DATA_BYTES) return null;
  return bytes;
}

export function clearSessionSnapshot(): void {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
