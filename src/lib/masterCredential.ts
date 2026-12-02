/**
 * Master administrator credential, stored in SQLite state_kv
 * (key "master_auth_credential"), or localStorage outside Electron.
 */
export interface MasterCredential {
  username: string;
  hash: string;
  createdAt: string;
}

const MASTER_CRED_KEY = 'master_auth_credential';

export async function getStoredMasterCred(): Promise<MasterCredential | null> {
  try {
    if ((window as any).electronAPI?.get) {
      return await (window as any).electronAPI.get(MASTER_CRED_KEY);
    }
    const raw = localStorage.getItem(MASTER_CRED_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.error('[Login] Error fetching master credential:', err);
    return null;
  }
}

export async function saveStoredMasterCred(cred: MasterCredential): Promise<boolean> {
  try {
    if ((window as any).electronAPI?.set) {
      const ok = await (window as any).electronAPI.set(MASTER_CRED_KEY, cred);
      return ok !== false;
    }
    localStorage.setItem(MASTER_CRED_KEY, JSON.stringify(cred));
    return true;
  } catch (err) {
    console.error('[Login] Error saving master credential:', err);
    return false;
  }
}
