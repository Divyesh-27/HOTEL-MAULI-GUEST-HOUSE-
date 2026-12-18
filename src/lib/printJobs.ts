/**
 * Printing for the phones (18 Dec 2026), like Mauli Bhoj.
 *
 * A phone uploads a PDF (bill, advance receipt, salary slip) to the private
 * 'shared-docs' folder and adds a print_jobs row. The PC marked "prints for
 * the phones" claims the job (so two PCs never print it twice), prints it on
 * its printer with no dialog, deletes the PDF and writes back "printed" or
 * the reason it failed. Jobs older than 6 hours are never printed.
 */
import * as pdfjs from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { supabase } from '@/lib/supabaseBridge';
import { getDesktopDeviceId } from '@/lib/deviceId';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const ENABLED_KEY = 'prints_for_phones';
const PRINTER_KEY = 'phone_print_printer';
const HANDLED_KEY = 'print_jobs_handled';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const BUCKET = 'shared-docs';

export interface PrintJobRow {
  id: string;
  kind: 'bill' | 'advance' | 'salary_slip' | 'other';
  title: string;
  pdf_path: string;
  copies: number;
  requested_by: string | null;
  status: 'waiting' | 'printing' | 'printed' | 'failed' | 'cancelled';
  error: string | null;
  created_at: string;
}

interface PrintApi {
  printList?: () => Promise<{ name: string; displayName: string; isDefault: boolean }[]>;
  printSilent?: (args: { html: string; printerName?: string; copies?: number }) => Promise<{ success: boolean; error?: string; printer?: string }>;
}
const api = () => (window as unknown as { electronAPI?: PrintApi }).electronAPI;

export const printsForPhones = () => localStorage.getItem(ENABLED_KEY) === '1';
export const phonePrinterName = () => localStorage.getItem(PRINTER_KEY) || '';
export function setPhonePrinterName(name: string) {
  if (name) localStorage.setItem(PRINTER_KEY, name);
  else localStorage.removeItem(PRINTER_KEY);
}
export function setPrintsForPhones(on: boolean) {
  if (on) localStorage.setItem(ENABLED_KEY, '1');
  else localStorage.removeItem(ENABLED_KEY);
  if (on) startPhonePrinting();
  else stopPhonePrinting();
}

export const listPrinters = async () => (await api()?.printList?.()) ?? [];

// ---- recent activity, for the settings card ----
export interface PrintLogLine {
  at: string;
  title: string;
  from: string;
  ok: boolean;
  text: string;
}
let log: PrintLogLine[] = [];
const logListeners = new Set<() => void>();
const addLog = (l: PrintLogLine) => {
  log = [l, ...log].slice(0, 8);
  logListeners.forEach((f) => f());
};
export const getPrintLog = () => log;
export const onPrintLog = (f: () => void) => {
  logListeners.add(f);
  return () => {
    logListeners.delete(f);
  };
};

const handled = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(HANDLED_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const remember = (id: string) => {
  const s = handled();
  s.add(id);
  localStorage.setItem(HANDLED_KEY, JSON.stringify([...s].slice(-300)));
};

/** Every page of a PDF as an image, laid out on A4 inside the printer's margins (nothing cut at the sides). */
export async function pdfToPrintHtml(data: ArrayBuffer): Promise<string> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 2.5 }); // ~180 dpi on A4: sharp text, small enough for an old printer
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    pages.push(canvas.toDataURL('image/jpeg', 0.92));
    canvas.width = canvas.height = 0;
  }
  await doc.destroy();
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 5mm; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .pg { page-break-after: always; break-after: page; display: flex; justify-content: center; }
    .pg:last-child { page-break-after: auto; break-after: auto; }
    img { max-width: 100%; max-height: 286mm; width: auto; height: auto; display: block; }
  </style></head><body>${pages.map((src) => `<div class="pg"><img src="${src}"></div>`).join('')}</body></html>`;
}

const update = async (id: string, patch: Record<string, unknown>) => {
  if (!supabase) return;
  await supabase.from('print_jobs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
};

async function printOne(job: PrintJobRow): Promise<void> {
  if (!supabase || !printsForPhones()) return;
  const seen = handled();
  if (seen.has(job.id) || job.status !== 'waiting') return;
  if (Date.now() - Date.parse(job.created_at) > MAX_AGE_MS) return;
  // Claim it: only one PC ever prints a job.
  const claim = await supabase
    .from('print_jobs')
    .update({ status: 'printing', printed_by: getDesktopDeviceId(), updated_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('status', 'waiting')
    .select('id');
  if (claim.error || !claim.data?.length) return;
  remember(job.id); // never twice, even if the app closes mid-print
  const from = job.requested_by || 'a phone';
  try {
    const dl = await supabase.storage.from(BUCKET).download(job.pdf_path);
    if (dl.error || !dl.data) throw new Error('The PDF could not be downloaded');
    const html = await pdfToPrintHtml(await dl.data.arrayBuffer());
    const res = await api()?.printSilent?.({ html, printerName: phonePrinterName() || undefined, copies: job.copies || 1 });
    if (!res) throw new Error('Printing works only in the desktop app');
    if (!res.success) throw new Error(res.error || 'Print failed');
    await update(job.id, { status: 'printed', printer: res.printer ?? null, printed_at: new Date().toISOString(), error: null });
    addLog({ at: new Date().toISOString(), title: job.title, from, ok: true, text: `Printed on ${res.printer ?? 'the printer'}` });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await update(job.id, { status: 'failed', error: msg });
    addLog({ at: new Date().toISOString(), title: job.title, from, ok: false, text: msg });
  } finally {
    void supabase.storage.from(BUCKET).remove([job.pdf_path]);
  }
}

let queue = Promise.resolve();
const enqueue = (job: PrintJobRow) => {
  queue = queue.then(() => printOne(job)).catch(() => undefined);
};

let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function catchUp() {
  if (!supabase || !printsForPhones()) return;
  const since = new Date(Date.now() - MAX_AGE_MS).toISOString();
  const { data } = await supabase.from('print_jobs').select('*').eq('status', 'waiting').gte('created_at', since).order('created_at');
  for (const j of (data ?? []) as PrintJobRow[]) enqueue(j);
}

/** Starts listening for phone print jobs when this PC is marked as the printer PC. */
export function startPhonePrinting(): void {
  if (!supabase || !printsForPhones() || channel) return;
  channel = supabase
    .channel('print-jobs')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'print_jobs' }, (p) => enqueue(p.new as PrintJobRow))
    .subscribe();
  void catchUp();
  // A missed message (sleep, network blip) is picked up within a minute.
  timer = setInterval(() => void catchUp(), 60_000);
}

export function stopPhonePrinting(): void {
  if (channel && supabase) void supabase.removeChannel(channel);
  channel = null;
  if (timer) clearInterval(timer);
  timer = null;
}

/** A one-page test print, to check the printer from the settings card. */
export async function printTestPage(): Promise<{ success: boolean; error?: string; printer?: string }> {
  const html = `<!DOCTYPE html><html><head><style>@page{size:A4;margin:15mm}body{font-family:Arial;}</style></head><body>
    <h1 style="font-size:28pt">Lodge Manager test print</h1><p style="font-size:16pt">If you can read this, the phones can print here.</p>
    <div style="border:2px solid #000;height:20mm;margin-top:10mm"></div><p>The box above should not be cut on any side.</p></body></html>`;
  return (await api()?.printSilent?.({ html, printerName: phonePrinterName() || undefined })) ?? { success: false, error: 'Printing works only in the desktop app' };
}
