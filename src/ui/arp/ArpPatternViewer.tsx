/**
 * Arpeggio-pattern viewer/editor — groovebox-style grid: 12 tone rows x 48 step columns.
 *
 * Offline-first: everything happens on an in-memory copy of the patch. When `onPatchChange`
 * is provided the grid is editable (click/drag-paint cells, step detail editor, copy/paste,
 * pattern metadata) and every edit produces a fresh Patch through it — the parent owns the
 * state. Without it the component is a pure read-only viewer. No MIDI, no flash logic:
 * what the parent does with the new patch is its own business.
 *
 * The patch prop is treated as immutable — replace it, never mutate it in place.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Patch } from '../../core/model';
import { patchName, slotLabel } from '../../core/model';
import {
  ARP_STEP_COUNT, ARP_TONE_COUNT,
  ARP_TYPE_LABELS, OCTAVE_MOTION_LABELS, TONE_MODE_LABELS, FIXED_NOTE_MODE_LABELS,
  GATE_OFF, GATE_LEGATO, VELOCITY_KEY, PITCH_MIN, PITCH_MAX, FLAM_MIN, FLAM_MAX, LENGTH_MIN, LENGTH_MAX,
  analyzeArp, arpFromPatch, arpToneSourceIndex, cloneArp, diffArpPatterns, gateLabel, isStepAudible, isStepEmpty, maskFlip, maskHas, maskSet,
  noteName, patchWithArp, resolveArpStep, stepToneActive, velocityLabel,
  type ArpPattern, type ArpParamUpdate, type ArpStep,
} from '../../core/arp';
import { InfoButton } from '../design/InfoButton';
import { FocusOverlay } from '../design/FocusOverlay';
import './arp.css';

export interface ArpNoteOnEvent { note: number; velocity: number; channel: number; at: number }

interface ArpLiveInput {
  events: ArpNoteOnEvent[];
  /** ordered notes currently latched/held by the web keyboard — insertion order matters when Sort is off */
  inputNotes: number[];
  /** program SORT parameter: tone 0 is lowest input when true, first-played input when false */
  sort: boolean;
  /** program OCTAVE parameter as the musical count 1..4 */
  octaveCount?: number;
  /** program TEMPO in BPM, used only to extrapolate the observed playhead */
  tempoBpm?: number;
  /** program RESOLUTION enum: 0=16T 1=16 2=8T 3=8 4=4T 5=4 */
  resolution?: number;
  /** program SWING in percent; currently surfaced as a warning because the estimator is straight-time */
  swing?: number;
  /** program KEYBOARD parameter: when on, played notes sound directly in addition to the arpeggio */
  keyboardDirect?: boolean;
  /** program KEY SYNC parameter, surfaced as explanatory context */
  keySync?: boolean;
  /** raw program GATE value; 101 means Step (per-step grid gates are audible) */
  gateMode?: number;
  /** raw program VELOCITY value; 129 means Step (per-step grid velocities are audible) */
  velocityMode?: number;
  /** observed realtime-control NRPN values 0..127, center 64; undefined means not yet seen */
  nrpnLength?: number;
  nrpnGate?: number;
  nrpnVelocity?: number;
  /** polled device mode label, used to warn about combination/multi dual-arpeggiator setups */
  deviceMode?: string;
  /** whether this offline viewer pattern is the user pattern currently assigned to the running program */
  patternMatchesProgram?: boolean;
  /** what the program actually plays (e.g. "Preset-4", "U045") — for the mismatch banner */
  runningPatternLabel?: string;
  /** what this grid is showing (e.g. "U001") */
  viewedPatternLabel?: string;
}

interface Props {
  patch: Patch;
  onPatchChange?: (patch: Patch) => void;
  /** incremental func-6D updates produced by an edit; parent decides whether/how to transmit them */
  onLiveEdit?: (updates: ArpParamUpdate[]) => void;
  live?: ArpLiveInput;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** visual gate width: honest to the value but never invisible */
const gateWidthPct = (gate: number) => (gate === GATE_OFF ? 0 : clamp(gate, 12, 100));
/** pitch as a small vertical shift inside the row — relative motion is what matters */
const pitchShiftPx = (pitch: number) => clamp(-pitch * 0.4, -5, 5);
const velOpacity = (vel: number) => (vel === VELOCITY_KEY ? 1 : 0.25 + 0.75 * (clamp(vel, 1, 127) / 127));

function stepTitle(step: ArpStep, index: number, length: number): string {
  const tones: string[] = [];
  for (let t = 0; t < ARP_TONE_COUNT; t++) if (stepToneActive(step, t)) tones.push(`T${t}`);
  const parts = [
    `step ${index + 1}${index >= length ? ' (beyond length — does not play)' : ''}`,
    tones.length ? `tones ${tones.join(' ')}` : 'rest',
  ];
  if (step.pitch !== 0) parts.push(`pitch ${step.pitch > 0 ? '+' : ''}${step.pitch}`);
  parts.push(`gate ${gateLabel(step.gate)}`, `vel ${velocityLabel(step.velocity)}`);
  if (step.flam !== 0) parts.push(`flam ${step.flam > 0 ? '+' : ''}${step.flam}`);
  return parts.join(' · ');
}

export default function ArpPatternViewer({ patch, onPatchChange, onLiveEdit, live }: Props) {
  const editable = !!onPatchChange;
  const [zoom, setZoom] = useState(22);
  const [selected, setSelected] = useState(0);
  // roving-tabstop position for grid keyboard navigation — mouse clicks and
  // arrow keys both move it, so Tab always re-enters the grid where you left off
  const [focusPos, setFocusPos] = useState({ s: 0, t: 0 });
  const [focusMode, setFocusMode] = useState(false);
  const [editMode, setEditMode] = useState<'select' | 'paint'>('select');
  const [clipboard, setClipboard] = useState<ArpStep | null>(null);
  const [error, setError] = useState('');
  /** while pointer is down, the tone-bit state being painted (null = not painting) */
  const paint = useRef<boolean | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastLiveAt = live?.events.length ? live.events[live.events.length - 1]!.at : 0;
  useEffect(() => {
    if (!lastLiveAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 40);
    return () => window.clearInterval(id);
  }, [lastLiveAt]);

  const decoded = useMemo(() => {
    try {
      return { pattern: arpFromPatch(patch), error: '' };
    } catch (e) {
      return { pattern: null, error: (e as Error).message };
    }
  }, [patch]);
  const pattern = decoded.pattern;
  const stats = useMemo(() => (pattern ? analyzeArp(pattern) : null), [pattern]);

  /**
   * Optimistic edit chain, for event handlers only. Renders always read the memoized decode
   * of the current prop, but two edits inside one React batch (fast drag-painting, slider
   * sweeps) cannot both clone the render-time pattern or the second would silently drop the
   * first — so edits chain onto the latest known state. The chain re-roots to the canonical
   * decode after every committed prop change (effect below): when the parent adopts an
   * emission the re-root is content-identical to the chain tip (seamless), and when it
   * resets or switches pattern the chain correctly restarts. Batched same-frame events run
   * before any commit, so they never see the resync and chain up properly.
   */
  const editLive = useRef<ArpPattern | null>(null);
  useEffect(() => {
    editLive.current = pattern;
  }, [pattern]);

  /** Event-time only: the latest known pattern state. */
  const chain = (): ArpPattern | null => {
    if (!pattern) return null;
    if (!editLive.current) editLive.current = pattern;
    return editLive.current;
  };

  useEffect(() => {
    const up = () => { paint.current = null; };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  /** Apply one mutation to the latest known state and hand the re-encoded patch upstream. */
  const edit = (mutate: (draft: ArpPattern) => void) => {
    if (!onPatchChange) return;
    const base = chain();
    if (!base) return;
    try {
      const draft = cloneArp(base);
      mutate(draft);
      const updates = diffArpPatterns(base, draft);
      const next = patchWithArp(patch, draft);
      editLive.current = draft; // batched follow-up edits build on this until the commit resyncs it
      onPatchChange(next);
      if (updates.length) onLiveEdit?.(updates);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const len = pattern ? clamp(pattern.length, 0, ARP_STEP_COUNT) : ARP_STEP_COUNT;

  /**
   * Observed live inference: correlate incoming note-on pitches with cells that could have
   * produced them. This is intentionally not a clock simulation. In Fixed Note mode it is
   * usually exact; in Normal mode it depends on the currently held input notes and can be
   * ambiguous when different cells/tones produce the same pitch.
   */
  const liveInfo = useMemo(() => {
    const empty = {
      cells: new Map<string, number>(),
      events: [] as ArpNoteOnEvent[],
      unmatched: [] as ArpNoteOnEvent[],
      lastExplanation: '',
      ambiguous: false,
      playheadStep: null as number | null,
      playheadFrac: 0,
      stepMs: 0,
      anchorStep: null as number | null,
    };
    if (!live || !pattern) return empty;

    // Resolution is measured in fractions of a quarter note: 16T=1/6, 16=1/4,
    // 8T=1/3, 8=1/2, 4T=2/3, 4=1 quarter.
    const quarterFactors = [1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 1];
    const bpm = live.tempoBpm && live.tempoBpm >= 20 && live.tempoBpm <= 300 ? live.tempoBpm : 120;
    const stepMs = (60000 / bpm) * (quarterFactors[live.resolution ?? 1] ?? 1 / 4);
    const cycleMs = stepMs * Math.max(1, len);
    const horizonMs = clamp(cycleMs * 2.2, 900, 5200);
    const events = live.events.filter((e) => now >= e.at && now - e.at < horizonMs);
    if (!events.length) return { ...empty, stepMs };

    const input = live.sort ? [...live.inputNotes].sort((a, b) => a - b) : live.inputNotes;
    const octaveRange = Math.max(0, (live.octaveCount ?? 1) - 1);
    const shifts = new Set<number>([0]);
    // Hardware-validated on U005: octave expansion is always upward from the input octave.
    // Down reverses playback order within that upward range; Both bounces within it. Parallel
    // sounds the base note plus only the top octave of the selected range simultaneously.
    if (pattern.octaveMotion === 3) {
      if (octaveRange > 0) shifts.add(12 * octaveRange);
    } else {
      for (let o = 1; o <= octaveRange; o += 1) shifts.add(12 * o);
    }

    interface MatchPart {
      key: string;
      step: number;
      tone: number;
      base: number;
      pitchOffset: number;
      octaveShift: number;
      fixed: boolean;
      sourceIndex: number | null;
    }
    interface Match { cells: string[]; steps: Set<number>; parts: MatchPart[] }
    const matchCache = new Map<number, Match>();
    const matchForNote = (note: number): Match => {
      const cached = matchCache.get(note);
      if (cached) return cached;
      const cells: string[] = [];
      const steps = new Set<number>();
      const parts: MatchPart[] = [];
      for (let s = 0; s < len; s += 1) {
        const st = pattern.steps[s]!;
        if (!isStepAudible(st)) continue;
        for (const r of resolveArpStep(pattern, s, input, live.sort)) {
          if (!r.selected || !r.audible || r.note == null || r.baseNote == null) continue;
          for (const octaveShift of shifts) {
            if (r.note + octaveShift === note) {
              const key = `${s}:${r.tone}`;
              cells.push(key);
              steps.add(s);
              parts.push({
                key,
                step: s,
                tone: r.tone,
                base: r.baseNote,
                pitchOffset: st.pitch,
                octaveShift,
                fixed: pattern.toneMode === 1,
                sourceIndex: r.sourceIndex,
              });
              break;
            }
          }
        }
      }
      const m = { cells, steps, parts };
      matchCache.set(note, m);
      return m;
    };

    // Flash only the very recent note-ons. The persistent advance indicator is the playhead below.
    const flashMs = clamp(stepMs * 0.9, 80, 360);
    const flashEvents = events.filter((e) => now - e.at < flashMs);
    const cells = new Map<string, number>();
    for (const ev of flashEvents) {
      const match = matchForNote(ev.note);
      for (const key of match.cells) cells.set(key, Math.max(cells.get(key) ?? 0, ev.at));
    }

    // Human-readable explanation for the latest note we can correlate. This is often the
    // missing piece when a step pitch-offset makes the sounding pitch differ from the row label.
    let lastExplanation = '';
    const explained = [...events].reverse().find((ev) => matchForNote(ev.note).parts.length > 0);
    if (explained) {
      const match = matchForNote(explained.note);
      const part = match.parts[0]!;
      const pitchText = part.pitchOffset ? ` ${part.pitchOffset > 0 ? '+' : ''}${part.pitchOffset}` : '';
      const octaveText = part.octaveShift ? ` · octave ${part.octaveShift > 0 ? '+' : ''}${part.octaveShift / 12}` : '';
      const sourceText = part.fixed
        ? `fixed ${noteName(part.base)}`
        : `input${part.sourceIndex != null ? part.sourceIndex : ''} ${noteName(part.base)}`;
      lastExplanation = `${noteName(explained.note)} ← step ${part.step + 1} T${part.tone}: ${sourceText}${pitchText}${octaveText}${match.parts.length > 1 ? ` · +${match.parts.length - 1} possible` : ''}`;
    }
    const unmatched = events.slice(-12).filter((ev) => matchForNote(ev.note).steps.size === 0);

    // Group near-simultaneous note-ons (chords/flams) and collect the steps that could have produced them.
    interface Group { at: number; end: number; candidates: Set<number>; matched: number; total: number }
    const groups: Group[] = [];
    for (const ev of events) {
      const match = matchForNote(ev.note);
      let g = groups.at(-1);
      if (!g || ev.at - g.end > 25) {
        g = { at: ev.at, end: ev.at, candidates: new Set(), matched: 0, total: 0 };
        groups.push(g);
      }
      g.end = Math.max(g.end, ev.at);
      g.total += 1;
      if (match.steps.size) {
        g.matched += 1;
        for (const st of match.steps) g.candidates.add(st);
      }
    }
    const usable = groups.filter((g) => g.matched > 0 && g.candidates.size > 0);
    const anchor = usable.at(-1);
    if (!anchor) return { ...empty, cells, events: flashEvents, unmatched, lastExplanation, stepMs };

    // Choose among ambiguous pitch candidates by temporal consistency with earlier groups.
    // The pattern length makes phase circular: a group N steps earlier must sit N positions back.
    let bestStep = [...anchor.candidates][0]!;
    let bestScore = -Infinity;
    for (const phi of anchor.candidates) {
      let score = 0;
      for (const g of usable.slice(0, -1)) {
        const dt = anchor.at - g.at;
        if (dt < stepMs * 0.35) continue;
        const back = ((Math.round(dt / stepMs) % len) + len) % len;
        const expected = (((phi - back) % len) + len) % len;
        const weight = 1 / (1 + dt / cycleMs);
        if (g.candidates.has(expected)) score += weight * 2;
        else {
          const circular = Math.min(...[...g.candidates].map((c) => Math.min((expected - c + len) % len, (c - expected + len) % len)));
          if (circular === 1) score += weight * 0.25;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestStep = phi;
      }
    }

    // Extrapolate forward from the latest observed onset. Dense patterns re-anchor constantly;
    // sparse patterns advance through rests instead of leaving every matched cell lit together.
    const elapsedSteps = Math.max(0, (now - anchor.at) / stepMs);
    const whole = Math.floor(elapsedSteps);
    const playheadStep = (((bestStep + whole) % len) + len) % len;
    const playheadFrac = elapsedSteps - whole;
    const ambiguous = anchor.candidates.size > 1 || usable.some((g) => g.candidates.size > 1);

    return {
      cells,
      events: flashEvents,
      unmatched,
      lastExplanation,
      ambiguous,
      playheadStep,
      playheadFrac,
      stepMs,
      anchorStep: bestStep,
    };
  }, [live, now, pattern, len]);

  // Keep the moving step visible without fighting the user on every pixel: only scroll when
  // the playhead approaches/leaves the horizontal edge of the viewport.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || liveInfo.playheadStep == null) return;
    const labelW = 74;
    const x = labelW + liveInfo.playheadStep * zoom;
    const left = el.scrollLeft;
    const right = left + el.clientWidth;
    if (x < left + 36 || x + zoom > right - 36) {
      el.scrollTo({ left: Math.max(0, x - el.clientWidth * 0.35), behavior: 'auto' });
    }
  }, [liveInfo.playheadStep, zoom]);

  if (!pattern || !stats) {
    return <div className="arp-viewer"><p className="arp-error">Not a valid arpeggio pattern: {decoded.error}</p></div>;
  }

  const cellDown = (stepIndex: number, tone: number) => {
    setSelected(stepIndex);
    setFocusPos({ s: stepIndex, t: tone });
    if (!editable || editMode === 'select') {
      paint.current = null;
      return;
    }
    const cur = chain();
    if (!cur) return;
    const on = !stepToneActive(cur.steps[stepIndex]!, tone);
    paint.current = on;
    edit((d) => { d.steps[stepIndex]!.toneMask = maskFlip(d.steps[stepIndex]!.toneMask, tone); });
  };
  const cellEnter = (stepIndex: number, tone: number) => {
    if (!editable || paint.current === null) return;
    const cur = chain();
    if (!cur) return;
    const on = paint.current;
    if (stepToneActive(cur.steps[stepIndex]!, tone) === on) return;
    edit((d) => { d.steps[stepIndex]!.toneMask = maskSet(d.steps[stepIndex]!.toneMask, tone, on); });
  };

  // Keyboard editing is mode-independent: Enter inspects the step, Space toggles
  // the tone cell. Mouse keeps the select/paint modes because of drag-painting.
  const cellKeyToggle = (stepIndex: number, tone: number) => {
    setSelected(stepIndex);
    if (!editable) return;
    edit((d) => { d.steps[stepIndex]!.toneMask = maskFlip(d.steps[stepIndex]!.toneMask, tone); });
  };
  const cellKeyDown = (e: ReactKeyboardEvent, stepIndex: number, tone: number) => {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      const ns = clamp(stepIndex + move[0], 0, ARP_STEP_COUNT - 1);
      const nt = clamp(tone + move[1], 0, ARP_TONE_COUNT - 1);
      setFocusPos({ s: ns, t: nt });
      (e.currentTarget as HTMLElement).closest('.arp-grid')
        ?.querySelector<HTMLElement>(`[data-step="${ns}"][data-tone="${nt}"]`)?.focus();
      return;
    }
    // preventDefault keeps the key from ALSO producing a click on the button —
    // keyboard behavior lives entirely here, pointer behavior in pointerdown
    if (e.key === ' ') {
      e.preventDefault();
      setFocusPos({ s: stepIndex, t: tone });
      cellKeyToggle(stepIndex, tone);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      setFocusPos({ s: stepIndex, t: tone });
      setSelected(stepIndex);
    }
  };

  const orderedInput = live ? (live.sort ? [...live.inputNotes].sort((a, b) => a - b) : live.inputNotes) : [];
  const octaveCount = live?.octaveCount ?? 1;
  const nrpnActive = (v: number | undefined) => v != null && v !== 64;
  const sel = clamp(selected, 0, ARP_STEP_COUNT - 1);
  const step = pattern.steps[sel]!;
  const selectedResolution = resolveArpStep(pattern, sel, orderedInput, live?.sort ?? true);
  const selectedNotes = [...new Set(selectedResolution.filter((r) => r.audible && r.note != null).map((r) => r.note!))].sort((a, b) => a - b);
  const setStep = (mutateOne: (st: ArpStep) => void) => edit((d) => mutateOne(d.steps[sel]!));

  const numInput = (
    label: string, value: number, min: number, max: number, unit: string,
    apply: (v: number) => void, fmt?: (v: number) => string,
  ) => (
    <label className="arp-field">
      <span className="arp-fname">{label}</span>
      <span className="arp-fctrl">
        <input
          type="range" min={min} max={max} value={clamp(value, min, max)} disabled={!editable}
          onChange={(e) => apply(Number(e.target.value))}
        />
        <input
          type="number" min={min} max={max} value={value} disabled={!editable}
          onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) apply(clamp(Math.round(v), min, max)); }}
        />
        <span className="arp-fval">{fmt ? fmt(value) : `${value}${unit}`}</span>
      </span>
    </label>
  );

  const rowSourceIndex = (tone: number): number | null => arpToneSourceIndex(tone, orderedInput.length, pattern.type);
  const rowNoteLabel = (tone: number): string => {
    if (pattern.toneMode === 1) return noteName(pattern.tones[tone]!);
    const source = rowSourceIndex(tone);
    if (source == null) return 'rest';
    const n = orderedInput[source];
    return n == null ? `in${source}` : noteName(n);
  };
  const rowTitle = (tone: number): string => {
    if (pattern.toneMode === 1) return `tone ${tone} · fixed pitch ${noteName(pattern.tones[tone]!)} (${pattern.tones[tone]})`;
    const source = rowSourceIndex(tone);
    const typeText = ['As Played: unassigned tones rest', 'Fill: extra tones repeat the last/highest input', 'Running Up: extra tones wrap to the first/lowest input', 'Up&Down: extra tones bounce back through the input'][pattern.type] ?? 'unknown type';
    return `tone ${tone} · input-note slot${source == null ? ' unassigned/rest' : ` ${source}`}${source != null && orderedInput[source] != null ? ` · currently ${noteName(orderedInput[source]!)}` : ''}${live?.sort ? ' · SORT on: inputs are ascending by pitch' : ' · SORT off: inputs use played order'} · ${typeText}`;
  };

  const cellTitle = (st: ArpStep, stepIndex: number, tone: number): string => {
    const base = stepTitle(st, stepIndex, len);
    if (!stepToneActive(st, tone)) return `${base}\nT${tone} is off in this step`;
    if (!live) return `${base}\nT${tone} is selected here; concrete pitch depends on the held input notes`;
    const r = resolveArpStep(pattern, stepIndex, orderedInput, live.sort)[tone]!;
    if (!r.audible || r.note == null) return `${base}\nT${tone}: ${r.reason}`;
    const source = pattern.toneMode === 1
      ? `fixed ${noteName(r.baseNote!)}`
      : `input${r.sourceIndex != null ? r.sourceIndex : ''} ${noteName(r.baseNote!)}`;
    const pitch = st.pitch ? ` ${st.pitch > 0 ? '+' : ''}${st.pitch}` : '';
    const octave = octaveCount > 1 ? ` · base octave; program OCTAVE ×${octaveCount} may add upward copies` : '';
    return `${base}\nT${tone}: ${source}${pitch} → ${noteName(r.note)}${octave}`;
  };

  const blankSteps = (d: ArpPattern) => {
    for (const st of d.steps) {
      st.pitch = 0;
      st.gate = 50;
      st.velocity = 100;
      st.flam = 0;
      st.toneMask = 0;
    }
  };
  const clearCells = () => {
    if (!editable) return;
    if (!window.confirm('Clear every tone cell in this pattern? Scalar column settings stay unchanged. Live write transmits the change to volatile RAM only; revert backup can restore the backup copy.')) return;
    edit((d) => { for (const st of d.steps) st.toneMask = 0; });
  };
  const blankMelodic = () => {
    if (!editable) return;
    if (!window.confirm('Initialize this as a blank 16-step melodic/normal arp? Existing cells and column settings are replaced. Live write transmits the change to volatile RAM only; revert backup can restore the backup copy.')) return;
    edit((d) => {
      d.type = 0;
      d.octaveMotion = 0;
      d.length = 16;
      d.toneMode = 0;
      d.fixedNoteMode = 0;
      d.tones = Array.from({ length: ARP_TONE_COUNT }, (_, t) => 60 + t);
      blankSteps(d);
    });
  };
  const blankRhythm = () => {
    if (!editable) return;
    if (!window.confirm('Initialize this as a blank 16-step fixed-note rhythm pattern? Rows become editable fixed pitches with a GM-like drum starting map. Live write transmits the change to volatile RAM only; revert backup can restore the backup copy.')) return;
    edit((d) => {
      d.type = 0;
      d.octaveMotion = 0;
      d.length = 16;
      d.toneMode = 1;
      d.fixedNoteMode = 1; // Trigger All Tones: one key enables the complete rhythm grid
      // GM-like drum starting points; they are only a convenient template and remain editable per row.
      d.tones = [36, 38, 42, 46, 39, 41, 43, 45, 47, 50, 49, 51];
      blankSteps(d);
    });
  };

  const dualArpMode = !!live?.deviceMode && (live.deviceMode.includes('COMBI') || live.deviceMode.includes('MULTI'));

  const viewerJsx = (
    <div className="arp-viewer">
      <header className="arp-head">
        <span className="arp-slot">{patch.index !== null ? slotLabel(patch.kind, patch.index) : 'edit buffer'}</span>
        <span className="arp-name">{patchName(patch)}</span>
        {!editable && <span className="arp-badge">read-only</span>}
        <InfoButton title="How to read this arp grid" align="start">
          <p><strong>This is not a piano-roll sequencer.</strong> Columns are time steps. Rows T0–T11 are tone slots that reference input notes.</p>
          <p><strong>Editing model:</strong> a cell only says whether that tone is on or off at that step. PITCH, GATE, VELOCITY and FLAM are stored once per step/column and are shared by every tone sounding there; the hardware cannot give different velocity/gate/pitch to individual T rows inside the same column. Use <em>select</em> to inspect/edit a column without toggling cells, and <em>paint tones</em> to place/remove tone triggers.</p>
          <p><strong>Normal mode:</strong> with SORT on, T0 is the lowest held note, T1 the next one, and so on. TYPE decides what happens when a tone number exceeds the number of held notes: rest, fill, wrap, or bounce.</p>
          <p><strong>PITCH is the key detail:</strong> it transposes the note generated by that step. Example with C–E–G held and TYPE Up&amp;Down: T3 maps back to E; if the step has PITCH +7 it sounds B. Hearing B does not mean there is a hidden row — it is E transformed by that step.</p>
          <p><strong>Audible layers around the grid:</strong> Keyboard ON adds the played chord directly; OCTAVE 2–4 repeats/copies the pattern upward; SWING and FLAM skew timing; program GATE/VELOCITY can override per-step values; the C knobs add live performance offsets.</p>
          <p><strong>Hardware-validated octave behavior:</strong> octave copies are upward from the played octave. Down only reverses the order of that upward range; it does not go below the input note. Parallel plays the base note plus only the top octave of the selected range together, not every intermediate octave.</p>
          <p><strong>Scan Zone is the keyboard split:</strong> notes inside the key/velocity zone trigger the arpeggiator. Notes outside it play normally/directly. That is a triggering split, not a separate audio mixer channel.</p>
          <p><strong>Volume/velocity:</strong> in Program mode there is not a separate mixer volume for “arp notes” versus “direct notes.” They share the same program sound. The arp layer can still feel independent because its VELOCITY can be fixed, follow Key, or use Step values, and the C ARP-VELOCITY knob offsets it. Direct notes keep the velocity you play.</p>
          <p><strong>Fixed Note mode:</strong> rows are stored absolute pitches, useful for drums and rhythmic bases. Trigger As Played enables tones according to how many keys are held; Trigger All Tones enables all rows from one key. In this mode the row pitches themselves are editable under the grid.</p>
          <p><strong>Starting from zero:</strong> use <em>clear cells</em> to silence the grid while preserving metadata, <em>blank melodic</em> for a Normal input-note arp, or <em>blank rhythm</em> for a Fixed Note rhythm template. If a latched arp keeps sounding after structural cell edits, use <em>restart arp</em> or stop and trigger a fresh chord: tone-cell selection can behave like part of the trigger-time state, while scalar column edits such as velocity are live.</p>
          <p><strong>Best mapping experiment:</strong> use the web keyboard, Keyboard OFF, Octave 1, Swing 0, C knobs centered, Latch on, full Scan Zone, and make sure the viewer matches the synth pattern. In Combination/Multi there can literally be two independent arpeggiators A/B; in Program mode there is one arpeggiator plus the runtime layers above.</p>
          <p><strong>Hardware-verified firmware gate:</strong> pattern writes (func 6D) land only in PROG modes — in COMBI/MULTI/GLOBAL the synth ACKs but silently discards them, so live pattern editing is only possible from a PROG context.</p>
        </InfoButton>
        {error && <span className="arp-error">{error}</span>}
      </header>

      <div className="arp-modehelp">
        {pattern.toneMode === 1
          ? 'FIXED NOTE mode: rows are fixed pitches stored in the pattern — typical for drum/rhythm patterns.'
          : live?.sort
            ? 'NORMAL mode + SORT on: T0 is the lowest held input note, T1 the next higher note, and so on. Rows are input-note slots, not fixed pitch lanes.'
            : 'NORMAL mode + SORT off: T0 is the first input note played, T1 the second, and so on. Rows are input-note slots, not fixed pitch lanes.'}
        {pattern.toneMode === 0 && ` TYPE ${ARP_TYPE_LABELS[pattern.type] ?? pattern.type} decides what happens when the grid references more tones than input notes.`}
        {' '}Horizontal position is the step in time; PITCH offsets each generated note in semitones, GATE is note length and VELOCITY brightness is strength.
      </div>

      {/* ---- pattern metadata ---- */}
      <div className="arp-meta">
        <label className="arp-mfield">
          <span>TYPE</span>
          <select value={pattern.type} disabled={!editable} onChange={(e) => edit((d) => { d.type = Number(e.target.value); })}>
            {ARP_TYPE_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="arp-mfield">
          <span>OCT MOTION</span>
          <select value={pattern.octaveMotion} disabled={!editable} onChange={(e) => edit((d) => { d.octaveMotion = Number(e.target.value); })}>
            {OCTAVE_MOTION_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="arp-mfield">
          <span>TONE MODE</span>
          <select value={pattern.toneMode} disabled={!editable} onChange={(e) => edit((d) => { d.toneMode = Number(e.target.value); })}>
            {TONE_MODE_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="arp-mfield">
          <span>FIXED TRIGGER</span>
          <select value={pattern.fixedNoteMode} disabled={!editable} onChange={(e) => edit((d) => { d.fixedNoteMode = Number(e.target.value); })}>
            {FIXED_NOTE_MODE_LABELS.map((l, v) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="arp-mfield arp-mlen">
          <span>LENGTH</span>
          <input
            type="number" min={LENGTH_MIN} max={LENGTH_MAX} value={pattern.length} disabled={!editable}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) edit((d) => { d.length = clamp(Math.round(v), LENGTH_MIN, LENGTH_MAX); });
            }}
          />
        </label>
        <span className="arp-editmode" title="Select moves the step cursor for inspection and column-parameter editing. Paint tones toggles T cells on/off; drag paints the same on/off state.">
          <button type="button" className={editMode === 'select' ? 'on' : ''} onClick={() => setEditMode('select')}>select</button>
          <button type="button" className={editMode === 'paint' ? 'on' : ''} onClick={() => setEditMode('paint')}>paint tones</button>
        </span>
        <span className="arp-patternactions">
          <button type="button" disabled={!editable} onClick={clearCells} title="Turn off every tone cell, preserving column scalar values and metadata. Useful to verify that an empty grid is silent.">clear cells</button>
          <button type="button" disabled={!editable} onClick={blankMelodic} title="Neutral 16-step Normal-mode starting template: no cells, melodic input-note rows.">blank melodic</button>
          <button type="button" disabled={!editable} onClick={blankRhythm} title="Blank 16-step Fixed Note rhythm template: rows are editable absolute pitches with a GM-like drum starting map.">blank rhythm</button>
        </span>
        <span className="arp-stats">
          {stats.activeSteps}/{len} steps active · {stats.tonesUsed} tones · poly {stats.polyphonyMax}
          {stats.pitchMin !== stats.pitchMax ? ` · pitch ${stats.pitchMin}…${stats.pitchMax > 0 ? '+' : ''}${stats.pitchMax}` : ''}
          {stats.usesKeyVelocity ? ' · key vel' : stats.velocityMax > 0 ? ` · vel ${stats.velocityMin}…${stats.velocityMax}` : ''}
          {stats.legatoSteps > 0 ? ` · legato ×${stats.legatoSteps}` : ''}
          {stats.flamSteps > 0 ? ` · flam ×${stats.flamSteps}` : ''}
          {stats.beyondLengthActive > 0 ? ` · +${stats.beyondLengthActive} dormant` : ''}
        </span>
        <span className="arp-zoom">
          <button onClick={() => setZoom((z) => clamp(z - 4, 8, 48))} title="zoom out">−</button>
          <input type="range" min={8} max={48} value={zoom} aria-label="Arp grid zoom" onChange={(e) => setZoom(Number(e.target.value))} />
          <button onClick={() => setZoom((z) => clamp(z + 4, 8, 48))} title="zoom in">+</button>
          <button
            type="button"
            title="focus mode: fullscreen grid editing"
            aria-label="expand arp grid to fullscreen focus mode"
            onClick={() => {
              // touch devices edit cells by finger — enter focus mode with a touch-friendly zoom
              if (window.matchMedia('(pointer: coarse)').matches) setZoom((z) => Math.max(z, 30));
              setFocusMode(true);
            }}
          >⛶</button>
        </span>
      </div>

      {live?.patternMatchesProgram === false && (
        <div className="arp-mismatch-banner" role="alert">
          <strong>⚠ not the running pattern</strong>
          <span>
            this grid edits {live.viewedPatternLabel ?? 'the displayed pattern'} but the program plays{' '}
            <strong>{live.runningPatternLabel ?? 'a different pattern'}</strong>
            {live.runningPatternLabel?.startsWith('Preset')
              ? ' — a read-only ROM preset that cannot be edited or even dumped, on any unit'
              : ''}.
            Grid edits change memory you cannot hear. Fix: enable <em>auto assign</em> and pick the pattern here,
            or press <em>use program …</em> above to edit the one actually assigned.
          </span>
        </div>
      )}

      {dualArpMode && editable && (
        <div className="arp-mismatch-banner" role="alert">
          <strong>⚠ pattern writes cannot land in {live?.deviceMode}</strong>
          <span>
            hardware-verified firmware gate: in COMBI/MULTI the synth ACKs but silently discards arp-pattern
            writes — func 6D lands only in PROG modes. Edits in this grid stay local; nothing reaches the synth.
            What does apply live in combi are the control params (tempo, resolution, octave, swing, gate) in the
            combi dual-arp panel.
          </span>
        </div>
      )}

      {pattern.toneMode === 1 && (
        <div className="arp-fixedtones" title="Fixed Note rows are absolute pitches stored in the pattern. This is the key difference used by drum/rhythm patterns.">
          <strong>fixed tone pitches</strong>
          {Array.from({ length: ARP_TONE_COUNT }, (_, t) => (
            <label key={t}>
              <span>T{t}</span>
              <input
                type="number" min={0} max={127} value={pattern.tones[t]!} disabled={!editable}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) edit((d) => { d.tones[t] = clamp(Math.round(v), 0, 127); });
                }}
              />
              <em>{noteName(pattern.tones[t]!)}</em>
            </label>
          ))}
        </div>
      )}

      {live && (
        <div className="arp-livebar" title="Observed MIDI note-ons correlated back into the pattern by pitch. Fixed-note patterns are usually exact; normal patterns depend on held input notes and repeated pitches can be ambiguous.">
          <span className={`arp-livedot${liveInfo.events.length ? ' hot' : ''}`} />
          <strong>live MIDI</strong>
          <span title="Input-note snapshot used to resolve Normal-mode rows. With ARP LATCH this can remain after the keys are released, matching the synth behavior.">input {live.inputNotes.length ? live.inputNotes.map(noteName).join(' ') : '—'}</span>
          <span>last {liveInfo.events.length ? liveInfo.events.map((e) => noteName(e.note)).slice(-5).join(' ') : '—'}</span>
          <span>{liveInfo.playheadStep != null ? `step ${liveInfo.playheadStep + 1}/${len} · ${Math.round(liveInfo.stepMs)}ms/step` : (liveInfo.cells.size ? `${liveInfo.cells.size} cell match${liveInfo.cells.size === 1 ? '' : 'es'}` : 'waiting / unmatched')}</span>
          {liveInfo.lastExplanation && <span className="arp-explain" title="Most likely source of the latest observed note: row/input note, per-step PITCH offset and octave layer. Multiple possibilities mean pitch ambiguity.">{liveInfo.lastExplanation}</span>}
          {liveInfo.unmatched.length > 0 && (
            <span className="arp-livewarn" title="Recent MIDI notes that do not correspond to any cell under the current input-note interpretation. Common causes: Keyboard direct sound, physical input notes mixed into MIDI out, a second arpeggiator in Combi/Multi, or wrong input/order state.">
              unmatched {[...new Set(liveInfo.unmatched.map((e) => noteName(e.note)))].slice(-4).join(' ')}
            </span>
          )}
          {liveInfo.ambiguous && <span className="arp-livewarn">ambiguous pitch</span>}
          {live.patternMatchesProgram === false && <span className="arp-livewarn" title="The grid is not inspecting the user pattern currently assigned to the program. Edits may change memory, but they will not explain what you hear. Use auto assign/follow program first.">not the running pattern</span>}
          {stats.activeSteps === 0 && (
            <span className="arp-livewarn" title="There are no audible tone cells inside LENGTH. The arpeggio-pattern layer itself should be silent. If sound continues, check: KEYBOARD direct layer, physical/input notes outside Scan Zone, a preset or different pattern actually running, dual arps in Combi/Multi, or live-write still draining a large clear operation.">
              grid empty — arp cells should be silent
            </span>
          )}
          {live.keyboardDirect && <span className="arp-livewarn" title="Program KEYBOARD is on: the chord you play sounds directly in addition to the arpeggio. Those direct notes are outside the pattern grid and can keep sounding even when every grid cell is empty.">keyboard direct ON</span>}
          {octaveCount > 1 && <span className="arp-liveinfo" title="Hardware-validated: the octave range expands upward from the played octave. These are transformations of the same cells, not extra rows. Parallel uses the base plus top octave together.">oct ×{octaveCount} {OCTAVE_MOTION_LABELS[pattern.octaveMotion] ?? pattern.octaveMotion}</span>}
          {live.gateMode != null && live.gateMode !== 101 && <span className="arp-liveinfo" title="Program GATE is not Step, so per-step GATE values in the grid are overridden.">gate override</span>}
          {live.velocityMode != null && (
            <span className={live.velocityMode !== 129 ? 'arp-liveinfo' : undefined} title="Program VELOCITY controls the strength of arpeggiated notes: fixed value, input-key velocity, or per-step pattern velocity. It is not a separate mixer volume.">
              vel {live.velocityMode === 128 ? 'key' : live.velocityMode === 129 ? 'step' : live.velocityMode}{live.velocityMode !== 129 ? ' override' : ''}
            </span>
          )}
          {nrpnActive(live.nrpnLength) && <span className="arp-livewarn" title="Realtime C-knob ARP-LENGTH is off-center; it can alter the effective length independently of the stored pattern LENGTH.">C length {live.nrpnLength! - 64 > 0 ? '+' : ''}{live.nrpnLength! - 64}</span>}
          {nrpnActive(live.nrpnGate) && <span className="arp-liveinfo" title="Realtime C-knob ARP-GATE is off-center.">C gate {live.nrpnGate! - 64 > 0 ? '+' : ''}{live.nrpnGate! - 64}</span>}
          {nrpnActive(live.nrpnVelocity) && <span className="arp-liveinfo" title="Realtime C-knob ARP-VELOCITY is off-center.">C vel {live.nrpnVelocity! - 64 > 0 ? '+' : ''}{live.nrpnVelocity! - 64}</span>}
          {live.keySync === false && <span className="arp-liveinfo" title="KEY SYNC is off: the pattern free-runs with tempo instead of restarting from the first key after silence.">free-running</span>}
          {dualArpMode && <span className="arp-livewarn" title={`Device is in ${live.deviceMode}. Combination/Multi can run two independent arpeggiators A/B; this grid explains only the single selected user pattern.`}>dual-arp mode possible</span>}
          {!!live.swing && <span className="arp-livewarn">swing {live.swing > 0 ? '+' : ''}{live.swing}: straight-time estimate</span>}
          <span className="arp-livekind">green = observed notes · blue column = estimated playhead</span>
        </div>
      )}

      {/* ---- the grid ---- */}
      <div className="arp-scroll" ref={scrollRef}>
        <div className="arp-grid" style={{ '--arp-cw': `${zoom}px` } as CSSProperties}>
          {/* ruler */}
          <div className="arp-rowlabel arp-corner" />
          {Array.from({ length: ARP_STEP_COUNT }, (_, s) => (
            <div
              key={s}
              className={[
                'arp-tick',
                s % 4 === 0 ? 'arp-beat' : '',
                s >= len ? 'arp-beyond' : '',
                s === sel ? 'arp-sel' : '',
                liveInfo.playheadStep === s ? 'arp-playstep' : '',
              ].join(' ')}
              onClick={() => setSelected(s)}
            >
              {s % 4 === 0 ? s + 1 : '·'}
            </div>
          ))}
          {/* tone rows, T0 on top like the synth's own parameter list */}
          {Array.from({ length: ARP_TONE_COUNT }, (_, t) => (
            <Fragment key={t}>
              <div
                className="arp-rowlabel"
                title={rowTitle(t)}
              >
                <span className="arp-tno">T{t}</span>
                <span className="arp-src">{pattern.toneMode === 1 ? 'fx' : rowSourceIndex(t) == null ? '—' : `i${rowSourceIndex(t)}`}</span>
                <span className={`arp-tnote${pattern.toneMode === 0 ? ' arp-inputnote' : ''}`}>{rowNoteLabel(t)}</span>
              </div>
              {Array.from({ length: ARP_STEP_COUNT }, (_, s) => {
                const st = pattern.steps[s]!;
                const on = maskHas(st.toneMask, t);
                const audible = on && st.gate !== GATE_OFF;
                const cls = [
                  'arp-cell',
                  s % 4 === 0 ? 'arp-beat' : '',
                  s >= len ? 'arp-beyond' : '',
                  s === sel ? 'arp-sel' : '',
                  liveInfo.playheadStep === s ? 'arp-playstep' : '',
                  liveInfo.cells.has(`${s}:${t}`) ? 'arp-live' : '',
                  on ? 'arp-on' : '',
                ].join(' ');
                return (
                  <button
                    key={s}
                    type="button"
                    data-step={s}
                    data-tone={t}
                    className={cls}
                    title={cellTitle(st, s, t)}
                    tabIndex={focusPos.s === s && focusPos.t === t ? 0 : -1}
                    aria-pressed={on}
                    aria-label={`step ${s + 1} tone ${t}: ${on ? 'on' : 'off'}`}
                    onPointerDown={(e) => { if (e.button === 0) cellDown(s, t); }}
                    onPointerEnter={() => cellEnter(s, t)}
                    onKeyDown={(e) => cellKeyDown(e, s, t)}
                  >
                    {on && (
                      <div
                        className={[
                          'arp-hit',
                          st.velocity === VELOCITY_KEY ? 'arp-key' : '',
                          st.gate === GATE_LEGATO ? 'arp-legato' : '',
                          !audible ? 'arp-muted' : '',
                          st.flam !== 0 ? (st.flam < 0 ? 'arp-flam-pre' : 'arp-flam-post') : '',
                        ].join(' ')}
                        style={{
                          width: `${gateWidthPct(st.gate)}%`,
                          opacity: velOpacity(st.velocity),
                          transform: `translateY(${pitchShiftPx(st.pitch)}px)`,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>

      {/* ---- selected step detail ---- */}
      <div className="arp-detail">
        <div className="arp-detail-head">
          <span className="arp-dstep">STEP {sel + 1}</span>
          <span className="arp-dstate">
            {isStepEmpty(step)
              ? 'rest — no tones selected'
              : isStepAudible(step)
                ? `${Array.from({ length: ARP_TONE_COUNT }, (_, t) => t).filter((t) => stepToneActive(step, t)).map((t) => `T${t}`).join(' ')} · velocity ${velocityLabel(step.velocity)}`
                : 'muted — gate is Off'}
            {sel >= len ? ' · beyond length' : ''}
            {live && (selectedNotes.length ? ` · now sounds ${selectedNotes.map(noteName).join(' ')}` : ' · no resolved sounding note with current input')}
          </span>
          <span className="arp-dactions">
            <button onClick={() => setClipboard({ ...step })} title="copy this step (works across patterns)">copy</button>
            <button disabled={!editable || !clipboard} onClick={() => clipboard && edit((d) => { d.steps[sel] = { ...clipboard }; })} title="paste the copied step here">paste</button>
            <button disabled={!editable || isStepEmpty(step)} onClick={() => setStep((st) => { st.toneMask = 0; })} title="clear every tone on this step">clear</button>
          </span>
        </div>
        <div className="arp-detailsection">tone switches in this step — the only per-row/per-cell choice; everything below is shared by the whole column</div>
        <div className="arp-tones">
          {Array.from({ length: ARP_TONE_COUNT }, (_, t) => (
            <button
              key={t}
              className={`arp-tonebtn ${stepToneActive(step, t) ? 'arp-on' : ''}`}
              disabled={!editable}
              title={rowTitle(t)}
              onClick={() => setStep((st) => { st.toneMask = maskFlip(st.toneMask, t); })}
            >
              T{t}
              <span className="arp-tbnote">{rowNoteLabel(t)}</span>
            </button>
          ))}
        </div>
        <div className="arp-detailsection">column parameters — one value per step, shared by every active tone in that step</div>
        <div className="arp-fields">
          {numInput('PITCH', step.pitch, PITCH_MIN, PITCH_MAX, '', (v) => setStep((st) => { st.pitch = v; }), (v) => `${v > 0 ? '+' : ''}${v} st`)}
          {numInput('GATE', step.gate, 0, GATE_LEGATO, '%', (v) => setStep((st) => { st.gate = v; }), gateLabel)}
          {numInput('VELOCITY', step.velocity, 1, VELOCITY_KEY, '', (v) => setStep((st) => { st.velocity = v; }), velocityLabel)}
          {numInput('FLAM', step.flam, FLAM_MIN, FLAM_MAX, '', (v) => setStep((st) => { st.flam = v; }), (v) => `${v > 0 ? '+' : ''}${v}`)}
        </div>
      </div>
    </div>
  );

  return focusMode ? (
    <FocusOverlay title={`arp pattern · ${patchName(patch)}`} onClose={() => setFocusMode(false)}>
      {viewerJsx}
    </FocusOverlay>
  ) : viewerJsx;
}

export { ArpPatternViewer };
