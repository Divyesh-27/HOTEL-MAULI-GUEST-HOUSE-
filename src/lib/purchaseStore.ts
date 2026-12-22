import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';
import { generateUUID } from '@/lib/uuid';
import { toLocalDateString } from '@/utils/dateUtils';
import {
  adjustmentFor,
  checkBill,
  checkItem,
  checkMove,
  stockByItem,
  type PurchaseBill,
  type PurchaseItem,
  type StockMove,
} from '@/utils/purchaseUtils';

/**
 * Purchase on the PC (20 Dec 2026). The cloud tables are shared with the
 * phone; this store keeps a full copy in the PC's own database (the same
 * key-value store as the rest of the app), loaded from the cloud, kept live,
 * and saved to the cloud first. Saving needs the internet; the copy can
 * always be read.
 */

type Table = 'purchase_items' | 'purchase_bills' | 'purchase_stock_moves';

const storage: StateStorage = {
  getItem: async (name) => {
    const api = (window as any).electronAPI;
    if (api) {
      const data = await api.get(name);
      return data ? JSON.stringify(data) : null;
    }
    return localStorage.getItem(name);
  },
  setItem: async (name, value) => {
    const api = (window as any).electronAPI;
    if (api) await api.set(name, JSON.parse(value));
    else localStorage.setItem(name, value);
  },
  removeItem: async (name) => {
    const api = (window as any).electronAPI;
    if (api) await api.delete(name);
    else localStorage.removeItem(name);
  },
};

interface PurchaseState {
  items: PurchaseItem[];
  bills: PurchaseBill[];
  moves: StockMove[];
  loadedAt: string | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  saveItem: (item: Omit<PurchaseItem, 'id'> & { id?: string }, stockNow?: number) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  saveBill: (bill: Omit<PurchaseBill, 'id'> & { id?: string }) => Promise<void>;
  deleteBill: (id: string) => Promise<void>;
  addMove: (move: Omit<StockMove, 'id' | 'item_name'>) => Promise<void>;
  deleteMove: (id: string) => Promise<void>;
  apply: (table: Table, row: any) => void;
}

const keyOf: Record<Table, 'items' | 'bills' | 'moves'> = {
  purchase_items: 'items',
  purchase_bills: 'bills',
  purchase_stock_moves: 'moves',
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
function normalise(table: Table, r: any): any {
  if (table === 'purchase_items') return { ...r, opening_quantity: num(r.opening_quantity), min_quantity: num(r.min_quantity), purchase_price: num(r.purchase_price) };
  if (table === 'purchase_bills') return { ...r, invoice_amount: num(r.invoice_amount), gst_amount: num(r.gst_amount), total_amount: num(r.total_amount) };
  return { ...r, quantity_added: num(r.quantity_added), quantity_removed: num(r.quantity_removed) };
}

function needCloud() {
  if (!supabase) throw new Error('Cloud is not set up on this PC.');
  if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('No internet. Saving purchases needs the internet so the phone gets it too.');
  return supabase;
}

/** Upserts one row; a newer copy in the cloud (changed on the phone) is refused. */
async function write(table: Table, row: any, prev: { version?: number } | undefined): Promise<any> {
  const db = needCloud();
  const now = new Date().toISOString();
  const full = { ...row, updated_at: now, version: (prev?.version ?? 0) + 1, source: 'desktop', device: getDesktopDeviceId() };
  if (prev) {
    const { data, error } = await db.from(table).update(full).eq('id', row.id).eq('version', prev.version ?? 1).select().maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('This was changed on another device just now. It has been reloaded; please try again.');
    return data;
  }
  const { data, error } = await db.from(table).insert({ ...full, created_at: now }).select().single();
  if (error) throw new Error(error.message);
  return data;
}

export const usePurchase = create<PurchaseState>()(
  persist(
    (set, get) => ({
      items: [],
      bills: [],
      moves: [],
      loadedAt: null,
      loading: false,
      error: null,

      apply: (table, raw) => {
        const row = normalise(table, raw);
        const key = keyOf[table];
        set((s) => {
          const list = s[key] as any[];
          const i = list.findIndex((x) => x.id === row.id);
          if (i >= 0 && (list[i].version ?? 0) > (row.version ?? 0)) return {};
          const next = i >= 0 ? list.map((x, k) => (k === i ? row : x)) : [...list, row];
          return { [key]: next } as Partial<PurchaseState>;
        });
      },

      refresh: async () => {
        if (!supabase) return;
        set({ loading: true, error: null });
        try {
          const [it, bi, mo] = await Promise.all([
            supabase.from('purchase_items').select('*'),
            supabase.from('purchase_bills').select('*'),
            supabase.from('purchase_stock_moves').select('*'),
          ]);
          const err = it.error || bi.error || mo.error;
          if (err) throw new Error(err.message);
          set({
            items: (it.data ?? []).map((r) => normalise('purchase_items', r)),
            bills: (bi.data ?? []).map((r) => normalise('purchase_bills', r)),
            moves: (mo.data ?? []).map((r) => normalise('purchase_stock_moves', r)),
            loadedAt: new Date().toISOString(),
            loading: false,
          });
        } catch (e) {
          set({ loading: false, error: e instanceof Error ? e.message : String(e) });
        }
      },

      saveItem: async (input, stockNow) => {
        const draft = { ...input, item_name: input.item_name.trim(), id: input.id || generateUUID() } as PurchaseItem;
        const ok = checkItem(draft);
        if ('error' in ok) throw new Error(ok.error);
        const prev = get().items.find((i) => i.id === draft.id);
        const { deleted_at: _d, created_at: _c, updated_at: _u, version: _v, source: _s, device: _dv, ...cols } = draft;
        const saved = await write('purchase_items', cols, prev);
        get().apply('purchase_items', saved);
        // A changed stock count on an existing item becomes an Adjustment move.
        if (prev && stockNow !== undefined) {
          const current = stockByItem(get().items, get().moves).get(prev.id) ?? 0;
          const adj = adjustmentFor(saved, current, stockNow, toLocalDateString(), generateUUID());
          if (adj) get().apply('purchase_stock_moves', await write('purchase_stock_moves', adj, undefined));
        }
      },

      deleteItem: async (id) => {
        const prev = get().items.find((i) => i.id === id);
        if (!prev) return;
        get().apply('purchase_items', await write('purchase_items', { id, deleted_at: new Date().toISOString() }, prev));
      },

      saveBill: async (input) => {
        const draft = { ...input, vendor: input.vendor.trim(), id: input.id || generateUUID() } as PurchaseBill;
        const ok = checkBill(draft);
        if ('error' in ok) throw new Error(ok.error);
        const prev = get().bills.find((b) => b.id === draft.id);
        const { deleted_at: _d, created_at: _c, updated_at: _u, version: _v, source: _s, device: _dv, ...cols } = draft;
        get().apply('purchase_bills', await write('purchase_bills', cols, prev));
      },

      deleteBill: async (id) => {
        const prev = get().bills.find((b) => b.id === id);
        if (!prev) return;
        get().apply('purchase_bills', await write('purchase_bills', { id, deleted_at: new Date().toISOString() }, prev));
      },

      addMove: async (input) => {
        const item = get().items.find((i) => i.id === input.item_id && !i.deleted_at);
        const current = item ? stockByItem(get().items, get().moves).get(item.id) : undefined;
        const ok = checkMove(input, current);
        if ('error' in ok) throw new Error(ok.error);
        const row = { ...input, id: generateUUID(), item_name: item!.item_name };
        get().apply('purchase_stock_moves', await write('purchase_stock_moves', row, undefined));
      },

      deleteMove: async (id) => {
        const prev = get().moves.find((m) => m.id === id);
        if (!prev) return;
        get().apply('purchase_stock_moves', await write('purchase_stock_moves', { id, deleted_at: new Date().toISOString() }, prev));
      },
    }),
    {
      name: 'purchase-store',
      storage: createJSONStorage(() => storage),
      partialize: (s) => ({ items: s.items, bills: s.bills, moves: s.moves, loadedAt: s.loadedAt }),
    },
  ),
);

/** Background sync: rows changed since `since`. Only the changed ones are read. */
export async function pullPurchaseChanges(since: string): Promise<boolean> {
  if (!supabase) return false;
  const tables = Object.keys(keyOf) as Table[];
  const res = await Promise.all(tables.map((t) => supabase!.from(t).select('*').gt('updated_at', since)));
  res.forEach((r, i) => (r.data ?? []).forEach((row) => usePurchase.getState().apply(tables[i], row)));
  const ok = res.every((r) => !r.error);
  if (ok) usePurchase.setState({ loadedAt: new Date().toISOString(), error: null });
  return ok;
}

let channel: RealtimeChannel | null = null;

/** Loads Purchase from the cloud and keeps it live (called after sign-in). */
export function startPurchaseSync(): void {
  if (!supabase || channel) return;
  const { apply, refresh } = usePurchase.getState();
  channel = supabase.channel('purchase');
  for (const table of Object.keys(keyOf) as Table[]) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => {
      if (p.new && (p.new as any).id) apply(table, p.new);
    });
  }
  channel.subscribe();
  void refresh();
}

export function stopPurchaseSync(): void {
  if (channel && supabase) void supabase.removeChannel(channel);
  channel = null;
}
