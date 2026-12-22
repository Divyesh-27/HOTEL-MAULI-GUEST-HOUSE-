import { useState } from 'react';
import { MonitorUp } from 'lucide-react';

type Result = { success: boolean; missing?: boolean; error?: string };
const api = () => (window as any).electronAPI as { openQuickAssist?: (action?: 'install') => Promise<Result> } | undefined;

/** Opens Windows Quick Assist, so someone far away can see this PC and help. */
export function QuickAssistCard() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  const open = async (action?: 'install') => {
    setBusy(true);
    try {
      setResult((await api()?.openQuickAssist?.(action)) ?? { success: false, error: 'This works only in the installed desktop app.' });
    } catch (e) {
      setResult({ success: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-bold text-lg text-foreground flex items-center gap-2">
            <MonitorUp className="w-5 h-5 text-primary" /> Remote help
          </h3>
          <p className="text-sm text-muted-foreground mt-1">
            Opens Windows Quick Assist. Type in the code the helper gives you. Share this screen only with someone you know.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void open()}
          disabled={busy}
          className="min-h-[44px] shrink-0 bg-primary text-primary-foreground px-5 rounded-lg font-bold flex items-center gap-2 hover:bg-primary/90 disabled:opacity-50"
        >
          <MonitorUp className="w-4 h-4" /> Open Quick Assist
        </button>
      </div>
      {result && !result.success && (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
          <span>{result.error}</span>
          {result.missing && (
            <button type="button" onClick={() => void open('install')} className="min-h-[36px] font-bold text-primary hover:underline">
              Get it from the Microsoft Store
            </button>
          )}
        </div>
      )}
    </div>
  );
}
