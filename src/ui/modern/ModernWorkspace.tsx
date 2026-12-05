import { useEffect, useMemo, useState } from 'react';
import { PatchEditor } from '../../core/editor';
import { SPEC, isParam, type ParamField } from '../../core/spec';
import type { Library } from '../../core/library';
import type { Patch } from '../../core/model';
import { ModuleGrid, type ModuleDef } from '../system/ModuleGrid';
import { InfoButton } from '../system/controls';
import Librarian from '../Librarian';
import ArpPatternViewer from '../arp/ArpPatternViewer';
import { arpFromPatch, arpProgramValueFromUserIndex, arpProgramValueLabel, arpUserIndexFromProgramValue, diffArpPatterns, type ArpParamUpdate } from '../../core/arp';
import { FxSuite, SpecModule, useEditorVersion } from './fields';
import PerfCcRail from './PerfCcRail';
import ArpTestKeyboard from './ArpTestKeyboard';
import { VizPanel } from '../viz/ParameterVisualizer';
import { FilterVizBlock, AmpVizBlock, ModVizBlock } from '../viz/moduleViz';
import './modern.css';

/** localStorage key for the modern module layout — v2 applies the signal-flow order */
export const MODERN_LAYOUT_KEY = 'modern-v2';

/** static module list (id/title) — used by Settings → Workspace for visibility toggles */
export const MODERN_MODULES: { id: string; title: string }[] = [
  { id: 'program', title: 'Program' },
  { id: 'osc1', title: 'Oscillator 1' },
  { id: 'osc2', title: 'Oscillator 2' },
  { id: 'filter1', title: 'Filter 1' },
  { id: 'filter2', title: 'Filter 2' },
  { id: 'amp', title: 'Amp / output' },
  { id: 'mod', title: 'Modulation · LFO / Pitch EG' },
  { id: 'fx', title: 'Effects' },
  { id: 'arp', title: 'Arpeggiator' },
  { id: 'arpview', title: 'Arp pattern grid' },
  { id: 'testkeys', title: 'Test keyboard' },
  { id: 'library', title: 'Librarian' },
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
  onLoadLibrary: (file: File) => void;
  onOpenInEditor: (p: Patch) => void;
  onSendToSynth: (p: Patch) => void;
  connected: boolean;
  deviceMode?: string;
  perfCC: Record<number, number>;
  arpCtl: Record<string, number>;
  notesIn: Record<number, { velocity: number; channel: number; at: number }>;
  noteOnEvents: { note: number; velocity: number; channel: number; at: number }[];
  onResetCC: (cc: number, value: number) => void;
  onSendArpNrpn: (key: string, value: number) => void;
  onSendArpPatternUpdates: (pattern: number, updates: ArpParamUpdate[]) => void;
  onSendNote: (note: number, on: boolean, velocity?: number) => void;
}

/** Modular modern editor: synthesis blocks as independently arrangeable modules. */
export default function ModernWorkspace(props: ModernWorkspaceProps) {
  const { editor, library } = props;
  const fallbackEditor = useMemo(() => new PatchEditor({ kind: 'program', index: null, data: new Uint8Array(SPEC.tables.program.size) }), []);
  useEditorVersion(editor ?? fallbackEditor);
  const [arpIndex, setArpIndex] = useState<number | null>(null);
  const [arpEdits, setArpEdits] = useState<Record<string, Patch>>({});
  const [webNotes, setWebNotes] = useState<number[]>([]);
  const [followProgramArp, setFollowProgramArp] = useState(true);
  const [autoAssignArp, setAutoAssignArp] = useState(true);
  const [liveWriteArp, setLiveWriteArp] = useState(false);
  const arps = useMemo(() => library?.patches.filter((p) => p.kind === 'arpPattern') ?? [], [library]);
  const arpBase = arps.find((p) => p.index === arpIndex) ?? arps[0] ?? null;
  const arpPatch = arpBase ? arpEdits[patchKey(arpBase)] ?? arpBase : null;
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
  const handleWebNotesChange = (notes: number[]) => {
    if (notes.length) {
      setWebNotes(notes);
      return;
    }
    const arpRunningLatch = !!(editor && arpSwitchField && arpLatchField
      && editor.getField(arpSwitchField) !== 0 && editor.getField(arpLatchField) !== 0);
    if (!arpRunningLatch) setWebNotes([]);
  };

  const modules: ModuleDef[] = [
    {
      id: 'program', title: 'Program', subtitle: editor?.dirty ? 'modified' : 'edit buffer', wide: true,
      render: () => editor ? (
        <div>
          <div className="program-head">
            <label>name <input value={editorName} maxLength={16} onChange={(e) => {
              editor.setName(e.target.value.toUpperCase());
            }} /></label>
            <button type="button" disabled={!editor.canUndo} onClick={() => editor.undo()}>undo</button>
            <button type="button" disabled={!editor.canRedo} onClick={() => editor.redo()}>redo</button>
            <span className={editor.dirty ? 'dirty' : 'dim'}>{editor.dirty ? '● modified' : 'clean'}</span>
            <InfoButton>Edits are transmitted as RAM edit-buffer parameter changes. Nothing is written to flash. Undo/redo also retransmits the affected parameter.</InfoButton>
          </div>
          <SpecModule editor={editor} sections={group('COMMON PARAMETERS')} />
        </div>
      ) : <EmptyEditor />,
    },
    {
      id: 'osc1', title: 'Oscillator 1',
      info: 'Waveform, octave and pitch source settings for oscillator 1. Pitch modulation (pitch EG and LFOs) lives in the Modulation module.',
      render: () => editor ? <SpecModule editor={editor} sections={group('OSCILLATOR 1', 'OSCILLATOR 1 PITCH')} /> : <EmptyEditor />,
    },
    {
      id: 'osc2', title: 'Oscillator 2',
      info: 'Oscillator 2 is available when the COMMON voice mode uses both oscillators. Pitch modulation lives in the Modulation module.',
      render: () => editor ? <SpecModule editor={editor} sections={group('OSCILLATOR 2', 'OSCILLATOR 2 PITCH')} /> : <EmptyEditor />,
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
        <div>
          <VizPanel moduleId="filter2"><FilterVizBlock editor={editor} osc={2} /></VizPanel>
          <SpecModule editor={editor} sections={group('OSCILLATOR 2 FILTER', 'OSCILLATOR 2 FILTER A', 'OSCILLATOR 2 FILTER B', 'OSCILLATOR 2 FILTER EG', 'OSCILLATOR 2 FILTER KEYBOARD TRACK')} />
        </div>
      ) : <EmptyEditor />,
    },
    {
      id: 'amp', title: 'Amp / output',
      render: () => editor ? (
        <div>
          <VizPanel moduleId="amp"><AmpVizBlock editor={editor} /></VizPanel>
          <SpecModule editor={editor} sections={group('OSCILLATOR 1 AMPLIFIER', 'OSCILLATOR 1 AMPLIFIER EG', 'OSCILLATOR 1 AMPLIFIER KEYBOARD TRACK', 'OSCILLATOR 1 OUTPUT', 'OSCILLATOR 2 AMPLIFIER', 'OSCILLATOR 2 AMPLIFIER EG', 'OSCILLATOR 2 AMPLIFIER KEYBOARD TRACK', 'OSCILLATOR 2 OUTPUT')} />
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
      id: 'arpview', title: 'Arp pattern grid', subtitle: arpPatch ? `${arpPatch.index ?? 0} · offline` : 'needs backup', wide: true,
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
            <label className="arp-follow" title="Hardware-validated func 6D live editing. Grid edits are transmitted to the user pattern in the synth's volatile memory so the next arp cycle changes immediately. This is not flash Write; power off discards it unless you write on the synth."><input type="checkbox" checked={liveWriteArp} disabled={!props.connected} onChange={(e) => setLiveWriteArp(e.target.checked)} /> live write</label>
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
              <span className="arp-livewrite-banner" role="status">
                <span className="arp-livewrite-icon" aria-hidden="true">⚠</span>
                <span><strong>LIVE WRITE</strong> · volatile RAM only — not flash Write. Structural tone-cell edits may need &lsquo;restart arp&rsquo; or a retrigger before you hear them.</span>
              </span>
            ) : (
              <span className="dim">user-pattern grid edits stay offline; auto assign only changes which pattern the program plays, in RAM</span>
            )}
          </div>
          <ArpPatternViewer
            patch={arpPatch}
            onPatchChange={setArpPatch}
            onLiveEdit={liveWriteArp ? (updates) => props.onSendArpPatternUpdates(arpPatch.index ?? 0, updates) : undefined}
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
            }}
          />
        </div>
      ) : <p className="dim">Load a backup in the Librarian module to inspect the 251 stored arp patterns.</p>,
    },
    {
      id: 'testkeys', title: 'Test keyboard', subtitle: 'MIDI note transmitter / arp probe', wide: true,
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
      id: 'library', title: 'Librarian', subtitle: library ? `${library.patches.length} objects` : 'offline backup', wide: true,
      render: () => <Librarian library={props.library} loading={props.libraryLoading} error={props.libraryError} onLoadFile={props.onLoadLibrary} connected={props.connected} onOpenInEditor={props.onOpenInEditor} onOpenArp={(p) => setArpIndex(p.index ?? 0)} onSendToSynth={props.onSendToSynth} />,
    },
  ];

  return (
    <div className="modern-wrap">
      <div className="modern-main"><ModuleGrid storageKey={MODERN_LAYOUT_KEY} modules={modules} /></div>
      <PerfCcRail editor={editor} values={props.perfCC} arpCtl={props.arpCtl} onReset={props.onResetCC} onSendArpNrpn={props.onSendArpNrpn} />
    </div>
  );
}

function EmptyEditor() {
  return <p className="dim">Fetch or open a program first — the current-program edit buffer is the canonical editor state.</p>;
}
