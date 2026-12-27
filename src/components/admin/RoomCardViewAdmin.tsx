import { useEffect, useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { toast } from 'sonner';
import { saveRoomCardView, startCheckoutPolicySync, useRoomCardView } from '@/lib/appSettings';
import { ROOM_CARD_VIEWS, type RoomCardView } from '@/utils/roomMarks';

/** Admin → Room cards (27 Dec 2026): which cards to show, on every device. */
export const RoomCardViewAdmin = () => {
  const view = useRoomCardView();
  const [busy, setBusy] = useState(false);
  useEffect(() => startCheckoutPolicySync(), []);

  const save = async (v: RoomCardView) => {
    setBusy(true);
    try {
      await saveRoomCardView(v);
      toast.success('Room cards changed on every device.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <LayoutGrid className="w-5 h-5 text-primary" /> Room cards
        </h3>
        <p className="text-sm text-muted-foreground mt-1">What the Room Cards page shows. Same on every device.</p>
      </div>
      <div role="radiogroup" aria-label="Room cards" className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {ROOM_CARD_VIEWS.map((o) => (
          <label key={o.id} className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer ${view === o.id ? 'border-primary bg-secondary' : 'border-border'}`}>
            <input type="radio" name="room-card-view" className="h-4 w-4" checked={view === o.id} disabled={busy} onChange={() => void save(o.id)} />
            <span>
              <span className="font-semibold block text-sm">{o.label}</span>
              <span className="text-xs text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
};
