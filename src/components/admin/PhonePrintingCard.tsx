import { useEffect, useState } from 'react';
import { Printer, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import {
  getPrintLog,
  listPrinters,
  onPrintLog,
  phonePrinterName,
  printsForPhones,
  printTestPage,
  setPhonePrinterName,
  setPrintsForPhones,
} from '@/lib/printJobs';

/** Admin → Settings: this PC prints bills, receipts and salary slips sent from the phones (18 Dec 2026). */
export const PhonePrintingCard = () => {
  const [on, setOn] = useState(printsForPhones);
  const [printer, setPrinter] = useState(phonePrinterName);
  const [printers, setPrinters] = useState<{ name: string; displayName: string; isDefault: boolean }[]>([]);
  const [log, setLog] = useState(getPrintLog);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void listPrinters().then(setPrinters);
    return onPrintLog(() => setLog([...getPrintLog()]));
  }, []);

  const def = printers.find((p) => p.isDefault);

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-primary" /> Print for the phones
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          Tick this on the lodge computer that has the printer. Bills, advance receipts and salary slips sent with "Print at the lodge" on a phone print here by
          themselves. Keep this app open (it can be minimised).
        </p>
      </div>
      <label className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={on}
          onChange={(e) => {
            setPrintsForPhones(e.target.checked);
            setOn(e.target.checked);
            toast.success(e.target.checked ? 'This PC now prints for the phones.' : 'This PC no longer prints for the phones.');
          }}
        />
        <span className="font-semibold text-sm">This PC prints for the phones</span>
      </label>
      {on && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Printer className="w-4 h-4 text-muted-foreground" />
            <select
              value={printer}
              onChange={(e) => {
                setPhonePrinterName(e.target.value);
                setPrinter(e.target.value);
              }}
              className="h-10 min-w-[260px] rounded-md border border-border bg-background px-2 text-sm"
            >
              <option value="">Windows default printer{def ? ` (${def.displayName})` : ''}</option>
              {printers.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.displayName}
                  {p.isDefault ? ' (default)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={testing}
              onClick={async () => {
                setTesting(true);
                const r = await printTestPage();
                setTesting(false);
                if (r.success) toast.success(`Test page sent to ${r.printer}.`);
                else toast.error(r.error || 'Test print failed');
              }}
              className="h-10 px-4 rounded-lg border border-border text-sm font-semibold hover:bg-muted disabled:opacity-50"
            >
              {testing ? 'Printing…' : 'Print a test page'}
            </button>
          </div>
          {log.length > 0 && (
            <ul className="text-xs space-y-1">
              {log.map((l) => (
                <li key={l.at} className={l.ok ? 'text-muted-foreground' : 'text-destructive'}>
                  {new Date(l.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} · {l.title} from {l.from}: {l.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
