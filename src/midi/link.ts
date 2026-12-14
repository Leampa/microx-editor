/** Thin promise wrapper over Web MIDI: one input + one output, SysEx enabled. */

export interface MidiPortInfo { id: string; name: string; manufacturer: string }

export interface PortStateEvent {
  kind: 'disconnected' | 'reconnected';
  port: 'input' | 'output';
  name: string;
  id: string;
}

export class MidiLink {
  private access: MIDIAccess | null = null;
  input: MIDIInput | null = null;
  output: MIDIOutput | null = null;
  private listeners = new Set<(data: Uint8Array) => void>();
  private portStateListeners = new Set<(e: PortStateEvent) => void>();
  /** names of the last opened pair — reconnections re-resolve by name because ids change */
  lastOpen: { inName: string; outName: string } | null = null;
  private holdCount = 0;
  /** wall-clock of the last SysEx request sent through requestReply — enforces spacing */
  lastRequestAt = 0;
  /** wall-clock of the last request sent per request function code (byte 4 of the frame).
   *  Spontaneous-message detectors use this to tell solicited replies apart from
   *  panel-driven traffic (the microX spontaneously dumps the edit buffer on panel
   *  program changes, and those must not be confused with our own request replies). */
  readonly lastRequestAtByFn = new Map<number, number>();

  static supported(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  /**
   * true on iPhone/iPad — where Web MIDI can never exist: WebKit does not
   * implement it (and has said it will not), and every iOS browser is WebKit
   * underneath per Apple's store rules, so no browser switch helps. iPadOS
   * 13+ reports as Macintosh and is only distinguishable by touch points.
   */
  static isIOSWebKit(): boolean {
    if (typeof navigator === 'undefined') return false;
    if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
    return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  }

  async enable(): Promise<void> {
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = (e) => this.handleStateChange(e);
  }

  /** true while a long operation (mode switch, dump, backup) owns the wire — polls must skip */
  get isHeld(): boolean { return this.holdCount > 0; }

  /** Re-entrant wire hold: nested holders each release their own token. */
  hold(): () => void {
    this.holdCount++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.holdCount = Math.max(0, this.holdCount - 1);
    };
  }

  onPortState(fn: (e: PortStateEvent) => void): () => void {
    this.portStateListeners.add(fn);
    return () => this.portStateListeners.delete(fn);
  }

  private handleStateChange(e: MIDIConnectionEvent): void {
    const port = e.port;
    if (!port || (port.type !== 'input' && port.type !== 'output')) return;
    const name = port.name ?? port.id;
    if (port.state === 'disconnected') {
      const mine = (port.type === 'input' ? this.input : this.output);
      if (mine && mine.id === port.id) {
        this.emitPortState({ kind: 'disconnected', port: port.type, name, id: port.id });
      }
    } else if (port.state === 'connected' && this.lastOpen) {
      const want = port.type === 'input' ? this.lastOpen.inName : this.lastOpen.outName;
      if (name === want) {
        this.emitPortState({ kind: 'reconnected', port: port.type, name, id: port.id });
      }
    }
  }

  private emitPortState(ev: PortStateEvent): void {
    for (const fn of this.portStateListeners) fn(ev);
  }

  listInputs(): MidiPortInfo[] {
    if (!this.access) return [];
    return [...this.access.inputs.values()].map((p) => ({
      id: p.id, name: p.name ?? p.id, manufacturer: p.manufacturer ?? '',
    }));
  }

  listOutputs(): MidiPortInfo[] {
    if (!this.access) return [];
    return [...this.access.outputs.values()].map((p) => ({
      id: p.id, name: p.name ?? p.id, manufacturer: p.manufacturer ?? '',
    }));
  }

  open(inputId: string, outputId: string): void {
    if (!this.access) throw new Error('MIDI not enabled');
    this.close();
    this.input = this.access.inputs.get(inputId) ?? null;
    this.output = this.access.outputs.get(outputId) ?? null;
    if (!this.input || !this.output) throw new Error('port not found');
    this.lastOpen = { inName: this.input.name ?? this.input.id, outName: this.output.name ?? this.output.id };
    this.input.onmidimessage = (e) => {
      if (!e.data) return;
      const data = new Uint8Array(e.data);
      for (const fn of this.listeners) fn(data);
    };
  }

  close(): void {
    if (this.input) this.input.onmidimessage = null;
    this.input = null;
    this.output = null;
  }

  send(bytes: Uint8Array, at?: number): void {
    if (!this.output) throw new Error('no output open');
    if (at != null && Number.isFinite(at)) this.output.send(bytes, at);
    else this.output.send(bytes);
  }

  onMessage(fn: (data: Uint8Array) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/**
 * Send a SysEx and await the first reply matching `match`, with timeout.
 * Listens across message fragments: Web MIDI delivers one event per complete message on all major browsers.
 * Consecutive requests are spaced at least 30 ms apart — the microX drops back-to-back
 * SysEx requests (hardware-verified quirk). With `retries` the whole send/wait cycle
 * repeats on timeout; errors other than timeouts are not retried.
 */
export async function requestReply(
  link: MidiLink,
  request: Uint8Array,
  match: (msg: Uint8Array) => boolean,
  timeoutMs = 2000,
  opts: { retries?: number; retryDelayMs?: number; now?: () => number } = {},
): Promise<Uint8Array> {
  const retries = opts.retries ?? 0;
  const retryDelayMs = opts.retryDelayMs ?? 400;
  const now = opts.now ?? (() => Date.now());
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs);
    // hardware drops back-to-back requests — enforce a minimum gap between request sends
    const gap = now() - link.lastRequestAt;
    const wait = 30 - gap;
    if (wait > 0) await sleep(wait);
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          off();
          reject(new Error(`timeout after ${timeoutMs} ms waiting for reply`));
        }, timeoutMs);
        const off = link.onMessage((msg) => {
          if (msg[0] === 0xf0 && match(msg)) {
            clearTimeout(timer);
            off();
            resolve(msg);
          }
        });
        link.lastRequestAt = now();
        if (request.length > 4 && request[0] === 0xf0) link.lastRequestAtByFn.set(request[4]!, now());
        link.send(request);
      });
    } catch (e) {
      lastError = e as Error;
      if (!/timeout/.test(lastError.message)) throw lastError;
    }
  }
  throw lastError ?? new Error('request failed');
}
