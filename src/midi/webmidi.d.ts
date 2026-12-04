// Minimal Web MIDI API types (not yet in TypeScript's lib.dom).
export {};

declare global {
  interface MIDIOptions { sysex?: boolean; software?: boolean }
  interface MIDIOutput {
    id: string; name?: string; manufacturer?: string; state: string;
    send(data: number[] | Uint8Array, timestamp?: number): void;
  }
  interface MIDIInput {
    id: string; name?: string; manufacturer?: string; state: string;
    onmidimessage: ((e: MIDIMessageEvent) => void) | null;
  }
  interface MIDIMessageEvent extends Event { data: Uint8Array }
  interface MIDIInputMap extends Map<string, MIDIInput> {}
  interface MIDIOutputMap extends Map<string, MIDIOutput> {}
  interface MIDIAccess {
    inputs: MIDIInputMap;
    outputs: MIDIOutputMap;
    onstatechange: ((e: Event) => void) | null;
  }
  interface Navigator {
    requestMIDIAccess(options?: MIDIOptions): Promise<MIDIAccess>;
  }
}
