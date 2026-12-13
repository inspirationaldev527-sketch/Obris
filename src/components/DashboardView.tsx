import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  Ticket,
  CheckCircle2,
  ScanLine,
  ShieldAlert,
  FileDown,
  Plus,
  ArrowUpRight,
  Layers,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatMoney } from '../lib/exports.ts';
import type { BrandingConfig, EventRecord, NavPage, VerificationLog } from '../types.ts';

interface DashboardData {
  kpis: {
    totalEvents: number;
    totalGenerated: number;
    totalSoldOrDistributed: number;
    totalVerified: number;
    totalUnused: number;
    totalInvalid: number;
    totalUsed: number;
    totalRevenue: number;
    totalDuplicateScans: number;
  };
  charts: {
    generationActivity: { day: string; count: number }[];
    verificationActivity: { day: string; verified: number; flagged: number }[];
  };
  recentEvents: EventRecord[];
  recentTransactions: {
    id: number;
    transaction_ref: string;
    event_name: string;
    category_name: string;
    ticket_number: string;
    holder_name: string;
    amount: number;
    tx_type: string;
    created_at: string;
  }[];
  recentScans: VerificationLog[];
  fraudAlerts: VerificationLog[];
}

interface DashboardViewProps {
  branding: BrandingConfig;
  onNavigate: (page: NavPage) => void;
  onQuickCreateEvent: () => void;
  liveRefreshKey: number;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  branding,
  onNavigate,
  onQuickCreateEvent,
  liveRefreshKey,
}) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setError('');
      const res = await apiRequest<DashboardData>('/api/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, liveRefreshKey]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-28 rounded-2xl border border-[#E5E5E5] bg-white p-5 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-2xl border border-[#E5E5E5] bg-white animate-pulse" />
          <div className="h-72 rounded-2xl border border-[#E5E5E5] bg-white animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-[#171717] bg-[#FFF6EE] p-6 text-[#171717]">
        <p className="font-display font-semibold">Dashboard Unavailable</p>
        <p className="text-sm text-[#525252] mt-1">{error}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="mt-4 px-4 py-2 rounded-xl bg-[#F58220] text-white text-sm font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const kpis = data!.kpis;
  const genSeries = data!.charts.generationActivity;
  const verifSeries = data!.charts.verificationActivity;
  const maxGen = Math.max(1, ...genSeries.map((d) => d.count));
  const maxVerif = Math.max(1, ...verifSeries.map((d) => Math.max(d.verified, d.flagged)));

  const kpiCards = [
    { label: 'Total Events', value: kpis.totalEvents.toLocaleString(), icon: Calendar, accent: false },
    { label: 'Tickets Generated', value: kpis.totalGenerated.toLocaleString(), icon: Layers, accent: true },
    { label: 'Sold / Distributed', value: kpis.totalSoldOrDistributed.toLocaleString(), icon: Ticket, accent: false },
    { label: 'Tickets Verified', value: kpis.totalVerified.toLocaleString(), icon: CheckCircle2, accent: true },
    { label: 'Unused Tickets', value: kpis.totalUnused.toLocaleString(), icon: Clock, accent: false },
    { label: 'Invalid / Revoked', value: kpis.totalInvalid.toLocaleString(), icon: ShieldAlert, accent: false },
    { label: 'Used Tickets', value: kpis.totalUsed.toLocaleString(), icon: ScanLine, accent: false },
    {
      label: 'Total Revenue',
      value: formatMoney(kpis.totalRevenue, branding.currencySymbol),
      icon: ArrowUpRight,
      accent: true,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header + 5 Quick Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            Operations Overview
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Real-time ticket inventory, batch issuance, revenue, and gate verification telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onQuickCreateEvent}
            className="px-4 py-2.5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Event</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('generate')}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>Generate Tickets</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ScanLine className="w-4 h-4 text-[#F58220]" />
            <span>Scan Ticket</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('tickets')}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Ticket className="w-4 h-4 text-[#F58220]" />
            <span>View All Tickets</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-[#F58220]" />
            <span>Download Ticket Reports</span>
          </button>
        </div>
      </div>

      {/* 8 KPI Cards — Orange & White Only */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className={`rounded-2xl p-5 border transition-colors ${
                kpi.accent
                  ? 'bg-[#F58220] text-white border-[#F58220]'
                  : 'bg-white text-[#171717] border-[#E5E5E5]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-medium ${kpi.accent ? 'text-white/90' : 'text-[#525252]'}`}>
                  {kpi.label}
                </span>
                <Icon className={`w-4 h-4 shrink-0 ${kpi.accent ? 'text-white' : 'text-[#F58220]'}`} />
              </div>
              <div className="mt-3 font-display text-2xl sm:text-3xl font-bold tabular-nums tracking-tight">
                {kpi.value}
              </div>
            </div>
          );
        })}
      </div>

      {/* Charts Row — Strictly Orange & White */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Ticket Generation Activity Chart */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-base font-bold text-[#171717]">Ticket Generation Activity</h2>
              <p className="text-xs text-[#525252] mt-0.5">Daily issued ticket volume across batches</p>
            </div>
            <span className="text-xs font-mono font-semibold text-[#F58220] tabular-nums">
              {kpis.totalGenerated.toLocaleString()} total
            </span>
          </div>

          {genSeries.length === 0 ? (
            <div className="h-52 flex flex-col items-center justify-center text-center border border-dashed border-[#E5E5E5] rounded-xl p-6">
              <p className="text-sm font-medium text-[#171717]">No ticket generation batches yet</p>
              <p className="text-xs text-[#737373] mt-1">Generate a batch to visualize issuance volume.</p>
            </div>
          ) : (
            <div className="h-52 flex items-end gap-2 pt-4">
              {genSeries.map((pt) => {
                const heightPct = Math.max(8, Math.round((pt.count / maxGen) * 100));
                return (
                  <div key={pt.day} className="flex-1 flex flex-col items-center justify-end h-full group min-w-0">
                    <span className="text-[11px] font-mono text-[#525252] mb-1 tabular-nums">{pt.count}</span>
                    <div
                      className="w-full max-w-[36px] rounded-t-lg bg-[#F58220] group-hover:bg-[#DF7114] transition-colors"
                      style={{ height: `${heightPct}%` }}
                      title={`${pt.day}: ${pt.count} tickets`}
                    />
                    <span className="mt-2 text-[10px] font-mono text-[#737373] truncate max-w-full">
                      {pt.day.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Ticket Verification Activity Chart */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-base font-bold text-[#171717]">Ticket Verification Activity</h2>
              <p className="text-xs text-[#525252] mt-0.5">Confirmed entries vs flagged duplicate or invalid scans</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#525252]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#F58220]" />
                Confirmed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#171717]" />
                Flagged
              </span>
            </div>
          </div>

          {verifSeries.length === 0 ? (
            <div className="h-52 flex flex-col items-center justify-center text-center border border-dashed border-[#E5E5E5] rounded-xl p-6">
              <p className="text-sm font-medium text-[#171717]">No gate scans recorded yet</p>
              <p className="text-xs text-[#737373] mt-1">Scan and confirm tickets to monitor entry throughput.</p>
            </div>
          ) : (
            <div className="h-52 flex items-end gap-2 pt-4">
              {verifSeries.map((pt) => {
                const verPct = pt.verified > 0 ? Math.max(8, Math.round((pt.verified / maxVerif) * 100)) : 0;
                const flagPct = pt.flagged > 0 ? Math.max(8, Math.round((pt.flagged / maxVerif) * 100)) : 0;
                return (
                  <div key={pt.day} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                    <div className="flex items-end justify-center gap-1 w-full h-full">
                      <div
                        className="w-3 sm:w-4 rounded-t bg-[#F58220]"
                        style={{ height: `${verPct}%` }}
                        title={`${pt.day} Confirmed: ${pt.verified}`}
                      />
                      <div
                        className="w-3 sm:w-4 rounded-t bg-[#171717]"
                        style={{ height: `${flagPct}%` }}
                        title={`${pt.day} Flagged: ${pt.flagged}`}
                      />
                    </div>
                    <span className="mt-2 text-[10px] font-mono text-[#737373] truncate max-w-full">
                      {pt.day.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Operational Panels */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Recent Events */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-bold text-[#171717]">Recent Events</h2>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="text-xs font-semibold text-[#F58220] hover:underline cursor-pointer"
            >
              Manage all
            </button>
          </div>
          {data!.recentEvents.length === 0 ? (
            <p className="text-sm text-[#737373] py-6">No events created yet.</p>
          ) : (
            <div className="divide-y divide-[#E5E5E5]">
              {data!.recentEvents.map((ev) => (
                <div key={ev.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-[#171717] truncate">{ev.name}</p>
                      <p className="text-xs text-[#525252] mt-0.5 truncate">
                        {ev.event_date} · {ev.venue}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-[#F58220] whitespace-nowrap">
                      {ev.status}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-[#737373] tabular-nums">
                    <span>{Number(ev.total_tickets || 0).toLocaleString()} generated</span>
                    <span>{Number(ev.used_tickets || 0).toLocaleString()} verified</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Scanning Activities */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-bold text-[#171717]">Recent Gate Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('situation-room')}
              className="text-xs font-semibold text-[#F58220] hover:underline cursor-pointer"
            >
              Situation Room
            </button>
          </div>
          {data!.recentScans.length === 0 ? (
            <p className="text-sm text-[#737373] py-6">No verification scans logged yet.</p>
          ) : (
            <div className="divide-y divide-[#E5E5E5]">
              {data!.recentScans.slice(0, 6).map((log) => (
                <div key={log.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-semibold text-[#171717] truncate">
                      {log.ticket_number_attempted || 'UNKNOWN'}
                    </p>
                    <p className="text-xs text-[#525252] truncate">
                      {log.gate_name} · {log.scanner_name}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-[11px] font-semibold ${
                        log.outcome === 'VALID' ? 'text-[#F58220]' : 'text-[#171717]'
                      }`}
                    >
                      {log.action === 'CONFIRM_ENTRY' && log.outcome === 'VALID' ? 'ADMITTED' : log.outcome}
                    </span>
                    <div className="text-[11px] font-mono text-[#737373] tabular-nums">
                      {new Date(log.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Fraud & Duplicate Ticket Alerts */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#F58220]" />
              <h2 className="font-display text-base font-bold text-[#171717]">Fraud &amp; Duplicate Alerts</h2>
            </div>
            <span className="text-xs font-mono font-semibold text-[#171717] tabular-nums">
              {(kpis.totalDuplicateScans + kpis.totalInvalid).toLocaleString()} flagged
            </span>
          </div>
          {data!.fraudAlerts.length === 0 ? (
            <div className="rounded-xl bg-[#FFF6EE] p-4 text-xs text-[#525252] leading-relaxed">
              Zero duplicate or fraudulent scan attempts detected across active gates.
            </div>
          ) : (
            <div className="divide-y divide-[#E5E5E5]">
              {data!.fraudAlerts.slice(0, 6).map((alert) => (
                <div key={alert.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-[#171717] truncate">
                      {alert.ticket_number_attempted || 'UNRECOGNIZED QR'}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded border border-[#171717] text-[#171717] whitespace-nowrap">
                      {alert.outcome}
                    </span>
                  </div>
                  <p className="text-xs text-[#525252] mt-1">
                    {alert.gate_name} · {alert.reason}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Ticket Transactions */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#171717]">Recent Ticket Transactions</h2>
          <button
            type="button"
            onClick={() => onNavigate('tickets')}
            className="text-xs font-semibold text-[#F58220] hover:underline cursor-pointer"
          >
            View ledger
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                <th className="py-3 px-6">Reference</th>
                <th className="py-3 px-4">Ticket ID</th>
                <th className="py-3 px-4">Event / Category</th>
                <th className="py-3 px-4">Holder</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-6 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5] text-sm">
              {data!.recentTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#737373]">
                    No ticket transactions recorded yet.
                  </td>
                </tr>
              ) : (
                data!.recentTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#FFF6EE]/50 transition-colors">
                    <td className="py-3 px-6 font-mono text-xs text-[#525252]">{tx.transaction_ref}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#171717]">
                      {tx.ticket_number || '-'}
                    </td>
                    <td className="py-3 px-4 text-[#171717]">
                      <span>{tx.event_name}</span>
                      <span className="text-[#737373] text-xs"> · {tx.category_name}</span>
                    </td>
                    <td className="py-3 px-4 text-[#525252]">{tx.holder_name || 'Stock'}</td>
                    <td className="py-3 px-4 text-xs font-semibold text-[#F58220]">{tx.tx_type}</td>
                    <td className="py-3 px-6 text-right font-mono font-semibold text-[#171717] tabular-nums">
                      {formatMoney(tx.amount, branding.currencySymbol)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
