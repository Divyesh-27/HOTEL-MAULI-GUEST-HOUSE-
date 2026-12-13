import { useMemo, useState, type CSSProperties } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, LogIn, Plus, Receipt, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import type { Booking, HistoryRecord, Room } from '@/types';
import { cn } from '@/lib/utils';
import { toLocalDateString } from '@/utils/dateUtils';
import { addDays, formatDayLabel, roomStatusForDay, type RoomDayStatus } from '@/utils/roomDayStatus';
import { monthShort, rangeLabel, rowSegments, SPAN, weekdayShort, windowDays } from '@/utils/calendarTimeline';
import { confirmMissingDetails } from '@/utils/checkInReminder';
import GuestDetailsModal from '@/components/modals/GuestDetailsModal';
import BillingModal from './BillingModal';

const ROOM_W = 64;
const CELL_MIN = 40;
const ROW_H = 48;

type Picked =
  | { kind: 'booking'; booking: Booking | HistoryRecord; fromHistory: boolean }
  | { kind: 'free'; room: Room; date: string }
  | null;

/**
 * Calendar (14 Dec 2026): the same view as the phone. Rooms down the side,
 * 30 days across, one coloured bar per stay with the guest's name. Click a bar
 * for the booking (details, check in, check out); click a free day to book it.
 */
const Calendar = () => {
  const { rooms, bookings, history, roomStatus, setSection, setPrefilledRegistration, convertReservationToCheckIn, updateBooking, updateHistory } = useStore(
    useShallow((s) => ({
      rooms: s.rooms,
      bookings: s.bookings,
      history: s.history,
      roomStatus: s.roomStatus,
      setSection: s.setSection,
      setPrefilledRegistration: s.setPrefilledRegistration,
      convertReservationToCheckIn: s.convertReservationToCheckIn,
      updateBooking: s.updateBooking,
      updateHistory: s.updateHistory,
    })),
  );
  const today = toLocalDateString(new Date());
  const [start, setStart] = useState(today);
  const [picked, setPicked] = useState<Picked>(null);
  const [checkout, setCheckout] = useState<Booking | null>(null);

  const days = useMemo(() => windowDays(start, SPAN), [start]);
  const rows = useMemo(
    () =>
      rooms.map((room) => ({
        room,
        statuses: days.map((d) => roomStatusForDay(room, d, bookings, history, roomStatus as Record<string, string | undefined>)),
      })),
    [rooms, days, bookings, history, roomStatus],
  );
  const segments = useMemo(() => rows.map((r) => rowSegments(days, r.statuses)), [rows, days]);

  const gridStyle: CSSProperties = { display: 'grid', gridTemplateColumns: `${ROOM_W}px repeat(${SPAN}, minmax(${CELL_MIN}px, 1fr))` };

  // Month picker: this month back 12 and forward 24.
  const monthOptions = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 37 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 12 + i, 1);
      const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
      return { value, label: `${monthShort(d.getMonth() + 1)} ${d.getFullYear()}` };
    });
  }, []);

  const book = (room: Room, date: string, isReservation: boolean) => {
    setPicked(null);
    setPrefilledRegistration({
      roomNos: [room.roomNo],
      checkIn: isReservation ? `${date}T12:00` : `${date}T${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`,
      isReservation,
      returnTo: 'calendar',
    });
    setSection('registration');
  };

  const checkIn = (b: Booking) => {
    if (!window.confirm(`Convert reservation for ${b.guestName} to Check-In now?`)) return;
    if (!confirmMissingDetails(b)) return;
    convertReservationToCheckIn(b.id);
    setPicked(null);
  };

  const pickedBooking = picked?.kind === 'booking' ? picked : null;
  const active = pickedBooking && !pickedBooking.fromHistory ? (pickedBooking.booking as Booking) : null;

  return (
    <div className="animate-fade-in space-y-4">
      <div className="w-full rounded-xl border border-border bg-card shadow-sm">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" />
            <h3 className="text-xl font-bold tracking-tight text-foreground">{rangeLabel(days)}</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setStart(today)}
              disabled={start === today}
              className="rounded-md border border-border px-3 py-2 text-sm font-semibold hover:bg-secondary disabled:opacity-40"
            >
              Today
            </button>
            <select
              aria-label="Pick a month"
              value={monthOptions.some((m) => m.value === start) ? start : ''}
              onChange={(e) => e.target.value && setStart(e.target.value)}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            >
              <option value="">Pick a month…</option>
              {monthOptions.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <div className="flex rounded-md border border-border bg-secondary p-1">
              <button aria-label="Previous 30 days" onClick={() => setStart((d) => addDays(d, -SPAN))} className="rounded p-1 transition-colors hover:bg-background">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button aria-label="Next 30 days" onClick={() => setStart((d) => addDays(d, SPAN))} className="rounded p-1 transition-colors hover:bg-background">
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {rooms.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">No rooms yet. Add rooms in Admin Controls.</p>
        ) : (
          <div className="max-h-[calc(100vh-230px)] overflow-auto">
            <div style={{ minWidth: ROOM_W + SPAN * CELL_MIN }}>
              {/* Day header */}
              <div className="sticky top-0 z-30 border-b border-border bg-card" style={gridStyle}>
                <div className="sticky left-0 z-40 flex items-end border-r border-border bg-card px-2 pb-1 text-[11px] font-semibold uppercase text-muted-foreground">Room</div>
                {days.map((d) => {
                  const isToday = d === today;
                  return (
                    <div key={d} className={cn('py-1 text-center', isToday && 'text-primary')}>
                      <div className={cn('text-[11px] font-medium', !isToday && 'text-muted-foreground')}>{d.endsWith('-01') ? monthShort(Number(d.slice(5, 7))) : weekdayShort(d)}</div>
                      <div className={cn('mx-auto flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold', isToday && 'bg-primary text-primary-foreground')}>{Number(d.slice(8, 10))}</div>
                    </div>
                  );
                })}
              </div>

              {/* One row per room */}
              {rows.map(({ room }, ri) => (
                <div key={room.roomNo} className="border-b border-border" style={{ ...gridStyle, height: ROW_H }}>
                  <div className="sticky left-0 z-20 flex items-center border-r border-border bg-card px-2 text-base font-bold" style={{ gridRow: 1, gridColumn: 1 }}>
                    {room.roomNo}
                  </div>
                  {days.map((d, di) => (d === today ? <div key={`t-${d}`} className="bg-primary/10" style={{ gridRow: 1, gridColumn: di + 2 }} aria-hidden /> : null))}
                  {segments[ri].map((seg) => {
                    const col = { gridRow: 1, gridColumn: `${seg.start + 2} / span ${seg.kind === 'free' ? 1 : seg.span}` };
                    if (seg.kind === 'free') {
                      const past = seg.date < today;
                      if (past) return <div key={seg.start} style={col} className={seg.cleaning ? 'bg-status-cleaning/10' : ''} />;
                      return (
                        <button
                          key={seg.start}
                          type="button"
                          style={col}
                          title={`Room ${room.roomNo}, free on ${formatDayLabel(seg.date)}. Click to book.`}
                          onClick={() => setPicked({ kind: 'free', room, date: seg.date })}
                          className={cn('group flex items-center justify-center hover:bg-primary/10', seg.cleaning && 'bg-status-cleaning/10')}
                        >
                          <Plus className="h-4 w-4 text-muted-foreground/20 group-hover:text-primary" />
                        </button>
                      );
                    }
                    if (seg.kind === 'blocked') {
                      return (
                        <div key={seg.start} style={col} className="flex items-center px-0.5 py-2">
                          <div className="flex h-full w-full items-center rounded-md bg-status-maintenance px-2 text-xs font-semibold text-white opacity-60">
                            <span className="truncate">Maintenance</span>
                          </div>
                        </div>
                      );
                    }
                    const st: RoomDayStatus = seg.status;
                    const b = st.booking!;
                    const checkedOut = !!st.fromHistory;
                    const bg = st.dueOut ? 'bg-amber-500' : checkedOut || st.state === 'occupied' ? 'bg-status-occupied' : 'bg-status-reserved';
                    const nights = st.nights ?? 1;
                    return (
                      <button
                        key={seg.start}
                        type="button"
                        style={col}
                        title={`${b.guestName || 'Guest'} · room ${room.roomNo} · ${checkedOut ? 'checked out' : st.state} · ${nights} night${nights === 1 ? '' : 's'} from ${formatDayLabel(b.checkIn.slice(0, 10))}`}
                        onClick={() => setPicked({ kind: 'booking', booking: b, fromHistory: checkedOut })}
                        className={cn('group z-10 flex min-w-0 items-stretch py-1.5 text-left', !seg.continuesBefore && 'pl-0.5', !seg.continuesAfter && 'pr-0.5')}
                      >
                        <span
                          style={{ animationDelay: `${Math.min(ri * 25, 300)}ms`, transformOrigin: 'left' }}
                          className={cn(
                            'flex min-w-0 flex-1 items-center gap-1 px-2 text-white shadow-sm transition-[filter,transform] animate-bar-in group-hover:brightness-110 group-active:scale-[0.98]',
                            bg,
                            seg.continuesBefore ? 'rounded-l-none' : 'rounded-l-lg',
                            seg.continuesAfter ? 'rounded-r-none' : 'rounded-r-lg',
                            checkedOut && 'opacity-55',
                          )}
                        >
                          {seg.continuesBefore && <ChevronLeft className="-ml-1 h-3.5 w-3.5 shrink-0" />}
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-tight">{b.guestName || 'Guest'}</span>
                          {seg.continuesAfter && <ChevronRight className="-mr-1 h-3.5 w-3.5 shrink-0" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Legend */}
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <Legend className="bg-status-occupied" label="Occupied" />
          <Legend className="bg-status-reserved" label="Reserved" />
          <Legend className="bg-status-occupied opacity-55" label="Checked out" />
          <Legend className="bg-amber-500" label="To be checked out" />
          <Legend className="bg-status-maintenance opacity-60" label="Maintenance" />
          <Legend className="bg-status-cleaning/30" label="Cleaning" />
          <span className="flex items-center gap-1.5">
            <Plus className="h-3 w-3" /> Click a free day to book
          </span>
        </div>
      </div>

      {/* Free day: check in (today) or reserve */}
      {picked?.kind === 'free' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm animate-fade-in" onClick={() => setPicked(null)}>
          <div className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-2xl animate-pop-up" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center">
              <h3 className="text-lg font-bold">
                Room {picked.room.roomNo} · {formatDayLabel(picked.date)}
              </h3>
              <button onClick={() => setPicked(null)} className="ml-auto rounded p-1 hover:bg-secondary" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2">
              {picked.date === today && (
                <button onClick={() => book(picked.room, picked.date, false)} className="flex w-full items-center gap-2 rounded-lg bg-status-occupied px-4 py-3 font-bold text-white hover:opacity-90">
                  <LogIn className="h-4 w-4" /> Check in now
                </button>
              )}
              <button onClick={() => book(picked.room, picked.date, true)} className="flex w-full items-center gap-2 rounded-lg bg-status-reserved px-4 py-3 font-bold text-white hover:opacity-90">
                <CalendarDays className="h-4 w-4" /> Reserve for {formatDayLabel(picked.date)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* A stay: the usual guest details, with check in / check out */}
      {pickedBooking && (
        <GuestDetailsModal
          data={pickedBooking.booking}
          onClose={() => setPicked(null)}
          onUpdate={(updated: Booking | HistoryRecord) => {
            if (pickedBooking.fromHistory) updateHistory(updated as HistoryRecord);
            else updateBooking(updated as Booking);
            setPicked(null);
          }}
          footerActions={
            active ? (
              active.isReservation ? (
                <button onClick={() => checkIn(active)} className="flex items-center gap-1 rounded bg-status-reserved px-4 py-2 text-sm font-bold text-white hover:opacity-90">
                  <LogIn className="h-4 w-4" /> Check In
                </button>
              ) : (
                <button
                  onClick={() => {
                    setCheckout(active);
                    setPicked(null);
                  }}
                  className="flex items-center gap-1 rounded bg-destructive px-4 py-2 text-sm font-bold text-destructive-foreground hover:opacity-90"
                >
                  <Receipt className="h-4 w-4" /> Check Out
                </button>
              )
            ) : null
          }
        />
      )}

      {checkout && <BillingModal booking={checkout} onClose={() => setCheckout(null)} />}
    </div>
  );
};

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('inline-block h-3 w-3 rounded-sm', className)} /> {label}
    </span>
  );
}

export default Calendar;
