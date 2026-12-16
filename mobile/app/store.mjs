// Storage with the localStorage interface, so src/history.mjs and the settings work unchanged on every platform.
// In the app it is one JSON file in the app's private folder that is left out of backups (LIBRARY_NO_CLOUD): a web
// view's localStorage can be cleared by the OS. In a browser (development, end-to-end tests) it is localStorage itself.
const DIR = 'LIBRARY_NO_CLOUD', FILE = 'pulse-data.json', TMP = `${FILE}.tmp`;

export async function openStore(fs) {
  if (!fs) return globalThis.localStorage;
  const read = async (path) => {
    try {
      const v = JSON.parse((await fs.readFile({ path, directory: DIR, encoding: 'utf8' })).data);
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch { return null; }
  };
  // The temporary file only exists between a finished write and the swap, so when it is readable it is the newest.
  const saved = (await read(TMP)) ?? (await read(FILE)) ?? {};
  const data = new Map(Object.entries(saved).filter(([, v]) => typeof v === 'string'));

  let pending = Promise.resolve(true), queued = false;
  const persist = () => {
    if (queued) return; // a write is already waiting and will take this change with it
    queued = true;
    pending = pending.then(async () => {
      queued = false;
      try {
        await fs.writeFile({ path: TMP, directory: DIR, data: JSON.stringify(Object.fromEntries(data)), encoding: 'utf8', recursive: true });
        await fs.deleteFile({ path: FILE, directory: DIR }).catch(() => {}); // not there yet on first save
        await fs.rename({ from: TMP, to: FILE, directory: DIR });
        return true;
      } catch { return false; } // the data stays in memory; the next change writes everything again
    });
  };
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); persist(); },
    removeItem: (k) => { data.delete(k); persist(); },
    /** Resolves true once every change so far is on disk, false if the last write failed. */
    flush: () => pending,
  };
}
