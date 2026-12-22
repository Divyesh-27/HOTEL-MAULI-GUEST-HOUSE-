import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { cn } from '@/lib/utils';
import { generateUUID } from '@/lib/uuid';
import { deletePurchase, savePurchase, startPurchaseSync, useInventory } from '@/lib/purchaseStore';
import { blobToDataUrl, keepPhoto, readPhoto, removePhoto, shrink, thumbOf } from '@/lib/purchasePhotos';
import { toLocalDateString } from '@/utils/dateUtils';
import {
  buildPurchase,
  checkPurchase,
  MAX_BILL_PHOTOS,
  monthOf,
  nextPhotoName,
  payChoiceOf,
  purchasesInMonth,
  purchaseTotal,
  shiftMonth,
  shopNames,
  type InventoryPurchase,
  type PayChoice,
} from '@/utils/purchaseUtils';

/**
 * Inventory (22 Dec 2026): the same as Mauli Bhoj's Inventory on the PC,
 * without gas. Each purchase keeps up to 3 photos of the bill and what it
 * cost. Shared with the phone.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const dayLabel = (ymd: string) => ymd.split('-').reverse().join('-');
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Loads a photo file and shows it; used for the list and the big view. */
function Photo({ name, className, alt }: { name: string; className: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    void readPhoto(name).then((s) => on && setSrc(s));
    return () => {
      on = false;
    };
  }, [name]);
  if (!src) return <div className={cn(className, 'min-h-20 bg-secondary border border-border')} aria-label={alt} />;
  return <img src={src} alt={alt} className={className} />;
}

interface Draft {
  id: string | null;
  bill_date: string;
  amount: number;
  shop: string;
  pay: PayChoice;
  note: string;
  photos: { name?: string; dataUrl?: string }[];
}

const input = 'w-full h-12 bg-background border border-border rounded-lg px-3 text-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary';
const label = 'block text-base font-bold text-foreground mb-1';
const btn = 'h-12 px-5 bg-primary text-primary-foreground text-lg font-bold rounded-xl hover:bg-primary/90 active:scale-95 transition disabled:opacity-60';
const btnAlt = 'h-12 px-5 bg-background border border-border text-foreground text-lg font-bold rounded-xl hover:bg-secondary active:scale-95 transition disabled:opacity-50';
const card = 'bg-card text-card-foreground rounded-xl border border-border';

export default function Purchase() {
  const { purchases, vendors, photosVer } = useInventory();
  const today = toLocalDateString();
  const [month, setMonth] = useState(monthOf(today));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const msgTimer = useRef(0);

  useEffect(() => {
    startPurchaseSync();
    return () => window.clearTimeout(msgTimer.current);
  }, []);

  const list = useMemo(() => purchases.filter((p) => !p.deleted_at), [purchases]);
  const shown = useMemo(() => purchasesInMonth(list, month), [list, month]);
  const shops = useMemo(() => shopNames(vendors.filter((v) => !v.deleted_at), list), [vendors, list]);
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(thisMonth, -1);

  const say = (text: string, isError = false) => {
    setMsg({ text, isError });
    window.clearTimeout(msgTimer.current);
    msgTimer.current = window.setTimeout(() => setMsg(null), 4000);
  };
  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  const addFiles = async (files: FileList | null) => {
    if (!files || !draft) return;
    const picked = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, MAX_BILL_PHOTOS - draft.photos.length);
    if (!picked.length) return;
    setBusy(true);
    try {
      const added: { dataUrl: string }[] = [];
      for (const f of picked) added.push({ dataUrl: await shrink(await blobToDataUrl(f), 1600, 0.72) });
      setDraft((d) => (d ? { ...d, photos: [...d.photos, ...added].slice(0, MAX_BILL_PHOTOS) } : d));
    } catch {
      say('Could not read that photo.', true);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    if (!draft) return;
    const wrong = checkPurchase({ amount: draft.amount, bill_date: draft.bill_date, photoCount: draft.photos.length }, today);
    if (wrong) return say(wrong, true);
    setBusy(true);
    try {
      const id = draft.id || generateUUID();
      const prev = list.find((p) => p.id === id);
      const names: string[] = [];
      for (const ph of draft.photos) {
        if (ph.name) {
          names.push(ph.name);
          continue;
        }
        const name = nextPhotoName(id, [...names, ...(prev?.bill_photos ?? []), ...draft.photos.flatMap((x) => (x.name ? [x.name] : []))]);
        await keepPhoto(name, ph.dataUrl!);
        names.push(name);
      }
      const rec = buildPurchase(id, { ...draft, photos: names }, prev, today);
      await savePurchase(rec);
      for (const old of prev?.bill_photos ?? []) if (!names.includes(old)) await removePhoto(old);
      setMonth(monthOf(rec.bill_date));
      setDraft(null);
      say(prev ? 'Purchase updated.' : 'Purchase saved.');
    } catch {
      say('Could not save. Try again.', true);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: InventoryPurchase) => {
    setDeleteId(null);
    await deletePurchase(p);
    if (openId === p.id) setOpenId(null);
    if (draft?.id === p.id) setDraft(null);
    say('Purchase deleted.');
  };

  const edit = (p: InventoryPurchase) => {
    setDraft({ id: p.id, bill_date: p.bill_date, amount: p.amount, shop: p.shop, pay: payChoiceOf(p), note: p.note, photos: p.bill_photos.map((name) => ({ name })) });
    setOpenId(null);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div ref={topRef} className="animate-fade-in space-y-5">
      <p className="text-base text-muted-foreground">Purchase bills with photos</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {[
          { name: 'This month', ym: thisMonth },
          { name: 'Last month', ym: lastMonth },
        ].map(({ name, ym }) => (
          <div key={ym} className={cn(card, 'p-4')}>
            <p className="text-base font-bold text-muted-foreground">
              {name} ({monthLabel(ym)})
            </p>
            <p className="text-4xl font-extrabold mt-1">{rupees(purchaseTotal(list, ym))}</p>
          </div>
        ))}
      </div>

      {msg && (
        <p
          role="status"
          className={cn('rounded-lg border px-4 py-2 text-base font-semibold', msg.isError ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-primary/30 bg-secondary text-foreground')}
        >
          {msg.text}
        </p>
      )}

      {!draft ? (
        <button
          type="button"
          onClick={() => setDraft({ id: null, bill_date: today, amount: 0, shop: '', pay: 'Cash', note: '', photos: [] })}
          className={cn(btn, 'w-full sm:w-auto min-h-[56px] text-xl flex items-center justify-center gap-2')}
        >
          <Plus className="w-6 h-6" /> Add purchase bill
        </button>
      ) : (
        <div className="bg-card rounded-xl border-2 border-primary p-4 space-y-4">
          <h3 className="text-xl font-bold">{draft.id ? 'Edit purchase' : 'New purchase'}</h3>

          <div>
            <p className={label}>
              Bill photos ({draft.photos.length} of {MAX_BILL_PHOTOS})
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {draft.photos.map((ph, i) => (
                <div key={ph.name || i} className="relative">
                  {ph.dataUrl ? (
                    <img src={ph.dataUrl} alt={`Bill photo ${i + 1}`} className="w-28 h-28 object-cover rounded-lg border border-border" />
                  ) : (
                    <Photo name={thumbOf(ph.name!)} alt={`Bill photo ${i + 1}`} className="w-28 h-28 object-cover rounded-lg border border-border" />
                  )}
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() => patch({ photos: draft.photos.filter((_, j) => j !== i) })}
                    className="absolute -top-2 -right-2 w-9 h-9 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              ))}
              {draft.photos.length < MAX_BILL_PHOTOS && (
                <>
                  <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void addFiles(e.target.files)} />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={busy}
                    className="w-28 h-28 rounded-lg border-2 border-dashed border-primary text-foreground font-bold flex flex-col items-center justify-center gap-1 hover:bg-secondary"
                  >
                    <Camera className="w-7 h-7" /> Add photo
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            <div>
              <label htmlFor="pu-amount" className={label}>
                Amount (₹)
              </label>
              <NumberInput id="pu-amount" inputMode="decimal" min="0" step="any" value={draft.amount || ''} onValueChange={(v) => patch({ amount: v })} className={input} />
            </div>
            <div>
              <label htmlFor="pu-date" className={label}>
                Bill date
              </label>
              <input id="pu-date" type="date" max={today} value={draft.bill_date} onChange={(e) => patch({ bill_date: e.target.value })} className={input} />
            </div>
            <div>
              <label htmlFor="pu-shop" className={label}>
                Shop / supplier
              </label>
              <input id="pu-shop" list="pu-shops" value={draft.shop} maxLength={60} onChange={(e) => patch({ shop: e.target.value })} className={input} />
              <datalist id="pu-shops">
                {shops.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <p className={label}>Paid by</p>
              <div className="inline-flex rounded-xl p-1 bg-secondary border border-border">
                {(['Cash', 'Online', 'Later'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={draft.pay === m}
                    onClick={() => patch({ pay: m })}
                    className={cn('px-4 h-10 rounded-lg text-base font-bold whitespace-nowrap transition-colors', draft.pay === m ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-background')}
                  >
                    {m === 'Later' ? 'Pay later' : m}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div>
            <label htmlFor="pu-note" className={label}>
              Note
            </label>
            <input id="pu-note" value={draft.note} maxLength={120} onChange={(e) => patch({ note: e.target.value })} className={input} />
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => void save()} disabled={busy} className={btn}>
              {busy ? 'Saving...' : 'Save purchase'}
            </button>
            <button type="button" onClick={() => setDraft(null)} disabled={busy} className={btnAlt}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous month" onClick={() => setMonth((m) => shiftMonth(m, -1))} className={cn(btnAlt, 'px-3')}>
            <ChevronLeft className="w-6 h-6" />
          </button>
          <span className="text-2xl font-bold min-w-[140px] text-center">{monthLabel(month)}</span>
          <button type="button" aria-label="Next month" onClick={() => setMonth((m) => shiftMonth(m, 1))} disabled={month >= thisMonth} className={cn(btnAlt, 'px-3')}>
            <ChevronRight className="w-6 h-6" />
          </button>
        </div>
        <p className="text-xl font-bold">
          {shown.length} {shown.length === 1 ? 'bill' : 'bills'}, total {rupees(purchaseTotal(list, month))}
        </p>
      </div>

      {!shown.length ? (
        <p className={cn(card, 'text-lg text-muted-foreground p-6 text-center')}>No purchase bills in {monthLabel(month)}.</p>
      ) : (
        <div className="space-y-3">
          {shown.map((p) => (
            <div key={p.id} className={cn(card, 'p-3')}>
              <div className="flex flex-wrap items-center gap-4">
                <button type="button" onClick={() => setOpenId((o) => (o === p.id ? null : p.id))} className="flex gap-2 shrink-0" aria-label="Show bill photos">
                  {p.bill_photos.length ? (
                    p.bill_photos.map((ph) => <Photo key={ph + photosVer} name={thumbOf(ph)} alt="Bill photo" className="w-20 h-20 object-cover rounded-lg border border-border" />)
                  ) : (
                    <div className="w-20 h-20 rounded-lg border border-dashed border-border flex items-center justify-center text-sm text-muted-foreground">No photo</div>
                  )}
                </button>
                <div className="flex-1 min-w-[180px]">
                  <p className="text-lg font-bold">{p.shop || 'Shop not entered'}</p>
                  <p className="text-base text-muted-foreground">
                    {dayLabel(p.bill_date)} • {p.due ? <b className="text-destructive">Pay later (not paid)</b> : p.payment_mode}
                    {p.paid_on ? `, paid ${dayLabel(p.paid_on)}` : ''}
                    {p.note ? ` • ${p.note}` : ''}
                  </p>
                </div>
                <p className={cn('font-extrabold', p.amount ? 'text-2xl' : 'text-lg text-destructive')}>{p.amount ? rupees(p.amount) : 'Amount not entered'}</p>
                <div className="flex items-center gap-2">
                  {deleteId === p.id ? (
                    <span className="flex items-center gap-2 text-base">
                      Delete this bill?
                      <button type="button" onClick={() => void remove(p)} className="h-12 px-4 bg-destructive text-destructive-foreground font-bold rounded-xl">
                        Yes
                      </button>
                      <button type="button" onClick={() => setDeleteId(null)} className={btnAlt}>
                        No
                      </button>
                    </span>
                  ) : (
                    <>
                      <button type="button" onClick={() => edit(p)} className={cn(btnAlt, 'px-3')} aria-label="Edit">
                        <Pencil className="w-5 h-5" />
                      </button>
                      <button type="button" onClick={() => setDeleteId(p.id)} className={cn(btnAlt, 'px-3 border-destructive text-destructive')} aria-label="Delete">
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              {openId === p.id && p.bill_photos.length > 0 && (
                <div className="mt-3 grid grid-cols-1 lg:grid-cols-3 gap-3">
                  {p.bill_photos.map((ph) => (
                    <Photo key={ph + photosVer} name={ph} alt="Bill photo, full size" className="w-full rounded-lg border border-border" />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
