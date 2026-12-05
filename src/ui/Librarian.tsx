/** Librarian: browse/search every object in a backup, open patches or inspect arp patterns. */
import { useMemo, useState } from 'react';
import { slotLabelOf, type Library } from '../core/library';
import { patchName, type Patch } from '../core/model';

interface Props {
  library: Library | null;
  loading?: boolean;
  error?: string;
  onLoadFile: (file: File) => void;
  onOpenInEditor: (p: Patch) => void;
  onOpenArp?: (p: Patch) => void;
  onSendToSynth?: (p: Patch) => void;
  connected: boolean;
}

const KIND_ORDER = ['program', 'combination', 'multi', 'drumkit', 'arpPattern', 'extControl', 'global'];

export default function Librarian({ library, loading, error, onLoadFile, onOpenInEditor, onOpenArp, onSendToSynth, connected }: Props) {
  const [kind, setKind] = useState('program');
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    if (!library) return [];
    const q = query.trim().toLowerCase();
    return library.patches.filter((p) => p.kind === kind && (!q || patchName(p).toLowerCase().includes(q)));
  }, [library, kind, query]);

  if (!library) {
    return (
      <div>
        <p>{loading ? 'Looking for the local validated backup…' : 'Load a .syx backup to browse every sound in the synth.'}</p>
        <input type="file" accept=".syx,.mid,.sysex" onChange={(e) => e.target.files?.[0] && onLoadFile(e.target.files[0])} />
        {error && <p className="err">{error}</p>}
      </div>
    );
  }

  return (
    <div className="librarian">
      <nav className="minitabs">
        {KIND_ORDER.filter((k) => library.counts[k]).map((k) => (
          <button type="button" key={k} className={k === kind ? 'active' : ''} onClick={() => setKind(k)}>
            {k} <span className="dim">{library.counts[k]}</span>
          </button>
        ))}
      </nav>
      <div className="lib-toolbar">
        <input placeholder="search by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="dim fileload">load .syx<input type="file" accept=".syx,.mid,.sysex" onChange={(e) => e.target.files?.[0] && onLoadFile(e.target.files[0])} /></label>
      </div>
      <div className="patchlist">
        {shown.slice(0, 400).map((p, i) => (
          <div className="patchrow" key={`${p.kind}-${p.index}-${i}`}>
            <span className="dim slot">{slotLabelOf(p)}</span>
            <span className="name">{patchName(p)}</span>
            {p.kind === 'arpPattern' && onOpenArp
              ? <button type="button" onClick={() => onOpenArp(p)}>arp grid</button>
              : ['program', 'combination', 'multi'].includes(p.kind) && <button type="button" onClick={() => onOpenInEditor(p)}>edit</button>}
            {connected && onSendToSynth && ['program', 'combination', 'multi'].includes(p.kind) && (
              <button type="button" title="Load into the synth's edit buffer and open that exact patch in the editor (RAM only — nothing is written to flash)" onClick={() => onSendToSynth(p)}>→ synth</button>
            )}
          </div>
        ))}
        {shown.length > 400 && <p className="dim">…and {shown.length - 400} more — refine the search</p>}
      </div>
    </div>
  );
}
