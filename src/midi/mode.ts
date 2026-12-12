/**
 * Mode management with verification.
 *
 * A MODE CHANGE often receives ACK even when the panel does not actually reach the
 * requested edit state (observed on a dead-screen microX in a modal/menu state).
 * Therefore callers must not treat the ACK alone as proof: re-read MODE & STATE and
 * compare its first body byte.
 */
import { Fn, Mode, modeChange, parseReply, req } from '../core/sysex';
import { MidiLink, requestReply } from './link';

export interface EnsureModeResult {
  ok: boolean;
  mode?: number;
  attempts: number;
  already?: boolean;
  error?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Extract the *18 mode byte from a func-42 MODE AND STATE reply. */
export function modeFromState(msg: Uint8Array): number | null {
  return msg.length > 5 && msg[4] === Fn.ModeAndState ? (msg[5]! & 0x7f) : null;
}

export interface GlobalModeSettings {
  localControl: boolean;
  midiClock: 'Internal' | 'Ext-MIDI' | 'Ext-USB' | 'Auto';
  bankMap: 'KORG' | 'GM(2)';
  powerOnMode: 'Reset' | 'Memorize';
  receiveRealtime: boolean;
  programChange: boolean;
  bankChange: boolean;
  combinationChange: boolean;
  aftertouch: boolean;
  controlChange: boolean;
  noteFilter: 'ALL' | 'EVEN' | 'ODD' | 'unknown';
  memoryProtect: { label: string; protected: boolean }[];
}

/** Decode the GLOBAL-mode status bytes embedded in func-42 MODE AND STATE.
 * These settings are not present in the func-51 GLOBAL dump; func-42 is the
 * only documented live readout. No corresponding parameter-change write exists. */
export function globalSettingsFromState(msg: Uint8Array): GlobalModeSettings | null {
  if (msg.length < 10 || msg[4] !== Fn.ModeAndState) return null;
  const ss = msg[7] ?? 0;
  const ff = msg[8] ?? 0;
  const pp = msg[9] ?? 0;
  const noteFilterValue = (ff >> 5) & 0x03;
  return {
    localControl: !!(ss & 0x01),
    midiClock: (['Internal', 'Ext-MIDI', 'Ext-USB', 'Auto'] as const)[(ss >> 1) & 0x03]!,
    bankMap: ss & 0x10 ? 'GM(2)' : 'KORG',
    powerOnMode: ss & 0x20 ? 'Memorize' : 'Reset',
    receiveRealtime: !!(ss & 0x40),
    programChange: !!(ff & 0x01),
    bankChange: !!(ff & 0x02),
    combinationChange: !!(ff & 0x04),
    aftertouch: !!(ff & 0x08),
    controlChange: !!(ff & 0x10),
    noteFilter: noteFilterValue === 0 ? 'ALL' : noteFilterValue === 1 ? 'EVEN' : noteFilterValue === 2 ? 'ODD' : 'unknown',
    memoryProtect: ['Program', 'Combination', 'Multi', 'Drums', 'ArpeggioPattern', 'Ext.Control'].map((label, i) => ({ label, protected: !!(pp & (1 << i)) })),
  };
}

export function modeLabel(mode: number | null | undefined): string {
  switch (mode) {
    case Mode.CombiPlay: return 'COMBI PLAY';
    case Mode.CombiEdit: return 'COMBI EDIT';
    case Mode.ProgPlay: return 'PROG PLAY';
    case Mode.ProgEdit: return 'PROG EDIT';
    case Mode.Multi: return 'MULTI';
    case Mode.Global: return 'GLOBAL';
    case 0x7f: return 'DEMO';
    default: return mode == null ? 'unknown' : `mode ${mode}`;
  }
}

async function queryMode(link: MidiLink, channel: number, timeoutMs: number): Promise<number | null> {
  const reply = await requestReply(
    link,
    req.modeState(channel),
    (m) => modeFromState(m) !== null,
    timeoutMs,
  );
  return modeFromState(reply);
}

/**
 * Ensure the synth is in `mode`. Returns only after MODE & STATE confirms it.
 * Retries are intentional: fw 1.0.0 can ACK a mode change while remaining in PLAY
 * if its panel state is modal/stale; a later retry normally succeeds once the state settles.
 */
export async function ensureMode(
  link: MidiLink,
  channel: number,
  mode: Mode,
  opts: { attempts?: number; timeoutMs?: number } = {},
): Promise<EnsureModeResult> {
  const maxAttempts = opts.attempts ?? 3;
  const timeoutMs = opts.timeoutMs ?? 1000;
  let lastMode: number | undefined;
  let lastError: string | undefined;

  // own the wire for the whole retry loop — a concurrent poll/refresh must not
  // interleave its requests or steal a func-42 reply meant for verification
  const release = link.hold();
  try {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const current = await queryMode(link, channel, timeoutMs);
      if (current !== null) lastMode = current;
      if (current === mode) return { ok: true, mode: current, attempts: attempt, already: attempt === 1 };
    } catch (e) {
      lastError = `mode/state query failed: ${(e as Error).message}`;
    }

    let sendError: string | undefined;
    try {
      const reply = await requestReply(
        link,
        modeChange(channel, mode),
        (m) => m.length >= 5 && (m[4] === Fn.LoadCompleted || m[4] === Fn.LoadError),
        timeoutMs,
      );
      const parsed = parseReply(reply);
      if (parsed?.type === 'loadError') {
        sendError = `mode change NAC ${parsed.code}: ${parsed.reason}`;
      }
    } catch (e) {
      sendError = `mode change reply timeout: ${(e as Error).message}`;
    }
    if (sendError) lastError = sendError;

    // ACK means the command was consumed, not necessarily that the UI state machine finished.
    await sleep(60);
    try {
      const current = await queryMode(link, channel, timeoutMs);
      if (current !== null) lastMode = current;
      if (current === mode) return { ok: true, mode: current, attempts: attempt };
    } catch (e) {
      lastError = `mode/state verification failed: ${(e as Error).message}`;
    }
  }

  return {
    ok: false,
    mode: lastMode,
    attempts: maxAttempts,
    error: lastError ?? `still in ${modeLabel(lastMode)} after ${maxAttempts} attempts`,
  };
  } finally {
    release();
  }
}

export const ensureProgEdit = (link: MidiLink, channel: number, opts?: { attempts?: number; timeoutMs?: number }) =>
  ensureMode(link, channel, Mode.ProgEdit, opts);
