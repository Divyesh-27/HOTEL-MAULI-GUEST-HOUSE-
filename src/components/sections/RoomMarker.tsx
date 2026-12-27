import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, CalendarDays, Minus, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';
import { clearRoomMark, saveRoomMark, startPurchaseSync, useInventory } from '@/lib/purchaseStore';
import { addDays, formatDayLabel, todayStr } from '@/utils/roomDayStatus';
import { checkMark, markDayLabel, markOn, MAX_MARK_DAYS, type MarkKind } from '@/utils/roomMarks';

const CATEGORY_ORDER = ['AC', 'Air Cooled', 'Hall'];

/** Room Marker (27 Dec 2026): mark rooms by hand. Separate from bookings. */
const RoomMarker = () => {
  const rooms = useStore((s) => s.rooms);
  const roomCardsDate = useStore((s) => s.roomCardsDate);
  const setRoomCardsDate = useStore((s) => s.setRoomCardsDate);
  const marks = useInventory((s) => s.marks);
  const today = todayStr();
  const date = roomCardsDate || today;
  const [openRoom, setOpenRoom] = useState<string | null>(null);
  const [days, setDays] = useState(1);

  useEffect(() => startPurchaseSync(), []);
  useEffect(() => {
    if (!openRoom) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenRoom(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openRoom]);

  const byRoom = useMemo(() => new Map(rooms.map((r) => [r.roomNo, markOn(marks, r.roomNo, date)])), [rooms, marks, date]);
  const count = (k?: MarkKind) => [...byRoom.values()].filter((m) => m?.mark === k).length;
  const groups = useMemo(() => {
    const order = [...new Set([...CATEGORY_ORDER, ...rooms.map((r) => r.category)])];
    return order.map((cat) => ({ cat, rooms: rooms.filter((r) => r.category === cat) })).filter((g) => g.rooms.length);
  }, [rooms]);

  const current = openRoom ? byRoom.get(openRoom) : undefined;
  const start = current?.start_date ?? date;

  const save = async (mark: MarkKind) => {
    if (!openRoom) return;
    const wrong = checkMark(marks, openRoom, start, days, current?.id);
    if (wrong) return void toast.error(wrong);
    await saveRoomMark({ ...current, room_no: openRoom, start_date: start, days, mark });
    setOpenRoom(null);
  };
  const clear = async () => {
    if (current) await clearRoomMark(current);
    setOpenRoom(null);
  };

  const navBtn = 'p-2 rounded-lg border border-border hover:bg-secondary transition-colors';
  const stepBtn = 'w-12 h-12 rounded-lg border border-border bg-background hover:bg-secondary flex items-center justify-center disabled:opacity-40';

  return (
    <div className="animate-fade-in">
      <div className="bg-card rounded-xl shadow-sm border border-border p-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setRoomCardsDate(addDays(date, -1))} className={navBtn} title="Previous day">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="min-w-[9.5rem] text-center">
            <p className="font-bold text-lg text-foreground font-mono">{formatDayLabel(date)}</p>
            <p className="text-[11px] text-muted-foreground">{date === today ? 'Today' : date < today ? 'Past day' : 'Upcoming'}</p>
          </div>
          <button type="button" onClick={() => setRoomCardsDate(addDays(date, 1))} className={navBtn} title="Next day">
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setRoomCardsDate(today)}
            disabled={date === today}
            className="ml-1 px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-bold hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            Today
          </button>
        </div>
        <label className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <CalendarDays className="w-4 h-4" />
          <input
            type="date"
            aria-label="Go to date"
            value={date}
            onChange={(e) => e.target.value && setRoomCardsDate(e.target.value)}
            className="h-9 px-2 border rounded text-sm bg-background text-foreground"
          />
        </label>
        <div className="flex items-center gap-4 text-sm font-semibold">
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm status-available" /> Empty <span className="font-mono">{count()}</span></span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm status-reserved" /> Reserved <span className="font-mono">{count('Reserved')}</span></span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm status-occupied" /> Occupied <span className="font-mono">{count('Occupied')}</span></span>
        </div>
      </div>

      <div className="bg-card rounded-xl shadow-sm border border-border p-6 space-y-6">
        <p className="text-sm text-muted-foreground">Click a room to mark it. These marks are only for you to see; they do not change bookings, billing or free rooms.</p>
        {rooms.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">No rooms yet. Add rooms in Admin Controls.</p>}
        {groups.map(({ cat, rooms: catRooms }) => (
          <div key={cat}>
            <h4 className="font-bold text-sm text-muted-foreground uppercase mb-3 border-b pb-1">{cat}</h4>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {catRooms.map((room) => {
                const m = byRoom.get(room.roomNo);
                return (
                  <button
                    type="button"
                    key={room.roomNo}
                    onClick={() => {
                      setDays(m?.days ?? 1);
                      setOpenRoom(room.roomNo);
                    }}
                    className={cn(
                      'room-card w-full min-h-[96px] justify-center cursor-pointer hover:scale-105',
                      m?.mark === 'Occupied' ? 'status-occupied text-white border-transparent' : m ? 'status-reserved text-white border-transparent' : 'bg-background border-border text-foreground',
                    )}
                  >
                    <span className="font-bold text-2xl">{room.roomNo}</span>
                    <span className="text-sm font-bold">{m?.mark ?? 'Empty'}</span>
                    {m && <span className="text-xs">{markDayLabel(m, date)}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {openRoom &&
        createPortal(
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setOpenRoom(null)}>
            <div role="dialog" aria-modal="true" aria-label={`Mark room ${openRoom}`} onClick={(e) => e.stopPropagation()} className="bg-card text-card-foreground w-full max-w-sm rounded-xl border border-border shadow-xl p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-xl font-bold">Room {openRoom}</h3>
                  <p className="text-sm text-muted-foreground">
                    From {formatDayLabel(start)}
                    {current ? ` • now ${current.mark}` : ''}
                  </p>
                </div>
                <button type="button" aria-label="Close" onClick={() => setOpenRoom(null)} className="p-2 rounded-lg hover:bg-secondary">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex items-center justify-center gap-4">
                <button type="button" aria-label="Fewer days" disabled={days <= 1} onClick={() => setDays(days - 1)} className={stepBtn}>
                  <Minus className="w-5 h-5" />
                </button>
                <span className="text-2xl font-bold min-w-[6rem] text-center">
                  {days} {days === 1 ? 'day' : 'days'}
                </span>
                <button type="button" aria-label="More days" disabled={days >= MAX_MARK_DAYS} onClick={() => setDays(days + 1)} className={stepBtn}>
                  <Plus className="w-5 h-5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => void save('Reserved')} className="h-14 rounded-lg text-white font-bold status-reserved hover:opacity-90">
                  Reserved
                </button>
                <button type="button" onClick={() => void save('Occupied')} className="h-14 rounded-lg text-white font-bold status-occupied hover:opacity-90">
                  Occupied
                </button>
              </div>
              {current && (
                <button type="button" onClick={() => void clear()} className="w-full h-12 rounded-lg border border-border font-bold hover:bg-secondary">
                  Make empty{current.days > 1 ? ` (all ${current.days} days)` : ''}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default RoomMarker;
