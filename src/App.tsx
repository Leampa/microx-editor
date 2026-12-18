import { lazy, Suspense, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MidiLink, requestReply, type MidiPortInfo } from './midi/link';
import { DEVICE_INQUIRY_REQUEST, parseDeviceInquiry, GEOMETRY, type DeviceIdentity } from './core/device';
import { req, parseDump, Fn, arpParameterChange } from './core/sysex';
import { patchName, patchesEqual, type Patch } from './core/model';
import { SPEC } from './core/spec';
import { runBackup, type BackupStepProgress, type BackupResult } from './midi/session';
import { writeGlobal, writeGlobalBytes, type GlobalWriteResult } from './midi/globalWrite';
import type { GlobalEditKey } from './core/globalEdit';
import { PatchEditor } from './core/editor';
import { attachLiveSync, parseParamChange } from './midi/sync';
import {
  applyCombiArpParam, applyTimbreEditParam, applyTimbreParam, combiArpGroupFromId, combiTimbres,
  combiArpParamChange, combiTimbreParamChange, COMBI_PLAY_UNIT_SUBS, COMBI_TIMBRE_COUNT,
  type CombiArpGroup,
} from './core/combi';
import { ensureMode, ensureProgEdit, modeFromState, modeLabel } from './midi/mode';
import { Mode } from './core/sysex';
import ModernWorkspace from './ui/modern/ModernWorkspace';
const ClassicMode = lazy(() => import('./ui/classic').then((m) => ({ default: m.ClassicMode })));
import { useBackupLibrary } from './ui/useBackupLibrary';
import { editBufferDump } from './core/library';
import type { ArpParamUpdate } from './core/arp';
import { AppHeader, type HeaderStatus, type LastParam } from './ui/shell/AppHeader';
import { ConnectionPanel, freshConnectSteps, type ConnectSteps, type ConnectError, type ConnectStepId, type ConnectStepInfo } from './ui/shell/ConnectionPanel';
import { SettingsModal, type SettingsSection } from './ui/shell/SettingsModal';
import { useToasts, ToastStack } from './ui/shell/Toasts';
import { getPrefs } from './ui/shell/prefs';
import { clearSessionSnapshot, loadSessionSnapshot, saveSessionSnapshot, sessionSnapshotBytes } from './ui/shell/session';
import { ErrorBoundary } from './ui/shell/ErrorBoundary';
import { downloadBlob } from './ui/download';
import { buildDemoLibrary } from './ui/demo/demoData';
import { reconnectPlan, autosaveAllowed, canEnterDemo, createLatestGuard, createToastDeduper, hasDemoDeepLink, sessionRestoreVisible, shouldAutoConnect } from './ui/shell/flow';
import './ui/shell/shell.css';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const hex = (data: Uint8Array, max = 64): string =>
  [...data.subarray(0, max)].map((b) => b.toString(16).padStart(2, '0')).join(' ') +
  (data.length > max ? ` … (+${data.length - max})` : '');

interface LogEntry { at: string; text: string; kind: 'info' | 'ok' | 'err' | 'tx' | 'rx' }


const microxName = (name: string) => /micro\s*x|x50/i.test(name);

export default function App() {
  const linkRef = useRef(new MidiLink());
  const syncUnsubRef = useRef<(() => void) | null>(null);
  const monitorUnsubRef = useRef<(() => void) | null>(null);
  const refreshRef = useRef<((pc?: number) => void) | null>(null);
  const backingUpRef = useRef(false);
  const backupAbortRef = useRef<AbortController | null>(null);
  const backupLockLogRef = useRef(false);
  const pcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arp6dQueueRef = useRef(new Map<string, { pattern: number; update: ArpParamUpdate }>());
  const arp6dTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arp6dLastLogRef = useRef(0);
  const connectingRef = useRef(false);
  const demoEntryGuardRef = useRef(false);
  const enableErrorRef = useRef('');
  const editorRef = useRef<PatchEditor | null>(null);
  const errorToastDedupeRef = useRef(createToastDeduper(() => Date.now()));
  const openGuardRef = useRef(createLatestGuard());
  const disconnectedRef = useRef(false);
  const [disconnected, setDisconnected] = useState(false);
  const link = linkRef.current;
  const midiSupported = MidiLink.supported();
  const [inputs, setInputs] = useState<MidiPortInfo[]>([]);
  const [outputs, setOutputs] = useState<MidiPortInfo[]>([]);
  const [inId, setInId] = useState('');
  const [outId, setOutId] = useState('');
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const identityRef = useRef<DeviceIdentity | null>(null);
  const [program, setProgram] = useState<Patch | null>(null);
  const programRef = useRef<Patch | null>(null);
  const panelMirrorEditorRef = useRef(false);
  const [globalData, setGlobalData] = useState<{ patch: Patch; source: 'synth'; at: number } | null>(null);
  const [lastGlobalPrevious, setLastGlobalPrevious] = useState<{ bytes: Uint8Array; at: number } | null>(null);
  const [modeState, setModeState] = useState<Uint8Array | null>(null);
  const [livePatchName, setLivePatchName] = useState<string | null>(null);
  const [activeCombi, setActiveCombi] = useState<Patch | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<BackupStepProgress[]>([]);
  const [backup, setBackup] = useState<BackupResult | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [libraryReadStatus, setLibraryReadStatus] = useState<'idle' | 'running' | 'error'>('idle');
  const [libraryReadError, setLibraryReadError] = useState('');
  const [editor, setEditor] = useState<PatchEditor | null>(null);
  const [perfCC, setPerfCC] = useState<Record<number, number>>({});
  const [arpCtl, setArpCtl] = useState<Record<string, number>>({});
  const [notesIn, setNotesIn] = useState<Record<number, { velocity: number; channel: number; at: number }>>({});
  const noteEventIdRef = useRef(0);
  const [noteOnEvents, setNoteOnEvents] = useState<{ id: number; note: number; velocity: number; channel: number; at: number; perfAt: number }[]>([]);
  const [noteOffEvents, setNoteOffEvents] = useState<{ id: number; note: number; channel: number; at: number; perfAt: number }[]>([]);
  const nrpnSelRef = useRef<{ msb: number | null; lsb: number | null }>({ msb: null, lsb: null });
  const pendingPcRef = useRef<number | null>(null);
  const pendingPanelDumpRef = useRef<Uint8Array | null>(null);
  const panelDumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPanelDumpAtRef = useRef(0);
  const bankSelRef = useRef<{ msb: number | null; lsb: number | null }>({ msb: null, lsb: null });
  const livePatchModeRef = useRef<number | null>(null);
  const activeCombiRef = useRef<Patch | null>(null);
  const [viewMode, setViewMode] = useState<'modern' | 'classic'>('modern');
  const [connectSteps, setConnectSteps] = useState<ConnectSteps>(freshConnectSteps);
  const [connectError, setConnectError] = useState<ConnectError | null>(null);
  const [connectReady, setConnectReady] = useState(false);
  const [connectRunning, setConnectRunning] = useState(false);
  const [liveSync, setLiveSync] = useState(false);
  const [lastParam, setLastParam] = useState<LastParam | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>(undefined);
  const [sessionSnapshot, setSessionSnapshot] = useState(() => loadSessionSnapshot());
  const [sessionBannerDismissed, setSessionBannerDismissed] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);
  const backupLib = useBackupLibrary();
  const demoActive = backupLib.source === 'demo';
  // host for the step sequencer: raw channel messages only, swallowed while offline
  const seqHost = useMemo(() => ({
    send: (bytes: Uint8Array, at?: number) => { try { if (identity) link.send(bytes, at); } catch { /* offline — playback stays silent */ } },
    now: () => performance.now(),
  }), [identity, link]);
  const { toasts, push: toast, dismiss: dismissToast } = useToasts();
  const [, forceRender] = useReducer((x: number) => x + 1, 0);

  const say = (text: string, kind: LogEntry['kind'] = 'info') => {
    setLog((l) => [...l.slice(-200), { at: new Date().toLocaleTimeString(), text, kind }]);
    if (kind === 'err' && errorToastDedupeRef.current(text)) {
      toast(text.length > 140 ? `${text.slice(0, 137)}…` : text, 'err');
    }
  };

  const enable = async (): Promise<{ inId: string; outId: string; ins: MidiPortInfo[]; outs: MidiPortInfo[] } | null> => {
    try {
      await link.enable();
      const ins = link.listInputs();
      const outs = link.listOutputs();
      setInputs(ins);
      setOutputs(outs);
      // auto-pair the microX ports. Real hardware exposes differently named ports
      // (macOS: input "microX KEYBOARD", output "microX SOUND"), so equal-name
      // matching is not enough — priority:
      //   1. input+output both matching /micro\s*x|x50/i (prefer KEYBOARD/IN input
      //      and SOUND/OUT output when several match)
      //   2. equal or contained-name pair
      //   3. single port of each kind
      let chosenIn = '';
      let chosenOut = '';
      const sxIns = ins.filter((p) => microxName(p.name));
      const sxOuts = outs.filter((p) => microxName(p.name));
      if (sxIns.length && sxOuts.length) {
        const pickIn = sxIns.find((p) => /keyboard|\bin\b/i.test(p.name)) ?? sxIns[0]!;
        const pickOut = sxOuts.find((p) => /sound|\bout\b/i.test(p.name)) ?? sxOuts[0]!;
        chosenIn = pickIn.id;
        chosenOut = pickOut.id;
      } else {
        for (const o of outs) {
          const match = ins.find((i) => i.name === o.name) ?? ins.find((i) => i.name.includes(o.name) || o.name.includes(i.name));
          if (match) { chosenIn = match.id; chosenOut = o.id; break; }
        }
        if (!chosenIn && ins.length === 1) chosenIn = ins[0]!.id;
        if (!chosenOut && outs.length === 1) chosenOut = outs[0]!.id;
      }
      if (chosenIn) setInId(chosenIn);
      if (chosenOut) setOutId(chosenOut);
      say(`MIDI enabled: ${ins.length} inputs, ${outs.length} outputs`, 'ok');
      enableErrorRef.current = '';
      return { inId: chosenIn, outId: chosenOut, ins, outs };
    } catch (e) {
      enableErrorRef.current = (e as Error).name;
      say(`MIDI access denied: ${(e as Error).message}`, 'err');
      return null;
    }
  };

  const openPorts = (inIdArg = inId, outIdArg = outId): boolean => {
    try {
      link.open(inIdArg, outIdArg);
      monitorUnsubRef.current?.(); // re-opening ports must not stack listeners
      monitorUnsubRef.current = link.onMessage((data) => {
        if (data.length >= 5 && data[4] === 0x24) say('⚠ synth REJECTED a message (NAC) — it is probably not in EDIT mode; re-open or refresh the editor', 'err');
        // Incoming notes: physical keyboard and (if the device transmits them) arpeggiator output.
        // The web keyboard uses this separate color layer to study the arp live.
        if (data.length >= 3) {
          const st = data[0]! & 0xf0;
          if (st === 0x90 || st === 0x80) {
            const note = data[1]!, velocity = data[2]!, channel = data[0]! & 0x0f;
            const on = st === 0x90 && velocity > 0;
            if (on) {
              const at = Date.now();
              // perfAt shares the performance clock with the sequencer engine (recording
              // quantization needs it); `at` stays wall-clock for the arp probe visualizers.
              // id is monotonic — consumers watermark by id, immune to the slice(-400) cap
              const id = ++noteEventIdRef.current;
              setNoteOnEvents((events) => [...events.slice(-400), { id, note, velocity, channel, at, perfAt: performance.now() }]);
            } else {
              const id = ++noteEventIdRef.current;
              setNoteOffEvents((events) => [...events.slice(-400), { id, note, channel, at: Date.now(), perfAt: performance.now() }]);
            }
            setNotesIn((m) => {
              if (on) return { ...m, [note]: { velocity, channel, at: Date.now() } };
              if (!m[note]) return m;
              const next = { ...m };
              delete next[note];
              return next;
            });
          }
        }
        // Realtime-control knobs. Bank A/B are plain CCs; bank C gate/velocity/length
        // are NRPN sequences (99=0, 98=10/11/12, then Data Entry CC6). Do not surface
        // CC6 itself as if it were a musical control.
        if ((data[0]! & 0xf0) === 0xb0 && data.length >= 3) {
          const num = data[1]!, val = data[2]!;
          if (num === 0) bankSelRef.current.msb = val;
          if (num === 32) bankSelRef.current.lsb = val;
          let consumedByNrpn = false;
          if (num === 99) nrpnSelRef.current.msb = val;
          else if (num === 98) nrpnSelRef.current.lsb = val;
          else if (num === 6 && nrpnSelRef.current.msb === 0) {
            const key = { 2: 'onoff', 10: 'gate', 11: 'velocity', 12: 'length' }[nrpnSelRef.current.lsb ?? -1];
            if (key) {
              consumedByNrpn = true;
              setArpCtl((m) => (m[key] === val ? m : { ...m, [key]: val }));
            }
          }
          if (num <= 95 && !consumedByNrpn) {
            setPerfCC((m) => (m[num] === val ? m : { ...m, [num]: val }));
          }
        }
        // Channel PC is only a fallback program-change signal. On the microX the panel
        // can emit spontaneous func-40 dumps for the same selection (hardware-verified);
        // if both appear together, the dump mirror must win because the fallback refresh may attach live sync.
        if ((data[0]! & 0xf0) === 0xc0) {
          pendingPcRef.current = data[1]!;
          say(`panel PC received (program ${data[1]! + 1}) — debouncing fallback refresh`, 'rx');
          if (pcTimerRef.current) clearTimeout(pcTimerRef.current);
          pcTimerRef.current = setTimeout(() => {
            const pc = pendingPcRef.current ?? undefined;
            pendingPcRef.current = null;
            if (backingUpRef.current) {
              if (!backupLockLogRef.current) {
                backupLockLogRef.current = true;
                say('panel program-change refresh deferred — backup in progress', 'info');
              }
              return;
            }
            if (Date.now() - lastPanelDumpAtRef.current < 1800) {
              say('panel PC fallback skipped — func 0x40 mirror owns this program change', 'info');
              return;
            }
            if (editorRef.current?.dirty) toast('Program changed on the synth — your unsaved local edits were replaced', 'warn');
            say('program changed from the panel — re-reading the edit buffer', 'info');
            refreshRef.current?.(pc);
          }, 700);
        }
        // Panel program changes on the microX spontaneously dump the edit buffer
        // (func 0x40, hardware-verified 2026-12-12); a channel PC may accompany it.
        // Mirror the dump directly once the dial
        // burst settles. Crucially this must NOT force PROG EDIT:
        // the microX discards program changes while parked in EDIT, so yanking the mode
        // would break the very dial browsing the user is doing. The editor opens locally.
        // Our own current-program requests are suppressed by timestamp or every refresh
        // would retrigger itself.
        if (data.length > 5 && data[0] === 0xf0 && data[4] === Fn.CurrentProgramDump) {
          const solicitedAt = link.lastRequestAtByFn.get(Fn.CurrentProgramDumpRequest) ?? 0;
          if (Date.now() - solicitedAt >= 2500) {
            lastPanelDumpAtRef.current = Date.now();
            say(`spontaneous current-program dump seen (${data.length} wire bytes) — debouncing mirror`, 'rx');
            pendingPanelDumpRef.current = data.slice();
            if (panelDumpTimerRef.current) clearTimeout(panelDumpTimerRef.current);
            panelDumpTimerRef.current = setTimeout(() => {
              panelDumpTimerRef.current = null;
              const dumpMsg = pendingPanelDumpRef.current;
              pendingPanelDumpRef.current = null;
              if (!dumpMsg) return;
              if (backingUpRef.current) {
                if (!backupLockLogRef.current) {
                  backupLockLogRef.current = true;
                  say('panel program-change mirror deferred — backup in progress', 'info');
                }
                return;
              }
              try {
                const dump = parseDump(dumpMsg);
                if (dump.data.length !== SPEC.tables.program.size) {
                  say(`panel mirror skipped: spontaneous dump decodes to ${dump.data.length} bytes, expected ${SPEC.tables.program.size}`, 'err');
                  return;
                }
                const p: Patch = { kind: 'program', index: null, data: dump.data };
                setProgram(p);
                if (editorRef.current?.dirty) toast('Program changed on the synth — your unsaved local edits were replaced', 'warn');
                say(`program changed from the panel — mirroring “${patchName(p)}” locally (mode untouched)`, 'info');
                void openPatchInEditor(p, identityRef.current, { localOnly: true, panelMirror: true });
              } catch (e) {
                say(`panel mirror skipped: unparseable spontaneous dump (${(e as Error).message})`, 'err');
              }
            }, 700);
          }
        }
        // Panel-side combi edits (func 41 in a combi mode): mirror the timbre params we
        // display into activeCombi. TABLE 5 numbers timbres 0-7 in COMBI PLAY; TABLE 2
        // numbers them 1-8 in COMBI EDIT. Only subs 00-03 are mapped — same in both.
        const pc41 = parseParamChange(data);
        if (pc41 && (pc41.mode === Mode.CombiPlay || pc41.mode === Mode.CombiEdit)) {
          const t = pc41.mode === Mode.CombiEdit ? pc41.id - 1 : pc41.id;
          const cur = activeCombiRef.current;
          if (cur && t >= 0 && t < COMBI_TIMBRE_COUNT) {
            try {
              const next: Patch = { ...cur, data: cur.data.slice() };
              // subs 00-03 are the shared play set; 04+ are COMBI EDIT params (TABLE 2)
              if (pc41.sub <= 3) applyTimbreParam(next.data, t, pc41.sub, pc41.value);
              else applyTimbreEditParam(next.data, t, pc41.sub, pc41.value);
              activeCombiRef.current = next;
              setActiveCombi(next);
            } catch { /* out-of-range remote value — ignore */ }
          } else if (cur) {
            // combi-level arp params: id 08-0A in PLAY (common/A/B), 09-0B in EDIT
            const group = combiArpGroupFromId(pc41.mode, pc41.id);
            if (group) {
              try {
                const next: Patch = { ...cur, data: cur.data.slice() };
                applyCombiArpParam(next.data, group, pc41.sub, pc41.value);
                activeCombiRef.current = next;
                setActiveCombi(next);
              } catch { /* unmapped sub or out-of-range remote value — ignore */ }
            }
          }
        }
      });
      return true;
    } catch (e) {
      say(`cannot open ports: ${(e as Error).message}`, 'err');
      return false;
    }
  };

  const identify = async (inIdArg?: string, outIdArg?: string): Promise<DeviceIdentity | null> => {
    if (!openPorts(inIdArg, outIdArg)) return null;
    setBusy(true);
    say('TX device inquiry', 'tx');
    try {
      const reply = await requestReply(link, DEVICE_INQUIRY_REQUEST, (m) => parseDeviceInquiry(m) !== null, 3000, { retries: 1, retryDelayMs: 400 });
      const id = parseDeviceInquiry(reply)!;
      identityRef.current = id;
      setIdentity(id);
      const g = GEOMETRY[id.model];
      say(`RX inquiry reply: ${id.model} (member 0x${id.memberCode.toString(16)}), firmware ${id.version}, global ch ${id.channel + 1}`, 'ok');
      say(`geometry: ${g.programSlots} programs in ${g.programBanks} banks, ext.control ${g.hasExtControl ? 'yes' : 'no'}`, 'info');
      return id;
    } catch (e) {
      say(`no reply — is the synth on and connected? (${(e as Error).message})`, 'err');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const probeModeState = async (id: DeviceIdentity | null = identity): Promise<number | null> => {
    if (!id) return null;
    setBusy(true);
    const ch = id.channel;
    say(`TX mode/state request (ch ${ch + 1})`, 'tx');
    try {
      const reply = await requestReply(link, req.modeState(ch), (m) => m.length > 5 && m[4] === Fn.ModeAndState, 2000, { retries: 1, retryDelayMs: 400 });
      setModeState(reply);
      say(`RX mode & state: ${hex(reply)}`, 'rx');
      const mode = modeFromState(reply);
      say(`current mode: ${modeLabel(mode)}`, 'info');
      return mode;
    } catch (e) {
      say(`mode/state failed: ${(e as Error).message}`, 'err');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const probeCurrentProgram = async (id: DeviceIdentity | null = identity): Promise<Patch | null> => {
    if (!id) return null;
    setBusy(true);
    const ch = id.channel;
    say(`TX current program dump request (ch ${ch + 1})`, 'tx');
    try {
      const reply = await requestReply(link, req.currentProgram(ch), (m) => m.length > 5 && m[4] === Fn.CurrentProgramDump, 3000, { retries: 1, retryDelayMs: 400 });
      const dump = parseDump(reply);
      const expected = SPEC.tables.program.size;
      const p: Patch = { kind: 'program', index: null, data: dump.data };
      setProgram(p);
      say(`RX current program dump: ${dump.data.length} bytes internal data`, 'rx');
      if (dump.data.length === expected) {
        say(`size OK — matches spec table (${expected} bytes)`, 'ok');
      } else {
        say(`SIZE MISMATCH: spec table expects ${expected}, got ${dump.data.length}`, 'err');
      }
      say(`patch name: “${patchName(p)}”`, 'ok');
      return p;
    } catch (e) {
      say(`current program dump failed: ${(e as Error).message} — the synth may not be in PROG mode (fn 0x26 = format error)`, 'err');
      return null;
    } finally {
      setBusy(false);
    }
  };


  const attachProgramSync = (ed: PatchEditor, id: DeviceIdentity): (() => void) => {
    // throttle per-field remote logging: a knob sweep emits dozens of func 41 messages
    const lastLog = new Map<string, number>();
    return attachLiveSync(ed, link, id.channel, Mode.ProgEdit, {
      onError: (e) => say(`transmit error: ${e.message}`, 'err'),
      onRemote: (pc, fields) => {
        const key = `${pc.id},${pc.sub}`;
        const now = Date.now();
        if (now - (lastLog.get(key) ?? 0) > 400) {
          lastLog.set(key, now);
          say(`synth → ${fields[0]!.name} = ${pc.value}`, 'rx');
        }
      },
      onRemoteEffect: (pc, slot, param) => {
        const key = `fx:${slot}:${pc.sub}`;
        const now = Date.now();
        if (now - (lastLog.get(key) ?? 0) > 400) {
          lastLog.set(key, now);
          say(`synth → ${slot.toUpperCase()} ${param.name} = ${pc.value}`, 'rx');
        }
      },
      onUnhandled: (pc) => say(`synth sent unmapped parameter ${pc.id},${pc.sub} = ${pc.value}`, 'rx'),
    });
  };

  const openPatchInEditor = async (p: Patch, id: DeviceIdentity | null = identity, opts?: { respectForeignMode?: boolean; localOnly?: boolean; panelMirror?: boolean }): Promise<boolean> => {
    // the workspace is the program editor — combis/multis would render as garbage fields
    if (p.kind !== 'program') {
      say(`the editor is program-only — use → synth to load the ${p.kind} into its edit buffer (it stays silent until you switch modes on the panel)`, 'info');
      return false;
    }
    // latest-wins: a concurrent open (double-clicking two librarian patches) supersedes
    // this one — superseded calls bail out after every await and never swap state
    const token = openGuardRef.current.begin();
    const ed = new PatchEditor(p);
    let live = false;
    let attachedSync: (() => void) | null = null;
    if (id && !opts?.localOnly) {
      // Respect the user's mode: inspecting a program (librarian edit / connect probe)
      // must not yank the synth out of COMBI/MULTI into PROG EDIT.
      let skipLive = false;
      if (opts?.respectForeignMode) {
        try {
          const st = await requestReply(link, req.modeState(id.channel), (m) => modeFromState(m) !== null, 800);
          const mode = modeFromState(st);
          if (mode != null) setModeState(st);
          if (mode !== Mode.ProgPlay && mode !== Mode.ProgEdit) {
            skipLive = true;
            say(`synth is in ${modeLabel(mode)} — editor opened locally; press PROG on the panel for live sync`, 'info');
          }
        } catch { /* can't tell — try live sync anyway */ }
      }
      if (!token.isCurrent()) return false;
      if (!skipLive) {
      // Hardware-validated: func 41 writes are NAC'd unless the synth is truly in the
      // matching EDIT mode. ACK alone is not proof — ensureProgEdit re-reads MODE & STATE.
      say('checking synth mode before enabling live edit…', 'info');
      // own the wire across mode verification + sync attach so polls cannot interleave
      const release = link.hold();
      try {
        const result = await ensureProgEdit(link, id.channel);
        if (!token.isCurrent()) return false;
        if (result.ok) {
          live = true;
          say(`synth confirmed in PROG EDIT${result.already ? ' (already there)' : ` after ${result.attempts} attempt(s)`} — live sync is bidirectional`, 'ok');
          attachedSync = attachProgramSync(ed, id);
        } else {
          say(
            `live edit disabled: synth is still ${modeLabel(result.mode)}. On the panel, use PROGRAM [A], then hold MENU/OK and press PAGE+ once; then press refresh. (${result.error ?? 'mode not confirmed'})`,
            'err',
          );
        }
      } finally {
        release();
      }
      }
    }
    if (!token.isCurrent()) {
      // superseded while awaiting — drop whatever this call attached, touch nothing
      attachedSync?.();
      return false;
    }
    // atomic swap: the old editor stays live-synced until the new one is ready,
    // then the unsubscribe + attach + state swap happen in one synchronous block
    syncUnsubRef.current?.();
    syncUnsubRef.current = attachedSync;
    panelMirrorEditorRef.current = opts?.panelMirror === true;
    setEditor(ed);
    setLiveSync(live);
    say(`editor open — edits ${live ? 'sync live both ways with the edit buffer' : opts?.localOnly && id ? 'stay local while the synth browses in PLAY — press refresh for live sync' : id ? 'are local until PROG EDIT is confirmed' : 'are local (no synth connected)'}`, live ? 'ok' : 'info');
    return live;
  };

  // What is actually sounding: in COMBI/MULTI the program editor's patch name is stale,
  // so we mirror the current combination/multi name in the header instead. The combi
  // dump is kept whole in activeCombi — the Combination module renders its timbres.
  const setLivePatch = (mode: number | null, p: Patch | null) => {
    livePatchModeRef.current = mode;
    setLivePatchName(p ? patchName(p) : null);
    const combi = p?.kind === 'combination' ? p : null;
    activeCombiRef.current = combi;
    setActiveCombi(combi);
  };

  const probeLivePatchName = async (mode: number | null) => {
    if (!identity || mode == null) { setLivePatch(null, null); return; }
    const kind: 'combination' | 'multi' | null =
      mode === Mode.CombiPlay || mode === Mode.CombiEdit ? 'combination' : mode === Mode.Multi ? 'multi' : null;
    if (!kind) { setLivePatch(null, null); return; }
    try {
      const reply = await requestReply(
        link,
        kind === 'combination' ? req.currentCombination(identity.channel) : req.currentMulti(identity.channel),
        (m) => m.length > 5 && m[4] === (kind === 'combination' ? Fn.CurrentCombinationDump : Fn.CurrentMultiDump),
        3000,
      );
      const dump = parseDump(reply);
      setLivePatch(mode, { kind, index: null, data: dump.data });
    } catch { /* keep the last name — next PC/poll retries */ }
  };

  // re-dump the synth's edit buffer and reload the editor — use after changing patches on the synth
  const refreshEditor = async (reselectPc?: number) => {
    if (!identity) return;
    if (backingUpRef.current) {
      if (!backupLockLogRef.current) {
        backupLockLogRef.current = true;
        say('editor refresh deferred — backup in progress', 'info');
      }
      return;
    }
    setBusy(true);
    const releaseLink = link.hold();
    try {
      const ch = identity.channel;
      let panelPcInProgPlay = false;
      if (reselectPc != null) {
        // A PC can mean two things: a program change in PROG, or a *combination* change
        // after the user pressed COMBI on the panel. Check the real mode FIRST — if the
        // synth left PROG, the PC belongs to a combi and forcing PROG EDIT back would
        // yank the user out of combination mode entirely (that's what blocked COMBI).
        let mode: number | null = null;
        for (let i = 0; i < 2 && mode === null; i++) {
          try {
            const st = await requestReply(link, req.modeState(ch), (m) => modeFromState(m) !== null, 800);
            mode = modeFromState(st);
            setModeState(st);
          } catch { /* retry once */ }
        }
        if (mode !== Mode.ProgPlay && mode !== Mode.ProgEdit) {
          say(`panel switched to ${modeLabel(mode)} — respecting it; editor stays on the last program`, 'info');
          void probeLivePatchName(mode);
          return;
        }
        if (mode === Mode.ProgEdit) {
          // The microX discards Program Change while parked in PROG EDIT (verified: MODE &
          // STATE never even updates the program field — the panel audition just reverts to
          // the buffer). Drop to PLAY and re-drive bank select + PC so the panel's selection
          // actually lands, then read the buffer and re-enter EDIT below.
          // ACK alone is not proof the panel left EDIT — verify via ensureMode's retry loop.
          const toPlay = await ensureMode(link, ch, Mode.ProgPlay, { attempts: 2, timeoutMs: 700 });
          const { msb, lsb } = bankSelRef.current;
          if (msb != null) link.send(new Uint8Array([0xb0 | ch, 0x00, msb]));
          if (lsb != null) link.send(new Uint8Array([0xb0 | ch, 0x20, lsb]));
          link.send(new Uint8Array([0xc0 | ch, reselectPc & 0x7f]));
          await sleep(toPlay.ok ? 450 : 800); // if still stuck in EDIT the PC is discarded; settle longer
        }
        // ProgPlay: the PC already committed on the synth — nothing to re-drive, and
        // the user is browsing in PLAY, so the refreshed editor must stay local-only.
        panelPcInProgPlay = mode === Mode.ProgPlay;
      }
      const reply = await requestReply(link, req.currentProgram(ch), (m) => m.length > 5 && m[4] === Fn.CurrentProgramDump, 3000, { retries: 1, retryDelayMs: 400 });
      const dump = parseDump(reply);
      const p: Patch = { kind: 'program', index: null, data: dump.data };
      setProgram(p);
      await openPatchInEditor(p, identity, { localOnly: panelPcInProgPlay, panelMirror: panelPcInProgPlay }); // EDIT fallback verifies/re-enters ProgEdit — the synth drops to Play on patch change
      say(`editor refreshed from synth: "${patchName(p)}"`, 'ok');
    } catch (e) {
      say(`refresh failed: ${(e as Error).message}`, 'err');
    } finally {
      releaseLink();
      setBusy(false);
    }
  };

  const openEditor = () => {
    if (!program) return;
    void openPatchInEditor(program);
  };

  const sendPatchToSynth = (p: Patch) => {
    if (!identity) return;
    try {
      const bytes = editBufferDump(p, identity.channel);
      link.send(bytes);
      if (p.kind === 'program') {
        say(`TX ${bytes.length} bytes — ${patchName(p)} loaded into edit buffer`, 'tx');
        // The editor must follow the exact bytes now audible in the synth. Previously the
        // old patch stayed open here, which left stale modified values and the old name on screen.
        void openPatchInEditor(p);
      } else if (p.kind === 'combination' || p.kind === 'multi') {
        // Sending the buffer alone left the combi silent until the user pressed COMBI on
        // the panel — for a blind unit that's a dead end. Switch the synth into the
        // matching play mode so the loaded combi/multi actually sounds. The program
        // editor stays on the last program (live editing is program-only).
        const target = p.kind === 'combination' ? Mode.CombiPlay : Mode.Multi;
        // the edit buffer already holds this patch — mirror it immediately so the
        // Combination module renders even if the mode confirm below fails
        setLivePatch(null, p);
        say(`TX ${bytes.length} bytes — ${patchName(p)} loaded; switching to ${modeLabel(target)}…`, 'tx');
        void (async () => {
          const r = await ensureMode(link, identity.channel, target, { attempts: 2 });
          if (r.ok) {
            setLivePatch(r.mode ?? null, p);
            say(`now playing ${patchName(p)} (${modeLabel(r.mode)})`, 'ok');
          } else {
            say(`loaded, but mode switch failed (${r.error ?? 'no confirm'}) — press ${p.kind === 'combination' ? 'COMBI' : 'MULTI'} on the panel`, 'err');
          }
        })();
      } else {
        // Other non-program buffers (drum kits, arp, global) land in their own edit
        // buffer without a dedicated play mode to switch into.
        say(
          `TX ${bytes.length} bytes — ${patchName(p)} loaded into the ${p.kind} edit buffer — ` +
          `the editor stays on the current program (live editing is program-only)`,
          'ok',
        );
      }
    } catch (e) {
      say(`send failed: ${(e as Error).message}`, 'err');
    }
  };

  /**
   * Live combi timbre edit (Combination module). Always mirrors locally; transmits
   * func 41 only when the synth is confirmed in a combi mode — never forces a mode.
   * TABLE 5: COMBI PLAY accepts timbre subs 00-03 with ids 0-7.
   * TABLE 2: COMBI EDIT numbers timbres 1-8 (unverified on hardware until probed).
   */
  const combiTimbreEdit = (timbre: number, sub: number, value: number) => {
    const cur = activeCombiRef.current;
    if (!cur) return;
    let next: Patch;
    try {
      next = { ...cur, data: cur.data.slice() };
      if (sub <= 3) applyTimbreParam(next.data, timbre, sub, value);
      else applyTimbreEditParam(next.data, timbre, sub, value);
    } catch (e) {
      say(`combi T${timbre + 1} edit rejected: ${(e as Error).message}`, 'err');
      return;
    }
    activeCombiRef.current = next;
    setActiveCombi(next);
    const mode = modeState ? modeFromState(modeState) : null;
    if (!identity || (mode !== Mode.CombiPlay && mode !== Mode.CombiEdit)) return;
    if (mode === Mode.CombiPlay && sub > 3) {
      say(`combi T${timbre + 1} sub ${sub} needs COMBI EDIT — not transmitted in COMBI PLAY`, 'info');
      return;
    }
    try {
      link.send(combiTimbreParamChange(identity.channel, mode, timbre, sub, value));
      say(`TX combi T${timbre + 1} param ${sub} = ${value} (${modeLabel(mode)})`, 'tx');
    } catch (e) {
      say(`combi edit send failed: ${(e as Error).message}`, 'err');
    }
  };

  /**
   * Master volume widget — CC7 on every sounding channel. In a combi that means each
   * timbre's own channel (Off timbres skipped; Gbl resolves to the device channel);
   * outside combis it is just the global channel. Channel messages only — no sysex,
   * no mode requirements. The panel's physical VOLUME knob is analog and not MIDI-
   * controllable, so this is the software master.
   */
  const masterCC = (cc: number, value: number) => {
    if (!identity) return;
    const v = Math.max(0, Math.min(127, Math.round(value)));
    const chans = new Set<number>();
    const combi = activeCombiRef.current;
    if (combi) {
      for (const t of combiTimbres(combi.data)) {
        if (t.status === 1) continue;
        chans.add(t.channel === 16 ? identity.channel : t.channel);
      }
    }
    if (chans.size === 0) chans.add(identity.channel);
    for (const ch of chans) {
      try {
        link.send(Uint8Array.from([0xb0 | (ch & 0x0f), cc & 0x7f, v]));
      } catch { /* offline */ }
    }
  };
  const masterVolume = (value: number) => masterCC(0x07, value);

  /**
   * Live combi arpeggiator edit (Combination module ARP panel). Same contract as
   * combiTimbreEdit: mirror locally, transmit func 41 only in a confirmed combi mode.
   * COMBI PLAY accepts common subs 00-06 and unit subs 00-02/06-09 only (TABLE 5).
   */
  const combiArpEdit = (group: CombiArpGroup, sub: number, value: number) => {
    const cur = activeCombiRef.current;
    if (!cur) return;
    let next: Patch;
    try {
      next = { ...cur, data: cur.data.slice() };
      applyCombiArpParam(next.data, group, sub, value);
    } catch (e) {
      say(`combi arp edit rejected: ${(e as Error).message}`, 'err');
      return;
    }
    activeCombiRef.current = next;
    setActiveCombi(next);
    const mode = modeState ? modeFromState(modeState) : null;
    if (!identity || (mode !== Mode.CombiPlay && mode !== Mode.CombiEdit)) return;
    if (mode === Mode.CombiPlay && group !== 'common' && !COMBI_PLAY_UNIT_SUBS.includes(sub)) {
      say(`combi arp sub ${sub} needs COMBI EDIT — not transmitted in COMBI PLAY`, 'info');
      return;
    }
    try {
      link.send(combiArpParamChange(identity.channel, mode, group, sub, value));
      say(`TX combi arp ${group} param ${sub} = ${value} (${modeLabel(mode)})`, 'tx');
    } catch (e) {
      say(`combi arp send failed: ${(e as Error).message}`, 'err');
    }
  };

  /**
   * User-requested mode hop between COMBI PLAY and COMBI EDIT (dead-screen friendly
   * alternative to blind PAGE+ navigation). Explicitly user-initiated — this is not
   * an automatic mode force. Verified through MODE & STATE, then the combi is re-read
   * so the module reflects the edit buffer and func-41 addressing switches ids.
   */
  const combiModeChange = async (target: Mode) => {
    if (!identity) return;
    setBusy(true);
    try {
      const r = await ensureMode(link, identity.channel, target, { attempts: 3 });
      if (!r.ok) {
        say(`mode change to ${modeLabel(target)} not confirmed — panel may be in a modal state`, 'err');
        return;
      }
      say(`mode change confirmed: ${modeLabel(target)}`, 'ok');
      await probeModeState();
      void probeLivePatchName(target);
    } catch (e) {
      say(`mode change failed: ${(e as Error).message}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  const resetCC = (cc: number, value: number) => {
    try {
      if (!identity) return;
      link.send(Uint8Array.from([0xb0 | identity.channel, cc, value]));
      setPerfCC((m) => ({ ...m, [cc]: value }));
      say(`TX CC${cc}=${value}`, 'tx');
    } catch (e) {
      say(`CC send failed: ${(e as Error).message}`, 'err');
    }
  };

  const sendNote = (note: number, on: boolean, velocity = 100) => {
    try {
      if (!identity) return;
      link.send(Uint8Array.from([0x90 | identity.channel, note, on ? velocity : 0]));
    } catch (e) {
      say(`note send failed: ${(e as Error).message}`, 'err');
    }
  };

  const sendPitchBend = (value14: number) => {
    try {
      if (!identity) return;
      const v = Math.max(0, Math.min(16383, Math.round(value14)));
      link.send(Uint8Array.from([0xe0 | identity.channel, v & 0x7f, (v >> 7) & 0x7f]));
    } catch (e) {
      say(`pitch-bend send failed: ${(e as Error).message}`, 'err');
    }
  };

  const sendCC = (cc: number, value: number) => {
    try {
      if (!identity) return;
      if (!Number.isInteger(cc) || cc < 0 || cc > 127) return;
      const v = Math.max(0, Math.min(127, Math.round(value)));
      link.send(Uint8Array.from([0xb0 | identity.channel, cc, v]));
    } catch (e) {
      say(`CC send failed: ${(e as Error).message}`, 'err');
    }
  };

  const sendArpNrpn = (key: string, value: number) => {
    try {
      if (!identity) return;
      const lsb = { onoff: 2, gate: 10, velocity: 11, length: 12 }[key];
      if (lsb == null) return;
      const st = 0xb0 | identity.channel;
      for (const msg of [[st, 99, 0], [st, 98, lsb], [st, 6, value]]) link.send(Uint8Array.from(msg));
      setArpCtl((m) => ({ ...m, [key]: value }));
      say(`TX NRPN arp ${key}=${value}`, 'tx');
    } catch (e) {
      say(`NRPN send failed: ${(e as Error).message}`, 'err');
    }
  };

  /** Coalesce rapid arp-grid edits, then transmit func 6D in small batches. */
  const sendArpPatternUpdates = (pattern: number, updates: ArpParamUpdate[]) => {
    if (!identity) {
      say('arp live edit ignored — synth not identified', 'err');
      return;
    }
    for (const update of updates) {
      arp6dQueueRef.current.set(`${pattern}:${update.key}`, { pattern, update });
    }
    if (arp6dTimerRef.current) return;
    const flush = () => {
      // Keep large structural edits (clear/blank pattern) within a safe MIDI bandwidth instead
      // of bursting hundreds of SysEx frames in one event-loop turn.
      const batch = [...arp6dQueueRef.current.entries()].slice(0, 12);
      let sent = 0;
      try {
        for (const [key, item] of batch) {
          const u = item.update;
          link.send(arpParameterChange(identity.channel, item.pattern, u.step, u.tone, u.param, u.value));
          arp6dQueueRef.current.delete(key);
          sent++;
        }
        const now = Date.now();
        if (sent && now - arp6dLastLogRef.current > 500) {
          arp6dLastLogRef.current = now;
          const first = batch[0]![1];
          const remaining = arp6dQueueRef.current.size;
          say(`TX arp U${String(first.pattern).padStart(3, '0')} ×${sent} live param${sent === 1 ? '' : 's'}${remaining ? ` (+${remaining} queued)` : ''} — RAM only, no Write`, 'tx');
        }
      } catch (e) {
        arp6dQueueRef.current.clear();
        arp6dTimerRef.current = null;
        say(`arp live transmit failed after ${sent}/${batch.length}: ${(e as Error).message}`, 'err');
        return;
      }
      arp6dTimerRef.current = arp6dQueueRef.current.size ? setTimeout(flush, 25) : null;
    };
    arp6dTimerRef.current = setTimeout(flush, 25);
  };

  const backupAll = async (opts?: { forLibrary?: boolean }) => {
    if (!identity || backingUpRef.current) return;
    if (!openPorts()) return;
    const forLibrary = opts?.forLibrary === true;
    if (forLibrary) {
      backupLib.beginUserLoad();
      setLibraryReadStatus('running');
      setLibraryReadError('');
    }
    backingUpRef.current = true;
    backupLockLogRef.current = false;
    const releaseBackupHold = link.hold();
    const controller = new AbortController();
    backupAbortRef.current = controller;
    setBackingUp(true);
    setBackup(null);
    setSteps([]);
    say(`starting full ${identity.model} backup (bulk requests — hardware-validated path)`, 'tx');
    try {
      const result = await runBackup(link, identity.channel, (p) => {
        setSteps((s) => {
          const next = [...s];
          next[p.index] = p;
          return next;
        });
        if (p.state === 'done') say(`${p.step}: ${p.objects} objects, ${p.bytes} bytes`, 'ok');
        if (p.state === 'partial') say(`${p.step}: PARTIAL — ${p.error}`, 'err');
        if (p.state === 'failed') say(`${p.step}: FAILED — ${p.error}`, 'err');
      }, { device: identity.model, signal: controller.signal });
      setBackup(result);
      if (forLibrary) {
        const loaded = backupLib.loadBytes(result.syx, 'synth', identity.model);
        if (loaded) {
          setLibraryReadStatus('idle');
          toast(result.complete ? 'Librarian loaded from synth backup' : 'Librarian loaded — backup is partial', result.complete ? 'ok' : 'warn');
        } else {
          setLibraryReadStatus('error');
          setLibraryReadError('The captured data could not be parsed as a microX/X50 backup');
        }
      }
      if (result.complete) {
        say(`backup complete: ${result.syx.length} bytes`, 'ok');
        if (!forLibrary) toast('Backup complete', 'ok');
      } else {
        say(`backup INCOMPLETE: ${result.problems.join('; ')}`, 'err');
        if (!forLibrary) toast('Backup incomplete — partial download available', 'warn');
      }
    } catch (e) {
      const message = (e as Error).message;
      if (message === 'cancelled') say('backup cancelled', 'info');
      else say(`backup failed: ${message}`, 'err');
      if (forLibrary) {
        setLibraryReadStatus('error');
        setLibraryReadError(message === 'cancelled' ? 'Read cancelled before the librarian received data' : message);
      }
    } finally {
      releaseBackupHold();
      backupAbortRef.current = null;
      backingUpRef.current = false;
      setBackingUp(false);
    }
  };

  const cancelBackup = () => backupAbortRef.current?.abort();

  const downloadBackup = () => {
    if (!backup) return;
    const blob = new Blob([backup.syx.buffer as ArrayBuffer], { type: 'application/octet-stream' });
    downloadBlob(blob, `patch7a-backup-${new Date().toISOString().slice(0, 10)}.syx`);
  };

  /** Read-only GLOBAL dump request — works in any panel mode; never writes anything. */
  const readGlobalFromSynth = async (): Promise<boolean> => {
    if (!identity) return false;
    const release = link.hold();
    try {
      const reply = await requestReply(
        link,
        req.global(identity.channel),
        (m) => m.length > 5 && m[4] === Fn.GlobalDump,
        3000,
        { retries: 1, retryDelayMs: 400 },
      );
      const dump = parseDump(reply);
      setGlobalData({ patch: { kind: 'global', index: null, data: dump.data }, source: 'synth', at: Date.now() });
      say(`RX global dump: ${dump.data.length} bytes — Global module updated`, 'ok');
      return true;
    } catch (e) {
      say(`global dump read failed: ${(e as Error).message}`, 'err');
      return false;
    } finally {
      release();
    }
  };

  /**
   * Guarded persistent GLOBAL write. The baseline is exactly the bytes the UI
   * displayed; a pre-write backup of the fresh synth memory is downloaded
   * inside the wire-hold, right before the single write is sent.
   */
  const writeGlobalEdits = async (edits: Partial<Record<GlobalEditKey, number>>, baseline: Uint8Array): Promise<GlobalWriteResult> => {
    if (!identity) return { status: 'rejected', reason: 'Not connected.' };
    const result = await writeGlobal(link, identity.channel, baseline, edits, {
      backingUp: backingUpRef.current,
      onBeforeWrite: (freshMessage) => {
        try {
          const blob = new Blob([freshMessage.buffer as ArrayBuffer], { type: 'application/octet-stream' });
          downloadBlob(blob, `patch7a-global-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.syx`);
          return true;
        } catch {
          return false;
        }
      },
    });
    if (result.status === 'written') {
      setLastGlobalPrevious({ bytes: result.previous, at: Date.now() });
      setGlobalData({ patch: { kind: 'global', index: null, data: result.readback }, source: 'synth', at: Date.now() });
      say('RX global dump: write verified — Global module updated', 'ok');
    } else if (result.status === 'changed-on-synth') {
      setGlobalData({ patch: { kind: 'global', index: null, data: result.fresh }, source: 'synth', at: Date.now() });
    }
    return result;
  };

  /** restores the pre-write memory captured by the last write in this session */
  const restoreGlobalMemory = async (): Promise<GlobalWriteResult> => {
    if (!identity || !lastGlobalPrevious) return { status: 'rejected', reason: 'Nothing to restore.' };
    const current = globalData?.patch.data ?? lastGlobalPrevious.bytes;
    const result = await writeGlobalBytes(link, identity.channel, current, lastGlobalPrevious.bytes, {
      backingUp: backingUpRef.current,
    });
    if (result.status === 'written') {
      setGlobalData({ patch: { kind: 'global', index: null, data: result.readback }, source: 'synth', at: Date.now() });
      setLastGlobalPrevious(null);
      say('RX global dump: previous settings restored and verified', 'ok');
    }
    return result;
  };

  /* ------------------------------------------------------------------ */
  /* connection pipeline — drives the stepper in ConnectionPanel         */
  /* ------------------------------------------------------------------ */

  const setStep = (step: ConnectStepId, info: Partial<ConnectStepInfo>) =>
    setConnectSteps((prev) => ({ ...prev, [step]: { ...prev[step], ...info } }));

  const connect = async () => {
    if (!midiSupported) {
      toast('Web MIDI is unavailable — use Chrome/Edge in a secure context (HTTPS or localhost); on Android connect through USB OTG', 'warn');
      return;
    }
    if (backingUpRef.current) {
      toast('Backup in progress — wait or cancel it before reconnecting', 'info');
      return;
    }
    if (!demoActive && !discardOk()) return;
    if (connectingRef.current) return;
    connectingRef.current = true;
    setConnectRunning(true);
    setConnectError(null);
    setConnectSteps(freshConnectSteps());
    const releaseConnectHold = link.hold();
    try {
      // 1 — MIDI access (with SysEx)
      setStep('access', { state: 'active' });
      const en = await enable();
      if (!en) {
        setStep('access', { state: 'error' });
        const denied = enableErrorRef.current === 'NotAllowedError' || enableErrorRef.current === 'SecurityError';
        setConnectError({
          step: 'access',
          title: 'MIDI permission denied',
          hint: denied
            ? 'Allow MIDI + SysEx access for this site in the browser site settings, then retry. Web MIDI needs Chrome, Edge or Firefox in a secure context (HTTPS/localhost).'
            : 'The browser refused Web MIDI access. Use Chrome, Edge or Firefox in a secure context (HTTPS/localhost) and allow MIDI + SysEx when asked.',
        });
        return;
      }
      setStep('access', { state: 'done' });

      // 2 — port pair
      setStep('ports', { state: 'active' });
      if (!en.inId || !en.outId) {
        setStep('ports', { state: 'error' });
        setConnectError({
          step: 'ports',
          title: 'No microX/X50 ports found',
          hint: 'Check the USB cable, make sure the synth is powered on, and close other apps that may hold the MIDI port. You can also choose the ports manually.',
        });
        return;
      }
      const inName = en.ins.find((p) => p.id === en.inId)?.name ?? en.inId;
      const outName = en.outs.find((p) => p.id === en.outId)?.name ?? en.outId;
      setStep('ports', { state: 'done', detail: `${inName} → ${outName}` });

      // 3 — device inquiry
      setStep('identify', { state: 'active' });
      const id = await identify(en.inId, en.outId);
      if (!id) {
        setStep('identify', { state: 'error' });
        setConnectError({
          step: 'identify',
          title: 'Synth did not answer Device Inquiry',
          hint: 'Check that the input/output pair is correct and that the synth is on. Try choosing the ports manually.',
        });
        return;
      }
      setStep('identify', { state: 'done', detail: `${id.model} · ch ${id.channel + 1}` });
      if (backupLib.source === 'demo') leaveDemo(true);
      toast(`Connected to ${id.model}`, 'ok');

      // 4 — device mode (non-PROG is a warning, not a blocker: the current-program
      //    dump still returns the program edit buffer in COMBI PLAY)
      setStep('mode', { state: 'active' });
      const mode = await probeModeState(id);
      if (mode == null) {
        setStep('mode', { state: 'warn', detail: 'no answer — continuing anyway' });
      } else if (mode !== Mode.ProgPlay && mode !== Mode.ProgEdit) {
        setStep('mode', { state: 'warn', detail: `Synth is in ${modeLabel(mode)}; the editor will still try to read the program buffer` });
      } else {
        setStep('mode', { state: 'done', detail: modeLabel(mode) });
      }

      // 5 — current program dump
      setStep('dump', { state: 'active' });
      const patch = await probeCurrentProgram(id);
      if (!patch || patch.data.length !== SPEC.tables.program.size) {
        setStep('dump', { state: 'error' });
        setConnectError({
          step: 'dump',
          title: 'Program dump incomplete',
          hint: 'Retry — the synth may be busy or in a modal panel state.',
        });
        return;
      }
      setStep('dump', { state: 'done', detail: patchName(patch) });
      toast('Edit buffer synchronized', 'ok');

      // 6 — editor + live sync verification
      const live = await openPatchInEditor(patch, id, { respectForeignMode: true });
      setDisconnected(false);
      disconnectedRef.current = false;
      setStep('ready', { state: 'done' });
      setConnectReady(true);
      if (live) toast('Live sync active', 'ok');
    } finally {
      releaseConnectHold();
      connectingRef.current = false;
      setConnectRunning(false);
    }
  };

  // auto-connect on load when the user already granted MIDI + SysEx and opted in
  useEffect(() => {
    if (!getPrefs().autoConnect) return;
    let cancelled = false;
    (async () => {
      try {
        const perm = await navigator.permissions?.query({ name: 'midi', sysex: true } as unknown as PermissionDescriptor);
        const permission = perm?.state ?? 'unsupported';
        if (!cancelled && shouldAutoConnect({ autoConnect: true, permission, search: window.location.search, hash: window.location.hash })) void connect();
      } catch {
        /* permissions API unsupported for MIDI — the manual Connect button stays */
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // demo deep-link: patch7a.com/?demo=1 (or #demo) drops the visitor straight into the
  // guided offline demo — the shareable URL for outreach posts and the user manual
  useEffect(() => {
    if (hasDemoDeepLink(window.location.search, window.location.hash)) enterDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Browser-session autosave: debounce edit notifications, and also snapshot the
  // clean baseline whenever a program editor opens so a confirmed replace truly
  // replaces the recoverable session. RAM-only; localStorage never touches MIDI.
  useEffect(() => {
    if (!editor || !autosaveAllowed({ demoActive, patchKind: editor.patch.kind })) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const write = () => {
      saveSessionSnapshot({ name: patchName(editor.patch), dirty: editor.dirty, data: editor.data });
    };
    const flush = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      write();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    write();
    const unsubscribe = editor.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(write, 1000);
    });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [editor, demoActive]);

  // browser/tab close is the only destructive path a prompt can still protect
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!editorRef.current?.dirty || demoActive || !getPrefs().confirmDiscard) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  });

  // re-render on editor changes and track the last modified parameter for the header
  useEffect(() => {
    editorRef.current = editor;
    if (!editor) {
      setLastParam(null);
      return;
    }
    return editor.subscribe((change) => {
      if (change.field) {
        try {
          setLastParam({ name: change.field.name, value: editor.getField(change.field) });
        } catch {
          /* field unreadable in the new data — skip */
        }
      }
      forceRender();
    });
  }, [editor]);

  // discard confirmation for paths that replace the editor contents.
  // NOT applied to the automatic panel Program-Change refresh — the synth already changed.
  const discardOk = (): boolean => {
    if (!getPrefs().confirmDiscard || !editorRef.current?.dirty) return true;
    return window.confirm('You have unsaved edits in the current program. Opening another patch will discard them. Continue?');
  };
  const guardedOpenInEditor = (p: Patch) => { if (discardOk()) void openPatchInEditor(p, identity, { respectForeignMode: true }); };
  const guardedSendToSynth = (p: Patch) => {
    const current = editorRef.current;
    // Pushing the already-open editor contents is not a destructive replacement,
    // even though the librarian uses this same entry point for a different patch.
    if (current && patchesEqual(current.patch, p)) {
      sendPatchToSynth(p);
      return;
    }
    if (discardOk()) sendPatchToSynth(p);
  };
  const guardedRefresh = () => { if (discardOk()) void refreshEditor(); };
  const guardedOpenEditor = () => { if (discardOk()) openEditor(); };

  const restoreSession = () => {
    if (!sessionSnapshot || !discardOk()) return;
    const data = sessionSnapshotBytes(sessionSnapshot);
    if (!data || data.length !== SPEC.tables.program.size) {
      toast('Saved session is corrupt or is not a program-sized edit buffer', 'err');
      return;
    }
    const p: Patch = { kind: 'program', index: null, data };
    // Deliberately offline: pass null identity so restoring never probes the mode
    // or transmits anything. The explicit ⇪ synth RAM action is the only TX path.
    setSessionRestored(true);
    void openPatchInEditor(p, null);
    toast('Session restored locally — push to synth RAM only when ready', 'ok');
  };
  const discardSession = () => {
    clearSessionSnapshot();
    setSessionSnapshot(null);
    toast('Browser session autosave discarded', 'info');
  };

  /* ------------------------------------------------------------------ */
  /* demo mode — generated example content, no hardware involved          */
  /* ------------------------------------------------------------------ */

  const leaveDemo = (clearLibrary: boolean) => {
    syncUnsubRef.current?.();
    syncUnsubRef.current = null;
    setEditor(null);
    setLiveSync(false);
    activeCombiRef.current = null;
    setActiveCombi(null);
    if (clearLibrary && backupLib.source === 'demo') backupLib.clearLibrary();
    demoEntryGuardRef.current = false;
  };

  const enterDemo = () => {
    if (demoActive || demoEntryGuardRef.current) return;
    if (!canEnterDemo({ demoActive, connected: !!identity, connecting: connectingRef.current })) {
      toast('Finish or cancel the synth connection before entering the demo', 'info');
      return;
    }
    if (!discardOk()) return;
    demoEntryGuardRef.current = true;
    setConnectError(null);
    setConnectSteps(freshConnectSteps());
    setConnectReady(false);
    const demo = buildDemoLibrary();
    backupLib.injectLibrary(demo, 'demo');
    // open the featured program offline: null identity means no mode probe,
    // no live sync and zero MIDI traffic — the editor is fully local.
    void openPatchInEditor(demo.featuredProgram, null);
    // populate the combination module with the demo combi so the timbre table is
    // visible offline; edits stay local because combiLive requires a real identity
    activeCombiRef.current = demo.featuredCombination;
    setActiveCombi(demo.featuredCombination);
    // the hero collapses when the demo starts — pin the viewport to the top so the
    // banner and the freshly populated workspace are the first thing in view
    window.scrollTo(0, 0);
    say('demo mode — generated example patches loaded; nothing is transmitted', 'info');
    toast('Demo mode: exploring generated patches — no hardware needed', 'ok');
  };

  const exitDemo = () => {
    if (!discardOk()) return;
    leaveDemo(true);
    say('demo mode off — connect a synth or load a .syx backup to keep working', 'info');
  };

  const loadLibraryFile = (file: File) => {
    setLibraryReadStatus('idle');
    setLibraryReadError('');
    if (demoActive) {
      if (!discardOk()) return;
      leaveDemo(true);
    }
    void backupLib.loadFile(file);
  };

  useEffect(() => () => link.close(), [link]);
  useEffect(() => { refreshRef.current = (pc?: number) => { void refreshEditor(pc); }; });
  useEffect(() => { backingUpRef.current = backingUp; }, [backingUp]);
  useEffect(() => { programRef.current = program; }, [program]);

  const reattachPanelMirrorSync = (mode: number | null) => {
    if (mode !== Mode.ProgEdit || !identity) return;
    if (syncUnsubRef.current || !panelMirrorEditorRef.current || panelDumpTimerRef.current) return;
    const ed = editorRef.current;
    const mirrored = programRef.current;
    if (!ed || ed.patch.kind !== 'program' || ed.dirty || !mirrored || !patchesEqual(ed.patch, mirrored)) return;
    syncUnsubRef.current = attachProgramSync(ed, identity);
    setLiveSync(true);
    say('synth entered PROG EDIT — live sync re-attached to the panel-mirrored edit buffer', 'ok');
  };

  // blind-unit lifeline: poll the real device mode every few seconds and show it —
  // MODE AND STATE works even when the panel display is dead.
  useEffect(() => {
    if (!identity) return;
    let stop = false;
    const tick = async () => {
      if (backingUpRef.current || connectingRef.current || link.isHeld) return; // never interleave with a bulk transfer or a wire-owning operation
      try {
        const reply = await requestReply(link, req.modeState(identity.channel), (m) => m.length > 5 && m[4] === Fn.ModeAndState, 1200);
        if (!stop) {
          setModeState(reply);
          const mode = modeFromState(reply);
          reattachPanelMirrorSync(mode);
          const nonProg = mode === Mode.CombiPlay || mode === Mode.CombiEdit || mode === Mode.Multi;
          // fetch the live patch name once per entry into a non-PROG mode; further
          // combi changes arrive as PCs and re-fetch through the refresh path
          if (nonProg && livePatchModeRef.current !== mode) void probeLivePatchName(mode);
          if (!nonProg && livePatchModeRef.current !== null) setLivePatch(null, null);
        }
      } catch { /* transient loss — the next tick retries */ }
    };
    void tick();
    const t = setInterval(tick, 4000);
    return () => { stop = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps — the poll reads latest values through refs by design
  }, [identity, link]);

  // hot-plug: react to the synth vanishing/returning on the USB bus. On loss we keep
  // the editor and its dirty state (local editing continues) but stop everything that
  // would transmit; the dead ports make the next connect() re-open fresh ones.
  useEffect(() => {
    return link.onPortState((ev) => {
      if (ev.kind === 'disconnected') {
        if (disconnectedRef.current) return; // input+output fire together — handle the episode once
        disconnectedRef.current = true;
        backupAbortRef.current?.abort();
        if (pcTimerRef.current) { clearTimeout(pcTimerRef.current); pcTimerRef.current = null; }
        if (panelDumpTimerRef.current) { clearTimeout(panelDumpTimerRef.current); panelDumpTimerRef.current = null; }
        pendingPanelDumpRef.current = null;
        if (arp6dTimerRef.current) { clearTimeout(arp6dTimerRef.current); arp6dTimerRef.current = null; }
        arp6dQueueRef.current.clear();
        syncUnsubRef.current?.();
        syncUnsubRef.current = null;
        panelMirrorEditorRef.current = false;
        identityRef.current = null;
        setIdentity(null);
        setLiveSync(false);
        setModeState(null);
        setLivePatch(null, null);
        setConnectReady(false);
        setDisconnected(true);
        setConnectError({
          step: 'ports',
          title: 'Synth disconnected',
          hint: 'Plug it back in, power it on, then press Retry — your local edits stay in the editor.',
        });
        toast(`${ev.name} disconnected — your edits are kept locally`, 'warn');
        say(`${ev.port} port ${ev.name} disconnected`, 'info');
      } else {
        if (!disconnectedRef.current) return; // input+output fire together — handle the episode once
        disconnectedRef.current = false;
        const plan = reconnectPlan({
          autoConnect: getPrefs().autoConnect,
          editorDirty: !!editorRef.current?.dirty,
          demoActive,
          connecting: connectingRef.current,
          disconnected,
        });
        toast(plan.toast, 'info');
        say(`${ev.port} port ${ev.name} reconnected`, 'ok');
        if (plan.autoConnect) void connect();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, demoActive, disconnected]);

  const deviceMode = modeState ? modeLabel(modeFromState(modeState)) : undefined;
  const identityText = identity ? `${identity.model} · fw ${identity.version} · ch ${identity.channel + 1}` : undefined;
  const headerStatus: HeaderStatus = connectRunning
    ? 'connecting'
    : disconnected
      ? 'disconnected'
      : connectError
      ? 'error'
      : liveSync
        ? 'live'
        : identity
          ? 'connected'
          : demoActive
            ? 'demo'
            : 'offline';
  const openSettings = (section?: SettingsSection) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };

  return (
    <main className="app-shell">
      <AppHeader
        status={headerStatus}
        identityText={identityText}
        deviceMode={deviceMode}
        patchName={livePatchName ?? (editor ? patchName(editor.patch) : undefined)}
        editor={editor}
        lastParam={lastParam}
        viewMode={viewMode}
        onViewMode={setViewMode}
        onOpenSettings={() => openSettings()}
      />

      <ConnectionPanel
        steps={connectSteps}
        running={connectRunning}
        error={connectError}
        ready={connectReady && !connectError && !!identity}
        live={liveSync}
        onConnect={() => void connect()}
        onManualPorts={() => openSettings('device')}
        onLoadLibrary={loadLibraryFile}
        onExploreDemo={enterDemo}
        demoActive={demoActive}
        midiSupported={midiSupported}
      />

      {identity && editor && !liveSync && (
        <section className="live-warning" aria-label="Live edit inactive">
          <span className="demo-banner-badge">local</span>
          <span className="demo-banner-text">
            Live edit is off: {modeState && modeFromState(modeState) !== Mode.ProgPlay && modeFromState(modeState) !== Mode.ProgEdit ? `synth is in ${deviceMode}` : 'PROG EDIT is not confirmed'}. On the panel press PROGRAM [A], then hold MENU/OK and press PAGE+ once, then use ↻ refresh.
          </span>
          <button type="button" className="demo-banner-exit" onClick={guardedRefresh}>Retry live edit</button>
        </section>
      )}

      {demoActive && !identity && (
        <section className="demo-banner" aria-label="Demo mode" data-testid="demo-banner">
          <span className="demo-banner-badge">demo</span>
          <span className="demo-banner-text">
            Exploring generated example patches — no hardware connected, nothing is transmitted.
            {' '}<span className="dim">Every module below is fully editable, and the step sequencer works offline.</span>
          </span>
          <button type="button" className="demo-banner-exit" onClick={() => { if (discardOk()) void connect(); }}>connect synth</button>
          <button type="button" className="demo-banner-exit" onClick={exitDemo}>exit demo</button>
        </section>
      )}

      {viewMode === 'modern' ? (
        <ModernWorkspace
          editor={editor}
          library={backupLib.library}
          libraryLoading={backupLib.loading}
          libraryError={backupLib.error}
          libraryWarning={backupLib.warning}
          demoMode={demoActive}
          onLoadLibrary={loadLibraryFile}
          libraryRead={{
            status: libraryReadStatus,
            busy: backingUp,
            error: libraryReadError,
            steps: libraryReadStatus === 'idle' ? [] : steps,
            onStart: identity ? () => void backupAll({ forLibrary: true }) : undefined,
            onCancel: cancelBackup,
          }}
          onOpenInEditor={guardedOpenInEditor}
          onSendToSynth={guardedSendToSynth}
          connected={!!identity}
          deviceMode={deviceMode}
          combi={activeCombi}
          globalPatch={globalData?.patch ?? backupLib.library?.patches.find((p) => p.kind === 'global') ?? null}
          globalModeState={modeState}
          globalSource={globalData ? `synth (read ${new Date(globalData.at).toLocaleTimeString()})` : backupLib.library?.patches.some((p) => p.kind === 'global') ? 'backup file' : null}
          onReadGlobal={identity ? () => void readGlobalFromSynth() : undefined}
          globalWrite={{
            canWrite: !!identity && !demoActive && !backingUp,
            write: writeGlobalEdits,
            restore: restoreGlobalMemory,
            hasPrevious: !!lastGlobalPrevious,
            previousAt: lastGlobalPrevious?.at ?? null,
          }}
          combiLive={(() => { const m = modeState ? modeFromState(modeState) : null; return !!identity && (m === Mode.CombiPlay || m === Mode.CombiEdit); })()}
          combiEditLive={(() => { const m = modeState ? modeFromState(modeState) : null; return !!identity && m === Mode.CombiEdit; })()}
          onCombiModeChange={combiModeChange}
          onCombiTimbreEdit={combiTimbreEdit}
          onMasterVolume={masterVolume}
          onMasterCC={masterCC}
          onCombiArpEdit={combiArpEdit}
          perfCC={perfCC}
          arpCtl={arpCtl}
          notesIn={notesIn}
          noteOnEvents={noteOnEvents}
          onResetCC={resetCC}
          onSendArpNrpn={sendArpNrpn}
          onSendArpPatternUpdates={sendArpPatternUpdates}
          onSendNote={sendNote}
          onSendPitchBend={sendPitchBend}
          onSendCC={sendCC}
          seqHost={seqHost}
          seqChannel={identity?.channel ?? 0}
          noteOffEvents={noteOffEvents}
          sessionRestore={sessionSnapshot?.dirty && sessionRestoreVisible({ dirty: sessionSnapshot.dirty, dismissed: sessionBannerDismissed, restored: sessionRestored, editorOpen: !!editor }) ? { savedAt: sessionSnapshot.savedAt, name: sessionSnapshot.name } : null}
          onRestoreSession={restoreSession}
          onDiscardSession={discardSession}
          onDismissSessionRestore={() => setSessionBannerDismissed(true)}
        />
      ) : (
        editor ? (
          <ErrorBoundary fallback={(error, retry) => (
            <section className="sys-modulecard bottomcard"><h3>Classic LCD crashed</h3><p className="dim">{error.message}</p><button type="button" onClick={retry}>Retry</button></section>
          )}>
            <Suspense fallback={<section className="sys-modulecard bottomcard"><h3>Classic LCD</h3><p className="dim">loading…</p></section>}>
              <ClassicMode
                editor={editor}
                onRefresh={refreshEditor}
                globalPatch={globalData?.patch ?? backupLib.library?.patches.find((p) => p.kind === 'global') ?? null}
                multiPatch={backupLib.library?.patches.find((p) => p.kind === 'multi' && p.index != null) ?? null}
                library={backupLib.library}
              />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <section className="sys-modulecard bottomcard">
            <h3>Classic LCD</h3>
            <p className="dim">Dump the current program or open one from the librarian — the hardware-faithful LCD pages appear here.</p>
            <div className="conn-error-actions">
              {identity
                ? <button type="button" onClick={guardedRefresh}>Read current program</button>
                : <>
                    <button type="button" onClick={enterDemo}>Explore the demo</button>
                    <button type="button" onClick={() => void connect()}>Connect</button>
                  </>}
            </div>
          </section>
        )
      )}

      {steps.length > 0 && (
        <section className="sys-modulecard bottomcard">
          <h3>Backup</h3>
          {steps.map((s, i) => s && (
            <div key={i} className={`line ${s.state === 'done' ? 'ok' : s.state === 'failed' ? 'err' : 'info'}`}>
              {s.state === 'done' ? '✓' : s.state === 'partial' ? '⚠' : s.state === 'failed' ? '✗' : '…'} {s.step}
              {s.state === 'done' && <span className="dim"> — {s.objects} objects, {s.bytes} bytes</span>}
              {s.state === 'partial' && <span> — {s.error}</span>}
              {s.state === 'failed' && <span> — {s.error}</span>}
            </div>
          ))}
          {backingUp && <button type="button" onClick={cancelBackup}>Cancel backup</button>}
          {backup && <button type="button" onClick={downloadBackup}>{backup.complete ? 'Download .syx' : 'Download partial .syx'} ({(backup.syx.length / 1024).toFixed(0)} KB)</button>}
        </section>
      )}

      <footer className="app-footer">
        <p>
          <strong>PATCH:7A</strong> is an independent, unofficial browser tool. Korg, microX,
          X50 and Triton are trademarks of Korg Inc.; this project is not affiliated with,
          endorsed by, or sponsored by Korg.
        </p>
        <p>
          Edits are transmitted to the synth&apos;s RAM edit buffer only — Patch7A never issues
          flash-write/store commands. If you store a sound from the hardware panel, that remains
          a deliberate action on the synth, outside the app.
        </p>
      </footer>

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        onClose={() => setSettingsOpen(false)}
        device={{
          connected: !!identity,
          midiSupported,
          identityText,
          deviceMode,
          inputs,
          outputs,
          inId,
          outId,
          onInId: setInId,
          onOutId: setOutId,
          busy: busy || backingUp,
          onConnect: () => { if (discardOk()) void connect(); },
          onIdentify: () => void identify(),
          onModeState: () => void probeModeState(),
          onDumpProgram: () => void probeCurrentProgram(),
          canEditProgram: !!program,
          onEditProgram: guardedOpenEditor,
          canRefresh: !!editor,
          onRefresh: guardedRefresh,
          log,
        }}
        backup={{
          identified: !!identity,
          backingUp,
          steps,
          backup,
          onBackup: () => void backupAll(),
          onCancel: cancelBackup,
          onDownload: downloadBackup,
          libSource: backupLib.source,
          libCount: backupLib.library?.patches.length ?? 0,
          libLoading: backupLib.loading,
          libError: backupLib.error,
          libWarning: backupLib.warning,
          onLoadFile: (file) => void loadLibraryFile(file),
          onBeforeWorkspaceExport: () => {
            const ed = editorRef.current;
            if (ed?.patch.kind === 'program') {
              saveSessionSnapshot({ name: patchName(ed.patch), dirty: ed.dirty, data: ed.data });
            }
          },
        }}
      />

      <ToastStack toasts={toasts} dismiss={dismissToast} />
    </main>
  );
}
