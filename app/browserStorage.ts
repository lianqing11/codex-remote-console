export const deploymentStorageKey = (key: string) => `${process.env.NEXT_PUBLIC_BASE_PATH || "/"}:${key}`;
/** Browser preferences must never block login, editing or sending. */
export const browserStorage = {
  getItem(key: string): string | null {
    try { return window.localStorage.getItem(deploymentStorageKey(key)); } catch { return null; }
  },
  setItem(key: string, value: string): void {
    try { window.localStorage.setItem(deploymentStorageKey(key), value); } catch { /* Optional preference. */ }
  },
  removeItem(key: string): void {
    try { window.localStorage.removeItem(deploymentStorageKey(key)); } catch { /* Optional preference. */ }
  }
};
