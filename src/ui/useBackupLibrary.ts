import { useCallback, useEffect, useState } from 'react';
import { libraryFromSyx, type Library } from '../core/library';

export type BackupSource = 'none' | 'local-capture' | 'file';

/**
 * Shared backup-library loader. In the owner's dev setup the validated capture is served
 * by vite from the gitignored captures/ directory; in production the user can always load
 * a .syx manually and nothing leaves the browser.
 */
export function useBackupLibrary() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [source, setSource] = useState<BackupSource>('none');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const parse = useCallback((bytes: Uint8Array, src: BackupSource) => {
    const lib = libraryFromSyx(bytes);
    if (!lib.patches.length) throw new Error('no patches found — is this a microX/X50 backup?');
    setLibrary(lib);
    setSource(src);
    setError('');
    return lib;
  }, []);

  const loadFile = useCallback(async (file: File) => {
    try {
      setLoading(true);
      await parse(new Uint8Array(await file.arrayBuffer()), 'file');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [parse]);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const r = await fetch('/captures/microx-backup-web.syx');
        if (!r.ok) throw new Error(String(r.status));
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (!cancel) parse(bytes, 'local-capture');
      } catch {
        if (!cancel) setError('');
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
  }, [parse]);

  return { library, source, loading, error, loadFile, setLibraryError: setError };
}
