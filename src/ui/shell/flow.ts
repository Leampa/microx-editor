/** Pure first-run/demo/session flow decisions, kept separate for offline tests. */

export function hasDemoDeepLink(search: string, hash: string): boolean {
  return new URLSearchParams(search).has('demo') || hash === '#demo';
}

export function shouldAutoConnect(input: {
  autoConnect: boolean;
  permission: PermissionState | 'unsupported' | null;
  search: string;
  hash: string;
}): boolean {
  return input.autoConnect && input.permission === 'granted' && !hasDemoDeepLink(input.search, input.hash);
}

export function canEnterDemo(input: { demoActive: boolean; connected: boolean; connecting: boolean }): boolean {
  return !input.demoActive && !input.connected && !input.connecting;
}

export function sessionRestoreVisible(input: { dirty: boolean; dismissed: boolean; restored: boolean; editorOpen?: boolean }): boolean {
  return input.dirty && !input.dismissed && !input.restored;
}

export function autosaveAllowed(input: { demoActive: boolean; patchKind: string }): boolean {
  return !input.demoActive && input.patchKind === 'program';
}

/** Dedupe error toasts: same text inside 4 s, and never more than one error toast per second. */
export function createToastDeduper(now: () => number): (text: string) => boolean {
  const byText = new Map<string, number>();
  let lastAny = -Infinity;
  return (text: string) => {
    const t = now();
    const lastSame = byText.get(text);
    if (lastSame != null && t - lastSame < 4000) return false;
    if (t - lastAny < 1000) return false;
    byText.set(text, t);
    lastAny = t;
    return true;
  };
}

/** Latest-wins token: a later begin() invalidates every earlier token. */
export function createLatestGuard(): { begin(): { isCurrent(): boolean } } {
  let serial = 0;
  return {
    begin() {
      const mine = ++serial;
      return {
        isCurrent: () => mine === serial,
      };
    },
  };
}

/** Reconnect toast + auto-connect decision when a port comes back. */
export function reconnectPlan(input: {
  autoConnect: boolean;
  editorDirty: boolean;
  demoActive: boolean;
  connecting: boolean;
  disconnected: boolean;
}): { autoConnect: boolean; toast: string } {
  const auto = input.autoConnect && !input.editorDirty && !input.demoActive && !input.connecting && input.disconnected;
  return {
    autoConnect: auto,
    toast: auto ? 'Synth is back — reconnecting…' : 'Synth is back — press Retry to reconnect',
  };
}
