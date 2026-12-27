import { useEffect, useState } from 'react';
import { startCheckoutPolicySync, useRoomCardView } from '@/lib/appSettings';
import RoomCards from './RoomCards';
import RoomMarker from './RoomMarker';

/** Room Cards page: the normal cards, the Room Marker, or a switch between them (Admin → Room cards). */
const RoomCardsSection = () => {
  const view = useRoomCardView();
  const [tab, setTab] = useState<'normal' | 'marker'>('normal');
  useEffect(() => startCheckoutPolicySync(), []);
  const shown = view === 'both' ? tab : view;
  return (
    <>
      {view === 'both' && (
        <div role="tablist" aria-label="Room cards" className="inline-flex rounded-xl p-1 mb-4 bg-secondary border border-border">
          {([['normal', 'Normal cards'], ['marker', 'Room Marker']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={shown === id}
              onClick={() => setTab(id)}
              className={`px-5 h-10 rounded-lg text-sm font-bold transition-colors ${shown === id ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-background'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {shown === 'marker' ? <RoomMarker /> : <RoomCards />}
    </>
  );
};

export default RoomCardsSection;
