import React, { useCallback, useEffect, useState } from 'react';
import { FileText, FileSpreadsheet, FileDown } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { exportReportCsv, exportReportPdf, exportReportWorkbook, formatMoney } from '../lib/exports.ts';
import type { BrandingConfig, EventRecord } from '../types.ts';

interface ReportsResponse {
  byEvent: {
    id: number;
    name: string;
    event_date: string;
    venue: string;
    status: string;
    generated: number;
    distributed: number;
    sold: number;
    verified: number;
    unused: number;
    cancelled: number;
    revenue: number;
  }[];
  byCategory: {
    id: number;
    category_name: string;
    event_name: string;
    unit_price: number;
    quota: number;
    generated: number;
    sold: number;
    verified: number;
    unused: number;
    cancelled: number;
    revenue: number;
  }[];
  byGate: {
    id: number;
    gate_name: string;
    code: string;
    event_name: string;
    confirmed_entries: number;
    duplicate_attempts: number;
    invalid_attempts: number;
  }[];
  byScanner: {
    id: number;
    scanner_name: string;
    username: string;
    event_name: string | null;
    gate_name: string | null;
    entries_confirmed: number;
    duplicates_caught: number;
    invalid_caught: number;
    last_scan_at: string | null;
  }[];
  verificationTotals: {
    confirmed: number;
    duplicates: number;
    invalid: number;
  };
  auditLogs: {
    id: number;
    actor_type: string;
    actor_name: string;
    action: string;
    target_type: string;
    details: string;
    created_at: string;
  }[];
}

interface ReportsViewProps {
  events: EventRecord[];
  branding: BrandingConfig;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ events, branding }) => {
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [report, setReport] = useState<ReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ReportsResponse>(`/api/reports?eventId=${selectedEventId}`);
      setReport(res);
    } catch {
      // keep previous report state on transient failure
    } finally {
      setLoading(false);
    }
  }, [selectedEventId]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            Reports &amp; Analytics
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Comprehensive ticket issuance, category revenue, gate throughput, scanner performance, and security audit reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] bg-white text-xs font-medium text-[#171717]"
          >
            <option value="ALL">All Events</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>

          {report && (
            <>
              <button
                type="button"
                onClick={() => exportReportPdf(report, branding)}
                className="px-3.5 py-2 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                Export PDF
              </button>
              <button
                type="button"
                onClick={() => exportReportWorkbook(report)}
                className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Excel
              </button>
              <button
                type="button"
                onClick={() => exportReportCsv(report.byEvent, 'team-ticketing-events-report.csv')}
                className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-[#F58220]" />
                Export CSV
              </button>
            </>
          )}
        </div>
      </div>

      {loading && !report ? (
        <div className="h-64 rounded-2xl border border-[#E5E5E5] bg-white animate-pulse" />
      ) : report ? (
        <div className="space-y-6">
          {/* Verification Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl bg-[#F58220] text-white p-5">
              <div className="text-xs text-white/90">Confirmed Gate Entries</div>
              <div className="mt-2 font-display text-3xl font-bold tabular-nums">
                {Number(report.verificationTotals?.confirmed || 0).toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-[#F58220] bg-[#FFF6EE] p-5">
              <div className="text-xs text-[#525252]">Duplicate Scan Attempts</div>
              <div className="mt-2 font-display text-3xl font-bold text-[#171717] tabular-nums">
                {Number(report.verificationTotals?.duplicates || 0).toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-[#E5E5E5] bg-white p-5">
              <div className="text-xs text-[#525252]">Invalid / Revoked Attempts</div>
              <div className="mt-2 font-display text-3xl font-bold text-[#171717] tabular-nums">
                {Number(report.verificationTotals?.invalid || 0).toLocaleString()}
              </div>
            </div>
          </div>

          {/* Per-Event Table */}
          <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E5E5E5]">
              <h2 className="font-display text-base font-bold text-[#171717]">Tickets &amp; Revenue per Event</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                    <th className="py-3 px-6">Event</th>
                    <th className="py-3 px-3 text-right">Generated</th>
                    <th className="py-3 px-3 text-right">Distributed</th>
                    <th className="py-3 px-3 text-right">Sold</th>
                    <th className="py-3 px-3 text-right">Verified</th>
                    <th className="py-3 px-3 text-right">Unused</th>
                    <th className="py-3 px-3 text-right">Cancelled</th>
                    <th className="py-3 px-6 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] text-sm tabular-nums font-mono">
                  {report.byEvent.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#FFF6EE]/40">
                      <td className="py-3 px-6 font-sans font-semibold text-[#171717]">{ev.name}</td>
                      <td className="py-3 px-3 text-right">{Number(ev.generated || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{Number(ev.distributed || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{Number(ev.sold || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right font-bold text-[#F58220]">
                        {Number(ev.verified || 0).toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right">{Number(ev.unused || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{Number(ev.cancelled || 0).toLocaleString()}</td>
                      <td className="py-3 px-6 text-right font-bold text-[#171717]">
                        {formatMoney(Number(ev.revenue || 0), branding.currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-Category Table */}
          <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E5E5E5]">
              <h2 className="font-display text-base font-bold text-[#171717]">Category Performance</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                    <th className="py-3 px-6">Category</th>
                    <th className="py-3 px-4">Event</th>
                    <th className="py-3 px-3 text-right">Unit Price</th>
                    <th className="py-3 px-3 text-right">Generated</th>
                    <th className="py-3 px-3 text-right">Sold</th>
                    <th className="py-3 px-3 text-right">Verified</th>
                    <th className="py-3 px-6 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] text-sm tabular-nums font-mono">
                  {report.byCategory.map((cat) => (
                    <tr key={cat.id} className="hover:bg-[#FFF6EE]/40">
                      <td className="py-3 px-6 font-sans font-semibold text-[#F58220]">{cat.category_name}</td>
                      <td className="py-3 px-4 font-sans text-[#171717]">{cat.event_name}</td>
                      <td className="py-3 px-3 text-right">{formatMoney(cat.unit_price, branding.currencySymbol)}</td>
                      <td className="py-3 px-3 text-right">{Number(cat.generated || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{Number(cat.sold || 0).toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{Number(cat.verified || 0).toLocaleString()}</td>
                      <td className="py-3 px-6 text-right font-bold text-[#171717]">
                        {formatMoney(Number(cat.revenue || 0), branding.currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Gate & Scanner Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E5E5E5]">
                <h2 className="font-display text-base font-bold text-[#171717]">Entry Statistics per Gate</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                      <th className="py-3 px-5">Gate</th>
                      <th className="py-3 px-3 text-right">Entries</th>
                      <th className="py-3 px-3 text-right">Duplicates</th>
                      <th className="py-3 px-5 text-right">Invalid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5] text-xs font-mono tabular-nums">
                    {report.byGate.map((g) => (
                      <tr key={g.id}>
                        <td className="py-3 px-5 font-sans">
                          <div className="font-semibold text-[#171717]">{g.gate_name}</div>
                          <div className="text-[#737373]">{g.event_name}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-[#F58220]">{g.confirmed_entries}</td>
                        <td className="py-3 px-3 text-right">{g.duplicate_attempts}</td>
                        <td className="py-3 px-5 text-right">{g.invalid_attempts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E5E5E5]">
                <h2 className="font-display text-base font-bold text-[#171717]">Scanner Activity Report</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                      <th className="py-3 px-5">Scanner</th>
                      <th className="py-3 px-3 text-right">Confirmed</th>
                      <th className="py-3 px-3 text-right">Duplicates</th>
                      <th className="py-3 px-5 text-right">Invalid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5] text-xs font-mono tabular-nums">
                    {report.byScanner.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center font-sans text-[#737373]">
                          No scanner activity recorded.
                        </td>
                      </tr>
                    ) : (
                      report.byScanner.map((s) => (
                        <tr key={s.id}>
                          <td className="py-3 px-5 font-sans">
                            <div className="font-semibold text-[#171717]">{s.scanner_name}</div>
                            <div className="text-[#737373]">@{s.username}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-[#F58220]">{s.entries_confirmed}</td>
                          <td className="py-3 px-3 text-right">{s.duplicates_caught}</td>
                          <td className="py-3 px-5 text-right">{s.invalid_caught}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Security Audit Logs */}
          <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E5E5E5]">
              <h2 className="font-display text-base font-bold text-[#171717]">System Audit Log</h2>
            </div>
            <div className="divide-y divide-[#E5E5E5] max-h-72 overflow-y-auto">
              {report.auditLogs.map((a) => (
                <div key={a.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-[#F58220]">{a.action}</span>
                    <span className="text-[#171717] font-semibold ml-2">{a.actor_name}</span>
                    <span className="text-[#525252] ml-2">{a.details}</span>
                  </div>
                  <span className="font-mono text-[#737373] shrink-0">
                    {new Date(a.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
