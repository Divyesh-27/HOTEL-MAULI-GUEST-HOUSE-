/**
 * Synchronization Actions — Phase 3 Rebuild
 * 
 * Replaces direct Firebase/Firestore calls with non-blocking enqueuing to SQLite `sync_queue`.
 * All push/delete actions return immediately so UI components (`Dashboard`, `Registration`, etc.)
 * feel 100% instantaneous and offline-safe.
 */
import { enqueueSync } from '@/lib/syncEngine';
import { uploadMediaToCloud } from '@/lib/supabaseBridge';
import { useStore } from '@/store/useStore';
import { Booking, HistoryRecord, InvoiceSettings } from '@/types';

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
  // Aadhaar / ID proof images stay on this computer only: never uploaded or queued.
  if (bucket === 'identity-proofs') return null;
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

export async function pushBookingToCloud(booking: Booking) {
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

export async function pushHistoryToCloud(record: HistoryRecord) {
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

    enqueueSync('bookings', record.id, 'UPSERT', payload);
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
