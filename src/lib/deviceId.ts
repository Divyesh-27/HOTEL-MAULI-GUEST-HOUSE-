import { generateUUID } from '@/lib/uuid';

const KEY = 'desktop_device_id';
let cached: string | null = null;

/**
 * This computer's own id, made once and kept. Every row this desktop sends
 * carries it, so another desktop (lodge PC vs home PC) can tell the change
 * came from somewhere else and apply it, while this desktop skips its own echo.
 */
export function getDesktopDeviceId(): string {
  if (cached) return cached;
  try {
    const existing = localStorage.getItem(KEY);
    if (existing) return (cached = existing);
    const id = `desktop-${generateUUID()}`;
    localStorage.setItem(KEY, id);
    return (cached = id);
  } catch {
    return (cached = `desktop-${generateUUID()}`);
  }
}
