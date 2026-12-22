import { supabase } from '@/lib/supabaseBridge';
import { isPhotoName } from '@/utils/purchaseUtils';

/**
 * Purchase bill photos on the PC (22 Dec 2026), as in Mauli Bhoj: plain JPEG
 * files in the app's data folder, with a small "-t" copy for the list. Photos
 * taken on a phone arrive through the private 'purchase-photos' cloud folder.
 */
const BUCKET = 'purchase-photos';
const api = () => (typeof window !== 'undefined' ? window.electronAPI : undefined);
/** Browser preview only: there is no data folder outside the installed app. */
const memory: Record<string, string> = {};

export const thumbOf = (name: string) => name.replace(/\.jpg$/, '-t.jpg');

export async function writePhoto(name: string, dataUrl: string): Promise<void> {
  const a = api();
  if (!a?.photoSave) {
    memory[name] = dataUrl;
    return;
  }
  const r = await a.photoSave(name, dataUrl.split(',')[1]);
  if (!r?.success) throw new Error('The photo was not saved.');
}

export async function readPhoto(name: string): Promise<string | null> {
  const a = api();
  if (!a?.photoRead) return memory[name] ?? null;
  const r = await a.photoRead(name);
  return r?.success ? r.dataUrl : null;
}

export async function removePhoto(name: string): Promise<void> {
  const a = api();
  for (const n of [name, thumbOf(name)]) {
    if (a?.photoDelete) await a.photoDelete(n);
    else delete memory[n];
  }
}

/** Shrinks a photo so a slow PC can show it quickly. */
export const shrink = (src: string, max: number, quality: number) =>
  new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      const ctx = c.getContext('2d');
      if (!ctx) return reject(new Error('no canvas'));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('not an image'));
    img.src = src;
  });

export const blobToDataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/** Saves a photo with its thumbnail. */
export async function keepPhoto(name: string, dataUrl: string): Promise<void> {
  await writePhoto(name, dataUrl);
  await writePhoto(thumbOf(name), await shrink(dataUrl, 240, 0.6));
}

/** null when the cloud does not have it (yet). */
export async function downloadPhoto(name: string): Promise<string | null> {
  if (!supabase || !isPhotoName(name)) return null;
  const { data, error } = await supabase.storage.from(BUCKET).download(name);
  return error || !data ? null : blobToDataUrl(new Blob([data], { type: 'image/jpeg' }));
}

export async function removeCloudPhotos(names: string[]): Promise<void> {
  const ok = names.filter(isPhotoName);
  if (!supabase || !ok.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(ok);
  if (error) throw new Error(error.message);
}
