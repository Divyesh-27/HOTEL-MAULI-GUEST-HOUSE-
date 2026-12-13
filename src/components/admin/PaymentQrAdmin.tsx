import { useEffect, useState } from 'react';
import { ImagePlus, Plus, QrCode, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteQr, listQrs, qrImageUrl, saveQr, uploadQrImage, type PaymentQr } from '@/lib/paymentQrs';
import { getShowQrOnGuestForm, setShowQrOnGuestForm } from '@/lib/onlineBookings';

const inputCls = 'w-full px-3 py-2 rounded-md bg-background border border-border text-sm';

/** Admin > Payment QR codes (shared with the phones). */
export const PaymentQrAdmin = () => {
  const [qrs, setQrs] = useState<PaymentQr[]>([]);
  const [edit, setEdit] = useState<PaymentQr | 'new' | null>(null);
  const [showOnForm, setShowOnForm] = useState<boolean | null>(null);
  const reload = () => void listQrs().then(setQrs);
  useEffect(reload, []);
  useEffect(() => {
    void getShowQrOnGuestForm().then(setShowOnForm, () => setShowOnForm(true));
  }, []);
  const toggleForm = async (on: boolean) => {
    const old = showOnForm;
    setShowOnForm(on);
    try {
      await setShowQrOnGuestForm(on);
      toast.success(on ? "QR shows on the guest's form." : "QR hidden from the guest's form. The guest is asked to pay at the reception.");
    } catch (e) {
      setShowOnForm(old);
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <QrCode className="w-5 h-5 text-primary" /> Payment QR codes
        </h3>
        <p className="text-sm text-muted-foreground mt-1">Shown with "Show payment QR" on New Registration and Billing, on the phones, and on the guest's pay page. The starred one shows first.</p>
      </div>
      <label className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer">
        <input type="checkbox" className="h-4 w-4" checked={showOnForm ?? true} disabled={showOnForm === null} onChange={(e) => void toggleForm(e.target.checked)} />
        <span>
          <span className="font-semibold block text-sm">Show QR on the guest's form</span>
          <span className="text-xs text-muted-foreground">The pay page a guest gets with a Reserve booking link. Off: they are asked to pay the advance at the reception.</span>
        </span>
      </label>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {qrs.map((q) => (
          <button key={q.id} type="button" onClick={() => setEdit(q)} className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted">
            <span className="h-16 w-16 shrink-0 rounded border border-border bg-white flex items-center justify-center overflow-hidden">
              {qrImageUrl(q.image_path) ? <img src={qrImageUrl(q.image_path)!} alt="" className="h-full w-full object-contain" /> : <ImagePlus className="w-5 h-5 text-muted-foreground" />}
            </span>
            <span className="min-w-0">
              <span className="font-semibold flex items-center gap-1">
                {q.label} {q.is_default && <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />}
              </span>
              <span className="block text-xs text-muted-foreground truncate">{q.upi_id || q.payee_name || 'QR photo only'}</span>
            </span>
          </button>
        ))}
        <button type="button" onClick={() => setEdit('new')} className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-border p-3 text-sm font-semibold text-primary hover:bg-muted min-h-[88px]">
          <Plus className="w-4 h-4" /> Add a QR code
        </button>
      </div>
      {edit && <QrEditor key={edit === 'new' ? 'new' : edit.id} qr={edit === 'new' ? null : edit} all={qrs} onDone={() => { setEdit(null); reload(); }} />}
    </div>
  );
};

function QrEditor({ qr, all, onDone }: { qr: PaymentQr | null; all: PaymentQr[]; onDone: () => void }) {
  const [label, setLabel] = useState(qr?.label ?? '');
  const [upi, setUpi] = useState(qr?.upi_id ?? '');
  const [payee, setPayee] = useState(qr?.payee_name ?? '');
  const [isDefault, setIsDefault] = useState(!!qr?.is_default);
  const [path, setPath] = useState<string | null>(qr?.image_path ?? null);
  const [busy, setBusy] = useState(false);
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
  const preview = qrImageUrl(path);
  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4">
      <label className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-white p-2 cursor-pointer text-xs text-muted-foreground text-center">
        {preview ? <img src={preview} alt="QR" className="w-40 h-40 object-contain" /> : <ImagePlus className="w-8 h-8" />}
        {busy ? 'Uploading…' : preview ? 'Change photo' : 'Add QR photo'}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(async () => setPath(await uploadQrImage(f))); }} />
      </label>
      <div className="space-y-2">
        <input className={inputCls} placeholder='Name, e.g. "GPay – Divyesh"' value={label} onChange={(e) => setLabel(e.target.value)} />
        <input className={inputCls} placeholder="UPI ID (optional), e.g. mauli@okaxis" value={upi} onChange={(e) => setUpi(e.target.value)} />
        <input className={inputCls} placeholder="Account name (optional)" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} /> Show this one first</label>
        <div className="flex gap-2 pt-1">
          <button type="button" disabled={busy} onClick={() => void run(async () => { await saveQr({ id: qr?.id, label, upi_id: upi, payee_name: payee, image_path: path, is_default: isDefault }, all); toast.success('QR saved.'); onDone(); })} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-bold disabled:opacity-50">Save</button>
          <button type="button" onClick={onDone} className="px-4 py-2 rounded-lg border border-border">Close</button>
          {qr && (
            <button type="button" disabled={busy} onClick={() => window.confirm(`Delete "${qr.label}"?`) && void run(async () => { await deleteQr(qr); onDone(); })} className="ml-auto px-3 py-2 rounded-lg text-destructive hover:bg-destructive/10">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
