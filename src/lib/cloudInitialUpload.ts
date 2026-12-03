/**
 * "Sync All Data": queue the desktop's current data (from the persisted
 * store, i.e. SQLite state_kv "mauli-guest-house-storage") for upload.
 *
 * - Uses the same push* mappers as everyday sync, so only real cloud
 *   columns are sent. ID proofs are never included (see syncActions /
 *   syncEngine.sanitizePayload).
 * - Desktop wins: every record is upserted by id, overwriting the cloud copy.
 * - Staff, salary and app-user records are not part of this upload.
 */
import { useStore } from '@/store/useStore';
import {
  pushBookingToCloud,
  pushHistoryToCloud,
  pushRoomToCloud,
  pushRoomStatusToCloud,
  pushCategoryToCloud,
  pushBedTypeToCloud,
  pushRateModeToCloud,
  pushRoomModeRateToCloud,
  pushAppRoleToCloud,
  pushInvoiceSettingsToCloud,
} from '@/lib/syncActions';
import { triggerSyncNow } from '@/lib/syncEngine';

const DONE_KEY = 'cloud_initial_upload_done';

export interface UploadSummary {
  rooms: number;
  bookings: number;
  history: number;
  roomStatuses: number;
  rateModes: number;
  roomRates: number;
  categories: number;
  bedTypes: number;
  roles: number;
  invoiceSettings: number;
}

export async function queueAllLocalData(): Promise<UploadSummary> {
  const s = useStore.getState();
  const summary: UploadSummary = {
    rooms: 0, bookings: 0, history: 0, roomStatuses: 0, rateModes: 0,
    roomRates: 0, categories: 0, bedTypes: 0, roles: 0, invoiceSettings: 0,
  };

  // Lookup tables first, then rooms, then bookings that reference them.
  for (const name of s.customCategories || []) { await pushCategoryToCloud(name); summary.categories++; }
  for (const name of s.customBedTypes || []) { await pushBedTypeToCloud(name); summary.bedTypes++; }
  for (const role of s.appRoles || []) { await pushAppRoleToCloud(role); summary.roles++; }

  const modes = s.rateModes || [];
  for (let i = 0; i < modes.length; i++) {
    await pushRateModeToCloud(modes[i], s.activeRateModeId === modes[i].id, i);
    summary.rateModes++;
  }
  for (const [modeId, rates] of Object.entries(s.roomModeRates || {})) {
    for (const [roomNo, rate] of Object.entries(rates || {})) {
      if (typeof rate === 'number') { await pushRoomModeRateToCloud(modeId, roomNo, rate); summary.roomRates++; }
    }
  }

  for (const room of s.rooms || []) { await pushRoomToCloud(room); summary.rooms++; }
  for (const [roomNo, status] of Object.entries(s.roomStatus || {})) {
    if (status === 'cleaning' || status === 'maintenance') {
      await pushRoomStatusToCloud(roomNo, status);
      summary.roomStatuses++;
    }
  }

  if (s.invoiceSettings) { await pushInvoiceSettingsToCloud(s.invoiceSettings); summary.invoiceSettings++; }

  for (const b of s.bookings || []) { await pushBookingToCloud(b); summary.bookings++; }
  for (const h of s.history || []) { await pushHistoryToCloud(h); summary.history++; }

  triggerSyncNow();
  return summary;
}

const api = () => (typeof window !== 'undefined' ? (window as any).electronAPI : undefined);

export async function isInitialUploadDone(): Promise<boolean> {
  const a = api();
  const v = a?.get ? await a.get(DONE_KEY) : localStorage.getItem(DONE_KEY);
  return Boolean(v);
}

export async function markInitialUploadDone(): Promise<void> {
  const stamp = { at: new Date().toISOString() };
  const a = api();
  if (a?.set) await a.set(DONE_KEY, stamp);
  else localStorage.setItem(DONE_KEY, JSON.stringify(stamp));
}

/** First cloud sign-in on this computer: queue everything once. */
export async function runInitialUploadIfNeeded(): Promise<UploadSummary | null> {
  if (await isInitialUploadDone()) return null;
  const summary = await queueAllLocalData();
  await markInitialUploadDone();
  return summary;
}
