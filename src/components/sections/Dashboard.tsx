import { confirmMissingDetails } from '@/utils/checkInReminder';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '@/store/useStore';
import { Bed, CheckCircle, Sparkles, Wrench, CalendarClock, Edit, LogOut, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import GuestDetailsModal from '../modals/GuestDetailsModal'; // Import the Modal
import { Booking } from '@/types';
import { toast } from 'sonner';
import { normalizeToDayStr, getCheckoutDayStr, getCheckoutFirst, checkoutTimeLabel, isStayDueOut } from '@/utils/availabilityUtils';
import { useCheckoutPolicy } from '@/lib/appSettings';

import { useShallow } from 'zustand/react/shallow';
import { getActiveRateMode, getRoomRateForMode } from '@/utils/rateModeUtils';

type FilterType = 'all' | 'occupied' | 'available' | 'reserved' | 'cleaning' | 'maintenance';

const Dashboard = () => {
  const { 
    rooms, bookings, roomStatus, currentFilter, setFilter, setSection, 
    markCleaned, markAllCleaned, getRoomStatus, getOccupiedRooms, getReservedRooms,
    getAvailableRooms, convertReservationToCheckIn, updateBooking,
    rateModes, activeRateModeId, roomModeRates
  } = useStore(useShallow(state => ({
    rooms: state.rooms, bookings: state.bookings, roomStatus: state.roomStatus,
    currentFilter: state.currentFilter, setFilter: state.setFilter, setSection: state.setSection,
    markCleaned: state.markCleaned, markAllCleaned: state.markAllCleaned, getRoomStatus: state.getRoomStatus, 
    getOccupiedRooms: state.getOccupiedRooms, getReservedRooms: state.getReservedRooms, 
    getAvailableRooms: state.getAvailableRooms, convertReservationToCheckIn: state.convertReservationToCheckIn, 
    updateBooking: state.updateBooking,
    rateModes: state.rateModes, activeRateModeId: state.activeRateModeId, roomModeRates: state.roomModeRates
  })));

  // Season / rate mode currently used for new bookings
  const activeRateMode = getActiveRateMode({ rooms, rateModes, activeRateModeId });

  // Local state for the modal
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);

  // Calculate stats using centralized Today status checks
  const occupied = getOccupiedRooms().length;
  const reserved = getReservedRooms().length;
  const available = getAvailableRooms().length;
  const maintenance = Object.values(roomStatus).filter(s => s === 'maintenance').length;
  const cleaning = Object.values(roomStatus).filter(s => s === 'cleaning').length;

  // Checkout first (14 Dec 2026): still in after the checkout time, past the checkout day, or the next guest is due.
  // The rooms stay counted as occupied too. Re-checked every minute so rooms appear at the checkout time.
  const policy = useCheckoutPolicy();
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const t = setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 30_000);
    return () => clearInterval(t);
  }, []);
  const checkoutFirst = useMemo(() => getCheckoutFirst(bookings, new Date(), policy), [bookings, policy, minute]);
  const checkoutFirstRooms = useMemo(() => new Set(checkoutFirst.map((c) => c.roomNo)), [checkoutFirst]);
  const [showCheckoutFirst, setShowCheckoutFirst] = useState(true);

  const stats = [
    { id: 'occupied', label: 'Occupied', count: occupied, icon: Bed, color: 'text-status-occupied', borderColor: 'hover:border-status-occupied' },
    { id: 'reserved', label: 'Reserved', count: reserved, icon: CalendarClock, color: 'text-status-reserved', borderColor: 'hover:border-status-reserved' },
    { id: 'available', label: 'Available', count: available, icon: CheckCircle, color: 'text-status-available', borderColor: 'hover:border-status-available' },
    { id: 'cleaning', label: 'Cleaning', count: cleaning, icon: Sparkles, color: 'text-status-cleaning', borderColor: 'hover:border-status-cleaning' },
    { id: 'maintenance', label: 'Maintenance', count: maintenance, icon: Wrench, color: 'text-status-maintenance', borderColor: 'hover:border-status-maintenance' },
  ];

  const categories: ('AC' | 'Air Cooled' | 'Hall')[] = ['AC', 'Air Cooled', 'Hall'];

  const getFilterLabel = () => {
    const labels: Record<string, string> = {
      all: '(Showing All)',
      occupied: '(Occupied Only)',
      reserved: '(Reserved Only)',
      available: '(Available Only)',
      maintenance: '(Maintenance Only)',
      cleaning: '(Cleaning Required)',
    };
    return labels[currentFilter] || '';
  };

  const handleRoomClick = (roomNo: string) => {
    const status = getRoomStatus(roomNo);
    // markCleaned / convertReservationToCheckIn queue their own cloud uploads.
    if (status === 'cleaning') {
      if (confirm(`Mark Room ${roomNo} as Cleaned and Available?`)) {
        markCleaned(roomNo);
      }
    } else if (status === 'reserved') {
      const booking = bookings.find(b => b.roomNos.includes(roomNo) && b.isReservation);
      if (booking && confirm(`Convert reservation for ${booking.guestName} to Check-In now?`) && confirmMissingDetails(booking)) {
        convertReservationToCheckIn(booking.id);
      }
    } else if (status === 'occupied') {
      setSection('billing');
    }
  };

  const handleMarkAllClean = () => {
    const toClean = Object.keys(roomStatus).filter(r => roomStatus[r] === 'cleaning').sort();
    if (toClean.length === 0) return;
    if (!confirm(`Mark ${toClean.length} room${toClean.length > 1 ? 's' : ''} as Cleaned and Available?\n\nRooms: ${toClean.join(', ')}`)) return;
    const cleaned = markAllCleaned();
    toast.success(`${cleaned.length} room${cleaned.length > 1 ? 's' : ''} marked clean: ${cleaned.sort().join(', ')}`);
  };

  const getBookingForRoom = (roomNo: string) => {
    const todayStr = normalizeToDayStr(new Date());
    return bookings.find(b => {
      if (!b.roomNos.includes(roomNo)) return false;
      const bIn = normalizeToDayStr(b.checkIn);
      const bOut = getCheckoutDayStr(b.checkIn, b.days || 1);
      // A guest past their checkout day who is still in counts too.
      return (todayStr >= bIn && todayStr < bOut) || isStayDueOut(b, todayStr);
    });
  };

  // Handler to open the Edit Modal
  const handleEditClick = (e: React.MouseEvent, roomNo: string) => {
    e.stopPropagation(); // Stop it from opening Billing
    const booking = getBookingForRoom(roomNo);
    if (booking) {
      setSelectedBooking(booking);
      setShowDetailsModal(true);
    }
  };

  const handleUpdateBooking = (updatedData: any) => {
    if (updateBooking) {
      updateBooking(updatedData); // Call store action
      setShowDetailsModal(false);
    } else {
      alert("Error: updateBooking function missing in store.");
    }
  };

  return (
    <div className="animate-fade-in relative">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-4 mb-8">
        <div
          onClick={() => setShowCheckoutFirst((v) => !v)}
          className={cn('stat-card hover:border-amber-500', checkoutFirst.length > 0 && 'border-amber-500/70 bg-amber-500/5')}
          title={policy.enabled ? `Guests still in after ${checkoutTimeLabel(policy.time)} on their last day, past their checkout day, or with the next guest due` : 'Guests past their checkout day, or with the next guest due'}
        >
          <div className="flex justify-between items-center">
            <div>
              <p className="text-xs text-muted-foreground uppercase font-bold">Checkout first</p>
              <p className={cn('text-3xl font-bold text-amber-500', checkoutFirst.length > 0 && 'animate-pulse')}>{checkoutFirstRooms.size}</p>
            </div>
            <LogOut className="w-8 h-8 opacity-30 text-amber-500" />
          </div>
        </div>
        {stats.map((stat) => (
          <div
            key={stat.id}
            onClick={() => setFilter(stat.id as FilterType)}
            className={cn('stat-card', stat.borderColor)}
          >
            <div className="flex justify-between items-center">
              <div>
                <p className="text-xs text-muted-foreground uppercase font-bold">{stat.label}</p>
                <p className={cn('text-3xl font-bold', stat.color)}>{stat.count}</p>
              </div>
              <stat.icon className={cn('w-8 h-8 opacity-30', stat.color)} />
            </div>
          </div>
        ))}
      </div>

      {/* Checkout first list */}
      {showCheckoutFirst && checkoutFirst.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-xl border border-amber-500/50 bg-amber-500/5 animate-fade-in">
          <div className="flex items-center gap-2 px-4 pt-3 pb-1 text-sm font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
            <LogOut className="w-4 h-4" /> Checkout first
            <span className="ml-auto text-xs font-normal normal-case text-muted-foreground">
              {policy.enabled ? `Checkout time ${checkoutTimeLabel(policy.time)} · change in Admin → Season Rates` : 'Checkout time off · Admin → Season Rates'}
            </span>
          </div>
          {checkoutFirst.map((c) => (
            <button
              key={`${c.roomNo}:${c.staying.id}`}
              type="button"
              onClick={() => {
                setSelectedBooking(c.staying);
                setShowDetailsModal(true);
              }}
              className="flex w-full items-center gap-3 border-t border-amber-500/20 px-4 py-3 text-left first:border-t-0 hover:bg-amber-500/10 transition-colors"
            >
              <span className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-lg font-bold tabular-nums">{c.roomNo}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{c.staying.guestName} not checked out</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {[
                    c.overdueDays > 0 ? `${c.overdueDays} day${c.overdueDays === 1 ? '' : 's'} overdue` : c.pastTime ? `Checkout time ${checkoutTimeLabel(policy.time)} passed` : '',
                    c.arriving ? `${c.arriving.guestName} arrives ${normalizeToDayStr(c.arriving.checkIn).split('-').reverse().join('-')}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">Open to bill & check out</span>
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}

      {/* Room Grid */}
      <div className="bg-card rounded-xl shadow-sm border border-border p-6">
        <div className="flex justify-between items-center mb-4 border-b pb-2">
          <h3 className="font-bold text-foreground">
            Room Status 
            <span className="text-xs font-normal text-muted-foreground ml-2">{getFilterLabel()}</span>
            <span
              className="ml-3 px-2 py-0.5 rounded-full text-[11px] font-bold bg-primary/10 text-primary border border-primary/20 align-middle"
              title="Room rates shown are for the active rate mode. Change it in Admin → Season Rates."
            >
              Rate Mode: {activeRateMode.name}
            </span>
          </h3>
          <div className="flex items-center gap-2">
            {cleaning > 0 && (
              <button
                onClick={handleMarkAllClean}
                className="flex items-center gap-1.5 text-xs font-bold text-white status-cleaning px-3 py-1 rounded hover:opacity-90 transition-opacity"
                title="Mark every room that needs cleaning as cleaned and available"
              >
                <Sparkles className="w-3.5 h-3.5" /> Mark All Clean ({cleaning})
              </button>
            )}
            <button
              onClick={() => setFilter('all')}
              className="text-xs bg-secondary px-3 py-1 rounded hover:bg-secondary/80 transition-colors"
            >
              Show All
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-4 mb-6 text-xs font-medium">
          <span className="flex items-center"><span className="w-3 h-3 status-available rounded-sm mr-1" /> Available</span>
          <span className="flex items-center"><span className="w-3 h-3 status-occupied rounded-sm mr-1" /> Occupied (Click to Bill, Icon to Edit)</span>
          <span className="flex items-center"><span className="w-3 h-3 status-reserved rounded-sm mr-1" /> Reserved (Click to Check In)</span>
          <span className="flex items-center"><span className="w-3 h-3 status-cleaning rounded-sm mr-1" /> Cleaning (Click to Clear)</span>
          <span className="flex items-center"><span className="w-3 h-3 status-maintenance rounded-sm mr-1" /> Maintenance</span>
        </div>

        {/* Rooms by Category */}
        <div className="space-y-6">
          {categories.map((cat) => {
            const catRooms = rooms.filter(r => r.category === cat);
            if (catRooms.length === 0) return null;

            const filteredRooms = catRooms.filter(r => {
              if (currentFilter === 'all') return true;
              return getRoomStatus(r.roomNo) === currentFilter;
            });

            if (filteredRooms.length === 0 && currentFilter !== 'all') return null;

            return (
              <div key={cat}>
                <h4 className="font-bold text-sm text-muted-foreground uppercase mb-3 border-b pb-1">{cat}</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                  {(currentFilter === 'all' ? catRooms : filteredRooms).map((room) => {
                    const status = getRoomStatus(room.roomNo);
                    const booking = getBookingForRoom(room.roomNo);
                    
                    if (currentFilter !== 'all' && status !== currentFilter) return null;

                    return (
                      <div
                        key={room.roomNo}
                        onClick={() => handleRoomClick(room.roomNo)}
                        className={cn(
                          'room-card animate-scale-in group relative', // Added group and relative
                          `room-card-${status}`,
                          (status === 'cleaning' || status === 'reserved' || status === 'occupied') && 'cursor-pointer hover:scale-105',
                          checkoutFirstRooms.has(room.roomNo) && 'ring-2 ring-amber-500 ring-offset-1 ring-offset-background'
                        )}
                        title={checkoutFirstRooms.has(room.roomNo) ? 'Checkout first: guest still in' : undefined}
                      >
                        {checkoutFirstRooms.has(room.roomNo) && (
                          <span className="absolute left-2 top-2 h-2 w-2 rounded-full bg-amber-500 animate-pulse" aria-hidden />
                        )}
                        {/* Edit Button for Occupied Rooms */}
                        {status === 'occupied' && (
                          <button
                            onClick={(e) => handleEditClick(e, room.roomNo)}
                            className="absolute top-2 right-2 z-10 p-1 bg-white/20 hover:bg-white/50 rounded-full transition-colors"
                            title="Edit Details"
                          >
                            <Edit className="w-3 h-3 text-foreground" />
                          </button>
                        )}
                        
                        {/* Status Dot (Only if not occupied, since we have the edit button there now) */}
                        {status !== 'occupied' && (
                          <div className={cn(
                            'absolute top-2 right-2 w-2 h-2 rounded-full',
                            `status-${status}`
                          )} />
                        )}

                        <p className="font-bold text-lg text-foreground">{room.roomNo}</p>
                        <p className="text-xs text-muted-foreground truncate w-full">
                          {booking ? booking.guestName : status === 'maintenance' ? 'Maintenance' : status === 'cleaning' ? 'Cleaning Required' : 'Available'}
                        </p>
                        <p className="text-xs text-muted mt-1">
                          {room.bedType} · ₹{getRoomRateForMode(room, activeRateMode.id, roomModeRates)}
                        </p>
                        {booking?.isReservation && (
                          <span className="text-[11px] bg-status-reserved text-white px-1 rounded mt-1">RESERVED</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Render the Modal */}
      {showDetailsModal && selectedBooking && (
        <GuestDetailsModal 
          data={selectedBooking} 
          onClose={() => setShowDetailsModal(false)} 
          onUpdate={handleUpdateBooking}
        />
      )}
    </div>
  );
};

export default Dashboard;