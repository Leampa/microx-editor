/**
 * Offline unit tests for MIDI link robustness (Lote D): hot-plug events, wire holds,
 * request spacing/retries and the latest-wins guard. Run: npx tsx tools/test-link.ts
 */
import { MidiLink, requestReply } from '../src/midi/link';
import { ensureMode, globalSettingsFromState } from '../src/midi/mode';
import { createLatestGuard } from '../src/ui/shell/flow';

let failures = 0;
function ok(cond: boolean, label: string): void {
  if (cond) console.log(`ok - ${label}`);
  else { console.log(`NOT OK - ${label}`); failures++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FakePort {
  constructor(public id: string, public name: string, public type: 'input' | 'output') {}
  state: 'connected' | 'disconnected' = 'connected';
  connection = 'open';
  onmidimessage: ((e: { data: Uint8Array }) => void) | null = null;
  sent: { bytes: Uint8Array; at: number }[] = [];
  send(bytes: Uint8Array, at?: number): void { this.sent.push({ bytes: bytes.slice(), at: at ?? performance.now() }); }
  /** test helper: deliver an inbound message */
  receive(data: Uint8Array): void { this.onmidimessage?.({ data }); }
}

class FakeAccess {
  inputs = new Map<string, FakePort>();
  outputs = new Map<string, FakePort>();
  onstatechange: ((e: { port: FakePort }) => void) | null = null;
  addInput(p: FakePort): void { this.inputs.set(p.id, p); }
  addOutput(p: FakePort): void { this.outputs.set(p.id, p); }
  fireState(port: FakePort): void { this.onstatechange?.({ port }); }
}

function wireLink(): { link: MidiLink; access: FakeAccess; inp: FakePort; out: FakePort } {
  const link = new MidiLink();
  const access = new FakeAccess();
  const inp = new FakePort('in-1', 'microX KEYBOARD', 'input');
  const out = new FakePort('out-1', 'microX SOUND', 'output');
  access.addInput(inp);
  access.addOutput(out);
  // inject the fake access as if enable() had run, including the statechange hookup
  (link as unknown as { access: FakeAccess }).access = access;
  access.onstatechange = (e) => (link as unknown as { handleStateChange(e: unknown): void }).handleStateChange(e);
  link.open('in-1', 'out-1');
  return { link, access, inp, out };
}

async function main(): Promise<void> {
  // --- port state events ------------------------------------------------------
  {
    const { link, access, inp } = wireLink();
    const events: string[] = [];
    link.onPortState((e) => events.push(`${e.kind}:${e.port}:${e.name}`));
    inp.state = 'disconnected';
    access.fireState(inp);
    ok(events.length === 1 && events[0]!.startsWith('disconnected:input:microX KEYBOARD'), 'statechange: disconnect of the open input emits');
    // an unrelated port must not emit
    const other = new FakePort('in-9', 'some other device', 'input');
    other.state = 'disconnected';
    access.fireState(other);
    ok(events.length === 1, 'statechange: unrelated port disconnect ignored');
  }
  {
    const { link, access } = wireLink();
    const events: string[] = [];
    link.onPortState((e) => events.push(`${e.kind}:${e.port}:${e.id}`));
    // reconnection with a NEW id but the same name — ids change on re-enumeration
    const reborn = new FakePort('in-42', 'microX KEYBOARD', 'input');
    access.addInput(reborn);
    access.fireState(reborn);
    ok(events.length === 1 && events[0] === 'reconnected:input:in-42', 'statechange: reconnect re-resolves by name with a changed id');
    const stranger = new FakePort('in-43', 'unrelated', 'input');
    access.fireState(stranger);
    ok(events.length === 1, 'statechange: unrelated reconnect ignored');
  }

  // --- hold() re-entrancy -----------------------------------------------------
  {
    const { link } = wireLink();
    ok(!link.isHeld, 'hold: initially free');
    const r1 = link.hold();
    const r2 = link.hold();
    ok(link.isHeld, 'hold: held after two holders');
    r1();
    ok(link.isHeld, 'hold: still held after first release (re-entrant)');
    r2();
    ok(!link.isHeld, 'hold: free after all releases');
    r2(); // double release must not go negative
    ok(!link.isHeld, 'hold: double release is a no-op');
  }

  // --- requestReply retries ---------------------------------------------------
  {
    const { link, out, inp } = wireLink();
    let sends = 0;
    const origSend = out.send.bind(out);
    out.send = (bytes: Uint8Array, at?: number) => {
      sends++;
      origSend(bytes, at);
      // answer only the second request — the first times out
      if (sends === 2) setTimeout(() => inp.receive(Uint8Array.from([0xf0, 0x42, 0x30, 0x7a, 0x42, 2, 0xf7])), 5);
    };
    const reply = await requestReply(link, Uint8Array.from([0xf0, 0x42, 0x30, 0x7a, 0x12, 0xf7]),
      (m) => m.length > 5 && m[4] === 0x42, 40, { retries: 1, retryDelayMs: 10 });
    ok(reply[4] === 0x42 && sends === 2, 'requestReply: retries on timeout then succeeds');
  }
  {
    const { link } = wireLink();
    let threw = false;
    try {
      await requestReply(link, Uint8Array.from([0xf0, 0xf7]), () => false, 30);
    } catch { threw = true; }
    ok(threw, 'requestReply: default has no retries (single timeout)');
  }

  // --- minimum request spacing ------------------------------------------------
  {
    const { link, out, inp } = wireLink();
    const sendTimes: number[] = [];
    const origSend = out.send.bind(out);
    out.send = (bytes: Uint8Array, at?: number) => {
      sendTimes.push(performance.now());
      origSend(bytes, at);
      setTimeout(() => inp.receive(Uint8Array.from([0xf0, 0x42, 0x30, 0x7a, 0x42, 2, 0xf7])), 2);
    };
    const req1 = requestReply(link, Uint8Array.from([0xf0, 1, 0xf7]), (m) => m[4] === 0x42, 500);
    const req2 = requestReply(link, Uint8Array.from([0xf0, 2, 0xf7]), (m) => m[4] === 0x42, 500);
    await Promise.all([req1, req2]);
    ok(sendTimes.length === 2 && sendTimes[1]! - sendTimes[0]! >= 28, `requestReply: consecutive requests spaced >=30ms (got ${(sendTimes[1]! - sendTimes[0]!).toFixed(1)}ms)`);
  }

  // --- createLatestGuard ------------------------------------------------------
  {
    const g = createLatestGuard();
    const t1 = g.begin();
    const t2 = g.begin();
    ok(!t1.isCurrent() && t2.isCurrent(), 'createLatestGuard: later begin() invalidates earlier tokens');
    const t3 = g.begin();
    ok(!t2.isCurrent() && t3.isCurrent(), 'createLatestGuard: supersession chains');
  }

  // --- ensureMode holds the wire (a poll respecting isHeld cannot interleave) --
  {
    const { link, inp } = wireLink();
    // fake synth: answer mode/state queries with PROG EDIT immediately (already there)
    const out = (link as unknown as { output: FakePort }).output;
    const origSend = out.send.bind(out);
    let pollRanDuringEnsure = false;
    out.send = (bytes: Uint8Array, at?: number) => {
      origSend(bytes, at);
      // func 12 mode/state request -> func 42 reply with mode byte 3 (PROG EDIT)
      if (bytes[4] === 0x12) setTimeout(() => inp.receive(Uint8Array.from([0xf0, 0x42, 0x30, 0x7a, 0x42, 3, 0xf7])), 20);
    };
    const ensurePromise = ensureMode(link, 0, 3 as never, { attempts: 1, timeoutMs: 200 });
    // sample isHeld while ensureMode is in flight — this is what the mode poll checks
    await sleep(8);
    if (link.isHeld) {
      // poll correctly skips; assert the hold was observable during the operation
    } else {
      pollRanDuringEnsure = true;
    }
    const result = await ensurePromise;
    ok(result.ok && result.already === true, 'ensureMode: already-in-mode fast path works against fake synth');
    ok(!pollRanDuringEnsure, 'ensureMode: wire is held while in flight (poll would skip)');
    ok(!link.isHeld, 'ensureMode: hold released after completion');
  }

  // hardware fixture: MODE AND STATE captured from the mint microX — func-42 carries
  // the global MIDI flags that the func-51 GLOBAL dump omits
  const liveState = Uint8Array.from('f0 42 30 7a 42 03 06 57 1f 00 02 01 20 00 00 00 00 00 04 00 00 00 21 00 00 00 f7'.split(' ').map((x) => parseInt(x, 16)));
  const gs = globalSettingsFromState(liveState);
  ok(!!gs && gs.localControl && gs.midiClock === 'Auto' && gs.bankMap === 'GM(2)' && gs.powerOnMode === 'Reset' && gs.receiveRealtime, 'mode/state global flags decode ss byte');
  ok(!!gs && gs.programChange && gs.bankChange && gs.combinationChange && gs.aftertouch && gs.controlChange && gs.noteFilter === 'ALL', 'mode/state global flags decode ff byte');
  ok(!!gs && gs.memoryProtect.every((x) => !x.protected), 'mode/state memory-protect bits decode pp byte');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall link checks passed');
  process.exit(failures ? 1 : 0);
}

void main();
