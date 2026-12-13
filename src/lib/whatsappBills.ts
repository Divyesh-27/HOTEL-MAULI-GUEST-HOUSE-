/**
 * Send a checked-out bill to the guest's WhatsApp from the desktop (13 Dec
 * 2026, same as the phone): the PDF goes to the private 'shared-docs' folder,
 * and the guest's chat opens (wa.me) with a 7-day link to it.
 */
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { supabase } from '@/lib/supabaseBridge';
import { generateRecordInvoiceHTML } from '@/utils/pdfUtils';
import { openWhatsApp } from '@/lib/onlineBookings';

async function invoicePdf(record: any): Promise<ArrayBuffer> {
  const div = document.createElement('div');
  div.style.cssText = 'position:absolute;left:-9999px;top:0;width:210mm;background:#ffffff';
  div.innerHTML = generateRecordInvoiceHTML(record);
  document.body.appendChild(div);
  try {
    const canvas = await html2canvas(div, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
    const img = canvas.toDataURL('image/jpeg', 0.92);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const w = pdf.internal.pageSize.getWidth();
    const props = pdf.getImageProperties(img);
    pdf.addImage(img, 'JPEG', 0, 0, w, (props.height * w) / props.width);
    return pdf.output('arraybuffer');
  } finally {
    document.body.removeChild(div);
  }
}

async function shareLink(fileName: string, pdf: ArrayBuffer): Promise<string> {
  if (!supabase) throw new Error('Cloud sign-in is not set up on this computer.');
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const path = `${month}/${crypto.randomUUID()}/${fileName.replace(/[^\w.-]+/g, '_')}`;
  const bucket = supabase.storage.from('shared-docs');
  const up = await bucket.upload(path, new Blob([pdf], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false });
  if (up.error) throw new Error(/fetch|network/i.test(up.error.message) ? 'No internet. Sending the bill needs the internet.' : up.error.message);
  const signed = await bucket.createSignedUrl(path, 7 * 86_400, { download: fileName });
  if (signed.error || !signed.data?.signedUrl) throw new Error(signed.error?.message ?? 'Could not make the link.');
  return signed.data.signedUrl;
}

export async function sendBillOnWhatsApp(record: any, hotelName: string): Promise<void> {
  const name = String(record.guestName || 'Guest').trim().split(/\s+/)[0] || 'Guest';
  const hotel = hotelName.trim() || 'Hotel Mauli Guest House';
  const fileName = `Bill-${record.billNo || String(record.id).slice(-6)}.pdf`;
  const link = await shareLink(fileName, await invoicePdf(record));
  await openWhatsApp(record.mobile, `Namaste ${name}, thank you for staying at ${hotel}. Here is your bill.\n\nBill ${record.billNo ?? ''}: ${link}`);
}
