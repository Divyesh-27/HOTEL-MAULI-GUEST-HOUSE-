import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDown, ArrowUp, BarChart2, Edit2, FileText, Package, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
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
 * Purchase (20 Dec 2026): Mauli Bhoj's Inventory tab for the lodge — dashboard,
 * items, purchase bills, stock in/out and reports. Shared with the phone.
 */
type Tab = 'dashboard' | 'items' | 'bills' | 'moves' | 'reports';
const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: Activity },
  { id: 'items', label: 'Items', icon: Package },
  { id: 'bills', label: 'Purchases', icon: FileText },
  { id: 'moves', label: 'Stock In / Out', icon: ArrowUp },
  { id: 'reports', label: 'Reports', icon: BarChart2 },
];

const rs = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const monthName = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};
const field = 'w-full min-h-[44px] px-3 rounded-lg bg-secondary border border-border text-foreground';
const label = 'block text-sm font-semibold text-foreground mb-1';
const card = 'bg-card text-card-foreground rounded-xl border border-border shadow-sm';

export default function Purchase() {
  const { items, bills, moves, loading, error, refresh, loadedAt } = usePurchase();
  const [tab, setTab] = useState<Tab>('dashboard');
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const today = toLocalDateString();

  useEffect(() => {
    startPurchaseSync();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const say = (text: string, bad = false) => setNotice({ text, bad });
  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      say(ok);
      return true;
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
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
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Purchase</h2>
          <p className="text-sm text-muted-foreground">
            Stock, purchase bills and stock in / out. Shared with the phone.
            {loadedAt ? ` Updated ${new Date(loadedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-secondary p-1 rounded-xl border border-border flex-wrap gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn('min-h-[40px] flex items-center gap-2 px-3 rounded-lg font-semibold text-sm transition-colors', tab === t.id ? 'bg-primary text-primary-foreground shadow' : 'text-muted-foreground hover:text-foreground')}
              >
                <t.icon className="w-4 h-4" /> {t.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void refresh()} title="Reload from the cloud" className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-border hover:bg-secondary">
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {notice && (
        <p role="status" className={cn('rounded-lg border px-4 py-2 text-sm font-semibold', notice.bad ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-primary/30 bg-primary/10 text-primary')}>
          {notice.text}
        </p>
      )}
      {error && <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">Could not load from the cloud: {error}. Showing the copy saved on this PC.</p>}

      {tab === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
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
                  <div key={item.id} className="flex justify-between items-center bg-destructive/10 p-2 rounded-lg border border-destructive/20 text-sm">
                    <span className="font-semibold text-destructive">{item.item_name} is out of stock</span>
                    <span className="text-muted-foreground">Supplier: {item.supplier || '-'}</span>
                  </div>
                ))}
                {dash.low.map(({ item, current }) => (
                  <div key={item.id} className="flex justify-between items-center bg-amber-500/10 p-2 rounded-lg border border-amber-500/20 text-sm">
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {item.item_name} is low ({qty(current)} {item.unit}, minimum {qty(item.min_quantity)})
                    </span>
                    <span className="text-muted-foreground">Supplier: {item.supplier || '-'}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No stock alerts.</p>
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
    <div className={cn(card, 'p-4')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{l}</p>
      <p className={cn('text-2xl font-bold flex items-center gap-2', cls || 'text-foreground')}>
        {value} {warn && <AlertTriangle className="w-5 h-5" />}
      </p>
    </div>
  );
}

type Run = (fn: () => Promise<void>, ok: string) => Promise<boolean>;

function DeleteButton({ onYes, title }: { onYes: () => void; title: string }) {
  const [ask, setAsk] = useState(false);
  return ask ? (
    <span className="flex items-center gap-1 bg-destructive/15 text-destructive px-2 rounded-lg text-sm font-bold">
      Delete?
      <button type="button" onClick={() => { setAsk(false); onYes(); }} className="min-h-[36px] px-2 hover:underline">Yes</button>
      <button type="button" onClick={() => setAsk(false)} className="min-h-[36px] px-2 text-muted-foreground hover:underline">No</button>
    </span>
  ) : (
    <button type="button" onClick={() => setAsk(true)} title={title} className="min-h-[36px] min-w-[36px] p-1.5 text-destructive hover:bg-destructive/10 rounded-lg">
      <Trash2 className="w-4 h-4" />
    </button>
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
        <h3 className="text-lg font-bold">Items</h3>
        <div className="flex gap-2">
          {items.length > 8 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find item" className={cn(field, 'w-56')} />}
          <button type="button" onClick={() => open()} className="min-h-[44px] bg-primary text-primary-foreground px-4 rounded-lg font-bold flex items-center gap-2">
            <Plus className="w-4 h-4" /> Add item
          </button>
        </div>
      </div>

      {form && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className={cn(card, 'p-5 border-primary/40 relative')}>
          <button type="button" onClick={() => setForm(null)} className="absolute top-3 right-3 p-2 hover:bg-secondary rounded-lg"><X className="w-5 h-5" /></button>
          <h4 className="font-bold text-lg mb-4">{form.id ? 'Edit item' : 'New item'}</h4>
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
          <div className="mt-4 flex justify-end">
            <button type="submit" className="min-h-[44px] bg-primary text-primary-foreground px-6 rounded-lg font-bold flex items-center gap-2"><Save className="w-4 h-4" /> Save item</button>
          </div>
        </form>
      )}

      <div className={cn(card, 'overflow-hidden')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className="p-3 text-left">Item</th>
              <th className="p-3 text-left">Category</th>
              <th className="p-3 text-right">Stock</th>
              <th className="p-3 text-right">Minimum</th>
              <th className="p-3 text-right">Price</th>
              <th className="p-3 text-left">Supplier</th>
              <th className="p-3 text-center w-28">Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => {
              const cur = stock.get(i.id) ?? 0;
              const lv = stockLevel(cur, i.min_quantity);
              return (
                <tr key={i.id} className="border-t border-border hover:bg-secondary/50">
                  <td className="p-3 font-bold">{i.item_name}</td>
                  <td className="p-3">{i.category || '-'}</td>
                  <td className={cn('p-3 text-right font-bold tabular-nums', lv === 'out' ? 'text-destructive' : lv === 'low' ? 'text-amber-500' : 'text-primary')}>
                    {qty(cur)} {i.unit}
                  </td>
                  <td className="p-3 text-right tabular-nums">{qty(i.min_quantity)}</td>
                  <td className="p-3 text-right tabular-nums">{rs(i.purchase_price)}</td>
                  <td className="p-3">{i.supplier || '-'}</td>
                  <td className="p-3">
                    <div className="flex justify-center gap-1">
                      <button type="button" onClick={() => open(i)} title="Edit" className="min-h-[36px] min-w-[36px] p-1.5 text-primary hover:bg-secondary rounded-lg"><Edit2 className="w-4 h-4" /></button>
                      <DeleteButton title="Delete item" onYes={() => void run(() => deleteItem(i.id), 'Item deleted')} />
                    </div>
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No items yet. Add soap, bedsheets, tissues and so on.</td></tr>}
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
        <button type="button" onClick={() => setForm({ ...empty })} className="min-h-[44px] bg-primary text-primary-foreground px-4 rounded-lg font-bold flex items-center gap-2">
          <Plus className="w-4 h-4" /> Add bill
        </button>
      </div>

      {form && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className={cn(card, 'p-5 border-primary/40 relative')}>
          <button type="button" onClick={() => setForm(null)} className="absolute top-3 right-3 p-2 hover:bg-secondary rounded-lg"><X className="w-5 h-5" /></button>
          <h4 className="font-bold text-lg mb-4">{form.id ? 'Edit bill' : 'New purchase bill'}</h4>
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
          <div className="mt-4 flex justify-end">
            <button type="submit" className="min-h-[44px] bg-primary text-primary-foreground px-6 rounded-lg font-bold flex items-center gap-2"><Save className="w-4 h-4" /> Save bill</button>
          </div>
        </form>
      )}

      <div className={cn(card, 'overflow-hidden')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className="p-3 text-left">Date</th>
              <th className="p-3 text-left">Bill no.</th>
              <th className="p-3 text-left">Vendor</th>
              <th className="p-3 text-right">GST</th>
              <th className="p-3 text-right">Total</th>
              <th className="p-3 text-center">Payment</th>
              <th className="p-3 text-left">Notes</th>
              <th className="p-3 text-center w-28">Actions</th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id} className="border-t border-border hover:bg-secondary/50">
                <td className="p-3 tabular-nums">{formatDDMMYYYY(b.bill_date)}</td>
                <td className="p-3 font-semibold">{b.bill_number || '-'}</td>
                <td className="p-3 font-semibold">{b.vendor}</td>
                <td className="p-3 text-right tabular-nums">{b.gst_amount ? rs(b.gst_amount) : '-'}</td>
                <td className="p-3 text-right font-bold tabular-nums">{rs(b.total_amount)}</td>
                <td className="p-3 text-center">
                  <span className={cn('px-2 py-1 rounded-lg text-xs font-bold', b.payment_status === 'Paid' ? 'bg-primary/15 text-primary' : 'bg-destructive/15 text-destructive')}>{b.payment_status}</span>
                </td>
                <td className="p-3 text-muted-foreground">{b.notes || ''}</td>
                <td className="p-3">
                  <div className="flex justify-center gap-1">
                    <button type="button" onClick={() => setForm({ ...b })} title="Edit" className="min-h-[36px] min-w-[36px] p-1.5 text-primary hover:bg-secondary rounded-lg"><Edit2 className="w-4 h-4" /></button>
                    <DeleteButton title="Delete bill" onYes={() => void run(() => deleteBill(b.id), 'Bill deleted')} />
                  </div>
                </td>
              </tr>
            ))}
            {bills.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">No purchase bills yet.</td></tr>}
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

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-bold">Stock in / out</h3>
        <button type="button" disabled={!items.length} onClick={() => setForm({ ...empty })} className="min-h-[44px] bg-primary text-primary-foreground px-4 rounded-lg font-bold flex items-center gap-2 disabled:opacity-50">
          <ArrowUp className="w-4 h-4" /> Add / remove stock
        </button>
      </div>

      {form && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className={cn(card, 'p-5 border-primary/40 relative')}>
          <button type="button" onClick={() => setForm(null)} className="absolute top-3 right-3 p-2 hover:bg-secondary rounded-lg"><X className="w-5 h-5" /></button>
          <h4 className="font-bold text-lg mb-4">Update stock</h4>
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
          <div className="mt-4 flex justify-end">
            <button type="submit" className="min-h-[44px] bg-primary text-primary-foreground px-6 rounded-lg font-bold flex items-center gap-2"><Save className="w-4 h-4" /> Save</button>
          </div>
        </form>
      )}

      <div className={cn(card, 'overflow-hidden')}>
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className="p-3 text-left">Date</th>
              <th className="p-3 text-left">Item</th>
              <th className="p-3 text-center">In / Out</th>
              <th className="p-3 text-left">Reason</th>
              <th className="p-3 text-left">Staff</th>
              <th className="p-3 text-left">Remarks</th>
              <th className="p-3 text-center w-20"></th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id} className="border-t border-border hover:bg-secondary/50">
                <td className="p-3 tabular-nums">{formatDDMMYYYY(m.move_date)}</td>
                <td className="p-3 font-bold">{itemName(m.item_id)?.item_name ?? m.item_name}</td>
                <td className="p-3 text-center font-bold">
                  {m.quantity_added > 0 && <span className="text-primary inline-flex items-center gap-1"><ArrowUp className="w-3 h-3" /> {qty(m.quantity_added)}</span>}
                  {m.quantity_removed > 0 && <span className="text-destructive inline-flex items-center gap-1 ml-2"><ArrowDown className="w-3 h-3" /> {qty(m.quantity_removed)}</span>}
                </td>
                <td className="p-3">{m.reason}</td>
                <td className="p-3">{m.user_name || '-'}</td>
                <td className="p-3 text-muted-foreground italic">{m.remarks}</td>
                <td className="p-3 text-center"><DeleteButton title="Delete entry (stock goes back)" onYes={() => void run(() => deleteMove(m.id), 'Entry deleted')} /></td>
              </tr>
            ))}
            {moves.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No stock in / out yet.</td></tr>}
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
    <div className={cn(card, 'p-4')}>
      <h4 className="font-bold mb-2">{title}</h4>
      <div className="space-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between border-b border-border pb-1">
            <span>{k}</span>
            <span className="font-bold tabular-nums">{v}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="text-muted-foreground">{empty}</p>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-bold">Reports</h3>
      <div className="grid md:grid-cols-3 gap-4">
        <List title="Purchases by month" rows={months.map(([m, v]) => [monthName(m), rs(v)])} empty="No purchase bills yet." />
        <List title="Stock value by category" rows={cats.map(([c, v]) => [c, rs(v)])} empty="No items yet." />
        <List title="Top vendors (total bought)" rows={vendors.map(([n, v]) => [n, rs(v)])} empty="No purchase bills yet." />
      </div>
      <div className={cn(card, 'p-4')}>
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-bold">Items in / out in a month</h4>
          <select value={month} onChange={(e) => setMonth(e.target.value)} className={cn(field, 'w-48 min-h-[36px]')}>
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
