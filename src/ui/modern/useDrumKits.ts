/** Lazy access to the drum-kit table data (2.8k lines) so the main chunk stays small. */
import { useEffect, useState } from 'react';

export interface DrumKitData {
  drumKitName: (kit: number | null | undefined) => string | null;
  drumKitRows: (kit: number | null | undefined) => import('../../core/drumkits').DrumMapRow[];
}

let cache: DrumKitData | null = null;
let pending: Promise<DrumKitData> | null = null;

export function loadDrumKits(): Promise<DrumKitData> {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = import('../../core/drumkits').then((m) => {
      cache = { drumKitName: m.drumKitName, drumKitRows: m.drumKitRows };
      return cache;
    });
  }
  return pending;
}

/** null until the data chunk arrives; consumers render fallback labels first. */
export function useDrumKits(): DrumKitData | null {
  const [kit, setKit] = useState<DrumKitData | null>(cache);
  useEffect(() => {
    if (cache) return;
    let live = true;
    void loadDrumKits().then((d) => { if (live) setKit(d); });
    return () => { live = false; };
  }, []);
  return kit;
}
