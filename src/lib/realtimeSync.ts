/**
 * Supabase Realtime Synchronization Bridge — Phase 3
 * 
 * Subscribes to Supabase Realtime channels across all synchronized tables:
 * bookings, room_statuses, staff, staff_logs, invoice_settings, rooms,
 * room_categories, and room_bed_types.
 * 
 * Conflict rule: desktop wins. A phone change is applied unless the desktop
 * changed the same booking later, or it touches a past bill; then the desktop
 * copy is re-sent and the override is logged and shown, never dropped silently.
 * Rows stamped source 'desktop' are this computer's own uploads echoing back
 * and are ignored, so applying a change never queues it again.
 */
import { supabase, isSupabaseAvailable, hasCloudSession } from '@/lib/supabaseBridge';
import { useStore } from '@/store/useStore';
import { logSyncConflict } from '@/lib/syncEngine';
import {
  pushBookingToCloud, pushHistoryToCloud, pushRoomStatusToCloud, deleteRoomStatusFromCloud,
} from '@/lib/syncActions';
import { Booking, HistoryRecord, Room } from '@/types';
import { RealtimeChannel } from '@supabase/supabase-js';
import { toast } from 'sonner';
import { normalizeToDayStr, getCheckoutDayStr } from '@/utils/availabilityUtils';
import { toLocalDateString, toLocalDateTimeString } from '@/utils/dateUtils';

let activeChannel: RealtimeChannel | null = null;
let onlineListenerRegistered = false;

/**
 * Subscribe to Supabase Realtime changes across all tables.
 */
export function subscribeToRealtime() {
  if (!supabase || !isSupabaseAvailable()) {
    console.warn('[Realtime] Supabase bridge not available, skipping realtime subscription.');
    return;
  }

  unsubscribeFromRealtime();

  if (!onlineListenerRegistered && typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      console.log('[Realtime] Internet reconnected. Resubscribing to Supabase channels...');
      subscribeToRealtime();
    });
    onlineListenerRegistered = true;
  }

  const store = useStore.getState;

  activeChannel = supabase
    .channel('hotel-mauli-sync-bridge')
    // 1. Bookings & History changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, (payload) => {
      const { eventType, new: newRow, old: oldRow } = payload;
      const state = store();

      if (eventType === 'DELETE') {
        const deletedId = oldRow?.id || oldRow?.local_id;
        if (!deletedId) return;
        // Only active bookings follow a cloud delete; past bills stay on the desktop.
        if (state.bookings.some(b => b.id === deletedId)) {
          useStore.setState({ bookings: state.bookings.filter(b => b.id !== deletedId) });
        }
        return;
      }
      applyBookingRow(newRow as Record<string, any>);
    })
    // 2. Room Statuses changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_statuses' }, (payload) => {
      const { eventType, new: newRow, old: oldRow } = payload;
      if (eventType === 'DELETE') {
        // Without REPLICA IDENTITY FULL only the key arrives; the key is the room number.
        const roomNo = oldRow?.room_no || oldRow?.id;
        if (roomNo) store().applyRemoteRoomStatus(roomNo, null);
        return;
      }
      applyRoomStatusRow(newRow as Record<string, any>);
    })
    // 3. Rooms changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, (payload) => {
      const { eventType, new: newRow, old: oldRow } = payload;
      const state = store();
      if (isOwnEcho(newRow)) return;

      if (eventType === 'DELETE') {
        const roomNo = oldRow?.room_no;
        if (roomNo) useStore.setState({ rooms: state.rooms.filter(r => r.roomNo !== roomNo) });
        return;
      }

      if (newRow && newRow.room_no) {
        const roomObj: Room = {
          roomNo: newRow.room_no,
          category: newRow.category || 'AC',
          bedType: newRow.bed_type || 'Double Bed',
          rent: Number(newRow.rent || 0),
          roomName: newRow.room_name || undefined,
          roomType: newRow.room_type || undefined,
          floor: newRow.floor || undefined,
          description: newRow.description || undefined,
          updated_at: newRow.updated_at || new Date().toISOString(),
          version: newRow.version || 1,
          source: newRow.source || 'cloud',
        };

        const exists = state.rooms.some(r => r.roomNo === roomObj.roomNo);
        if (exists) {
          useStore.setState({ rooms: state.rooms.map(r => r.roomNo === roomObj.roomNo ? roomObj : r) });
        } else {
          useStore.setState({ rooms: [...state.rooms, roomObj] });
        }
      }
    })
    // 4. Staff changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff' }, (payload) => {
      const { eventType, new: newRow, old: oldRow } = payload;
      const state = store();
      if (isOwnEcho(newRow)) return;

      if (eventType === 'DELETE') {
        const name = oldRow?.name;
        if (name) useStore.setState({ staff: state.staff.filter(s => s.name !== name) });
        return;
      }

      if (newRow && newRow.name) {
        const staffObj = {
          name: newRow.name,
          role: newRow.role || 'Staff',
          salary: Number(newRow.salary || 0),
          updated_at: newRow.updated_at || new Date().toISOString(),
          version: newRow.version || 1,
          source: newRow.source || 'cloud',
        };
        const existingIdx = state.staff.findIndex(s => s.name === staffObj.name);
        if (existingIdx > -1) {
          const updated = [...state.staff];
          updated[existingIdx] = staffObj;
          useStore.setState({ staff: updated });
        } else {
          state.addStaff(staffObj);
        }
      }
    })
    // 5. Staff Logs changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_logs' }, (payload) => {
      const { eventType, new: newRow } = payload;
      const state = store();
      if (isOwnEcho(newRow)) return;

      if (eventType === 'INSERT' && newRow) {
        const exists = state.staffLogs.some(
          l => l.date === newRow.date && l.staff === newRow.staff && l.msg === newRow.msg
        );
        if (!exists) {
          state.addStaffLog({
            date: newRow.date,
            staff: newRow.staff,
            type: newRow.type as any,
            amount: Number(newRow.amount || 0),
            msg: newRow.msg || '',
            updated_at: newRow.created_at || newRow.updated_at || new Date().toISOString(),
            version: newRow.version || 1,
            source: newRow.source || 'cloud',
          });
        }
      }
    })
    // 6. Invoice Settings changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'invoice_settings' }, (payload) => {
      const { eventType, new: newRow } = payload;
      const state = store();
      if (isOwnEcho(newRow)) return;

      if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRow && (newRow.id === 'default-settings' || payload.new.id)) {
        state.updateInvoiceSettings({
          gst_enabled: newRow.gst_enabled ?? state.invoiceSettings.gst_enabled,
          gst_number: newRow.gst_number || state.invoiceSettings.gst_number,
          slab1_limit: Number(newRow.slab1_limit ?? state.invoiceSettings.slab1_limit),
          slab1_gst: Number(newRow.slab1_gst ?? state.invoiceSettings.slab1_gst),
          slab1_cgst: Number(newRow.slab1_cgst ?? state.invoiceSettings.slab1_cgst),
          slab1_sgst: Number(newRow.slab1_sgst ?? state.invoiceSettings.slab1_sgst),
          slab2_from: Number(newRow.slab2_from ?? state.invoiceSettings.slab2_from),
          slab2_to: Number(newRow.slab2_to ?? state.invoiceSettings.slab2_to),
          slab2_gst: Number(newRow.slab2_gst ?? state.invoiceSettings.slab2_gst),
          slab2_cgst: Number(newRow.slab2_cgst ?? state.invoiceSettings.slab2_cgst),
          slab2_sgst: Number(newRow.slab2_sgst ?? state.invoiceSettings.slab2_sgst),
          slab3_from: Number(newRow.slab3_from ?? state.invoiceSettings.slab3_from),
          slab3_gst: Number(newRow.slab3_gst ?? state.invoiceSettings.slab3_gst),
          slab3_cgst: Number(newRow.slab3_cgst ?? state.invoiceSettings.slab3_cgst),
          slab3_sgst: Number(newRow.slab3_sgst ?? state.invoiceSettings.slab3_sgst),
          show_gstin_advance: newRow.show_gstin_advance ?? state.invoiceSettings.show_gstin_advance,
          show_gstin_final: newRow.show_gstin_final ?? state.invoiceSettings.show_gstin_final,
          show_breakup_advance: newRow.show_breakup_advance ?? state.invoiceSettings.show_breakup_advance,
          show_breakup_final: newRow.show_breakup_final ?? state.invoiceSettings.show_breakup_final,
        });
      }
    })
    // 7. Categories changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_categories' }, (payload) => {
      const { eventType } = payload;
      const newRow = payload.new as Record<string, any> | undefined;
      const oldRow = payload.old as Record<string, any> | undefined;
      const state = store();
      if (eventType === 'DELETE' && oldRow?.name) {
        useStore.setState({ customCategories: state.customCategories.filter(c => c !== oldRow.name) });
      } else if (newRow && newRow.name && !state.customCategories.includes(newRow.name)) {
        useStore.setState({ customCategories: [...state.customCategories, newRow.name] });
      }
    })
    // 8. Bed Types changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_bed_types' }, (payload) => {
      const { eventType } = payload;
      const newRow = payload.new as Record<string, any> | undefined;
      const oldRow = payload.old as Record<string, any> | undefined;
      const state = store();
      if (eventType === 'DELETE' && oldRow?.name) {
        useStore.setState({ customBedTypes: state.customBedTypes.filter(b => b !== oldRow.name) });
      } else if (newRow && newRow.name && !state.customBedTypes.includes(newRow.name)) {
        useStore.setState({ customBedTypes: [...state.customBedTypes, newRow.name] });
      }
    })
    // 9. Room Holds changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_holds' }, (payload) => {
      const { eventType } = payload;
      const newRow = payload.new as Record<string, any> | undefined;
      const oldRow = payload.old as Record<string, any> | undefined;
      const state = store();
      
      if (eventType === 'DELETE' && oldRow?.id) {
        useStore.setState({ roomHolds: state.roomHolds.filter(h => h.id !== oldRow.id) });
      } else if (newRow && newRow.id) {
        const hold = {
          id: newRow.id,
          room_no: newRow.room_no,
          device_id: newRow.device_id,
          expires_at: newRow.expires_at,
          status: newRow.status
        } as any;
        
        const exists = state.roomHolds.findIndex(h => h.id === hold.id);
        const updated = [...state.roomHolds];
        if (exists > -1) {
          updated[exists] = hold;
        } else {
          updated.push(hold);
        }
        useStore.setState({ roomHolds: updated });
      }
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        console.log('[Realtime] Successfully subscribed to all Supabase synchronization channels.');
        catchUpFromCloud();
      }
    });
}

// ============================================================
// Applying cloud rows locally. Nothing here queues an upload, except when the
// desktop overrides a phone change (desktop wins) and re-sends its own copy.
// ============================================================

/** Every desktop upload is stamped source 'desktop'; the phone stamps 'mobile'. */
const isOwnEcho = (row: any) => row?.source === 'desktop';

const present = (v: any) => v !== undefined && v !== null;
const num = (v: any): number | undefined => (present(v) && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : undefined);
const arr = (v: any) => (Array.isArray(v) ? v : undefined);
const httpUrl = (v: any) => (typeof v === 'string' && /^https?:\/\//.test(v) ? v : undefined);
const timeOf = (v: any) => {
  const t = Date.parse(v || '');
  return Number.isNaN(t) ? 0 : t;
};

/** Only the fields the cloud row actually has; local-only data (ID proofs, invoices) is never touched. */
function bookingFieldsFromRow(row: Record<string, any>): Partial<HistoryRecord> {
  const fields: Record<string, any> = {
    billNo: num(row.bill_no),
    billDate: row.bill_date,
    guestName: row.guest_name,
    mobile: row.mobile,
    address: row.address,
    occupation: row.occupation,
    age: row.age,
    identityProofType: row.identity_proof_type,
    persons: row.persons,
    otherPersons: row.other_persons,
    coming: row.coming_from,
    going: row.going_to,
    checkIn: row.check_in,
    days: num(row.days),
    roomNos: arr(row.room_nos),
    advance: num(row.advance_total),
    advancePayments: arr(row.advance_payments),
    payMode: row.pay_mode,
    extras: arr(row.extras),
    discount: num(row.discount),
    discountNote: row.discount_note,
    discountReason: row.discount_reason,
    showDiscountOnInvoice: row.show_discount_on_invoice,
    enableGstInvoice: row.enable_gst_invoice,
    customerGstin: row.customer_gstin,
    gst_rate: num(row.gst_rate),
    cgst_amount: num(row.cgst_amount),
    sgst_amount: num(row.sgst_amount),
    total_gst: num(row.total_gst),
    grand_total_with_gst: num(row.grand_total_with_gst),
    carNo: row.car_no,
    carModel: row.car_model,
    digitalSignatureUrl: httpUrl(row.digital_signature_url),
    checkoutDate: row.check_out,
    finalAmount: num(row.final_amount),
    totalPaid: num(row.total_paid),
    updated_at: row.updated_at,
    version: num(row.version),
    source: row.source,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => present(v))) as Partial<HistoryRecord>;
}

function newBookingDefaults(id: string): Booking {
  return {
    id,
    billNo: 0,
    billDate: toLocalDateString(new Date()),
    guestName: 'Guest',
    mobile: '',
    address: '',
    persons: '1',
    age: '',
    coming: '',
    going: '',
    checkIn: toLocalDateTimeString(new Date()),
    days: 1,
    roomNos: [],
    advance: 0,
    advancePayments: [],
    payMode: 'Cash',
    extras: [],
    discount: 0,
  };
}

function overrideWithDesktop(existing: Booking | HistoryRecord, isHistory: boolean, reason: string) {
  if (isHistory) pushHistoryToCloud(existing as HistoryRecord);
  else pushBookingToCloud(existing as Booking);
  const label = `${existing.guestName || 'Guest'}${existing.billNo ? ` (bill ${existing.billNo})` : ''}`;
  logSyncConflict('bookings', existing.id, `Phone change to ${label} not applied: ${reason}`);
  toast.warning(`Phone change to ${label} was not applied: ${reason}. The desktop copy was sent back to the phone.`);
}

/** Apply a bookings row from the cloud (realtime event or catch-up). */
export function applyBookingRow(row: Record<string, any> | undefined) {
  if (!row?.id || isOwnEcho(row)) return;
  const state = useStore.getState();
  const existingBooking = state.bookings.find(b => b.id === row.id);
  const existingHistory = state.history.find(h => h.id === row.id);
  const existingCancelled = (state.cancelledBookings || []).find(c => c.id === row.id);

  // Cancelled on a phone, or by the cloud's rule for reservations never
  // checked in. Leaves the active list (frees the room, out of revenue) but is
  // kept so a phone can restore it. Never pushed back: the cloud is right.
  if (row.status === 'CANCELLED') {
    if (existingHistory) return; // a checked-out bill is never cancelled
    const base = existingBooking || existingCancelled || newBookingDefaults(row.id);
    const record = {
      ...base,
      ...bookingFieldsFromRow(row),
      cancelledAt: row.cancelled_at || new Date().toISOString(),
      cancelReason: row.cancel_reason || '',
    };
    useStore.setState(s => ({
      bookings: s.bookings.filter(b => b.id !== row.id),
      cancelledBookings: [record, ...(s.cancelledBookings || []).filter(c => c.id !== row.id)],
    }));
    toast.info(`Booking cancelled: ${record.guestName || 'Guest'}${record.roomNos?.length ? ` (Room ${record.roomNos.join(', ')})` : ''}.`);
    return;
  }

  // Past bills are kept by the desktop only and are never changed from the phone.
  if (existingHistory) {
    const changed = row.status !== 'COMPLETED' || timeOf(row.updated_at) > timeOf(existingHistory.updated_at);
    if (changed) overrideWithDesktop(existingHistory, true, 'past bills can only be changed on the desktop');
    return;
  }
  // Desktop wins when it changed this booking after the phone did.
  if (existingBooking && timeOf(existingBooking.updated_at) > timeOf(row.updated_at)) {
    overrideWithDesktop(existingBooking, false, 'the desktop changed this booking more recently');
    return;
  }

  const fields = bookingFieldsFromRow(row);
  const restored = existingCancelled ? (({ cancelledAt: _at, cancelReason: _why, ...rest }) => rest)(existingCancelled) : undefined;
  const base = existingBooking || restored || newBookingDefaults(row.id);
  // Restored on a phone: it leaves the cancelled list and is a booking again.
  if (existingCancelled) {
    useStore.setState(s => ({ cancelledBookings: (s.cancelledBookings || []).filter(c => c.id !== row.id) }));
  }

  if (row.status === 'COMPLETED') {
    const record: HistoryRecord = {
      ...base,
      ...fields,
      isReservation: false,
      checkoutDate: fields.checkoutDate || toLocalDateTimeString(new Date()),
      finalAmount: fields.finalAmount ?? 0,
      totalPaid: fields.totalPaid ?? 0,
    };
    useStore.setState(s => ({
      history: [record, ...s.history.filter(h => h.id !== record.id)],
      bookings: s.bookings.filter(b => b.id !== record.id),
    }));
    toast.info(`Phone checked out ${record.guestName}${record.roomNos?.length ? ` (Room ${record.roomNos.join(', ')})` : ''}.`);
    return;
  }

  const booking: Booking = {
    ...base,
    ...fields,
    isReservation: present(row.status) ? row.status === 'RESERVED' : base.isReservation,
  };
  useStore.setState(s => ({
    bookings: existingBooking
      ? s.bookings.map(b => (b.id === booking.id ? booking : b))
      : [...s.bookings, booking],
  }));
  if (existingCancelled) toast.info(`Booking restored: ${booking.guestName}.`);
  else if (!existingBooking) toast.info(`New booking from phone: ${booking.guestName}.`);
}

/** Apply a room_statuses row from the cloud (realtime event or catch-up). */
export function applyRoomStatusRow(row: Record<string, any> | undefined) {
  const roomNo = row?.room_no || row?.id;
  if (!roomNo || isOwnEcho(row)) return;
  const state = useStore.getState();
  const status = row!.status === 'cleaning' || row!.status === 'maintenance' ? row!.status : null;

  if (status === 'maintenance') {
    const today = normalizeToDayStr(new Date());
    const active = state.bookings.find(b =>
      b.roomNos?.includes(roomNo) && today >= normalizeToDayStr(b.checkIn) && today < getCheckoutDayStr(b.checkIn, b.days || 1)
    );
    if (active) {
      // Desktop wins: re-send the desktop's own status for this room.
      const local = state.roomStatus[roomNo];
      if (local) pushRoomStatusToCloud(roomNo, local);
      else deleteRoomStatusFromCloud(roomNo);
      logSyncConflict('room_statuses', roomNo, `Phone set Room ${roomNo} to maintenance while ${active.guestName} has it booked`);
      toast.warning(`Phone tried to put Room ${roomNo} under maintenance, but ${active.guestName} has it booked. Desktop status kept.`);
      return;
    }
  }

  const before = state.roomStatus[roomNo] ?? null;
  if (before === status) return;
  state.applyRemoteRoomStatus(roomNo, status);
  if (before === 'cleaning' && status === null) toast.info(`Room ${roomNo} marked clean from the phone.`);
}

const LAST_CATCH_UP_KEY = 'cloud_last_catch_up_at';
const NOT_DESKTOP = 'source.is.null,source.neq.desktop';

/**
 * Phone changes made while this computer was off or offline never arrive as
 * realtime events, so fetch them once each time the channel connects.
 */
let catchUpRunning = false;
async function catchUpFromCloud() {
  if (!supabase || catchUpRunning) return;
  // Without a staff session row-level security returns nothing, so skip.
  if (!(await hasCloudSession())) return;
  catchUpRunning = true;
  try {
    await runCatchUp();
  } finally {
    catchUpRunning = false;
  }
}

async function runCatchUp() {
  if (!supabase) return;
  const startedAt = new Date().toISOString();
  const since = localStorage.getItem(LAST_CATCH_UP_KEY) || '1970-01-01T00:00:00Z';
  try {
    const [statuses, bookings] = await Promise.all([
      supabase.from('room_statuses').select('*').or(NOT_DESKTOP).gt('updated_at', since),
      supabase.from('bookings').select('*').or(NOT_DESKTOP).gt('updated_at', since).order('updated_at'),
    ]);
    if (statuses.error || bookings.error) {
      console.warn('[Realtime] Catch-up failed:', statuses.error?.message || bookings.error?.message);
      return;
    }
    (statuses.data || []).forEach(applyRoomStatusRow);
    (bookings.data || []).forEach(applyBookingRow);
    localStorage.setItem(LAST_CATCH_UP_KEY, startedAt);
    const n = (statuses.data?.length || 0) + (bookings.data?.length || 0);
    if (n) console.log(`[Realtime] Catch-up applied ${n} phone change(s).`);
  } catch (err) {
    console.warn('[Realtime] Catch-up error:', err);
  }
}

/**
 * Unsubscribe from Supabase Realtime channel.
 */
export function unsubscribeFromRealtime() {
  if (activeChannel && supabase) {
    supabase.removeChannel(activeChannel);
    activeChannel = null;
    console.log('[Realtime] Unsubscribed from Supabase channel.');
  }
}
