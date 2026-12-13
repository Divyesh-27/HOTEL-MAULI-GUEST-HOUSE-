/**
 * Online bookings on the desktop (13 Dec 2026): Reserve booking request links
 * and guest check-in form links, the same flows as the phone app
 * (lodge-manager-mobile src/data/bookingRequest.ts and guestForm.ts; the
 * matching rules are copied from there). Cloud side: public.booking_requests,
 * public.guest_forms and their functions (supabase/migrations/2026120810…,
 * 20261213100000_booking_requests_qr_links.sql). Needs the internet.
 */
import { supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';
import { findFirstConflictDate, formatDayLabel } from '@/utils/roomDayStatus';
import type { Booking, Room } from '@/types';

export const FORM_PAGE = 'https://divyesh-27.github.io/lodge-manager-mobile/';
export const HOLD_HOURS = 3;
export const NO_REFUND = 'No refund on cancellation.';

export type RequestStatus = 'pending' | 'submitted' | 'offered' | 'confirmed' | 'expired' | 'declined' | 'cancelled';

export interface RequestData {
  guest_name?: string;
  mobile?: string;
  address?: string;
  persons?: string;
  check_in_date?: string;
  check_in_time?: string;
  nights?: string;
  rooms_needed?: string;
  beds_per_room?: string;
  room_type?: string;
  floor?: string;
  notes?: string;
}

export interface RequestOffer {
  room_nos: string[];
  check_in: string;
  days: number;
  total: number;
  advance_due: number;
}

export interface BookingRequestRow {
  id: string;
  token: string;
  mobile: string | null;
  hotel_name: string | null;
  prefill: { guest_name?: string; mobile?: string };
  status: RequestStatus;
  submitted_at: string | null;
  data: RequestData | null;
  offer: RequestOffer | null;
  hold_until: string | null;
  booking_id: string | null;
  booking_no: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GuestFormData {
  guest_name?: string;
  mobile?: string;
  address?: string;
  persons?: string;
  other_persons?: string;
  age?: string;
  occupation?: string;
  identity_proof_type?: string;
  coming_from?: string;
  going_to?: string;
  car_no?: string;
  car_model?: string;
  customer_gstin?: string;
}

export interface GuestFormRow {
  id: string;
  token: string;
  booking_id: string;
  status: 'pending' | 'submitted' | 'applied' | 'expired' | 'revoked';
  opened_at: string | null;
  first_input_at: string | null;
  submitted_at: string | null;
  data: GuestFormData | null;
  photo_paths: string[];
  created_at: string;
}

// ---------- small helpers ----------

/** 32 random bytes, base64url (43 characters). */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const requestLink = (token: string) => `${FORM_PAGE}#r=${token}`;
export const formLink = (token: string) => `${FORM_PAGE}#t=${token}`;
export const holdUntil = (now: Date, hours = HOLD_HOURS) => new Date(now.getTime() + hours * 3_600_000).toISOString();
export const suggestedAdvance = (total: number) => (total > 0 ? Math.round(total / 2) : 0);
export const rupees = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** "2:00 PM" from a local "YYYY-MM-DDTHH:mm" or an ISO time. */
export function timeOf(value: string | null | undefined): string {
  if (!value) return '';
  let h: number, m: number;
  if (/Z$|[+-]\d{2}:\d{2}$/.test(value)) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    h = d.getHours();
    m = d.getMinutes();
  } else {
    const t = /T(\d{2}):(\d{2})/.exec(value);
    if (!t) return '';
    h = +t[1];
    m = +t[2];
  }
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "20-12-2026, 2:00 PM" */
export function dateTimeLabel(value: string | null | undefined): string {
  if (!value) return '-';
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(value);
  const d = iso ? new Date(value) : null;
  const day = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : value.slice(0, 10);
  const t = timeOf(value);
  return `${formatDayLabel(day)}${t ? `, ${t}` : ''}`;
}

/** A guest's mobile as WhatsApp wants it (91 + 10 digits), or null. */
export function whatsAppNumber(mobile: string | undefined | null): string | null {
  let d = String(mobile ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10 && /^[6-9]/.test(d)) return `91${d}`;
  if (d.length >= 11 && d.length <= 15) return d;
  return null;
}

/** Opens the guest's own WhatsApp chat (WhatsApp Desktop or web) with the message; the desk presses Send. */
export async function openWhatsApp(mobile: string | undefined | null, text: string): Promise<void> {
  const phone = whatsAppNumber(mobile);
  if (!phone) {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    throw new Error('No valid mobile number. The message is copied; paste it where you like.');
  }
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  const api = (window as any).electronAPI;
  if (api?.openWhatsApp) await api.openWhatsApp(url);
  else window.open(url, '_blank');
}

// ---------- booking requests: what the guest asked for ----------

export function requestedCheckIn(d: RequestData | null): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(d?.check_in_date ?? '') ? d!.check_in_date! : '';
  if (!day) return '';
  const t = /^(\d{1,2}):(\d{2})/.exec(d?.check_in_time ?? '');
  return `${day}T${t ? `${t[1].padStart(2, '0')}:${t[2]}` : '12:00'}`;
}
export const requestedNights = (d: RequestData | null) => Math.max(1, Math.min(60, Math.floor(Number(d?.nights) || 1)));
export const requestedRooms = (d: RequestData | null) => Math.max(1, Math.min(10, Math.floor(Number(d?.rooms_needed) || 1)));

export function bedsOf(bedType: string | undefined): number | null {
  const t = (bedType ?? '').toLowerCase();
  const n = /(\d+)/.exec(t);
  if (n) return Number(n[1]);
  if (/single/.test(t)) return 1;
  if (/double|twin|queen|king/.test(t)) return 2;
  if (/triple/.test(t)) return 3;
  return null;
}

export function floorOf(floor: string | undefined): string | null {
  const t = (floor ?? '').trim().toLowerCase();
  if (!t) return null;
  if (/^(g|gr|ground|0)/.test(t)) return 'Ground';
  const n = /(\d+)/.exec(t)?.[1] ?? (/first/.test(t) ? '1' : /second/.test(t) ? '2' : /third/.test(t) ? '3' : '');
  if (!n) return null;
  const k = Number(n);
  return `${k}${k === 1 ? 'st' : k === 2 ? 'nd' : k === 3 ? 'rd' : 'th'}`;
}

const sameType = (category: string, wanted: string) => {
  const c = category.toLowerCase().replace(/[^a-z]/g, '');
  const w = wanted.toLowerCase().replace(/[^a-z]/g, '');
  if (w === 'nonac') return c === 'aircooled' || c === 'nonac';
  return c === w;
};

export interface RoomMatch {
  room: Room;
  score: number;
  misses: string[];
}

/** Rooms free for the whole stay (shared availability rule), best match first. */
export function matchRooms(checkIn: string, nights: number, d: RequestData | null, rooms: Room[], bookings: Booking[], roomStatus: Record<string, string | undefined>): RoomMatch[] {
  if (!checkIn) return [];
  const type = d?.room_type && d.room_type !== 'Any' ? d.room_type : '';
  const floor = d?.floor && d.floor !== 'Any' ? d.floor : '';
  const beds = Number(d?.beds_per_room) || 0;
  return rooms
    .filter((r) => String(roomStatus[r.roomNo] ?? '').toLowerCase() !== 'maintenance')
    .filter((r) => findFirstConflictDate(r.roomNo, checkIn, nights, bookings) === null)
    .map((room) => {
      const misses: string[] = [];
      let score = 0;
      if (!type || sameType(room.category, type)) score += 4;
      else misses.push(room.category);
      const f = floorOf(room.floor);
      if (!floor || f === floor) score += 2;
      else misses.push(f ? `${f} floor` : 'floor not set');
      const b = bedsOf(room.bedType);
      if (!beds || b === beds) score += 1;
      else misses.push(b ? `${b} beds` : 'beds not set');
      return { room, score, misses };
    })
    .sort((a, b) => b.score - a.score || a.room.roomNo.localeCompare(b.room.roomNo, undefined, { numeric: true }));
}

export function requirementsLine(d: RequestData | null): string {
  if (!d) return '';
  const rooms = requestedRooms(d);
  return [
    `${rooms} room${rooms === 1 ? '' : 's'}`,
    d.room_type && d.room_type !== 'Any' ? d.room_type : 'any type',
    d.beds_per_room ? `${d.beds_per_room} bed${d.beds_per_room === '1' ? '' : 's'} per room` : '',
    d.floor && d.floor !== 'Any' ? `${d.floor} floor` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ratesForTotal(roomNos: string[], days: number, total: number): Record<string, number> {
  const per = Math.round((total / Math.max(1, days) / Math.max(1, roomNos.length)) * 100) / 100;
  return Object.fromEntries(roomNos.map((r) => [r, per]));
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'Guest';
const hotelOf = (h: string) => h.trim() || 'Hotel Mauli Guest House';
const stayLine = (checkIn: string, days: number) => `${dateTimeLabel(checkIn)} · ${days} night${days === 1 ? '' : 's'}`;

export const requestMessage = (guestName: string, hotel: string, link: string) =>
  `Namaste ${firstName(guestName)}, thank you for choosing ${hotelOf(hotel)}! Please fill in your details and room requirements here:\n${link}\n\nYour booking is confirmed only after the advance payment. ${NO_REFUND}`;

export const paymentRequestMessage = (guestName: string, hotel: string, o: RequestOffer, holdTill: string, link: string) =>
  [
    `Namaste ${firstName(guestName)}, your room at ${hotelOf(hotel)} is ready:`,
    `Room ${o.room_nos.join(', ')} · ${stayLine(o.check_in, o.days)}`,
    `Total: ${rupees(o.total)}`,
    `Advance to confirm: ${rupees(o.advance_due)}`,
    '',
    `Pay the advance here (QR / UPI):\n${link}`,
    '',
    `The room is held for you for ${HOLD_HOURS} hours${timeOf(holdTill) ? ` (till ${timeOf(holdTill)})` : ''}. Your booking is confirmed only after the advance payment. ${NO_REFUND}`,
  ].join('\n');

export const confirmationMessage = (guestName: string, hotel: string, bookingNo: string, o: RequestOffer, paid: number) =>
  [
    'Booking confirmed ✅',
    hotelOf(hotel),
    `Booking no. ${bookingNo}`,
    `Guest: ${guestName.trim()}`,
    `Room ${o.room_nos.join(', ')} · ${stayLine(o.check_in, o.days)}`,
    `Advance received: ${rupees(paid)}`,
    `Balance at check-in: ${rupees(Math.max(0, o.total - paid))}`,
    '',
    NO_REFUND,
  ].join('\n');

export const formMessage = (guestName: string, hotel: string, link: string) =>
  `Namaste ${firstName(guestName)}, welcome to ${hotelOf(hotel)}! Please fill in your check-in details here:\n${link}\n\nThe link works for 5 minutes after you open it (30 minutes once you start typing).`;

// ---------- cloud ----------

const client = () => {
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  return supabase;
};
const friendly = (msg: string) =>
  /guest_form_limit_reached/.test(msg)
    ? "This month's links are used up. They open again on the 1st, or ask for the bigger plan."
    : /fetch|network/i.test(msg)
      ? 'No internet. Links need the internet.'
      : msg;

export async function listRequests(): Promise<BookingRequestRow[]> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data, error } = await client().from('booking_requests').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(friendly(error.message));
  return (data ?? []) as BookingRequestRow[];
}

export async function createRequest(mobile: string, name: string, hotel: string): Promise<{ row: BookingRequestRow; token: string }> {
  const token = newToken();
  const { data, error } = await client()
    .from('booking_requests')
    .insert({ token, mobile: mobile.trim(), hotel_name: hotel || 'Hotel Mauli Guest House', prefill: { guest_name: name.trim(), mobile: mobile.trim() }, device: getDesktopDeviceId(), source: 'desktop' })
    .select('*')
    .single();
  if (error) throw new Error(friendly(error.message));
  return { row: data as BookingRequestRow, token };
}

export async function updateRequest(id: string, patch: Record<string, unknown>): Promise<BookingRequestRow> {
  const { data, error } = await client()
    .from('booking_requests')
    .update({ ...patch, device: getDesktopDeviceId(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(friendly(error.message));
  return data as BookingRequestRow;
}

export async function nextBookingNo(): Promise<string> {
  const { data, error } = await client().rpc('next_booking_no');
  if (error || typeof data !== 'string') throw new Error(error?.message ?? 'Could not get a booking number.');
  return data;
}

export async function linkUsage(): Promise<{ used: number; limit: number } | null> {
  const { data, error } = await client().rpc('guest_form_usage');
  if (error || !data) return null;
  return { used: Number((data as any).used) || 0, limit: Number((data as any).limit) || 0 };
}

export async function listGuestForms(): Promise<GuestFormRow[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await client().from('guest_forms').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(friendly(error.message));
  return (data ?? []) as GuestFormRow[];
}

export async function createGuestForm(b: Booking, hotel: string): Promise<string> {
  const token = newToken();
  const { error } = await client()
    .from('guest_forms')
    .insert({
      token,
      booking_id: b.id,
      hotel_name: hotel || 'Hotel Mauli Guest House',
      room_nos: b.roomNos,
      check_in: b.checkIn,
      days: b.days || 1,
      prefill: { guest_name: b.guestName ?? '', mobile: b.mobile ?? '' },
      device: getDesktopDeviceId(),
      source: 'desktop',
    });
  if (error) throw new Error(friendly(error.message));
  return token;
}

export async function setGuestFormStatus(id: string, status: 'applied' | 'revoked'): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await client()
    .from('guest_forms')
    .update({ status, updated_at: now, device: getDesktopDeviceId(), ...(status === 'applied' ? { applied_at: now } : {}) })
    .eq('id', id);
  if (error) throw new Error(friendly(error.message));
}

/** Short-lived links to view a guest's ID photos. */
export async function guestIdPhotoLinks(paths: string[]): Promise<string[]> {
  if (!paths.length) return [];
  const { data, error } = await client().storage.from('guest-id-photos').createSignedUrls(paths, 300);
  if (error) return [];
  return (data ?? []).map((d) => d.signedUrl).filter(Boolean) as string[];
}

/** Guest-form answers onto a booking: blanks keep what the desk had; money, rooms and dates untouched. */
export function applyFormToBooking<T extends Booking>(b: T, d: GuestFormData): T {
  const pick = (v: string | undefined, upper = false) => {
    const t = String(v ?? '').trim();
    return t ? (upper ? t.toUpperCase() : t) : undefined;
  };
  return {
    ...b,
    guestName: pick(d.guest_name) ?? b.guestName,
    mobile: pick(d.mobile) ?? b.mobile,
    address: pick(d.address) ?? b.address,
    persons: pick(d.persons) ?? b.persons,
    otherPersons: pick(d.other_persons) ?? b.otherPersons,
    age: pick(d.age) ?? b.age,
    occupation: pick(d.occupation) ?? b.occupation,
    identityProofType: pick(d.identity_proof_type) ?? b.identityProofType,
    coming: pick(d.coming_from) ?? b.coming,
    going: pick(d.going_to) ?? b.going,
    carNo: pick(d.car_no, true) ?? b.carNo,
    carModel: pick(d.car_model) ?? b.carModel,
    customerGstin: pick(d.customer_gstin, true) ?? b.customerGstin,
  };
}

export const FORM_FIELDS: [keyof GuestFormData, string][] = [
  ['guest_name', 'Name'],
  ['mobile', 'Mobile'],
  ['address', 'Address'],
  ['persons', 'Persons'],
  ['other_persons', 'Others staying'],
  ['age', 'Age'],
  ['occupation', 'Occupation'],
  ['identity_proof_type', 'ID proof'],
  ['coming_from', 'Coming from'],
  ['going_to', 'Going to'],
  ['car_no', 'Vehicle no.'],
  ['car_model', 'Vehicle model'],
  ['customer_gstin', 'GSTIN'],
];
