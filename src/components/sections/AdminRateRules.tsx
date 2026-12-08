import { FormEvent, useState } from 'react';
import { CalendarRange, Plus, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import { generateUUID } from '@/lib/uuid';
import { DEFAULT_RATE_MODES, NORMAL_RATE_MODE_ID } from '@/utils/rateModeUtils';

const WEEKEND_ID = 'weekend';
/** "2026-12-20" -> "20-12-2026". */
const ddmmyyyy = (day?: string) => (day ? day.split('-').reverse().join('-') : '-');
const inputCls = 'px-3 py-2 rounded-md bg-background border border-border text-sm';

/**
 * Admin → Season Rates → Automatic prices by date.
 * Weekend: Saturday and Sunday nights use a chosen season's rates.
 * Rate periods: nights between two dates use a chosen season's rates.
 * A rate period beats the weekend. Applies to new bookings made in the
 * season in use; existing bookings keep their prices.
 */
export const AdminRateRules = () => {
  const { rateModes, rateRules, saveRateRule, deleteRateRule } = useStore(useShallow(s => ({
    rateModes: s.rateModes,
    rateRules: s.rateRules,
    saveRateRule: s.saveRateRule,
    deleteRateRule: s.deleteRateRule,
  })));
  const modes = rateModes && rateModes.length ? rateModes : DEFAULT_RATE_MODES;
  const seasonName = (id: string) => modes.find(m => m.id === id)?.name ?? 'Deleted season';
  const weekend = (rateRules || []).find(r => r.kind === 'weekend');
  const periods = (rateRules || []).filter(r => r.kind === 'period').sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
  const otherModes = modes.filter(m => m.id !== NORMAL_RATE_MODE_ID);

  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [modeId, setModeId] = useState(otherModes[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);

  const setWeekend = (on: boolean, id = weekend?.modeId ?? otherModes[0]?.id) => {
    if (!id) {
      setError('Add a season (for example "Weekend") with its rates first.');
      return;
    }
    saveRateRule({ id: WEEKEND_ID, kind: 'weekend', name: 'Weekend', modeId: id, isActive: on });
  };

  const addPeriod = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!modeId) return setError('Add a season with its rates first.');
    const result = saveRateRule({ id: `period-${generateUUID()}`, kind: 'period', name: name.trim() || undefined, modeId, startDate: from, endDate: to, isActive: true });
    if (!result.success) return setError(result.error || 'Could not add the period.');
    setName('');
    setFrom('');
    setTo('');
  };

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-5">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <CalendarRange className="w-5 h-5 text-primary" /> Automatic prices by date
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          New bookings in the season in use are charged these seasons' rates on matching nights. A rate period beats the weekend. Bookings already made keep their prices.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4">
        <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
          <input type="checkbox" checked={!!weekend?.isActive} onChange={e => setWeekend(e.target.checked)} />
          Weekend prices (Saturday and Sunday nights)
        </label>
        <div className="flex-1" />
        <span className="text-sm text-muted-foreground">Use season</span>
        <select
          className={inputCls}
          value={weekend?.modeId ?? ''}
          disabled={!weekend?.isActive}
          onChange={e => setWeekend(true, e.target.value)}
        >
          {!weekend && <option value="">Choose…</option>}
          {otherModes.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-bold text-foreground">Rate periods</h4>
        {periods.length === 0 && <p className="text-sm text-muted-foreground">No rate periods yet.</p>}
        {periods.map(p => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border px-4 py-2 text-sm">
            <span className="font-semibold">{p.name || seasonName(p.modeId)}</span>
            <span className="text-muted-foreground">
              {ddmmyyyy(p.startDate)} to {ddmmyyyy(p.endDate)} (nights) · {seasonName(p.modeId)}
            </span>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => window.confirm('Delete this rate period? Bookings already made keep their prices.') && deleteRateRule(p.id)}
              className="p-1.5 rounded hover:bg-destructive/10 text-destructive"
              aria-label="Delete rate period"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}

        <form onSubmit={addPeriod} className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr_1fr_1fr_auto] gap-3 items-end">
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Name (optional)</label>
            <input className={`${inputCls} w-full`} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Diwali week" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">First night</label>
            <input type="date" className={`${inputCls} w-full`} value={from} onChange={e => setFrom(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Last night</label>
            <input type="date" className={`${inputCls} w-full`} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Season</label>
            <select className={`${inputCls} w-full`} value={modeId} onChange={e => setModeId(e.target.value)} required>
              {otherModes.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <button type="submit" className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-bold hover:bg-primary/90">
            <Plus className="w-4 h-4" /> Add period
          </button>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
};
