import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { hasCloudSession, supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';
import { generateUUID } from '@/lib/uuid';
import { isIdPhotoKeeper } from '@/lib/guestIdPhotos';
import { downloadPhoto, keepPhoto, readPhoto, removeCloudPhotos, removePhoto, thumbOf } from '@/lib/purchasePhotos';
import { hasVendor, purchaseFromRow, vendorFromRow, type InventoryPurchase, type InventoryVendor } from '@/utils/purchaseUtils';
import { addDays, todayStr } from '@/utils/roomDayStatus';
import { MARK_KEEP_DAYS, markFromRow, type RoomMark } from '@/utils/roomMarks';

/**
 * Inventory on the PC (22 Dec 2026): purchase bills and vendors, the same as
 * Mauli Bhoj. Saved on this PC first, so it works without internet; changes
 * wait here (`dirty`) and are sent by the 30-second background sync. The
 * newest change wins when a bill was edited in two places.
 * Room Marker marks (27 Dec 2026) are kept and synced the same way.
 */

type Table = 'inventory_purchases' | 'inventory_vendors' | 'room_marks';
type Local<T> = T & { dirty?: boolean };
const KEY = { inventory_purchases: 'purchases', inventory_vendors: 'vendors', room_marks: 'marks' } as const;
const TABLES = Object.keys(KEY) as Table[];

const storage: StateStorage = {
  getItem: async (name) => {
    const api = window.electronAPI;
    if (!api) return localStorage.getItem(name);
    const data = await api.get(name);
    return data ? JSON.stringify(data) : null;
  },
  setItem: async (name, value) => {
    const api = window.electronAPI;
    if (api) await api.set(name, JSON.parse(value));
    else localStorage.setItem(name, value);
  },
  removeItem: async (name) => {
    const api = window.electronAPI;
    if (api) await api.delete(name);
    else localStorage.removeItem(name);
  },
};

interface InventoryState {
  purchases: Local<InventoryPurchase>[];
  vendors: Local<InventoryVendor>[];
  marks: Local<RoomMark>[];
  /** Goes up when photos arrive from a phone, so the pictures load again. */
  photosVer: number;
}

export const useInventory = create<InventoryState>()(
  persist((): InventoryState => ({ purchases: [], vendors: [], marks: [], photosVer: 0 }), {
    name: 'inventory-store',
    storage: createJSONStorage(() => storage),
    partialize: (s) => ({ purchases: s.purchases, vendors: s.vendors, marks: s.marks }) as InventoryState,
  }),
);

/** The saved copy must be loaded before anything is written, or it would be overwritten. */
const loaded = () =>
  new Promise<void>((resolve) => {
    if (useInventory.persist.hasHydrated()) resolve();
    else useInventory.persist.onFinishHydration(() => resolve());
  });

const rowsOf = (table: Table) => useInventory.getState()[KEY[table]] as Local<InventoryPurchase & InventoryVendor & RoomMark>[];
const time = (iso?: string | null) => Date.parse(iso || '') || 0;

function store(table: Table, row: any) {
  const list = rowsOf(table);
  const next = list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [...list, row];
  useInventory.setState({ [KEY[table]]: next } as Partial<InventoryState>);
}

/** A row from the cloud. A change waiting on this PC is kept until it is sent. */
function applyRow(table: Table, raw: any) {
  const row = table === 'inventory_purchases' ? purchaseFromRow(raw) : table === 'room_marks' ? markFromRow(raw) : vendorFromRow(raw);
  const prev = rowsOf(table).find((r) => r.id === row.id);
  if (prev && (prev.dirty || time(prev.updated_at) > time(row.updated_at))) return;
  if (prev && prev.updated_at === row.updated_at && prev.version === row.version) return;
  store(table, row);
  if (table === 'inventory_purchases' && row.deleted_at && prev && !prev.deleted_at) {
    // Deleted on a phone: its photos go from here too.
    const names = (row as InventoryPurchase).bill_photos;
    void Promise.all(names.map(removePhoto)).then(() => removeCloudPhotos(names)).catch(() => undefined);
  }
}

async function put(table: Table, row: any): Promise<void> {
  await loaded();
  const prev = rowsOf(table).find((r) => r.id === row.id);
  const now = new Date().toISOString();
  store(table, { ...row, created_at: prev?.created_at ?? now, updated_at: now, version: prev?.version ?? 0, source: 'desktop', device: getDesktopDeviceId(), dirty: true });
  void sendInventory();
}

export async function savePurchase(p: InventoryPurchase): Promise<void> {
  await put('inventory_purchases', p);
  // A new shop name becomes a vendor, so it can be picked next time.
  const vendors = useInventory.getState().vendors.filter((v) => !v.deleted_at);
  if (p.shop && !hasVendor(vendors, p.shop)) await put('inventory_vendors', { id: generateUUID(), name: p.shop, phone: '' });
}

export async function deletePurchase(p: InventoryPurchase): Promise<void> {
  await put('inventory_purchases', { ...p, deleted_at: new Date().toISOString() });
  for (const name of p.bill_photos) await removePhoto(name);
}

export const saveRoomMark = (m: Omit<RoomMark, 'id'> & { id?: string }) => put('room_marks', { ...m, id: m.id ?? generateUUID() });
export const clearRoomMark = (m: RoomMark) => put('room_marks', { ...m, deleted_at: new Date().toISOString() });

const canSync = async () => !!supabase && (typeof navigator === 'undefined' || navigator.onLine) && (await hasCloudSession());

let sending = false;
/** Sends the changes waiting on this PC. Safe to call often. */
export async function sendInventory(): Promise<boolean> {
  await loaded();
  if (sending) return true;
  if (!TABLES.some((t) => rowsOf(t).some((r) => r.dirty))) return true;
  sending = true;
  try {
    if (!(await canSync())) return false;
    for (const table of TABLES) {
      for (const row of rowsOf(table).filter((r) => r.dirty)) {
        const cur = await supabase!.from(table).select('*').eq('id', row.id).maybeSingle();
        if (cur.error) throw new Error(cur.error.message);
        if (cur.data && time((cur.data as any).updated_at) > time(row.updated_at)) {
          store(table, { ...row, dirty: false });
          applyRow(table, cur.data);
          continue;
        }
        const { dirty: _d, ...cols } = row;
        const sent = { ...cols, version: ((cur.data as any)?.version ?? 0) + 1 };
        const { error } = await supabase!.from(table).upsert(sent as any, { onConflict: 'id' });
        if (error) throw new Error(error.message);
        if (row.deleted_at && row.bill_photos?.length) await removeCloudPhotos(row.bill_photos);
        // Edited again while it was being sent: that change still has to go.
        const now = rowsOf(table).find((r) => r.id === row.id);
        if (now?.updated_at === row.updated_at) store(table, sent);
      }
    }
    return true;
  } catch (e) {
    console.warn('[Inventory] not sent yet:', e);
    return false;
  } finally {
    sending = false;
  }
}

const havePhoto = new Set<string>(); // checked once per app start
let fetching = false;
let lastTry = 0;
/**
 * Copies bill photos taken on a phone to this PC. The lodge computer ("Save
 * guest ID photos here") then removes the cloud copy: the PC keeps the original.
 */
export async function fetchPurchasePhotos(): Promise<void> {
  if (fetching || !window.electronAPI?.photoRead) return;
  fetching = true;
  let changed = false;
  const kept: string[] = [];
  const retry = Date.now() - lastTry > 55_000;
  try {
    for (const p of useInventory.getState().purchases) {
      if (p.deleted_at) continue;
      for (const name of p.bill_photos) {
        if (havePhoto.has(name)) continue;
        if (!(await readPhoto(thumbOf(name)))) {
          if (!retry && missing.has(name)) continue;
          lastTry = Date.now();
          const data = await downloadPhoto(name).catch(() => null);
          if (!data) {
            missing.add(name); // still on the phone; tried again later
            continue;
          }
          await keepPhoto(name, data);
          changed = true;
          kept.push(name);
        } else if (p.source === 'mobile') {
          kept.push(name); // in case the last clean-up was cut short
        }
        missing.delete(name);
        havePhoto.add(name);
      }
    }
    if (kept.length && isIdPhotoKeeper()) {
      const safe: string[] = [];
      for (const n of kept) if (await readPhoto(n)) safe.push(n);
      await removeCloudPhotos(safe);
    }
  } catch (e) {
    console.warn('[Inventory] photos wait for the next round:', e);
  } finally {
    fetching = false;
  }
  if (changed) useInventory.setState((s) => ({ photosVer: s.photosVer + 1 }));
}
const missing = new Set<string>();

const PAGE = 1000;
async function readAll(table: Table, since?: string): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase!.from(table).select('*').order('id').range(from, from + PAGE - 1);
    if (since) q = q.gt('updated_at', since);
    if (table === 'room_marks') q = q.gte('start_date', addDays(todayStr(), -MARK_KEEP_DAYS));
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** One background sync round: send what waits, read what changed since `since` (everything when left out). */
export async function pullPurchaseChanges(since?: string): Promise<boolean> {
  if (!supabase) return false;
  await loaded();
  const sent = await sendInventory();
  try {
    for (const t of TABLES) for (const row of await readAll(t, since)) applyRow(t, row);
  } catch (e) {
    console.warn('[Inventory] not loaded:', e);
    return false;
  }
  void fetchPurchasePhotos();
  return sent;
}

let channel: RealtimeChannel | null = null;

/** Loads Inventory from the cloud and keeps it live (called after sign-in). */
export function startPurchaseSync(): void {
  if (!supabase || channel) return;
  channel = supabase.channel('inventory');
  for (const table of TABLES) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => {
      if ((p.new as any)?.id) void loaded().then(() => applyRow(table, p.new)).then(() => fetchPurchasePhotos());
    });
  }
  channel.subscribe();
  void pullPurchaseChanges();
}
