/** Payment QR codes in the cloud (table payment_qrs, public 'payment-qr' images), shared with the phones. */
import { supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';

export interface PaymentQr {
  id: string;
  label: string;
  upi_id: string | null;
  payee_name: string | null;
  image_path: string | null;
  is_default: boolean | null;
  sort_order: number | null;
  deleted_at: string | null;
  version?: number | null;
}

const CACHE_KEY = 'payment_qrs_cache_v1';
const client = () => {
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  return supabase;
};

export const qrImageUrl = (path: string | null | undefined) => (path && supabase ? supabase.storage.from('payment-qr').getPublicUrl(path).data.publicUrl : null);

/** Live QR codes, default first. Falls back to the last list seen when offline. */
export async function listQrs(): Promise<PaymentQr[]> {
  try {
    const { data, error } = await client().from('payment_qrs').select('*').is('deleted_at', null);
    if (error) throw error;
    const list = ((data ?? []) as PaymentQr[]).sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default) || (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.label.localeCompare(b.label));
    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
    return list;
  } catch {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
    } catch {
      return [];
    }
  }
}

export async function uploadQrImage(file: Blob): Promise<string> {
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `qr-${Date.now()}.${ext}`;
  const { error } = await client().storage.from('payment-qr').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Adding a QR needs the internet.' : error.message);
  return path;
}

export async function saveQr(q: { id?: string; label: string; upi_id: string; payee_name: string; image_path: string | null; is_default: boolean }, all: PaymentQr[]): Promise<void> {
  if (!q.label.trim()) throw new Error('Give the QR a name, for example "GPay – Divyesh".');
  if (!q.image_path && !q.upi_id.trim()) throw new Error('Add the QR photo or a UPI ID.');
  const now = new Date().toISOString();
  const old = all.find((x) => x.id === q.id);
  const id = q.id ?? `qr-${crypto.randomUUID()}`;
  const isDefault = q.is_default || all.length === 0;
  const row = {
    id,
    label: q.label.trim(),
    upi_id: q.upi_id.trim() || null,
    payee_name: q.payee_name.trim() || null,
    image_path: q.image_path,
    is_default: isDefault,
    sort_order: old?.sort_order ?? all.length,
    deleted_at: null,
    updated_at: now,
    version: (old?.version ?? 0) + 1,
    device: getDesktopDeviceId(),
    source: 'desktop',
  };
  const { error } = await client().from('payment_qrs').upsert(row);
  if (error) throw new Error(error.message);
  if (isDefault) {
    const others = all.filter((x) => x.id !== id && x.is_default).map((x) => x.id);
    if (others.length) await client().from('payment_qrs').update({ is_default: false, updated_at: now, device: getDesktopDeviceId(), source: 'desktop' }).in('id', others);
  }
}

export async function deleteQr(q: PaymentQr): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await client().from('payment_qrs').update({ deleted_at: now, is_default: false, updated_at: now, device: getDesktopDeviceId(), source: 'desktop' }).eq('id', q.id);
  if (error) throw new Error(error.message);
  if (q.image_path) await client().storage.from('payment-qr').remove([q.image_path]);
}
