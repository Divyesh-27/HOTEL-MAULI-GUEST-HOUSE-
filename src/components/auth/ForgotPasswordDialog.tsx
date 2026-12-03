import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useStore } from '@/store/useStore';
import { hashPassword, verifyPassword } from '@/utils/crypto';
import { MasterCredential, getStoredMasterCred, saveStoredMasterCred, getResetCodeHash } from '@/lib/masterCredential';

const MIN_PASSWORD_LENGTH = 6;
const MASTER_OPTION = '__master__';

interface ForgotPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful reset with the username that was reset. */
  onReset: (username: string) => void;
}

const inputClass =
  'w-full px-4 py-2 rounded-md bg-secondary border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all';

const ForgotPasswordDialog = ({ open, onOpenChange, onReset }: ForgotPasswordDialogProps) => {
  const appUsers = useStore(state => state.appUsers);
  const updateAppUser = useStore(state => state.updateAppUser);

  const [step, setStep] = useState<'code' | 'reset'>('code');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [masterCred, setMasterCred] = useState<MasterCredential | null>(null);
  const [selected, setSelected] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  // undefined = still loading, null = no reset code set (reset switched off)
  const [resetCodeHash, setResetCodeHash] = useState<string | null | undefined>(undefined);
  const [isChecking, setIsChecking] = useState(false);

  // Start fresh every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setResetCodeHash(undefined);
    getResetCodeHash().then(setResetCodeHash);
    setIsChecking(false);
    setStep('code');
    setCode('');
    setCodeError('');
    setSelected('');
    setNewPassword('');
    setConfirmPassword('');
    setFormError('');
    setIsSaving(false);
    getStoredMasterCred().then(cred => setMasterCred(cred && cred.username && cred.hash ? cred : null));
  }, [open]);

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isChecking || !resetCodeHash) return;
    setIsChecking(true);
    const { valid } = await verifyPassword(code, resetCodeHash);
    setIsChecking(false);
    if (valid) {
      setCodeError('');
      setStep('reset');
    } else {
      setCodeError('Invalid reset code');
      setCode('');
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!selected) {
      setFormError('Please select a user.');
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setFormError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setFormError('');
    setIsSaving(true);
    try {
      const newHash = await hashPassword(newPassword);
      let resetUsername = '';

      if (selected === MASTER_OPTION) {
        if (!masterCred) throw new Error('Master account not found.');
        const saved = await saveStoredMasterCred({ ...masterCred, hash: newHash });
        if (!saved) throw new Error('Could not save the new password to the database.');
        resetUsername = masterCred.username;
      } else {
        const user = appUsers.find(u => u.id === selected);
        if (!user) throw new Error('User not found.');
        updateAppUser(user.id, {
          ...user,
          passwordHash: newHash,
          updated_at: new Date().toISOString(),
          version: (user.version || 0) + 1,
        });
        resetUsername = user.username;
      }

      console.log(`[Auth] Password reset with master code for "${resetUsername}".`);
      toast.success(`Password updated for ${resetUsername}. Please log in.`);
      onReset(resetUsername);
      onOpenChange(false);
    } catch (err: any) {
      console.error('[Auth] Password reset failed:', err);
      setFormError(err?.message || 'Password reset failed.');
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-2">
            <ShieldCheck className="w-6 h-6 text-primary" />
          </div>
          <DialogTitle className="text-center">Reset Password</DialogTitle>
          <DialogDescription className="text-center">
            {step === 'code'
              ? 'Enter the master reset code to continue.'
              : 'Choose the account and set a new password.'}
          </DialogDescription>
        </DialogHeader>

        {step === 'code' && resetCodeHash === undefined ? (
          <div className="flex justify-center py-6">
            <div className="w-6 h-6 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : step === 'code' && resetCodeHash === null ? (
          <div className="space-y-4 text-center">
            <p className="text-sm text-foreground">Password reset is not set up on this computer.</p>
            <p className="text-sm text-muted-foreground">
              The owner can turn it on in <span className="font-semibold">Admin Controls → Roles &amp; Users → Password Reset Code</span>.
              Until then, an Admin can change any staff password from the same screen.
            </p>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-full py-2.5 px-4 bg-secondary text-foreground font-bold rounded-md border border-border hover:bg-secondary/80 transition-all"
            >
              Back to Login
            </button>
          </div>
        ) : step === 'code' ? (
          <form onSubmit={handleCodeSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="reset-code" className="text-sm font-medium text-foreground flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Master Reset Code
              </label>
              <input
                id="reset-code"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 8));
                  setCodeError('');
                }}
                className={`${inputClass} text-center tracking-[0.5em] text-lg`}
                placeholder="••••"
                autoFocus
                required
              />
              {codeError && <p className="text-sm text-destructive">{codeError}</p>}
            </div>
            <button
              type="submit"
              disabled={code.length < 4 || isChecking}
              className="w-full py-2.5 px-4 bg-primary text-primary-foreground font-bold rounded-md hover:bg-primary/90 transition-all shadow-md disabled:opacity-50"
            >
              {isChecking ? 'Checking...' : 'Verify Code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="reset-user" className="text-sm font-medium text-foreground flex items-center gap-2">
                <User className="w-4 h-4" /> Username
              </label>
              <select
                id="reset-user"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
                className={inputClass}
                required
              >
                <option value="" disabled>Select a user</option>
                {masterCred && (
                  <option value={MASTER_OPTION}>{masterCred.username} (Master Admin)</option>
                )}
                {appUsers.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.username} — {u.fullName}{u.status === 'disabled' ? ' (disabled)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label htmlFor="reset-new" className="text-sm font-medium text-foreground flex items-center gap-2">
                <Lock className="w-4 h-4" /> New Password (min {MIN_PASSWORD_LENGTH} chars)
              </label>
              <input
                id="reset-new"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={inputClass}
                placeholder="Enter new password"
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="reset-confirm" className="text-sm font-medium text-foreground flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Confirm Password
              </label>
              <input
                id="reset-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={inputClass}
                placeholder="Confirm new password"
                required
              />
            </div>

            {formError && <p className="text-sm text-destructive">{formError}</p>}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full py-2.5 px-4 bg-primary text-primary-foreground font-bold rounded-md hover:bg-primary/90 transition-all shadow-md disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Reset Password'}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ForgotPasswordDialog;
