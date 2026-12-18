import { useCallback, useEffect, useRef, useState } from 'react';
import { libraryFromSyx, type Library } from '../core/library';
import type { DeviceModel } from '../core/device';

export type BackupSource = 'none' | 'local-capture' | 'file' | 'synth' | 'demo';

/**
 * Shared backup-library loader. In the owner's dev setup the validated capture is served
 * by vite from the gitignored captures/ directory; in production the user can always load
 * a .syx manually and nothing leaves the browser.
 */
export function useBackupLibrary() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [source, setSource] = useState<BackupSource>('none');
  const [loading, setLoading] = useState(import.meta.env.DEV);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  /** set once the user picks a file or demo mode injects a library — a late-resolving
      dev auto-capture fetch must never overwrite a deliberate user choice */
  const userProvidedRef = useRef(false);

  const parse = useCallback((bytes: Uint8Array, src: BackupSource, device?: DeviceModel) => {
    const lib = libraryFromSyx(bytes, device);
    if (!lib.patches.length) throw new Error('no patches found — is this a microX/X50 backup?');
    setLibrary(lib);
    setSource(src);
    setError('');
    setWarning(lib.skipped > 0 ? `Loaded ${lib.patches.length} patches; ${lib.skipped} damaged message${lib.skipped === 1 ? ' was' : 's were'} skipped` : '');
    return lib;
  }, []);

  const loadBytes = useCallback((bytes: Uint8Array, src: BackupSource, device?: DeviceModel): boolean => {
    userProvidedRef.current = true;
    try {
      setLoading(true);
      parse(bytes, src, device);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  }, [parse]);

  const loadFile = useCallback(async (file: File) => {
    userProvidedRef.current = true;
    try {
      setLoading(true);
      loadBytes(new Uint8Array(await file.arrayBuffer()), 'file');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [loadBytes]);

  const beginUserLoad = useCallback(() => {
    userProvidedRef.current = true;
    setError('');
  }, []);

  /** Inject an externally built library (demo mode) — no parsing needed, it is already typed. */
  const injectLibrary = useCallback((lib: Library, src: BackupSource) => {
    userProvidedRef.current = true;
    setLibrary(lib);
    setSource(src);
    setError('');
    setWarning('');
    setLoading(false);
  }, []);

  /** Drop whatever is loaded — demo exit path. */
  const clearLibrary = useCallback(() => {
    setLibrary(null);
    setSource('none');
    setError('');
    setWarning('');
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let cancel = false;
    (async () => {
      try {
        const r = await fetch('/captures/microx-backup-web.syx');
        if (!r.ok) throw new Error(String(r.status));
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (!cancel && !userProvidedRef.current) parse(bytes, 'local-capture');
      } catch {
        if (!cancel) setError('');
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
  }, [parse]);

  return { library, source, loading, error, warning, loadFile, loadBytes, beginUserLoad, injectLibrary, clearLibrary, setLibraryError: setError };
}
