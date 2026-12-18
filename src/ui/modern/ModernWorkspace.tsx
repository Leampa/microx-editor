import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Knob } from '../design/Knob';
import { PatchEditor } from '../../core/editor';
import { SPEC, isParam, type ParamField } from '../../core/spec';
import { editBufferDump, type Library } from '../../core/library';
import type { Patch } from '../../core/model';
import { Fn, Mode, parseDump, splitSyx } from '../../core/sysex';
import { ModuleGrid, type ModuleDef } from '../design/ModuleGrid';
import { InfoButton } from '../design/InfoButton';
import Librarian, { type LibraryReadState } from '../Librarian';

const ArpPatternViewer = lazy(() => import('../arp/ArpPatternViewer'));

import { arpFromPatch, arpProgramValueFromUserIndex, arpProgramValueLabel, arpUserIndexFromProgramValue, diffArpPatterns, type ArpParamUpdate } from '../../core/arp';
import { FxSuite, SpecModule, useEditorVersion } from './fields';
import PerfCcRail from './PerfCcRail';
import ArpTestKeyboard from './ArpTestKeyboard';
import { JoystickPad } from './JoystickPad';
import { StepSequencer } from '../seq/StepSequencer';
import CombiModule from './CombiModule';
import { combiTimbres, timbreEffectiveChannel, type CombiArpGroup } from '../../core/combi';
import { getRaw } from '../../core/fields';
import { useDrumKits } from './useDrumKits';
import { programAvailability } from '../../core/availability';
import GlobalModule from './GlobalModule';
import MultiModule from './MultiModule';
import type { SeqHost } from '../seq/engine';
import '../seq/seq.css';
import { VizPanel } from '../viz/ParameterVisualizer';
import { FilterVizBlock, AmpVizBlock, ModVizBlock } from '../viz/moduleViz';
import './modern.css';
import { downloadBlob } from '../download';

/** localStorage key for the modern module layout — v2 applies the signal-flow order */
export const MODERN_LAYOUT_KEY = 'modern-v2';

/** static module list (id/title/width) — used by Settings → Workspace for the layout map */
export const MODERN_MODULES: { id: string; title: string; wide?: boolean; narrow?: boolean; defaultHidden?: boolean }[] = [
  { id: 'program', title: 'Program', wide: true },
  { id: 'combi', title: 'Combination', wide: true },
  { id: 'library', title: 'Librarian', wide: true },
  { id: 'global', title: 'Global' },
  { id: 'multi', title: 'Multi' },
  { id: 'joystick', title: 'Joystick / XY', narrow: true },
  { id: 'master', title: 'Master volume', narrow: true },
  { id: 'osc1', title: 'Oscillator 1' },
  { id: 'osc2', title: 'Oscillator 2' },
  { id: 'filter1', title: 'Filter 1' },
  { id: 'filter2', title: 'Filter 2' },
  { id: 'amp', title: 'Amp / output' },
  { id: 'mod', title: 'Modulation · LFO / Pitch EG' },
  { id: 'viz-filter1', title: 'Curves · Filter 1', wide: true, defaultHidden: true },
  { id: 'viz-filter2', title: 'Curves · Filter 2', wide: true, defaultHidden: true },
  { id: 'viz-amp', title: 'Curves · Amp', wide: true, defaultHidden: true },
  { id: 'viz-mod', title: 'Curves · Modulation', wide: true, defaultHidden: true },
  { id: 'fx', title: 'Effects', wide: true },
  { id: 'arp', title: 'Arpeggiator' },
  { id: 'arpview', title: 'Arp pattern grid', wide: true },
  { id: 'testkeys', title: 'Test keyboard', wide: true, defaultHidden: true },
  { id: 'seq', title: 'Step sequencer', wide: true },
];

const params = SPEC.tables.program.fields.filter(isParam);
const group = (...sections: string[]): [string, ParamField[]][] => sections.map((s) => [
  s.replace(/OSCILLATOR (\d) /, 'OSC$1 ').replace(' PARAMETERS', '').replace(' KEYBOARD TRACK', ' KBD'),
  params.filter((f) => f.section === s),
] as [string, ParamField[]]).filter(([, fs]) => fs.length);

function patchKey(p: Patch) { return `${p.kind}:${p.index ?? 'x'}`; }

export interface ModernWorkspaceProps {
  editor: PatchEditor | null;
  library: Library | null;
  libraryLoading: boolean;
  libraryError: string;
  libraryWarning?: string;
  demoMode?: boolean;
  onLoadLibrary: (file: File) => void;
  libraryRead?: LibraryReadState;
  onOpenInEditor: (p: Patch) => void;
  onSendToSynth: (p: Patch) => void;
  connected: boolean;
  deviceMode?: string;
  /** live combination edit buffer mirror (null unless the synth is in a combi mode) */
  combi?: Patch | null;
  /** decoded GLOBAL dump source — synth read takes priority, library/backup is the fallback */
  globalPatch?: Patch | null;
  /** live MODE AND STATE reply — carries the MIDI/global flags absent from the GLOBAL dump */
  globalModeState?: Uint8Array | null;
  /** provenance label for the global data ("backup file" / "synth (read HH:MM)") */
  globalSource?: string | null;
  /** read-only GLOBAL dump request — present only when connected */
  onReadGlobal?: () => void;
  globalWrite?: {
    canWrite: boolean;
    write: (edits: Partial<Record<import('../../core/globalEdit').GlobalEditKey, number>>, baseline: Uint8Array) => Promise<import('../../midi/globalWrite').GlobalWriteResult>;
    restore: () => Promise<import('../../midi/globalWrite').GlobalWriteResult>;
    hasPrevious: boolean;
    previousAt: number | null;
  };
  /** connected && synth confirmed in COMBI PLAY/EDIT — timbre edits transmit */
  combiLive?: boolean;
  /** connected && synth confirmed in COMBI EDIT — TABLE 2 timbre params unlock */
  combiEditLive?: boolean;
  /** user-initiated verified hop between COMBI PLAY and COMBI EDIT */
  onCombiModeChange?: (mode: Mode) => void;
  onCombiTimbreEdit?: (timbre: number, sub: number, value: number) => void;
  /** CC7 master volume — sent on every sounding channel (combi timbres / global) */
  onMasterVolume?: (value: number) => void;
  /** any master CC (sustain 64, all-notes-off 123…) — same channel targeting as master volume */
  onMasterCC?: (cc: number, value: number) => void;
  onCombiArpEdit?: (group: CombiArpGroup, sub: number, value: number) => void;
  perfCC: Record<number, number>;
  arpCtl: Record<string, number>;
  notesIn: Record<number, { velocity: number; channel: number; at: number }>;
  noteOnEvents: { note: number; velocity: number; channel: number; at: number; perfAt?: number }[];
  noteOffEvents?: { note: number; channel: number; at: number; perfAt?: number }[];
  onResetCC: (cc: number, value: number) => void;
  onSendArpNrpn: (key: string, value: number) => void;
  onSendArpPatternUpdates: (pattern: number, updates: ArpParamUpdate[]) => void;
  onSendNote: (note: number, on: boolean, velocity?: number) => void;
  /** host for the self-contained step sequencer (send + clock); undefined when offline */
  seqHost?: SeqHost;
  /** MIDI channel for sequencer output (global channel of the device) */
  seqChannel?: number;
  onSendPitchBend: (value14: number) => void;
  onSendCC: (cc: number, value: number) => void;
  sessionRestore?: { savedAt: number; name: string } | null;
  onRestoreSession?: () => void;
  onDiscardSession?: () => void;
  onDismissSessionRestore?: () => void;
}

/** Modular modern editor: synthesis blocks as independently arrangeable modules. */
/** Big-panel-style master volume knob + performance buttons — CC senders. The knob
 *  displays full scale with a dash until first touched (the synth's CC7 state is not
 *  readable). Sustain is a latching CC64 toggle; panic is a momentary all-notes-off. */
function MasterVolume({ connected, onSend, onSendCC }: {
  connected: boolean;
  onSend?: (value: number) => void;
  onSendCC?: (cc: number, value: number) => void;
}): ReactNode {
  const [value, setValue] = useState(127);
  const [touched, setTouched] = useState(false);
  const [sustain, setSustain] = useState(false);
  const enabled = connected && !!onSend;
  const send = (v: number) => {
    setValue(v);
    if (!touched) setTouched(true);
    onSend?.(v);
  };
  return (
    <div className="mvol-root">
      <div className="mvol-knobwrap">
        <Knob
          value={value}
          min={0}
          max={127}
          size={72}
          label="volume"
          format={(v) => (touched ? String(v) : '—')}
          defaultValue={127}
          disabled={!enabled}
          onChange={send}
          title="CC7 master volume — drag vertically (coarse) or horizontally (fine)"
        />
      </div>
      <div className="mvol-btns">
        <button
          type="button"
          className={`mvol-btn${sustain ? ' mvol-btn-sus-on' : ''}`}
          disabled={!enabled}
          aria-pressed={sustain}
          title="sustain pedal — latching CC64 on every sounding channel (for playing without a pedal)"
          onClick={() => {
            const next = !sustain;
            setSustain(next);
            onSendCC?.(64, next ? 127 : 0);
          }}
        >SUS</button>
        <button
          type="button"
          className="mvol-btn mvol-btn-panic"
          disabled={!enabled}
          title="panic — all notes off (CC123) on every sounding channel, for stuck notes"
          onClick={() => onSendCC?.(123, 0)}
        >PANIC</button>
        <span className="dim mvol-note">
          {connected ? (touched ? `CC7 ${value}` : 'full') : 'offline'}
        </span>
      </div>
    </div>
  );
}

export default function ModernWorkspace(props: ModernWorkspaceProps) {
  const { editor, library } = props;
  const fallbackEditor = useMemo(() => new PatchEditor({ kind: 'program', index: null, data: new Uint8Array(SPEC.tables.program.size) }), []);
  useEditorVersion(editor ?? fallbackEditor);
  const [arpIndex, setArpIndex] = useState<number | null>(null);
  const [arpEdits, setArpEdits] = useState<Record<string, Patch>>({});
  const [webNotes, setWebNotes] = useState<number[]>([]);
  const patchFileRef = useRef<HTMLInputElement>(null);
  const [patchIoError, setPatchIoError] = useState('');
  const [followProgramArp, setFollowProgramArp] = useState(true);
  const [autoAssignArp, setAutoAssignArp] = useState(true);
  const [liveWriteArp, setLiveWriteArp] = useState(false);
  const arps = useMemo(() => library?.patches.filter((p) => p.kind === 'arpPattern') ?? [], [library]);
  const arpBase = arps.find((p) => p.index === arpIndex) ?? arps[0] ?? null;
  const arpPatch = arpBase ? arpEdits[patchKey(arpBase)] ?? arpBase : null;
  /** Hardware-verified: func 6D pattern writes are silently discarded in COMBI/MULTI/GLOBAL — they land only in PROG modes. */
  const arpWritesBlocked = !!props.deviceMode && !props.deviceMode.startsWith('PROG');
  useEffect(() => { if (arpIndex == null && arps[0]?.index != null) setArpIndex(arps[0].index!); }, [arps, arpIndex]);
  const setArpPatch = (p: Patch) => setArpEdits((x) => ({ ...x, [patchKey(p)]: p }));
  const revertArpPatch = () => {
    if (!arpBase || !arpPatch) return;
    if (liveWriteArp && props.connected) {
      try {
        const reverse = diffArpPatterns(arpFromPatch(arpPatch), arpFromPatch(arpBase));
        if (reverse.length) props.onSendArpPatternUpdates(arpPatch.index ?? 0, reverse);
      } catch {
        // malformed offline data should not prevent discarding the local edit copy
      }
    }
    setArpEdits((x) => {
      const next = { ...x };
      delete next[patchKey(arpBase)];
      return next;
    });
  };
  const editorName = editor ? String.fromCharCode(...editor.data.slice(0, 16)).replace(/[? ]+$/g, '') : '';

  const exportEditorSyx = () => {
    if (!editor || editor.patch.kind !== 'program') return;
    const bytes = editBufferDump(editor.patch, 0);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' });
    const safeName = (editorName.trim() || 'program').replace(/[\\/:*?"<>|]+/g, '_');
    downloadBlob(blob, `${safeName}.syx`);
  };

  const importEditorSyx = async (file: File) => {
    setPatchIoError('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const messages = splitSyx(bytes);
      let sawOtherDump = false;
      for (const msg of messages) {
        if (msg.length > 5 && msg[4] === Fn.CurrentProgramDump) {
          let dump;
          try {
            dump = parseDump(msg);
          } catch (e) {
            throw new Error(`found a current-program dump, but could not decode it: ${(e as Error).message}`);
          }
          if (dump.data.length !== SPEC.tables.program.size) {
            throw new Error(`current-program dump is ${dump.data.length} bytes, expected ${SPEC.tables.program.size}`);
          }
          props.onOpenInEditor({ kind: 'program', index: null, data: dump.data });
          return;
        }
        try {
          parseDump(msg);
          sawOtherDump = true;
        } catch {
          /* non-Korg or non-dump message — keep looking for fn 0x40 */
        }
      }
      throw new Error(`${sawOtherDump ? 'This file contains bank/full-backup dump messages' : 'No current-program edit-buffer dump (fn 0x40) was found'}. Use the librarian import instead — patch import only accepts a single exported edit-buffer dump.`);
    } catch (e) {
      setPatchIoError((e as Error).message);
    }
  };

  const arpParam = (name: string) => params.find((f) => f.section === 'ARPEGGIATOR PARAMETERS' && f.name === name);
  const arpSwitchField = arpParam('SWITCH');
  const arpLatchField = arpParam('LATCH');
  const arpSortField = arpParam('SORT');
  const arpOctaveField = arpParam('OCTAVE');
  const arpTempoField = arpParam('TEMPO');
  const arpResolutionField = arpParam('RESOLUTION');
  const arpSwingField = arpParam('SWING');
  const arpGateModeField = arpParam('GATE');
  const arpVelocityModeField = arpParam('VELOCITY');
  const arpKeySyncField = arpParam('KEY SYNC.');
  const arpKeyboardField = arpParam('KEYBOARD');
  const arpTopKeyField = arpParam('TOP KEY');
  const arpBottomKeyField = arpParam('BOTTOM KEY');
  const arpTopVelocityField = arpParam('TOP VELOCITY');
  const arpBottomVelocityField = arpParam('BOTTOM VELOCITY');
  const arpPatternNoField = arpParam('PATTERN NO.');
  const programArpNo = editor && arpPatternNoField ? editor.getField(arpPatternNoField) : null;

  // drum programs (OSCILLATOR MODE = Drums) select their kit via the OSC1
  // "HI SAMPLE NO." word — the sequencer's per-lane drum map follows it
  const oscModeField = params.find((f) => f.section === 'COMMON PARAMETERS' && f.name === 'OSCILLATOR MODE');
  const hiSampleField = params.find((f) => f.section === 'OSCILLATOR 1' && f.name === 'HI SAMPLE NO.');
  const drumKitNo = editor && editor.patch.kind === 'program' && oscModeField && hiSampleField && editor.getField(oscModeField) === 2
    ? editor.getField(hiSampleField)
    : null;
  const drumKits = useDrumKits();
  // memoized: a fresh object every render would invalidate SeqGrid's row map and
  // reset its scroll position on every repaint
  const seqDrumKit = useMemo(
    () => (drumKits && drumKitNo != null && drumKitNo >= 0 && drumKitNo < 40
      ? { name: drumKits.drumKitName(drumKitNo) ?? `kit ${drumKitNo}`, rows: drumKits.drumKitRows(drumKitNo) }
      : null),
    [drumKitNo, drumKits],
  );

  // Per-lane drum maps in COMBI mode: lane channel → timbre → its program →
  // drum program detection (OSC MODE = Drums → kit # in HI SAMPLE NO.). The kit
  // comes from the loaded backup/library; unresolved timbres (GM banks, missing
  // backup) return null. Resolved once per combi/library change into a channel
  // map — per-call fresh objects would bounce the grid scroll like seqDrumKit did.
  const combiTimbs = useMemo(() => (props.combi ? combiTimbres(props.combi.data) : null), [props.combi]);
  const libraryPrograms = useMemo(() => library?.patches.filter((p) => p.kind === 'program' && p.index != null) ?? [], [library]);
  const combiLaneKits = useMemo(() => {
    if (!combiTimbs || !oscModeField || !hiSampleField || !drumKits) return null;
    const globalCh = props.seqChannel ?? 0;
    const kits = new Map<number, { name: string; rows: ReturnType<NonNullable<typeof drumKits>['drumKitRows']> }>();
    for (const t of combiTimbs) {
      if (t.status === 1 || t.programBank > 4) continue; // Off timbre / G-g(d) programs aren't in the backup
      const ch = timbreEffectiveChannel(t, globalCh);
      if (ch < 0 || kits.has(ch)) continue;
      const prog = libraryPrograms.find((p) => p.index === t.programBank * 128 + t.programNo);
      if (!prog || getRaw(prog.data, oscModeField) !== 2) continue;
      const kit = getRaw(prog.data, hiSampleField);
      if (kit >= 0 && kit < 40) kits.set(ch, { name: drumKits.drumKitName(kit) ?? `kit ${kit}`, rows: drumKits.drumKitRows(kit) });
    }
    return kits;
  }, [combiTimbs, libraryPrograms, props.seqChannel, oscModeField, hiSampleField, drumKits]);
  const drumKitForLane = useCallback(
    (lane: { ch?: number }) => {
      if (!combiLaneKits) return seqDrumKit;
      return combiLaneKits.get(lane.ch ?? props.seqChannel ?? 0) ?? null;
    },
    [combiLaneKits, seqDrumKit, props.seqChannel],
  );
  const programArpUserIndex = programArpNo == null ? null : arpUserIndexFromProgramValue(programArpNo);

  useEffect(() => {
    if (!followProgramArp || programArpUserIndex == null) return;
    if (arps.some((p) => p.index === programArpUserIndex)) setArpIndex(programArpUserIndex);
  }, [followProgramArp, programArpUserIndex, arps]);

  const toggleArpField = (field: ParamField | undefined) => {
    if (!editor || !field) return;
    editor.setField(field, editor.getField(field) ? 0 : 1);
  };
  const restartArp = () => {
    if (!editor || !arpSwitchField) return;
    const ed = editor;
    ed.setField(arpSwitchField, 0);
    window.setTimeout(() => ed.setField(arpSwitchField, 1), 140);
  };
  const setArpZoneField = (key: 'bottomKey' | 'topKey' | 'bottomVelocity' | 'topVelocity', value: number) => {
    if (!editor) return;
    const field = {
      bottomKey: arpBottomKeyField,
      topKey: arpTopKeyField,
      bottomVelocity: arpBottomVelocityField,
      topVelocity: arpTopVelocityField,
    }[key];
    if (field) editor.setField(field, value);
  };
  const arpZone = editor && arpBottomKeyField && arpTopKeyField && arpBottomVelocityField && arpTopVelocityField ? {
    bottomKey: editor.getField(arpBottomKeyField),
    topKey: editor.getField(arpTopKeyField),
    bottomVelocity: editor.getField(arpBottomVelocityField),
    topVelocity: editor.getField(arpTopVelocityField),
  } : undefined;

  /**
   * Normal-mode row resolution needs the trigger chord, not merely the keys physically held
   * this millisecond. When ARP LATCH is on the synth keeps using that chord after release,
   * so retain the last non-empty web-note set until ARP/LATCH stops or a new chord arrives.
   */
  const handleWebNotesChange = useCallback((notes: number[]) => {
    setWebNotes((prev) => {
      const same = prev.length === notes.length && prev.every((v, i) => v === notes[i]);
      if (notes.length) return same ? prev : notes;
      const arpRunningLatch = !!(editor && arpSwitchField && arpLatchField
        && editor.getField(arpSwitchField) !== 0 && editor.getField(arpLatchField) !== 0);
      // latch retention lives in the updater so the check always reads fresh state —
      // and identical sets bail out, so an unstable caller can't loop renders
      return arpRunningLatch || prev.length === 0 ? prev : [];
    });
  }, [editor, arpSwitchField, arpLatchField]);

  const programEditor = editor?.patch.kind === 'program';
  const chainAvail = editor && programEditor ? programAvailability(editor.data) : null;
  const chainOscModeField = params.find((f) => f.name === 'OSCILLATOR MODE' && f.section === 'COMMON PARAMETERS');
  /** banner + escape hatch rendered inside chain-disabled modules — stays interactive, only the controls are inert */
  const chainDisabledNote = (reason: string) => (
    <div className="chain-disabled-note" role="note">
      <span className="chain-disabled-badge">unused</span>
      <span className="chain-disabled-text">{reason}</span>
      {editor && chainOscModeField && (
        <button type="button" className="chain-enable" onClick={() => editor.setField(chainOscModeField, 1)}>Switch to Double</button>
      )}
    </div>
  );

  const modules: ModuleDef[] = [
    {
      id: 'program', title: 'Program', subtitle: editor?.dirty ? 'modified' : 'edit buffer', wide: true,
      render: () => (
        <div>
          <div className="program-head">
            <label>name <input value={editorName} maxLength={16} disabled={!editor} onChange={(e) => {
              editor?.setName(e.target.value.toUpperCase());
            }} /></label>
            <button type="button" disabled={!editor?.canUndo} onClick={() => editor?.undo()}>undo</button>
            <button type="button" disabled={!editor?.canRedo} onClick={() => editor?.redo()}>redo</button>
            <span className={editor?.dirty ? 'dirty' : 'dim'}>{editor?.dirty ? '● modified' : editor ? 'clean' : 'no editor'}</span>
            <button
              type="button"
              disabled={!editor || !programEditor}
              title="Download one fn 0x40 current-program dump — the RAM edit-buffer format, not a flash write command"
              onClick={exportEditorSyx}
            >export .syx</button>
            <button
              type="button"
              title="Open a single exported fn 0x40 RAM edit-buffer dump in the editor (full/bank backups belong in the librarian)"
              onClick={() => patchFileRef.current?.click()}
            >import .syx</button>
            <input
              ref={patchFileRef}
              type="file"
              accept=".syx,.sysex"
              className="mx-sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importEditorSyx(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="program-push"
              disabled={!editor || !programEditor || !props.connected}
              title="Load the current editor contents into the synth's RAM edit buffer — never flash"
              onClick={() => editor && props.onSendToSynth(editor.patch)}
            >⇪ synth RAM</button>
            <InfoButton>Edits are transmitted as RAM edit-buffer parameter changes. Nothing is written to flash. Undo/redo also retransmits the affected parameter. Export/import use the single current-program dump format (fn 0x40); ⇪ synth RAM loads that data into the synth's volatile edit buffer, never flash.</InfoButton>
          </div>
          {patchIoError && <p className="err patch-io-error">{patchIoError}</p>}
          {props.deviceMode && !props.deviceMode.startsWith('PROG') && (
            <p className="dim program-foreign">
              program edit buffer — <b>not audible while in {props.deviceMode}</b>: the {props.deviceMode.includes('COMBI') ? 'combination plays its timbres’ stored programs' : 'multi plays its parts’ stored programs'}, not this buffer. Controls move locally only — nothing is transmitted; to change a timbre’s sound for good, edit the program in PROG and Write it on the synth.
            </p>
          )}
          {editor ? <SpecModule editor={editor} sections={group('COMMON PARAMETERS')} /> : <EmptyEditor />}
        </div>
      ),
    },
    {
      id: 'combi', title: 'Combination', wide: true, badge: 'beta',
      subtitle: props.combi ? String.fromCharCode(...props.combi.data.slice(0, 16)).trimEnd() : 'no combi on synth',
      info: 'The combination currently sounding on the synth, one row per timbre. Program, pan, volume and status edit live via PARAMETER CHANGE in both combi modes (TABLE 5, verified in COMBI PLAY); channel, zones, transpose and arp assign unlock in COMBI EDIT (TABLE 2 subs, ids 1-8 — not yet verified on hardware). The "prg" button opens a timbre\'s program in the program editor without leaving combi mode. The ARP panel drives the combi\'s two arpeggiators live (tempo, run, pattern, resolution, octave, sort/latch/keysync/kbd); "grid" opens the selected user pattern in the Arpeggiator module.',
      render: () => (
        <CombiModule
          combi={props.combi ?? null}
          library={library}
          live={!!props.combiLive}
          editLive={!!props.combiEditLive}
          onTimbreEdit={props.onCombiTimbreEdit}
          onArpEdit={props.onCombiArpEdit}
          onOpenProgram={props.onOpenInEditor}
          onOpenArp={(idx) => { setFollowProgramArp(false); setArpIndex(idx); }}
          onModeChange={props.onCombiModeChange}
        />
      ),
    },
    {
      id: 'library', title: 'Librarian', subtitle: library ? `${library.patches.length} objects` : 'offline backup', wide: true,
      render: () => <Librarian library={props.library} loading={props.libraryLoading} error={props.libraryError} warning={props.libraryWarning} demoMode={props.demoMode} onLoadFile={props.onLoadLibrary} connected={props.connected} read={props.libraryRead} onOpenInEditor={props.onOpenInEditor} onOpenArp={(p) => setArpIndex(p.index ?? 0)} onSendToSynth={props.onSendToSynth} />,
    },
    {
      id: 'global', title: 'Global', subtitle: props.globalSource ?? 'no data', narrow: false,
      info: 'Read-only view of the GLOBAL dump: master tune, transpose, velocity curve, foot controller assigns, auto-arp, user scales and category names. GLOBAL has no PARAMETER CHANGE in the MIDI protocol — editing requires a whole-dump write that is not yet hardware-verified, so nothing here transmits.',
      render: () => <GlobalModule globalPatch={props.globalPatch ?? null} source={props.globalSource ?? null} onReadGlobal={props.onReadGlobal} connected={props.connected} write={props.globalWrite} demo={props.demoMode} modeState={props.globalModeState ?? null} />,
    },
    {
      id: 'multi', title: 'Multi', subtitle: 'view-only', narrow: false, defaultHidden: false,
      info: 'Read-only view of a MULTI from the library (or the live current multi when the synth is in MULTI mode): 16 tracks with program, channel, status, volume, pan, key/velocity zones and bus. MULTI edits require MULTI mode and are intentionally not forced — use the panel.',
      render: () => <MultiModule library={props.library} liveMulti={null} />,
    },
    {
      id: 'joystick', title: 'Joystick / XY', narrow: true,
      info: 'Virtual performance joystick. X is 14-bit pitch bend, Y+ is CC1 and Y− is CC2. These are channel messages only — they never edit the program or write flash.',
      render: () => <JoystickPad connected={props.connected} onSendPitchBend={props.onSendPitchBend} onSendCC={props.onSendCC} />,
    },
    {
      id: 'master', title: 'Master volume', narrow: true,
      info: 'Software master volume — CC7 on every sounding channel: each combi timbre\'s own channel (Off timbres skipped) or the global channel outside combis. The panel\'s physical VOLUME knob is analog and not MIDI-controllable, so this is the performance master. Starts at full and only transmits when touched — the synth\'s current CC7 state is not readable.',
      render: () => <MasterVolume connected={props.connected} onSend={props.onMasterVolume} onSendCC={props.onMasterCC} />,
    },
    {
      id: 'osc1', title: 'Oscillator 1',
      info: 'Waveform, octave and pitch source settings for oscillator 1. Pitch modulation (pitch EG and LFOs) lives in the Modulation module.',
      render: () => editor ? <SpecModule editor={editor} sections={group('OSCILLATOR 1', 'OSCILLATOR 1 PITCH')} /> : <EmptyEditor />,
    },
    {
      id: 'osc2', title: 'Oscillator 2',
      info: 'Oscillator 2 is available when the COMMON voice mode uses both oscillators. Pitch modulation lives in the Modulation module.',
      render: () => editor ? (
        chainAvail && !chainAvail.osc2 ? (
          <div className="chain-disabled" aria-disabled="true">
            {chainDisabledNote(chainAvail.reasons.osc2!)}
            {/* inert: controls unreachable by click AND keyboard while the chain is unused */}
            <div inert><SpecModule editor={editor} sections={group('OSCILLATOR 2', 'OSCILLATOR 2 PITCH')} /></div>
          </div>
        ) : <SpecModule editor={editor} sections={group('OSCILLATOR 2', 'OSCILLATOR 2 PITCH')} />
      ) : <EmptyEditor />,
    },
    {
      id: 'filter1', title: 'Filter 1',
      render: () => editor ? (
        <div>
          <VizPanel moduleId="filter1"><FilterVizBlock editor={editor} osc={1} /></VizPanel>
          <SpecModule editor={editor} sections={group('OSCILLATOR 1 FILTER', 'OSCILLATOR 1 FILTER A', 'OSCILLATOR 1 FILTER B', 'OSCILLATOR 1 FILTER EG', 'OSCILLATOR 1 FILTER KEYBOARD TRACK')} />
        </div>
      ) : <EmptyEditor />,
    },
    {
      id: 'filter2', title: 'Filter 2',
      render: () => editor ? (
        chainAvail && !chainAvail.filter2 ? (
          <div className="chain-disabled" aria-disabled="true">
            {chainDisabledNote(chainAvail.reasons.filter2!)}
            <div inert>
              <VizPanel moduleId="filter2"><FilterVizBlock editor={editor} osc={2} /></VizPanel>
              <SpecModule editor={editor} sections={group('OSCILLATOR 2 FILTER', 'OSCILLATOR 2 FILTER A', 'OSCILLATOR 2 FILTER B', 'OSCILLATOR 2 FILTER EG', 'OSCILLATOR 2 FILTER KEYBOARD TRACK')} />
            </div>
          </div>
        ) : (
          <div>
            <VizPanel moduleId="filter2"><FilterVizBlock editor={editor} osc={2} /></VizPanel>
            <SpecModule editor={editor} sections={group('OSCILLATOR 2 FILTER', 'OSCILLATOR 2 FILTER A', 'OSCILLATOR 2 FILTER B', 'OSCILLATOR 2 FILTER EG', 'OSCILLATOR 2 FILTER KEYBOARD TRACK')} />
          </div>
        )
      ) : <EmptyEditor />,
    },
    {
      id: 'amp', title: 'Amp / output',
      render: () => editor ? (
        <div>
          <VizPanel moduleId="amp"><AmpVizBlock editor={editor} /></VizPanel>
          <SpecModule editor={editor} sections={group('OSCILLATOR 1 AMPLIFIER', 'OSCILLATOR 1 AMPLIFIER EG', 'OSCILLATOR 1 AMPLIFIER KEYBOARD TRACK', 'OSCILLATOR 1 OUTPUT')} />
          {chainAvail && !chainAvail.amp2 ? (
            <div className="chain-disabled" aria-disabled="true">
              {chainDisabledNote(chainAvail.reasons.amp2!)}
              <div inert><SpecModule editor={editor} sections={group('OSCILLATOR 2 AMPLIFIER', 'OSCILLATOR 2 AMPLIFIER EG', 'OSCILLATOR 2 AMPLIFIER KEYBOARD TRACK', 'OSCILLATOR 2 OUTPUT')} /></div>
            </div>
          ) : (
            <SpecModule editor={editor} sections={group('OSCILLATOR 2 AMPLIFIER', 'OSCILLATOR 2 AMPLIFIER EG', 'OSCILLATOR 2 AMPLIFIER KEYBOARD TRACK', 'OSCILLATOR 2 OUTPUT')} />
          )}
        </div>
      ) : <EmptyEditor />,
    },
    {
      id: 'mod', title: 'Modulation · LFO / Pitch EG',
      info: 'Pitch envelope and both LFOs per oscillator — the periodic/EG pitch modulation sources in one place.',
      render: () => editor ? (
        <div>
          <VizPanel moduleId="mod" trio><ModVizBlock editor={editor} /></VizPanel>
          <SpecModule editor={editor} sections={group('PITCH EG', 'OSCILLATOR 1 LFO 1', 'OSCILLATOR 1 LFO 2', 'OSCILLATOR 2 LFO 1', 'OSCILLATOR 2 LFO 2')} />
        </div>
      ) : <EmptyEditor />,
    },
    {
      id: 'viz-filter1', title: 'Curves · Filter 1', wide: true, defaultHidden: true,
      info: 'Large standalone oscillator-1 filter and filter-EG curves. Hidden by default because the Filter 1 module already embeds a compact copy; enable it in Settings → Workspace.',
      render: () => editor ? <div className="viz-standalone"><FilterVizBlock editor={editor} osc={1} /></div> : <EmptyEditor />,
    },
    {
      id: 'viz-filter2', title: 'Curves · Filter 2', wide: true, defaultHidden: true,
      info: 'Large standalone oscillator-2 filter and filter-EG curves. Hidden by default because the Filter 2 module already embeds a compact copy; enable it in Settings → Workspace.',
      render: () => editor ? <div className="viz-standalone"><FilterVizBlock editor={editor} osc={2} /></div> : <EmptyEditor />,
    },
    {
      id: 'viz-amp', title: 'Curves · Amp', wide: true, defaultHidden: true,
      info: 'Large standalone amplifier-envelope curves. Hidden by default because the Amp module already embeds a compact copy; enable it in Settings → Workspace.',
      render: () => editor ? <div className="viz-standalone"><AmpVizBlock editor={editor} /></div> : <EmptyEditor />,
    },
    {
      id: 'viz-mod', title: 'Curves · Modulation', wide: true, defaultHidden: true,
      info: 'Large standalone pitch-EG and LFO curves. Hidden by default because the Modulation module already embeds compact copies; enable it in Settings → Workspace.',
      render: () => editor ? <div className="viz-standalone viz-trio"><ModVizBlock editor={editor} /></div> : <EmptyEditor />,
    },
    {
      id: 'fx', title: 'Effects', wide: true,
      render: () => editor ? (
        <div>
          <SpecModule editor={editor} sections={group('INSERT EFFECT PARAMETERS', 'MASTER EFFECT PARAMETERS')} />
          <FxSuite editor={editor} />
        </div>
      ) : <EmptyEditor />,
    },
    { id: 'arp', title: 'Arpeggiator', render: () => editor ? <div><SpecModule editor={editor} sections={[...group('ARPEGGIATOR PARAMETERS'), ['C-knob stored controls', params.filter((f) => ['Arp.Gate Control', 'Arp.Velocity Control', 'Arp.Length Control'].includes(f.name))]]} /></div> : <EmptyEditor /> },
    {
      id: 'arpview', title: 'Arp pattern grid', subtitle: arpPatch ? `${arpPatch.index ?? 0} · offline` : 'needs backup', wide: true, badge: 'beta',
      render: () => arpPatch ? (
        <div>
          <div className="arp-browserbar">
            <select value={arpPatch.index ?? 0} onChange={(e) => {
              const idx = Number(e.target.value);
              setArpIndex(idx);
              if (autoAssignArp && editor && arpPatternNoField) {
                editor.setField(arpPatternNoField, arpProgramValueFromUserIndex(idx));
                setFollowProgramArp(true);
              } else {
                setFollowProgramArp(false);
              }
            }}>
              {arps.map((p) => <option key={p.index ?? 0} value={p.index ?? 0}>U{String(p.index ?? 0).padStart(3, '0')} · {String.fromCharCode(...p.data.slice(0, 16)).trimEnd()}</option>)}
            </select>
            <label className="arp-follow" title="When enabled, choosing a user pattern writes the program PATTERN NO. parameter in RAM so you can hear it immediately. This never writes flash."><input type="checkbox" checked={autoAssignArp} onChange={(e) => setAutoAssignArp(e.target.checked)} /> auto assign</label>
            <label className="arp-follow" title="Hardware-verified func 6D live editing — lands only in PROG modes: the firmware ACKs but silently discards pattern writes in COMBI/MULTI/GLOBAL. Grid edits go to the user pattern's volatile memory; structural edits may need a retrigger. This is not flash Write; power off discards it unless you write on the synth."><input type="checkbox" checked={liveWriteArp} disabled={!props.connected} onChange={(e) => setLiveWriteArp(e.target.checked)} /> live write</label>
            {arpBase && arpEdits[patchKey(arpBase)] && <button type="button" onClick={revertArpPatch} title="Discard this pattern's local edits. If live write is on, transmits the inverse func-6D changes so the synth returns to the backup copy in RAM.">revert backup</button>}
            {programArpNo != null && (
              <>
                {programArpUserIndex != null
                  ? <button type="button" onClick={() => { setFollowProgramArp(true); setArpIndex(programArpUserIndex); }}>use program U{String(programArpUserIndex).padStart(3, '0')}</button>
                  : <span className="arp-match warn">synth uses {arpProgramValueLabel(programArpNo)} — ROM preset not in backup</span>}
                <label className="arp-follow"><input type="checkbox" checked={followProgramArp} onChange={(e) => setFollowProgramArp(e.target.checked)} /> follow program</label>
                {programArpUserIndex != null && (
                  <span className={programArpUserIndex === arpPatch.index ? 'arp-match ok' : 'arp-match warn'}>
                    {programArpUserIndex === arpPatch.index ? 'viewer matches synth pattern' : `synth is using ${arpProgramValueLabel(programArpNo)}`}
                  </span>
                )}
              </>
            )}
            {liveWriteArp ? (
              arpWritesBlocked ? (
                <span className="arp-livewrite-banner" role="status">
                  <span className="arp-livewrite-icon" aria-hidden="true">⛔</span>
                  <span><strong>WRITES BLOCKED — {props.deviceMode}</strong> · hardware-verified firmware gate: pattern writes are silently discarded outside PROG modes. Edits stay local; nothing is transmitted.</span>
                </span>
              ) : (
                <span className="arp-livewrite-banner" role="status">
                  <span className="arp-livewrite-icon" aria-hidden="true">⚠</span>
                  <span><strong>LIVE WRITE</strong> · volatile RAM only — not flash Write. Structural tone-cell edits may need &lsquo;restart arp&rsquo; or a retrigger before you hear them.</span>
                </span>
              )
            ) : (
              <span className="dim">user-pattern grid edits stay offline; auto assign only changes which pattern the program plays, in RAM</span>
            )}
          </div>
          <Suspense fallback={<p className="dim">loading arp grid…</p>}>
          <ArpPatternViewer
            patch={arpPatch}
            onPatchChange={setArpPatch}
            onLiveEdit={liveWriteArp && !arpWritesBlocked ? (updates) => props.onSendArpPatternUpdates(arpPatch.index ?? 0, updates) : undefined}
            live={{
              events: props.noteOnEvents,
              inputNotes: webNotes,
              sort: editor && arpSortField ? editor.getField(arpSortField) !== 0 : true,
              octaveCount: editor && arpOctaveField ? editor.getField(arpOctaveField) + 1 : 1,
              tempoBpm: editor && arpTempoField ? editor.getField(arpTempoField) : undefined,
              resolution: editor && arpResolutionField ? editor.getField(arpResolutionField) : undefined,
              swing: editor && arpSwingField ? editor.getField(arpSwingField) : undefined,
              keyboardDirect: editor && arpKeyboardField ? editor.getField(arpKeyboardField) !== 0 : undefined,
              keySync: editor && arpKeySyncField ? editor.getField(arpKeySyncField) !== 0 : undefined,
              gateMode: editor && arpGateModeField ? editor.getField(arpGateModeField) : undefined,
              velocityMode: editor && arpVelocityModeField ? editor.getField(arpVelocityModeField) : undefined,
              nrpnLength: props.arpCtl.length,
              nrpnGate: props.arpCtl.gate,
              nrpnVelocity: props.arpCtl.velocity,
              deviceMode: props.deviceMode,
              patternMatchesProgram: programArpNo != null ? programArpUserIndex === arpPatch.index : undefined,
              runningPatternLabel: programArpNo != null ? arpProgramValueLabel(programArpNo) : undefined,
              viewedPatternLabel: `U${String(arpPatch.index ?? 0).padStart(3, '0')}`,
            }}
          />
          </Suspense>
        </div>
      ) : <p className="dim">Load a backup in the Librarian module to inspect the 251 stored arp patterns.</p>,
    },
    {
      id: 'testkeys', title: 'Test keyboard', subtitle: 'MIDI note transmitter / arp probe', wide: true, badge: 'dev', defaultHidden: true,
      render: () => (
        <ArpTestKeyboard
          onSendNote={props.onSendNote}
          incoming={props.notesIn}
          arpOn={editor && arpSwitchField ? editor.getField(arpSwitchField) !== 0 : undefined}
          arpLatch={editor && arpLatchField ? editor.getField(arpLatchField) !== 0 : undefined}
          onToggleArp={editor && arpSwitchField ? () => toggleArpField(arpSwitchField) : undefined}
          onToggleArpLatch={editor && arpLatchField ? () => toggleArpField(arpLatchField) : undefined}
          onRestartArp={editor && arpSwitchField ? restartArp : undefined}
          onWebNotesChange={handleWebNotesChange}
          zone={arpZone}
          onZoneChange={setArpZoneField}
        />
      ),
    },
    {
      id: 'seq', title: 'Step sequencer', subtitle: props.connected ? 'live MIDI out' : 'offline — connect for playback', wide: true,
      info: (
        <>
          <p>Self-contained MIDI step sequencer (see docs/step-sequencer-design.md). Playback sends notes to the synth; record arm quantizes incoming keyboard notes onto steps (overdub). Nothing is written to the synth — channel messages only. Caveat: while the arpeggiator runs, its output notes also arrive in the input stream and would be recorded.</p>
          <p style={{ marginTop: 8 }}><strong>How notes reach sound:</strong></p>
          <pre className="mx-diag">{`PROG   lanes ──► global ch ──► the program
COMBI  lane A ──► ch1 ──► timbre1 (e.g. EP)
       lane B ──► ch2 ──► timbre2 (drum kit)
       lane C ──► ch3 ──► timbre3 (pad …)
       timbre = program + bank + own ch + zone`}</pre>
          <p style={{ marginTop: 8 }}>A <strong>drum program</strong> is just a program whose oscillator mode is Drums — the `dr` toggle on a lane shows its kit's note map (real sample names + choke-group colors). In a combi, any timbre can be a drum program on its own channel — set the lane's `ch` to that timbre's channel to drive it in parallel with the melodic lanes.</p>
        </>
      ),
      render: () => props.seqHost ? (
        <StepSequencer
          host={props.seqHost}
          noteOnEvents={props.noteOnEvents}
          noteOffEvents={props.noteOffEvents}
          channel={props.seqChannel ?? 0}
          drumKit={seqDrumKit}
          drumKitForLane={drumKitForLane}
          initialTempo={editor && arpTempoField ? editor.getField(arpTempoField) : undefined}
          tempoValue={editor && arpTempoField ? editor.getField(arpTempoField) : undefined}
          onTempoChange={editor && arpTempoField ? (bpm) => {
            // program TEMPO is 40..240 on the microX — the func-41 write is RAM-only and
            // the same binding the arpeggiator listens to, so the synth follows the seq
            try {
              editor.setField(arpTempoField, Math.min(Math.max(bpm, 40), 240));
            } catch {
              /* out of spec range — the sequencer keeps its local tempo */
            }
          } : undefined}
        />
      ) : <p className="dim">Connect the synth to use the sequencer — playback and recording need MIDI out/in.</p>,
    },
  ];

  // Before any program is loaded, don't present a wall of disabled oscillator/filter
  // cards. They appear as soon as a synth dump or offline .syx program opens the editor.
  const editorModuleIds = new Set(['osc1', 'osc2', 'filter1', 'filter2', 'amp', 'mod', 'viz-filter1', 'viz-filter2', 'viz-amp', 'viz-mod', 'fx', 'arp']);
  const visibleModules = editor ? modules : modules.filter((m) => !editorModuleIds.has(m.id));

  return (
    <div className="modern-wrap">
      <div className="modern-main">
        {props.sessionRestore && (
          <div className="session-restore" role="region" aria-label="Unsaved browser session">
            <span className="session-restore-text">
              <strong>Unsaved edits</strong> from {new Date(props.sessionRestore.savedAt).toLocaleString()} (patch <strong>{props.sessionRestore.name || 'unnamed'}</strong>)
            </span>
            <span className="session-restore-actions">
              <button type="button" title="Open the autosaved bytes in the editor only — nothing is transmitted to the synth" onClick={props.onRestoreSession}>Restore</button>
              <button type="button" title="Delete the browser autosave" onClick={props.onDiscardSession}>Discard</button>
              <button type="button" className="session-restore-close" aria-label="Dismiss restore banner for now" onClick={props.onDismissSessionRestore}>×</button>
            </span>
          </div>
        )}
        <ModuleGrid storageKey={MODERN_LAYOUT_KEY} modules={visibleModules} />
      </div>
      <PerfCcRail editor={editor} values={props.perfCC} arpCtl={props.arpCtl} onReset={props.onResetCC} onSendArpNrpn={props.onSendArpNrpn} />
    </div>
  );
}

function EmptyEditor() {
  return <p className="dim">Connect a synth or open a .syx program to activate this editor module.</p>;
}
