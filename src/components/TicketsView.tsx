import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Eye,
  UserPlus,
  RefreshCw,
  Ban,
  FileArchive,
  FileSpreadsheet,
  FileText,
  X,
  ArrowRightLeft,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  downloadBulkTicketsPdf,
  downloadBulkTicketsZip,
  exportTicketsCsv,
  exportTicketsExcel,
  formatMoney,
} from '../lib/exports.ts';
import { DigitalTicketCard } from './DigitalTicketCard.tsx';
import type { BrandingConfig, EventRecord, TicketCategory, TicketRecord, VerificationLog } from '../types.ts';

interface TicketsViewProps {
  events: EventRecord[];
  categories: TicketCategory[];
  branding: BrandingConfig;
  liveRefreshKey: number;
}

export const TicketsView: React.FC<TicketsViewProps> = ({
  events,
  categories,
  branding,
  liveRefreshKey,
}) => {
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exportStatus, setExportStatus] = useState('');

  // Filters
  const [eventFilter, setEventFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [offset, setOffset] = useState(0);

  // Selected Ticket Modal
  const [selectedTicket, setSelectedTicket] = useState<TicketRecord | null>(null);
  const [ticketLogs, setTicketLogs] = useState<VerificationLog[]>([]);
  const [assignModalTicket, setAssignModalTicket] = useState<TicketRecord | null>(null);
  const [isTransferMode, setIsTransferMode] = useState(false);
  const [holderForm, setHolderForm] = useState({
    holderName: '',
    holderEmail: '',
    holderPhone: '',
    organization: '',
    distributionStatus: 'SOLD' as 'GENERATED' | 'DISTRIBUTED' | 'SOLD',
  });
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const buildQueryString = useCallback(
    (extraLimit?: number) => {
      const params = new URLSearchParams();
      if (eventFilter !== 'ALL') params.set('eventId', eventFilter);
      if (categoryFilter !== 'ALL') params.set('categoryId', categoryFilter);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      params.set('limit', String(extraLimit || 50));
      params.set('offset', String(extraLimit ? 0 : offset));
      return params.toString();
    },
    [eventFilter, categoryFilter, statusFilter, search, dateFrom, dateTo, offset]
  );

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setActionError('');
    try {
      const res = await apiRequest<{ tickets: TicketRecord[]; total: number }>(`/api/tickets?${buildQueryString()}`);
      setTickets(res.tickets);
      setTotal(res.total);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load tickets.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets, liveRefreshKey]);

  const openTicketDetail = async (t: TicketRecord) => {
    setSelectedTicket(t);
    try {
      const res = await apiRequest<{ ticket: TicketRecord; logs: VerificationLog[] }>(`/api/tickets/${t.id}`);
      setSelectedTicket(res.ticket);
      setTicketLogs(res.logs);
    } catch {
      setTicketLogs([]);
    }
  };

  const openAssignModal = (t: TicketRecord, transfer: boolean) => {
    setAssignModalTicket(t);
    setIsTransferMode(transfer);
    setActionError('');
    setHolderForm({
      holderName: transfer ? '' : t.holder_name || '',
      holderEmail: transfer ? '' : t.holder_email || '',
      holderPhone: '',
      organization: '',
      distributionStatus: 'SOLD',
    });
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalTicket) return;
    setActionBusy(true);
    setActionError('');
    try {
      await apiRequest(`/api/tickets/${assignModalTicket.id}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ ...holderForm, isTransfer: isTransferMode }),
      });
      setAssignModalTicket(null);
      await loadTickets();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update ticket holder.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevoke = async (t: TicketRecord) => {
    setActionBusy(true);
    setActionError('');
    try {
      await apiRequest(`/api/tickets/${t.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Revoked by administrator' }),
      });
      if (selectedTicket?.id === t.id) {
        await openTicketDetail(t);
      }
      await loadTickets();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to revoke ticket.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReissue = async (t: TicketRecord) => {
    setActionBusy(true);
    setActionError('');
    try {
      const res = await apiRequest<{ ticket: TicketRecord }>(`/api/tickets/${t.id}/reissue`, {
        method: 'POST',
      });
      await loadTickets();
      await openTicketDetail(res.ticket);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reissue ticket.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBulkExport = async (kind: 'CSV' | 'XLSX' | 'PDF' | 'ZIP') => {
    setExportStatus(`Exporting ${kind}...`);
    setActionError('');
    try {
      const res = await apiRequest<{ tickets: TicketRecord[] }>(`/api/tickets/export?${buildQueryString(2000)}`);
      const rows = res.tickets;
      if (kind === 'CSV') exportTicketsCsv(rows);
      else if (kind === 'XLSX') exportTicketsExcel(rows);
      else if (kind === 'PDF') await downloadBulkTicketsPdf(rows, branding);
      else {
        await downloadBulkTicketsZip(rows, branding, (done, tot) => {
          setExportStatus(`Building ZIP ${done}/${tot}...`);
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportStatus('');
    }
  };

  const filteredCats =
    eventFilter === 'ALL' ? categories : categories.filter((c) => c.event_id === Number(eventFilter));

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            Ticket Management
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Inspect issued passes, assign or transfer holders, revoke fraudulent tickets, reissue tokens, and export records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {exportStatus && <span className="text-xs font-mono text-[#F58220] mr-2">{exportStatus}</span>}
          <button
            type="button"
            onClick={() => handleBulkExport('CSV')}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#F58220]" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => handleBulkExport('XLSX')}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#F58220]" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => handleBulkExport('PDF')}
            className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF Booklet
          </button>
          <button
            type="button"
            onClick={() => handleBulkExport('ZIP')}
            className="px-3.5 py-2 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileArchive className="w-3.5 h-3.5" />
            Download ZIP
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search Ticket ID, Serial, or Holder..."
            value={search}
            onChange={(e) => {
              setOffset(0);
              setSearch(e.target.value);
            }}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
          />
        </div>

        <select
          value={eventFilter}
          onChange={(e) => {
            setOffset(0);
            setEventFilter(e.target.value);
            setCategoryFilter('ALL');
          }}
          className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs bg-white"
        >
          <option value="ALL">All Events</option>
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.name}
            </option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => {
            setOffset(0);
            setCategoryFilter(e.target.value);
          }}
          className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs bg-white"
        >
          <option value="ALL">All Categories</option>
          {filteredCats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setOffset(0);
            setStatusFilter(e.target.value);
          }}
          className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs bg-white"
        >
          <option value="ALL">All Statuses</option>
          <option value="UNUSED">Unused Tickets</option>
          <option value="USED">Used Tickets</option>
          <option value="REVOKED">Revoked / Invalid</option>
          <option value="CANCELLED">Cancelled Tickets</option>
        </select>

        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setOffset(0);
              setDateFrom(e.target.value);
            }}
            className="w-full px-2 py-2 rounded-xl border border-[#E5E5E5] text-xs"
            title="From date"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setOffset(0);
              setDateTo(e.target.value);
            }}
            className="w-full px-2 py-2 rounded-xl border border-[#E5E5E5] text-xs"
            title="To date"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                <th className="py-3.5 px-5">Ticket ID</th>
                <th className="py-3.5 px-4">Event / Category</th>
                <th className="py-3.5 px-4">Holder</th>
                <th className="py-3.5 px-4 text-right">Price</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Generated</th>
                <th className="py-3.5 px-4">Verification</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5] text-sm">
              {loading && tickets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#737373]">
                    Loading tickets...
                  </td>
                </tr>
              ) : tickets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#737373]">
                    No tickets match the current filters.
                  </td>
                </tr>
              ) : (
                tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-[#FFF6EE]/40 transition-colors">
                    <td className="py-3 px-5">
                      <div className="font-mono text-xs font-bold text-[#171717]">{t.ticket_number}</div>
                      <div className="font-mono text-[11px] text-[#737373]">{t.serial_number}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-semibold text-[#171717]">{t.event_name}</div>
                      <div className="text-xs text-[#F58220] font-medium">{t.category_name}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-medium text-[#171717]">{t.holder_name || 'Unassigned'}</div>
                      {t.holder_email && <div className="text-[11px] text-[#737373]">{t.holder_email}</div>}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#171717] tabular-nums">
                      {formatMoney(t.price, branding.currencySymbol)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                          t.status === 'UNUSED'
                            ? 'bg-[#FFF6EE] text-[#F58220] border-[#F58220]'
                            : t.status === 'USED'
                              ? 'bg-[#F58220] text-white border-[#F58220]'
                              : 'bg-[#171717] text-white border-[#171717]'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#525252]">
                      {t.created_at.slice(0, 10)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#525252]">
                      {t.verified_at ? (
                        <div>
                          <div className="font-semibold text-[#171717]">Verified</div>
                          <div className="text-[11px] font-mono text-[#737373]">
                            {t.verified_gate_name} · {new Date(t.verified_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#737373]">Awaiting Entry</span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openTicketDetail(t)}
                          className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] cursor-pointer"
                          title="View & Print Pass"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#F58220]" />
                        </button>
                        {t.status !== 'REVOKED' && t.status !== 'CANCELLED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openAssignModal(t, false)}
                              className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] cursor-pointer"
                              title="Assign Holder"
                            >
                              <UserPlus className="w-3.5 h-3.5 text-[#F58220]" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openAssignModal(t, true)}
                              className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] cursor-pointer"
                              title="Transfer Ticket"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5 text-[#F58220]" />
                            </button>
                            {t.status === 'UNUSED' && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => handleReissue(t)}
                                className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] cursor-pointer"
                                title="Reissue New Token"
                              >
                                <RefreshCw className="w-3.5 h-3.5 text-[#F58220]" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleRevoke(t)}
                              className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#171717] text-[#171717] cursor-pointer"
                              title="Revoke Ticket"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-6 py-3 border-t border-[#E5E5E5] flex items-center justify-between text-xs text-[#525252]">
          <span className="tabular-nums">
            Showing {tickets.length} of {total.toLocaleString()} tickets
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - 50))}
              className="px-3 py-1.5 rounded-lg border border-[#E5E5E5] disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={offset + 50 >= total}
              onClick={() => setOffset((o) => o + 50)}
              className="px-3 py-1.5 rounded-lg border border-[#E5E5E5] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Ticket Detail & Digital Pass Modal */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E5E5E5] w-full max-w-3xl max-h-[92vh] overflow-y-auto p-6 space-y-6">
            <div className="no-print flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#171717]">
                  Digital Pass — {selectedTicket.ticket_number}
                </h2>
                <p className="text-xs text-[#525252]">
                  Generated {new Date(selectedTicket.created_at).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="p-2 rounded-lg text-[#525252] hover:bg-[#FFF6EE] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <DigitalTicketCard ticket={selectedTicket} branding={branding} />

            {/* Admin Ticket Security Controls */}
            {selectedTicket.status !== 'REVOKED' && selectedTicket.status !== 'CANCELLED' && (
              <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E5E5E5]">
                <div className="text-xs text-[#525252]">
                  Reissuing generates a new unique QR token and permanently invalidates this pass.
                </div>
                <div className="flex items-center gap-2">
                  {selectedTicket.status === 'UNUSED' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleReissue(selectedTicket)}
                      className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reissue Token
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleRevoke(selectedTicket)}
                    className="px-3.5 py-2 rounded-xl border border-[#171717] bg-[#171717] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Revoke Ticket
                  </button>
                </div>
              </div>
            )}

            {/* Verification History for this ticket */}
            <div className="no-print pt-2">
              <h3 className="font-display text-sm font-bold text-[#171717] mb-2">Verification Audit Trail</h3>
              {ticketLogs.length === 0 ? (
                <p className="text-xs text-[#737373]">No scan attempts recorded for this ticket yet.</p>
              ) : (
                <div className="divide-y divide-[#E5E5E5] border border-[#E5E5E5] rounded-xl">
                  {ticketLogs.map((l) => (
                    <div key={l.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-semibold text-[#171717]">{l.action}</span>
                        <span className="text-[#525252]"> · {l.gate_name} · {l.scanner_name}</span>
                      </div>
                      <div className="text-right font-mono">
                        <span className="font-semibold text-[#F58220]">{l.outcome}</span>
                        <span className="text-[#737373] ml-2">{new Date(l.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Assign / Transfer Holder Modal */}
      {assignModalTicket && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E5E5E5] w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-[#171717]">
                {isTransferMode ? 'Transfer Ticket' : 'Assign Ticket Holder'} — {assignModalTicket.ticket_number}
              </h3>
              <button
                type="button"
                onClick={() => setAssignModalTicket(null)}
                className="p-1.5 rounded-lg text-[#525252] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {actionError && (
              <div className="mb-3 p-3 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs">{actionError}</div>
            )}
            <form onSubmit={handleAssignSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Holder Full Name *</label>
                <input
                  type="text"
                  required
                  value={holderForm.holderName}
                  onChange={(e) => setHolderForm((p) => ({ ...p, holderName: e.target.value }))}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Holder Email</label>
                <input
                  type="email"
                  value={holderForm.holderEmail}
                  onChange={(e) => setHolderForm((p) => ({ ...p, holderEmail: e.target.value }))}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Phone / Organization</label>
                <input
                  type="text"
                  value={holderForm.holderPhone}
                  onChange={(e) => setHolderForm((p) => ({ ...p, holderPhone: e.target.value }))}
                  placeholder="Optional phone or company"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1">Distribution Status</label>
                <select
                  value={holderForm.distributionStatus}
                  onChange={(e) =>
                    setHolderForm((p) => ({
                      ...p,
                      distributionStatus: e.target.value as 'GENERATED' | 'DISTRIBUTED' | 'SOLD',
                    }))
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-sm bg-white"
                >
                  <option value="SOLD">Sold</option>
                  <option value="DISTRIBUTED">Distributed / Complimentary</option>
                </select>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssignModalTicket(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5E5E5] text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-4 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold cursor-pointer"
                >
                  {actionBusy ? 'Saving...' : isTransferMode ? 'Confirm Transfer' : 'Save Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
