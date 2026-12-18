/** Librarian: browse/search every object in a backup, open patches or inspect arp patterns. */
import { useMemo, useRef, useState } from 'react';
import { slotLabelOf, type Library } from '../core/library';
import { patchName, type Patch } from '../core/model';
import { readFavorites, toggleFavorite, type FavoriteEntry } from './shell/profile';
import type { BackupStepProgress } from '../midi/session';

export interface LibraryReadState {
  status: 'idle' | 'running' | 'error';
  busy: boolean;
  error: string;
  steps: BackupStepProgress[];
  onStart?: () => void;
  onCancel?: () => void;
}

interface Props {
  library: Library | null;
  loading?: boolean;
  error?: string;
  warning?: string;
  demoMode?: boolean;
  onLoadFile: (file: File) => void;
  onOpenInEditor: (p: Patch) => void;
  onOpenArp?: (p: Patch) => void;
  onSendToSynth?: (p: Patch) => void;
  connected: boolean;
  read?: LibraryReadState;
}

const KIND_ORDER = ['program', 'combination', 'multi', 'drumkit', 'arpPattern', 'extControl', 'global'];
const KIND_LABELS: Record<string, string> = {
  program: 'Programs',
  combination: 'Combinations',
  multi: 'Multis',
  drumkit: 'Drum kits',
  arpPattern: 'Arp patterns',
  extControl: 'Ext. control',
  global: 'Global',
};

const READ_STATE_ICON: Record<BackupStepProgress['state'], string> = {
  waiting: '…',
  receiving: '…',
  done: '✓',
  partial: '⚠',
  failed: '✗',
};

interface CategoryInfo { full: string; short: string }

/*
 * Factory category order, validated against captures/microx-backup-web.syx:
 * global bytes 328..583 decode to these 16 program names, and program A000
 * "Kombat" has byte 110 = 12 (MotionSynth). The video's picker grid is not
 * row-major: its columns are 0-3 / 4-7 / 8-11 / 12-15, which is why Moti is
 * the 4th cell while category 12 is MotionSynth.
 */
const PROGRAM_CATEGORIES: CategoryInfo[] = [
  { full: 'Keyboard', short: 'Keyb' },
  { full: 'Organ', short: 'Orga' },
  { full: 'Bell/Mallet', short: 'Bell/' },
  { full: 'Strings', short: 'Strin' },
  { full: 'Vocal/Airy', short: 'Voca' },
  { full: 'Brass', short: 'Bras' },
  { full: 'Woodwind/Reed', short: 'Wood' },
  { full: 'Guitar/Plucked', short: 'Guita' },
  { full: 'Bass', short: 'Bass' },
  { full: 'SlowSynth', short: 'Slow' },
  { full: 'FastSynth', short: 'Fast' },
  { full: 'LeadSynth', short: 'Lead' },
  { full: 'MotionSynth', short: 'Moti' },
  { full: 'SE', short: 'SE' },
  { full: 'Hit/Arpg', short: 'Hit/A' },
  { full: 'Drums', short: 'Drum' },
];

/* Combination names are likewise stored in global bytes 584..839; byte 118 low nibble. */
const COMBINATION_CATEGORIES: CategoryInfo[] = [
  { full: 'Keyboard', short: 'Keyb' },
  { full: 'Organ', short: 'Orga' },
  { full: 'Bell/Mallet/Perc', short: 'Bell' },
  { full: 'Strings', short: 'Strin' },
  { full: 'BrassReed', short: 'Brass' },
  { full: 'Orchestral', short: 'Orch' },
  { full: 'World', short: 'World' },
  { full: 'Guitar/Plucked', short: 'Guita' },
  { full: 'Pads', short: 'Pads' },
  { full: 'Motion Synth', short: 'Moti' },
  { full: 'Synth', short: 'Synth' },
  { full: 'LeadSplits', short: 'Lead' },
  { full: 'BassSplits', short: 'Bass' },
  { full: 'Complex & SE', short: 'Cplx' },
  { full: 'User', short: 'User' },
  { full: 'Ds/Hits', short: 'Hits' },
];

function categoryIndex(p: Patch): number | null {
  if (p.kind === 'program') return (p.data[110] ?? 0) & 0x0f;
  if (p.kind === 'combination') return (p.data[118] ?? 0) & 0x0f;
  return null;
}

/** Read user/category names embedded in a backup's global dump when present. */
function backupCategoryNames(library: Library | null, kind: 'program' | 'combination'): string[] | null {
  const global = library?.patches.find((p) => p.kind === 'global');
  if (!global) return null;
  const offset = kind === 'program' ? 328 : 584;
  if (global.data.length < offset + 16 * 16) return null;
  const names = Array.from({ length: 16 }, (_, i) =>
    String.fromCharCode(...global.data.slice(offset + i * 16, offset + (i + 1) * 16))
      .replace(/[^\x20-\x7e]/g, ' ')
      .trimEnd(),
  );
  return names.some((n) => n.length > 0) ? names : null;
}

function ReadSteps({ steps }: { steps: BackupStepProgress[] }) {
  return (
    <ol className="lib-readsteps">
      {steps.map((s, i) => (
        <li key={`${s.step}-${i}`} className={`lib-readstep lib-readstep-${s.state}`}>
          <span className="lib-readstep-icon" aria-hidden="true">{READ_STATE_ICON[s.state]}</span>
          <span className="lib-readstep-name">{s.step}</span>
          {s.state === 'done' && <span className="dim">{s.objects} objects</span>}
          {(s.state === 'partial' || s.state === 'failed') && <span>{s.error}</span>}
        </li>
      ))}
    </ol>
  );
}

export default function Librarian({ library, loading, error, warning, demoMode = false, onLoadFile, onOpenInEditor, onOpenArp, onSendToSynth, connected, read }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState('program');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [bankFilter, setBankFilter] = useState('all');
  const [favorites, setFavorites] = useState<FavoriteEntry[]>(() => readFavorites());
  const favKeys = useMemo(() => new Set(favorites.map((f) => f.key)), [favorites]);
  const favKeyOf = (p: Patch) => `${p.kind}:${slotLabelOf(p)}`;
  const onToggleFav = (p: Patch) => setFavorites(toggleFavorite({ key: favKeyOf(p), name: patchName(p) }));

  const categories = useMemo(() => {
    if (kind !== 'program' && kind !== 'combination') return [];
    const defaults = kind === 'program' ? PROGRAM_CATEGORIES : COMBINATION_CATEGORIES;
    const backupNames = backupCategoryNames(library, kind);
    return defaults.map((cat, i) => ({ ...cat, full: backupNames?.[i] || cat.full }));
  }, [library, kind]);

  const banks = useMemo(() => {
    if (!library || (kind !== 'program' && kind !== 'combination')) return [];
    const count = library.counts[kind] ?? 0;
    return Array.from({ length: Math.ceil(count / 128) }, (_, i) => String.fromCharCode(65 + i));
  }, [library, kind]);

  const shown = useMemo(() => {
    if (!library) return [];
    const q = query.trim().toLowerCase();
    return library.patches.filter((p) => {
      if (kind === 'favorites') {
        if (!favKeys.has(favKeyOf(p))) return false;
      } else if (p.kind !== kind) return false;
      const ci = categoryIndex(p);
      if (categoryFilter !== 'all' && ci !== Number(categoryFilter)) return false;
      if (bankFilter !== 'all' && Math.floor((p.index ?? 0) / 128) !== Number(bankFilter)) return false;
      if (!q) return true;
      const cat = ci == null ? undefined : categories[ci];
      const haystack = `${patchName(p)} ${cat?.full ?? ''} ${cat?.short ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [library, kind, query, categoryFilter, bankFilter, categories, favKeys]);

  if (!library) {
    const readSteps = (read?.steps ?? []).filter((s): s is BackupStepProgress => !!s);
    const readRunning = read?.status === 'running';
    const readFailed = read?.status === 'error';
    const totalSteps = readSteps[0]?.totalSteps ?? 7;
    const finishedSteps = readSteps.filter((s) => s.state === 'done' || s.state === 'partial' || s.state === 'failed').length;
    const activeStep = [...readSteps].reverse().find((s) => s.state === 'waiting' || s.state === 'receiving');
    const canRead = connected && !!read?.onStart && !read?.busy && !loading;
    const meterPct = Math.min(100, Math.round((finishedSteps / totalSteps) * 100));

    return (
      <div className="lib-empty lib-wizard">
        <div className="lib-wizard-head">
          <span className="lib-wizard-kicker">librarian setup</span>
          <strong>{loading ? 'Preparing the offline librarian…' : 'No backup loaded yet'}</strong>
          <p className="dim">
            The librarian needs one full memory snapshot before it can show your sounds.
            Choose a source once — nothing leaves this browser.
          </p>
        </div>
        {!loading && (
          <>
            <ol className="lib-wizard-steps" aria-label="Librarian setup steps">
              <li className={`lib-wizard-step${readRunning ? ' is-done' : ' is-active'}`}>
                <span className="lib-wizard-num" aria-hidden="true">1</span>
                <div className="lib-wizard-copy">
                  <strong>Get a backup</strong>
                  <p className="dim">
                    Read the connected synth&apos;s memory, or load an existing <code>.syx</code> backup file.
                  </p>
                  <div className="lib-wizard-actions">
                    <button
                      type="button"
                      className="lib-wizard-primary"
                      disabled={!canRead}
                      title={connected ? 'Capture every bank with read-only bulk SysEx requests' : 'Connect the synth to enable direct reading'}
                      onClick={read?.onStart}
                    >
                      {readRunning ? 'Reading…' : 'Read from synth'}
                    </button>
                    <button type="button" className="lib-wizard-secondary" disabled={read?.busy} onClick={() => fileRef.current?.click()}>
                      Load .syx file
                    </button>
                  </div>
                  <p className="dim lib-wizard-hint">
                    {connected
                      ? 'Direct reading is read-only — no writes and no panel mode changes.'
                      : 'Direct reading unlocks once the synth is connected above — a backup file works either way.'}
                  </p>
                  {read?.busy && !readRunning && (
                    <p className="dim lib-wizard-hint">A backup is already running outside the librarian — wait for it to finish before starting another read.</p>
                  )}
                </div>
              </li>
              <li className={`lib-wizard-step${readRunning ? ' is-active' : readFailed ? ' has-error' : ''}`}>
                <span className="lib-wizard-num" aria-hidden="true">2</span>
                <div className="lib-wizard-copy">
                  <strong>Browse the library</strong>
                  <p className="dim">
                    Programs, combinations, multis, drum kits, arp patterns and ext.control setups appear here as soon as the backup lands.
                  </p>
                  {readRunning && (
                    <div className="lib-readstatus" role="status" aria-live="polite">
                      <div className="lib-readstatus-top">
                        <span>{activeStep ? `${activeStep.step}…` : 'Starting bulk read…'}</span>
                        <span>{finishedSteps}/{totalSteps} sections</span>
                      </div>
                      <div className="lib-readmeter" aria-hidden="true"><span style={{ width: `${meterPct}%` }} /></div>
                      <p className="dim">Bulk reads can take a few minutes. Nothing is written and the panel mode is left alone.</p>
                      {readSteps.length > 0 && <ReadSteps steps={readSteps} />}
                      {read?.onCancel && <button type="button" className="lib-readcancel" onClick={read.onCancel}>Cancel read</button>}
                    </div>
                  )}
                  {readFailed && (
                    <div className="lib-readstatus is-error" role="alert">
                      <strong>The synth read did not finish</strong>
                      <p>
                        {read?.error ? `${read.error}. ` : ''}
                        Retry <b>Read from synth</b> or load a <code>.syx</code> file instead.
                      </p>
                      {readSteps.length > 0 && <ReadSteps steps={readSteps} />}
                    </div>
                  )}
                </div>
              </li>
            </ol>
            <input
              ref={fileRef}
              type="file"
              accept=".syx,.sysex"
              className="mx-sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadFile(f);
                e.target.value = '';
              }}
            />
          </>
        )}
        {error && <p className="err lib-wizard-error">{error}</p>}
        {warning && <p className="dim">{warning}</p>}
      </div>
    );
  }

  return (
    <div className="librarian">
      <nav className="minitabs">
        {KIND_ORDER.filter((k) => library.counts[k]).map((k) => (
          <button type="button" key={k} className={k === kind ? 'active' : ''} onClick={() => { setKind(k); setCategoryFilter('all'); setBankFilter('all'); }}>
            {KIND_LABELS[k] ?? k} <span className="dim">{library.counts[k]}</span>
          </button>
        ))}
        {!demoMode && (
          <button type="button" className={kind === 'favorites' ? 'active lib-favtab' : 'lib-favtab'} onClick={() => { setKind('favorites'); setCategoryFilter('all'); setBankFilter('all'); }} title="your marked patches — stored in this browser; export a profile from Settings → Backup so a cache clear never loses them">
            favorites <span className="dim">{favorites.length}</span>
          </button>
        )}
      </nav>
      <div className="lib-toolbar">
        <input placeholder="search name or category…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="dim fileload">load .syx<input type="file" accept=".syx,.sysex" className="mx-sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) onLoadFile(f); e.target.value = ''; }} /></label>
      </div>
      {warning && <p className="dim">{warning}</p>}
      {(kind === 'program' || kind === 'combination') && (
        <div className="lib-categorybar">
          <label>
            category
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="all">All categories</option>
              {categories.map((cat, i) => <option key={i} value={String(i)}>{i}: {cat.full}</option>)}
            </select>
          </label>
          {banks.length > 1 && (
            <label>
              bank
              <select value={bankFilter} onChange={(e) => setBankFilter(e.target.value)}>
                <option value="all">All banks</option>
                {banks.map((b, i) => <option key={b} value={String(i)}>{b}</option>)}
              </select>
            </label>
          )}
          {(categoryFilter !== 'all' || bankFilter !== 'all') && <span className="dim lib-catcount">{shown.length} match{shown.length === 1 ? '' : 'es'}</span>}
        </div>
      )}
      <div className="patchlist">
        {shown.slice(0, 400).map((p, i) => {
          const ci = categoryIndex(p);
          const cat = ci == null ? undefined : categories[ci];
          return (
            <div className={`patchrow${demoMode ? ' nofav' : ''}`} key={`${p.kind}-${p.index}-${i}`}>
              {!demoMode && (
                <button
                  type="button"
                  className={`lib-fav${favKeys.has(favKeyOf(p)) ? ' on' : ''}`}
                  aria-pressed={favKeys.has(favKeyOf(p))}
                  title={favKeys.has(favKeyOf(p)) ? 'remove from favorites' : 'mark as favorite — the filled circle means it is also listed in the favorites tab'}
                  onClick={() => onToggleFav(p)}
                />
              )}
              <span className="name">{patchName(p)}</span>
              <span className={`cat${cat ? '' : ' empty'}`} title={cat ? `${ci}: ${cat.full}` : undefined}>{cat?.short ?? ''}</span>
              {p.kind === 'arpPattern' && onOpenArp
                ? <button type="button" onClick={() => onOpenArp(p)}>arp grid</button>
                : ['program', 'combination', 'multi'].includes(p.kind) && <button type="button" onClick={() => onOpenInEditor(p)}>edit</button>}
              {connected && onSendToSynth && ['program', 'combination', 'multi'].includes(p.kind) && (
                <button type="button" title="Load into the synth's edit buffer and open that exact patch in the editor (RAM only — nothing is written to flash)" onClick={() => onSendToSynth(p)}>→ synth</button>
              )}
            </div>
          );
        })}
        {shown.length > 400 && <p className="dim">Showing first 400 of {shown.length} — pick a bank, category or search to narrow</p>}
        {kind === 'favorites' && (
          <p className="dim lib-favnote">favorites live in this browser's storage — clearing site data erases them. Export a profile file from Settings → Backup/SysEx to keep or share them.</p>
        )}
      </div>
    </div>
  );
}
