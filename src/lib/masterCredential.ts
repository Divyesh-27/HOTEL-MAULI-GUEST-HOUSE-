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

// ------------------------------------------------------------
// Password reset code: set by the owner in Admin Controls, stored only as a
// salted PBKDF2 hash. No code set = "Forgot password?" reset is switched off.
// ------------------------------------------------------------
const RESET_CODE_KEY = 'password_reset_code';

interface ResetCodeRecord {
  hash: string;
  setAt: string;
}

export async function getResetCodeHash(): Promise<string | null> {
  try {
    const a = (window as any).electronAPI;
    const rec: ResetCodeRecord | null = a?.get
      ? await a.get(RESET_CODE_KEY)
      : JSON.parse(localStorage.getItem(RESET_CODE_KEY) || 'null');
    return rec?.hash || null;
  } catch (err) {
    console.error('[Auth] Error reading reset code:', err);
    return null;
  }
}

/** Pass a PBKDF2 hash to set the code, or null to switch reset off. */
export async function saveResetCodeHash(hash: string | null): Promise<boolean> {
  try {
    const a = (window as any).electronAPI;
    if (hash === null) {
      if (a?.delete) return (await a.delete(RESET_CODE_KEY)) !== false;
      localStorage.removeItem(RESET_CODE_KEY);
      return true;
    }
    const rec: ResetCodeRecord = { hash, setAt: new Date().toISOString() };
    if (a?.set) return (await a.set(RESET_CODE_KEY, rec)) !== false;
    localStorage.setItem(RESET_CODE_KEY, JSON.stringify(rec));
    return true;
  } catch (err) {
    console.error('[Auth] Error saving reset code:', err);
    return false;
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
