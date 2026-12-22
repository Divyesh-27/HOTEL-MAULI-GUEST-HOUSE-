import { PaymentQrButton } from '@/components/PaymentQrButton';
import { useState, FormEvent, useRef, useEffect, useMemo } from 'react';
import { UserCheck, X as XIcon } from 'lucide-react';
import SignatureCanvas from 'react-signature-canvas';
import { useStore } from '@/store/useStore';
import { Booking, AdvancePayment, BookingRateSnapshot, DEFAULT_AC_TO_NON_AC_DISCOUNT_RATES, SectionType } from '@/types';
import { cn } from '@/lib/utils';
import { getAvailableRoomsForPeriod } from '@/utils/availabilityUtils';
import { findFirstConflictDate, stayOverlapMessage } from '@/utils/roomDayStatus';
import { guestStillIn, stillInMessage } from '@/utils/availabilityUtils';
import { printAdvanceReceipt } from '@/utils/printAdvanceReceipt';
import ImageCapture from '@/components/ui/ImageCapture'; 
import { generateUUID } from '@/lib/uuid';
import { pushBookingToCloud, uploadBase64ToStorage } from '@/lib/syncActions';
import { createRoomHold, releaseRoomHold } from '@/lib/supabaseBridge';
import { toLocalDateTimeString, formatDisplayDate } from '@/utils/dateUtils';
import { createEmptyDraft, createEmptyRegistrationForm, hasDraftContent, RegistrationDraft } from '@/utils/registrationDraft';

import { useShallow } from 'zustand/react/shallow';
import { NumberInput } from '@/components/ui/number-input';
import { peopleOf, personsForBill } from '@/utils/people';

/** Adults, children and the total `persons` from the form (old drafts have only persons). */
const peopleFields = (f: { persons?: string; adults?: number; children?: number }) => {
  const p = peopleOf(f);
  return { adults: p.adults, children: p.children, persons: String(p.adults + p.children) };
};
import { buildNightRates, buildRateSnapshot, getActiveRateMode, getBookingRoomTotal, getRoomRateForMode } from '@/utils/rateModeUtils';

/** Snapshot mode id for hand-typed rates; the phone app uses the same id. */
const CUSTOM_RATE_MODE_ID = 'custom';

const DEVICE_ID = 'desktop-main';

const Registration = () => {
  const { 
    rooms, bookings, history, roomStatus, addBooking, setSection, getNextBillNumber, isDeveloperMode,
    prefilledRegistration, setPrefilledRegistration, invoiceSettings, roomHolds,
    registrationDraft, setRegistrationDraft,
    rateModes, activeRateModeId, roomModeRates
  } = useStore(useShallow(state => ({
    rooms: state.rooms,
    bookings: state.bookings,
    history: state.history,
    roomStatus: state.roomStatus,
    addBooking: state.addBooking,
    setSection: state.setSection,
    getNextBillNumber: state.getNextBillNumber,
    isDeveloperMode: state.isDeveloperMode,
    prefilledRegistration: state.prefilledRegistration,
    setPrefilledRegistration: state.setPrefilledRegistration,
    registrationDraft: state.registrationDraft,
    setRegistrationDraft: state.setRegistrationDraft,
    invoiceSettings: state.invoiceSettings,
    roomHolds: state.roomHolds,
    rateModes: state.rateModes,
    activeRateModeId: state.activeRateModeId,
    roomModeRates: state.roomModeRates
  })));

  // Season / rate mode: new bookings use the active mode's rate unless the
  // desk picks another season here or types its own rate for a room.
  const activeRateMode = getActiveRateMode({ rooms, rateModes, activeRateModeId });
  const allModes = rateModes && rateModes.length ? rateModes : [activeRateMode];
  const [regModeId, setRegModeId] = useState(activeRateMode.id);
  const regMode = allModes.find(m => m.id === regModeId) ?? activeRateMode;
  /** roomNo -> per-night rate typed at the desk. */
  const [customRates, setCustomRates] = useState<Record<string, number>>({});
  const seasonRateOf = (roomNo: string) =>
    getRoomRateForMode(rooms.find(r => r.roomNo === roomNo), regMode.id, roomModeRates);
  const rateOf = (roomNo: string) => customRates[roomNo] ?? seasonRateOf(roomNo);
  const bookingRateSnapshots = useStore(state => state.bookingRateSnapshots);
  /** Newest hand-typed rate used for a room, for a one-click reuse. */
  const lastCustomRate = (roomNo: string): number | null => {
    let best: { at: string; rate: number } | null = null;
    for (const snap of Object.values(bookingRateSnapshots || {})) {
      const rate = snap.modeId === CUSTOM_RATE_MODE_ID ? snap.rates?.[roomNo] : undefined;
      if (rate && rate > 0 && (!best || (snap.created_at || '') > best.at)) best = { at: snap.created_at || '', rate };
    }
    return best ? best.rate : null;
  };
  /** The rates locked into the booking: the picked season, with typed rates on top. */
  const rateRules = useStore(state => state.rateRules);
  const buildBookingSnapshot = (roomNos: string[], checkIn: string, days: number): BookingRateSnapshot => {
    const base = buildRateSnapshot(roomNos, regMode, { rooms, rateModes, activeRateModeId, roomModeRates });
    const typed = roomNos.filter(r => customRates[r] > 0 && customRates[r] !== base.rates[r]);
    if (typed.length === 0) {
      // Weekend and rate-period prices apply when the desk keeps the season in use.
      if (regMode.id !== activeRateMode.id) return base;
      const nights = buildNightRates(roomNos, checkIn, days, base.rates, base.modeId, rateRules, { rooms, rateModes, roomModeRates });
      return Object.keys(nights).length ? { ...base, nights } : base;
    }
    const rates = { ...base.rates };
    for (const r of typed) rates[r] = customRates[r];
    return { modeId: CUSTOM_RATE_MODE_ID, modeName: 'Custom', rates, created_at: new Date().toISOString() };
  };
  const sigPadRef = useRef<any>(null);
  
  const [formData, setFormData] = useState(() => registrationDraft?.formData ?? createEmptyRegistrationForm());

  const [selectedRooms, setSelectedRooms] = useState<string[]>(() => registrationDraft?.selectedRooms ?? []);
  // Section to go back to after saving (set when opened from a Room Cards card).
  const [returnTo, setReturnTo] = useState<SectionType | null>(null);
  const [occSearch, setOccSearch] = useState(() => registrationDraft?.occSearch ?? '');
  const [occDropdownOpen, setOccDropdownOpen] = useState(false);
  const [idProofSearch, setIdProofSearch] = useState(() => registrationDraft?.idProofSearch ?? '');
  const [idProofDropdownOpen, setIdProofDropdownOpen] = useState(false);
  const PREDEFINED_OCCUPATIONS = [
    'Business',
    'Job / Service',
    'Agriculture',
    'Freelancer',
    'Self Employed',
    'Student',
    'Homemaker',
    'Retired',
    'Unemployed',
    'Other'
  ];

  const PREDEFINED_ID_PROOFS = [
    'Aadhaar Card',
    'Driving Licence',
    'PAN Card',
    'Election Card (Voter ID)',
    'Passport'
  ];

  const [extraChargeType, setExtraChargeType] = useState<'Extra Bed' | 'Custom'>(() => registrationDraft?.extraChargeType ?? 'Extra Bed');

  // --- Draft: keep the form in memory across tab switches ---
  const currentDraft: RegistrationDraft = { formData, selectedRooms, occSearch, idProofSearch, extraChargeType };
  const latestDraftRef = useRef(currentDraft);
  latestDraftRef.current = currentDraft;
  const saveDraft = (draft: RegistrationDraft) => setRegistrationDraft(hasDraftContent(draft) ? draft : null);

  // Save ~300 ms after the last change...
  useEffect(() => {
    const t = setTimeout(() => saveDraft(latestDraftRef.current), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData, selectedRooms, occSearch, idProofSearch, extraChargeType]);

  // ...and immediately when leaving the tab.
  useEffect(() => {
    return () => {
      // Logged out: the draft was cleared on purpose, do not save it back.
      if (!useStore.getState().isAuthenticated) return;
      saveDraft(latestDraftRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore the signature drawing and room holds from a restored draft.
  useEffect(() => {
    if (formData.digitalSignature && sigPadRef.current?.isEmpty()) {
      sigPadRef.current.fromDataURL(formData.digitalSignature);
    }
    selectedRooms.forEach(r => createRoomHold(r, DEVICE_ID));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle prefilled registration data from GuestDetailsModal ("New Booking (Same Guest)")
  useEffect(() => {
    if (prefilledRegistration) {
      // Ask before replacing a draft; declining keeps the draft and ignores this prefill.
      if (hasDraftContent(latestDraftRef.current) && !window.confirm('Replace your current draft?')) {
        setPrefilledRegistration(null);
        return;
      }
      // Start from a clean form, then apply the prefill (guest details, or a Room Cards room/date/reservation).
      resetForm();
      setFormData(prev => ({
        ...prev,
        guestName: prefilledRegistration.guestName || '',
        customerGstin: prefilledRegistration.customerGstin || '',
        mobile: prefilledRegistration.mobile || '',
        occupation: prefilledRegistration.occupation || '',
        address: prefilledRegistration.address || '',
        identityProofType: prefilledRegistration.identityProofType || '',
        carNo: prefilledRegistration.carNo || '',
        carModel: prefilledRegistration.carModel || '',
        coming: prefilledRegistration.coming || '',
        // Explicitly ensuring stay-specific fields start fresh/empty
        persons: '1',
        adults: 1,
        children: 0,
        otherPersons: '',
        age: '',
        going: '',
        checkIn: prefilledRegistration.checkIn ? toLocalDateTimeString(prefilledRegistration.checkIn) : toLocalDateTimeString(new Date()),
        days: 1,
        advance: 0,
        discount: 0,
        extraNote: '',
        extraAmt: 0,
        identityProof: '',
        digitalSignature: '',
        // Room Cards sets this; the same-guest flow leaves it unchanged.
        ...(prefilledRegistration.isReservation !== undefined && { isReservation: prefilledRegistration.isReservation }),
      }));
      // Room Cards pre-selects its room; the same-guest flow starts with none.
      const prefilledRooms = prefilledRegistration.roomNos || [];
      setSelectedRooms(prefilledRooms);
      prefilledRooms.forEach(r => createRoomHold(r, DEVICE_ID));
      setReturnTo(prefilledRegistration.returnTo || null);
      if (prefilledRegistration.occupation) {
        setOccSearch(prefilledRegistration.occupation);
      }
      if (prefilledRegistration.identityProofType) {
        setIdProofSearch(prefilledRegistration.identityProofType);
      }
      setPrefilledRegistration(null);
    }
  }, [prefilledRegistration, setPrefilledRegistration]);

  // --- Returning guest: match the typed mobile number against earlier stays ---
  const [returningHandledFor, setReturningHandledFor] = useState('');
  const mobileDigits = formData.mobile.replace(/\D/g, '').slice(-10);
  const returningGuest = useMemo(() => {
    if (mobileDigits.length < 10) return null;
    const stays = [...history, ...bookings].filter(r => (r.mobile || '').replace(/\D/g, '').slice(-10) === mobileDigits);
    if (stays.length === 0) return null;
    const when = (r: typeof stays[number]) => Date.parse(('checkoutDate' in r && r.checkoutDate) || r.checkIn || '') || 0;
    const latest = stays.reduce((a, b) => (when(b) > when(a) ? b : a));
    return { latest, stays: stays.length };
  }, [mobileDigits, history, bookings]);

  const fillReturningGuest = () => {
    if (!returningGuest) return;
    const g = returningGuest.latest;
    // Only empty fields are filled. ID proof photos and signatures are never copied.
    setFormData(prev => ({
      ...prev,
      guestName: prev.guestName.trim() ? prev.guestName : g.guestName || '',
      customerGstin: prev.customerGstin || g.customerGstin || '',
      address: prev.address || g.address || '',
      occupation: prev.occupation || g.occupation || '',
      identityProofType: prev.identityProofType || g.identityProofType || '',
      carNo: prev.carNo || g.carNo || '',
      carModel: prev.carModel || g.carModel || '',
      coming: prev.coming || g.coming || '',
    }));
    if (!formData.occupation && g.occupation) setOccSearch(g.occupation);
    if (!formData.identityProofType && g.identityProofType) setIdProofSearch(g.identityProofType);
    setReturningHandledFor(mobileDigits);
  };

  // Get available rooms using exact overlap detection for requested check-in and duration
  const availableRooms = getAvailableRoomsForPeriod(
    rooms,
    bookings,
    roomStatus,
    formData.checkIn || new Date(),
    formData.days || 1
  );

  const isRoomHeld = (roomNo: string) => {
    const hold = roomHolds.find(h => h.room_no === roomNo && h.status === 'active');
    if (!hold) return false;
    if (hold.device_id === DEVICE_ID) return false; // Held by us
    return new Date() < new Date(hold.expires_at); // Held by someone else and not expired
  };

  const toggleRoom = async (roomNo: string) => {
    if (isRoomHeld(roomNo)) return;

    if (selectedRooms.includes(roomNo)) {
      setSelectedRooms(prev => prev.filter(r => r !== roomNo));
      releaseRoomHold(roomNo, DEVICE_ID);
    } else {
      setSelectedRooms(prev => [...prev, roomNo]);
      createRoomHold(roomNo, DEVICE_ID);
    }
  };

  // Clean up holds on unmount
  useEffect(() => {
    return () => {
      selectedRooms.forEach(r => releaseRoomHold(r, DEVICE_ID));
    };
  }, [selectedRooms]);

  const getTotalRate = () => {
    return selectedRooms.reduce((sum, rNo) => sum + rateOf(rNo), 0);
  };

  const handleClearSignature = () => {
    sigPadRef.current?.clear();
    setFormData(prev => ({ ...prev, digitalSignature: '' }));
  };

  const handleSaveAndPrint = async (e: FormEvent) => {
    e.preventDefault();
    
    if (selectedRooms.length === 0) {
      alert('Select at least one room!');
      return;
    }

    const trimmedGuestName = formData.guestName.trim();
    if (!trimmedGuestName) {
      alert('Please enter a valid guest name.');
      return;
    }
    // A reservation needs only name, mobile, dates and room (owner's rule, 5
    // Dec 2026). Checking in now: remind about a missing address or ID.
    if (!formData.isReservation) {
      const missing = [!formData.address?.trim() && 'address', !formData.identityProofType && 'ID proof'].filter(Boolean);
      if (missing.length && !window.confirm(`${trimmedGuestName} has no ${missing.join(' or ')} yet. Check in anyway? You can add it later.`)) return;
    }

    // Never allow a stay that overlaps another booking of the same room. The
    // room list only hides overlapping rooms; a room ticked earlier stays
    // selected if the dates or days change afterwards, so re-check on save.
    for (const roomNo of selectedRooms) {
      const conflictDay = findFirstConflictDate(roomNo, formData.checkIn, formData.days, bookings);
      if (conflictDay) {
        alert(stayOverlapMessage(roomNo, conflictDay));
        return;
      }
    }
    // A check-in can't go into a room whose last guest is still in (14 Dec 2026).
    if (!formData.isReservation) {
      const hit = guestStillIn(selectedRooms, bookings);
      if (hit) {
        alert(stillInMessage(hit));
        return;
      }
    }

    const trimmedMobile = formData.mobile.trim();
    if (trimmedMobile) {
      const activeBooking = bookings.find(b => b.mobile && b.mobile.trim() === trimmedMobile);
      if (activeBooking) {
        const existingRooms = activeBooking.roomNos ? activeBooking.roomNos.join(', ') : 'another room';
        if (!confirm(`This guest is already checked into Room ${existingRooms} — continue anyway?`)) {
          return;
        }
      }
    }

    // Capture Signature
    let signatureData = formData.digitalSignature;
    if (sigPadRef.current && !sigPadRef.current.isEmpty()) {
       signatureData = sigPadRef.current.toDataURL();
    }

    const extras = [];
    if (formData.extraAmt > 0) {
      // An amount without a note was dropped without a word before.
      extras.push({ desc: formData.extraNote.trim() || 'Extra charge', amt: formData.extraAmt });
    }

    // Get day-wise bill number
    const { billNo, billDate } = getNextBillNumber();

    // Create advance payments array
    const advancePayments: AdvancePayment[] = [];
    if (formData.advance > 0) {
      advancePayments.push({
        receiptId: `ADV-${billDate.replace(/\//g, '')}-${billNo}-1`,
        date: new Date().toISOString(),
        amount: formData.advance,
        payMode: formData.advancePayMode,
        note: formData.advanceNote || undefined,
      });
    }

    const bookingId = generateUUID();
    
    // Upload files to Supabase Storage if they exist
    let identityProofUrl = undefined;
    let digitalSignatureUrl = undefined;

    if (formData.identityProof) {
      identityProofUrl = await uploadBase64ToStorage('identity-proofs', `${bookingId}/proof.jpg`, formData.identityProof) || undefined;
    }
    
    if (signatureData) {
      digitalSignatureUrl = await uploadBase64ToStorage('digital-signatures', `${bookingId}/signature.png`, signatureData) || undefined;
    }

    const trimmedGstin = (formData.customerGstin || '').trim().toUpperCase();

    const booking: Booking = {
      id: bookingId,
      billNo,
      billDate,
      guestName: trimmedGuestName,
      customerGstin: trimmedGstin || undefined,
      mobile: trimmedMobile,
      address: formData.address,
      ...peopleFields(formData),
      otherPersons: formData.otherPersons, // <--- SAVE NEW FIELD
      age: formData.age,
      coming: formData.coming,
      going: formData.going,
      checkIn: formData.checkIn,
      days: formData.days,
      roomNos: selectedRooms,
      advance: formData.advance,
      advancePayments,
      payMode: formData.payMode,
      extras,
      discount: formData.discount,
      discountReason: formData.discountReason,
      showDiscountOnInvoice: formData.showDiscountOnInvoice,
      isReservation: formData.isReservation,
      
      occupation: formData.occupation,
      identityProofType: formData.identityProofType,
      carNo: formData.carNo,
      carModel: formData.carModel,
      discountNote: formData.discountNote,
      identityProof: formData.identityProof, // Keep base64 locally
      identityProofUrl, // Remote URL
      digitalSignature: signatureData, // Keep base64 locally
      digitalSignatureUrl, // Remote URL
      updated_at: new Date().toISOString(),
      version: 1,
      source: 'desktop',
    };

    const lockedSnapshot = buildBookingSnapshot(selectedRooms, booking.checkIn, booking.days || 1);
    addBooking(booking, lockedSnapshot);
    setCustomRates({});
    
    // Immediately push to cloud
    pushBookingToCloud(booking);
    
    // Release all holds
    selectedRooms.forEach(r => releaseRoomHold(r, DEVICE_ID));
    
    // Print Advance Receipt (RESTORED CALL)
    if (formData.advance > 0 && advancePayments.length > 0) {
      // Weekend / rate-period nights are summed night by night.
      const roomTotal = getBookingRoomTotal(booking.id, selectedRooms, booking.checkIn, formData.days, { rooms, bookingRateSnapshots: { [booking.id]: lockedSnapshot } });
      
      printAdvanceReceipt({
        guestName: trimmedGuestName,
        mobile: trimmedMobile,
        roomNos: selectedRooms,
        persons: personsForBill(peopleFields(formData)),
        checkIn: formData.checkIn,
        roomTotal: roomTotal, // Added
        advancePayment: advancePayments[0],
        totalAdvancePaid: formData.advance, // Added
        discountReason: formData.discountReason,
        discount: formData.discount,
        showDiscountOnInvoice: formData.showDiscountOnInvoice,
        days: formData.days,
        extras,
      });
    }
    
    alert(formData.isReservation ? 'Reservation Created Successfully!' : 'Guest Check-In Successful!');
    
    resetForm();
    latestDraftRef.current = createEmptyDraft();
    setRegistrationDraft(null);
    setSection(returnTo || 'dashboard');
  };

  const resetForm = () => {
    setFormData(createEmptyRegistrationForm());
    setSelectedRooms([]);
    sigPadRef.current?.clear();
    setOccSearch('');
    setOccDropdownOpen(false);
    setIdProofSearch('');
    setIdProofDropdownOpen(false);
    setExtraChargeType('Extra Bed');
  };

  const handleClearAll = () => {
    if (hasDraftContent(latestDraftRef.current) && !window.confirm('Clear all fields, rooms, ID photo and signature?')) return;
    resetForm();
    latestDraftRef.current = createEmptyDraft();
    setRegistrationDraft(null);
  };

  const handleFormKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.target instanceof HTMLElement) {
      if (e.target.tagName === 'TEXTAREA' && e.shiftKey) {
        return;
      }
      if (e.target.getAttribute('role') === 'option' || e.target.closest('.occupation-dropdown-menu') || e.target.closest('.idproof-dropdown-menu')) {
        return;
      }
      e.preventDefault();

      const sequence = [
        'reg-field-guestName',
        'reg-field-customerGstin',
        'reg-field-coming',
        'reg-field-going',
        'reg-field-mobile',
        'reg-field-occupation',
        'reg-field-checkIn',
        'reg-field-days',
        'reg-field-address',
        'reg-field-adults',
        'reg-field-children',
        'reg-field-otherPersons',
        'reg-field-age',
        'reg-field-idProofType',
        'reg-field-carNo',
        'reg-field-carModel',
        'reg-field-idProof',
        'reg-field-advance',
        'reg-field-advancePayMode',
        'reg-field-advanceNote',
        'reg-field-discount',
        'reg-field-submitBtn'
      ];

      const currentId = e.target.id;
      const currentIndex = sequence.indexOf(currentId);
      
      if (currentIndex !== -1 && currentIndex < sequence.length - 1) {
        const nextId = sequence[currentIndex + 1];
        const nextElement = document.getElementById(nextId);
        if (nextElement) {
          nextElement.focus();
          
          if (nextId === 'reg-field-occupation') {
            setOccDropdownOpen(true);
          } else if (nextId === 'reg-field-idProofType') {
            setIdProofDropdownOpen(true);
          } else if (nextElement.tagName === 'SELECT' || nextElement.getAttribute('type') === 'datetime-local') {
            try {
              if ('showPicker' in nextElement && typeof (nextElement as HTMLInputElement | HTMLSelectElement).showPicker === 'function') {
                (nextElement as HTMLInputElement | HTMLSelectElement).showPicker();
              }
            } catch (_err) {
              // Ignore unsupported showPicker
            }
          } else if (nextElement.tagName === 'INPUT') {
            (nextElement as HTMLInputElement).select?.();
          }
        }
      } else if (currentId === 'reg-field-submitBtn' || currentIndex === sequence.length - 1) {
        const submitBtn = document.getElementById('reg-field-submitBtn') as HTMLButtonElement;
        if (submitBtn) {
          submitBtn.click();
        }
      }
    }
  };

  return (
    <div className="max-w-6xl mx-auto bg-card rounded-xl shadow-sm border border-border animate-fade-in">
      <div className="p-6 border-b border-border bg-secondary/50 flex justify-between items-center">
        <h3 className="font-bold text-lg text-foreground">New Guest Registration</h3>
        <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleClearAll}
          className="px-4 py-2 bg-secondary text-foreground rounded hover:bg-secondary/80 font-bold text-xs transition-colors"
        >
          Clear All
        </button>
        {isDeveloperMode && (
          <button
            type="button"
            onClick={() => {
              setFormData({
                guestName: 'John Doe',
                customerGstin: '27AAAAA0000A1Z5',
                mobile: '9876543210',
                address: '123 Fake Street, Dummy City',
                persons: '2',
                adults: 2,
                children: 0,
                otherPersons: 'Jane Doe',
                age: '30',
                coming: 'Mumbai',
                going: 'Pune',
                checkIn: new Date().toISOString().slice(0, 16),
                days: 2,
                advance: 1000,
                discount: 0,
                discountNote: '',
                discountReason: 'Normal Discount',
                showDiscountOnInvoice: true,
                extraNote: '',
                extraAmt: 0,
                payMode: 'Cash',
                advancePayMode: 'Cash',
                advanceNote: '',
                isReservation: false,
                occupation: 'Business',
                identityProofType: 'Aadhaar Card',
                carNo: 'MH-12-AB-1234',
                carModel: 'Swift',
                identityProof: '',
                digitalSignature: '',
              });
            }}
            className="px-4 py-2 bg-destructive/10 text-destructive border border-destructive/30 rounded-lg text-xs font-bold hover:bg-destructive/20 transition-colors"
          >
            Fill Dummy Data (Dev Mode)
          </button>
        )}
        </div>
      </div>
      
      <form onSubmit={handleSaveAndPrint} onKeyDown={handleFormKeyDown} className="p-8">
        {/* Reservation Toggle */}
        <div className="mb-6 p-4 bg-secondary/30 rounded-lg border border-border">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.isReservation}
              onChange={(e) => setFormData({ ...formData, isReservation: e.target.checked })}
              className="w-5 h-5 rounded border-muted-foreground"
            />
            <span className="font-bold text-foreground">Make Reservation (Future Date)</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
          {/* Column 1: Personal Details */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Guest Full Name *</label>
                <input
                  id="reg-field-guestName"
                  type="text"
                  required
                  value={formData.guestName}
                  onChange={(e) => setFormData({ ...formData, guestName: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">
                  Customer GSTIN <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                </label>
                <input
                  id="reg-field-customerGstin"
                  type="text"
                  maxLength={15}
                  value={formData.customerGstin}
                  onChange={(e) => setFormData({ ...formData, customerGstin: e.target.value.toUpperCase() })}
                  placeholder="e.g. 27AAAAA0000A1Z5"
                  className={cn(
                    "w-full h-10 px-3 rounded text-sm border font-mono uppercase bg-background transition-colors",
                    (formData.customerGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{3}$/i.test(formData.customerGstin.trim()))
                      ? "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500"
                      : "border-input"
                  )}
                />
                {formData.customerGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{3}$/i.test(formData.customerGstin.trim()) && (
                  <p className="text-[11px] text-red-500 mt-1">Invalid GSTIN format (15 characters expected)</p>
                )}
              </div>
            </div>
            
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Mobile Number *</label>
                <input
                  id="reg-field-mobile"
                  type="tel"
                  required
                  value={formData.mobile}
                  onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
                {returningGuest && returningHandledFor !== mobileDigits && (
                  <div className="mt-2 p-2 rounded-md border border-primary/30 bg-primary/10 text-xs text-foreground flex items-start gap-2">
                    <UserCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <p className="font-bold truncate">Returning guest: {returningGuest.latest.guestName}</p>
                      <p className="text-muted-foreground">
                        {returningGuest.stays} earlier stay{returningGuest.stays > 1 ? 's' : ''} · last{' '}
                        {formatDisplayDate(('checkoutDate' in returningGuest.latest && returningGuest.latest.checkoutDate) || returningGuest.latest.checkIn)}
                        {returningGuest.latest.roomNos?.length ? `, Room ${returningGuest.latest.roomNos.join(', ')}` : ''}
                      </p>
                      <button
                        type="button"
                        onClick={fillReturningGuest}
                        className="mt-1 px-2 py-0.5 rounded bg-primary text-primary-foreground font-bold hover:bg-primary/90"
                      >
                        Fill details
                      </button>
                    </div>
                    <button type="button" onClick={() => setReturningHandledFor(mobileDigits)} title="Dismiss" className="text-muted-foreground hover:text-foreground">
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div className="relative">
                <label className="block text-sm mb-1 font-bold text-foreground">Occupation</label>
                <input
                  id="reg-field-occupation"
                  type="text"
                  value={occDropdownOpen ? occSearch : formData.occupation}
                  onFocus={() => {
                    setOccDropdownOpen(true);
                    setOccSearch('');
                  }}
                  onBlur={() => {
                    setTimeout(() => {
                      setOccDropdownOpen(false);
                      if (!PREDEFINED_OCCUPATIONS.includes(formData.occupation)) {
                        setFormData(prev => ({ ...prev, occupation: 'Other' }));
                      }
                    }, 200);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOccSearch(val);
                    const matches = PREDEFINED_OCCUPATIONS.filter(o => o.toLowerCase().includes(val.toLowerCase()));
                    if (matches.length === 0 && val.trim() !== '') {
                      setFormData(prev => ({ ...prev, occupation: 'Other' }));
                    } else if (matches.length === 1 && matches[0].toLowerCase() === val.toLowerCase()) {
                      setFormData(prev => ({ ...prev, occupation: matches[0] }));
                    }
                  }}
                  className="w-full h-10 px-3 rounded text-sm border bg-background"
                  placeholder="Select occupation..."
                  autoComplete="off"
                />
                {occDropdownOpen && (
                  <div className="occupation-dropdown-menu absolute z-50 left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-card border border-border rounded-lg shadow-xl py-1">
                    {(() => {
                      const matches = PREDEFINED_OCCUPATIONS.filter(o => o.toLowerCase().includes(occSearch.toLowerCase()));
                      if (matches.length === 0) {
                        return (
                          <div
                            onMouseDown={() => {
                              setFormData(prev => ({ ...prev, occupation: 'Other' }));
                              setOccDropdownOpen(false);
                            }}
                            className="px-3 py-2 text-sm text-muted-foreground hover:bg-secondary cursor-pointer font-medium"
                          >
                            Other (No match found)
                          </div>
                        );
                      }
                      return matches.map((occ) => (
                        <div
                          key={occ}
                          onMouseDown={() => {
                            setFormData(prev => ({ ...prev, occupation: occ }));
                            setOccDropdownOpen(false);
                          }}
                          className={cn(
                            "px-3 py-2 text-sm cursor-pointer hover:bg-primary/10 transition-colors font-medium flex items-center justify-between",
                            formData.occupation === occ && "bg-primary/15 text-primary font-bold"
                          )}
                        >
                          <span>{occ}</span>
                          {formData.occupation === occ && <span className="text-xs">✓</span>}
                        </div>
                      ));
                    })()}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm mb-1 font-bold text-foreground">Full Address</label>
              <textarea
                id="reg-field-address"
                rows={2}
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="w-full px-3 py-2 rounded text-sm border"
              />
            </div>

            {/* --- PERSONS ROW (UPDATED) --- */}
            <div className="grid grid-cols-4 gap-4">
              <div className="col-span-1">
                <label className="block text-sm mb-1 font-bold text-foreground">Adults</label>
                <NumberInput
                  id="reg-field-adults"
                  value={peopleFields(formData).adults}
                  emptyValue={1}
                  onValueChange={(v) => {
                    const adults = Math.max(1, Math.floor(v) || 1);
                    const children = peopleFields(formData).children;
                    setFormData({ ...formData, adults, children, persons: String(adults + children) });
                  }}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
              <div className="col-span-1">
                <label className="block text-sm mb-1 font-bold text-foreground">Children</label>
                <NumberInput
                  id="reg-field-children"
                  value={peopleFields(formData).children}
                  emptyValue={0}
                  onValueChange={(v) => {
                    const children = Math.max(0, Math.floor(v) || 0);
                    const adults = peopleFields(formData).adults;
                    setFormData({ ...formData, adults, children, persons: String(adults + children) });
                  }}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-sm mb-1 font-bold text-foreground">Other Persons (Names)</label>
                <input
                  id="reg-field-otherPersons"
                  type="text"
                  placeholder="e.g. Ramesh, Suresh"
                  value={formData.otherPersons}
                  onChange={(e) => setFormData({ ...formData, otherPersons: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
            </div>
            
            {/* --- AGE & ID PROOF TYPE ROW --- */}
            <div className="flex gap-4 items-start">
              <div className="w-[140px] shrink-0">
                 <label className="block text-sm mb-1 font-bold text-foreground">Age</label>
                 <input
                   id="reg-field-age"
                   type="number"
                   min="1"
                   max="120"
                   placeholder="Age"
                   value={formData.age}
                   onChange={(e) => setFormData({ ...formData, age: e.target.value })}
                   className="w-[140px] h-10 px-3 rounded text-sm font-mono border"
                 />
              </div>

              <div className="flex-1 relative">
                <label className="block text-sm mb-1 font-bold text-foreground">Identity Proof Type</label>
                <div className="relative">
                  <input
                    id="reg-field-idProofType"
                    type="text"
                    value={idProofDropdownOpen ? idProofSearch : (formData.identityProofType || '')}
                    onFocus={() => {
                      setIdProofSearch('');
                      setIdProofDropdownOpen(true);
                    }}
                    onBlur={() => {
                      setTimeout(() => {
                        setIdProofDropdownOpen(false);
                        if (idProofSearch.trim()) {
                          const exactMatch = PREDEFINED_ID_PROOFS.find(o => o.toLowerCase() === idProofSearch.trim().toLowerCase());
                          if (exactMatch) {
                            setFormData(prev => ({ ...prev, identityProofType: exactMatch }));
                          } else {
                            setFormData(prev => ({ ...prev, identityProofType: idProofSearch.trim() }));
                          }
                        }
                      }, 200);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setIdProofSearch(val);
                      const matches = PREDEFINED_ID_PROOFS.filter(o => o.toLowerCase().includes(val.toLowerCase()));
                      if (matches.length === 1 && matches[0].toLowerCase() === val.toLowerCase()) {
                        setFormData(prev => ({ ...prev, identityProofType: matches[0] }));
                      } else {
                        setFormData(prev => ({ ...prev, identityProofType: val }));
                      }
                    }}
                    className="w-full h-10 px-3 rounded text-sm border bg-background"
                    placeholder="Select Identity Proof"
                    autoComplete="off"
                  />
                  {idProofDropdownOpen && (
                    <div className="idproof-dropdown-menu absolute z-50 left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-card border border-border rounded-lg shadow-xl py-1">
                      {(() => {
                        const matches = PREDEFINED_ID_PROOFS.filter(o => o.toLowerCase().includes(idProofSearch.toLowerCase()));
                        if (matches.length === 0) {
                          return (
                            <div
                              onMouseDown={() => {
                                setFormData(prev => ({ ...prev, identityProofType: idProofSearch || 'Other' }));
                                setIdProofDropdownOpen(false);
                              }}
                              className="px-3 py-2 text-sm text-muted-foreground hover:bg-secondary cursor-pointer font-medium"
                            >
                              {idProofSearch ? `Use "${idProofSearch}"` : 'No match found'}
                            </div>
                          );
                        }
                        return matches.map((idProof) => (
                          <div
                            key={idProof}
                            onMouseDown={() => {
                              setFormData(prev => ({ ...prev, identityProofType: idProof }));
                              setIdProofDropdownOpen(false);
                            }}
                            className={cn(
                              "px-3 py-2 text-sm cursor-pointer hover:bg-primary/10 transition-colors font-medium flex items-center justify-between",
                              formData.identityProofType === idProof && "bg-primary/15 text-primary font-bold"
                            )}
                          >
                            <span>{idProof}</span>
                            {formData.identityProofType === idProof && <span className="text-xs">✓</span>}
                          </div>
                        ));
                      })()}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Vehicle Details */}
            <div className="grid grid-cols-2 gap-4 p-4 bg-secondary/10 rounded border border-secondary/20">
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Car No.</label>
                <input
                  id="reg-field-carNo"
                  type="text"
                  placeholder="MH-12-AB-1234"
                  value={formData.carNo}
                  onChange={(e) => setFormData({ ...formData, carNo: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border uppercase"
                />
              </div>
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Car Model</label>
                <input
                  id="reg-field-carModel"
                  type="text"
                  placeholder="e.g. Swift"
                  value={formData.carModel}
                  onChange={(e) => setFormData({ ...formData, carModel: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
            </div>
          </div>

          {/* Column 2: Stay & Room Details */}
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Coming From</label>
                <input
                  id="reg-field-coming"
                  type="text"
                  value={formData.coming}
                  onChange={(e) => setFormData({ ...formData, coming: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Going To</label>
                <input
                  id="reg-field-going"
                  type="text"
                  value={formData.going}
                  onChange={(e) => setFormData({ ...formData, going: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">
                  {formData.isReservation ? 'Res. Date *' : 'Check-In *'}
                </label>
                <input
                  id="reg-field-checkIn"
                  type="datetime-local"
                  required
                  value={formData.checkIn}
                  onChange={(e) => setFormData({ ...formData, checkIn: e.target.value })}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
              <div>
                <label className="block text-sm mb-1 font-bold text-foreground">Days</label>
                <NumberInput
                  id="reg-field-days"
                  min="1"
                  value={formData.days}
                  onValueChange={(v) => setFormData(prev => ({ ...prev, days: v }))}
                  onBlur={() => setFormData(prev => ({ ...prev, days: Math.max(1, Math.floor(prev.days) || 1) }))}
                  className="w-full h-10 px-3 rounded text-sm border"
                />
              </div>
            </div>

            {/* Room Selection */}
            <div>
              <label className="flex items-center justify-between text-sm mb-2 font-bold text-foreground">
                <span>Select Room(s) *</span>
                <span className="flex items-center gap-1.5 text-xs font-bold">
                  Rate Mode
                  <select
                    value={regMode.id}
                    onChange={(e) => { setRegModeId(e.target.value); setCustomRates({}); }}
                    title="Season used for this booking. Set each season's rates in Admin Controls → Rates."
                    className="h-7 px-2 rounded-full text-xs font-bold bg-primary/10 text-primary border border-primary/20"
                  >
                    {allModes.map(m => (
                      <option key={m.id} value={m.id}>{m.name}{m.id === activeRateMode.id ? ' (active)' : ''}</option>
                    ))}
                  </select>
                </span>
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto p-3 border rounded bg-secondary/30">
                {availableRooms.map((room) => {
                  const held = isRoomHeld(room.roomNo);
                  return (
                  <div
                    key={room.roomNo}
                    onClick={() => toggleRoom(room.roomNo)}
                    className={cn(
                      'flex flex-col items-center justify-center p-2 border rounded transition-all duration-150 h-16 relative',
                      held ? 'bg-secondary/50 cursor-not-allowed opacity-60' : 'cursor-pointer',
                      selectedRooms.includes(room.roomNo) && !held
                        ? 'border-accent bg-accent/10 ring-2 ring-accent'
                        : (!held && 'bg-card hover:bg-accent/5')
                    )}
                  >
                    {held && (
                      <div className="absolute top-1 right-1 text-xs text-destructive flex items-center gap-0.5 font-bold" title="Booking in progress on another device">
                        🔒 Held
                      </div>
                    )}
                    <input
                      type="checkbox"
                      checked={selectedRooms.includes(room.roomNo)}
                      readOnly
                      className="hidden"
                    />
                    <span className="font-bold text-sm">{room.roomNo}</span>
                    <span className="text-xs text-muted-foreground">₹{rateOf(room.roomNo)}</span>
                  </div>
                )})}
              </div>
              {selectedRooms.length > 0 && (
                <div className="mt-2 space-y-2 rounded border p-3 bg-card">
                  <p className="text-xs font-bold text-muted-foreground">Rate per night (type to set a custom rate)</p>
                  {selectedRooms.map(rNo => {
                    const season = seasonRateOf(rNo);
                    const last = lastCustomRate(rNo);
                    const typed = customRates[rNo] !== undefined && customRates[rNo] !== season;
                    return (
                      <div key={rNo} className="flex flex-wrap items-center gap-2">
                        <span className="w-14 text-sm font-bold">{rNo}</span>
                        <span className="text-sm">₹</span>
                        <NumberInput
                          min="0"
                          value={rateOf(rNo)}
                          onValueChange={(v) => setCustomRates(prev => ({ ...prev, [rNo]: v }))}
                          className="w-28 h-9 px-2 rounded text-sm border"
                        />
                        {typed && <span className="text-xs text-muted-foreground">Custom · {regMode.name} ₹{season}</span>}
                        {last !== null && last !== rateOf(rNo) && (
                          <button type="button" onClick={() => setCustomRates(prev => ({ ...prev, [rNo]: last }))} className="h-8 px-3 rounded-full text-xs font-bold border border-accent/40 text-accent hover:bg-accent/10">
                            Last custom ₹{last}
                          </button>
                        )}
                        {typed && (
                          <button type="button" onClick={() => setCustomRates(prev => { const n = { ...prev }; delete n[rNo]; return n; })} className="h-8 px-3 rounded-full text-xs border text-muted-foreground hover:bg-secondary">
                            Back to ₹{season}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-sm font-bold text-accent text-right">
                    {selectedRooms.length} Rooms Selected | Total Rent: ₹{getTotalRate()}/day
                  </p>
                </div>
              )}
            </div>
            
            {/* Identity Proof Camera */}
            <div className="p-3 border rounded bg-white dark:bg-card">
              <ImageCapture
                label="Customer Identity Proof" 
                imageSrc={formData.identityProof}
                onCapture={(src) => setFormData(prev => ({ ...prev, identityProof: src }))}
                buttonId="reg-field-idProof"
              />
            </div>
          </div>
        </div>

        {/* Payment & Charges Section */}
        <div className="mt-8 border-t pt-6">
          <h4 className="font-bold text-sm text-muted-foreground mb-4 uppercase">Payment & Charges</h4>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div>
              <label className="block text-sm mb-1 font-bold text-foreground">Advance Paid (₹)</label>
              <NumberInput
                id="reg-field-advance"
 
                value={formData.advance}
                step="any"
                onValueChange={(v) => setFormData({ ...formData, advance: v })}
                className="w-full h-10 px-3 rounded text-sm font-bold border"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-bold text-foreground">Advance Mode</label>
                <PaymentQrButton />
              </div>
              <select
                id="reg-field-advancePayMode"
                value={formData.advancePayMode}
                onChange={(e) => setFormData({ ...formData, advancePayMode: e.target.value as any })}
                className="w-full h-10 px-3 rounded text-sm border"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Card">Card</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
               <label className="block text-sm mb-1 font-bold text-foreground">Advance Note</label>
               <input
                 id="reg-field-advanceNote"
                 type="text"
                 placeholder="e.g. Transaction ID"
                 value={formData.advanceNote}
                 onChange={(e) => setFormData({ ...formData, advanceNote: e.target.value })}
                 className="w-full h-10 px-3 rounded text-sm border"
               />
            </div>
            
            {/* Discount Section */}
            <div className="p-2 bg-red-50 border border-red-100 dark:bg-red-500/10 dark:border-red-500/30 rounded space-y-2">
              <div className="flex justify-between items-center">
                <label className="block text-sm font-bold text-destructive">Discount (₹)</label>
                <button
                  type="button"
                  id="reg-btn-convert-ac"
                  onClick={() => {
                    if (selectedRooms.length === 0) {
                      alert('Please select a room first to apply AC to Non-AC discount.');
                      return;
                    }

                    const discountRates = (invoiceSettings?.ac_to_non_ac_discount_rates && invoiceSettings.ac_to_non_ac_discount_rates.length > 0)
                      ? invoiceSettings.ac_to_non_ac_discount_rates
                      : DEFAULT_AC_TO_NON_AC_DISCOUNT_RATES;

                    let totalDiscount = 0;
                    let missingRent: number | null = null;

                    for (const rNo of selectedRooms) {
                      const rRent = rateOf(rNo);
                      const match = discountRates.find(rate => rate.rent === rRent);
                      if (!match) {
                        missingRent = rRent;
                        break;
                      }
                      totalDiscount += match.discount;
                    }

                    if (missingRent !== null) {
                      alert(`No AC-to-Non-AC discount configured for ₹${missingRent}/day — please enter a custom discount manually or add this rate in Admin Settings`);
                      setFormData({
                        ...formData,
                        discount: 0,
                        discountReason: 'Normal Discount',
                        discountNote: '',
                      });
                    } else {
                      setFormData({
                        ...formData,
                        discount: totalDiscount,
                        discountReason: 'AC to Non AC Conversion',
                        discountNote: 'AC room converted to Non-AC',
                      });
                    }
                  }}
                  className="text-xs bg-red-100 hover:bg-red-200 dark:bg-red-500/15 dark:hover:bg-red-500/25 dark:border-red-500/40 text-destructive font-bold px-1.5 py-0.5 rounded border border-red-300 transition-colors"
                >
                  ⚡ Convert AC to Non-AC
                </button>
              </div>
              <NumberInput
                id="reg-field-discount"
 
                value={formData.discount || ''}
                step="any"
                onValueChange={(v) => setFormData({ ...formData, discount: v })}
                className="w-full h-9 px-3 rounded text-sm font-bold text-destructive border border-red-200"
                placeholder="0"
              />
              <select
                value={formData.discountReason}
                onChange={(e) => {
                  const val = e.target.value;
                  setFormData({
                    ...formData,
                    discountReason: val,
                    discountNote: val === 'AC to Non AC Conversion' ? 'AC room converted to Non-AC' : formData.discountNote
                  });
                }}
                className="w-full h-8 px-2 text-xs border border-red-200 dark:border-red-500/30 rounded bg-white dark:bg-card font-medium"
              >
                <option value="Normal Discount">Normal Discount</option>
                <option value="AC to Non AC Conversion">AC to Non AC Conversion</option>
                <option value="Corporate Discount">Corporate Discount</option>
                <option value="Long Stay Discount">Long Stay Discount</option>
                <option value="Staff Discount">Staff Discount</option>
                <option value="Custom / Other">Custom / Other</option>
              </select>
              <input 
                className="w-full h-8 px-2 text-xs border border-red-200 rounded"
                placeholder="Additional discount note..."
                value={formData.discountNote}
                onChange={e => setFormData({ ...formData, discountNote: e.target.value })}
              />
              <label className="flex items-center gap-1.5 text-xs font-bold text-destructive cursor-pointer pt-1">
                <input 
                  type="checkbox" 
                  checked={formData.showDiscountOnInvoice}
                  onChange={(e) => setFormData({ ...formData, showDiscountOnInvoice: e.target.checked })}
                  className="w-3.5 h-3.5 rounded text-destructive"
                />
                Show Discount on Invoice
              </label>
            </div>

            <div>
              <label className="block text-sm mb-1 font-bold text-foreground">Custom Charge (Description & Amt)</label>
              <div className="flex gap-2 items-center">
                <select
                  value={extraChargeType}
                  onChange={(e) => {
                    const type = e.target.value as 'Extra Bed' | 'Custom';
                    setExtraChargeType(type);
                    if (type === 'Extra Bed') {
                      setFormData(prev => ({ ...prev, extraNote: 'Extra Bed' }));
                    } else {
                      setFormData(prev => ({ ...prev, extraNote: '' }));
                    }
                  }}
                  className="w-1/3 h-10 px-3 rounded text-sm border bg-background font-medium"
                >
                  <option value="Extra Bed">Extra Bed</option>
                  <option value="Custom">Custom</option>
                </select>
                {extraChargeType === 'Custom' && (
                  <input
                    type="text"
                    placeholder="Enter charge description"
                    value={formData.extraNote === 'Extra Bed' ? '' : (formData.extraNote || '')}
                    onChange={(e) => setFormData({ ...formData, extraNote: e.target.value })}
                    className="w-1/3 h-10 px-3 rounded text-sm border bg-background"
                  />
                )}
                <NumberInput
                  placeholder="₹ Amt"
                  value={formData.extraAmt || ''}
                  step="any"
                  onValueChange={(v) => setFormData({ ...formData, extraAmt: v })}
                  className="w-1/3 h-10 px-3 rounded text-sm border font-mono"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Digital Signature Section */}
        <div className="mt-8 border-t pt-6">
          <div className="flex flex-col md:flex-row gap-6">
            <div className="flex-1">
              <div className="flex justify-between items-center mb-2">
                 <label className="text-sm font-bold text-foreground">Digital Signature (Optional)</label>
                 <button 
                   type="button" 
                   onClick={handleClearSignature}
                   className="text-xs text-red-500 hover:underline"
                 >
                   Clear Signature
                 </button>
              </div>
              <div className="border-2 border-dashed border-gray-300 rounded-lg bg-white overflow-hidden h-32 w-full relative">
                <SignatureCanvas 
                  ref={sigPadRef}
                  penColor="black"
                  canvasProps={{ className: 'w-full h-full' }}
                  onEnd={() => setFormData(prev => ({ ...prev, digitalSignature: sigPadRef.current.toDataURL() }))}
                />
                <div className="absolute bottom-1 right-2 text-xs text-gray-400 pointer-events-none">Sign Here</div>
              </div>
            </div>
            
            {/* Submit Buttons */}
            <div className="flex items-end justify-end gap-3 flex-1">
              <button
                id="reg-field-submitBtn"
                type="submit"
                className="px-8 py-3 bg-primary text-primary-foreground rounded hover:bg-primary/90 font-bold shadow-lg transition-all duration-200 hover:scale-105"
              >
                {formData.isReservation ? 'Create Reservation' : 'Check In Guest'}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export default Registration;