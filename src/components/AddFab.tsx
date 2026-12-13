import { useState } from 'react';
import { CalendarPlus, Link2, Plus, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/store/useStore';
import { createRequest, openWhatsApp, requestLink, requestMessage } from '@/lib/onlineBookings';

/**
 * The "+" button (14 Dec 2026), like the phone's: bottom-right on every
 * screen, opens New booking or Reserve booking (send the guest a link).
 */
export function AddFab() {
  const section = useStore((s) => s.currentSection);
  const setSection = useStore((s) => s.setSection);
  const hotel = useStore((s) => s.invoiceSettings?.hotel_name || '');
  const [open, setOpen] = useState(false);
  const [reserve, setReserve] = useState(false);
  const [mobile, setMobile] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  if (section === 'registration') return null;

  const send = async () => {
    setBusy(true);
    try {
      const { token } = await createRequest(mobile, name, hotel);
      await openWhatsApp(mobile, requestMessage(name, hotel, requestLink(token)));
      toast.success('Reserve link ready in WhatsApp. Press Send there. The answers show in Online Bookings.');
      setMobile('');
      setName('');
      setReserve(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {open && <div className="fixed inset-0 z-[29] bg-background/60 backdrop-blur-[1px] animate-fade-in" onClick={() => setOpen(false)} />}
      <div className="fixed bottom-6 right-6 z-30 flex flex-col items-end gap-3">
        {open && (
          <>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setReserve(true);
              }}
              style={{ animationDelay: "60ms" }}
              className="flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm font-bold shadow-lg animate-pop-up hover:bg-secondary"
            >
              <Link2 className="h-4 w-4 text-status-reserved" /> Reserve booking
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSection('registration');
              }}
              className="flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm font-bold shadow-lg animate-pop-up hover:bg-secondary"
            >
              <CalendarPlus className="h-4 w-4 text-primary" /> New booking
            </button>
          </>
        )}
        <button
          type="button"
          aria-label={open ? 'Close' : 'Add a booking'}
          onClick={() => setOpen((o) => !o)}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl transition-transform hover:scale-105 active:scale-95"
        >
          <Plus className={`h-7 w-7 transition-transform ${open ? 'rotate-45' : ''}`} />
        </button>
      </div>

      {reserve && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm animate-fade-in" onClick={() => setReserve(false)}>
          <div className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-2xl animate-pop-up" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center">
              <h3 className="text-lg font-bold">Reserve booking</h3>
              <button type="button" onClick={() => setReserve(false)} className="ml-auto rounded p-1 hover:bg-secondary" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-3 text-sm text-muted-foreground">The guest gets a WhatsApp link to fill their details (adults, children, ID photo). You then set the dates, room, total and advance in Online Bookings.</p>
            <div className="space-y-2">
              <input className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder="Guest's mobile" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} autoFocus />
              <input className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
              <button
                type="button"
                disabled={busy || mobile.replace(/\D/g, '').length < 10}
                onClick={() => void send()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 font-bold text-primary-foreground disabled:opacity-50"
              >
                <Send className="h-4 w-4" /> {busy ? 'Sending…' : 'Send link on WhatsApp'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
