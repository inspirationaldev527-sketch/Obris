import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  Minus,
  Plus,
  Lock,
  CheckCircle2,
  Download,
  Printer,
  Ticket,
  UserCheck,
  ShieldCheck,
  FileArchive,
  Receipt,
  Home,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  downloadBulkTicketsPdf,
  downloadBulkTicketsZip,
  downloadOrderReceiptPdf,
  formatMoney,
} from '../lib/exports.ts';
import { DigitalTicketCard } from './DigitalTicketCard.tsx';
import type { BrandingConfig, PublicEvent, TicketOrder, TicketRecord } from '../types.ts';

interface CheckoutFlowProps {
  event: PublicEvent | null;
  pendingVerifyRef?: string | null;
  branding: BrandingConfig;
  onBackToMarketplace: () => void;
  onViewMyTickets: (orderRef: string, email: string) => void;
}

interface HolderInput {
  name: string;
  email: string;
}

export const CheckoutFlow: React.FC<CheckoutFlowProps> = ({
  event: initialEvent,
  pendingVerifyRef,
  branding,
  onBackToMarketplace,
  onViewMyTickets,
}) => {
  const [event, setEvent] = useState<PublicEvent | null>(initialEvent);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [assignIndividualHolders, setAssignIndividualHolders] = useState(false);
  const [holdersMap, setHoldersMap] = useState<Record<number, HolderInput[]>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Preview Gateway / Paystack Redirect Verification state
  const [previewCheckout, setPreviewCheckout] = useState<{
    order: TicketOrder;
    reference: string;
    challengeToken: string;
  } | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState(900);
  const [verifying, setVerifying] = useState(Boolean(pendingVerifyRef));

  // Success state
  const [paidOrder, setPaidOrder] = useState<TicketOrder | null>(null);
  const [issuedTickets, setIssuedTickets] = useState<TicketRecord[]>([]);
  const [exportProgress, setExportProgress] = useState('');

  // Refresh live event inventory when opening checkout
  useEffect(() => {
    if (!initialEvent) return;
    apiRequest<{ event: PublicEvent }>(`/api/public/events/${initialEvent.id}`)
      .then((res) => setEvent(res.event))
      .catch(() => setEvent(initialEvent));
  }, [initialEvent]);

  // Handle return from Paystack redirect (`/?paystack_ref=...`)
  useEffect(() => {
    if (!pendingVerifyRef) return;
    let active = true;
    setVerifying(true);
    setError('');
    apiRequest<{ status: 'PAID' | 'FAILED'; order: TicketOrder; tickets?: TicketRecord[]; error?: string }>(
      '/api/public/orders/verify',
      {
        method: 'POST',
        body: JSON.stringify({ reference: pendingVerifyRef }),
      }
    )
      .then((res) => {
        if (!active) return;
        if (res.status === 'PAID' && res.tickets) {
          setPaidOrder(res.order);
          setIssuedTickets(res.tickets);
        } else {
          setError(res.error || 'Payment verification failed or was not completed.');
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to verify payment.');
      })
      .finally(() => {
        if (active) setVerifying(false);
      });

    return () => {
      active = false;
    };
  }, [pendingVerifyRef]);

  // Reservation countdown for pending checkout
  useEffect(() => {
    if (!previewCheckout) return;
    const calcLeft = () => {
      const ms = new Date(previewCheckout.order.reserved_until).getTime() - Date.now();
      return Math.max(0, Math.floor(ms / 1000));
    };
    setCountdownSeconds(calcLeft());
    const id = window.setInterval(() => setCountdownSeconds(calcLeft()), 1000);
    return () => window.clearInterval(id);
  }, [previewCheckout]);

  const maxOrderTotal = event?.max_tickets_per_order ?? 10;

  const selectedItems = useMemo(() => {
    if (!event) return [];
    return event.categories
      .map((cat) => ({
        category: cat,
        quantity: quantities[cat.id] || 0,
      }))
      .filter((item) => item.quantity > 0);
  }, [event, quantities]);

  const totalQuantity = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.quantity, 0),
    [selectedItems]
  );

  const subtotal = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.category.price * item.quantity, 0),
    [selectedItems]
  );

  const feePercent = event?.effective_fee_percent ?? 0;
  const feeAmount = subtotal > 0 ? Math.round(subtotal * feePercent) / 100 : 0;
  const totalAmount = Math.round((subtotal + feeAmount) * 100) / 100;

  const adjustQuantity = (catId: number, delta: number, catMax: number, available: number) => {
    setError('');
    setQuantities((prev) => {
      const current = prev[catId] || 0;
      const otherQty = Object.entries(prev).reduce(
        (sum, [id, q]) => (Number(id) === catId ? sum : sum + q),
        0
      );
      const allowedMax = Math.min(available, catMax, Math.max(0, maxOrderTotal - otherQty));
      const next = Math.max(0, Math.min(allowedMax, current + delta));
      return { ...prev, [catId]: next };
    });
  };

  const updateHolderField = (catId: number, idx: number, field: 'name' | 'email', val: string) => {
    setHoldersMap((prev) => {
      const list = [...(prev[catId] || [])];
      while (list.length <= idx) list.push({ name: '', email: '' });
      list[idx] = { ...list[idx], [field]: val };
      return { ...prev, [catId]: list };
    });
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event) return;
    if (totalQuantity < 1) {
      setError('Select at least one ticket to proceed.');
      return;
    }
    setSubmitting(true);
    setError('');

    try {
      const itemsPayload = selectedItems.map(({ category, quantity }) => ({
        categoryId: category.id,
        quantity,
        holders: assignIndividualHolders
          ? Array.from({ length: quantity }, (_, idx) => holdersMap[category.id]?.[idx] || {})
          : undefined,
      }));

      const res = await apiRequest<{
        mode: 'FREE_CLAIMED' | 'PAYSTACK_LIVE' | 'PAYSTACK_PREVIEW';
        authorizationUrl?: string;
        reference?: string;
        challengeToken?: string;
        order: TicketOrder;
        tickets?: TicketRecord[];
      }>('/api/public/checkout', {
        method: 'POST',
        body: JSON.stringify({
          eventId: event.id,
          customerName,
          customerEmail,
          customerPhone,
          items: itemsPayload,
        }),
      });

      if (res.mode === 'FREE_CLAIMED' && res.tickets) {
        setPaidOrder(res.order);
        setIssuedTickets(res.tickets);
      } else if (res.mode === 'PAYSTACK_LIVE' && res.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      } else if (res.mode === 'PAYSTACK_PREVIEW' && res.reference && res.challengeToken) {
        setPreviewCheckout({
          order: res.order,
          reference: res.reference,
          challengeToken: res.challengeToken,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompletePreviewPayment = async (action: 'SUCCESS' | 'FAILED') => {
    if (!previewCheckout) return;
    setVerifying(true);
    setError('');
    try {
      const res = await apiRequest<{
        status: 'PAID' | 'FAILED';
        order: TicketOrder;
        tickets?: TicketRecord[];
        error?: string;
      }>('/api/public/orders/verify', {
        method: 'POST',
        body: JSON.stringify({
          reference: previewCheckout.reference,
          challengeToken: previewCheckout.challengeToken,
          action,
        }),
      });

      setPreviewCheckout(null);
      if (res.status === 'PAID' && res.tickets) {
        setPaidOrder(res.order);
        setIssuedTickets(res.tickets);
      } else {
        setError(res.error || 'Payment cancelled and reserved tickets were released.');
        if (event) {
          const fresh = await apiRequest<{ event: PublicEvent }>(`/api/public/events/${event.id}`);
          setEvent(fresh.event);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleDownloadAllPdf = async () => {
    if (!issuedTickets.length) return;
    setExportProgress('Preparing PDF booklet...');
    try {
      await downloadBulkTicketsPdf(issuedTickets, branding);
    } finally {
      setExportProgress('');
    }
  };

  const handleDownloadAllZip = async () => {
    if (!issuedTickets.length) return;
    setExportProgress('Generating QR passes ZIP...');
    try {
      await downloadBulkTicketsZip(issuedTickets, branding, (done, tot) => {
        setExportProgress(`Rendering ${done}/${tot} passes...`);
      });
    } finally {
      setExportProgress('');
    }
  };

  // Loading state during Paystack return callback verification
  if (verifying && !paidOrder && !previewCheckout) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-[#E5E5E5] p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#F58220] text-white flex items-center justify-center mx-auto animate-pulse">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h2 className="font-display text-xl font-bold text-[#171717]">Verifying Payment with Paystack</h2>
          <p className="text-sm text-[#525252]">
            Confirming your transaction server-side and issuing your cryptographic QR admission passes...
          </p>
        </div>
      </div>
    );
  }

  // Payment Success View
  if (paidOrder) {
    return (
      <div className="min-h-screen bg-white text-[#171717]">
        <header className="no-print border-b border-[#E5E5E5] bg-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
            <div className="font-display font-bold text-lg text-[#171717]">{branding.platformName}</div>
            <button
              type="button"
              onClick={onBackToMarketplace}
              className="px-4 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Home className="w-3.5 h-3.5 text-[#F58220]" />
              <span>RETURN TO HOMEPAGE</span>
            </button>
          </div>
        </header>

        <main className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
          {/* Success Confirmation Banner */}
          <div className="no-print rounded-3xl border-2 border-[#F58220] bg-white overflow-hidden shadow-sm">
            <div className="bg-[#F58220] text-white px-6 sm:px-8 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-white text-[#F58220] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="font-mono text-xs uppercase tracking-widest opacity-90">
                    Order Confirmed &amp; Verified
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold">PAYMENT SUCCESSFUL</h1>
                </div>
              </div>
              <div className="font-mono text-sm font-bold bg-white text-[#F58220] px-4 py-2 rounded-xl self-start sm:self-auto">
                {paidOrder.order_reference}
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] p-4">
                  <div className="text-[11px] font-mono uppercase text-[#737373]">Event</div>
                  <div className="font-display font-bold text-sm text-[#171717] mt-1">
                    {paidOrder.event_name}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] p-4">
                  <div className="text-[11px] font-mono uppercase text-[#737373]">Tickets Issued</div>
                  <div className="font-display font-bold text-sm text-[#171717] mt-1 tabular-nums">
                    {paidOrder.total_quantity} Pass(es)
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] p-4">
                  <div className="text-[11px] font-mono uppercase text-[#737373]">Total Paid</div>
                  <div className="font-display font-bold text-sm text-[#F58220] mt-1 tabular-nums">
                    {paidOrder.total_amount > 0
                      ? formatMoney(paidOrder.total_amount, branding.currencySymbol)
                      : 'Complimentary'}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] p-4">
                  <div className="text-[11px] font-mono uppercase text-[#737373]">Confirmation Email</div>
                  <div className="font-semibold text-sm text-[#171717] mt-1 truncate">
                    {paidOrder.customer_email}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onViewMyTickets(paidOrder.order_reference, paidOrder.customer_email)}
                  className="px-5 py-3 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Ticket className="w-4 h-4" />
                  <span>VIEW MY TICKETS</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAllPdf}
                  disabled={Boolean(exportProgress)}
                  className="px-4 py-3 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>DOWNLOAD ALL TICKETS (PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAllZip}
                  disabled={Boolean(exportProgress)}
                  className="px-4 py-3 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <FileArchive className="w-4 h-4 text-[#F58220]" />
                  <span>ZIP BUNDLE</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadOrderReceiptPdf(paidOrder, issuedTickets, branding)}
                  className="px-4 py-3 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Receipt className="w-4 h-4 text-[#F58220]" />
                  <span>RECEIPT PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-3 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-[#F58220]" />
                  <span>PRINT TICKETS</span>
                </button>
                <button
                  type="button"
                  onClick={onBackToMarketplace}
                  className="px-4 py-3 rounded-xl border border-[#E5E5E5] text-[#525252] hover:text-[#171717] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Home className="w-4 h-4" />
                  <span>RETURN TO HOMEPAGE</span>
                </button>
              </div>

              {exportProgress && <div className="text-xs font-mono text-[#F58220]">{exportProgress}</div>}
            </div>
          </div>

          {/* Issued Digital Passes */}
          <div className="space-y-6">
            <h2 className="no-print font-display text-xl font-bold text-[#171717]">
              Your Digital QR Admission Passes ({issuedTickets.length})
            </h2>
            <div className="space-y-6">
              {issuedTickets.map((t) => (
                <DigitalTicketCard key={t.id} ticket={t} branding={branding} compactActions />
              ))}
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-[#E5E5E5] p-8 text-center space-y-4">
          <h2 className="font-display text-xl font-bold text-[#171717]">Checkout Unavailable</h2>
          {error && <p className="text-sm text-[#525252]">{error}</p>}
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="px-5 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-semibold cursor-pointer"
          >
            Return to Event Marketplace
          </button>
        </div>
      </div>
    );
  }

  const minsLeft = String(Math.floor(countdownSeconds / 60)).padStart(2, '0');
  const secsLeft = String(countdownSeconds % 60).padStart(2, '0');

  return (
    <div className="min-h-screen bg-white text-[#171717]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E5E5E5]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToMarketplace}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#171717] hover:text-[#F58220] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Events</span>
          </button>
          <div className="font-display font-bold text-base text-[#171717] truncate">
            {branding.platformName} Checkout
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252]">
            <Lock className="w-3.5 h-3.5 text-[#F58220]" />
            <span className="hidden sm:inline">Secured by Paystack</span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {error && (
          <div className="mb-6 p-4 rounded-xl border border-[#171717] bg-[#FFF6EE] text-sm font-medium text-[#171717]">
            {error}
          </div>
        )}

        <form onSubmit={handleCheckoutSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Event Info, Categories & Customer Info */}
          <div className="lg:col-span-7 space-y-6">
            {/* Event Summary Card */}
            <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 flex flex-col sm:flex-row gap-5 items-start">
              {event.banner_url ? (
                <img
                  src={event.banner_url}
                  alt={event.name}
                  referrerPolicy="no-referrer"
                  className="w-full sm:w-28 h-28 rounded-xl object-cover border border-[#E5E5E5] shrink-0"
                />
              ) : (
                <div className="w-20 h-20 rounded-xl bg-[#F58220] text-white flex items-center justify-center font-display font-bold text-2xl shrink-0">
                  {event.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="space-y-2 min-w-0">
                <h1 className="font-display text-2xl font-bold text-[#171717] leading-tight">{event.name}</h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#525252]">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#F58220]" />
                    {event.event_date}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#F58220]" />
                    {event.start_time} – {event.end_time}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#F58220]" />
                    {event.venue}
                  </span>
                </div>
                {event.description && <p className="text-xs text-[#525252] leading-relaxed">{event.description}</p>}
              </div>
            </div>

            {/* Category Selection */}
            <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-[#171717]">1. Select Ticket Categories</h2>
                <span className="text-xs text-[#737373] tabular-nums">Max {maxOrderTotal} per order</span>
              </div>

              <div className="divide-y divide-[#E5E5E5]">
                {event.categories.map((cat) => {
                  const qty = quantities[cat.id] || 0;
                  const available = Number(cat.available_quantity || 0);
                  const catMax = Number(cat.max_per_order || 10);
                  const lineTotal = qty * cat.price;

                  return (
                    <div key={cat.id} className="py-4 first:pt-2 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-display font-bold text-base text-[#171717]">{cat.name}</span>
                          <span className="font-mono text-sm font-bold text-[#F58220] tabular-nums">
                            {cat.price > 0 ? formatMoney(cat.price, branding.currencySymbol) : 'Complimentary'}
                          </span>
                        </div>
                        <div className="text-xs text-[#525252]">{cat.access_permissions}</div>
                        <div className="text-[11px] font-mono text-[#737373] tabular-nums">
                          {available > 0 ? `${available.toLocaleString()} remaining` : 'Sold out'}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                        {qty > 0 && (
                          <span className="font-mono text-sm font-bold text-[#171717] tabular-nums">
                            {lineTotal > 0 ? formatMoney(lineTotal, branding.currencySymbol) : 'Free'}
                          </span>
                        )}
                        <div className="inline-flex items-center border border-[#E5E5E5] rounded-xl bg-white">
                          <button
                            type="button"
                            disabled={qty <= 0}
                            onClick={() => adjustQuantity(cat.id, -1, catMax, available)}
                            className="p-2.5 text-[#171717] hover:text-[#F58220] disabled:opacity-30 cursor-pointer"
                            aria-label={`Decrease ${cat.name}`}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-10 text-center font-mono text-sm font-bold text-[#171717] tabular-nums">
                            {qty}
                          </span>
                          <button
                            type="button"
                            disabled={available <= 0 || totalQuantity >= maxOrderTotal || qty >= Math.min(available, catMax)}
                            onClick={() => adjustQuantity(cat.id, 1, catMax, available)}
                            className="p-2.5 text-[#171717] hover:text-[#F58220] disabled:opacity-30 cursor-pointer"
                            aria-label={`Increase ${cat.name}`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Customer Information */}
            <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#171717]">2. Customer Contact Details</h2>
              <p className="text-xs text-[#525252]">
                Your order receipt and QR admission tickets will be linked and delivered to this email address.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. Chinedu Okafor"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="guest@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+234 800 000 0000"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>
              </div>

              {totalQuantity > 1 && (
                <div className="pt-3 border-t border-[#E5E5E5] space-y-3">
                  <label className="flex items-center gap-2.5 text-xs font-semibold text-[#171717] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={assignIndividualHolders}
                      onChange={(e) => setAssignIndividualHolders(e.target.checked)}
                      className="w-4 h-4 accent-[#F58220]"
                    />
                    <UserCheck className="w-4 h-4 text-[#F58220]" />
                    <span>Specify individual ticket holder names for each pass</span>
                  </label>

                  {assignIndividualHolders && (
                    <div className="space-y-3 rounded-xl bg-[#FFF6EE] border border-[#F58220]/30 p-4">
                      {selectedItems.map(({ category, quantity }) => (
                        <div key={category.id} className="space-y-2">
                          <div className="text-xs font-bold text-[#171717]">{category.name} Holders</div>
                          {Array.from({ length: quantity }, (_, idx) => (
                            <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                placeholder={`${category.name} #${idx + 1} Full Name`}
                                value={holdersMap[category.id]?.[idx]?.name || ''}
                                onChange={(e) => updateHolderField(category.id, idx, 'name', e.target.value)}
                                className="px-3 py-2 rounded-lg border border-[#E5E5E5] bg-white text-xs"
                              />
                              <input
                                type="email"
                                placeholder="Attendee Email (optional)"
                                value={holdersMap[category.id]?.[idx]?.email || ''}
                                onChange={(e) => updateHolderField(category.id, idx, 'email', e.target.value)}
                                className="px-3 py-2 rounded-lg border border-[#E5E5E5] bg-white text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Order Summary */}
          <div className="lg:col-span-5 lg:sticky lg:top-24 rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-5 shadow-sm">
            <h2 className="font-display text-lg font-bold text-[#171717]">Order Summary</h2>

            <div className="p-3.5 rounded-xl bg-[#FFF6EE] border border-[#F58220]/25">
              <div className="text-xs font-semibold text-[#171717]">{event.name}</div>
              <div className="text-[11px] text-[#525252] mt-0.5">
                {event.event_date} · {event.venue}
              </div>
            </div>

            {selectedItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#737373] border border-dashed border-[#E5E5E5] rounded-xl">
                Select ticket quantities on the left to compute your total.
              </div>
            ) : (
              <div className="space-y-2.5 text-sm">
                {selectedItems.map(({ category, quantity }) => (
                  <div key={category.id} className="flex items-center justify-between gap-2">
                    <div className="text-[#525252]">
                      <span className="font-semibold text-[#171717]">{category.name}</span> × {quantity}{' '}
                      <span className="text-xs text-[#737373]">
                        ({category.price > 0 ? formatMoney(category.price, branding.currencySymbol) : 'Free'})
                      </span>
                    </div>
                    <div className="font-mono font-semibold text-[#171717] tabular-nums">
                      {category.price * quantity > 0
                        ? formatMoney(category.price * quantity, branding.currencySymbol)
                        : 'Free'}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-[#E5E5E5] space-y-2 text-sm">
              <div className="flex justify-between text-[#525252]">
                <span>Tickets ({totalQuantity})</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(subtotal, branding.currencySymbol)}
                </span>
              </div>
              <div className="flex justify-between text-[#525252]">
                <span>Processing &amp; Verification Fee ({subtotal > 0 ? `${feePercent}%` : '0%'})</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(feeAmount, branding.currencySymbol)}
                </span>
              </div>
              <div className="pt-3 border-t border-[#E5E5E5] flex justify-between items-baseline">
                <span className="font-display font-bold text-base text-[#171717]">Total Payable</span>
                <span className="font-display font-bold text-2xl text-[#F58220] tabular-nums">
                  {formatMoney(totalAmount, branding.currencySymbol)}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || totalQuantity === 0}
              className="w-full py-3.5 px-6 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>
                {submitting
                  ? 'Reserving Inventory...'
                  : totalQuantity > 0 && totalAmount === 0
                    ? 'CONFIRM FREE REGISTRATION'
                    : 'PAY NOW'}
              </span>
            </button>

            <p className="text-[11px] text-[#737373] leading-relaxed text-center">
              Selected tickets are temporarily reserved upon clicking PAY NOW. Active QR passes are only issued after server-side payment verification.
            </p>
          </div>
        </form>
      </main>

      {/* Paystack Preview / Test Checkout Modal when PAYSTACK_SECRET_KEY is not configured */}
      {previewCheckout && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border-2 border-[#F58220] max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-[#F58220] text-white px-6 py-5 flex items-center justify-between">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-wider opacity-90">
                  Paystack Checkout Session
                </div>
                <div className="font-display text-lg font-bold mt-0.5">
                  {formatMoney(previewCheckout.order.total_amount, branding.currencySymbol)}
                </div>
              </div>
              <div className="px-3 py-1.5 rounded-lg bg-white text-[#F58220] font-mono text-xs font-bold tabular-nums">
                Hold {minsLeft}:{secsLeft}
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-xl bg-[#FFF6EE] border border-[#F58220]/30 p-3.5 text-xs text-[#171717] leading-relaxed">
                <strong>Test Mode Notice:</strong> Live <code className="font-mono">PAYSTACK_SECRET_KEY</code> is not set in environment Secrets. Confirm below to run full server-side verification and atomic ticket fulfillment.
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#737373]">Order Reference</span>
                  <span className="font-mono font-bold text-[#171717]">{previewCheckout.order.order_reference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#737373]">Paystack Reference</span>
                  <span className="font-mono font-semibold text-[#171717]">{previewCheckout.reference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#737373]">Customer Email</span>
                  <span className="font-medium text-[#171717]">{previewCheckout.order.customer_email}</span>
                </div>
              </div>

              <div className="pt-2 space-y-2.5">
                <button
                  type="button"
                  disabled={verifying || countdownSeconds <= 0}
                  onClick={() => handleCompletePreviewPayment('SUCCESS')}
                  className="w-full py-3 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-bold text-sm cursor-pointer disabled:opacity-50"
                >
                  {verifying ? 'Verifying Transaction...' : 'Complete Payment & Verify Server-Side'}
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleCompletePreviewPayment('FAILED')}
                  className="w-full py-2.5 rounded-xl border border-[#E5E5E5] hover:border-[#171717] text-xs font-semibold text-[#525252] cursor-pointer"
                >
                  Cancel Payment &amp; Release Reserved Tickets
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
