import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ClipboardList, Globe, LogIn, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import { NumberInput } from '@/components/ui/number-input';
import { generateUUID } from '@/lib/uuid';
import { buildRateSnapshot, getActiveRateMode, getBookingRoomTotal, buildNightRates } from '@/utils/rateModeUtils';
import type { AdvancePayment, Booking } from '@/types';
import { guestStillIn, stillInMessage } from '@/utils/availabilityUtils';
import {
  applyFormToBooking,
  bookingFieldsFromRequest,
  CONFIRM_RULE,
  defaultRequestCheckIn,
  linkRequestPhotos,
  confirmationMessage,
  createGuestForm,
  createRequest,
  dateTimeLabel,
  deleteRequest,
  FORM_FIELDS,
  formLink,
  formMessage,
  guestIdPhotoLinks,
  holdUntil,
  HOLD_HOURS,
  linkUsage,
  listGuestForms,
  listRequests,
  matchRooms,
  nextBookingNo,
  NO_REFUND,
  openWhatsApp,
  paymentRequestMessage,
  ratesForTotal,
  requestedCheckIn,
  requestedNights,
  requestedRooms,
  requestLink,
  requestMessage,
  requirementsLine,
  rupees,
  setGuestFormStatus,
  suggestedAdvance,
  updateRequest,
  type BookingRequestRow,
  type GuestFormRow,
  type RequestOffer,
} from '@/lib/onlineBookings';

const inputCls = 'px-3 py-2 rounded-md bg-background border border-border text-sm';
const card = 'bg-card p-5 rounded-xl border border-border shadow-sm';

const STATUS: Record<BookingRequestRow['status'], [string, string]> = {
  pending: ['Link sent, waiting for the guest', 'text-muted-foreground'],
  submitted: ['Details in: set dates & room', 'text-primary font-semibold'],
  offered: ['Awaiting advance', 'text-amber-600 font-semibold'],
  confirmed: ['Confirmed', 'text-green-600 font-semibold'],
  expired: ['Expired', 'text-muted-foreground'],
  declined: ['Declined', 'text-muted-foreground'],
  cancelled: ['Cancelled', 'text-muted-foreground'],
};

const nameOf = (r: BookingRequestRow) => r.data?.guest_name || r.prefill?.guest_name || 'Guest';
const mobileOf = (r: BookingRequestRow) => r.data?.mobile || r.mobile || '';

/**
 * Online Bookings (13 Dec 2026): the phone's Reserve booking requests and
 * guest check-in form links, on the desktop. Needs the internet.
 */
const OnlineBookings = () => {
  const [tab, setTab] = useState<'requests' | 'forms'>('requests');
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  useEffect(() => {
    void linkUsage().then(setUsage).catch(() => undefined);
  }, [tab]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Globe className="w-6 h-6 text-primary" /> Online Bookings
        </h2>
        <div className="flex-1" />
        {usage && usage.limit > 0 && (
          <span className={`text-sm ${usage.used >= usage.limit ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}>
            {usage.used} of {usage.limit} links used this month
          </span>
        )}
      </div>
      <div className="flex gap-2">
        {(
          [
            ['requests', 'Booking requests'],
            ['forms', 'Guest form links'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold border ${tab === id ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'requests' ? <Requests /> : <GuestForms />}
    </div>
  );
};

// ============================================================
// Booking requests
// ============================================================

function Requests() {
  const hotel = useStore((s) => s.invoiceSettings?.hotel_name || '');
  const [rows, setRows] = useState<BookingRequestRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mobile, setMobile] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listRequests());
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const upsert = (row: BookingRequestRow) => setRows((list) => [row, ...list.filter((r) => r.id !== row.id)].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)));

  const send = async () => {
    setBusy(true);
    try {
      const { row, token } = await createRequest(mobile, name, hotel);
      upsert(row);
      await openWhatsApp(mobile, requestMessage(name, hotel, requestLink(token)));
      toast.success('Request link ready in WhatsApp. Press Send there.');
      setMobile('');
      setName('');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: BookingRequestRow) => {
    const active = r.booking_id ? useStore.getState().bookings.find((b) => b.id === r.booking_id) : undefined;
    const ask = active
      ? `Delete ${nameOf(r)}'s request and cancel the booking for room ${active.roomNos.join(', ')}? The booking moves to History → Cancelled and the room is freed.`
      : r.status === 'pending'
        ? `Delete the link sent to ${nameOf(r)}? It stops working for the guest. This can't be undone.`
        : `Delete ${nameOf(r)}'s request? This can't be undone.`;
    if (!window.confirm(ask)) return;
    try {
      if (active) useStore.getState().cancelBooking(active.id, 'Booking request deleted');
      await deleteRequest(r);
      setRows((list) => list.filter((x) => x.id !== r.id));
      if (openId === r.id) setOpenId(null);
      toast.success('Request deleted.');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const current = rows.find((r) => r.id === openId) ?? null;
  const needs = rows.filter((r) => r.status === 'submitted' || r.status === 'offered');
  const others = rows.filter((r) => !(r.status === 'submitted' || r.status === 'offered'));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr] gap-5">
      <div className="space-y-4">
        <div className={card}>
          <h3 className="font-bold text-foreground mb-1">Reserve booking</h3>
          <p className="text-sm text-muted-foreground mb-3">The guest gets a WhatsApp link to fill their details (adults, children, ID photo). You then set the dates, room, total and advance here.</p>
          <div className="space-y-2">
            <input className={`${inputCls} w-full`} placeholder="Guest's mobile" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} />
            <input className={`${inputCls} w-full`} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              type="button"
              disabled={busy || mobile.replace(/\D/g, '').length < 10}
              onClick={() => void send()}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-bold disabled:opacity-50"
            >
              <Send className="w-4 h-4" /> {busy ? 'Sending…' : 'Send request link on WhatsApp'}
            </button>
          </div>
        </div>
        <div className={`${card} p-0 overflow-hidden`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <span className="font-bold text-sm">Requests (last 30 days)</span>
            <button type="button" onClick={() => void load()} className="text-muted-foreground hover:text-foreground" title="Refresh">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          {rows.length === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">No requests yet.</p>}
          {[...needs, ...others].map((r) => (
            <div key={r.id} className={`group flex items-stretch border-b border-border last:border-b-0 ${openId === r.id ? 'bg-primary/10' : ''}`}>
            <button
              type="button"
              onClick={() => setOpenId(r.id)}
              className="flex-1 min-w-0 text-left px-4 py-3 hover:bg-muted"
            >
              <div className="font-semibold">
                {nameOf(r)}
                {r.booking_no ? <span className="text-muted-foreground font-normal"> · {r.booking_no}</span> : null}
              </div>
              <div className="text-xs text-muted-foreground">
                {r.offer
                  ? `Room ${r.offer.room_nos.join(', ')} · ${dateTimeLabel(r.offer.check_in)}`
                  : r.data && requestedCheckIn(r.data)
                    ? `${dateTimeLabel(requestedCheckIn(r.data))} · ${requestedNights(r.data)} nights`
                    : r.data
                      ? `Filled ${dateTimeLabel(r.submitted_at ?? r.updated_at)}`
                      : `Sent ${dateTimeLabel(r.created_at)}`}
              </div>
              <div className={`text-xs ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</div>
            </button>
            {true && (
              <button type="button" title="Delete" onClick={() => void remove(r)} className="px-3 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            </div>
          ))}
        </div>
      </div>
      <div>{current ? <RequestDetail key={current.id} req={current} hotel={hotel} onChange={upsert} onDelete={() => void remove(current)} /> : <div className={`${card} text-muted-foreground`}>Pick a request on the left.</div>}</div>
    </div>
  );
}

function RequestDetail({ req, hotel, onChange, onDelete }: { req: BookingRequestRow; hotel: string; onChange: (r: BookingRequestRow) => void; onDelete: () => void }) {
  const { rooms, bookings, roomStatus, rateModes, activeRateModeId, roomModeRates, rateRules, bookingRateSnapshots, getNextBillNumber, addBooking, addAdvancePayment, updateBooking, cancelBooking } = useStore(
    useShallow((s) => ({
      rooms: s.rooms,
      bookings: s.bookings,
      roomStatus: s.roomStatus,
      rateModes: s.rateModes,
      activeRateModeId: s.activeRateModeId,
      roomModeRates: s.roomModeRates,
      rateRules: s.rateRules,
      bookingRateSnapshots: s.bookingRateSnapshots,
      getNextBillNumber: s.getNextBillNumber,
      addBooking: s.addBooking,
      addAdvancePayment: s.addAdvancePayment,
      updateBooking: s.updateBooking,
      cancelBooking: s.cancelBooking,
    })),
  );
  const d = req.data;
  const [checkIn, setCheckIn] = useState(req.offer?.check_in || requestedCheckIn(d) || defaultRequestCheckIn());
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const photoKey = (req.photo_paths ?? []).join('|');
  useEffect(() => {
    if (!photoKey) return setPhotoUrls([]);
    let gone = false;
    void guestIdPhotoLinks(photoKey.split('|')).then((u) => !gone && setPhotoUrls(u));
    return () => {
      gone = true;
    };
  }, [photoKey]);
  const [days, setDays] = useState(req.offer?.days || requestedNights(d));
  const [picked, setPicked] = useState<string[]>(req.offer?.room_nos ?? []);
  const [total, setTotal] = useState(req.offer?.total ?? 0);
  const [advance, setAdvance] = useState(req.offer?.advance_due ?? 0);
  const [advanceTouched, setAdvanceTouched] = useState(false);
  const [paid, setPaid] = useState(req.offer?.advance_due ?? 0);
  const [payMode, setPayMode] = useState<AdvancePayment['payMode']>('UPI' as AdvancePayment['payMode']);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const matches = useMemo(() => matchRooms(checkIn, days, d, rooms, bookings, roomStatus as Record<string, string | undefined>), [checkIn, days, d, rooms, bookings, roomStatus]);
  // The app's own price (season, weekend, rate periods) as a hint.
  const hint = useMemo(() => {
    if (!picked.length || !checkIn) return 0;
    const state = { rooms, rateModes, activeRateModeId, roomModeRates };
    const base = buildRateSnapshot(picked, getActiveRateMode(state), state);
    const nights = buildNightRates(picked, checkIn, days, base.rates, base.modeId, rateRules, state);
    return getBookingRoomTotal('hint', picked, checkIn, days, { rooms, bookingRateSnapshots: { ...bookingRateSnapshots, hint: { ...base, nights } } });
  }, [picked, checkIn, days, rooms, rateModes, activeRateModeId, roomModeRates, rateRules, bookingRateSnapshots]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const setTotalAndAdvance = (v: number) => {
    setTotal(v);
    if (!advanceTouched) setAdvance(suggestedAdvance(v));
  };

  const holdAndSend = () =>
    run(async () => {
      if (!picked.length) throw new Error('Pick at least one room.');
      if (!(total > 0)) throw new Error('Enter the total amount.');
      if (!(advance > 0) || advance > total) throw new Error('The advance must be more than zero and not more than the total.');
      const until = holdUntil(new Date());
      const { billNo, billDate } = getNextBillNumber();
      const booking: Booking = {
        id: generateUUID(),
        billNo,
        billDate,
        guestName: d?.guest_name || nameOf(req),
        mobile: mobileOf(req),
        ...bookingFieldsFromRequest(d),
        checkIn,
        days,
        roomNos: picked,
        advance: 0,
        advancePayments: [],
        payMode: 'Cash',
        extras: [],
        discount: 0,
        isReservation: true,
        holdUntil: until,
        requestId: req.id,
        updated_at: new Date().toISOString(),
        version: 0,
        source: 'desktop',
      };
      // Rates set so the bill comes to the desk's total.
      const rates = ratesForTotal(picked, days, total);
      addBooking(booking, { modeId: 'custom', modeName: 'Custom', rates, created_at: new Date().toISOString() });
      const offer: RequestOffer = { room_nos: picked, check_in: checkIn, days, total, advance_due: advance };
      onChange(await updateRequest(req.id, { status: 'offered', offer, offered_at: new Date().toISOString(), hold_until: until, booking_id: booking.id }));
      // The guest's ID photos go with the booking, so the lodge PC keeps them.
      await linkRequestPhotos(req, booking, hotel).catch((e) => console.warn('[request] photo link failed', e));
      await openWhatsApp(mobileOf(req), paymentRequestMessage(nameOf(req), hotel, offer, until, requestLink(req.token)));
      toast.success(`Room ${picked.join(', ')} held for ${HOLD_HOURS} hours. Press Send in WhatsApp.`);
    });

  const confirm = () =>
    run(async () => {
      if (!req.offer || !req.booking_id) throw new Error('This request has no held room.');
      const b = useStore.getState().bookings.find((x) => x.id === req.booking_id);
      if (!b) throw new Error('The held booking is not on this computer yet (or the hold ran out). Wait for sync and try again.');
      if (!(paid > 0)) throw new Error('Enter the advance received.');
      const receiptId = `ADV-${String(b.billDate || '').replace(/\//g, '')}-${b.billNo}-${(b.advancePayments?.length || 0) + 1}`;
      addAdvancePayment(b.id, { receiptId, date: new Date().toISOString(), amount: paid, payMode, note: note || undefined });
      const bookingNo = await nextBookingNo();
      const fresh = useStore.getState().bookings.find((x) => x.id === b.id) ?? b;
      updateBooking({ ...fresh, bookingNo, holdUntil: undefined });
      onChange(await updateRequest(req.id, { status: 'confirmed', booking_no: bookingNo, confirmed_at: new Date().toISOString() }));
      await openWhatsApp(mobileOf(req), confirmationMessage(nameOf(req), hotel, bookingNo, req.offer, paid));
      toast.success(`Booking ${bookingNo} confirmed. Press Send in WhatsApp.`);
    });

  const cancelReq = (status: 'declined' | 'cancelled') =>
    run(async () => {
      const ask =
        status === 'declined'
          ? 'Decline this request?'
          : req.status === 'confirmed'
            ? 'Delete this booking? It moves to History → Cancelled and the room is freed.'
            : 'Delete this held booking? It moves to History → Cancelled and the room is freed.';
      if (!window.confirm(ask)) return;
      if (req.booking_id && useStore.getState().bookings.some((x) => x.id === req.booking_id))
        cancelBooking(req.booking_id, req.status === 'confirmed' ? 'Reserved booking deleted' : 'Held booking deleted before the advance');
      onChange(await updateRequest(req.id, { status }));
    });

  const resend = () =>
    run(async () => {
      if (req.status === 'offered' && req.offer && req.hold_until) await openWhatsApp(mobileOf(req), paymentRequestMessage(nameOf(req), hotel, req.offer, req.hold_until, requestLink(req.token)));
      else await openWhatsApp(mobileOf(req), requestMessage(nameOf(req), hotel, requestLink(req.token)));
    });

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-1.5 border-b border-border last:border-b-0 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex items-center gap-3 mb-2">
          <h3 className="text-xl font-bold">{nameOf(req)}</h3>
          <span className={`text-sm ${STATUS[req.status][1]}`}>{STATUS[req.status][0]}</span>
          <div className="flex-1" />
          {mobileOf(req) && (
            <a href={`tel:${mobileOf(req).replace(/[^\d+]/g, '')}`} className="text-sm font-semibold text-primary">
              {mobileOf(req)}
            </a>
          )}
        </div>
        {d ? (
          <div>
            {row('Address', d.address || '-')}
            {row('Persons', (() => {
              const p = bookingFieldsFromRequest(d);
              return `${p.adults} adult${p.adults === 1 ? '' : 's'}${p.children ? `, ${p.children} child${p.children === 1 ? '' : 'ren'}` : ''}`;
            })())}
            {d.other_persons ? row('Others', d.other_persons) : null}
            {d.age ? row('Age', d.age) : null}
            {d.occupation ? row('Occupation', d.occupation) : null}
            {d.coming_from || d.going_to ? row('From → to', `${d.coming_from || '-'} → ${d.going_to || '-'}`) : null}
            {d.car_no || d.car_model ? row('Vehicle', [d.car_no, d.car_model].filter(Boolean).join(' · ')) : null}
            {d.check_in_time ? row('Arrival', d.check_in_time) : null}
            {requirementsLine(d) ? row('Wants', requirementsLine(d)) : null}
            {requestedCheckIn(d) ? row('Asked for', `${dateTimeLabel(requestedCheckIn(d))} · ${requestedNights(d)} nights`) : null}
            {d.notes ? row('Notes', d.notes) : null}
            {d.identity_proof_type ? row('ID proof', d.identity_proof_type) : null}
            <div className="mt-3">
              <div className="text-sm text-muted-foreground mb-2">ID photo</div>
              {(req.photo_paths ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No ID photo sent.</p>
              ) : photoUrls.length === 0 ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : (
                <div className="flex gap-2 flex-wrap">
                  {photoUrls.map((u, i) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer" className="block w-40 overflow-hidden rounded-lg border border-border">
                      <img src={u} alt={i === 0 ? 'ID front' : 'ID back'} className="aspect-[4/3] w-full object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">The guest hasn't filled the form yet (sent {dateTimeLabel(req.created_at)}).</p>
        )}
      </div>

      {req.status === 'submitted' && (
        <>
          <div className={card}>
            <h4 className="font-bold mb-3">Stay</h4>
            <div className="flex flex-wrap gap-3 items-end">
              <label className="text-xs text-muted-foreground space-y-1">
                <span className="block">Check-in</span>
                <input type="datetime-local" className={inputCls} value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
              </label>
              <label className="text-xs text-muted-foreground space-y-1">
                <span className="block">Nights</span>
                <NumberInput className={`${inputCls} w-24`} value={days} emptyValue={1} onValueChange={(v) => setDays(Math.max(1, Math.floor(v) || 1))} />
              </label>
            </div>
          </div>
          <div className={card}>
            <h4 className="font-bold mb-1">{d?.rooms_needed ? `Free rooms · pick ${requestedRooms(d)}` : 'Free rooms for these dates'}</h4>
            <p className="text-xs text-muted-foreground mb-3">Free for the whole stay. Click to pick one or more.</p>
            {matches.length === 0 && <p className="text-sm text-muted-foreground">No room is free for the whole stay.</p>}
            <div className="grid grid-cols-3 md:grid-cols-5 gap-2">
              {matches.map((m) => {
                const on = picked.includes(m.room.roomNo);
                const best = m.misses.length === 0;
                return (
                  <button
                    key={m.room.roomNo}
                    type="button"
                    onClick={() => setPicked((p) => (p.includes(m.room.roomNo) ? p.filter((x) => x !== m.room.roomNo) : [...p, m.room.roomNo]))}
                    className={`rounded-lg border px-2 py-2 text-center ${on ? 'border-primary bg-primary/15 ring-2 ring-primary' : best ? 'border-green-500/50 bg-green-500/10' : 'border-border bg-background hover:bg-muted'}`}
                  >
                    <div className="text-lg font-bold">{m.room.roomNo}</div>
                    <div className="text-[11px] text-muted-foreground truncate">{best ? `${m.room.category} ✓` : m.misses.join(', ')}</div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className={card}>
            <h4 className="font-bold mb-3">Price</h4>
            <div className="flex flex-wrap gap-4 items-end">
              <label className="text-xs text-muted-foreground space-y-1">
                <span className="block">Total amount (₹)</span>
                <NumberInput className={`${inputCls} w-40`} value={total} onValueChange={setTotalAndAdvance} />
              </label>
              {hint > 0 && total !== hint && (
                <button type="button" onClick={() => setTotalAndAdvance(hint)} className="px-3 py-2 rounded-md border border-border text-sm hover:bg-muted">
                  Use app's rate {rupees(hint)}
                </button>
              )}
              <label className="text-xs text-muted-foreground space-y-1">
                <span className="block">Advance to confirm (50%)</span>
                <NumberInput
                  className={`${inputCls} w-40`}
                  value={advance}
                  onValueChange={(v) => {
                    setAdvanceTouched(true);
                    setAdvance(v);
                  }}
                />
              </label>
            </div>
            <p className="text-xs text-muted-foreground mt-3">
              The room is held for {HOLD_HOURS} hours. The guest's message says, in bold: {CONFIRM_RULE} {NO_REFUND}
            </p>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              disabled={busy || !picked.length || !(total > 0)}
              onClick={() => void holdAndSend()}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-primary text-primary-foreground font-bold disabled:opacity-50"
            >
              <Send className="w-4 h-4" /> Hold {picked.length ? `room ${picked.join(', ')}` : 'room'} & send payment request
            </button>
            <button type="button" disabled={busy} onClick={() => void cancelReq('declined')} className="px-4 py-3 rounded-lg border border-border font-semibold hover:bg-muted">
              <X className="w-4 h-4 inline" /> Decline
            </button>
          </div>
        </>
      )}

      {(req.status === 'offered' || req.status === 'confirmed') && req.offer && (
        <div className={card}>
          <h4 className="font-bold mb-2">{req.booking_no ? `Booking ${req.booking_no}` : 'Offered'}</h4>
          {row('Room', req.offer.room_nos.join(', '))}
          {row('Stay', `${dateTimeLabel(req.offer.check_in)} · ${req.offer.days} nights`)}
          {row('Total', rupees(req.offer.total))}
          {row('Advance due', rupees(req.offer.advance_due))}
          {req.status === 'offered' && req.hold_until ? row('Held till', <span className="text-amber-600">{dateTimeLabel(req.hold_until)}</span>) : null}
        </div>
      )}

      {req.status === 'offered' && (
        <div className={card}>
          <h4 className="font-bold mb-3">Advance received</h4>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-xs text-muted-foreground space-y-1">
              <span className="block">Amount (₹)</span>
              <NumberInput className={`${inputCls} w-36`} value={paid} onValueChange={setPaid} />
            </label>
            <label className="text-xs text-muted-foreground space-y-1">
              <span className="block">Paid by</span>
              <select className={inputCls} value={payMode} onChange={(e) => setPayMode(e.target.value as AdvancePayment['payMode'])}>
                {['UPI', 'Cash', 'Card', 'Other'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-foreground space-y-1 flex-1 min-w-[160px]">
              <span className="block">Note (UPI ref)</span>
              <input className={`${inputCls} w-full`} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <div className="flex gap-3 mt-4">
            <button type="button" disabled={busy || !(paid > 0)} onClick={() => void confirm()} className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-green-600 text-white font-bold disabled:opacity-50">
              <Check className="w-4 h-4" /> Advance received: confirm booking
            </button>
            <button type="button" disabled={busy} onClick={onDelete} className="px-4 py-3 rounded-lg border border-border font-semibold text-destructive hover:bg-muted">
              <Trash2 className="w-4 h-4 inline" /> Delete
            </button>
          </div>
        </div>
      )}


      {req.status !== 'offered' && (
        <button type="button" onClick={onDelete} className="px-4 py-2 rounded-lg border border-border text-sm font-semibold text-destructive hover:bg-muted">
          <Trash2 className="w-4 h-4 inline mr-1" /> {req.status === 'pending' ? 'Delete this link' : req.status === 'confirmed' ? 'Delete request & booking' : 'Delete from list'}
        </button>
      )}

      {(req.status === 'pending' || req.status === 'offered') && (
        <button type="button" disabled={busy} onClick={() => void resend()} className="px-4 py-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted">
          <Send className="w-4 h-4 inline mr-1" /> {req.status === 'offered' ? 'Resend payment request' : 'Send the link again'}
        </button>
      )}
    </div>
  );
}

// ============================================================
// Guest form links
// ============================================================

function GuestForms() {
  const { bookings, hotel, updateBooking, convertReservationToCheckIn } = useStore(
    useShallow((s) => ({ bookings: s.bookings, hotel: s.invoiceSettings?.hotel_name || '', updateBooking: s.updateBooking, convertReservationToCheckIn: s.convertReservationToCheckIn })),
  );
  const [forms, setForms] = useState<GuestFormRow[]>([]);
  const [bookingId, setBookingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<Record<string, string[]>>({});

  const load = useCallback(async () => {
    try {
      setForms(await listGuestForms());
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);

  const filled = forms.filter((f) => f.status === 'submitted');
  useEffect(() => {
    for (const f of filled) {
      if (photos[f.id] || !f.photo_paths?.length) continue;
      void guestIdPhotoLinks(f.photo_paths).then((urls) => setPhotos((p) => ({ ...p, [f.id]: urls })));
    }
  }, [filled, photos]);

  const sorted = [...bookings].sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const send = async () => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return;
    setBusy(true);
    try {
      const token = await createGuestForm(b, hotel);
      await openWhatsApp(b.mobile, formMessage(b.guestName, hotel, formLink(token)));
      toast.success('Form link ready in WhatsApp. Press Send there.');
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async (f: GuestFormRow, checkIn: boolean) => {
    const b = useStore.getState().bookings.find((x) => x.id === f.booking_id);
    if (!b || !f.data) {
      toast.error('That booking is not active on this computer.');
      return;
    }
    if (checkIn && !window.confirm(`Check in ${f.data.guest_name || b.guestName} now?`)) return;
    setBusy(true);
    try {
      updateBooking(applyFormToBooking(b, f.data));
      if (checkIn && b.isReservation) {
        const hit = guestStillIn(b.roomNos, useStore.getState().bookings, b.id);
        if (hit) throw new Error(`Details applied. ${stillInMessage(hit)}`);
        convertReservationToCheckIn(b.id);
      }
      await setGuestFormStatus(f.id, 'applied');
      toast.success(checkIn ? 'Details applied and guest checked in.' : 'Details applied.');
      void load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const bookingOf = (id: string) => bookings.find((b) => b.id === id);

  return (
    <div className="space-y-5">
      <div className={card}>
        <h3 className="font-bold mb-1 flex items-center gap-2">
          <ClipboardList className="w-5 h-5 text-primary" /> Send a check-in form
        </h3>
        <p className="text-sm text-muted-foreground mb-3">The guest fills their details and ID photo on their own phone. Works 5 minutes after opening, 30 once they start typing.</p>
        <div className="flex flex-wrap gap-3">
          <select className={`${inputCls} min-w-[320px]`} value={bookingId} onChange={(e) => setBookingId(e.target.value)}>
            <option value="">Choose a booking…</option>
            {sorted.map((b) => (
              <option key={b.id} value={b.id}>
                {b.guestName} · Room {b.roomNos.join(', ')} · {dateTimeLabel(b.checkIn)} {b.isReservation ? '(reserved)' : '(staying)'}
              </option>
            ))}
          </select>
          <button type="button" disabled={busy || !bookingId} onClick={() => void send()} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold disabled:opacity-50">
            <Send className="w-4 h-4" /> Send form on WhatsApp
          </button>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold mb-3">Filled forms</h3>
        {filled.length === 0 && <p className="text-sm text-muted-foreground">No filled forms waiting.</p>}
        <div className="space-y-4">
          {filled.map((f) => {
            const b = bookingOf(f.booking_id);
            return (
              <div key={f.id} className="rounded-lg border border-border p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className="font-bold">{f.data?.guest_name || b?.guestName || 'Guest'}</span>
                  <span className="text-sm text-muted-foreground">{b ? `Room ${b.roomNos.join(', ')}` : 'booking not active here'}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
                  {FORM_FIELDS.filter(([k]) => String(f.data?.[k] ?? '').trim()).map(([k, label]) => (
                    <div key={k} className="flex justify-between gap-3 py-1 border-b border-border text-sm">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-medium text-right">{String(f.data?.[k])}</span>
                    </div>
                  ))}
                </div>
                {(photos[f.id] ?? []).length > 0 && (
                  <div className="flex gap-3 mt-3">
                    {photos[f.id].map((u) => (
                      <a key={u} href={u} target="_blank" rel="noreferrer">
                        <img src={u} alt="Guest ID" className="h-32 rounded-lg border border-border object-cover" />
                      </a>
                    ))}
                  </div>
                )}
                <div className="flex gap-3 mt-3">
                  {b?.isReservation && (
                    <button type="button" disabled={busy} onClick={() => void apply(f, true)} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-green-600 text-white font-bold disabled:opacity-50">
                      <LogIn className="w-4 h-4" /> Apply & check in
                    </button>
                  )}
                  <button type="button" disabled={busy || !b} onClick={() => void apply(f, false)} className="px-4 py-2 rounded-lg border border-border font-semibold hover:bg-muted disabled:opacity-50">
                    Apply details only
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default OnlineBookings;
