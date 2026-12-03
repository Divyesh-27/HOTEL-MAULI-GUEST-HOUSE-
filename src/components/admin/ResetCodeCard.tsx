import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { hashPassword } from '@/utils/crypto';
import { getResetCodeHash, saveResetCodeHash } from '@/lib/masterCredential';

const inputClass =
  'w-full px-4 py-2 rounded-md bg-secondary border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm tracking-widest';

const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, 8);

/**
 * Admin Controls → Roles & Users → Password Reset Code.
 * The code unlocks "Forgot password?" on the login screen. It is stored only
 * as a salted hash on this computer; no code = reset switched off.
 */
const ResetCodeCard = () => {
  const [isSet, setIsSet] = useState<boolean | undefined>(undefined);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getResetCodeHash().then((h) => setIsSet(Boolean(h)));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (code.length < 4) return setError('Use 4 to 8 digits.');
    if (code !== confirm) return setError('Codes do not match.');
    if (/^(\d)\1+$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code)) {
      return setError('Too easy to guess. Avoid repeated or sequential digits.');
    }
    setError('');
    setBusy(true);
    try {
      const ok = await saveResetCodeHash(await hashPassword(code));
      if (!ok) throw new Error('Could not save to the database.');
      setIsSet(true);
      setCode('');
      setConfirm('');
      toast.success('Password reset code saved. Keep it somewhere safe, away from staff.');
    } catch (err: any) {
      setError(err?.message || 'Could not save the code.');
    } finally {
      setBusy(false);
    }
  };

  const handleTurnOff = async () => {
    if (busy) return;
    if (!window.confirm('Turn off "Forgot password?" reset? Nobody will be able to reset a password from the login screen until a new code is set.')) return;
    setBusy(true);
    const ok = await saveResetCodeHash(null);
    setBusy(false);
    if (ok) {
      setIsSet(false);
      toast.success('Password reset turned off.');
    } else {
      toast.error('Could not turn off password reset.');
    }
  };

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-primary" /> Password Reset Code
          </h3>
          <p className="text-sm text-muted-foreground mt-1">
            Anyone with this code can reset any password (including Master) from the login screen. Share it only with the owner.
          </p>
        </div>
        <span
          className={`shrink-0 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
            isSet ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30' : 'bg-secondary text-muted-foreground border-border'
          }`}
        >
          {isSet === undefined ? '…' : isSet ? 'Reset ON' : 'Reset OFF'}
        </span>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto_auto] gap-3 items-end">
        <div className="space-y-1.5">
          <label htmlFor="reset-code-new" className="text-sm font-medium text-foreground">{isSet ? 'New code' : 'Code'} (4–8 digits)</label>
          <input id="reset-code-new" type="password" inputMode="numeric" autoComplete="off" value={code} onChange={(e) => { setCode(digitsOnly(e.target.value)); setError(''); }} className={inputClass} required />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="reset-code-confirm" className="text-sm font-medium text-foreground">Confirm code</label>
          <input id="reset-code-confirm" type="password" inputMode="numeric" autoComplete="off" value={confirm} onChange={(e) => { setConfirm(digitsOnly(e.target.value)); setError(''); }} className={inputClass} required />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex items-center justify-center gap-2 px-5 py-2 bg-primary text-primary-foreground font-bold rounded-md hover:bg-primary/90 transition-all text-sm disabled:opacity-50"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {isSet ? 'Change Code' : 'Set Code'}
        </button>
        {isSet && (
          <button
            type="button"
            onClick={handleTurnOff}
            disabled={busy}
            className="px-4 py-2 bg-secondary text-foreground font-semibold rounded-md border border-border hover:bg-secondary/80 transition-all text-sm disabled:opacity-50"
          >
            Turn Off
          </button>
        )}
      </form>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
};

export default ResetCodeCard;
