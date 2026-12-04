/** Librarian: load a .syx backup, browse/search every patch, open in the editor or send to the synth. */
import { useMemo, useState } from 'react';
import { libraryFromSyx, slotLabelOf, editBufferDump, type Library } from '../core/library';
import { patchName, type Patch } from '../core/model';

interface Props {
  onOpenInEditor: (p: Patch) => void;
  onSendToSynth?: (bytes: Uint8Array, label: string) => void;
  connected: boolean;
}

const KIND_ORDER = ['program', 'combination', 'multi', 'drumkit', 'arpPattern', 'extControl', 'global'];

export default function Librarian({ onOpenInEditor, onSendToSynth, connected }: Props) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [kind, setKind] = useState('program');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lib = libraryFromSyx(bytes);
      if (!lib.patches.length) throw new Error('no patches found — is this a microX/X50 .syx backup?');
      setLibrary(lib);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const shown = useMemo(() => {
    if (!library) return [];
    const q = query.trim().toLowerCase();
    return library.patches.filter((p) => p.kind === kind && (!q || patchName(p).toLowerCase().includes(q)));
  }, [library, kind, query]);

  if (!library) {
    return (
      <div>
        <p>Load a .syx backup to browse every sound in the synth — edit offline, or send to the edit buffer.</p>
        <input type="file" accept=".syx,.mid,.sysex" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        {error && <p className="err">{error}</p>}
      </div>
    );
  }

  return (
    <div>
      <nav className="tabs">
        {KIND_ORDER.filter((k) => library.counts[k]).map((k) => (
          <button key={k} className={k === kind ? 'tab active' : 'tab'} onClick={() => setKind(k)}>
            {k} <span className="dim">{library.counts[k]}</span>
          </button>
        ))}
      </nav>
      <input placeholder="search by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="patchlist">
        {shown.slice(0, 300).map((p, i) => (
          <div className="patchrow" key={`${p.kind}-${p.index}-${i}`}>
            <span className="dim slot">{slotLabelOf(p)}</span>
            <span className="name">{patchName(p)}</span>
            <button onClick={() => onOpenInEditor(p)}>edit</button>
            {connected && onSendToSynth && ['program', 'combination', 'multi'].includes(p.kind) && (
              <button
                title="Load into the synth's edit buffer (RAM only — nothing is written to flash)"
                onClick={() => onSendToSynth(editBufferDump(p, 0), `${slotLabelOf(p)} ${patchName(p)}`)}
              >→ synth</button>
            )}
          </div>
        ))}
        {shown.length > 300 && <p className="dim">…and {shown.length - 300} more — refine the search</p>}
      </div>
    </div>
  );
}
