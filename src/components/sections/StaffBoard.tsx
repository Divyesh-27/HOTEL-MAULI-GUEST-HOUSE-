/**
 * Staff screen pieces laid out like Mauli Bhoj's staff page (18 Dec 2026),
 * in Lodge Manager's colours. Salary rules are unchanged: every number comes
 * from salaryCycleUtils (Absent cuts one day's pay, Half Day half a day).
 * Marks: Present, Half day, Absent only (no Unpaid leave or Drunk here).
 */
import { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Edit2, Phone, Plus, Printer, RotateCcw, Search, Trash2, UserCheck, UserX, Undo2 } from 'lucide-react';
import type { AttendanceRecord, Employee, SalaryAdjustment, SalaryAdvance } from '@/types';
import {
  addDays,
  calculateCycleAttendance,
  cycleGrossSalary,
  formatDDMMYYYY,
  normalizeAttendanceStatus,
  PAY_BASIS_DAYS,
  projectDuePayouts,
  type AttendanceMark,
  type SalaryCycle,
} from '@/utils/salaryCycleUtils';
import { cn } from '@/lib/utils';

export const MARKS: { st: AttendanceMark; code: string; word: string; on: string; chip: string }[] = [
  { st: 'Present', code: 'P', word: 'Present', on: 'bg-emerald-600 text-white border-emerald-600', chip: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40' },
  { st: 'Half Day', code: '½', word: 'Half day', on: 'bg-amber-500 text-white border-amber-500', chip: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40' },
  { st: 'Absent', code: 'A', word: 'Absent', on: 'bg-destructive text-destructive-foreground border-destructive', chip: 'bg-destructive/15 text-destructive border-destructive/40' },
];
export const markInfo = (status?: string | null) => {
  const n = normalizeAttendanceStatus(status);
  return n ? MARKS.find((m) => m.st === n) ?? null : null;
};

const rs = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const card = 'bg-card text-card-foreground rounded-xl shadow-sm border border-border';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekdayOf = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).getDay();
};
const short = (d: string) => {
  const [, m, dd] = d.split('-').map(Number);
  return `${dd} ${MONTHS[m - 1].slice(0, 3)}`;
};
export const longDate = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return `${WEEK[weekdayOf(d)]}, ${dd} ${MONTHS[m - 1]} ${y}`;
};

// ---------------------------------------------------------------- today strip

export function TodayStrip(props: {
  todayStr: string;
  present: number;
  half: number;
  absent: number;
  payable: number;
  undoCount: number | null;
  onAllPresent: () => void;
  onUndo: () => void;
}) {
  return (
    <div className={`${card} px-5 py-3 flex flex-wrap items-center justify-between gap-4`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-lg">
        <span className="font-bold">Today, {formatDDMMYYYY(props.todayStr)}</span>
        <span>
          Present <strong className="text-emerald-600 dark:text-emerald-400">{props.present}</strong>
          {props.half > 0 && <span className="text-amber-600 dark:text-amber-400"> + {props.half} half</span>}
        </span>
        <span>
          Absent <strong className="text-destructive">{props.absent}</strong>
        </span>
        {props.payable > 0 && (
          <span>
            Salary to pay <strong className="text-primary">{rs(props.payable)}</strong>
          </span>
        )}
      </div>
      {props.undoCount !== null ? (
        <span className="flex items-center gap-2 bg-foreground text-background px-4 py-1.5 rounded-xl font-bold animate-fade-in">
          {props.undoCount} marked present
          <button type="button" onClick={props.onUndo} className="flex items-center gap-1.5 px-3 bg-background/20 hover:bg-background/30 rounded-lg min-h-[40px]">
            <Undo2 className="w-4 h-4" />
            Undo
          </button>
        </span>
      ) : (
        <button type="button" onClick={props.onAllPresent} className="min-h-[44px] px-5 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors">
          Mark everyone present
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- staff list

export function StaffList(props: {
  employees: Employee[];
  todayMarks: Map<string, string>;
  selectedId: string;
  todayStr: string;
  roleOf: (e: Employee) => string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onQuick: (e: Employee, m: AttendanceMark) => void;
}) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return [...props.employees]
      .filter((e) => !s || e.name.toLowerCase().includes(s) || (e.phone ?? '').includes(s))
      .sort((a, b) => Number(a.status === 'inactive') - Number(b.status === 'inactive') || a.name.localeCompare(b.name));
  }, [props.employees, q]);
  return (
    <div className={`${card} p-4 flex flex-col`}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xl font-bold">Staff</h2>
        <button type="button" onClick={props.onAdd} className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-4 rounded-xl min-h-[40px] flex items-center gap-2 transition-colors">
          <Plus className="w-4 h-4" /> Add
        </button>
      </div>
      {props.employees.length > 6 && (
        <div className="relative mb-3">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find staff" className="w-full pl-9 pr-3 bg-secondary border border-border rounded-xl min-h-[40px] text-sm" />
        </div>
      )}
      <div className="space-y-2">
        {list.length === 0 && <p className="text-sm text-muted-foreground py-6 text-center">No staff yet. Press Add.</p>}
        {list.map((e) => {
          const off = e.status === 'inactive';
          const mark = props.todayMarks.get(e.id);
          const mi = markInfo(mark);
          const notJoined = props.todayStr < e.joiningDate;
          return (
            <div
              key={e.id}
              onClick={() => props.onSelect(e.id)}
              className={cn(
                'p-3 rounded-xl border cursor-pointer transition-colors',
                e.id === props.selectedId ? 'bg-primary/5 border-primary ring-2 ring-primary' : off ? 'border-border opacity-60' : 'border-border hover:bg-secondary/60',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="h-10 w-10 shrink-0 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center">{e.name.slice(0, 1).toUpperCase()}</span>
                  <div className="min-w-0">
                    <div className="font-bold truncate">{e.name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {props.roleOf(e)}
                      {off ? ' · Left' : ''}
                    </div>
                  </div>
                </div>
                {!off && !notJoined && (
                  <span className={cn('px-2 py-0.5 rounded-lg text-xs font-bold border', mi ? mi.chip : 'bg-secondary text-muted-foreground border-border')}>{mi ? mi.word : 'Not marked'}</span>
                )}
              </div>
              {!off && !notJoined && (
                <div className="mt-2 grid grid-cols-3 gap-1.5" onClick={(ev) => ev.stopPropagation()}>
                  {MARKS.map((m) => (
                    <button
                      key={m.st}
                      type="button"
                      title={m.word}
                      aria-label={`${e.name}: ${m.word} today`}
                      onClick={() => props.onQuick(e, m.st)}
                      className={cn('min-h-[40px] rounded-lg text-base font-extrabold border transition-colors', mi?.st === m.st ? m.on : 'bg-background border-border hover:bg-secondary')}
                    >
                      {m.code}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- name strip

const ordinal = (d: number) => `${d}${d % 100 >= 11 && d % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][d % 10] ?? 'th'}`;
/** "23rd to 22nd" for a salary month starting on the 23rd. */
export function salaryMonthSpan(start: string): string {
  const d = Number(start.slice(8, 10));
  return d === 1 ? '1st to month end' : `${ordinal(d)} to ${ordinal(d - 1)}`;
}

export function NameStrip(props: {
  employee: Employee;
  role: string;
  shift: string;
  onEdit: () => void;
  onSetWorking: (working: boolean) => void;
  onDelete: () => Promise<void>;
}) {
  const e = props.employee;
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const off = e.status === 'inactive';
  return (
    <div className={`${card} px-5 py-4 space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <h3 className="text-2xl font-extrabold">{e.name}</h3>
          <span className="text-muted-foreground">
            {props.role}
            {props.shift ? ` · ${props.shift}` : ''}
          </span>
          <span>
            Salary <strong>{rs(e.monthlySalary)}</strong> a month
          </span>
          <span className="text-muted-foreground">
            Salary month: {salaryMonthSpan(e.joiningDate)} (from {formatDDMMYYYY(e.joiningDate)})
            <button type="button" onClick={props.onEdit} className="ml-2 text-primary font-semibold hover:underline">Change start day</button>
          </span>
          {e.phone && (
            <a href={`tel:${e.phone}`} className="inline-flex items-center gap-1 text-primary font-semibold">
              <Phone className="w-4 h-4" />
              {e.phone}
            </a>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={props.onEdit} className="min-h-[40px] px-3 rounded-xl border border-border hover:bg-secondary font-semibold text-sm flex items-center gap-1.5">
            <Edit2 className="w-4 h-4" /> Edit details
          </button>
          <div className="inline-flex rounded-xl p-1 bg-secondary border border-border">
            <button
              type="button"
              onClick={() => off && props.onSetWorking(true)}
              className={cn('px-3 min-h-[34px] rounded-lg text-sm font-bold flex items-center gap-1', !off ? 'bg-emerald-600 text-white shadow-sm' : 'text-muted-foreground')}
            >
              <UserCheck className="w-4 h-4" /> Working
            </button>
            <button
              type="button"
              onClick={() => !off && props.onSetWorking(false)}
              className={cn('px-3 min-h-[34px] rounded-lg text-sm font-bold flex items-center gap-1', off ? 'bg-foreground text-background shadow-sm' : 'text-muted-foreground')}
            >
              <UserX className="w-4 h-4" /> Left
            </button>
          </div>
          {!ask && (
            <button type="button" onClick={() => setAsk(true)} title="Delete staff" aria-label="Delete staff" className="text-muted-foreground hover:text-destructive min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-destructive/10">
              <Trash2 className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>
      {ask && (
        <div className="rounded-xl border border-destructive/50 bg-destructive/10 p-3 flex flex-wrap items-center gap-3 animate-fade-in">
          <span className="font-bold text-destructive flex-1 min-w-[240px]">
            Delete {e.name} and all their attendance, advances and salary records? This can't be undone.
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await props.onDelete();
              } finally {
                setBusy(false);
                setAsk(false);
              }
            }}
            className="bg-destructive text-destructive-foreground px-4 rounded-lg min-h-[40px] font-bold disabled:opacity-50"
          >
            {busy ? 'Deleting…' : 'Yes, delete'}
          </button>
          <button type="button" onClick={() => setAsk(false)} className="bg-secondary px-4 rounded-lg min-h-[40px] font-bold">
            No
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- calendar + day panel

export function StaffCalendar(props: {
  employee: Employee;
  cycles: SalaryCycle[];
  cycleIdx: number;
  setCycleIdx: (i: number) => void;
  attendance: AttendanceRecord[];
  salaryAdvances: SalaryAdvance[];
  todayStr: string;
  selectedDate: string;
  onSelectDate: (d: string) => void;
}) {
  const { employee: e, cycles, cycleIdx, todayStr } = props;
  const [mode, setMode] = useState<'month' | 'salary'>('salary');
  const [month, setMonth] = useState(todayStr.slice(0, 7));
  const cycle = cycles[cycleIdx] ?? null;

  const marks = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of props.attendance) if (a.employeeId === e.id && !a.deleted_at) m.set(a.date, a.status);
    return m;
  }, [props.attendance, e.id]);
  const adv = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of props.salaryAdvances) {
      if (a.employeeId !== e.id || a.deleted_at || a.kind === 'debt' || a.status === 'Voided') continue;
      const d = a.transactionDate || a.date;
      m.set(d, (m.get(d) || 0) + (Number(a.amount) || 0));
    }
    return m;
  }, [props.salaryAdvances, e.id]);

  const days = useMemo(() => {
    if (mode === 'salary' && cycle) {
      const out: string[] = [];
      for (let d = cycle.startDate; d <= cycle.endDate && out.length < 400; d = addDays(d, 1)) out.push(d);
      return out;
    }
    const [y, m] = month.split('-').map(Number);
    const n = new Date(y, m, 0).getDate();
    return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  }, [mode, cycle, month]);

  const step = (dir: 1 | -1) => {
    if (mode === 'salary') props.setCycleIdx(Math.min(cycles.length - 1, Math.max(0, cycleIdx + dir)));
    else {
      const [y, m] = month.split('-').map(Number);
      const d = new Date(y, m - 1 + dir, 1);
      setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
  };
  const title =
    mode === 'salary'
      ? cycle
        ? `${short(cycle.startDate)} – ${short(cycle.endDate)} ${cycle.endDate.slice(0, 4)}`
        : '-'
      : `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

  return (
    <div className={`${card} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl p-1 bg-secondary border border-border">
          {(['salary', 'month'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn('px-4 min-h-[38px] rounded-lg font-bold text-sm transition-colors', mode === m ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground')}
            >
              {m === 'month' ? 'Month' : 'Salary month'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous"
            disabled={mode === 'salary' && cycleIdx <= 0}
            onClick={() => step(-1)}
            className="border border-border hover:bg-secondary disabled:opacity-40 rounded-xl min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center min-w-[210px]">
            <div className="text-lg font-extrabold">{title}</div>
            {mode === 'salary' && cycle && (
              <div
                className={cn(
                  'text-xs font-bold',
                  cycle.status === 'Paid' ? 'text-emerald-600 dark:text-emerald-400' : cycle.status === 'Due' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
                )}
              >
                {cycle.status === 'Paid' ? 'Salary paid' : cycle.status === 'Due' ? 'Salary to pay' : cycle.status === 'Reversed' ? 'Payment reversed' : `Running, pay on ${formatDDMMYYYY(cycle.nextPayoutDate)}`}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="Next"
            disabled={mode === 'salary' && cycleIdx >= cycles.length - 1}
            onClick={() => step(1)}
            className="border border-border hover:bg-secondary disabled:opacity-40 rounded-xl min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              props.onSelectDate(todayStr);
              setMonth(todayStr.slice(0, 7));
              const cur = cycles.findIndex((c) => c.startDate <= todayStr && todayStr <= c.endDate);
              if (cur >= 0) props.setCycleIdx(cur);
            }}
            className="border border-border hover:bg-secondary rounded-xl min-h-[40px] px-3 font-bold text-sm"
          >
            Today
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-bold text-muted-foreground">
        {WEEK.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {days.length > 0 &&
          Array(weekdayOf(days[0]))
            .fill(null)
            .map((_, i) => <div key={`e${i}`} />)}
        {days.map((d, i) => {
          const dayNum = Number(d.slice(8, 10));
          const sel = d === props.selectedDate;
          const isToday = d === todayStr;
          const outside = d > todayStr || d < e.joiningDate;
          const mi = markInfo(marks.get(d));
          const money = adv.get(d) || 0;
          const showMonth = mode === 'salary' && (i === 0 || dayNum === 1);
          return (
            <button
              key={d}
              type="button"
              onClick={() => props.onSelectDate(d)}
              className={cn(
                'min-h-[72px] p-1.5 rounded-xl border text-left flex flex-col transition-colors',
                sel ? 'border-primary ring-2 ring-primary bg-primary/5' : isToday ? 'border-foreground/60 bg-background' : outside ? 'border-border/40 bg-secondary/30 text-muted-foreground' : 'border-border bg-background hover:bg-secondary/60',
              )}
            >
              <div className="flex items-start justify-between w-full">
                <span className="text-base font-bold leading-none">
                  {dayNum}
                  {showMonth && <span className="text-[11px] font-semibold text-muted-foreground"> {MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}</span>}
                </span>
                {mi ? (
                  <span className={cn('w-6 h-6 rounded-md border text-sm font-extrabold flex items-center justify-center', mi.on)}>{mi.code}</span>
                ) : !outside ? (
                  <span className="w-6 h-6 rounded-md text-[10px] text-muted-foreground/60 flex items-center justify-center" title="Not marked: counts as present">
                    ·
                  </span>
                ) : null}
              </div>
              {money > 0 && <div className="mt-auto text-xs font-bold text-destructive leading-tight">Adv {rs(money)}</div>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground pt-1">
        <span>
          <b className="text-emerald-600">P</b> Present
        </span>
        <span>
          <b className="text-amber-600">½</b> Half day (half a day's pay cut)
        </span>
        <span>
          <b className="text-destructive">A</b> Absent (one day's pay cut)
        </span>
        <span>Not marked = present</span>
        <span>
          <b className="text-destructive">Adv</b> advance given
        </span>
      </div>
    </div>
  );
}

export function DayPanel(props: {
  employee: Employee;
  date: string;
  todayStr: string;
  mark: string | null;
  advances: SalaryAdvance[];
  onMark: (m: AttendanceMark | null) => void;
  onAddAdvance: (amount: number, note: string) => void;
  onRemoveAdvance: (a: SalaryAdvance) => void;
}) {
  const { employee: e, date, todayStr } = props;
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const allowed = date >= e.joiningDate && date <= todayStr;
  const reason = date > todayStr ? 'A future day cannot be marked yet.' : date < e.joiningDate ? `Before ${e.name} joined.` : '';
  const mi = markInfo(props.mark);
  return (
    <div className={`${card} p-5 space-y-5 xl:sticky xl:top-3`}>
      <div>
        <h4 className="text-xl font-extrabold">{longDate(date)}</h4>
        {reason && <p className="text-sm font-semibold text-amber-600 mt-1">{reason}</p>}
      </div>
      <div className="space-y-2">
        <div className="text-sm font-bold text-muted-foreground">Attendance</div>
        <div className="grid grid-cols-4 gap-2">
          {MARKS.map((m) => (
            <button
              key={m.st}
              type="button"
              disabled={!allowed}
              onClick={() => props.onMark(m.st)}
              className={cn(
                'min-h-[60px] px-1 rounded-xl border flex flex-col items-center justify-center disabled:opacity-40 transition-colors',
                mi?.st === m.st ? m.on : 'bg-background border-border hover:bg-secondary',
              )}
            >
              <span className="text-2xl font-extrabold leading-none">{m.code}</span>
              <span className="text-[11px] font-semibold leading-tight mt-1">{m.word}</span>
            </button>
          ))}
          <button
            type="button"
            disabled={!allowed || !props.mark}
            onClick={() => props.onMark(null)}
            className="min-h-[60px] px-1 rounded-xl border border-border text-muted-foreground hover:bg-secondary disabled:opacity-40 text-sm font-bold"
          >
            Clear
          </button>
        </div>
        {!props.mark && allowed && <p className="text-xs text-muted-foreground">Not marked: counts as present.</p>}
      </div>

      <div className="space-y-2 pt-4 border-t border-border">
        <div className="text-sm font-bold text-muted-foreground">Advance given this day</div>
        {props.advances.map((a) => {
          const locked = a.status !== 'Open' || (Number(a.deducted_amount) || 0) > 0;
          return (
            <div key={a.id} className="flex items-center justify-between gap-2 bg-secondary/50 border border-border rounded-xl px-3 py-2">
              <span className="text-lg font-bold">
                {rs(a.amount)}
                {a.reason && <span className="text-sm font-normal text-muted-foreground"> {a.reason}</span>}
              </span>
              {locked ? (
                <span className="text-xs font-semibold text-muted-foreground">Cut from salary</span>
              ) : removing === a.id ? (
                <span className="flex items-center gap-2 text-sm font-bold">
                  Remove?
                  <button type="button" onClick={() => props.onRemoveAdvance(a)} className="bg-destructive text-destructive-foreground px-3 rounded-lg min-h-[36px]">
                    Yes
                  </button>
                  <button type="button" onClick={() => setRemoving(null)} className="bg-secondary px-3 rounded-lg min-h-[36px]">
                    No
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => setRemoving(a.id)} aria-label="Remove advance" className="text-muted-foreground hover:text-destructive min-h-[36px] min-w-[36px] flex items-center justify-center">
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          );
        })}
        {!allowed ? (
          <p className="text-sm text-muted-foreground">Pick a day from joining up to today to give an advance.</p>
        ) : (
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              const n = Math.round(Number(amount));
              if (!(n > 0)) return;
              props.onAddAdvance(n, note.trim());
              setAmount('');
              setNote('');
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              inputMode="numeric"
              placeholder="₹ amount"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value.replace(/[^0-9]/g, ''))}
              className="w-28 px-3 border border-border bg-background rounded-xl text-lg font-bold min-h-[44px]"
            />
            <input
              placeholder="Note (cash, PhonePe…)"
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              className="flex-1 min-w-[140px] px-3 border border-border bg-background rounded-xl min-h-[44px]"
            />
            <button type="submit" disabled={!amount} className="min-h-[44px] px-4 rounded-xl font-bold bg-primary text-primary-foreground disabled:opacity-50">
              Save
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- salary register

export interface RegisterRow {
  cycle: SalaryCycle;
  idx: number;
  worked: number;
  absent: number;
  half: number;
  cut: number;
  advances: number;
  amount: number | null;
}

/** One row per salary month, from the same rules as the payout window. */
export function registerRows(
  e: Employee,
  cycles: SalaryCycle[],
  attendance: AttendanceRecord[],
  advances: SalaryAdvance[],
  adjustments: SalaryAdjustment[],
  todayStr: string,
): RegisterRow[] {
  const openAdj = adjustments.filter((a) => a.employeeId === e.id && a.status === 'Open' && !a.deleted_at).reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const due = cycles.filter((c) => c.status === 'Due');
  const proj = projectDuePayouts(e, due, attendance, advances, openAdj, todayStr);
  const byIdx = new Map(proj.cycles.map((c) => [c.cycleIndex, c]));
  return cycles
    .map((c, idx): RegisterRow => {
      const att = calculateCycleAttendance(e, c, attendance, todayStr);
      const p = c.status === 'Paid' ? c.payment : null;
      if (p) {
        return {
          cycle: c,
          idx,
          worked: Math.max(0, c.cycleDays - (att.deductedDays || 0)),
          absent: p.absentDays ?? att.absentDays,
          half: p.halfDays ?? att.halfDays,
          cut: Number(p.attendanceDeduction) || 0,
          advances: Number(p.advance_deducted) || 0,
          amount: Number(p.net_paid) || 0,
        };
      }
      const gross = cycleGrossSalary(e.monthlySalary, c);
      const cut = Math.min(gross, Math.round((Number(e.monthlySalary) || 0) * att.deductedDays * 100 / PAY_BASIS_DAYS) / 100);
      const own = advances.filter((a) => a.employeeId === e.id && !a.deleted_at && a.kind !== 'debt' && a.status !== 'Voided' && (a.transactionDate || a.date) >= c.startDate && (a.transactionDate || a.date) <= c.endDate);
      return {
        cycle: c,
        idx,
        worked: Math.max(0, c.cycleDays - att.deductedDays),
        absent: att.absentDays,
        half: att.halfDays,
        cut,
        advances: own.reduce((s, a) => s + (Number(a.amount) || 0), 0),
        amount: byIdx.get(c.cycleIndex)?.netPayable ?? null,
      };
    })
    .reverse();
}

export function SalaryRegister(props: {
  employee: Employee;
  rows: RegisterRow[];
  canPay: boolean;
  onPay: (idx: number) => void;
  onSlip: (idx: number) => void;
  onReverse: (idx: number) => void;
}) {
  const { employee: e, rows } = props;
  const firstDue = [...rows].reverse().find((r) => r.cycle.status === 'Due');
  const lastPaid = rows.find((r) => r.cycle.status === 'Paid');
  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-extrabold">Salary</h3>
        <span className="text-sm text-muted-foreground">
          {rs(e.monthlySalary)} for 30 days. One absent day = {rs((Number(e.monthlySalary) || 0) / PAY_BASIS_DAYS)}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No salary months yet.</p>
      ) : (
        <div className="overflow-x-auto border border-border rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-secondary text-muted-foreground text-left">
              <tr>
                <th className="p-2.5">Salary month</th>
                <th className="p-2.5">Pay day</th>
                <th className="p-2.5 text-center">Worked</th>
                <th className="p-2.5 text-center">Absent</th>
                <th className="p-2.5 text-center">Half</th>
                <th className="p-2.5 text-right">Absent cut</th>
                <th className="p-2.5 text-right">Advance</th>
                <th className="p-2.5 text-right">Amount</th>
                <th className="p-2.5 text-right"> </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const c = r.cycle;
                const paid = c.status === 'Paid';
                return (
                  <tr key={c.id} className="border-t border-border">
                    <td className="p-2.5 font-semibold whitespace-nowrap">
                      {short(c.startDate)} – {short(c.endDate)} {c.endDate.slice(0, 4)}
                    </td>
                    <td className="p-2.5 whitespace-nowrap">{formatDDMMYYYY(c.nextPayoutDate)}</td>
                    <td className="p-2.5 text-center">{Number.isInteger(r.worked) ? r.worked : r.worked.toFixed(1)}</td>
                    <td className="p-2.5 text-center">{r.absent || ''}</td>
                    <td className="p-2.5 text-center">{r.half || ''}</td>
                    <td className="p-2.5 text-right text-destructive">{r.cut > 0 ? `− ${rs(r.cut)}` : ''}</td>
                    <td className="p-2.5 text-right text-destructive">{r.advances > 0 ? `− ${rs(r.advances)}` : ''}</td>
                    <td className="p-2.5 text-right font-bold whitespace-nowrap">
                      {r.amount !== null ? rs(r.amount) : '-'}
                      <div
                        className={cn(
                          'text-[11px] font-bold',
                          paid ? 'text-emerald-600 dark:text-emerald-400' : c.status === 'Due' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
                        )}
                      >
                        {paid ? `Paid ${formatDDMMYYYY(c.payment?.paid_on)}` : c.status === 'Due' ? 'To pay' : c.status === 'Reversed' ? 'Reversed' : 'Running'}
                      </div>
                    </td>
                    <td className="p-2.5">
                      <div className="flex justify-end gap-1.5">
                        {c.status === 'Due' && props.canPay && firstDue?.cycle.id === c.id && (
                          <button type="button" onClick={() => props.onPay(r.idx)} className="px-3 min-h-[36px] rounded-lg bg-primary text-primary-foreground font-bold whitespace-nowrap">
                            Pay {r.amount !== null ? rs(r.amount) : ''}
                          </button>
                        )}
                        {c.status !== 'Running' && (
                          <button type="button" onClick={() => props.onSlip(r.idx)} className="px-3 min-h-[36px] rounded-lg border border-border hover:bg-secondary font-semibold flex items-center gap-1">
                            <Printer className="w-4 h-4" /> Slip
                          </button>
                        )}
                        {paid && lastPaid?.cycle.id === c.id && (
                          <button type="button" onClick={() => props.onReverse(r.idx)} title="Undo this payment" className="px-2 min-h-[36px] rounded-lg border border-border hover:bg-destructive/10 text-destructive">
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.some((r) => r.cycle.status === 'Due') && <p className="text-xs text-muted-foreground">Salary months are paid in order, oldest first.</p>}
    </div>
  );
}

export const CalendarIcon = CalendarDays;
