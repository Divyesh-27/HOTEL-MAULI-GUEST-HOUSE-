import { startPhonePrinting } from '@/lib/printJobs';
import { pullPurchaseChanges, startPurchaseSync } from '@/lib/purchaseStore';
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
import { getDesktopDeviceId } from '@/lib/deviceId';
import { startGuestIdPhotoArchive } from '@/lib/guestIdPhotos';
import {
  adjustmentFromRow,
  advanceFromRow,
  attendanceFromRow,
  borrowFromRow,
  employeeFromRow,
  paymentFromRow,
  shiftFromRow,
  staffRoleFromRow,
} from '@/lib/staffRows';
import { supabase, isSupabaseAvailable, hasCloudSession } from '@/lib/supabaseBridge';
import { useStore, type DeletedHistoryRecord } from '@/store/useStore';
import { getQueueSize, logSyncConflict, markSynced, sendWaitingChanges } from '@/lib/syncEngine';
import {
  pushBookingToCloud, pushHistoryToCloud, pushRoomStatusToCloud, deleteRoomStatusFromCloud, pushRevenueForRecord, uploadAllStaffOnce,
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
        // Active bookings follow a cloud delete. Past bills stay, unless the
        // bill was in the 30-day Deleted bin: then it is gone for good.
        if (state.bookings.some(b => b.id === deletedId)) {
          useStore.setState({ bookings: state.bookings.filter(b => b.id !== deletedId) });
        }
        if ((state.deletedHistory || []).some(d => d.id === deletedId)) {
          useStore.setState({ deletedHistory: state.deletedHistory.filter(d => d.id !== deletedId) });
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

      applyRoomRow(newRow as Record<string, any>);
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
    // 5b. Seasons and per-room season rates, edited on a phone
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rate_modes' }, (payload) => {
      if (payload.eventType === 'DELETE') {
        const id = (payload.old as Record<string, any>)?.id;
        if (id) removeRateModeLocal(id);
        return;
      }
      applyRateModeRow(payload.new as Record<string, any>);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rate_rules' }, (payload) => {
      if (payload.eventType !== 'DELETE') applyRateRuleRow(payload.new as Record<string, any>);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_mode_rates' }, (payload) => {
      if (payload.eventType === 'DELETE') {
        const id = String((payload.old as Record<string, any>)?.id ?? '');
        const [modeId, roomNo] = id.split(':');
        if (modeId && roomNo) applyRoomModeRate(modeId, roomNo, null);
        return;
      }
      applyRoomModeRateRow(payload.new as Record<string, any>);
    })
    // 5c. Staff (attendance, advances, borrows ... marked on a phone)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'employees' }, onStaffChange('employees'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, onStaffChange('attendance'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'salary_advances' }, onStaffChange('salary_advances'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'borrows' }, onStaffChange('borrows'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'salary_adjustments' }, onStaffChange('salary_adjustments'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'salary_payments' }, onStaffChange('salary_payments'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_roles' }, onStaffChange('staff_roles'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts' }, onStaffChange('shifts'))
    // Staff deleted for good on another device (18 Dec 2026)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'staff_tombstones' }, (p: any) => {
      if (p.new?.employee_id) useStore.getState().purgeEmployeeLocal(p.new.employee_id);
    })
    // 6. Invoice Settings changes
    .on('postgres_changes', { event: '*', schema: 'public', table: 'invoice_settings' }, (payload) => {
      const { eventType, new: newRow } = payload;

      if (eventType === 'INSERT' || eventType === 'UPDATE') applyInvoiceSettingsRow(newRow as Record<string, any>);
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
        void catchUpFromCloud(true);
        // Staff added before staff sync existed never reached the cloud: send
        // this computer's whole staff list once, so phones see them.
        void uploadAllStaffOnce();
        purgeLocalDeletedBin();
        startGuestIdPhotoArchive();
        startPhonePrinting();
        startPurchaseSync();
      }
    });
}

// ============================================================
// Applying cloud rows locally. Nothing here queues an upload, except when the
// desktop overrides a phone change (desktop wins) and re-sends its own copy.
// ============================================================

/** Every desktop upload is stamped source 'desktop'; the phone stamps 'mobile'. */
/**
 * Only this computer's own writes are echoes. Another desktop's change (its
 * own device id, or 'desktop' from versions before 1.12) is applied like a
 * phone's, so the lodge PC and the home PC stay in step.
 */
const isOwnEcho = (row: any) => !!row && row.device === getDesktopDeviceId();
const fromOtherDesktop = (row: any) => row?.source === 'desktop' && !isOwnEcho(row);

const present = (v: any) => v !== undefined && v !== null;
const num = (v: any): number | undefined => (present(v) && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : undefined);
const arr = (v: any) => (Array.isArray(v) ? v : undefined);
const httpUrl = (v: any) => (typeof v === 'string' && /^https?:\/\//.test(v) ? v : undefined);
const timeOf = (v: any) => {
  const t = Date.parse(v || '');
  return Number.isNaN(t) ? 0 : t;
};

/** A room edited on a phone (realtime event or background sync). */
function applyRoomRow(row: Record<string, any> | undefined) {
  if (!row?.room_no || isOwnEcho(row)) return;
  const rooms = useStore.getState().rooms;
  const roomObj: Room = {
    roomNo: row.room_no,
    category: row.category || 'AC',
    bedType: row.bed_type || 'Double Bed',
    rent: Number(row.rent || 0),
    roomName: row.room_name || undefined,
    roomType: row.room_type || undefined,
    floor: row.floor || undefined,
    description: row.description || undefined,
    updated_at: row.updated_at || new Date().toISOString(),
    version: row.version || 1,
    source: row.source || 'cloud',
  };
  const exists = rooms.some(r => r.roomNo === roomObj.roomNo);
  useStore.setState({ rooms: exists ? rooms.map(r => (r.roomNo === roomObj.roomNo ? roomObj : r)) : [...rooms, roomObj] });
}

/** Invoice settings edited on a phone (realtime event or background sync). */
function applyInvoiceSettingsRow(newRow: Record<string, any> | undefined) {
  if (!newRow?.id || isOwnEcho(newRow)) return;
  const state = useStore.getState();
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
    // Hotel details edited on a phone (Admin Controls → Invoice settings).
    hotel_name: newRow.hotel_name ?? state.invoiceSettings.hotel_name,
    hotel_address: newRow.hotel_address ?? state.invoiceSettings.hotel_address,
  });
}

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
  const out = Object.fromEntries(Object.entries(fields).filter(([, v]) => present(v))) as Partial<HistoryRecord>;
  // Booking number, hold and request link: a cleared hold must clear here too.
  if ('booking_no' in row) out.bookingNo = row.booking_no || undefined;
  if ('hold_until' in row) out.holdUntil = row.hold_until || undefined;
  if ('request_id' in row) out.requestId = row.request_id || undefined;
  // Adults and children (14 Dec 2026): only when set, so old rows keep "persons".
  if (row.adults != null) out.adults = Number(row.adults);
  if (row.children != null) out.children = Number(row.children);
  return out;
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

const seenBookings = new Map<string, string>();

/** Apply a bookings row from the cloud (realtime event or catch-up). */
export function applyBookingRow(row: Record<string, any> | undefined) {
  if (!row?.id || isOwnEcho(row)) return;
  // The live connection and the background sync can both bring the same change.
  // Applying it twice could undo an edit made here in between, so once is enough.
  const sig = `${row.updated_at}|${row.version}|${row.status}`;
  if (seenBookings.get(row.id) === sig) return;
  seenBookings.set(row.id, sig);
  const state = useStore.getState();
  const existingBooking = state.bookings.find(b => b.id === row.id);
  const existingHistory = state.history.find(h => h.id === row.id);
  const existingCancelled = (state.cancelledBookings || []).find(c => c.id === row.id);

  // Cancelled on a phone, or by the cloud's rule for reservations never
  // checked in. Leaves the active list (frees the room, out of revenue) but is
  // kept so a phone can restore it. Never pushed back: the cloud is right.
  // A bill deleted on a phone: into the 30-day Deleted bin, out of History
  // and revenue on this computer too. Never sent back.
  if (row.status === 'DELETED') {
    if (!existingHistory) return;
    const record: DeletedHistoryRecord = { ...existingHistory, deletedAt: row.deleted_at || new Date().toISOString() };
    useStore.setState(s => ({
      history: s.history.filter(h => h.id !== row.id),
      deletedHistory: [record, ...(s.deletedHistory || []).filter(d => d.id !== row.id)],
    }));
    setTimeout(() => pushRevenueForRecord(record), 100);
    toast.info(`Bill deleted from the phone: ${record.guestName || 'Guest'}. Restorable for 30 days.`);
    return;
  }
  // Restored from the Deleted bin: back into History and revenue.
  const existingDeleted = (state.deletedHistory || []).find(d => d.id === row.id);
  if (existingDeleted && row.status === 'COMPLETED') {
    const { deletedAt: _at, ...bill } = existingDeleted;
    const fields = bookingFieldsFromRow(row);
    const record: HistoryRecord = { ...bill, ...fields, isReservation: false, checkoutDate: fields.checkoutDate || bill.checkoutDate, finalAmount: fields.finalAmount ?? bill.finalAmount, totalPaid: fields.totalPaid ?? bill.totalPaid };
    useStore.setState(s => ({
      history: [record, ...s.history.filter(h => h.id !== row.id)],
      deletedHistory: (s.deletedHistory || []).filter(d => d.id !== row.id),
    }));
    setTimeout(() => pushRevenueForRecord(record), 100);
    toast.info(`Bill restored from the phone: ${record.guestName || 'Guest'}.`);
    return;
  }

  if (row.status === 'CANCELLED') {
    if (existingHistory) return; // a checked-out bill is never cancelled
    if (existingCancelled && !existingBooking && timeOf(row.updated_at) <= timeOf(existingCancelled.updated_at)) return; // already here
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

  // A bill edited on a phone or the other desktop (owner's rule, 5 Dec 2026:
  // every bill is editable). Taken when newer; revenue for its days is redone.
  if (existingHistory && row.status === 'COMPLETED') {
    if (timeOf(row.updated_at) > timeOf(existingHistory.updated_at)) {
      applyRateSnapshotFromRow(row);
      const fields = bookingFieldsFromRow(row);
      const record: HistoryRecord = {
        ...existingHistory,
        ...fields,
        isReservation: false,
        checkoutDate: fields.checkoutDate || existingHistory.checkoutDate,
        finalAmount: fields.finalAmount ?? existingHistory.finalAmount,
        totalPaid: fields.totalPaid ?? existingHistory.totalPaid,
      };
      useStore.setState(s => ({ history: s.history.map(h => (h.id === record.id ? record : h)) }));
      pushRevenueForRecord(existingHistory);
      pushRevenueForRecord(record);
      if (!fromOtherDesktop(row)) toast.info(`Bill updated from the phone: ${record.guestName}.`);
    }
    return;
  }
  // A checked-out bill never goes back to being a booking.
  if (existingHistory) {
    overrideWithDesktop(existingHistory, true, 'a checked-out bill cannot become a booking again');
    return;
  }
  // Desktop wins when it changed this booking after the phone did.
  if (existingBooking && timeOf(existingBooking.updated_at) > timeOf(row.updated_at)) {
    overrideWithDesktop(existingBooking, false, 'the desktop changed this booking more recently');
    return;
  }

  // The rates the booking locked in (season, or typed at the desk on a phone),
  // so its bill here uses them and not today's rates.
  applyRateSnapshotFromRow(row);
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

/** Bills in the Deleted bin for more than 30 days are gone for good (the cloud purges them too). */
export function purgeLocalDeletedBin(now: Date = new Date()) {
  const cutoff = now.getTime() - 30 * 86_400_000;
  const bin = useStore.getState().deletedHistory || [];
  const keep = bin.filter(d => timeOf(d.deletedAt) >= cutoff);
  if (keep.length !== bin.length) useStore.setState({ deletedHistory: keep });
}

/** Stores a cloud row's locked-in rates as this booking's rate snapshot. */
function nightsFromRow(v: any): Record<string, Record<string, number>> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, Record<string, number>> = {};
  for (const [day, rooms] of Object.entries(v)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !rooms || typeof rooms !== 'object') continue;
    for (const [roomNo, rate] of Object.entries(rooms as Record<string, any>)) {
      const n = Number(rate);
      if (Number.isFinite(n) && n > 0) (out[day] ||= {})[roomNo] = n;
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Apply a rate_rules row (weekend or rate period) from the cloud. */
export function applyRateRuleRow(row: Record<string, any> | undefined) {
  if (!row?.id || isOwnEcho(row)) return;
  const rules = useStore.getState().rateRules || [];
  const rest = rules.filter(r => r.id !== row.id);
  if (row.deleted_at) {
    useStore.setState({ rateRules: rest });
    return;
  }
  const rule = {
    id: String(row.id),
    kind: row.kind === 'weekend' ? 'weekend' as const : 'period' as const,
    name: row.name || undefined,
    modeId: String(row.mode_id),
    startDate: row.start_date || undefined,
    endDate: row.end_date || undefined,
    isActive: row.is_active !== false,
  };
  useStore.setState({ rateRules: [...rest, rule] });
}

function applyRateSnapshotFromRow(row: Record<string, any>) {
  const rates = row.room_rates;
  if (!rates || typeof rates !== 'object' || Array.isArray(rates) || Object.keys(rates).length === 0) return;
  const snap = {
    modeId: String(row.rate_mode || 'normal'),
    modeName: String(row.rate_mode_name || row.rate_mode || 'Normal'),
    rates: Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, Number(v) || 0])),
    created_at: row.created_at || row.updated_at || new Date().toISOString(),
    ...(nightsFromRow(row.room_night_rates) ? { nights: nightsFromRow(row.room_night_rates)! } : {}),
  };
  useStore.setState(s => ({ bookingRateSnapshots: { ...(s.bookingRateSnapshots || {}), [row.id]: snap } }));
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

// ---------- seasons (rate modes) ----------
// Applied straight to the store, never through the store actions: those
// re-send to the cloud, and the cloud already has this change.

/** A season row from the cloud: add or rename it, and make it active if it is. */
export function applyRateModeRow(row: Record<string, any> | undefined) {
  if (!row?.id || isOwnEcho(row)) return;
  const state = useStore.getState();
  const modes = state.rateModes || [];
  const name = String(row.name ?? '').trim() || row.id;
  const exists = modes.some(m => m.id === row.id);
  const rateModes = exists ? modes.map(m => (m.id === row.id ? { ...m, name } : m)) : [...modes, { id: row.id, name }];
  const becameActive = row.is_active === true && state.activeRateModeId !== row.id;
  useStore.setState({ rateModes, ...(becameActive ? { activeRateModeId: row.id } : {}) });
  if (becameActive) toast.info(`Rate mode switched to ${name} from the phone.`);
  else if (!exists) toast.info(`New rate mode from the phone: ${name}.`);
}

function removeRateModeLocal(id: string) {
  const state = useStore.getState();
  if (id === state.activeRateModeId || id === 'normal') return;
  const { [id]: _gone, ...rest } = state.roomModeRates || {};
  useStore.setState({ rateModes: (state.rateModes || []).filter(m => m.id !== id), roomModeRates: rest });
}

function applyRoomModeRate(modeId: string, roomNo: string, rate: number | null) {
  const state = useStore.getState();
  const forMode = { ...((state.roomModeRates || {})[modeId] || {}) };
  if (rate === null || !(rate > 0)) delete forMode[roomNo];
  else forMode[roomNo] = rate;
  useStore.setState({ roomModeRates: { ...(state.roomModeRates || {}), [modeId]: forMode } });
}

export function applyRoomModeRateRow(row: Record<string, any> | undefined) {
  if (!row?.mode_id || !row?.room_no || isOwnEcho(row)) return;
  applyRoomModeRate(String(row.mode_id), String(row.room_no), Number(row.rate));
}

// ---------- staff ----------

/** Cloud table -> store list and reader. */
const STAFF_SYNC = {
  employees: { key: 'employees', from: employeeFromRow },
  attendance: { key: 'attendance', from: attendanceFromRow },
  salary_advances: { key: 'salaryAdvances', from: advanceFromRow },
  borrows: { key: 'borrows', from: borrowFromRow },
  salary_adjustments: { key: 'salaryAdjustments', from: adjustmentFromRow },
  salary_payments: { key: 'salaryPayments', from: paymentFromRow },
  staff_roles: { key: 'staffRoles', from: staffRoleFromRow },
  shifts: { key: 'shifts', from: shiftFromRow },
} as const;
type StaffTable = keyof typeof STAFF_SYNC;
const STAFF_TABLES = Object.keys(STAFF_SYNC) as StaffTable[];

/**
 * A staff row from a phone or the other desktop. Merged onto the local record,
 * so fields that never leave this computer (Aadhaar, address) are kept. A
 * local record changed more recently than the cloud's wins.
 */
export function applyStaffRow(table: StaffTable, row: Record<string, any> | undefined) {
  if (!row?.id || isOwnEcho(row)) return;
  // Rows without a source are copies of this desktop's own data loaded before
  // two-way staff sync; never pull those back over the local records.
  if (!row.source) return;
  const { key, from } = STAFF_SYNC[table];
  const state = useStore.getState() as Record<string, any>;
  const list: Array<Record<string, any>> = state[key] || [];
  const existing = list.find(x => x.id === row.id);
  if (existing && timeOf(existing.updated_at) > timeOf(row.updated_at)) return;
  const merged = { ...(existing || {}), ...from(row as any) };
  useStore.setState({ [key]: existing ? list.map(x => (x.id === row.id ? merged : x)) : [...list, merged] } as any);
}

function removeStaffRow(table: StaffTable, id: string) {
  const { key } = STAFF_SYNC[table];
  const state = useStore.getState() as Record<string, any>;
  const list: Array<Record<string, any>> = state[key] || [];
  if (list.some(x => x.id === id)) useStore.setState({ [key]: list.filter(x => x.id !== id) } as any);
}

function onStaffChange(table: StaffTable) {
  return (payload: any) => {
    if (payload.eventType === 'DELETE') {
      const id = payload.old?.id;
      if (id) removeStaffRow(table, id);
      return;
    }
    applyStaffRow(table, payload.new);
  };
}

const LAST_CATCH_UP_KEY = 'cloud_last_catch_up_at';
const STAFF_CATCH_UP_KEY = 'cloud_last_staff_catch_up_at';
/** Everything not written by this computer (phones, the cloud, the other desktop). */
const notThisDevice = () => `device.is.null,device.neq.${getDesktopDeviceId()}`;
const EPOCH = '1970-01-01T00:00:00Z';

// ============================================================
// BACKGROUND SYNC (22 Dec 2026): every 30 seconds, no button needed.
// The live connection brings most changes at once; this makes sure nothing is
// missed when that connection drops, the PC sleeps, or a phone was offline.
// ============================================================
const SYNC_EVERY_MS = 30_000;
/** Staff, rates, rooms, inventory: every round when not live, else every 5 minutes. */
const REST_EVERY_MS = 5 * 60_000;
/** A change is stamped with the phone's own clock when it was made, not when it
 *  was sent. So look back a little each round, and two days now and then. */
const LOOK_BACK_MS = 2 * 60_000;
const DEEP_LOOK_BACK_MS = 48 * 60 * 60_000;
const DEEP_EVERY_MS = 30 * 60_000;

let catchUpRunning = false;
let lastRestAt = 0;
let lastDeepAt = 0;
let lastDeepRestAt = 0;
let waitedRounds = 0;
/** Staff, rate and inventory rows already applied since the app opened. */
const seenRows = new Map<string, string>();
let notJoinedSince = 0;
let syncTimer: ReturnType<typeof setInterval> | null = null;

const isLive = () => (activeChannel as any)?.state === 'joined';
const before = (iso: string, ms: number) => new Date(Math.max(0, timeOf(iso) - ms)).toISOString();

/** One round of pulling changes made elsewhere. `full` looks two days back in every table. */
async function catchUpFromCloud(full = false) {
  if (!supabase || catchUpRunning) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  // Without a staff session row-level security returns nothing, so skip.
  if (!(await hasCloudSession())) return;
  if (catchUpRunning) return;
  catchUpRunning = true;
  if (full) lastDeepAt = lastDeepRestAt = 0;
  try {
    // This computer's own changes go up first: an older phone copy must not
    // replace something just edited here. Bookings are safe to read after a
    // while anyway (the newer copy wins), so one stuck upload cannot block them.
    const waiting = (await getQueueSize()) > 0;
    if (waiting && ++waitedRounds < 8) {
      setTimeout(() => void catchUpFromCloud(), 5_000);
      return;
    }
    if (!waiting) waitedRounds = 0;
    const now = Date.now();
    const deep = now - lastDeepAt >= DEEP_EVERY_MS;
    if (await pullBookings(deep)) {
      if (deep) lastDeepAt = now;
      markSynced();
    }
    if (waiting) return;
    const deepRest = now - lastDeepRestAt >= DEEP_EVERY_MS;
    if ((deepRest || !isLive() || now - lastRestAt >= REST_EVERY_MS) && (await pullRest(deepRest))) {
      lastRestAt = now;
      if (deepRest) lastDeepRestAt = now;
    }
  } catch (err) {
    console.warn('[Sync] Background sync error:', err);
  } finally {
    catchUpRunning = false;
  }
}

async function pullBookings(deep: boolean): Promise<boolean> {
  const startedAt = new Date().toISOString();
  const since = before(localStorage.getItem(LAST_CATCH_UP_KEY) || EPOCH, deep ? DEEP_LOOK_BACK_MS : LOOK_BACK_MS);
  const [statuses, bookings] = await Promise.all([
    supabase!.from('room_statuses').select('*').or(notThisDevice()).gt('updated_at', since),
    supabase!.from('bookings').select('*').or(notThisDevice()).gt('updated_at', since).order('updated_at'),
  ]);
  if (statuses.error || bookings.error) {
    console.warn('[Sync] Background sync failed:', statuses.error?.message || bookings.error?.message);
    return false;
  }
  (statuses.data || []).forEach(applyRoomStatusRow);
  (bookings.data || []).forEach(applyBookingRow);
  localStorage.setItem(LAST_CATCH_UP_KEY, startedAt);
  return true;
}

async function pullRest(deep: boolean): Promise<boolean> {
  const startedAt = new Date().toISOString();
  const since = before(localStorage.getItem(STAFF_CATCH_UP_KEY) || EPOCH, deep ? DEEP_LOOK_BACK_MS : LOOK_BACK_MS);
  const read = (table: string) => supabase!.from(table).select('*').or(notThisDevice()).gt('updated_at', since).order('updated_at');
  let ok = true;
  const each = async (table: string, apply: (row: any) => void) => {
    const { data, error } = await read(table);
    // One table failing must not stop the others; it is read again next round.
    if (error) {
      ok = false;
      console.warn(`[Sync] ${table}: ${error.message}`);
      return;
    }
    for (const row of data || []) {
      const key = `${table}:${(row as any).id}`;
      const sig = `${(row as any).updated_at}|${(row as any).version}`;
      if (seenRows.get(key) === sig) continue;
      seenRows.set(key, sig);
      apply(row);
    }
  };
  await Promise.all([
    each('rate_modes', applyRateModeRow).then(() => each('room_mode_rates', applyRoomModeRateRow)),
    each('rate_rules', applyRateRuleRow),
    each('rooms', applyRoomRow),
    each('invoice_settings', applyInvoiceSettingsRow),
    ...STAFF_TABLES.map(t => each(t, r => applyStaffRow(t, r))),
    pullPurchaseChanges(since).then(good => { ok = ok && good; }),
  ]);
  // Anyone deleted for good while this computer was off goes from here too.
  const tombs = await supabase!.from('staff_tombstones').select('employee_id');
  if (!tombs.error) {
    const local = new Set(useStore.getState().employees.map(e => e.id));
    (tombs.data || []).forEach((t: { employee_id: string }) => {
      if (local.has(t.employee_id)) useStore.getState().purgeEmployeeLocal(t.employee_id);
    });
  }
  if (ok) localStorage.setItem(STAFF_CATCH_UP_KEY, startedAt);
  return ok;
}

/** Send what is waiting, bring in what changed, and revive a dead live connection. */
export function syncRound(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  sendWaitingChanges();
  void catchUpFromCloud();
  if (isLive()) {
    notJoinedSince = 0;
  } else if (!notJoinedSince) {
    notJoinedSince = Date.now();
  } else if (Date.now() - notJoinedSince > 60_000) {
    // Down for over a minute (sleep, router restart): start it again.
    notJoinedSince = 0;
    subscribeToRealtime();
  }
}

export function startBackgroundSync(): void {
  if (syncTimer) return;
  syncTimer = setInterval(syncRound, SYNC_EVERY_MS);
  window.addEventListener('focus', syncRound);
  syncRound();
}

export function stopBackgroundSync(): void {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = null;
  window.removeEventListener('focus', syncRound);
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
