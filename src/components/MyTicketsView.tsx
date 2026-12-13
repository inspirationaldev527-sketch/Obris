import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Search,
  Ticket,
  Download,
  FileArchive,
  Printer,
  Receipt,
  ShieldCheck,
  Mail,
  Hash,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  downloadBulkTicketsPdf,
  downloadBulkTicketsZip,
  downloadOrderReceiptPdf,
  formatMoney,
} from '../lib/exports.ts';
import { DigitalTicketCard } from './DigitalTicketCard.tsx';
import type { BrandingConfig, TicketOrder, TicketRecord } from '../types.ts';

interface MyTicketsViewProps {
  branding: BrandingConfig;
  initialOrderRef?: string;
  initialEmail?: string;
  onBackToMarketplace: () => void;
}

export const MyTicketsView: React.FC<MyTicketsViewProps> = ({
  branding,
  initialOrderRef = '',
  initialEmail = '',
  onBackToMarketplace,
}) => {
  const [orderReference, setOrderReference] = useState(initialOrderRef);
  const [email, setEmail] = useState(initialEmail);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<TicketOrder | null>(null);
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [exportNote, setExportNote] = useState('');

  const performLookup = useCallback(async (refVal: string, emailVal: string) => {
    if (!refVal.trim() || !emailVal.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ order: TicketOrder; tickets: TicketRecord[] }>('/api/public/my-tickets/lookup', {
        method: 'POST',
        body: JSON.stringify({ orderReference: refVal.trim(), email: emailVal.trim() }),
      });
      setOrder(res.order);
      setTickets(res.tickets);
    } catch (err) {
      setOrder(null);
      setTickets([]);
      setError(err instanceof Error ? err.message : 'Unable to locate matching tickets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialOrderRef && initialEmail) {
      performLookup(initialOrderRef, initialEmail);
    }
  }, [initialOrderRef, initialEmail, performLookup]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performLookup(orderReference, email);
  };

  const handleBulkPdf = async () => {
    if (!tickets.length) return;
    setExportNote('Preparing PDF booklet...');
    try {
      await downloadBulkTicketsPdf(tickets, branding);
    } finally {
      setExportNote('');
    }
  };

  const handleBulkZip = async () => {
    if (!tickets.length) return;
    setExportNote('Packaging QR passes ZIP...');
    try {
      await downloadBulkTicketsZip(tickets, branding, (d, t) => setExportNote(`Rendering ${d}/${t} passes...`));
    } finally {
      setExportNote('');
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#171717]">
      <header className="no-print sticky top-0 z-30 bg-white border-b border-[#E5E5E5]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#171717] hover:text-[#F58220] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Event Marketplace</span>
          </button>
          <div className="font-display font-bold text-base text-[#171717]">{branding.platformName} · My Tickets</div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-8">
        <div className="no-print rounded-2xl border border-[#E5E5E5] bg-white p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
              <Ticket className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[#171717]">Retrieve Purchased Tickets</h1>
              <p className="text-sm text-[#525252] mt-1">
                Enter your Order Reference (or Paystack Reference) and Email Address to verify payment status and access your QR passes.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label className="block text-xs font-semibold text-[#171717] mb-1">Order / Payment Reference *</label>
              <div className="relative">
                <Hash className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={orderReference}
                  onChange={(e) => setOrderReference(e.target.value)}
                  placeholder="e.g. ORD-2027-A1B2C3D4"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none font-mono text-sm"
                />
              </div>
            </div>

            <div className="sm:col-span-5">
              <label className="block text-xs font-semibold text-[#171717] mb-1">Customer Email *</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="buyer@example.com"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span>{loading ? '...' : 'Lookup'}</span>
              </button>
            </div>
          </form>

          {error && (
            <div className="p-3.5 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
              {error}
            </div>
          )}
        </div>

        {order && (
          <div className="space-y-6">
            {/* Order Verification Summary */}
            <div className="no-print rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5]">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="font-mono font-bold text-base text-[#171717]">{order.order_reference}</span>
                    <span
                      className={`text-[11px] font-mono font-bold px-2.5 py-0.5 rounded border ${
                        order.payment_status === 'PAID'
                          ? 'bg-[#F58220] text-white border-[#F58220]'
                          : 'bg-white text-[#171717] border-[#171717]'
                      }`}
                    >
                      {order.payment_status}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[#171717] mt-1">{order.event_name}</div>
                  <div className="text-xs text-[#525252]">
                    {order.event_date} · {order.start_time} · {order.venue}
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <div className="text-xs text-[#737373]">Total Paid</div>
                  <div className="font-display text-xl font-bold text-[#F58220] tabular-nums">
                    {order.total_amount > 0
                      ? formatMoney(order.total_amount, branding.currencySymbol)
                      : 'Complimentary'}
                  </div>
                  <div className="text-xs text-[#525252] tabular-nums">{order.total_quantity} ticket(s)</div>
                </div>
              </div>

              {order.payment_status === 'PAID' && tickets.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleBulkPdf}
                    disabled={Boolean(exportNote)}
                    className="px-4 py-2.5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download All PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkZip}
                    disabled={Boolean(exportNote)}
                    className="px-4 py-2.5 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5" />
                    <span>Download ZIP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadOrderReceiptPdf(order, tickets, branding)}
                    className="px-4 py-2.5 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Receipt className="w-3.5 h-3.5 text-[#F58220]" />
                    <span>Payment Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-2.5 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#F58220]" />
                    <span>Print Tickets</span>
                  </button>
                  {exportNote && <span className="text-xs font-mono text-[#F58220]">{exportNote}</span>}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#FFF6EE] border border-[#F58220]/30 text-xs text-[#171717] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#F58220] shrink-0" />
                  <span>
                    Order status is <strong>{order.payment_status}</strong>. Active QR passes are only issued for verified PAID orders.
                  </span>
                </div>
              )}
            </div>

            {tickets.length > 0 && (
              <div className="space-y-6">
                {tickets.map((t) => (
                  <DigitalTicketCard key={t.id} ticket={t} branding={branding} compactActions />
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
