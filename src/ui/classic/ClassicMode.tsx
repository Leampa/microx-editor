/**
 * ClassicMode — the microX panel experience, transplanted into the browser.
 *
 * The LCD replica sits at the top and works like the real screen: a cursor (inverse
 * video) moves across the parameter fields of the current tab, PAGE-/PAGE+ walk the
 * ten PROG pages, the PAGE MENU replaces the screen content for direct navigation,
 * and the bottom tab row switches sub-pages. Below the bezel a hardware-style strip
 * carries the page keys and a VALUE-dial emulator (slider + INC/DEC + number input).
 *
 * Nothing here talks MIDI: every edit goes through PatchEditor (undo/redo included),
 * whose subscribers decide what reaches the synth. Fields without a TABLE-1 para id
 * (CATEGORY) and the dynamic effect parameters are still editable — like the rest of
 * the app, those edits live in the edit buffer image until a dump carries them over.
 */
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { PatchEditor } from '../../core/editor';
import type { ParamField } from '../../core/spec';
import { EFFECTS, FX_SLOTS, effectName, getEffect, paramMax, paramMin, readEffectParam, type EffectParam } from '../../core/effects';
import { patchName } from '../../core/model';
import { modSourceLabel } from '../modSources';
import LcdScreen, { LcdChevron, LcdPatchBand, LcdSeparator, type LcdTabItem } from './LcdScreen';
import {
  PROG_PAGES, groupsForTab, pageByIndex, programFields, tabById,
  type ClassicPage, type ClassicTab, type FxSlotId,
} from './pageMap';
import './classic.css';
import SystemView from './SystemView';
import { programAvailability } from '../../core/availability';
import type { Patch } from '../../core/model';
import type { Library } from '../../core/library';

// --- editable model --------------------------------------------------------------------------------

type Editable =
  | { kind: 'field'; key: string; field: ParamField }
  | { kind: 'fx'; key: string; slot: FxSlotId; param: EffectParam };

function fieldKey(f: ParamField): string {
  return `f:${f.section}|${f.id}`;
}

interface RenderEntry { ed: Editable; idx: number }
interface RenderGroup {
  label?: string;
  fxSlot?: FxSlotId;
  entries: RenderEntry[];
}

/**
 * Single pass over a tab's groups producing the render model AND the cursor list in
 * the same order — the inverse-video cursor index `idx` is assigned here, once.
 * Fx groups expand to the parameter list of the currently loaded effect (which is
 * why the model is rebuilt whenever the patch data changes).
 */
function buildModel(editor: PatchEditor, tab: ClassicTab): RenderGroup[] {
  const out: RenderGroup[] = [];
  let idx = 0;
  for (const { group, fields } of groupsForTab(tab)) {
    const entries: RenderEntry[] = [];
    if (group.fxSlot) {
      const { def } = readFx(editor, group.fxSlot);
      for (const p of def?.params ?? []) {
        entries.push({ ed: { kind: 'fx', key: `x:${group.fxSlot}:${p.sub}`, slot: group.fxSlot, param: p }, idx: idx++ });
      }
    }
    for (const f of fields) {
      // the Play pseudo-page only edits what it draws (category + tempo); the knob
      // chips there are display-only — the same parameters are editable in Ed-Arp/Ctrls
      if (tab.pseudo === 'program' && f.name !== 'CATEGORY' && f.name !== 'TEMPO') continue;
      entries.push({ ed: { kind: 'field', key: fieldKey(f), field: f }, idx: idx++ });
    }
    out.push({ label: group.label, fxSlot: group.fxSlot, entries });
  }
  return out;
}

const flatten = (model: RenderGroup[]): Editable[] => model.flatMap((g) => g.entries.map((e) => e.ed));

function readFx(editor: PatchEditor, slot: FxSlotId) {
  const typeByte = FX_SLOTS[slot].typeByte;
  const id = editor.data[typeByte]!;
  return { id, def: getEffect(id) };
}

function getValue(editor: PatchEditor, e: Editable): number {
  return e.kind === 'field' ? editor.getField(e.field) : readEffectParam(editor.data, FX_SLOTS[e.slot].base, e.param);
}

function setValue(editor: PatchEditor, e: Editable, v: number): void {
  try {
    if (e.kind === 'field') editor.setField(e.field, v, { coalesce: true });
    else editor.setEffectParam(e.slot, e.param, v, { coalesce: true });
  } catch {
    /* RangeError while typing intermediate digits — the hardware just ignores those too */
  }
}

// --- ranges, stepping, formatting -------------------------------------------------------------------

function isBoolEnum(f: ParamField): boolean {
  const ui = f.ui;
  if (ui.type !== 'enum' || ui.options.length !== 2) return false;
  const vals = ui.options.map((o) => o[0]).sort();
  return vals[0] === 0 && vals[1] === 1;
}

interface Range { min: number; max: number }

/** Raw-unit editing range of a numeric-ish editable (what the writer will accept). */
function rangeOf(e: Editable): Range | null {
  if (e.kind === 'fx') return { min: paramMin(e.param), max: paramMax(e.param) };
  const ui = e.field.ui;
  switch (ui.type) {
    case 'num': case 'note': return { min: ui.min, max: ui.max };
    case 'piecewise': return { min: ui.segments[0]![0]!, max: ui.segments.at(-1)![1]! };
    case 'raw': return { min: ui.min, max: ui.max };
    case 'effectType': return { min: 0, max: ui.max };
    default: return null; // enums step through their option list instead
  }
}

/** Highest value reachable by INC-stepping: numeric specials sit right after the top of the
 *  continuous range on the hardware (arp GATE 100 → 101 'Step'), so contiguous specials extend it. */
function stepCeiling(ui: Extract<ParamField['ui'], { type: 'num' }>): number {
  let ceiling = ui.max;
  const specials = (ui.specials ?? []).map((s) => s[0]).sort((a, b) => a - b);
  for (const s of specials) if (s === ceiling + 1) ceiling = s;
  return ceiling;
}

/** Next/previous legal value. Enums walk their (sorted) option list — the values can be sparse
 *  (BUS SELECT is 0,1,6,7,10,12). Numerics step by one inside their range. */
function stepValue(e: Editable, cur: number, dir: 1 | -1): number {
  if (e.kind === 'field' && e.field.ui.type === 'enum') {
    const vals = e.field.ui.options.map((o) => o[0]).sort((a, b) => a - b);
    const i = vals.indexOf(cur);
    const next = i === -1 ? (dir === 1 ? vals.find((v) => v > cur) : [...vals].reverse().find((v) => v < cur)) : vals[i + dir];
    return next ?? cur;
  }
  const r = rangeOf(e);
  if (!r) return cur;
  const ceiling = e.kind === 'field' && e.field.ui.type === 'num' ? stepCeiling(e.field.ui) : r.max;
  return Math.max(r.min, Math.min(ceiling, cur + dir));
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** microX notation: note 0 = C-1, note 127 = G9 (seen on the ScanZone page). */
const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

function signedText(v: number, signed: boolean): string {
  if (!signed) return String(v);
  return v >= 0 ? `+${v}` : String(v);
}

function padText(v: number, signed: boolean, max: number): string {
  const digits = max >= 1000 ? 4 : max >= 100 ? 3 : 2;
  const body = String(Math.abs(v)).padStart(digits, '0');
  if (!signed) return body;
  return `${v < 0 ? '-' : '+'}${body}`;
}

/** Display value of a piecewise field: per-segment linear steps, special labels first. */
function piecewiseText(ui: Extract<ParamField['ui'], { type: 'piecewise' }>, v: number): string {
  for (const [rv, label] of ui.special ?? []) if (rv === v) return label;
  for (const seg of ui.segments) {
    const [lo, hi, base, step] = seg as [number, number, number, number];
    if (v >= lo && v <= hi) {
      const d = base + (v - lo) * step;
      const integer = Number.isInteger(step) && Number.isInteger(base);
      const text = integer ? signedText(d, ui.signed === true) : `${d < 0 ? '-' : ui.signed ? '+' : ''}${Math.abs(d).toFixed(2)}`;
      return `${text}${ui.unit ?? ''}`;
    }
  }
  return String(v);
}

/** microX factory program categories (byte 110, 0-15) — extracted from the global block of a
 *  real microX backup; they are user-editable in global memory, so treat these as factory defaults. */
const CATEGORY_NAMES = [
  'Keyboard', 'Organ', 'Bell/Mallet', 'Strings', 'Vocal/Airy', 'Brass', 'Woodwind/Reed', 'Guitar/Plucked',
  'Bass', 'SlowSynth', 'FastSynth', 'LeadSynth', 'MotionSynth', 'SE', 'Hit/Arpg', 'Drums',
];

/** Value as the device would print it (approximately — scale/offset handling is a v1 approximation). */
function formatValue(e: Editable, v: number): string {
  if (e.kind === 'fx') return signedText(v, e.param.signed);
  if (e.field.name === 'CATEGORY' && e.field.section === 'COMMON PARAMETERS') {
    return `${v}:${CATEGORY_NAMES[v] ?? '—'}`;
  }
  if (e.field.name === 'SCALE KEY') return NOTE_NAMES[v % 12] ?? String(v); // device prints C..B
  const ui = e.field.ui;
  switch (ui.type) {
    case 'enum': return ui.options.find((o) => o[0] === v)?.[1] ?? `#${v}`;
    case 'effectType': return v === 0 ? 'Off' : effectName(v);
    case 'note': return noteName(v);
    case 'piecewise': return piecewiseText(ui, v);
    case 'raw': return String(v);
    case 'bitflags': return String(v);
    case 'num': {
      for (const [rv, label] of ui.specials ?? []) if (rv === v) return label;
      const scale = ui.scale ?? 1, offset = ui.offset ?? 0;
      if (scale !== 1 || offset !== 0) {
        const d = v * scale + offset;
        const text = Number.isInteger(d) ? signedText(d, ui.signed) : `${d < 0 ? '-' : ui.signed ? '+' : ''}${Math.abs(d).toFixed(1)}`;
        return `${text}${ui.unit ?? ''}`;
      }
      return `${padText(v, ui.signed, Math.max(Math.abs(ui.min), Math.abs(ui.max)))}${ui.unit ?? ''}`;
    }
  }
}

const ACRONYMS = new Set(['EG', 'LFO', 'LFO1', 'LFO2', 'AMS', 'JS', 'FX', 'IFX', 'MFX', 'OSC', 'OSC1', 'OSC2', 'MSB', 'KBD', 'MIDI', 'EQ', 'SW', 'DKIT', 'RIFF', 'VEL']);

/** 'PITCH SLOPE' → 'Pitch Slope'; keeps known acronyms intact — for the status-bar context. */
function prettyName(name: string): string {
  return name
    .replace(/A\.M\./g, 'AMS ')
    .split(' ')
    .map((word) => {
      const core = word.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (ACRONYMS.has(core)) return word.replace(/[a-zA-Z0-9]+/, core);
      if (word.length <= 1) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editableName(e: Editable): string {
  return e.kind === 'field' ? prettyName(e.field.name) : e.param.name;
}

// --- ClassicFieldControl: one parameter row inside the LCD -------------------------------------------

interface FieldControlProps {
  editor: PatchEditor;
  editable: Editable;
  cursor: boolean;
  onSelect: () => void;
}

/**
 * One LCD-style parameter row: `NAME: value` with the inverse-video cursor.
 * Booleans render as a native checkbox, other enums as a small native select — the
 * hardware would make you INC/DEC through them, but the web can afford the shortcut
 * (cursor + dial still work for everything, exactly like the panel).
 */
function ClassicFieldControl({ editor, editable, cursor, onSelect }: FieldControlProps) {
  const v = getValue(editor, editable);
  const text = formatValue(editable, v);
  const name = editableName(editable);
  const cls = `classic-field selectable${cursor ? ' cursor' : ''}`;

  if (editable.kind === 'field' && isBoolEnum(editable.field)) {
    return (
      <label className={`${cls} classic-check`} onClick={onSelect} title={editable.key}>
        <input
          type="checkbox"
          checked={v !== 0}
          onChange={(ev) => { setValue(editor, editable, ev.target.checked ? 1 : 0); }}
          onFocus={onSelect}
        />
        <span className="classic-flabel">{name}</span>
      </label>
    );
  }

  if (editable.kind === 'field' && editable.field.ui.type === 'enum') {
    const ui = editable.field.ui as Extract<ParamField['ui'], { type: 'enum' }>;
    return (
      <span className={cls} onClick={onSelect} title={editable.key}>
        <span className="classic-flabel">{name}:</span>
        <select
          value={v}
          onChange={(ev) => setValue(editor, editable, Number(ev.target.value))}
          onFocus={onSelect}
          aria-label={name}
        >
          {ui.options.map(([val, label]) => <option key={val} value={val}>{modSourceLabel(label)}</option>)}
        </select>
      </span>
    );
  }

  if (editable.kind === 'field' && editable.field.ui.type === 'effectType') {
    return (
      <span className={cls} onClick={onSelect} title={editable.key}>
        <span className="classic-flabel">{name}:</span>
        <select
          value={v}
          onChange={(ev) => setValue(editor, editable, Number(ev.target.value))}
          onFocus={onSelect}
          aria-label={name}
        >
          <option value={0}>Off</option>
          {Object.entries(EFFECTS).map(([id, fx]) => <option key={id} value={id}>{fx.name}</option>)}
        </select>
      </span>
    );
  }

  return (
    <span className={cls} onClick={onSelect} title={editable.key}>
      <span className="classic-flabel">{name}:</span>
      <span className="classic-fvalue">{text}</span>
    </span>
  );
}

// --- pseudo-page renderers (PROG 0) --------------------------------------------------------------------

/** Find one spec field by section+name; undefined when the spec shifts under us — callers degrade. */
function specField(section: string, name: string): ParamField | undefined {
  return programFields().find((f) => f.section === section && f.name === name);
}

const KNOB_FIELDS = ['KNOB 1 ASSIGN TYPE', 'KNOB 2 ASSIGN', 'KNOB 3 ASSIGN', 'KNOB 4 ASSIGN'] as const;

function knobShort(label: string): string {
  // enum labels look like 'Knob Mod.1:CC#17' or 'Master Volume' — the device prints the short part
  return label.split(':')[0] ?? label;
}

function PseudoProgram({ editor, patchLabel, group, cursor, onSelect }: {
  editor: PatchEditor;
  patchLabel?: string;
  group: RenderGroup[];
  cursor: number;
  onSelect: (idx: number) => void;
}) {
  const name = patchName(editor.patch);
  const bank = patchLabel && patchLabel.length > 1 ? patchLabel.charAt(0) : undefined;
  const slotNo = patchLabel && patchLabel.length > 1 ? patchLabel.slice(1) : undefined;
  const rt = specField('COMMON PARAMETERS', 'REALTIME CONTROLS');
  const rtLetter = rt && editor.getField(rt) === 0 ? 'A' : 'B';

  return (
    <>
      <div className="classic-field" style={{ paddingLeft: 0 }}>
        <strong>Bank {bank ?? '–'}</strong>
      </div>
      <LcdPatchBand bank={bank}>
        {slotNo ? `${slotNo}: ${name}` : name}
      </LcdPatchBand>
      {group.map((g, gi) => (
        <div className="classic-fields" key={gi} style={{ paddingLeft: 0 }}>
          {g.entries.map(({ ed, idx }) => (
            <ClassicFieldControl key={ed.key} editor={editor} editable={ed} cursor={cursor === idx} onSelect={() => onSelect(idx)} />
          ))}
        </div>
      ))}
      <div style={{ display: 'flex', gap: '0.3em', justifyContent: 'flex-end', alignItems: 'flex-end', marginTop: '3px', flexWrap: 'wrap' }}>
        {KNOB_FIELDS.map((fieldName, i) => {
          const f = specField('COMMON PARAMETERS', fieldName);
          const v = f ? editor.getField(f) : 0;
          const ui = f?.ui as { type: string; options?: [number, string][] } | undefined;
          const opt = ui?.options?.find((o) => o[0] === v)?.[1] ?? 'Off';
          return (
            <span key={fieldName} style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'center' }}>
              <LcdChevron>{`Knob ${i + 1}-${rtLetter}`}</LcdChevron>
              <LcdChevron dotted>{knobShort(opt)}</LcdChevron>
            </span>
          );
        })}
      </div>
    </>
  );
}

const PEDIT_SLIDERS = ['Octave', 'Stretch', 'OSC Bal', 'Level', 'Attack', 'Decay', 'IFX Bal', 'MFX Bal'];

function PseudoPEdit({ note }: { note?: string }) {
  return (
    <>
      <LcdSeparator title="Performance Editor" />
      <div className="classic-perfsliders">
        {PEDIT_SLIDERS.map((label) => (
          <div key={label} className="classic-perfslider">
            <div className="classic-perftrack">
              <div className="classic-perfthumb">+00</div>
            </div>
            <div className="classic-perflabel">{label}</div>
          </div>
        ))}
      </div>
      <div className="classic-inventory"><span className="classic-note">{note}</span></div>
    </>
  );
}

function PseudoExtCtrl({ note }: { note?: string }) {
  return (
    <>
      <div className="classic-field" style={{ paddingLeft: 0 }}>Ext.Control: <span className="classic-fvalue">--: --------</span></div>
      {['A', 'B', 'C'].map((r) => (
        <div key={r} className="classic-field" style={{ paddingLeft: 0, gap: '1em' }}>
          <strong>{r}</strong>
          {[0, 1, 2, 3].map((c) => <span key={c} className="classic-readonly-note">Gch:CC#---</span>)}
        </div>
      ))}
      <div className="classic-inventory"><span className="classic-note">{note}</span></div>
    </>
  );
}

function PseudoInventory({ note }: { note?: string }) {
  return <div className="classic-inventory"><span className="classic-note">{note ?? 'This panel function is not part of the program data.'}</span></div>;
}

// --- the PAGE MENU (replaces the LCD content, like on the hardware) --------------------------------------

function PageMenu({ current, onPick, ghostedPages }: { current: number; onPick: (index: number) => void; ghostedPages?: ReadonlySet<string> }) {
  // hardware layout: row 1 is [Play] alone, rows 2-4 fill three columns in page order
  const cells: ReactNode[] = [];
  PROG_PAGES.forEach((page, i) => {
    cells.push(
      <button
        key={page.id}
        type="button"
        className={`classic-menu-item${i === current ? ' active' : ''}${ghostedPages?.has(page.id) ? ' ghosted' : ''}`}
        onClick={() => onPick(i)}
      >
        {page.menuLabel}
      </button>,
    );
    if (i === 0) cells.push(<span key="spacer-a" />, <span key="spacer-b" />);
  });
  return (
    <>
      <div className="classic-menu-title">Program ◆PAGE MENU◆</div>
      <div className="classic-menu-grid">{cells}</div>
      <div style={{ textAlign: 'center', opacity: 0.75, fontWeight: 400, fontSize: '0.85em' }}>
        PAGE+ / PAGE− walk the pages · ESC or MENU closes
      </div>
    </>
  );
}

// --- the mode itself -----------------------------------------------------------------------------------

export interface ClassicModeProps {
  editor: PatchEditor;
  /** slot-style label when the patch came from the library ('A000') — feeds the bank letter + number */
  patchLabel?: string;
  /** re-read the synth edit buffer (same action as the modern editor's refresh button) */
  onRefresh?: () => void;
  density?: 'compact' | 'expanded';
  /** optional deep-link: start on a specific page/tab instead of 0:Play/Program */
  initialPageIndex?: number;
  initialTabId?: string;
  /** decoded GLOBAL dump for the GLOBAL system view (view-only) */
  globalPatch?: Patch | null;
  /** multi shown in the MULTI system view (library multi or live mirror) */
  multiPatch?: Patch | null;
  /** library for resolving multi-track program names */
  library?: Library | null;
}

export default function ClassicMode({ editor, patchLabel, onRefresh, density: initialDensity = 'expanded', initialPageIndex = 0, initialTabId, globalPatch = null, multiPatch = null, library = null }: ClassicModeProps) {
  const [rev, setRev] = useState(0);
  useEffect(() => editor.subscribe(() => setRev((x) => x + 1)), [editor]);

  const [pageIndex, setPageIndex] = useState(initialPageIndex);
  const [tabMemory, setTabMemory] = useState<Record<string, string>>(() => {
    const page = pageByIndex(initialPageIndex);
    return initialTabId && page.tabs.some((t) => t.id === initialTabId) ? { [page.id]: initialTabId } : {};
  });
  const [cursor, setCursor] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [density, setDensity] = useState<'compact' | 'expanded'>(initialDensity);
  const [systemView, setSystemView] = useState<null | 'global' | 'multi'>(null);

  const page: ClassicPage = pageByIndex(pageIndex);
  const tab = tabById(page, tabMemory[page.id]);
  // hardware-ghosting mirror: in Single the OSC2 chain is unused; in Drums the panel
  // ghosts Filter 2 only (video evidence B051 + STANDARD KIT drums capture)
  const chainAvail = programAvailability(editor.data);
  const osc2Used = chainAvail.osc2;
  /** tabs whose groups only cover OSCILLATOR 2 sections — ghosted in Single like the panel does */
  const tabIsOsc2Only = (t: ClassicTab): boolean => {
    const sections = (t.groups ?? []).flatMap((g) => (g.rules ?? []).map((r) => r.section));
    return sections.length > 0 && sections.every((sec) => sec.startsWith('OSCILLATOR 2'));
  };
  const filter2Page = page.menuLabel === 'Filter2';
  const ghostedHere = (!chainAvail.filter2 && filter2Page) || (!osc2Used && tabIsOsc2Only(tab));

  // the render model depends on patch data (an effect-type switch swaps the fx parameter list)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const model = useMemo(() => buildModel(editor, tab), [editor, tab, rev]);
  const editables = useMemo(() => flatten(model), [model]);
  const clampedCursor = editables.length === 0 ? 0 : Math.min(cursor, editables.length - 1);
  const current: Editable | undefined = editables[clampedCursor];

  const gotoPage = (i: number) => {
    setPageIndex(((i % PROG_PAGES.length) + PROG_PAGES.length) % PROG_PAGES.length);
    setCursor(0);
    setMenuOpen(false);
  };
  const stepPage = (dir: 1 | -1) => gotoPage(pageIndex + dir);

  const gotoTab = (t: ClassicTab) => {
    setTabMemory((m) => ({ ...m, [page.id]: t.id }));
    setCursor(0);
  };

  const nudge = (dir: 1 | -1) => {
    if (!current) return;
    setValue(editor, current, stepValue(current, getValue(editor, current), dir));
  };

  const onKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    const tag = (ev.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return; // native editing wins
    switch (ev.key) {
      case 'ArrowDown': setCursor((c) => Math.min(editables.length - 1, c + 1)); ev.preventDefault(); break;
      case 'ArrowUp': setCursor((c) => Math.max(0, c - 1)); ev.preventDefault(); break;
      case 'ArrowRight': case '+': case '=': nudge(1); ev.preventDefault(); break;
      case 'ArrowLeft': case '-': case '_': nudge(-1); ev.preventDefault(); break;
      case 'PageDown': stepPage(1); ev.preventDefault(); break;
      case 'PageUp': stepPage(-1); ev.preventDefault(); break;
      case 'Escape': setMenuOpen(false); break;
      case 'm': case 'M': setMenuOpen((o) => !o); ev.preventDefault(); break;
      case ' ': case 'Enter': {
        if (tag === 'BUTTON') break;
        if (current?.kind === 'field' && isBoolEnum(current.field)) {
          setValue(editor, current, getValue(editor, current) === 0 ? 1 : 0);
          ev.preventDefault();
        }
        break;
      }
    }
  };

  // --- LCD content assembly ---

  const tempoField = specField('ARPEGGIATOR PARAMETERS', 'TEMPO');
  const tempo = tempoField ? editor.getField(tempoField) : 40;

  const tabs: LcdTabItem[] = page.tabs.map((t) => ({
    label: t.label,
    active: t.id === tab.id,
    right: t.right,
    onSelect: () => gotoTab(t),
    title: t.title,
  }));

  let body: ReactNode;
  if (menuOpen) {
    body = <PageMenu current={pageIndex} onPick={gotoPage} ghostedPages={chainAvail.filter2 ? undefined : new Set(PROG_PAGES.filter((pp) => pp.menuLabel === 'Filter2').map((pp) => pp.id))} />;
  } else if (tab.pseudo === 'program') {
    body = <PseudoProgram editor={editor} patchLabel={patchLabel} group={model} cursor={clampedCursor} onSelect={setCursor} />;
  } else if (tab.pseudo === 'pedit') {
    body = <PseudoPEdit note={tab.note} />;
  } else if (tab.pseudo === 'extctrl') {
    body = <PseudoExtCtrl note={tab.note} />;
  } else if (tab.pseudo === 'audition' || tab.pseudo === 'inventory') {
    body = <PseudoInventory note={tab.note} />;
  } else {
    const notice = ghostedHere ? (
      <div className="classic-inventory classic-ghost-note">
        <span className="classic-note">not used — Oscillator Mode is Single (OSC 2 is not used); switch OSCILLATOR MODE to Double on Ed-Basic</span>
      </div>
    ) : null;
    body = <>
      {notice}
      <div className={ghostedHere ? 'classic-ghosted' : undefined} aria-disabled={ghostedHere || undefined}>
      {model.map((g, gi) => {
      if (g.entries.length === 0) {
        if (!g.fxSlot) return null;
        const { id } = readFx(editor, g.fxSlot);
        return (
          <div className="classic-group" key={`fx-empty-${gi}`}>
            {g.label && <div className="classic-group-head"><span className="classic-group-label">{g.label}</span></div>}
            <div className="classic-inventory">
              <span className="classic-note">
                {id === 0 ? 'No effect in this slot — choose a type on the Setup tab.' : `Effect ${id} has no parameter table in effects.json.`}
              </span>
            </div>
          </div>
        );
      }
      return (
        <div className="classic-group" key={`g-${gi}`}>
          {g.label && (
            <div className="classic-group-head">
              <span className="classic-group-label">
                {g.fxSlot ? `${g.label}: ${readFx(editor, g.fxSlot).def?.name ?? '—'}` : g.label}
              </span>
            </div>
          )}
          <div className="classic-fields">
            {g.entries.map(({ ed, idx }) => (
              <ClassicFieldControl key={ed.key} editor={editor} editable={ed} cursor={clampedCursor === idx} onSelect={() => setCursor(idx)} />
            ))}
          </div>
        </div>
      );
    })}
      </div>
    </>;
  }

  const contextName = current && !menuOpen ? editableName(current) : undefined;

  // --- VALUE-dial emulator ---

  const range = current ? rangeOf(current) : null;
  const curValue = current ? getValue(editor, current) : 0;
  const isEnum = current?.kind === 'field' && current.field.ui.type === 'enum';

  if (systemView) {
    return (
      <div className="classic-mode" onKeyDown={onKeyDown} tabIndex={0} style={{ outline: 'none' }}>
        <SystemView system={systemView} globalPatch={globalPatch} multi={multiPatch} library={library} onExit={() => setSystemView(null)} />
        <div className="classic-keyhelp">view-only system view · EXIT or PROG returns to the program pages</div>
      </div>
    );
  }

  return (
    <div className="classic-mode" onKeyDown={onKeyDown} tabIndex={0} style={{ outline: 'none' }}>
      <LcdScreen
        statusLeft={menuOpen ? `PROG ${page.index}:MENU` : `PROG ${page.index}:${page.label}`}
        statusTitle={menuOpen ? 'Program' : tab.title}
        statusContext={menuOpen ? ':PAGE MENU' : contextName ? `:${contextName}` : ''}
        statusRight={<>♩={tempo}</>}
        tabs={menuOpen ? undefined : tabs}
        density={density}
      >
        {body}
      </LcdScreen>

      <div className="classic-panel">
        <div className="classic-nav-cluster" role="group" aria-label="microX panel navigation cluster">
          <button type="button" className="classic-corner-btn classic-corner-pageup" onClick={() => stepPage(-1)} title="previous page (PageUp)">
            <span className="classic-corner-label">PAGE−</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn classic-corner-pagedown" onClick={() => stepPage(1)} title="next page (PageDown)">
            <span className="classic-corner-label">PAGE+</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <div className="classic-clickpoint">
            <button type="button" className="classic-cp-btn classic-cp-up" aria-label="cursor up" title="cursor up (ArrowUp)"
              onClick={() => setCursor((c) => Math.max(0, c - 1))}>▲</button>
            <button type="button" className="classic-cp-btn classic-cp-left" aria-label="decrement value" title="decrement (ArrowLeft)"
              onClick={() => nudge(-1)}>◀</button>
            <button type="button" className="classic-cp-btn classic-cp-center" aria-label="press" title="press (Enter) — toggle boolean fields"
              onClick={() => {
                if (current?.kind === 'field' && isBoolEnum(current.field)) {
                  setValue(editor, current, getValue(editor, current) === 0 ? 1 : 0);
                }
              }}>●</button>
            <button type="button" className="classic-cp-btn classic-cp-right" aria-label="increment value" title="increment (ArrowRight)"
              onClick={() => nudge(1)}>▶</button>
            <button type="button" className="classic-cp-btn classic-cp-down" aria-label="cursor down" title="cursor down (ArrowDown)"
              onClick={() => setCursor((c) => Math.min(editables.length - 1, c + 1))}>▼</button>
          </div>
          <button type="button" className="classic-corner-btn classic-corner-exit" onClick={() => setMenuOpen(false)} title="EXIT/CANCEL (Escape) — close the page menu">
            <span className="classic-corner-label">EXIT/CANCEL</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className={`classic-corner-btn classic-corner-menu${menuOpen ? ' active' : ''}`} onClick={() => setMenuOpen((o) => !o)} title="MENU/OK (M) — page menu">
            <span className="classic-corner-label">MENU/OK</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn classic-mode-prog active" title="PROG mode (active)" disabled>
            <span className="classic-corner-label">PROG</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn" onClick={() => setSystemView('global')} title="GLOBAL — global settings (view-only)">
            <span className="classic-corner-label">GLOBAL</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <button type="button" className="classic-corner-btn" onClick={() => setSystemView('multi')} title="MULTI — multi mode view (view-only)">
            <span className="classic-corner-label">MULTI</span>
            <span className="classic-corner-pill" aria-hidden="true" />
          </button>
          <span className="classic-pagelabel">{page.index}: {page.label} · {tab.label}</span>
        </div>

        <div className="classic-dial" aria-label="value dial">
          {current ? (
            <>
              <span className="classic-dial-name classic-dial-param" title={editableName(current)}>{editableName(current)}</span>
              <button type="button" className="classic-stepbtn" onClick={() => nudge(-1)} title="decrement (ArrowLeft)">−</button>
              {isEnum && current.kind === 'field' && current.field.ui.type === 'enum' ? (
                <select
                  value={curValue}
                  onChange={(ev) => setValue(editor, current, Number(ev.target.value))}
                  aria-label="value"
                >
                  {current.field.ui.options.map(([val, label]) => (
                    <option key={val} value={val}>{modSourceLabel(label)}</option>
                  ))}
                </select>
              ) : range ? (
                <>
                  <input
                    type="range"
                    min={range.min}
                    max={range.max}
                    value={Math.max(range.min, Math.min(range.max, curValue))}
                    onChange={(ev) => setValue(editor, current, Number(ev.target.value))}
                    aria-label="value slider"
                  />
                  <input
                    type="number"
                    min={range.min}
                    max={range.max}
                    value={curValue}
                    onChange={(ev) => setValue(editor, current, Number(ev.target.value))}
                    aria-label="value number"
                  />
                </>
              ) : null}
              <button type="button" className="classic-stepbtn" onClick={() => nudge(1)} title="increment (ArrowRight)">+</button>
              <span className="classic-dial-name classic-dial-readout" style={{ minWidth: '4em', textAlign: 'right' }}>{formatValue(current, curValue)}</span>
            </>
          ) : (
            <span className="classic-dial-name">no editable parameters on this page</span>
          )}
        </div>

        <div className="classic-panel-tools">
          {onRefresh && <button type="button" className="classic-navbtn" onClick={onRefresh} title="re-read the synth edit buffer">↻</button>}
          <button
            type="button"
            className="classic-navbtn"
            onClick={() => setDensity((d) => (d === 'expanded' ? 'compact' : 'expanded'))}
            title="toggle LCD density"
          >
            {density === 'expanded' ? 'aA' : 'Aa'}
          </button>
        </div>
      </div>
      <div className="classic-keyhelp">
        keys: ↑↓ cursor · ←→ / ± value · PgUp/PgDn page · M menu · space toggles checkboxes
      </div>
    </div>
  );
}
