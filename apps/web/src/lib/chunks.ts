/**
 * Loading parts of the app on demand (games, Sudoku…). After an update, an app that was already open can
 * ask for a file of its old version that no longer exists. Then it reloads once to get the new version,
 * instead of failing silently.
 */
const KEY = 'connect.chunkReloadAt';

export function reloadForUpdate() {
  const last = Number(sessionStorage.getItem(KEY) ?? 0);
  if (Date.now() - last < 60_000) return false; // already tried: don't loop
  sessionStorage.setItem(KEY, String(Date.now()));
  location.reload();
  return true;
}

export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    // One retry covers a dropped connection.
    await new Promise((r) => setTimeout(r, 600));
    try {
      return await load();
    } catch (e) {
      if (reloadForUpdate()) return new Promise<T>(() => undefined); // the page is reloading
      throw e;
    }
  }
}
