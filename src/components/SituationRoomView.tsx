import React, { useCallback, useEffect, useState } from 'react';
import { Maximize2, Minimize2, Radio, ShieldAlert, AlertTriangle, CheckCircle2, DoorOpen } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { EventRecord, VerificationLog } from '../types.ts';

interface SituationData {
  stats: {
    totalGenerated: number;
    totalValid: number;
    totalEntries: number;
    totalUnused: number;
    totalCancelled: number;
    invalidScans: number;
    duplicateScans: number;
    activeScannersCount: number;
  };
  activeScanners: {
    id: number;
    name: string;
    username: string;
    event_name: string | null;
    gate_name: string | null;
    entries_confirmed: number;
    alerts_caught: number;
    last_active_at: string | null;
  }[];
  gateStats: {
    id: number;
    name: string;
    code: string;
    event_name: string;
    entries: number;
    duplicates: number;
    invalid_attempts: number;
  }[];
  recentVerified: VerificationLog[];
  duplicateAlerts: VerificationLog[];
  invalidAlerts: VerificationLog[];
}

interface SituationRoomViewProps {
  events: EventRecord[];
  liveRefreshKey: number;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

export const SituationRoomView: React.FC<SituationRoomViewProps> = ({
  events,
  liveRefreshKey,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [data, setData] = useState<SituationData | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await apiRequest<SituationData>(`/api/situation-room?eventId=${selectedEventId}`);
      setData(res);
    } catch {
      // handled gracefully
    }
  }, [selectedEventId]);

  useEffect(() => {
    loadData();
  }, [loadData, liveRefreshKey]);

  const stats = data?.stats;
  const entryPct =
    stats && stats.totalValid > 0 ? Math.min(100, Math.round((stats.totalEntries / stats.totalValid) * 100)) : 0;

  return (
    <div className={`space-y-6 ${isFullscreen ? 'fixed inset-0 z-50 bg-white overflow-y-auto p-6 sm:p-8' : ''}`}>
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-[#171717] tracking-tight">
              Live Ticketing Situation Room
            </h1>
            <p className="text-xs text-[#525252]">
              Auto-updating live gate telemetry, entry throughput, and fraud prevention alerts.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] bg-white text-sm font-medium text-[#171717]"
          >
            <option value="ALL">All Events</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span>{isFullscreen ? 'Exit Full Screen' : 'Full Screen'}</span>
          </button>
        </div>
      </div>

      {/* 8 Live Metrics */}
      {stats && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              { label: 'Generated', val: stats.totalGenerated, orange: false },
              { label: 'Valid Pool', val: stats.totalValid, orange: false },
              { label: 'Entries', val: stats.totalEntries, orange: true },
              { label: 'Unused', val: stats.totalUnused, orange: false },
              { label: 'Invalid Scans', val: stats.invalidScans, orange: false },
              { label: 'Duplicates', val: stats.duplicateScans, orange: false },
              { label: 'Cancelled', val: stats.totalCancelled, orange: false },
              { label: 'Active Scanners', val: stats.activeScannersCount, orange: true },
            ].map((m) => (
              <div
                key={m.label}
                className={`rounded-xl p-4 border ${
                  m.orange ? 'bg-[#F58220] text-white border-[#F58220]' : 'bg-white text-[#171717] border-[#E5E5E5]'
                }`}
              >
                <div className={`text-[11px] font-medium ${m.orange ? 'text-white/90' : 'text-[#525252]'}`}>
                  {m.label}
                </div>
                <div className="mt-1.5 font-display text-2xl font-bold tabular-nums">{m.val.toLocaleString()}</div>
              </div>
            ))}
          </div>

          {/* Entry Progress Bar */}
          <div className="rounded-2xl border border-[#E5E5E5] bg-white p-5">
            <div className="flex items-center justify-between text-sm mb-2">
              <span className="font-display font-bold text-[#171717]">Event Entry Progress</span>
              <span className="font-mono font-bold text-[#F58220] tabular-nums">
                {stats.totalEntries.toLocaleString()} / {stats.totalValid.toLocaleString()} ({entryPct}%)
              </span>
            </div>
            <div className="w-full h-3.5 rounded-full bg-[#FFF6EE] overflow-hidden">
              <div className="h-full bg-[#F58220] transition-all duration-300" style={{ width: `${entryPct}%` }} />
            </div>
          </div>
        </>
      )}

      {/* Middle Row: Gate-by-Gate + Scanner Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center gap-2 mb-4">
            <DoorOpen className="w-4 h-4 text-[#F58220]" />
            <h2 className="font-display text-base font-bold text-[#171717]">Gate-by-Gate Entry Statistics</h2>
          </div>
          <div className="divide-y divide-[#E5E5E5]">
            {data?.gateStats.length === 0 ? (
              <p className="text-xs text-[#737373] py-6">No gates configured for this selection.</p>
            ) : (
              data?.gateStats.map((g) => (
                <div key={g.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-[#171717]">
                      {g.name} <span className="font-mono text-xs text-[#F58220]">({g.code})</span>
                    </div>
                    <div className="text-xs text-[#737373]">{g.event_name}</div>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <span className="font-bold text-[#F58220]">{g.entries} entries</span>
                    <span className="text-[#525252]">{g.duplicates} dup</span>
                    <span className="text-[#171717]">{g.invalid_attempts} inv</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <h2 className="font-display text-base font-bold text-[#171717] mb-4">Scanner Performance</h2>
          <div className="divide-y divide-[#E5E5E5]">
            {data?.activeScanners.length === 0 ? (
              <p className="text-xs text-[#737373] py-6">No active scanner accounts configured.</p>
            ) : (
              data?.activeScanners.map((sc) => (
                <div key={sc.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-[#171717]">{sc.name}</div>
                    <div className="text-xs text-[#737373]">
                      @{sc.username} · {sc.gate_name || 'Any Gate'}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-sm font-bold text-[#F58220]">{sc.entries_confirmed} confirmed</div>
                    <div className="text-[11px] text-[#525252]">{sc.alerts_caught} alerts caught</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Live Streams: Successful Entries | Duplicate Alerts | Invalid Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
          <div className="flex items-center gap-2 mb-4">
            <CheckCircle2 className="w-4 h-4 text-[#F58220]" />
            <h2 className="font-display text-base font-bold text-[#171717]">Recent Successful Scans</h2>
          </div>
          <div className="divide-y divide-[#E5E5E5]">
            {data?.recentVerified.length === 0 ? (
              <p className="text-xs text-[#737373] py-4">Awaiting confirmed entries...</p>
            ) : (
              data?.recentVerified.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-[#171717] truncate">{l.ticket_number_attempted}</div>
                    <div className="text-[#525252] truncate">
                      {l.holder_name || 'Bearer'} · {l.gate_name}
                    </div>
                  </div>
                  <span className="font-mono text-[#F58220] shrink-0">
                    {new Date(l.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#F58220] bg-[#FFF6EE] p-6">
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle className="w-4 h-4 text-[#F58220]" />
            <h2 className="font-display text-base font-bold text-[#171717]">Duplicate Scan Alerts</h2>
          </div>
          <div className="divide-y divide-[#F58220]/20">
            {data?.duplicateAlerts.length === 0 ? (
              <p className="text-xs text-[#525252] py-4">No duplicate attempts detected.</p>
            ) : (
              data?.duplicateAlerts.map((l) => (
                <div key={l.id} className="py-2.5 text-xs">
                  <div className="flex justify-between font-mono font-bold text-[#171717]">
                    <span>{l.ticket_number_attempted}</span>
                    <span>{new Date(l.created_at).toLocaleTimeString()}</span>
                  </div>
                  <div className="text-[#525252] mt-0.5">
                    {l.gate_name} · Scanner: {l.scanner_name}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#171717] bg-white p-6">
          <div className="flex items-center gap-2 mb-4">
            <ShieldAlert className="w-4 h-4 text-[#F58220]" />
            <h2 className="font-display text-base font-bold text-[#171717]">Invalid Ticket Alerts</h2>
          </div>
          <div className="divide-y divide-[#E5E5E5]">
            {data?.invalidAlerts.length === 0 ? (
              <p className="text-xs text-[#737373] py-4">No invalid or revoked scan attempts.</p>
            ) : (
              data?.invalidAlerts.map((l) => (
                <div key={l.id} className="py-2.5 text-xs">
                  <div className="flex justify-between font-mono font-bold text-[#171717]">
                    <span className="truncate">{l.ticket_number_attempted || 'UNKNOWN'}</span>
                    <span className="text-[#F58220]">{l.outcome}</span>
                  </div>
                  <div className="text-[#525252] mt-0.5">
                    {l.gate_name} · {l.reason}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
