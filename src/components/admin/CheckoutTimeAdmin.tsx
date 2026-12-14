import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { toast } from 'sonner';
import { saveCheckoutPolicy, startCheckoutPolicySync, useCheckoutPolicy } from '@/lib/appSettings';
import { checkoutTimeLabel, parseCheckoutTime } from '@/utils/availabilityUtils';

const selectCls = 'h-10 rounded-md border border-border bg-background px-2 text-sm font-semibold';

/** Admin → Checkout time (14 Dec 2026). Shared with the phones. */
export const CheckoutTimeAdmin = () => {
  const policy = useCheckoutPolicy();
  const [h24, m] = parseCheckoutTime(policy.time);
  const [hour, setHour] = useState(h24 % 12 || 12);
  const [minute, setMinute] = useState(m);
  const [pm, setPm] = useState(h24 >= 12);
  const [busy, setBusy] = useState(false);

  useEffect(() => startCheckoutPolicySync(), []);
  // Another device changed it: show the new value.
  useEffect(() => {
    const [h, mm] = parseCheckoutTime(policy.time);
    setHour(h % 12 || 12);
    setMinute(mm);
    setPm(h >= 12);
  }, [policy.time]);

  const timeOf = (h12: number, mm: number, isPm: boolean) => `${String((h12 % 12) + (isPm ? 12 : 0)).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  const save = async (enabled: boolean, time: string) => {
    setBusy(true);
    try {
      await saveCheckoutPolicy(enabled, time);
      toast.success(enabled ? `Checkout time set to ${checkoutTimeLabel(time)} on every device.` : 'Checkout time turned off on every device.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const draft = timeOf(hour, minute, pm);
  const changed = draft !== policy.time;

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Clock className="w-5 h-5 text-primary" /> Checkout time
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          After this time on a guest's last day, if they are still in, the room shows under <b>Checkout first</b> on the Dashboard (still counted as occupied) and the
          phones and this computer are alerted. Guests past their checkout day are always listed. Same on every device.
        </p>
      </div>
      <label className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer">
        <input type="checkbox" className="h-4 w-4" checked={policy.enabled} disabled={busy} onChange={(e) => void save(e.target.checked, policy.time)} />
        <span>
          <span className="font-semibold block text-sm">Use a checkout time</span>
          <span className="text-xs text-muted-foreground">{policy.enabled ? `On: ${checkoutTimeLabel(policy.time)}` : 'Off: only guests past their checkout day, or with the next guest due, are listed.'}</span>
        </span>
      </label>
      {policy.enabled && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Hour" className={selectCls} value={hour} onChange={(e) => setHour(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <span className="font-bold">:</span>
          <select aria-label="Minute" className={selectCls} value={minute} onChange={(e) => setMinute(Number(e.target.value))}>
            {Array.from({ length: 60 }, (_, i) => i).map((mm) => (
              <option key={mm} value={mm}>
                {String(mm).padStart(2, '0')}
              </option>
            ))}
          </select>
          <div className="flex rounded-md border border-border overflow-hidden">
            {(['AM', 'PM'] as const).map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setPm(x === 'PM')}
                className={`px-3 h-10 text-sm font-bold transition-colors ${(x === 'PM') === pm ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
              >
                {x}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || !changed}
            onClick={() => void save(true, draft)}
            className="ml-2 px-4 h-10 rounded-lg bg-primary text-primary-foreground font-bold disabled:opacity-40"
          >
            {busy ? 'Saving…' : changed ? `Save ${checkoutTimeLabel(draft)}` : 'Saved'}
          </button>
        </div>
      )}
    </div>
  );
};
