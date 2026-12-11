/** Thin promise wrapper over Web MIDI: one input + one output, SysEx enabled. */

export interface MidiPortInfo { id: string; name: string; manufacturer: string }

export class MidiLink {
  private access: MIDIAccess | null = null;
  input: MIDIInput | null = null;
  output: MIDIOutput | null = null;
  private listeners = new Set<(data: Uint8Array) => void>();

  static supported(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  async enable(): Promise<void> {
    this.access = await navigator.requestMIDIAccess({ sysex: true });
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
 */
export function requestReply(
  link: MidiLink,
  request: Uint8Array,
  match: (msg: Uint8Array) => boolean,
  timeoutMs = 2000,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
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
    link.send(request);
  });
}
