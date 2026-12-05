import { useEffect, useRef, useState } from 'react';
import { MidiLink, requestReply, type MidiPortInfo } from './midi/link';
import { DEVICE_INQUIRY_REQUEST, parseDeviceInquiry, GEOMETRY, type DeviceIdentity } from './core/device';
import { req, parseDump, Fn, arpParameterChange } from './core/sysex';
import { patchName, type Patch } from './core/model';
import { SPEC } from './core/spec';
import { runBackup, type BackupStepProgress, type BackupResult } from './midi/session';
import { PatchEditor } from './core/editor';
import { attachLiveSync } from './midi/sync';
import { ensureProgEdit, modeFromState, modeLabel } from './midi/mode';
import TestPanel from './ui/TestPanel';
import { Mode } from './core/sysex';
import ModernWorkspace from './ui/modern/ModernWorkspace';
import { ClassicMode } from './ui/classic';
import { ThemeSettings } from './ui/system/theme';
import { useBackupLibrary } from './ui/useBackupLibrary';
import { editBufferDump } from './core/library';
import type { ArpParamUpdate } from './core/arp';

const hex = (data: Uint8Array, max = 64): string =>
  [...data.subarray(0, max)].map((b) => b.toString(16).padStart(2, '0')).join(' ') +
  (data.length > max ? ` … (+${data.length - max})` : '');

interface LogEntry { at: string; text: string; kind: 'info' | 'ok' | 'err' | 'tx' | 'rx' }

type Stage = 'unsupported' | 'idle' | 'enabled' | 'identified';

export default function App() {
  const linkRef = useRef(new MidiLink());
  const syncUnsubRef = useRef<(() => void) | null>(null);
  const monitorUnsubRef = useRef<(() => void) | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);
  const backingUpRef = useRef(false);
  const pcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arp6dQueueRef = useRef(new Map<string, { pattern: number; update: ArpParamUpdate }>());
  const arp6dTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arp6dLastLogRef = useRef(0);
  const link = linkRef.current;
  const [stage, setStage] = useState<Stage>(MidiLink.supported() ? 'idle' : 'unsupported');
  const [inputs, setInputs] = useState<MidiPortInfo[]>([]);
  const [outputs, setOutputs] = useState<MidiPortInfo[]>([]);
  const [inId, setInId] = useState('');
  const [outId, setOutId] = useState('');
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [program, setProgram] = useState<Patch | null>(null);
  const [modeState, setModeState] = useState<Uint8Array | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<BackupStepProgress[]>([]);
  const [backup, setBackup] = useState<BackupResult | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [editor, setEditor] = useState<PatchEditor | null>(null);
  const [perfCC, setPerfCC] = useState<Record<number, number>>({});
  const [arpCtl, setArpCtl] = useState<Record<string, number>>({});
  const [notesIn, setNotesIn] = useState<Record<number, { velocity: number; channel: number; at: number }>>({});
  const [noteOnEvents, setNoteOnEvents] = useState<{ note: number; velocity: number; channel: number; at: number }[]>([]);
  const nrpnSelRef = useRef<{ msb: number | null; lsb: number | null }>({ msb: null, lsb: null });
  const [viewMode, setViewMode] = useState<'modern' | 'classic'>('modern');
  const backupLib = useBackupLibrary();

  const say = (text: string, kind: LogEntry['kind'] = 'info') =>
    setLog((l) => [...l.slice(-200), { at: new Date().toLocaleTimeString(), text, kind }]);

  const enable = async () => {
    try {
      await link.enable();
      const ins = link.listInputs();
      const outs = link.listOutputs();
      setInputs(ins);
      setOutputs(outs);
      // auto-pair by name: microX shows up as "microX" / "microX MIDI 1" etc.
      for (const o of outs) {
        const match = ins.find((i) => i.name === o.name) ?? ins.find((i) => i.name.includes(o.name) || o.name.includes(i.name));
        if (match) { setInId(match.id); setOutId(o.id); break; }
      }
      if (ins.length === 1) setInId(ins[0].id);
      if (outs.length === 1) setOutId(outs[0].id);
      setStage('enabled');
      say(`MIDI enabled: ${ins.length} inputs, ${outs.length} outputs`, 'ok');
    } catch (e) {
      say(`MIDI access denied: ${(e as Error).message}`, 'err');
    }
  };

  const openPorts = (): boolean => {
    try {
      link.open(inId, outId);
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
              setNoteOnEvents((events) => [...events.slice(-400), { note, velocity, channel, at }]);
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
        // panel program change: the dial in PLAY swaps the whole edit buffer — mirror it
        // once the dial stops (debounced). Essential for dead-screen units: the web IS the display.
        if ((data[0]! & 0xf0) === 0xc0) {
          if (pcTimerRef.current) clearTimeout(pcTimerRef.current);
          pcTimerRef.current = setTimeout(() => {
            say('program changed from the panel — re-reading the edit buffer', 'info');
            refreshRef.current?.();
          }, 700);
        }
      });
      return true;
    } catch (e) {
      say(`cannot open ports: ${(e as Error).message}`, 'err');
      return false;
    }
  };

  const identify = async () => {
    if (!openPorts()) return;
    setBusy(true);
    say('TX device inquiry', 'tx');
    try {
      const reply = await requestReply(link, DEVICE_INQUIRY_REQUEST, (m) => parseDeviceInquiry(m) !== null, 3000);
      const id = parseDeviceInquiry(reply)!;
      setIdentity(id);
      setStage('identified');
      const g = GEOMETRY[id.model];
      say(`RX inquiry reply: ${id.model} (member 0x${id.memberCode.toString(16)}), firmware ${id.version}, global ch ${id.channel + 1}`, 'ok');
      say(`geometry: ${g.programSlots} programs in ${g.programBanks} banks, ext.control ${g.hasExtControl ? 'yes' : 'no'}`, 'info');
    } catch (e) {
      say(`no reply — is the synth on and connected? (${(e as Error).message})`, 'err');
    } finally {
      setBusy(false);
    }
  };

  const probeModeState = async () => {
    if (!identity) return;
    setBusy(true);
    const ch = identity.channel;
    say(`TX mode/state request (ch ${ch + 1})`, 'tx');
    try {
      const reply = await requestReply(link, req.modeState(ch), (m) => m.length > 5 && m[4] === Fn.ModeAndState, 2000);
      setModeState(reply);
      say(`RX mode & state: ${hex(reply)}`, 'rx');
      say(`current mode: ${modeLabel(modeFromState(reply))}`, 'info');
    } catch (e) {
      say(`mode/state failed: ${(e as Error).message}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  const probeCurrentProgram = async () => {
    if (!identity) return;
    setBusy(true);
    const ch = identity.channel;
    say(`TX current program dump request (ch ${ch + 1})`, 'tx');
    try {
      const reply = await requestReply(link, req.currentProgram(ch), (m) => m.length > 5 && m[4] === Fn.CurrentProgramDump, 3000);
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
    } catch (e) {
      say(`current program dump failed: ${(e as Error).message} — the synth may not be in PROG mode (fn 0x26 = format error)`, 'err');
    } finally {
      setBusy(false);
    }
  };



  const openPatchInEditor = async (p: Patch) => {
    // drop the previous editor's inbound listener before attaching a new one —
    // it lives on the shared MidiLink and would otherwise leak and double-apply
    syncUnsubRef.current?.();
    syncUnsubRef.current = null;
    const ed = new PatchEditor(p);
    let live = false;
    if (identity) {
      // Hardware-validated: func 41 writes are NAC'd unless the synth is truly in the
      // matching EDIT mode. ACK alone is not proof — ensureProgEdit re-reads MODE & STATE.
      say('checking synth mode before enabling live edit…', 'info');
      const result = await ensureProgEdit(link, identity.channel);
      if (result.ok) {
        live = true;
        say(`synth confirmed in PROG EDIT${result.already ? ' (already there)' : ` after ${result.attempts} attempt(s)`} — live sync is bidirectional`, 'ok');
        // throttle per-field remote logging: a knob sweep emits dozens of func 41 messages
        const lastLog = new Map<string, number>();
        syncUnsubRef.current = attachLiveSync(ed, link, identity.channel, Mode.ProgEdit, {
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
      } else {
        say(
          `live edit disabled: synth is still ${modeLabel(result.mode)}. On the panel, use PROGRAM [A], then hold MENU/OK and press PAGE+ once; then press refresh. (${result.error ?? 'mode not confirmed'})`,
          'err',
        );
      }
    }
    setEditor(ed);
    say(`editor open — edits ${live ? 'sync live both ways with the edit buffer' : identity ? 'are local until PROG EDIT is confirmed' : 'are local (no synth connected)'}`, live ? 'ok' : 'info');
  };

  // re-dump the synth's edit buffer and reload the editor — use after changing patches on the synth
  const refreshEditor = async () => {
    if (!identity) return;
    setBusy(true);
    try {
      const reply = await requestReply(link, req.currentProgram(identity.channel), (m) => m.length > 5 && m[4] === Fn.CurrentProgramDump, 3000);
      const dump = parseDump(reply);
      const p: Patch = { kind: 'program', index: null, data: dump.data };
      setProgram(p);
      await openPatchInEditor(p); // verifies/re-enters ProgEdit — the synth drops to Play on patch change
      say(`editor refreshed from synth: "${patchName(p)}"`, 'ok');
    } catch (e) {
      say(`refresh failed: ${(e as Error).message}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  const openEditor = () => {
    if (!program) return;
    openPatchInEditor(program);
  };

  const sendPatchToSynth = (p: Patch) => {
    if (!identity) return;
    try {
      const bytes = editBufferDump(p, identity.channel);
      link.send(bytes);
      say(`TX ${bytes.length} bytes — ${patchName(p)} loaded into edit buffer`, 'tx');
      // The editor must follow the exact bytes now audible in the synth. Previously the
      // old patch stayed open here, which left stale modified values and the old name on screen.
      void openPatchInEditor(p);
    } catch (e) {
      say(`send failed: ${(e as Error).message}`, 'err');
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

  const backupAll = async () => {
    if (!identity) return;
    if (!openPorts()) return;
    setBackingUp(true);
    setBackup(null);
    setSteps([]);
    say('starting full backup (bulk requests — hardware-validated path)', 'tx');
    try {
      const result = await runBackup(link, identity.channel, (p) => {
        setSteps((s) => {
          const next = [...s];
          next[p.index] = p;
          return next;
        });
        if (p.state === 'done') say(`${p.step}: ${p.objects} objects, ${p.bytes} bytes`, 'ok');
        if (p.state === 'failed') say(`${p.step}: FAILED — ${p.error}`, 'err');
      });
      setBackup(result);
      say(`backup complete: ${result.syx.length} bytes`, 'ok');
    } catch (e) {
      say(`backup failed: ${(e as Error).message}`, 'err');
    } finally {
      setBackingUp(false);
    }
  };

  const downloadBackup = () => {
    if (!backup) return;
    const blob = new Blob([backup.syx.buffer as ArrayBuffer], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `microx-backup-${new Date().toISOString().slice(0, 10)}.syx`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  useEffect(() => () => link.close(), [link]);
  useEffect(() => { refreshRef.current = () => { void refreshEditor(); }; });
  useEffect(() => { backingUpRef.current = backingUp; }, [backingUp]);

  // blind-unit lifeline: poll the real device mode every few seconds and show it —
  // MODE AND STATE works even when the panel display is dead.
  useEffect(() => {
    if (!identity) return;
    let stop = false;
    const tick = async () => {
      if (backingUpRef.current) return; // never interleave with a bulk transfer
      try {
        const reply = await requestReply(link, req.modeState(identity.channel), (m) => m.length > 5 && m[4] === Fn.ModeAndState, 1200);
        if (!stop) setModeState(reply);
      } catch { /* transient loss — the next tick retries */ }
    };
    void tick();
    const t = setInterval(tick, 4000);
    return () => { stop = true; clearInterval(t); };
  }, [identity, link]);

  if (stage === 'unsupported') {
    return (
      <main className="app-shell narrow-shell">
        <h1>microX editor</h1>
        <p className="err">This browser does not support Web MIDI.</p>
        <p>Use Chrome, Edge, Opera or Firefox 108+ on desktop.</p>
      </main>
    );
  }

  const deviceMode = modeState ? modeLabel(modeFromState(modeState)) : undefined;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <h1>microX editor</h1>
          <div className="dim tagline">offline-first librarian · RAM-safe editor · blind-unit screen</div>
        </div>
        <div className="topstatus">
          {identity ? <span className="pill okpill">{identity.model} · fw {identity.version} · ch {identity.channel + 1}</span> : <span className="pill">offline</span>}
          {deviceMode && <span className="pill">device: {deviceMode}</span>}
          {editor?.dirty && <span className="pill warmpill">modified</span>}
        </div>
        <nav className="mode-switch" aria-label="editor mode">
          <button type="button" className={viewMode === 'modern' ? 'active' : ''} onClick={() => setViewMode('modern')}>modern</button>
          <button type="button" className={viewMode === 'classic' ? 'active' : ''} onClick={() => setViewMode('classic')}>classic LCD</button>
        </nav>
      </header>

      <section className="setup-strip">
        {stage === 'idle' ? (
          <>
            <span>Connect the synth by USB or MIDI DIN, then grant MIDI access (SysEx required).</span>
            <button type="button" onClick={enable}>Enable MIDI</button>
          </>
        ) : (
          <details>
            <summary>MIDI connection {identity ? '— connected' : '— not identified'}</summary>
            <div className="row">
              <label>Input
                <select value={inId} onChange={(e) => setInId(e.target.value)}>
                  <option value="">—</option>
                  {inputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label>Output
                <select value={outId} onChange={(e) => setOutId(e.target.value)}>
                  <option value="">—</option>
                  {outputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <button type="button" disabled={!inId || !outId || busy} onClick={identify}>Identify synth</button>
            </div>
          </details>
        )}
        <details>
          <summary>appearance</summary>
          <ThemeSettings />
        </details>
        {identity && (
          <details>
            <summary>device actions</summary>
            <div className="row">
              <button type="button" disabled={busy} onClick={probeModeState}>Mode & state</button>
              <button type="button" disabled={busy} onClick={probeCurrentProgram}>Dump current program</button>
              {program && <button type="button" disabled={busy} onClick={openEditor}>Edit current program</button>}
              {editor && <button type="button" disabled={busy} onClick={refreshEditor}>↻ refresh from synth</button>}
              <button type="button" disabled={busy || backingUp} onClick={backupAll}>{backingUp ? 'Backing up…' : 'Full backup (.syx)'}</button>
            </div>
          </details>
        )}
      </section>

      {viewMode === 'modern' ? (
        <ModernWorkspace
          editor={editor}
          library={backupLib.library}
          libraryLoading={backupLib.loading}
          libraryError={backupLib.error}
          onLoadLibrary={(file) => void backupLib.loadFile(file)}
          onOpenInEditor={openPatchInEditor}
          onSendToSynth={sendPatchToSynth}
          connected={!!identity}
          deviceMode={deviceMode}
          perfCC={perfCC}
          arpCtl={arpCtl}
          notesIn={notesIn}
          noteOnEvents={noteOnEvents}
          onResetCC={resetCC}
          onSendArpNrpn={sendArpNrpn}
          onSendArpPatternUpdates={sendArpPatternUpdates}
          onSendNote={sendNote}
        />
      ) : (
        editor ? <ClassicMode editor={editor} onRefresh={refreshEditor} /> : <section className="sys-modulecard bottomcard"><h3>Classic LCD</h3><p className="dim">Dump the current program or open one from the librarian — the hardware-faithful LCD pages appear here.</p></section>
      )}

      {editor && (
        <details className="diagnostics">
          <summary>live validation / diagnostic test panel</summary>
          <TestPanel editor={editor} />
        </details>
      )}

      {steps.length > 0 && (
        <section className="sys-modulecard bottomcard">
          <h3>Backup</h3>
          {steps.map((s, i) => s && (
            <div key={i} className={`line ${s.state === 'done' ? 'ok' : s.state === 'failed' ? 'err' : 'info'}`}>
              {s.state === 'done' ? '✓' : s.state === 'failed' ? '✗' : '…'} {s.step}
              {s.state === 'done' && <span className="dim"> — {s.objects} objects, {s.bytes} bytes</span>}
              {s.state === 'failed' && <span> — {s.error}</span>}
            </div>
          ))}
          {backup && <button type="button" onClick={downloadBackup}>Download .syx ({(backup.syx.length / 1024).toFixed(0)} KB)</button>}
        </section>
      )}

      <section className="sys-modulecard bottomcard log">
        <h3>Log</h3>
        {log.length === 0 && <p className="dim">nothing yet</p>}
        {log.map((e, i) => <div key={i} className={`line ${e.kind}`}><span className="dim">{e.at}</span> {e.text}</div>)}
      </section>
    </main>
  );
}
