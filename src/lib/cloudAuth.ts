/**
 * One login for desktop and phone: a Supabase Auth e-mail + password.
 *
 * Online: signs in to Supabase (session kept in the OS-encrypted secure
 * store) and saves a salted PBKDF2 verifier of the password locally.
 * Offline: the same e-mail + password are checked against that verifier.
 * The cloud session is never cleared by an app logout, so sync resumes on
 * the next online moment even after an offline login.
 */
import { supabase, isSupabaseAvailable, getCloudSession } from '@/lib/supabaseBridge';
import { hashPassword, verifyPassword } from '@/utils/crypto';

const VERIFIER_KEY = 'cloud_login_verifier';

export interface CloudLoginVerifier {
  email: string;      // lower-case
  hash: string;       // pbkdf2:<iter>:<salt>:<hash>
  userId: string;
  savedAt: string;
}

export type SignInResult =
  | { ok: true; mode: 'online' | 'offline'; email: string; userId: string }
  | { ok: false; reason: 'not-configured' | 'offline-no-cache' | 'offline-wrong' | 'wrong' | 'not-staff' | 'network' | 'error'; message: string };

const api = () => (typeof window !== 'undefined' ? (window as any).electronAPI : undefined);

async function loadVerifier(): Promise<CloudLoginVerifier | null> {
  try {
    const a = api();
    if (a?.get) return (await a.get(VERIFIER_KEY)) || null;
    const raw = localStorage.getItem(VERIFIER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function saveVerifier(v: CloudLoginVerifier): Promise<void> {
  const a = api();
  if (a?.set) { await a.set(VERIFIER_KEY, v); return; }
  localStorage.setItem(VERIFIER_KEY, JSON.stringify(v));
}

export async function hasCachedLogin(): Promise<boolean> {
  return (await loadVerifier()) !== null;
}

const isNetworkError = (err: unknown) => {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return msg.includes('fetch') || msg.includes('network') || msg.includes('failed to') || msg.includes('econn') || msg.includes('timeout');
};

/** Online first; if there is no network, the cached verifier decides. */
export async function signIn(emailRaw: string, password: string): Promise<SignInResult> {
  const email = emailRaw.trim().toLowerCase();
  if (!email || !password) return { ok: false, reason: 'wrong', message: 'Enter your e-mail and password.' };

  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const cached = await loadVerifier();

  if (online && supabase && isSupabaseAvailable()) {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (!error && data.session && data.user) {
        const { data: staff, error: rpcErr } = await supabase.rpc('claim_staff_seat');
        if (rpcErr) console.warn('[CloudAuth] claim_staff_seat failed:', rpcErr.message);
        if (!rpcErr && staff === false) {
          await supabase.auth.signOut({ scope: 'local' });
          return { ok: false, reason: 'not-staff', message: 'This account is not on the staff list. Add the e-mail to staff_allowlist in Supabase.' };
        }
        await saveVerifier({ email, hash: await hashPassword(password), userId: data.user.id, savedAt: new Date().toISOString() });
        return { ok: true, mode: 'online', email, userId: data.user.id };
      }
      if (error && !isNetworkError(error)) {
        return { ok: false, reason: 'wrong', message: 'Wrong e-mail or password.' };
      }
      // Network-type failure: fall through to the offline check below.
    } catch (err) {
      if (!isNetworkError(err)) {
        return { ok: false, reason: 'error', message: (err as Error).message || 'Sign-in failed.' };
      }
    }
  } else if (online && !isSupabaseAvailable() && !cached) {
    return { ok: false, reason: 'not-configured', message: 'Cloud sign-in is not configured in this build (missing Supabase URL or key).' };
  }

  // Offline (or the cloud could not be reached)
  if (!cached) {
    return {
      ok: false,
      reason: 'offline-no-cache',
      message: 'No internet, and this computer has never signed in. Connect to the internet for the first sign-in.',
    };
  }
  if (cached.email !== email) {
    return { ok: false, reason: 'offline-wrong', message: 'Offline: only the account that last signed in on this computer can sign in.' };
  }
  const check = await verifyPassword(password, cached.hash);
  if (!check.valid) return { ok: false, reason: 'offline-wrong', message: 'Wrong password (checked offline).' };
  if (check.needsRehash && check.newHash) await saveVerifier({ ...cached, hash: check.newHash });
  return { ok: true, mode: 'offline', email, userId: cached.userId };
}

/** Re-check the signed-in user's password (used instead of any hardcoded PIN). */
export async function verifyCachedPassword(password: string): Promise<boolean> {
  const cached = await loadVerifier();
  if (!cached) return false;
  return (await verifyPassword(password, cached.hash)).valid;
}

/** The e-mail of the account that signed in last on this computer. */
export async function cachedLoginEmail(): Promise<string | null> {
  return (await loadVerifier())?.email ?? null;
}

/** Whether a cloud session is stored (sign-in happened online at some point). */
export async function hasCloudLogin(): Promise<boolean> {
  return (await getCloudSession()) !== null;
}

/**
 * App logout. The cloud session is kept on disk (OS-encrypted) so sync can
 * resume after an offline login; forgetDevice() removes it.
 */
export async function forgetDevice(): Promise<void> {
  try { await supabase?.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
  const a = api();
  if (a?.delete) await a.delete(VERIFIER_KEY);
  else localStorage.removeItem(VERIFIER_KEY);
}
