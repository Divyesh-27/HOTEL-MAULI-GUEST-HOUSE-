/**
 * Guest ID photos from the phone's guest form link (8 Dec 2026).
 *
 * A guest uploads their ID photo into the private 'guest-id-photos' bucket.
 * The lodge computer (the one with "Save guest ID photos here" ticked in
 * Admin → Cloud Sync) copies each photo into the booking's identityProof as
 * soon as the desk applies the form. The cloud copy stays while the guest is
 * staying, so the phones can still show the ID, and is deleted once the
 * booking is checked out, cancelled or deleted (or after 30 days). Photos of
 * forms the guest never finished are deleted without being kept.
 */
import { supabase, hasCloudSession } from '@/lib/supabaseBridge';
import { useStore } from '@/store/useStore';

const KEEPER_KEY = 'keep_guest_id_photos';
const BUCKET = 'guest-id-photos';
/** A filled form the desk never applied is archived after this long anyway. */
const SUBMITTED_GRACE_MS = 24 * 60 * 60 * 1000;
/** The cloud copy is removed after this long even if the stay never ends. */
const CLOUD_MAX_MS = 30 * 24 * 60 * 60 * 1000;
const SAVED_KEY = 'guest_id_saved_forms';

const savedForms = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const markSaved = (id: string) => {
  const s = savedForms();
  s.add(id);
  localStorage.setItem(SAVED_KEY, JSON.stringify([...s].slice(-500)));
};

/** Still staying (or reserved): the phones may want to see the ID. */
function stayOpen(bookingId: string): boolean {
  return useStore.getState().bookings.some((b) => b.id === bookingId);
}

export const isIdPhotoKeeper = () => localStorage.getItem(KEEPER_KEY) === '1';
export function setIdPhotoKeeper(on: boolean) {
  if (on) localStorage.setItem(KEEPER_KEY, '1');
  else localStorage.removeItem(KEEPER_KEY);
  if (on) void archiveGuestIdPhotos();
}

interface FormRow {
  id: string;
  token: string;
  booking_id: string;
  status: string;
  submitted_at: string | null;
  applied_at: string | null;
  photo_paths: string[];
}

const blobToImage = (blob: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });

/** Front and back stacked into one JPEG data URL (the booking holds one image). */
async function combine(blobs: Blob[]): Promise<string> {
  const imgs = await Promise.all(blobs.map(blobToImage));
  const width = Math.max(...imgs.map((i) => i.naturalWidth));
  const gap = imgs.length > 1 ? 16 : 0;
  const height = imgs.reduce((s, i) => s + Math.round(i.naturalHeight * (width / i.naturalWidth)), 0) + gap * (imgs.length - 1);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  let y = 0;
  for (const img of imgs) {
    const h = Math.round(img.naturalHeight * (width / img.naturalWidth));
    ctx.drawImage(img, 0, y, width, h);
    y += h + gap;
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Puts the photo on the booking (active or past) on this computer only. */
function attach(bookingId: string, dataUrl: string): boolean {
  const s = useStore.getState();
  if (s.bookings.some((b) => b.id === bookingId)) {
    useStore.setState({ bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, identityProof: dataUrl } : b)) });
    return true;
  }
  if (s.history.some((h) => h.id === bookingId)) {
    useStore.setState({ history: s.history.map((h) => (h.id === bookingId ? { ...h, identityProof: dataUrl } : h)) });
    return true;
  }
  return false;
}

let running = false;
export async function archiveGuestIdPhotos(now: Date = new Date()): Promise<number> {
  if (!supabase || running || !isIdPhotoKeeper()) return 0;
  if (!(await hasCloudSession())) return 0;
  running = true;
  let done = 0;
  try {
    const { data, error } = await supabase
      .from('guest_forms')
      .select('id, token, booking_id, status, submitted_at, applied_at, photo_paths')
      .is('photos_archived_at', null)
      .neq('status', 'pending')
      .limit(50);
    if (error) {
      // Table not there yet (older cloud): nothing to do.
      if (!/does not exist|schema cache/i.test(error.message)) console.warn('[GuestID] list failed:', error.message);
      return 0;
    }
    for (const f of (data || []) as FormRow[]) {
      const finished = f.status === 'expired' || f.status === 'revoked';
      let paths = f.photo_paths || [];
      // An unfinished form lists no photos, but the guest may have uploaded some.
      if (finished) {
        const ls = await supabase.storage.from(BUCKET).list(f.token);
        if (!ls.error) paths = (ls.data || []).map((o) => `${f.token}/${o.name}`);
      }
      const stale = f.status === 'submitted' && f.submitted_at && now.getTime() - Date.parse(f.submitted_at) > SUBMITTED_GRACE_MS;
      // The desk still needs the cloud copy to check a filled form on the phone.
      if (f.status === 'submitted' && !stale) continue;
      const since = Date.parse(f.applied_at || f.submitted_at || '') || now.getTime();
      const tooOld = now.getTime() - since >= CLOUD_MAX_MS;
      if (paths.length > 0 && !finished) {
        if (!savedForms().has(f.id)) {
          const blobs: Blob[] = [];
          for (const p of paths) {
            const res = await supabase.storage.from(BUCKET).download(p);
            if (res.error || !res.data) throw new Error(`download ${p}: ${res.error?.message}`);
            blobs.push(res.data);
          }
          if (attach(f.booking_id, await combine(blobs))) {
            markSaved(f.id);
            done++;
          } else if (!tooOld) {
            // The booking has not reached this computer yet: try again next round.
            continue;
          }
        }
        // Keep the cloud copy while the guest is still here.
        if (stayOpen(f.booking_id) && !tooOld) continue;
      }
      if (paths.length > 0) {
        const rm = await supabase.storage.from(BUCKET).remove(paths);
        if (rm.error) throw new Error(`delete: ${rm.error.message}`);
      }
      await supabase.from('guest_forms').update({ photos_archived_at: new Date().toISOString() }).eq('id', f.id);
    }
    await tidyRequestPhotos();
    if (done) console.log(`[GuestID] Saved ${done} guest ID photo(s) on this computer.`);
  } catch (err) {
    console.warn('[GuestID] archive error:', err);
  } finally {
    running = false;
  }
  return done;
}

/**
 * Reserve-link photos (14 Dec 2026). A request that became a booking has a
 * guest_forms row with the same token, and the loop above keeps its photos.
 * A request that was declined, cancelled before a hold, or expired never
 * becomes a stay: its photos are deleted from the cloud, not kept.
 */
async function tidyRequestPhotos(): Promise<void> {
  if (!supabase) return;
  const { data, error } = await supabase
    .from('booking_requests')
    .select('id, token, status, photo_paths')
    .is('photos_archived_at', null)
    .in('status', ['expired', 'declined', 'cancelled'])
    .limit(50);
  if (error) return; // older cloud without the column
  for (const r of (data || []) as { id: string; token: string; status: string; photo_paths: string[] | null }[]) {
    const linked = await supabase.from('guest_forms').select('id').eq('token', r.token).maybeSingle();
    if (!linked.error && !linked.data) {
      const ls = await supabase.storage.from(BUCKET).list(r.token);
      const paths = ls.error ? r.photo_paths || [] : (ls.data || []).map((o) => `${r.token}/${o.name}`);
      if (paths.length > 0) {
        const rm = await supabase.storage.from(BUCKET).remove(paths);
        if (rm.error) continue;
      }
    }
    await supabase.from('booking_requests').update({ photos_archived_at: new Date().toISOString() }).eq('id', r.id);
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Runs now and every 3 minutes while the app is open. */
export function startGuestIdPhotoArchive() {
  void archiveGuestIdPhotos();
  if (!timer) timer = setInterval(() => void archiveGuestIdPhotos(), 3 * 60 * 1000);
}
