/**
 * Offline dev harness for the arp-pattern viewer — NOT part of the app build.
 * Served by vite dev at /tools/arp-preview.html: loads the validated backup capture,
 * pick any of the 251 patterns, edit in memory, toggle read-only, reset local edits.
 * Nothing here touches MIDI or the synth; everything stays in the browser tab.
 * `window.__arpEdits` mirrors the edit map keys for test automation.
 */
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { libraryFromSyx } from '../src/core/library';
import { patchName, type Patch } from '../src/core/model';
import ArpPatternViewer from '../src/ui/arp/ArpPatternViewer';

function Harness() {
  const [arps, setArps] = useState<Patch[]>([]);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [edits, setEdits] = useState<Record<number, Patch>>({});
  const [readOnly, setReadOnly] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/captures/microx-backup-web.syx');
        if (!r.ok) throw new Error(`capture fetch: HTTP ${r.status}`);
        const lib = libraryFromSyx(new Uint8Array(await r.arrayBuffer()));
        const list = lib.patches.filter((p) => p.kind === 'arpPattern');
        if (list.length !== 251) throw new Error(`expected 251 arp patterns, got ${list.length}`);
        setArps(list);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, []);

  useEffect(() => {
    (window as unknown as { __arpEdits: unknown }).__arpEdits = Object.keys(edits);
  }, [edits]);

  if (error) return <p style={{ color: '#e5534b' }}>{error}</p>;
  if (!arps.length) return <p>loading capture…</p>;

  const base = arps.find((p) => p.index === index) ?? arps[0]!;
  const patch = edits[base.index ?? 0] ?? base;
  const dirty = !!edits[base.index ?? 0];

  return (
    <div>
      <h2 style={{ fontSize: 17 }}>arp pattern viewer — offline harness</h2>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', fontSize: 13 }}>
        <select value={base.index ?? 0} onChange={(e) => setIndex(Number(e.target.value))}>
          {arps.map((p) => <option key={p.index} value={p.index ?? 0}>{String(p.index ?? 0).padStart(3, '0')} · {patchName(p)}</option>)}
        </select>
        <label style={{ display: 'flex', gap: 5, alignItems: 'center', color: '#8b8f9c' }}>
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
          read-only
        </label>
        <button
          disabled={!dirty}
          onClick={() => setEdits((x) => { const y = { ...x }; delete y[base.index ?? 0]; return y; })}
        >reset edits</button>
        {dirty && <span style={{ color: '#ff7a1a' }}>● modified in memory</span>}
        <span style={{ color: '#8b8f9c' }}>edits never leave this tab</span>
      </div>
      <ArpPatternViewer
        patch={patch}
        onPatchChange={readOnly ? undefined : (p) => setEdits((x) => ({ ...x, [p.index ?? 0]: p }))}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
