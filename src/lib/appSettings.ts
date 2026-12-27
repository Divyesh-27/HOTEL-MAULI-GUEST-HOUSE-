/**
 * The lodge checkout time (14 Dec 2026), shared by every device through the
 * cloud (app_settings, row 'default'). Kept on this PC too, so it works
 * offline. Changes from a phone arrive live.
 */
import { useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';
import { DEFAULT_CHECKOUT_POLICY, type CheckoutPolicy } from '@/utils/availabilityUtils';
import { roomCardViewOf, type RoomCardView } from '@/utils/roomMarks';

const KEY = 'checkout_policy_v1';
const listeners = new Set<() => void>();

function read(): CheckoutPolicy {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as CheckoutPolicy | null;
    if (v && typeof v.enabled === 'boolean' && typeof v.time === 'string') return v;
  } catch {
    /* fall through */
  }
  return DEFAULT_CHECKOUT_POLICY;
}

let current: CheckoutPolicy = read();

function set(next: CheckoutPolicy) {
  if (next.enabled === current.enabled && next.time === current.time) return;
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

// Which room cards to show (27 Dec 2026): normal, Room Marker or both.
const VIEW_KEY = 'room_card_view_v1';
let cardView: RoomCardView = roomCardViewOf(localStorage.getItem(VIEW_KEY));

function setCardView(next: RoomCardView) {
  if (next === cardView) return;
  cardView = next;
  try {
    localStorage.setItem(VIEW_KEY, next);
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

export function useRoomCardView(): RoomCardView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => cardView,
  );
}

export async function saveRoomCardView(view: RoomCardView): Promise<void> {
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  const { error } = await supabase
    .from('app_settings')
    .upsert({ id: 'default', room_card_view: view, updated_at: new Date().toISOString(), device: getDesktopDeviceId(), source: 'desktop' });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Try again when online.' : error.message);
  setCardView(view);
}

const fromRow = (r: { checkout_time_enabled?: boolean | null; checkout_time?: string | null } | null): CheckoutPolicy | null =>
  r ? { enabled: r.checkout_time_enabled !== false, time: r.checkout_time || DEFAULT_CHECKOUT_POLICY.time } : null;

export const getCheckoutPolicy = () => current;

export function useCheckoutPolicy(): CheckoutPolicy {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

let started = false;
/** Loads the setting from the cloud and listens for changes. Safe to call more than once. */
export function startCheckoutPolicySync(): void {
  if (started || !supabase) return;
  started = true;
  const sb = supabase;
  const load = async () => {
    const { data, error } = await sb.from('app_settings').select('checkout_time_enabled, checkout_time, room_card_view').eq('id', 'default').maybeSingle();
    if (!error) {
      const p = fromRow(data as never);
      if (p) set(p);
      if (data) setCardView(roomCardViewOf((data as { room_card_view?: string }).room_card_view));
    }
  };
  void load();
  sb.channel('app-settings-checkout')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, (payload) => {
      const p = fromRow((payload.new ?? null) as never);
      if (p) set(p);
      const view = (payload.new as { room_card_view?: string } | null)?.room_card_view;
      if (view) setCardView(roomCardViewOf(view));
    })
    .subscribe();
  // Catch up after sleep or a dropped connection.
  window.addEventListener('focus', () => void load());
}

export async function saveCheckoutPolicy(enabled: boolean, time: string): Promise<void> {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Pick a valid time.');
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  const { error } = await supabase
    .from('app_settings')
    .upsert({ id: 'default', checkout_time_enabled: enabled, checkout_time: time, updated_at: new Date().toISOString(), device: getDesktopDeviceId(), source: 'desktop' });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Try again when online.' : error.message);
  set({ enabled, time });
}
