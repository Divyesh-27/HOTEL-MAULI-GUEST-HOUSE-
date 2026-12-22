import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Activity, AlertTriangle, ArrowLeftRight, BarChart2, Edit2, FileText, Package, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { cn } from '@/lib/utils';
import { usePurchase, startPurchaseSync } from '@/lib/purchaseStore';
import { toLocalDateString } from '@/utils/dateUtils';
import { formatDDMMYYYY } from '@/utils/salaryCycleUtils';
import {
  itemUseInMonth,
  purchaseDashboard,
  PURCHASE_PAYMENT_STATUSES,
  STOCK_REASONS,
  stockByItem,
  stockLevel,
  totalByMonth,
  totalByVendor,
  valueByCategory,
  type PurchaseBill,
  type PurchaseItem,
} from '@/utils/purchaseUtils';

/**
 * Inventory (20 Dec 2026, named Purchase until 22 Dec): Mauli Bhoj's Inventory tab for the lodge — dashboard,
 * items, purchase bills, stock in/out and reports. Shared with the phone.
 */
type Tab = 'dashboard' | 'items' | 'bills' | 'moves' | 'reports';
const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: Activity },
  { id: 'items', label: 'Items', icon: Package },
  { id: 'bills', label: 'Purchases', icon: FileText },
  { id: 'moves', label: 'Stock In / Out', icon: ArrowLeftRight },
  { id: 'reports', label: 'Reports', icon: BarChart2 },
];

const rs = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const monthName = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};
const field = 'w-full h-11 px-3 rounded-lg bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary';
const label = 'block text-sm font-semibold text-foreground mb-1.5';
const primary = 'h-11 shrink-0 bg-primary text-primary-foreground px-5 rounded-lg font-bold inline-flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors disabled:opacity-50';
const iconBtn = 'h-9 w-9 inline-flex items-center justify-center rounded-lg transition-colors';
const th = 'px-4 py-3 font-semibold whitespace-nowrap';
const td = 'px-4 py-2.5 align-middle';
const card = 'bg-card text-card-foreground rounded-xl border border-border shadow-sm';

export default function Purchase() {
  const { items, bills, moves, loading, error, refresh, loadedAt } = usePurchase();
  const [tab, setTab] = useState<Tab>('dashboard');
  const today = toLocalDateString();

  useEffect(() => {
    startPurchaseSync();
  }, []);
  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const liveItems = useMemo(() => items.filter((i) => !i.deleted_at).sort((a, b) => a.item_name.localeCompare(b.item_name)), [items]);
  const liveBills = useMemo(() => bills.filter((b) => !b.deleted_at).sort((a, b) => b.bill_date.localeCompare(a.bill_date) || (b.created_at || '').localeCompare(a.created_at || '')), [bills]);
  const liveMoves = useMemo(() => moves.filter((m) => !m.deleted_at).sort((a, b) => b.move_date.localeCompare(a.move_date) || (b.created_at || '').localeCompare(a.created_at || '')), [moves]);
  const stock = useMemo(() => stockByItem(items, moves), [items, moves]);
  const dash = useMemo(() => purchaseDashboard(items, bills, moves, today), [items, bills, moves, today]);

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex flex-wrap gap-1 bg-secondary p-1 rounded-xl border border-border">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn('h-10 flex items-center gap-2 px-4 rounded-lg font-semibold text-sm whitespace-nowrap transition-colors', tab === t.id ? 'bg-primary text-primary-foreground shadow' : 'text-muted-foreground hover:text-foreground')}
            >
              <t.icon className="w-4 h-4" /> {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          {loadedAt && <span className="whitespace-nowrap">Updated {new Date(loadedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}</span>}
          <button type="button" onClick={() => void refresh()} title="Reload now" aria-label="Reload now" className={cn(iconBtn, 'h-10 w-10 border border-border hover:bg-secondary')}>
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">Could not load from the cloud: {error}. Showing the copy saved on this PC.</p>}

      {tab === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-6 gap-4">
            <Stat label="Total items" value={String(dash.totalItems)} cls="text-primary" />
            <Stat label="Stock value" value={rs(dash.inventoryValue)} />
            <Stat label="Purchases this month" value={rs(dash.purchasesThisMonth)} />
            <Stat label="Unpaid bills" value={rs(dash.unpaidTotal)} cls={dash.unpaidTotal > 0 ? 'text-destructive' : ''} />
            <Stat label="Low stock" value={String(dash.low.length)} cls="text-amber-500" warn={dash.low.length > 0} />
            <Stat label="Out of stock" value={String(dash.out.length)} cls="text-destructive" warn={dash.out.length > 0} />
          </div>
          {dash.out.length + dash.low.length > 0 ? (
            <div className={cn(card, 'p-4 border-destructive/30')}>
              <h3 className="font-bold text-destructive mb-3 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" /> Alerts
              </h3>
              <div className="space-y-2">
                {dash.out.map(({ item }) => (
                  <div key={item.id} className="flex flex-wrap justify-between items-center gap-x-4 bg-destructive/10 px-3 py-2.5 rounded-lg border border-destructive/20 text-sm">
                    <span className="font-semibold text-destructive">{item.item_name} is out of stock</span>
                    <span className="text-muted-foreground">Supplier: {item.supplier || '-'}</span>
                  </div>
                ))}
                {dash.low.map(({ item, current }) => (
                  <div key={item.id} className="flex flex-wrap justify-between items-center gap-x-4 bg-amber-500/10 px-3 py-2.5 rounded-lg border border-amber-500/20 text-sm">
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {item.item_name} is low ({qty(current)} {item.unit}, minimum {qty(item.min_quantity)})
                    </span>
                    <span className="text-muted-foreground">Supplier: {item.supplier || '-'}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className={cn(card, 'p-5 text-sm text-muted-foreground')}>No stock alerts. Nothing is low or finished.</p>
          )}
        </div>
      )}

      {tab === 'items' && <Items items={liveItems} stock={stock} run={run} />}
      {tab === 'bills' && <Bills bills={liveBills} run={run} today={today} />}
      {tab === 'moves' && <Moves items={liveItems} moves={liveMoves} stock={stock} run={run} today={today} />}
      {tab === 'reports' && <Reports />}
    </div>
  );
}

function Stat({ label: l, value, cls = '', warn }: { label: string; value: string; cls?: string; warn?: boolean }) {
  return (
    <div className={cn(card, 'p-5')}>
      <p className="text-sm font-semibold text-muted-foreground">{l}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums flex items-center gap-2', cls || 'text-foreground')}>
        {value} {warn && <AlertTriangle className="w-5 h-5" aria-hidden />}
      </p>
    </div>
  );
}

type Run = (fn: () => Promise<void>, ok: string) => Promise<boolean>;

function DeleteButton({ onYes, title }: { onYes: () => void; title: string }) {
  const [ask, setAsk] = useState(false);
  return ask ? (
    <span className="inline-flex items-center gap-1 text-sm font-bold">
      <button type="button" onClick={() => { setAsk(false); onYes(); }} className="h-9 px-3 rounded-lg bg-destructive text-destructive-foreground">Delete</button>
      <button type="button" onClick={() => setAsk(false)} className="h-9 px-3 rounded-lg bg-secondary text-foreground">No</button>
    </span>
  ) : (
    <button type="button" onClick={() => setAsk(true)} title={title} aria-label={title} className={cn(iconBtn, 'text-destructive hover:bg-destructive/10')}>
      <Trash2 className="w-4 h-4" />
    </button>
  );
}

/** Add / edit window. Opens over the page, so it is in view from any row. */
function FormWindow({ title, onClose, onSave, saveLabel, children }: { title: string; onClose: () => void; onSave: () => Promise<void>; saveLabel: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSave();
    } finally {
      setBusy(false);
    }
  };
  // In <body>: the page's own animation would otherwise trap the window inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form role="dialog" aria-modal="true" aria-label={title} onSubmit={(e) => { e.preventDefault(); void submit(); }} className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h3 className="font-bold text-lg">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className={cn(iconBtn, 'hover:bg-secondary')}><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border">
          <button type="button" onClick={onClose} className="h-11 px-5 rounded-lg font-semibold bg-secondary hover:bg-secondary/80">Cancel</button>
          <button type="submit" disabled={busy} className={primary}><Save className="w-4 h-4" /> {busy ? 'Saving…' : saveLabel}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

// ---------------- Items ----------------

const emptyItem = { item_name: '', category: '', unit: '', opening_quantity: 0, min_quantity: 0, purchase_price: 0, supplier: '', notes: '' };

function Items({ items, stock, run }: { items: PurchaseItem[]; stock: Map<string, number>; run: Run }) {
  const { saveItem, deleteItem } = usePurchase();
  const [form, setForm] = useState<(typeof emptyItem & { id?: string; stockNow: number }) | null>(null);
  const [q, setQ] = useState('');
  const shown = items.filter((i) => !q || `${i.item_name} ${i.category} ${i.supplier}`.toLowerCase().includes(q.toLowerCase()));

  const open = (i?: PurchaseItem) =>
    setForm(i ? { ...emptyItem, ...i, stockNow: stock.get(i.id) ?? 0 } : { ...emptyItem, stockNow: 0 });

  const save = async () => {
    if (!form) return;
    const { stockNow, ...rest } = form;
    const isNew = !form.id;
    const ok = await run(() => saveItem(isNew ? { ...rest, opening_quantity: stockNow } : rest, isNew ? undefined : stockNow), 'Item saved');
    if (ok) setForm(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center gap-3">
        <h3 className="text-lg font-bold">Items <span className="text-muted-foreground font-semibold">({items.length})</span></h3>
        <div className="flex gap-2">
          {items.length > 0 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find item" aria-label="Find item" className={cn(field, 'w-64')} />}
          <button type="button" onClick={() => open()} className={primary}>
            <Plus className="w-4 h-4" /> Add item
          </button>
        </div>
      </div>

      {form && (
        <FormWindow title={form.id ? 'Edit item' : 'New item'} onClose={() => setForm(null)} onSave={save} saveLabel="Save item">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div><label className={label}>Item name *</label><input required value={form.item_name} onChange={(e) => setForm({ ...form, item_name: e.target.value })} className={field} placeholder="e.g. Soap, Bedsheet, Tissue" /></div>
            <div><label className={label}>Category</label><input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={field} placeholder="e.g. Toiletries, Linen, Cleaning" /></div>
            <div><label className={label}>Unit</label><input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className={field} placeholder="e.g. Pcs, Kg, Ltr, Pkt" /></div>
            <div>
              <label className={label}>{form.id ? 'Stock now' : 'Stock now (opening)'} *</label>
              <NumberInput value={form.stockNow} onValueChange={(v) => setForm({ ...form, stockNow: v })} className={field} />
              {form.id && <p className="text-xs text-muted-foreground mt-1">Changing this saves an Adjustment in Stock In / Out.</p>}
            </div>
            <div><label className={label}>Minimum stock</label><NumberInput value={form.min_quantity} onValueChange={(v) => setForm({ ...form, min_quantity: v })} className={field} /></div>
            <div><label className={label}>Price per unit (₹)</label><NumberInput value={form.purchase_price} onValueChange={(v) => setForm({ ...form, purchase_price: v })} className={field} /></div>
            <div><label className={label}>Usual supplier</label><input value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} className={field} /></div>
            <div className="md:col-span-2"><label className={label}>Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={field} /></div>
          </div>
        </FormWindow>
      )}

      <div className={cn(card, 'overflow-x-auto')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className={cn(th, 'text-left')}>Item</th>
              <th className={cn(th, 'text-left')}>Category</th>
              <th className={cn(th, 'text-right')}>Stock</th>
              <th className={cn(th, 'text-right')}>Minimum</th>
              <th className={cn(th, 'text-right')}>Price</th>
              <th className={cn(th, 'text-left')}>Supplier</th>
              <th className={cn(th, 'text-right w-44')}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => {
              const cur = stock.get(i.id) ?? 0;
              const lv = stockLevel(cur, i.min_quantity);
              return (
                <tr key={i.id} className="border-t border-border hover:bg-secondary/50">
                  <td className={cn(td, 'font-bold')}>{i.item_name}</td>
                  <td className={td}>{i.category || '-'}</td>
                  <td className={cn(td, 'text-right font-bold tabular-nums whitespace-nowrap', lv === 'out' ? 'text-destructive' : lv === 'low' ? 'text-amber-500' : 'text-primary')}>
                    {qty(cur)} {i.unit}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{qty(i.min_quantity)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{rs(i.purchase_price)}</td>
                  <td className={td}>{i.supplier || '-'}</td>
                  <td className={td}>
                    <div className="flex justify-end gap-1">
                      <button type="button" onClick={() => open(i)} title="Edit" className={cn(iconBtn, 'text-primary hover:bg-secondary')}><Edit2 className="w-4 h-4" /></button>
                      <DeleteButton title="Delete item" onYes={() => void run(() => deleteItem(i.id), 'Item deleted')} />
                    </div>
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">{q ? `No item matches "${q}".` : 'No items yet. Add soap, bedsheets, tissues and so on.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- Purchase bills ----------------

function Bills({ bills, run, today }: { bills: PurchaseBill[]; run: Run; today: string }) {
  const { saveBill, deleteBill } = usePurchase();
  const empty = { bill_number: '', vendor: '', bill_date: today, invoice_amount: 0, gst_amount: 0, total_amount: 0, payment_status: 'Paid' as PurchaseBill['payment_status'], notes: '' };
  const [form, setForm] = useState<(typeof empty & { id?: string }) | null>(null);

  const save = async () => {
    if (!form) return;
    const ok = await run(() => saveBill(form), 'Bill saved');
    if (ok) setForm(null);
  };
  const setAmounts = (patch: Partial<typeof empty>) => {
    if (!form) return;
    const next = { ...form, ...patch };
    // As you type the bill amount and GST, the total fills in (it can still be changed).
    if ('invoice_amount' in patch || 'gst_amount' in patch) next.total_amount = Math.round((next.invoice_amount + next.gst_amount) * 100) / 100;
    setForm(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-bold">Purchase bills</h3>
        <button type="button" onClick={() => setForm({ ...empty })} className={primary}>
          <Plus className="w-4 h-4" /> Add bill
        </button>
      </div>

      {form && (
        <FormWindow title={form.id ? 'Edit bill' : 'New purchase bill'} onClose={() => setForm(null)} onSave={save} saveLabel="Save bill">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div><label className={label}>Bill / invoice no.</label><input value={form.bill_number} onChange={(e) => setForm({ ...form, bill_number: e.target.value })} className={field} /></div>
            <div><label className={label}>Vendor / supplier *</label><input required value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} className={field} /></div>
            <div><label className={label}>Date *</label><input required type="date" max={today} value={form.bill_date} onChange={(e) => setForm({ ...form, bill_date: e.target.value })} className={field} /></div>
            <div>
              <label className={label}>Payment</label>
              <select value={form.payment_status} onChange={(e) => setForm({ ...form, payment_status: e.target.value as PurchaseBill['payment_status'] })} className={field}>
                {PURCHASE_PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div><label className={label}>Bill amount</label><NumberInput value={form.invoice_amount} onValueChange={(v) => setAmounts({ invoice_amount: v })} className={field} /></div>
            <div><label className={label}>GST amount</label><NumberInput value={form.gst_amount} onValueChange={(v) => setAmounts({ gst_amount: v })} className={field} /></div>
            <div><label className={label}>Total amount *</label><NumberInput value={form.total_amount} onValueChange={(v) => setForm({ ...form, total_amount: v })} className={field} /></div>
            <div><label className={label}>Notes</label><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={field} /></div>
          </div>
        </FormWindow>
      )}

      <div className={cn(card, 'overflow-x-auto')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className={cn(th, 'text-left')}>Date</th>
              <th className={cn(th, 'text-left')}>Bill no.</th>
              <th className={cn(th, 'text-left')}>Vendor</th>
              <th className={cn(th, 'text-right')}>GST</th>
              <th className={cn(th, 'text-right')}>Total</th>
              <th className={cn(th, 'text-center')}>Payment</th>
              <th className={cn(th, 'text-left')}>Notes</th>
              <th className={cn(th, 'text-right w-44')}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id} className="border-t border-border hover:bg-secondary/50">
                <td className={cn(td, 'tabular-nums')}>{formatDDMMYYYY(b.bill_date)}</td>
                <td className={cn(td, 'font-semibold')}>{b.bill_number || '-'}</td>
                <td className={cn(td, 'font-semibold')}>{b.vendor}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{b.gst_amount ? rs(b.gst_amount) : '-'}</td>
                <td className={cn(td, 'text-right font-bold tabular-nums')}>{rs(b.total_amount)}</td>
                <td className={cn(td, 'text-center')}>
                  <span className={cn('px-2 py-1 rounded-lg text-xs font-bold', b.payment_status === 'Paid' ? 'bg-primary/15 text-primary' : 'bg-destructive/15 text-destructive')}>{b.payment_status}</span>
                </td>
                <td className={cn(td, 'text-muted-foreground')}>{b.notes || ''}</td>
                <td className={td}>
                  <div className="flex justify-end gap-1">
                    <button type="button" onClick={() => setForm({ ...b })} title="Edit" className={cn(iconBtn, 'text-primary hover:bg-secondary')}><Edit2 className="w-4 h-4" /></button>
                    <DeleteButton title="Delete bill" onYes={() => void run(() => deleteBill(b.id), 'Bill deleted')} />
                  </div>
                </td>
              </tr>
            ))}
            {bills.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">No purchase bills yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- Stock in / out ----------------

function Moves({ items, moves, stock, run, today }: { items: PurchaseItem[]; moves: ReturnType<typeof usePurchase.getState>['moves']; stock: Map<string, number>; run: Run; today: string }) {
  const { addMove, deleteMove } = usePurchase();
  const empty = { move_date: today, item_id: '', reason: 'Purchase', quantity_added: 0, quantity_removed: 0, user_name: '', remarks: '' };
  const [form, setForm] = useState<typeof empty | null>(null);
  const dir = STOCK_REASONS.find((r) => r.reason === form?.reason)?.direction ?? 'both';

  const save = async () => {
    if (!form) return;
    const m = { ...form, quantity_added: dir === 'out' ? 0 : form.quantity_added, quantity_removed: dir === 'in' ? 0 : form.quantity_removed };
    const ok = await run(() => addMove(m), 'Stock updated');
    if (ok) setForm(null);
  };
  const itemName = (id: string) => items.find((i) => i.id === id);
  const unitOf = (id: string) => itemName(id)?.unit ?? '';

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-bold">Stock in / out</h3>
        <button type="button" disabled={!items.length} onClick={() => setForm({ ...empty })} className={primary}>
          <ArrowLeftRight className="w-4 h-4" /> Add / remove stock
        </button>
      </div>

      {form && (
        <FormWindow title="Update stock" onClose={() => setForm(null)} onSave={save} saveLabel="Save">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div><label className={label}>Date *</label><input required type="date" max={today} value={form.move_date} onChange={(e) => setForm({ ...form, move_date: e.target.value })} className={field} /></div>
            <div>
              <label className={label}>Item *</label>
              <select required value={form.item_id} onChange={(e) => setForm({ ...form, item_id: e.target.value })} className={field}>
                <option value="">Choose item…</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.item_name} (now {qty(stock.get(i.id) ?? 0)} {i.unit})</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Reason</label>
              <select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={field}>
                {STOCK_REASONS.map((r) => <option key={r.reason} value={r.reason}>{r.label}</option>)}
              </select>
            </div>
            {dir !== 'out' && <div><label className={label}>Quantity in</label><NumberInput value={form.quantity_added} onValueChange={(v) => setForm({ ...form, quantity_added: v })} className={cn(field, 'text-primary font-bold')} /></div>}
            {dir !== 'in' && <div><label className={label}>Quantity out</label><NumberInput value={form.quantity_removed} onValueChange={(v) => setForm({ ...form, quantity_removed: v })} className={cn(field, 'text-destructive font-bold')} /></div>}
            <div><label className={label}>Staff name</label><input value={form.user_name} onChange={(e) => setForm({ ...form, user_name: e.target.value })} className={field} placeholder="Who took / gave it" /></div>
            <div className="md:col-span-3"><label className={label}>Remarks</label><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className={field} /></div>
          </div>
        </FormWindow>
      )}

      <div className={cn(card, 'overflow-x-auto')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className={cn(th, 'text-left')}>Date</th>
              <th className={cn(th, 'text-left')}>Item</th>
              <th className={cn(th, 'text-right')}>In</th>
              <th className={cn(th, 'text-right')}>Out</th>
              <th className={cn(th, 'text-left')}>Reason</th>
              <th className={cn(th, 'text-left')}>Staff</th>
              <th className={cn(th, 'text-left')}>Remarks</th>
              <th className={cn(th, 'text-right w-44')}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id} className="border-t border-border hover:bg-secondary/50">
                <td className={cn(td, 'tabular-nums')}>{formatDDMMYYYY(m.move_date)}</td>
                <td className={cn(td, 'font-bold')}>{itemName(m.item_id)?.item_name ?? m.item_name}</td>
                <td className={cn(td, 'text-right font-bold text-primary tabular-nums whitespace-nowrap')}>{m.quantity_added > 0 ? `+${qty(m.quantity_added)} ${unitOf(m.item_id)}` : ''}</td>
                <td className={cn(td, 'text-right font-bold text-destructive tabular-nums whitespace-nowrap')}>{m.quantity_removed > 0 ? `−${qty(m.quantity_removed)} ${unitOf(m.item_id)}` : ''}</td>
                <td className={td}>{m.reason}</td>
                <td className={td}>{m.user_name || '-'}</td>
                <td className={cn(td, 'text-muted-foreground italic')}>{m.remarks}</td>
                <td className={cn(td, 'text-right')}><DeleteButton title="Delete entry (stock goes back)" onYes={() => void run(() => deleteMove(m.id), 'Entry deleted')} /></td>
              </tr>
            ))}
            {moves.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">{items.length ? 'No stock in / out yet.' : 'Add an item first, then record what comes in and goes out.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- Reports ----------------

function Reports() {
  const { items, bills, moves } = usePurchase();
  const months = useMemo(() => totalByMonth(bills), [bills]);
  const thisMonth = toLocalDateString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const use = useMemo(() => itemUseInMonth(items, moves, month), [items, moves, month]);
  const cats = useMemo(() => valueByCategory(items, moves), [items, moves]);
  const vendors = useMemo(() => totalByVendor(bills), [bills]);
  const monthOptions = Array.from(new Set([thisMonth, ...months.map(([m]) => m), ...moves.map((m) => m.move_date.slice(0, 7))])).sort().reverse();

  const List = ({ title, rows, empty }: { title: string; rows: [string, string][]; empty: string }) => (
    <div className={cn(card, 'p-5')}>
      <h4 className="font-bold mb-2">{title}</h4>
      <div className="text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-b border-border last:border-0 py-2">
            <span className="min-w-0 truncate" title={k}>{k}</span>
            <span className="font-bold tabular-nums whitespace-nowrap">{v}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="text-muted-foreground">{empty}</p>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-3 gap-4 items-start">
        <List title="Purchases by month" rows={months.map(([m, v]) => [monthName(m), rs(v)])} empty="No purchase bills yet." />
        <List title="Stock value by category" rows={cats.map(([c, v]) => [c, rs(v)])} empty="No items yet." />
        <List title="Top vendors (total bought)" rows={vendors.map(([n, v]) => [n, rs(v)])} empty="No purchase bills yet." />
      </div>
      <div className={cn(card, 'p-5')}>
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-bold">Items in / out in a month</h4>
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" className={cn(field, 'w-52')}>
            {monthOptions.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </div>
        <table className="w-full text-sm">
          <thead className="text-muted-foreground">
            <tr><th className="p-2 text-left">Item</th><th className="p-2 text-right">In</th><th className="p-2 text-right">Out (used)</th></tr>
          </thead>
          <tbody>
            {use.map(({ item, added, removed }) => (
              <tr key={item.id} className="border-t border-border">
                <td className="p-2 font-semibold">{item.item_name}</td>
                <td className="p-2 text-right text-primary tabular-nums">{qty(added)} {item.unit}</td>
                <td className="p-2 text-right text-destructive tabular-nums">{qty(removed)} {item.unit}</td>
              </tr>
            ))}
            {use.length === 0 && <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">Nothing came in or went out in {monthName(month)}.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
