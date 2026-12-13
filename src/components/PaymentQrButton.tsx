import { useState } from 'react';
import { QrCode, X } from 'lucide-react';
import { listQrs, qrImageUrl, type PaymentQr } from '@/lib/paymentQrs';

/** "Show payment QR": the lodge's QR codes (Admin > Season Rates), big enough to scan from the screen. */
export function PaymentQrButton({ className = '' }: { className?: string }) {
  const [qrs, setQrs] = useState<PaymentQr[] | null>(null);
  const [pick, setPick] = useState(0);
  const open = async () => {
    setPick(0);
    setQrs(await listQrs());
  };
  const qr = qrs?.[Math.min(pick, (qrs?.length || 1) - 1)];
  return (
    <>
      <button type="button" onClick={() => void open()} className={`flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline ${className}`}>
        <QrCode className="w-4 h-4" /> Show payment QR
      </button>
      {qrs && (
        <div className="fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-4" onClick={() => setQrs(null)}>
          <div className="bg-card rounded-2xl border border-border p-6 w-full max-w-md text-center" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center mb-3">
              <h3 className="font-bold text-lg">Scan to pay</h3>
              <button type="button" onClick={() => setQrs(null)} className="ml-auto p-1 rounded hover:bg-muted"><X className="w-5 h-5" /></button>
            </div>
            {qrs.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6">No QR codes yet. Add them in Admin Controls → Season Rates (bottom).</p>
            ) : (
              <>
                {qrs.length > 1 && (
                  <div className="flex flex-wrap justify-center gap-2 mb-3">
                    {qrs.map((q, i) => (
                      <button key={q.id} type="button" onClick={() => setPick(i)} className={`px-3 py-1 rounded-full border text-sm ${i === pick ? 'bg-primary text-primary-foreground border-primary' : 'border-border'}`}>{q.label}</button>
                    ))}
                  </div>
                )}
                {qrImageUrl(qr?.image_path) ? <img src={qrImageUrl(qr?.image_path)!} alt="Payment QR" className="mx-auto w-72 h-72 object-contain bg-white rounded-xl p-2" /> : <p className="text-sm text-muted-foreground py-6">No photo for this QR.</p>}
                <div className="mt-3 font-semibold">{qr?.payee_name || qr?.label}</div>
                {qr?.upi_id && <div className="text-sm text-muted-foreground">UPI: {qr.upi_id}</div>}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
