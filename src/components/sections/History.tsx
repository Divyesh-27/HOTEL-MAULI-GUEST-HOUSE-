import { useState } from 'react';
import { useStore } from '@/store/useStore';
import { HistoryRecord } from '@/types';
import { Search, Trash2, Eye, Printer, FileText, Edit2, Download, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';
import { sendBillOnWhatsApp } from '@/lib/whatsappBills';
import GuestDetailsModal from '@/components/modals/GuestDetailsModal';
import BillingModal from './BillingModal'; // Reuse BillingModal for re-printing
import InvoicePreviewModal from '@/components/modals/InvoicePreviewModal';
import ConfirmModal from '@/components/modals/ConfirmModal';
import { downloadInvoicePDF, generateRecordInvoiceHTML, viewInvoicePDF } from '@/utils/pdfUtils';
import { formatDisplayDateTime } from '@/utils/dateUtils';

import { useShallow } from 'zustand/react/shallow';

const History = () => {
  const { history, removeHistory, updateHistory, cancelledBookings, deletedHistory, restoreCancelledBooking, restoreDeletedHistory } = useStore(useShallow(state => ({
    history: state.history,
    removeHistory: state.removeHistory,
    updateHistory: state.updateHistory,
    cancelledBookings: state.cancelledBookings || [],
    deletedHistory: state.deletedHistory || [],
    restoreCancelledBooking: state.restoreCancelledBooking,
    restoreDeletedHistory: state.restoreDeletedHistory,
  })));
  const [view, setView] = useState<'history' | 'cancelled' | 'deleted'>('history');
  const [searchTerm, setSearchTerm] = useState('');
  const [viewDetails, setViewDetails] = useState<HistoryRecord | null>(null);
  const [editDetails, setEditDetails] = useState<HistoryRecord | null>(null);
  const [reprintBooking, setReprintBooking] = useState<HistoryRecord | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<HistoryRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredHistory = history
    .filter(record => {
      const term = searchTerm.trim().toLowerCase();
      if (!term) return true;
      return (
        (record.guestName || '').toLowerCase().includes(term) ||
        (record.mobile || '').includes(term) ||
        (record.roomNos || []).some(r => r.toLowerCase().includes(term)) ||
        String(record.billNo ?? '') === term
      );
    })
    .sort((a, b) => (Date.parse(b.checkoutDate) || 0) - (Date.parse(a.checkoutDate) || 0));

  const billAmount = (r: HistoryRecord) => r.finalAmount || r.grand_total_with_gst || r.totalPaid || 0;

  const handleDelete = (id: string) => {
    setConfirmDeleteId(id);
  };

  // --- HANDLE UPDATE FROM MODAL ---
  const handleUpdate = (updatedData: any) => {
    if (updateHistory) {
      updateHistory(updatedData);
      if (viewDetails) setViewDetails(updatedData); // Refresh local view
      if (editDetails) setEditDetails(updatedData);
    }
  };

  const handleDownloadDirectPDF = async (record: HistoryRecord) => {
    const tempDiv = document.createElement('div');
    tempDiv.id = `temp-pdf-${record.id}`;
    tempDiv.style.position = 'absolute';
    tempDiv.style.left = '-9999px';
    tempDiv.style.top = '0';
    tempDiv.style.width = '210mm';
    tempDiv.style.background = '#ffffff';
    tempDiv.innerHTML = generateRecordInvoiceHTML(record);
    document.body.appendChild(tempDiv);
    await downloadInvoicePDF(tempDiv, `Invoice_${record.billNo || record.id?.slice(-6) || 'Bill'}`);
    document.body.removeChild(tempDiv);
  };

  return (
    <div className="animate-fade-in space-y-6">
      
      {/* Search Bar */}
      <div className="flex items-center space-x-2 bg-card p-4 rounded-xl shadow-sm border border-border">
        <Search className="text-muted-foreground w-5 h-5" />
        <input
          type="text"
          placeholder="Search History by Name, Mobile, Room or Bill No..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="flex-1 bg-transparent border-none focus:outline-none text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* Checked out / Cancelled / Deleted (13 Dec 2026, like the phone) */}
      <div className="flex gap-2">
        {([
          ['history', `Checked out (${history.length})`],
          ['cancelled', `Cancelled (${cancelledBookings.length})`],
          ['deleted', `Deleted, 30 days (${deletedHistory.length})`],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold border ${view === id ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view !== 'history' && (
        <BinTable
          kind={view}
          rows={(view === 'cancelled' ? cancelledBookings : deletedHistory)
            .filter((r) => {
              const term = searchTerm.trim().toLowerCase();
              return !term || (r.guestName || '').toLowerCase().includes(term) || (r.mobile || '').includes(term) || (r.roomNos || []).some((x) => x.toLowerCase().includes(term));
            })}
          onRestore={(id) => {
            if (view === 'cancelled') {
              const res = restoreCancelledBooking(id);
              if (!res.success) alert(res.error);
            } else {
              restoreDeletedHistory(id);
            }
          }}
        />
      )}

      {/* History Table */}
      <div className={`bg-card rounded-xl shadow-sm border border-border overflow-hidden ${view === 'history' ? '' : 'hidden'}`}>
        <div className="p-6 border-b border-border bg-secondary/50 flex justify-between items-center">
          <h3 className="font-bold text-lg text-foreground">Stay History</h3>
          <span className="text-xs font-bold text-muted-foreground bg-background px-3 py-1 rounded-full border">
            Total Records: {history.length}
          </span>
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-secondary text-muted-foreground text-xs uppercase font-bold border-b border-border">
              <tr>
                <th className="px-4 py-4">Stay</th>
                <th className="px-4 py-4">Guest Name</th>
                <th className="px-4 py-4">Room(s)</th>
                <th className="px-4 py-4">Bill</th>
                <th className="px-4 py-4">Paid</th>
                <th className="px-4 py-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm font-medium">
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-muted-foreground">
                    {searchTerm ? 'No records found.' : 'No history available.'}
                  </td>
                </tr>
              ) : (
                filteredHistory.map((record) => (
                  <tr key={record.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="px-4 py-4 text-xs whitespace-nowrap">
                      <span className="text-muted-foreground">In </span>{formatDisplayDateTime(record.checkIn)}
                      <br/>
                      <span className="text-muted-foreground">Out </span>{formatDisplayDateTime(record.checkoutDate)}
                      {record.days ? <span className="text-muted-foreground"> · {record.days} day{record.days > 1 ? 's' : ''}</span> : null}
                    </td>
                    <td className="px-4 py-4">
                      {record.guestName?.trim() || (record as any).guest?.trim() || (
                        <span className="text-destructive font-bold italic" title="Guest name missing — click Edit to restore">
                          [Blank Guest Name — Needs Restoration]
                        </span>
                      )}
                      <br/>
                      <span className="text-xs text-muted-foreground">{record.mobile}</span>
                    </td>
                    <td className="px-4 py-4">{(record.roomNos || []).join(', ')}</td>
                    <td className="px-4 py-4 font-mono whitespace-nowrap">
                      ₹{billAmount(record)}
                      {record.billNo ? <><br/><span className="text-xs text-muted-foreground font-sans">Bill #{record.billNo}</span></> : null}
                    </td>
                    <td className="px-4 py-4 font-mono text-status-available whitespace-nowrap">₹{record.totalPaid ?? 0}</td>
                    <td className="px-4 py-4">
                      <div className="flex justify-center items-center gap-1.5 flex-wrap">
                        <button 
                          onClick={() => setViewDetails(record)}
                          className="p-1.5 hover:bg-blue-100 text-blue-600 dark:text-blue-400 dark:hover:bg-blue-500/20 rounded transition-colors"
                          title="View Details"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        
                        <button 
                          onClick={() => setEditDetails(record)}
                          className="p-1.5 hover:bg-amber-100 text-amber-600 dark:text-amber-400 dark:hover:bg-amber-500/20 rounded transition-colors"
                          title="Edit Record"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        
                        <button 
                          onClick={() => setReprintBooking(record)}
                          className="p-1.5 hover:bg-green-100 text-green-600 dark:text-green-400 dark:hover:bg-green-500/20 rounded transition-colors"
                          title="Reprint Bill"
                        >
                          <Printer className="w-4 h-4" />
                        </button>

                        <button 
                          onClick={() => setPreviewInvoice(record)}
                          className="p-1.5 hover:bg-purple-100 text-purple-600 dark:text-purple-400 dark:hover:bg-purple-500/20 rounded transition-colors"
                          title="View PDF / Invoice Preview"
                        >
                          <FileText className="w-4 h-4" />
                        </button>

                        <button 
                          onClick={() => viewInvoicePDF(record)}
                          className="px-2 py-1 bg-secondary text-secondary-foreground border border-border rounded text-xs font-bold hover:bg-secondary/80 transition-colors"
                          title="Open PDF"
                        >
                          PDF
                        </button>

                        <button
                          onClick={async () => {
                            try {
                              const shown = await sendBillOnWhatsApp(record, useStore.getState().invoiceSettings?.hotel_name || '');
                              toast.success(shown ? "Guest's chat is open and the bill PDF is shown in the folder. Drag the PDF into the chat and press Send." : "Guest's chat is open. The bill PDF is saved in the bills folder: attach it and press Send.", { duration: 8000 });
                            } catch (e) {
                              toast.error((e as Error).message);
                            }
                          }}
                          className="p-2 rounded-lg hover:bg-green-500/10 text-green-600 transition-colors"
                          title="Send bill on WhatsApp"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                        <button 
                          onClick={() => handleDelete(record.id)}
                          className="p-1.5 hover:bg-red-100 text-red-500 dark:text-red-400 dark:hover:bg-red-500/20 rounded transition-colors"
                          title="Delete Record"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Details Modal (View Mode) */}
      {viewDetails && (
        <GuestDetailsModal 
          key={`view-${viewDetails.id}`}
          data={viewDetails} 
          onClose={() => setViewDetails(null)} 
          onUpdate={handleUpdate}
          initialEditMode={false}
        />
      )}

      {/* Details Modal (Edit Mode) */}
      {editDetails && (
        <GuestDetailsModal 
          key={`edit-${editDetails.id}`}
          data={editDetails} 
          onClose={() => setEditDetails(null)} 
          onUpdate={handleUpdate}
          initialEditMode={true}
        />
      )}

      {/* Reuse Billing Modal for Re-Printing */}
      {reprintBooking && (
        <BillingModal 
          booking={reprintBooking} 
          mode="reprint"
          onClose={() => setReprintBooking(null)} 
        />
      )}

      {/* Invoice Preview Modal */}
      {previewInvoice && (
        <InvoicePreviewModal 
          record={previewInvoice} 
          onClose={() => setPreviewInvoice(null)} 
        />
      )}

      {/* Confirm Delete Modal */}
      <ConfirmModal
        isOpen={confirmDeleteId !== null}
        title="Delete this bill?"
        message="It moves to the Deleted tab on every device and can be restored for 30 days. After that it is removed for good."
        variant="danger"
        confirmText="Move to Deleted"
        onConfirm={() => {
          if (confirmDeleteId !== null) {
            removeHistory(confirmDeleteId);
            setConfirmDeleteId(null);
          }
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};

export default History;

/** Cancelled bookings and the 30-day Deleted bin, each with Restore. */
function BinTable({ kind, rows, onRestore }: { kind: 'cancelled' | 'deleted'; rows: any[]; onRestore: (id: string) => void }) {
  return (
    <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
      <div className="p-6 border-b border-border bg-secondary/50">
        <h3 className="font-bold text-lg text-foreground">{kind === 'cancelled' ? 'Cancelled bookings' : 'Deleted bills'}</h3>
        <p className="text-sm text-muted-foreground">
          {kind === 'cancelled'
            ? 'Reservations cancelled on any device, or never checked in within 7 days. Restore puts them back as reservations.'
            : 'Bills deleted on any device. Restore puts them back in History; after 30 days they are removed for good.'}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-secondary text-muted-foreground text-xs uppercase font-bold border-b border-border">
            <tr>
              <th className="px-4 py-3">Guest</th>
              <th className="px-4 py-3">Room(s)</th>
              <th className="px-4 py-3">Check-in</th>
              <th className="px-4 py-3">{kind === 'cancelled' ? 'Cancelled' : 'Deleted'}</th>
              <th className="px-4 py-3">{kind === 'cancelled' ? 'Reason' : 'Bill'}</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Nothing here.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border hover:bg-muted/40">
                <td className="px-4 py-3">
                  <div className="font-semibold">{r.guestName || 'Guest'}</div>
                  <div className="text-xs text-muted-foreground">{r.mobile}</div>
                </td>
                <td className="px-4 py-3">{(r.roomNos || []).join(', ')}</td>
                <td className="px-4 py-3 text-sm">{formatDisplayDateTime(r.checkIn)}</td>
                <td className="px-4 py-3 text-sm">{formatDisplayDateTime(kind === 'cancelled' ? r.cancelledAt : r.deletedAt)}</td>
                <td className="px-4 py-3 text-sm">
                  {kind === 'cancelled' ? r.cancelReason || '-' : `₹${Number(r.finalAmount || r.grand_total_with_gst || 0).toLocaleString('en-IN')}`}
                </td>
                <td className="px-4 py-3 text-right">
                  <button type="button" onClick={() => onRestore(r.id)} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold">
                    Restore
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
