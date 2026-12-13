/**
 * Send a checked-out bill to the guest on WhatsApp from the desktop, as the
 * real PDF file (14 Dec 2026: the owner wants the PDF, not a link).
 *
 * A website can't attach a file to a WhatsApp chat, so the desktop:
 * 1. saves the bill PDF in the bills folder,
 * 2. shows it selected in File Explorer,
 * 3. opens the guest's own chat (wa.me) with a short message.
 * The desk drags the PDF from Explorer into the chat and presses Send.
 */
import { generateRecordInvoiceHTML } from '@/utils/pdfUtils';
import { openWhatsApp } from '@/lib/onlineBookings';

interface BillApi {
  pdfGenerate?: (filename: string, html: string) => Promise<boolean>;
  revealPdf?: (filename: string) => Promise<boolean>;
}

export function billPdfName(record: { billNo?: number | string; roomNos?: string[]; guestName?: string; id?: string }): string {
  const guest = String(record.guestName || 'Guest').replace(/[^a-zA-Z0-9]/g, '_');
  const room = (record.roomNos || []).join('-') || 'Room';
  return `Hotel_Mauli_Bill_${record.billNo ?? String(record.id ?? '').slice(-6)}_${room}_${guest}.pdf`;
}

/** Returns true when the PDF is shown in Explorer (the desk drags it into the chat). */
export async function sendBillOnWhatsApp(record: any, hotelName: string): Promise<boolean> {
  const api = (window as unknown as { electronAPI?: BillApi }).electronAPI;
  if (!api?.pdfGenerate) throw new Error('Saving the PDF works only in the desktop app.');
  const name = String(record.guestName || 'Guest').trim().split(/\s+/)[0] || 'Guest';
  const hotel = hotelName.trim() || 'Hotel Mauli Guest House';
  const file = billPdfName(record);
  const ok = await api.pdfGenerate(file, generateRecordInvoiceHTML(record));
  if (ok === false) throw new Error('The bill PDF could not be saved.');
  const shown = (await api.revealPdf?.(file)) ?? false;
  await openWhatsApp(record.mobile, `Namaste ${name}, thank you for staying at ${hotel}. Your bill${record.billNo ? ` no. ${record.billNo}` : ''} is attached.`);
  return shown;
}
