/**
 * Synchronization Actions — Phase 3 Rebuild
 * 
 * Replaces direct Firebase/Firestore calls with non-blocking enqueuing to SQLite `sync_queue`.
 * All push/delete actions return immediately so UI components (`Dashboard`, `Registration`, etc.)
 * feel 100% instantaneous and offline-safe.
 */
import { parseRevenueDate } from '@/utils/revenueDate';
import { enqueueSync } from '@/lib/syncEngine';
import { supabase, uploadMediaToCloud } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';
import { useStore } from '@/store/useStore';
import {
  Booking, HistoryRecord, InvoiceSettings,
  Employee, StaffRole, Shift, AttendanceRecord,
  SalaryAdvance, BorrowRecord, SalaryAdjustment, SalaryPayment,
} from '@/types';

/** Only real uploaded URLs go to the cloud, never local base64 image data. */
const httpUrlOrNull = (v?: string | null): string | null =>
  typeof v === 'string' && /^https?:\/\//.test(v) ? v : null;

/**
 * Upload a base64 data URL to Supabase Storage.
 * Attempts quick upload if online; if offline or fails, enqueues to background `sync_queue`
 * and returns local base64 so booking creation is never blocked or delayed.
 */
export async function uploadBase64ToStorage(bucket: string, path: string, base64: string): Promise<string | null> {
  if (!base64) return null;
  // Aadhaar / ID proof images and guest signatures stay on this computer only:
  // never uploaded or queued (the booking keeps them as identityProof /
  // digitalSignature locally).
  if (bucket === 'identity-proofs' || bucket === 'digital-signatures') return null;
  if (!base64.startsWith('data:')) return base64; // Already a URL

  // Try quick direct upload if network is up
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const url = await uploadMediaToCloud(bucket, path, base64);
      if (url) return url;
    } catch (e) {
      console.warn('[SyncActions] Direct media upload failed, enqueuing for background worker:', e);
    }
  }

  // Enqueue for background retry
  const bookingId = path.split('/')[0] || 'media-upload';
  const field = bucket === 'identity-proofs' ? 'identityProofUrl' : 'digitalSignatureUrl';
  enqueueSync('media', `${bookingId}-${field}`, 'UPSERT', {
    bucket,
    filePath: path,
    base64,
    bookingId,
    field,
  });

  return base64; // Return base64 temporarily so local UI can render immediately
}

// ============================================================
// BOOKINGS & HISTORY
// ============================================================

/** `extra` overrides columns, e.g. { status: 'CANCELLED', cancelled_at, cancel_reason }. */
export async function pushBookingToCloud(booking: Booking, extra: Record<string, unknown> = {}) {
  try {
    const snap = useStore.getState().bookingRateSnapshots?.[booking.id];
    const record = {
      id: booking.id,
      status: booking.isReservation ? 'RESERVED' : 'CHECKED_IN',
      bill_no: booking.billNo,
      bill_date: booking.billDate,
      guest_name: booking.guestName,
      mobile: booking.mobile,
      address: booking.address,
      persons: booking.persons,
      ...(booking.adults != null ? { adults: booking.adults, children: booking.children ?? 0 } : {}),
      other_persons: booking.otherPersons || null,
      age: booking.age,
      occupation: booking.occupation || null,
      identity_proof_type: booking.identityProofType || null,
      coming_from: booking.coming || null,
      going_to: booking.going || null,
      car_no: booking.carNo || null,
      car_model: booking.carModel || null,
      check_in: booking.checkIn,
      check_out: booking.checkoutDate || null,
      days: booking.days,
      room_nos: booking.roomNos,
      room_rates: snap?.rates || null,
      room_night_rates: snap?.nights && Object.keys(snap.nights).length ? snap.nights : null,
      rate_mode: snap?.modeId || null,
      rate_mode_name: snap?.modeName || null,
      created_by: 'desktop',
      advance_total: booking.advance || 0,
      advance_payments: booking.advancePayments || [],
      pay_mode: booking.payMode || 'Cash',
      extras: booking.extras || [],
      discount: booking.discount || 0,
      discount_note: booking.discountNote || null,
      discount_reason: booking.discountReason || null,
      show_discount_on_invoice: booking.showDiscountOnInvoice ?? null,
      enable_gst_invoice: booking.enableGstInvoice ?? null,
      customer_gstin: booking.customerGstin || null,
      gst_rate: booking.gst_rate ?? null,
      cgst_amount: booking.cgst_amount ?? null,
      sgst_amount: booking.sgst_amount ?? null,
      total_gst: booking.total_gst ?? null,
      grand_total_with_gst: booking.grand_total_with_gst ?? null,
      identity_proof_url: null, // ID proofs stay local only
      digital_signature_url: httpUrlOrNull(booking.digitalSignatureUrl),
      booking_no: booking.bookingNo || null,
      hold_until: booking.holdUntil || null,
      request_id: booking.requestId || null,
      ...extra,
      updated_at: new Date().toISOString(),
      version: (booking.version || 0) + 1,
      source: 'desktop',
    };

    enqueueSync('bookings', booking.id, 'UPSERT', record);
  } catch (err) {
    console.error('[SyncActions] pushBookingToCloud error:', err);
  }
}

export async function deleteBookingFromCloud(localId: string) {
  try {
    enqueueSync('bookings', localId, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteBookingFromCloud error:', err);
  }
}

/** `extra` overrides columns, e.g. { status: 'DELETED', deleted_at }. */
export async function pushHistoryToCloud(record: HistoryRecord, extra: Record<string, unknown> = {}) {
  try {
    const snap = useStore.getState().bookingRateSnapshots?.[record.id];
    const payload = {
      id: record.id,
      status: 'COMPLETED',
      bill_no: record.billNo,
      bill_date: record.billDate,
      guest_name: record.guestName,
      mobile: record.mobile,
      address: record.address,
      persons: record.persons,
      ...(record.adults != null ? { adults: record.adults, children: record.children ?? 0 } : {}),
      other_persons: record.otherPersons || null,
      age: record.age,
      occupation: record.occupation || null,
      identity_proof_type: record.identityProofType || null,
      coming_from: record.coming || null,
      going_to: record.going || null,
      car_no: record.carNo || null,
      car_model: record.carModel || null,
      check_in: record.checkIn,
      check_out: record.checkoutDate,
      days: record.days,
      room_nos: record.roomNos,
      room_rates: snap?.rates || null,
      room_night_rates: snap?.nights && Object.keys(snap.nights).length ? snap.nights : null,
      rate_mode: snap?.modeId || null,
      rate_mode_name: snap?.modeName || null,
      created_by: 'desktop',
      advance_total: record.advance || 0,
      advance_payments: record.advancePayments || [],
      pay_mode: record.payMode || 'Cash',
      extras: record.extras || [],
      discount: record.discount || 0,
      discount_note: record.discountNote || null,
      discount_reason: record.discountReason || null,
      show_discount_on_invoice: record.showDiscountOnInvoice ?? null,
      enable_gst_invoice: record.enableGstInvoice ?? null,
      customer_gstin: record.customerGstin || null,
      gst_rate: record.gst_rate ?? null,
      cgst_amount: record.cgst_amount ?? null,
      sgst_amount: record.sgst_amount ?? null,
      total_gst: record.total_gst ?? null,
      grand_total_with_gst: record.grand_total_with_gst ?? null,
      final_amount: record.finalAmount || 0,
      total_paid: record.totalPaid || 0,
      identity_proof_url: null, // ID proofs stay local only
      digital_signature_url: httpUrlOrNull(record.digitalSignatureUrl),
      updated_at: new Date().toISOString(),
      version: (record.version || 0) + 1,
      source: 'desktop',
    };

    enqueueSync('bookings', record.id, 'UPSERT', { ...payload, ...extra });
  } catch (err) {
    console.error('[SyncActions] pushHistoryToCloud error:', err);
  }
}

// ============================================================
// ROOM STATUSES
// ============================================================

export async function pushRoomStatusToCloud(roomNo: string, status: 'cleaning' | 'maintenance') {
  try {
    enqueueSync('room_statuses', roomNo, 'UPSERT', {
      room_no: roomNo,
      status,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushRoomStatusToCloud error:', err);
  }
}

export async function deleteRoomStatusFromCloud(roomNo: string) {
  try {
    enqueueSync('room_statuses', roomNo, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteRoomStatusFromCloud error:', err);
  }
}

// ============================================================
// STAFF & LOGS
// ============================================================

export async function pushStaffToCloud(staffMember: { name: string; role: string; salary: number }) {
  try {
    enqueueSync('staff', staffMember.name, 'UPSERT', {
      name: staffMember.name,
      role: staffMember.role,
      salary: staffMember.salary,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushStaffToCloud error:', err);
  }
}

export async function deleteStaffFromCloud(name: string) {
  try {
    enqueueSync('staff', name, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteStaffFromCloud error:', err);
  }
}

export async function pushStaffLogToCloud(log: { date: string; staff: string; type: string; amount: number; msg: string }, localId: string) {
  try {
    enqueueSync('staff_logs', localId, 'UPSERT', {
      local_id: localId,
      date: log.date,
      staff: log.staff,
      type: log.type,
      amount: log.amount,
      msg: log.msg,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushStaffLogToCloud error:', err);
  }
}

// ============================================================
// SETTINGS & METADATA
// ============================================================

export async function pushInvoiceSettingsToCloud(settings: InvoiceSettings) {
  try {
    const id = settings.id || 'default-settings';
    enqueueSync('invoice_settings', id, 'UPSERT', {
      ...settings,
      id,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushInvoiceSettingsToCloud error:', err);
  }
}

export async function pushRoomToCloud(room: { roomNo: string; category: string; bedType: string; rent: number; roomName?: string; roomType?: string; floor?: string; description?: string }) {
  try {
    enqueueSync('rooms', room.roomNo, 'UPSERT', {
      room_no: room.roomNo,
      category: room.category,
      bed_type: room.bedType,
      rent: room.rent,
      room_name: room.roomName || null,
      room_type: room.roomType || null,
      floor: room.floor || null,
      description: room.description || null,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushRoomToCloud error:', err);
  }
}

export async function deleteRoomFromCloud(roomNo: string) {
  try {
    enqueueSync('rooms', roomNo, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteRoomFromCloud error:', err);
  }
}

export async function pushCategoryToCloud(name: string) {
  try {
    enqueueSync('room_categories', name, 'UPSERT', {
      name,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushCategoryToCloud error:', err);
  }
}

export async function deleteCategoryFromCloud(name: string) {
  try {
    enqueueSync('room_categories', name, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteCategoryFromCloud error:', err);
  }
}

export async function pushBedTypeToCloud(name: string) {
  try {
    enqueueSync('room_bed_types', name, 'UPSERT', {
      name,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushBedTypeToCloud error:', err);
  }
}

export async function deleteBedTypeFromCloud(name: string) {
  try {
    enqueueSync('room_bed_types', name, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteBedTypeFromCloud error:', err);
  }
}

// ============================================================
// RATE MODES
// ============================================================

export async function pushRateModeToCloud(mode: import('@/types').RateMode, isActive: boolean, sortOrder: number) {
  try {
    enqueueSync('rate_modes', mode.id, 'UPSERT', {
      id: mode.id,
      name: mode.name,
      is_active: isActive,
      sort_order: sortOrder,
      updated_at: new Date().toISOString(),
      source: 'desktop',
    });
  } catch (err) {
    console.error('[SyncActions] pushRateModeToCloud error:', err);
  }
}

export async function deleteRateModeFromCloud(id: string) {
  try {
    enqueueSync('rate_modes', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteRateModeFromCloud error:', err);
  }
}

export async function pushRoomModeRateToCloud(modeId: string, roomNo: string, rate: number) {
  try {
    const id = `${modeId}:${roomNo}`;
    enqueueSync('room_mode_rates', id, 'UPSERT', {
      id,
      mode_id: modeId,
      room_no: roomNo,
      rate,
      updated_at: new Date().toISOString(),
      source: 'desktop',
    });
  } catch (err) {
    console.error('[SyncActions] pushRoomModeRateToCloud error:', err);
  }
}

export async function deleteRoomModeRateFromCloud(modeId: string, roomNo: string) {
  try {
    enqueueSync('room_mode_rates', `${modeId}:${roomNo}`, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteRoomModeRateFromCloud error:', err);
  }
}

export async function pushRateRuleToCloud(rule: import('@/types').RateRule, deleted = false) {
  try {
    const now = new Date().toISOString();
    enqueueSync('rate_rules', rule.id, 'UPSERT', {
      id: rule.id,
      kind: rule.kind,
      name: rule.name || null,
      mode_id: rule.modeId,
      start_date: rule.kind === 'period' ? rule.startDate || null : null,
      end_date: rule.kind === 'period' ? rule.endDate || null : null,
      is_active: deleted ? false : rule.isActive,
      deleted_at: deleted ? now : null,
      updated_at: now,
      source: 'desktop',
    });
  } catch (err) {
    console.error('[SyncActions] pushRateRuleToCloud error:', err);
  }
}

// ============================================================
// USERS & ROLES
// ============================================================

export async function pushAppRoleToCloud(role: import('@/types').AppRole) {
  try {
    enqueueSync('app_roles', role.id, 'UPSERT', {
      id: role.id,
      name: role.name,
      permissions: role.permissions,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushAppRoleToCloud error:', err);
  }
}

export async function deleteAppRoleFromCloud(id: string) {
  try {
    enqueueSync('app_roles', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteAppRoleFromCloud error:', err);
  }
}

export async function pushAppUserToCloud(user: import('@/types').AppUser) {
  try {
    enqueueSync('app_users', user.id, 'UPSERT', {
      id: user.id,
      full_name: user.fullName,
      username: user.username,
      password_hash: user.passwordHash,
      role_id: user.roleId,
      status: user.status,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SyncActions] pushAppUserToCloud error:', err);
  }
}

export async function deleteAppUserFromCloud(id: string) {
  try {
    enqueueSync('app_users', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteAppUserFromCloud error:', err);
  }
}

// ============================================================
// EMPLOYEES (new granular table for mobile)
// ============================================================

export async function pushEmployeeToCloud(emp: Employee) {
  try {
    // Columns match the cloud table (and the phone's reader) one to one.
    enqueueSync('employees', emp.id, 'UPSERT', {
      id: emp.id,
      name: emp.name,
      role_id: emp.roleId || null,
      shift_id: emp.shiftId || null,
      monthly_salary: emp.monthlySalary,
      joining_date: emp.joiningDate || null,
      status: emp.status || 'active',
      phone: emp.phone || null,
      last_working_date: emp.lastWorkingDate || null,
      deleted_at: emp.deleted_at || null,
      ...staffStamp(emp),
    });
  } catch (err) {
    console.error('[SyncActions] pushEmployeeToCloud error:', err);
  }
}

/** Columns every staff row carries. Aadhaar and photos never leave the desktop. */
function staffStamp(r: { created_at?: string; updated_at?: string }) {
  return {
    created_at: r.created_at || new Date().toISOString(),
    updated_at: r.updated_at || new Date().toISOString(),
    source: 'desktop',
  };
}

export async function deleteEmployeeFromCloud(id: string) {
  try {
    enqueueSync('employees', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteEmployeeFromCloud error:', err);
  }
}

// ============================================================
// STAFF ROLES (new granular table for mobile)
// ============================================================

export async function pushStaffRoleToCloud(role: StaffRole) {
  try {
    enqueueSync('staff_roles', role.id, 'UPSERT', {
      id: role.id,
      name: role.name,
      deleted_at: role.deleted_at || null,
      ...staffStamp(role),
    });
  } catch (err) {
    console.error('[SyncActions] pushStaffRoleToCloud error:', err);
  }
}

export async function deleteStaffRoleFromCloud(id: string) {
  try {
    enqueueSync('staff_roles', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteStaffRoleFromCloud error:', err);
  }
}

// ============================================================
// SHIFTS (new granular table for mobile)
// ============================================================

export async function pushShiftToCloud(shift: Shift) {
  try {
    enqueueSync('shifts', shift.id, 'UPSERT', {
      id: shift.id,
      name: shift.name,
      start_time: shift.startTime || null,
      end_time: shift.endTime || null,
      deleted_at: shift.deleted_at || null,
      ...staffStamp(shift),
    });
  } catch (err) {
    console.error('[SyncActions] pushShiftToCloud error:', err);
  }
}

export async function deleteShiftFromCloud(id: string) {
  try {
    enqueueSync('shifts', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteShiftFromCloud error:', err);
  }
}

// ============================================================
// ATTENDANCE (new granular table for mobile)
// ============================================================

export async function pushAttendanceToCloud(record: AttendanceRecord) {
  try {
    // Status goes up exactly as the desktop stores it ('Present', 'Half Day',
    // 'Paid Leave', ...): the phone runs the same salary rules on it.
    enqueueSync('attendance', record.id, 'UPSERT', {
      id: record.id,
      employee_id: record.employeeId,
      date: record.date,
      status: record.status,
      deleted_at: record.deleted_at || null,
      ...staffStamp(record),
    });
  } catch (err) {
    console.error('[SyncActions] pushAttendanceToCloud error:', err);
  }
}

export async function deleteAttendanceFromCloud(id: string) {
  try {
    enqueueSync('attendance', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteAttendanceFromCloud error:', err);
  }
}

// ============================================================
// SALARY ADVANCES (new granular table for mobile)
// ============================================================

export async function pushSalaryAdvanceToCloud(adv: SalaryAdvance) {
  try {
    enqueueSync('salary_advances', adv.id, 'UPSERT', {
      id: adv.id,
      employee_id: adv.employeeId,
      amount: adv.amount,
      deducted_amount: adv.deducted_amount || 0,
      date: adv.date,
      transaction_date: adv.transactionDate || adv.date,
      status: adv.status || 'Open',
      payout_id: adv.payoutId || null,
      reason: adv.reason || null,
      kind: adv.kind || 'advance',
      source_payout_id: adv.sourcePayoutId || null,
      debt_from_cycle_index: adv.debtFromCycleIndex ?? null,
      owed_by_employee: adv.owedByEmployee ?? null,
      resolutions: adv.resolutions ?? null,
      deleted_at: adv.deleted_at || null,
      ...staffStamp(adv),
    });
  } catch (err) {
    console.error('[SyncActions] pushSalaryAdvanceToCloud error:', err);
  }
}

export async function deleteSalaryAdvanceFromCloud(id: string) {
  try {
    enqueueSync('salary_advances', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteSalaryAdvanceFromCloud error:', err);
  }
}

// ============================================================
// BORROWS (new granular table for mobile)
// ============================================================

export async function pushBorrowToCloud(borrow: BorrowRecord) {
  try {
    enqueueSync('borrows', borrow.id, 'UPSERT', {
      id: borrow.id,
      employee_id: borrow.employeeId,
      amount: borrow.amount,
      repaid_amount: borrow.repaid_amount || 0,
      status: borrow.status,
      date: borrow.date,
      transaction_date: borrow.transactionDate || borrow.date,
      payout_id: borrow.payoutId || null,
      reason: borrow.reason || null,
      deleted_at: borrow.deleted_at || null,
      ...staffStamp(borrow),
    });
  } catch (err) {
    console.error('[SyncActions] pushBorrowToCloud error:', err);
  }
}

export async function deleteBorrowFromCloud(id: string) {
  try {
    enqueueSync('borrows', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteBorrowFromCloud error:', err);
  }
}

// ============================================================
// SALARY ADJUSTMENTS (new granular table for mobile)
// ============================================================

export async function pushSalaryAdjustmentToCloud(adj: SalaryAdjustment) {
  try {
    enqueueSync('salary_adjustments', adj.id, 'UPSERT', {
      id: adj.id,
      employee_id: adj.employeeId,
      cycle_id: adj.cycleId || null,
      amount: adj.amount,
      reason: adj.reason || null,
      type: adj.type,
      status: adj.status,
      payout_id: adj.payoutId || null,
      deleted_at: adj.deleted_at || null,
      ...staffStamp(adj),
    });
  } catch (err) {
    console.error('[SyncActions] pushSalaryAdjustmentToCloud error:', err);
  }
}

export async function deleteSalaryAdjustmentFromCloud(id: string) {
  try {
    enqueueSync('salary_adjustments', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteSalaryAdjustmentFromCloud error:', err);
  }
}

// ============================================================
// SALARY PAYMENTS (new granular table for mobile)
// ============================================================

export async function pushSalaryPaymentToCloud(payment: SalaryPayment) {
  try {
    enqueueSync('salary_payments', payment.id, 'UPSERT', {
      id: payment.id,
      employee_id: payment.employeeId,
      month: payment.month,
      slip_number: payment.slipNumber || null,
      cycle_start: payment.cycleStart || null,
      cycle_end: payment.cycleEnd || null,
      cycle_days: payment.cycleDays ?? null,
      salary_used: payment.salaryUsed ?? null,
      per_day: payment.perDay ?? null,
      gross: payment.gross,
      present_days: payment.presentDays ?? null,
      absent_days: payment.absentDays ?? null,
      paid_leave_days: payment.paidLeaveDays ?? null,
      unpaid_leave_days: payment.unpaidLeaveDays ?? null,
      not_marked_days: payment.notMarkedDays ?? null,
      half_days: payment.halfDays ?? null,
      pay_basis_days: payment.payBasisDays ?? null,
      payable_amount: payment.payableAmount ?? null,
      is_transition_cycle: payment.isTransitionCycle ?? null,
      attendance_deduction: payment.attendanceDeduction ?? null,
      earned_amount: payment.earnedAmount ?? null,
      advance_deducted: payment.advance_deducted || 0,
      carried_forward_advance_in: payment.carriedForwardAdvanceIn ?? null,
      carried_forward_advance_out: payment.carriedForwardAdvanceOut ?? null,
      borrow_deducted: payment.borrow_deducted || 0,
      adjustments_total: payment.adjustmentsTotal ?? null,
      net_paid: payment.net_paid,
      paid_on: payment.paid_on,
      payment_ref: payment.payment_ref || null,
      note: payment.note || null,
      status: payment.status || 'Paid',
      is_final_settlement: payment.isFinalSettlement ?? null,
      last_working_date: payment.lastWorkingDate || null,
      deleted_at: payment.deleted_at || null,
      ...staffStamp(payment),
    });
  } catch (err) {
    console.error('[SyncActions] pushSalaryPaymentToCloud error:', err);
  }
}

export async function deleteSalaryPaymentFromCloud(id: string) {
  try {
    enqueueSync('salary_payments', id, 'DELETE');
  } catch (err) {
    console.error('[SyncActions] deleteSalaryPaymentFromCloud error:', err);
  }
}

// ============================================================
// REVENUE DAILY (the same figures as the desktop's Revenue screen)
// ============================================================

type RevenueSource = {
  id: string;
  checkIn?: string;
  checkoutDate?: string;
  finalAmount?: number;
  payMode?: string;
  advance?: number;
  advancePayments?: Array<{ date?: string; amount: number; payMode?: string }>;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Local YYYY-MM-DD, parsed exactly like the Revenue screen does. */
const dayOf = (v?: string) => parseRevenueDate(v)?.ymd ?? '';

/**
 * One day's takings, counted exactly as the Revenue screen counts them: every
 * advance on the day it was paid (refunds are negative advances), plus the
 * balance collected at checkout on the checkout day.
 */
export async function pushRevenueDailyToCloud(date: string, bookings: RevenueSource[], history: RevenueSource[]) {
  try {
    let cash = 0;
    let online = 0;
    const ids: string[] = [];
    const add = (id: string, amount: number, mode?: string) => {
      if (!mode || mode.toLowerCase() === 'cash') cash += amount;
      else online += amount;
      if (!ids.includes(id)) ids.push(id);
    };
    for (const b of [...bookings, ...history]) {
      const pays = b.advancePayments && b.advancePayments.length > 0 ? b.advancePayments : null;
      if (pays) {
        for (const p of pays) if (dayOf(p.date) === date) add(b.id, p.amount, p.payMode);
      } else if (b.advance && dayOf(b.checkIn) === date) {
        add(b.id, b.advance, 'cash');
      }
    }
    for (const h of history) {
      const advTotal = h.advancePayments && h.advancePayments.length > 0 ? h.advancePayments.reduce((a, p) => a + p.amount, 0) : h.advance || 0;
      const remaining = (h.finalAmount || 0) - advTotal;
      if (remaining > 0 && dayOf(h.checkoutDate) === date) add(h.id, remaining, h.payMode);
    }

    const [y, m, d] = date.split('-').map(Number);
    if (ids.length === 0) {
      enqueueSync('revenue_daily', date, 'DELETE');
      return;
    }
    enqueueSync('revenue_daily', date, 'UPSERT', {
      id: date,
      date,
      day: WEEKDAYS[new Date(y, m - 1, d).getDay()],
      cash,
      online,
      total: cash + online,
      booking_ids: ids,
      booking_count: ids.length,
      updated_at: new Date().toISOString(),
      source: 'desktop',
    });
  } catch (err) {
    console.error('[SyncActions] pushRevenueDailyToCloud error:', err);
  }
}

/** Every day a booking moved money on: advances, refunds, check-in and checkout. */
export function revenueDaysOf(rec: RevenueSource): string[] {
  const days = new Set<string>();
  for (const p of rec.advancePayments || []) days.add(dayOf(p.date));
  days.add(dayOf(rec.checkIn));
  days.add(dayOf(rec.checkoutDate));
  days.delete('');
  return [...days];
}

/** Recompute the cloud's daily totals for each day this booking touched. */
export function pushRevenueForRecord(rec: RevenueSource) {
  const { bookings, history } = useStore.getState();
  for (const day of revenueDaysOf(rec)) void pushRevenueDailyToCloud(day, bookings || [], history || []);
}

// ============================================================
// BULK INITIAL SYNC — push all existing staff data to cloud
// ============================================================

export async function syncAllStaffDataToCloud() {
  const state = useStore.getState();

  for (const role of state.staffRoles || []) {
    if (!role.deleted_at) await pushStaffRoleToCloud(role);
  }
  for (const shift of state.shifts || []) {
    if (!shift.deleted_at) await pushShiftToCloud(shift);
  }
  for (const emp of state.employees || []) {
    if (!emp.deleted_at) await pushEmployeeToCloud(emp);
  }
  for (const rec of state.attendance || []) {
    if (!rec.deleted_at) await pushAttendanceToCloud(rec);
  }
  for (const adv of state.salaryAdvances || []) {
    if (!adv.deleted_at) await pushSalaryAdvanceToCloud(adv);
  }
  for (const borrow of state.borrows || []) {
    if (!borrow.deleted_at) await pushBorrowToCloud(borrow);
  }
  for (const adj of state.salaryAdjustments || []) {
    if (!adj.deleted_at) await pushSalaryAdjustmentToCloud(adj);
  }
  for (const payment of state.salaryPayments || []) {
    if (!payment.deleted_at) await pushSalaryPaymentToCloud(payment);
  }

  const dateSet = new Set<string>();
  for (const r of [...(state.bookings || []), ...(state.history || [])]) {
    for (const d of revenueDaysOf(r)) dateSet.add(d);
  }
  for (const date of dateSet) {
    await pushRevenueDailyToCloud(date, state.bookings || [], state.history || []);
  }

  console.log('[SyncActions] Bulk staff data sync complete');
}

const STAFF_UPLOAD_KEY = 'staff_full_upload_v1';

/**
 * Once per computer: send every employee, role, shift, attendance and salary
 * record to the cloud. Before v1.11 staff were sent only when changed, so a
 * desktop's existing staff never reached the phones. Aadhaar and address are
 * never sent (pushEmployeeToCloud leaves them out).
 */
export async function uploadAllStaffOnce() {
  try {
    if (localStorage.getItem(STAFF_UPLOAD_KEY)) return;
    await syncAllStaffDataToCloud();
    localStorage.setItem(STAFF_UPLOAD_KEY, new Date().toISOString());
  } catch (err) {
    console.error('[SyncActions] uploadAllStaffOnce error:', err);
  }
}

// Expose for one-time console call: window.syncAllStaffDataToCloud()
if (typeof window !== 'undefined') {
  (window as any).syncAllStaffDataToCloud = syncAllStaffDataToCloud;
}

/**
 * Deletes a person and everything about them in the cloud (18 Dec 2026, the
 * owner's choice). One call, all or nothing; a tombstone stops an offline
 * device from bringing them back. Needs the internet.
 */
export async function deleteEmployeeEverywhere(id: string): Promise<void> {
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  const { error } = await supabase.rpc('delete_employee_everything', { p_id: id, p_device: getDesktopDeviceId() });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Deleting staff needs the internet.' : error.message);
}
