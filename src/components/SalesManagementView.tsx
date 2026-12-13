import React, { useCallback, useEffect, useState } from 'react';
import {
  CreditCard,
  Search,
  RefreshCw,
  Download,
  FileSpreadsheet,
  Eye,
  X,
  RotateCcw,
  CheckCircle2,
  Receipt,
  ShieldAlert,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  downloadOrderReceiptPdf,
  exportSalesCsv,
  exportSalesExcel,
  formatMoney,
} from '../lib/exports.ts';
import type {
  BrandingConfig,
  EventRecord,
  SalesDashboardData,
  TicketOrder,
  TicketRecord,
} from '../types.ts';

interface SalesManagementViewProps {
  events: EventRecord[];
  branding: BrandingConfig;
  liveRefreshKey: number;
}

export const SalesManagementView: React.FC<SalesManagementViewProps> = ({
  events,
  branding,
  liveRefreshKey,
}) => {
  const [data, setData] = useState<SalesDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [eventFilter, setEventFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  // Order detail modal state
  const [selectedOrder, setSelectedOrder] = useState<TicketOrder | null>(null);
  const [orderTickets, setOrderTickets] = useState<TicketRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirmRefundId, setConfirmRefundId] = useState<number | null>(null);

  const loadSales = useCallback(async () => {
    try {
      setError('');
      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (eventFilter !== 'ALL') params.set('eventId', eventFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<SalesDashboardData>(`/api/admin/sales?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load online sales metrics.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, eventFilter, search]);

  useEffect(() => {
    loadSales();
  }, [loadSales, liveRefreshKey]);

  const openOrderDetail = async (ord: TicketOrder) => {
    setSelectedOrder(ord);
    setOrderTickets([]);
    setActionError('');
    setConfirmRefundId(null);
    setDetailLoading(true);
    try {
      const res = await apiRequest<{ order: TicketOrder; tickets: TicketRecord[] }>(`/api/admin/sales/${ord.id}`);
      setSelectedOrder(res.order);
      setOrderTickets(res.tickets);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load order tickets.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleVerifyPending = async (orderId: number) => {
    setActionBusy(true);
    setActionError('');
    try {
      const res = await apiRequest<{ order: TicketOrder; tickets: TicketRecord[] }>(
        `/api/admin/sales/${orderId}/verify`,
        { method: 'POST' }
      );
      setSelectedOrder(res.order);
      setOrderTickets(res.tickets);
      await loadSales();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRefundOrder = async (orderId: number) => {
    setActionBusy(true);
    setActionError('');
    try {
      const res = await apiRequest<{ order: TicketOrder; tickets: TicketRecord[] }>(
        `/api/admin/sales/${orderId}/refund`,
        { method: 'POST' }
      );
      setSelectedOrder(res.order);
      setOrderTickets(res.tickets);
      setConfirmRefundId(null);
      await loadSales();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Refund failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const maxEventRev = Math.max(1, ...(data?.salesByEvent.map((e) => e.revenue) || [1]));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            Ticket Sales Management
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Monitor online Paystack checkout orders, ticket inventory reservations, receipts, and refunds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => data && exportSalesCsv(data.orders)}
            disabled={!data || data.orders.length === 0}
            className="px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold text-[#171717] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#F58220]" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => data && exportSalesExcel(data.orders)}
            disabled={!data || data.orders.length === 0}
            className="px-3.5 py-2.5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {data && (!data.integrations.paystackConfigured || !data.integrations.resendConfigured) && (
        <div className="rounded-2xl border border-[#F58220]/40 bg-[#FFF6EE] p-4 text-xs text-[#171717] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <strong>Environment Secrets Status:</strong>{' '}
            {!data.integrations.paystackConfigured && (
              <span>
                Add <code className="font-mono font-semibold">PAYSTACK_SECRET_KEY</code> in Secrets for live Paystack redirects &amp; webhooks (currently using verified Test Checkout).{' '}
              </span>
            )}
            {!data.integrations.resendConfigured && (
              <span>
                Add <code className="font-mono font-semibold">RESEND_API_KEY</code> in Secrets to send live QR PDF emails.
              </span>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl border border-[#171717] bg-[#FFF6EE] text-sm font-medium text-[#171717]">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          {
            label: 'Total Online Sales',
            value: data ? formatMoney(data.kpis.totalOnlineSales, branding.currencySymbol) : '—',
            accent: true,
          },
          { label: 'Paid Orders', value: data ? data.kpis.paidOrders.toLocaleString() : '—' },
          { label: 'Tickets Sold Online', value: data ? data.kpis.ticketsSoldOnline.toLocaleString() : '—' },
          { label: 'Pending Orders', value: data ? data.kpis.pendingOrders.toLocaleString() : '—' },
          { label: 'Failed / Expired', value: data ? data.kpis.failedOrders.toLocaleString() : '—' },
          { label: 'Refunded Orders', value: data ? data.kpis.refundedOrders.toLocaleString() : '—' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className={`rounded-2xl border p-4 ${
              kpi.accent ? 'border-[#F58220] bg-[#FFF6EE]' : 'border-[#E5E5E5] bg-white'
            }`}
          >
            <div className="text-[11px] font-medium text-[#737373]">{kpi.label}</div>
            <div
              className={`font-display text-xl font-bold mt-1.5 tabular-nums ${
                kpi.accent ? 'text-[#F58220]' : 'text-[#171717]'
              }`}
            >
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Breakdown by Event & Category */}
      {data && (data.salesByEvent.length > 0 || data.salesByCategory.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#171717]">Online Revenue by Event</h2>
            <div className="space-y-3">
              {data.salesByEvent.map((ev) => {
                const pct = Math.min(100, Math.round((ev.revenue / maxEventRev) * 100));
                return (
                  <div key={ev.event_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#171717] truncate">{ev.event_name}</span>
                      <span className="font-mono font-bold text-[#F58220] tabular-nums">
                        {formatMoney(ev.revenue, branding.currencySymbol)} ({ev.tickets_sold} sold)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#FFF6EE] overflow-hidden">
                      <div className="h-full bg-[#F58220] rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#171717]">Online Sales by Ticket Category</h2>
            {data.salesByCategory.length === 0 ? (
              <p className="text-xs text-[#737373]">No online category purchases recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E5E5]">
                {data.salesByCategory.map((cat) => (
                  <div key={cat.category_id} className="py-2.5 flex items-center justify-between text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#171717]">{cat.category_name}</span>
                      <span className="text-[#737373]"> · {cat.event_name}</span>
                    </div>
                    <div className="font-mono font-semibold text-[#171717] tabular-nums shrink-0">
                      {cat.tickets_sold} ·{' '}
                      <span className="text-[#F58220]">{formatMoney(cat.revenue, branding.currencySymbol)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white p-4 grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order ref, Paystack ref, buyer name or email..."
            className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
          />
        </div>
        <select
          value={eventFilter}
          onChange={(e) => setEventFilter(e.target.value)}
          className="md:col-span-4 px-3.5 py-2 rounded-xl border border-[#E5E5E5] bg-white text-sm"
        >
          <option value="ALL">All Events</option>
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="md:col-span-3 px-3.5 py-2 rounded-xl border border-[#E5E5E5] bg-white text-sm"
        >
          <option value="ALL">All Payment Statuses</option>
          <option value="PAID">Paid</option>
          <option value="PENDING">Pending</option>
          <option value="FAILED">Failed</option>
          <option value="EXPIRED">Expired</option>
          <option value="REFUNDED">Refunded</option>
        </select>
      </div>

      {/* Orders Table */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E5E5] bg-[#FFF6EE] text-[11px] font-mono uppercase tracking-wider text-[#525252]">
                <th className="py-3.5 px-4">Order Ref</th>
                <th className="py-3.5 px-4">Customer</th>
                <th className="py-3.5 px-4">Event</th>
                <th className="py-3.5 px-4">Qty</th>
                <th className="py-3.5 px-4">Amount</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Timestamp</th>
                <th className="py-3.5 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-[#737373]">
                    Loading online orders...
                  </td>
                </tr>
              ) : !data || data.orders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-[#737373]">
                    <CreditCard className="w-7 h-7 text-[#F58220] mx-auto mb-2" />
                    No online ticket orders match the current filter.
                  </td>
                </tr>
              ) : (
                data.orders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-[#FFF6EE]/40">
                    <td className="py-3 px-4 font-mono text-xs font-bold text-[#171717]">
                      <div>{ord.order_reference}</div>
                      <div className="text-[10px] font-normal text-[#737373]">{ord.payment_reference}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-xs text-[#171717]">{ord.customer_name}</div>
                      <div className="text-[11px] text-[#737373]">{ord.customer_email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#525252]">{ord.event_name}</td>
                    <td className="py-3 px-4 font-mono text-xs font-bold tabular-nums">{ord.total_quantity}</td>
                    <td className="py-3 px-4 font-mono text-xs font-bold text-[#171717] tabular-nums">
                      {ord.total_amount > 0
                        ? formatMoney(ord.total_amount, branding.currencySymbol)
                        : 'Complimentary'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                          ord.payment_status === 'PAID'
                            ? 'bg-[#F58220] text-white border-[#F58220]'
                            : ord.payment_status === 'PENDING'
                              ? 'bg-[#FFF6EE] text-[#F58220] border-[#F58220]'
                              : 'bg-white text-[#171717] border-[#171717]'
                        }`}
                      >
                        {ord.payment_status}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#737373]">
                      {new Date(ord.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openOrderDetail(ord)}
                        className="px-3 py-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#F58220]" />
                        <span>Manage</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Detail Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E5E5E5] max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 sm:p-8 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-[#E5E5E5] pb-4">
              <div>
                <div className="font-mono text-xs text-[#F58220] font-bold">{selectedOrder.order_reference}</div>
                <h2 className="font-display text-xl font-bold text-[#171717] mt-0.5">
                  {selectedOrder.customer_name}
                </h2>
                <div className="text-xs text-[#525252]">
                  {selectedOrder.customer_email} {selectedOrder.customer_phone ? `· ${selectedOrder.customer_phone}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-2 rounded-lg text-[#525252] hover:bg-[#FFF6EE] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionError && (
              <div className="p-3.5 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
                {actionError}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#FFF6EE] border border-[#E5E5E5]">
                <div className="text-[#737373]">Status</div>
                <div className="font-mono font-bold text-[#F58220] mt-1">{selectedOrder.payment_status}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#FFF6EE] border border-[#E5E5E5]">
                <div className="text-[#737373]">Total</div>
                <div className="font-mono font-bold text-[#171717] mt-1 tabular-nums">
                  {formatMoney(selectedOrder.total_amount, branding.currencySymbol)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#FFF6EE] border border-[#E5E5E5]">
                <div className="text-[#737373]">Paystack Ref</div>
                <div className="font-mono font-semibold text-[#171717] mt-1 truncate">
                  {selectedOrder.payment_reference}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#FFF6EE] border border-[#E5E5E5]">
                <div className="text-[#737373]">Email Delivery</div>
                <div className="font-mono font-semibold text-[#171717] mt-1">{selectedOrder.email_status}</div>
              </div>
            </div>

            {/* Line Items */}
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-[#737373]">Order Items</div>
              <div className="rounded-xl border border-[#E5E5E5] divide-y divide-[#E5E5E5]">
                {(selectedOrder.items || []).map((item) => (
                  <div key={item.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-[#171717]">{item.category_name}</span> × {item.quantity}
                    </div>
                    <span className="font-mono font-bold text-[#171717] tabular-nums">
                      {formatMoney(item.line_total, branding.currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Linked Tickets */}
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-[#737373]">
                Issued QR Passes ({orderTickets.length})
              </div>
              {detailLoading ? (
                <div className="text-xs text-[#737373] py-4">Loading linked tickets...</div>
              ) : orderTickets.length === 0 ? (
                <div className="text-xs text-[#737373] py-3 rounded-xl border border-dashed border-[#E5E5E5] text-center">
                  No tickets issued yet (payment pending, expired, or failed).
                </div>
              ) : (
                <div className="rounded-xl border border-[#E5E5E5] divide-y divide-[#E5E5E5] max-h-48 overflow-y-auto">
                  {orderTickets.map((t) => (
                    <div key={t.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono font-bold text-[#171717]">{t.ticket_number}</span>
                        <span className="text-[#737373]"> · {t.category_name} · {t.holder_name}</span>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded border ${
                          t.status === 'UNUSED'
                            ? 'border-[#F58220] text-[#F58220]'
                            : 'border-[#171717] text-[#171717]'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="pt-4 border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {selectedOrder.payment_status === 'PENDING' && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleVerifyPending(selectedOrder.id)}
                    className="px-4 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Verify with Paystack</span>
                  </button>
                )}

                {selectedOrder.payment_status === 'PAID' && (
                  <>
                    <button
                      type="button"
                      onClick={() => downloadOrderReceiptPdf(selectedOrder, orderTickets, branding)}
                      className="px-4 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5 text-[#F58220]" />
                      <span>Download Receipt PDF</span>
                    </button>

                    {confirmRefundId === selectedOrder.id ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleRefundOrder(selectedOrder.id)}
                        className="px-4 py-2 rounded-xl bg-[#171717] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-[#F58220]" />
                        <span>{actionBusy ? 'Refunding...' : 'Confirm Refund & Revoke Passes'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRefundId(selectedOrder.id)}
                        className="px-4 py-2 rounded-xl border border-[#171717] text-[#171717] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Process Refund</span>
                      </button>
                    )}
                  </>
                )}
              </div>

              {selectedOrder.payment_status === 'PAID' && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F58220]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{selectedOrder.gateway_response || 'Payment Verified'}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
