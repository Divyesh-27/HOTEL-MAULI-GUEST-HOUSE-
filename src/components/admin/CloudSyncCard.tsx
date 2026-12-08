import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, CloudOff, Loader2, LogOut, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { isSupabaseAvailable, getCloudSession } from '@/lib/supabaseBridge';
import { signIn, forgetDevice } from '@/lib/cloudAuth';
import { getQueueSize, triggerSyncNow } from '@/lib/syncEngine';
import { subscribeToRealtime, unsubscribeFromRealtime } from '@/lib/realtimeSync';
import { isIdPhotoKeeper, setIdPhotoKeeper } from '@/lib/guestIdPhotos';
import { queueAllLocalData, markInitialUploadDone, runInitialUploadIfNeeded, UploadSummary } from '@/lib/cloudInitialUpload';

const inputClass =
  'w-full px-4 py-2 rounded-md bg-secondary border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm';

const describe = (s: UploadSummary) =>
  `${s.rooms} rooms, ${s.bookings} active bookings, ${s.history} past bills, ${s.rateModes} rate modes, ${s.roomRates} room rates`;

/**
 * Admin Controls → Settings → Cloud Sync.
 * One-time sign-in with the staff e-mail that is on Supabase's staff_allowlist.
 * The session is kept OS-encrypted, so sync keeps running after restarts.
 */
const CloudSyncCard = () => {
  const configured = isSupabaseAvailable();
  const [sessionEmail, setSessionEmail] = useState<string | null | undefined>(undefined);
  const [pending, setPending] = useState<number>(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'signin' | 'upload' | 'signout' | null>(null);
  const [keepIds, setKeepIds] = useState(isIdPhotoKeeper);

  const refresh = useCallback(async () => {
    const session = configured ? await getCloudSession() : null;
    setSessionEmail(session?.user?.email ?? null);
    setPending(await getQueueSize());
  }, [configured]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('signin');
    try {
      const result = await signIn(email, password);
      if ('message' in result) {
        toast.error(result.message);
        return;
      }
      if (result.mode !== 'online') {
        toast.error('No internet: cloud sign-in needs a connection. Try again when online.');
        return;
      }
      setPassword('');
      subscribeToRealtime();
      triggerSyncNow();
      const summary = await runInitialUploadIfNeeded();
      toast.success(
        summary
          ? `Cloud connected as ${result.email}. First upload queued: ${describe(summary)}.`
          : `Cloud connected as ${result.email}. Pending changes are being sent.`
      );
      await refresh();
    } catch (err: any) {
      toast.error('Cloud sign-in failed: ' + (err?.message || 'Unknown error'));
    } finally {
      setBusy(null);
    }
  };

  const handleSyncAll = async () => {
    if (busy) return;
    if (!window.confirm('Upload ALL desktop data (rooms, bookings, bills, rates, settings) to the cloud?\n\nDesktop is the master: cloud copies of these records will be overwritten. ID proofs are never uploaded.')) return;
    setBusy('upload');
    try {
      const summary = await queueAllLocalData();
      await markInitialUploadDone();
      toast.success(`Queued for upload: ${describe(summary)}.`);
      await refresh();
    } catch (err: any) {
      toast.error('Sync All failed: ' + (err?.message || 'Unknown error'));
    } finally {
      setBusy(null);
    }
  };

  const handleSignOut = async () => {
    if (busy) return;
    if (!window.confirm('Sign this computer out of the cloud? Sync stops until you sign in again. Local data is not touched.')) return;
    setBusy('signout');
    try {
      unsubscribeFromRealtime();
      await forgetDevice();
      toast.success('Signed out of the cloud. Sync is paused; changes stay queued on this computer.');
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            {sessionEmail ? <Cloud className="w-5 h-5 text-primary" /> : <CloudOff className="w-5 h-5 text-muted-foreground" />}
            Cloud Sync
          </h3>
          <p className="text-sm text-muted-foreground mt-1">
            Sends desktop changes to the phone app. This computer stays the master copy; ID proofs never leave it.
          </p>
        </div>
        <div className="text-right text-sm shrink-0">
          <p className="text-muted-foreground">Waiting to send</p>
          <p className="text-2xl font-bold text-foreground">{pending}</p>
        </div>
      </div>

      {!configured ? (
        <p className="text-sm text-destructive">
          This build has no Supabase URL / key, so cloud sync is switched off. Rebuild with the .env file present.
        </p>
      ) : sessionEmail === undefined ? (
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      ) : sessionEmail ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-foreground">
            Signed in as <span className="font-semibold">{sessionEmail}</span>
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={handleSyncAll}
            disabled={busy !== null}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-bold rounded-md hover:bg-primary/90 transition-all text-sm disabled:opacity-50"
          >
            {busy === 'upload' ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
            Sync All Data
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={busy !== null}
            className="flex items-center gap-2 px-4 py-2 bg-secondary text-foreground font-semibold rounded-md border border-border hover:bg-secondary/80 transition-all text-sm disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" /> Sign out of cloud
          </button>
          <label className="basis-full flex items-start gap-2 text-sm text-foreground cursor-pointer">
            <input
              type="checkbox"
              className="mt-1"
              checked={keepIds}
              onChange={(e) => {
                setIdPhotoKeeper(e.target.checked);
                setKeepIds(e.target.checked);
              }}
            />
            <span>
              <span className="font-semibold">Save guest ID photos on this computer</span>
              <span className="block text-muted-foreground">
                Tick this on the lodge computer only. ID photos guests send through the phone's form link are saved to their booking here; the cloud copy is deleted once the guest checks out.
              </span>
            </span>
          </label>
        </div>
      ) : (
        <form onSubmit={handleSignIn} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <div className="space-y-1.5">
            <label htmlFor="cloud-email" className="text-sm font-medium text-foreground">Staff e-mail</label>
            <input id="cloud-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="same account as the phone app" required />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="cloud-password" className="text-sm font-medium text-foreground">Password</label>
            <input id="cloud-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} required />
          </div>
          <button
            type="submit"
            disabled={busy !== null}
            className="flex items-center justify-center gap-2 px-5 py-2 bg-primary text-primary-foreground font-bold rounded-md hover:bg-primary/90 transition-all text-sm disabled:opacity-50"
          >
            {busy === 'signin' && <Loader2 className="w-4 h-4 animate-spin" />}
            Connect
          </button>
        </form>
      )}
    </div>
  );
};

export default CloudSyncCard;
