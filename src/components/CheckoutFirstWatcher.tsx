import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useStore } from '@/store/useStore';
import { startCheckoutPolicySync, useCheckoutPolicy } from '@/lib/appSettings';
import { checkoutTimeLabel, getCheckoutFirst } from '@/utils/availabilityUtils';

/**
 * Desktop alert (14 Dec 2026): when a room joins "Checkout first" (guest still
 * in after the checkout time, past their checkout day, or the next guest is
 * due), show it once here and in Windows' notifications. Checked every minute.
 */
export function CheckoutFirstWatcher() {
  const bookings = useStore((s) => s.bookings);
  const setSection = useStore((s) => s.setSection);
  const policy = useCheckoutPolicy();
  const shown = useRef<Set<string> | null>(null);

  useEffect(() => startCheckoutPolicySync(), []);

  useEffect(() => {
    const check = () => {
      const items = getCheckoutFirst(useStore.getState().bookings, new Date(), policy);
      const byGuest = new Map<string, typeof items>();
      for (const c of items) (byGuest.get(c.staying.id) ?? byGuest.set(c.staying.id, []).get(c.staying.id)!).push(c);
      const keys = [...byGuest.keys()];
      // First look after start: remember, don't announce what's already known on screen.
      if (shown.current === null) {
        shown.current = new Set(keys);
        return;
      }
      for (const [id, list] of byGuest) {
        if (shown.current.has(id)) continue;
        const c = list[0];
        const rooms = list.map((x) => x.roomNo).join(', ');
        const why = c.overdueDays > 0 ? `${c.overdueDays} day${c.overdueDays === 1 ? '' : 's'} overdue` : c.pastTime ? `checkout time ${checkoutTimeLabel(policy.time)} passed` : 'next guest is due';
        const title = `Room ${rooms}: check out ${c.staying.guestName} first`;
        toast.warning(title, { description: `Not checked out · ${why}.`, duration: 15000, action: { label: 'Dashboard', onClick: () => setSection('dashboard') } });
        try {
          if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body: `Not checked out · ${why}.` });
          else if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
        } catch {
          /* no system notifications */
        }
      }
      shown.current = new Set(keys);
    };
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, [bookings, policy, setSection]);

  return null;
}
