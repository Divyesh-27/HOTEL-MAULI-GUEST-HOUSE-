/**
 * The short salary slip (18 Dec 2026): what a worker needs to see, in big
 * clear text, on half an A4 sheet with safe printer margins. The detailed
 * slip (salarySlipUtils) is unchanged and still used for records.
 */
import type { SalarySlipData } from './salarySlipUtils';

export interface SimpleSlip {
  lodgeName: string;
  slipNo: string;
  name: string;
  role: string;
  from: string; // DD-MM-YYYY
  to: string; // DD-MM-YYYY
  totalDays: number;
  daysWorked: number;
  absentDays: number;
  monthlySalary: number;
  absentCut: number;
  advance: number;
  final: number;
  paidBy: 'Cash' | 'Online' | '';
  paidOn: string; // DD-MM-YYYY or ''
  isPaid: boolean;
}

/** "Cash" for a cash payment note, "Online" for anything else that was written. */
export function paidByOf(ref?: string | null): SimpleSlip['paidBy'] {
  const r = (ref ?? '').trim();
  if (!r || r === '-') return '';
  return /cash/i.test(r) ? 'Cash' : 'Online';
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function simpleSlipFrom(d: SalarySlipData): SimpleSlip {
  const absentDays = round1((d.absentDays || 0) + (d.halfDays || 0) * 0.5 + (d.unpaidLeaveDays || 0));
  const advance = Math.max(0, (d.totalAdvanceDeducted || 0) + (d.totalBorrowDeducted || 0) + (d.debtInTotal || 0));
  return {
    lodgeName: d.lodgeName,
    slipNo: d.slipNumber,
    name: d.employeeName,
    role: d.roleName && d.roleName !== '-' ? d.roleName : '',
    from: d.cycleStartFormatted,
    to: d.cycleEndFormatted,
    totalDays: d.cycleDays,
    daysWorked: round1(Math.max(0, (d.cycleDays || 0) - absentDays)),
    absentDays,
    monthlySalary: d.salaryUsed || d.grossSalary,
    absentCut: d.attendanceDeduction || 0,
    advance,
    final: d.isPaid ? d.netPaid : Math.max(0, d.payable),
    paidBy: d.isPaid ? paidByOf(d.paymentRef) : '',
    paidOn: d.isPaid && d.paidOn && d.paidOn !== '-' ? d.paidOn : '',
    isPaid: d.isPaid,
  };
}

const rs = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const days = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} day${n === 1 ? '' : 's'}`;

/**
 * Half-A4 slip. Its own @page margin keeps every edge inside what an old
 * inkjet/laser can print, so nothing is cut on the sides.
 */
export function simpleSlipHtml(s: SimpleSlip): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr${strong ? ' class="strong"' : ''}><td>${label}</td><td class="v">${value}</td></tr>`;
  return `
<style>
  @page { size: A4; margin: 12mm 14mm; }
  .slip, .slip * { box-sizing: border-box; color: #000; font-family: Arial, Helvetica, sans-serif; }
  .slip { width: 100%; max-width: 182mm; margin: 0 auto; border: 2px solid #000; padding: 6mm 7mm; page-break-inside: avoid; }
  .slip h1 { margin: 0; font-size: 22pt; text-align: center; }
  .slip .sub { text-align: center; font-size: 13pt; margin: 1mm 0 4mm; }
  .slip .who { display: flex; justify-content: space-between; font-size: 15pt; font-weight: bold; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 2mm 0; margin-bottom: 3mm; }
  .slip table { width: 100%; border-collapse: collapse; font-size: 15pt; }
  .slip td { padding: 1.6mm 0; border-bottom: 1px dashed #777; }
  .slip td.v { text-align: right; font-weight: bold; white-space: nowrap; }
  .slip tr.minus td.v { }
  .slip tr.strong td { font-size: 19pt; font-weight: bold; border-top: 2px solid #000; border-bottom: none; padding-top: 3mm; }
  .slip .foot { display: flex; justify-content: space-between; font-size: 12pt; margin-top: 9mm; }
  .slip .sign { border-top: 1px solid #000; padding-top: 1mm; min-width: 45mm; text-align: center; }
  @media screen { .slip { margin-top: 6mm; } }
</style>
<div class="slip">
  <h1>${esc(s.lodgeName || 'Hotel Mauli Guest House')}</h1>
  <div class="sub">Salary Slip${s.slipNo && s.slipNo !== 'DRAFT' ? ` · No. ${esc(s.slipNo)}` : ''}${s.isPaid ? '' : ' · NOT PAID YET'}</div>
  <div class="who"><span>${esc(s.name)}${s.role ? ` (${esc(s.role)})` : ''}</span><span>${esc(s.from)} to ${esc(s.to)}</span></div>
  <table>
    ${row('Days worked', `${days(s.daysWorked)} of ${s.totalDays}`)}
    ${row('Monthly salary', rs(s.monthlySalary))}
    ${row(`Absent days (${days(s.absentDays)})`, s.absentCut > 0 ? `− ${rs(s.absentCut)}` : rs(0))}
    ${row('Advance taken', s.advance > 0 ? `− ${rs(s.advance)}` : rs(0))}
    ${row(s.isPaid ? 'Amount given' : 'Amount to give', rs(s.final), true)}
  </table>
  <div class="foot">
    <span>${s.isPaid ? `Paid${s.paidBy ? ` in <b>${s.paidBy}</b>` : ''}${s.paidOn ? ` on ${esc(s.paidOn)}` : ''}` : ''}</span>
    <span class="sign">Signature</span>
  </div>
</div>`;
}
