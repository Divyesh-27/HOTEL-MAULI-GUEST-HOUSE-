import { Plus, Trash2 } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import type { AdvancePayment, ExtraCharge } from '@/types';

/**
 * Money on a booking or a checked-out bill (13 Dec 2026, same as the phone's
 * full edit): per-room rate, advances, discount and extra charges. The edit
 * window recomputes a checked-out bill's totals when it is saved.
 */
export interface MoneyValues {
  /** roomNo -> per-night rate */
  rates: Record<string, number>;
  advancePayments: AdvancePayment[];
  discount: number;
  discountReason: string;
  showDiscountOnInvoice: boolean;
  extras: ExtraCharge[];
}

const inputCls = 'w-full px-3 py-2 rounded-lg bg-background border border-border text-sm';
const PAY_MODES = ['Cash', 'UPI', 'Card', 'Other'];

export function BookingMoneyEditor({
  roomNos,
  value,
  onChange,
  editing,
  newReceiptId,
}: {
  roomNos: string[];
  value: MoneyValues;
  onChange: (v: MoneyValues) => void;
  editing: boolean;
  /** Receipt id for an advance added here. */
  newReceiptId: (n: number) => string;
}) {
  const set = (patch: Partial<MoneyValues>) => onChange({ ...value, ...patch });
  const label = 'block text-xs font-bold text-muted-foreground uppercase tracking-wider mb-1';
  const total = value.advancePayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const show = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

  return (
    <div className="space-y-5">
      <div>
        <span className={label}>Rate per night</span>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {roomNos.map((r) => (
            <div key={r}>
              <span className="text-xs text-muted-foreground">Room {r}</span>
              {editing ? (
                <NumberInput className={inputCls} value={value.rates[r] ?? 0} onValueChange={(v) => set({ rates: { ...value.rates, [r]: v } })} />
              ) : (
                <div className="font-semibold">{show(value.rates[r] ?? 0)}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div>
        <span className={label}>Advances · total {show(total)}</span>
        <div className="space-y-2">
          {value.advancePayments.map((p, i) => (
            <div key={p.receiptId || i} className="grid grid-cols-[1fr_120px_1fr_auto] gap-2 items-center">
              {editing ? (
                <>
                  <NumberInput
                    className={inputCls}
                    value={p.amount}
                    onValueChange={(v) => set({ advancePayments: value.advancePayments.map((x, j) => (j === i ? { ...x, amount: v } : x)) })}
                  />
                  <select
                    className={inputCls}
                    value={p.payMode}
                    onChange={(e) => set({ advancePayments: value.advancePayments.map((x, j) => (j === i ? { ...x, payMode: e.target.value as AdvancePayment['payMode'] } : x)) })}
                  >
                    {PAY_MODES.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                  <input
                    className={inputCls}
                    placeholder="Note"
                    value={p.note ?? ''}
                    onChange={(e) => set({ advancePayments: value.advancePayments.map((x, j) => (j === i ? { ...x, note: e.target.value || undefined } : x)) })}
                  />
                  <button type="button" onClick={() => set({ advancePayments: value.advancePayments.filter((_, j) => j !== i) })} className="p-2 text-destructive hover:bg-destructive/10 rounded" title="Remove">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <div className="col-span-4 text-sm">
                  {show(p.amount)} · {p.payMode}
                  {p.note ? ` · ${p.note}` : ''}
                </div>
              )}
            </div>
          ))}
          {value.advancePayments.length === 0 && <div className="text-sm text-muted-foreground">No advance.</div>}
          {editing && (
            <button
              type="button"
              onClick={() =>
                set({
                  advancePayments: [
                    ...value.advancePayments,
                    { receiptId: newReceiptId(value.advancePayments.length + 1), date: new Date().toISOString(), amount: 0, payMode: 'Cash' as AdvancePayment['payMode'] },
                  ],
                })
              }
              className="flex items-center gap-1 text-sm font-semibold text-primary"
            >
              <Plus className="w-4 h-4" /> Add an advance
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <span className={label}>Discount</span>
          {editing ? <NumberInput className={inputCls} value={value.discount} onValueChange={(v) => set({ discount: v })} /> : <div className="font-semibold">{show(value.discount)}</div>}
        </div>
        <div>
          <span className={label}>Discount reason</span>
          {editing ? (
            <input className={inputCls} value={value.discountReason} onChange={(e) => set({ discountReason: e.target.value })} />
          ) : (
            <div className="text-sm">{value.discountReason || '-'}</div>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm mt-5">
          <input type="checkbox" disabled={!editing} checked={value.showDiscountOnInvoice} onChange={(e) => set({ showDiscountOnInvoice: e.target.checked })} />
          Show discount on bill
        </label>
      </div>

      <div>
        <span className={label}>Extra charges</span>
        <div className="space-y-2">
          {value.extras.map((x, i) => (
            <div key={i} className="grid grid-cols-[1fr_160px_auto] gap-2 items-center">
              {editing ? (
                <>
                  <input className={inputCls} value={x.desc} onChange={(e) => set({ extras: value.extras.map((y, j) => (j === i ? { ...y, desc: e.target.value } : y)) })} />
                  <NumberInput className={inputCls} value={x.amt} onValueChange={(v) => set({ extras: value.extras.map((y, j) => (j === i ? { ...y, amt: v } : y)) })} />
                  <button type="button" onClick={() => set({ extras: value.extras.filter((_, j) => j !== i) })} className="p-2 text-destructive hover:bg-destructive/10 rounded" title="Remove">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <div className="col-span-3 text-sm">
                  {x.desc} · {show(x.amt)}
                </div>
              )}
            </div>
          ))}
          {value.extras.length === 0 && <div className="text-sm text-muted-foreground">None.</div>}
          {editing && (
            <button type="button" onClick={() => set({ extras: [...value.extras, { desc: '', amt: 0 }] })} className="flex items-center gap-1 text-sm font-semibold text-primary">
              <Plus className="w-4 h-4" /> Add a charge
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
