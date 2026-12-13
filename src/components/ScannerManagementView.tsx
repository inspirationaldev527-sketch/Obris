import React, { useCallback, useEffect, useState } from 'react';
import { UserCheck, Plus, KeyRound, Power, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { EventRecord, GateRecord, ScannerAccount } from '../types.ts';

interface ScannerManagementViewProps {
  events: EventRecord[];
  gates: GateRecord[];
}

export const ScannerManagementView: React.FC<ScannerManagementViewProps> = ({ events, gates }) => {
  const [scanners, setScanners] = useState<ScannerAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    name: '',
    username: '',
    password: '',
    assignedEventId: events[0]?.id ? String(events[0].id) : '',
    assignedGateId: '',
  });
  const [creating, setCreating] = useState(false);

  const [resetTarget, setResetTarget] = useState<ScannerAccount | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const loadScanners = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ scanners: ScannerAccount[] }>('/api/scanners');
      setScanners(res.scanners);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load scanner accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadScanners();
  }, [loadScanners]);

  const availableGates = form.assignedEventId
    ? gates.filter((g) => g.event_id === Number(form.assignedEventId))
    : gates;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      await apiRequest('/api/scanners', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          username: form.username,
          password: form.password,
          assignedEventId: form.assignedEventId ? Number(form.assignedEventId) : null,
          assignedGateId: form.assignedGateId ? Number(form.assignedGateId) : null,
        }),
      });
      setForm({
        name: '',
        username: '',
        password: '',
        assignedEventId: events[0]?.id ? String(events[0].id) : '',
        assignedGateId: '',
      });
      await loadScanners();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create scanner.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (sc: ScannerAccount) => {
    try {
      await apiRequest(`/api/scanners/${sc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: sc.is_active !== 1 }),
      });
      await loadScanners();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update scanner status.');
    }
  };

  const handleReassign = async (sc: ScannerAccount, eventId: number | null, gateId: number | null) => {
    try {
      await apiRequest(`/api/scanners/${sc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ assignedEventId: eventId, assignedGateId: gateId }),
      });
      await loadScanners();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reassign scanner.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiRequest(`/api/scanners/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
          Scanner &amp; Security Personnel
        </h1>
        <p className="text-sm text-[#525252] mt-1">
          Provision gate operator accounts locked to specific events and gates. Scanners cannot access financials, ticket generation, or admin settings.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create Scanner Account */}
        <form onSubmit={handleCreate} className="lg:col-span-4 rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#F58220]" />
            <h2 className="font-display text-base font-bold text-[#171717]">Create Scanner Account</h2>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1">Operator Full Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Musa Abdullahi"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1">Scanner Username *</label>
            <input
              type="text"
              required
              placeholder="e.g. gate_a_01"
              value={form.username}
              onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1">Initial Password *</label>
            <input
              type="password"
              required
              minLength={4}
              placeholder="Minimum 4 characters"
              value={form.password}
              onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1">Assigned Event</label>
            <select
              value={form.assignedEventId}
              onChange={(e) => setForm((p) => ({ ...p, assignedEventId: e.target.value, assignedGateId: '' }))}
              className="w-full px-3 py-2 rounded-xl border border-[#E5E5E5] text-sm bg-white"
            >
              <option value="">All Published Events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171717] mb-1">Assigned Gate</label>
            <select
              value={form.assignedGateId}
              onChange={(e) => setForm((p) => ({ ...p, assignedGateId: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-[#E5E5E5] text-sm bg-white"
            >
              <option value="">Any Gate</option>
              {availableGates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.code})
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 px-4 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{creating ? 'Creating...' : 'Create Scanner Account'}</span>
          </button>
        </form>

        {/* Scanner Table */}
        <div className="lg:col-span-8 rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#171717]">Active &amp; Inactive Scanners</h2>
            <span className="text-xs font-mono text-[#525252]">{scanners.length} total</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                  <th className="py-3 px-5">Operator</th>
                  <th className="py-3 px-4">Event &amp; Gate</th>
                  <th className="py-3 px-4 text-right">Verified</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E5] text-sm">
                {loading && scanners.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#737373]">
                      Loading scanner accounts...
                    </td>
                  </tr>
                ) : scanners.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#737373]">
                      No scanner accounts created yet. Create a gate operator account on the left.
                    </td>
                  </tr>
                ) : (
                  scanners.map((sc) => {
                    const evGates = sc.assigned_event_id
                      ? gates.filter((g) => g.event_id === sc.assigned_event_id)
                      : gates;
                    return (
                      <tr key={sc.id} className="hover:bg-[#FFF6EE]/40">
                        <td className="py-3.5 px-5">
                          <div className="font-semibold text-[#171717]">{sc.name}</div>
                          <div className="font-mono text-xs text-[#737373]">@{sc.username}</div>
                        </td>
                        <td className="py-3.5 px-4 space-y-1">
                          <select
                            value={sc.assigned_event_id || ''}
                            onChange={(e) =>
                              handleReassign(sc, e.target.value ? Number(e.target.value) : null, null)
                            }
                            className="block w-full px-2 py-1 rounded-lg border border-[#E5E5E5] text-xs bg-white"
                          >
                            <option value="">All Events</option>
                            {events.map((ev) => (
                              <option key={ev.id} value={ev.id}>
                                {ev.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={sc.assigned_gate_id || ''}
                            onChange={(e) =>
                              handleReassign(
                                sc,
                                sc.assigned_event_id,
                                e.target.value ? Number(e.target.value) : null
                              )
                            }
                            className="block w-full px-2 py-1 rounded-lg border border-[#E5E5E5] text-xs bg-white"
                          >
                            <option value="">Any Gate</option>
                            {evGates.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold text-[#F58220] tabular-nums">
                          {Number(sc.total_confirmed || 0).toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                              sc.is_active === 1
                                ? 'bg-[#F58220] text-white border-[#F58220]'
                                : 'bg-white text-[#171717] border-[#171717]'
                            }`}
                          >
                            {sc.is_active === 1 ? 'ACTIVE' : 'DISABLED'}
                          </span>
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleActive(sc)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                              title={sc.is_active === 1 ? 'Deactivate' : 'Activate'}
                            >
                              <Power className="w-3.5 h-3.5 text-[#F58220]" />
                              {sc.is_active === 1 ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(sc);
                                setNewPassword('');
                              }}
                              className="p-1.5 rounded-lg border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] cursor-pointer"
                              title="Reset Password"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-[#F58220]" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E5E5E5] w-full max-w-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display font-bold text-base text-[#171717]">
                Reset Password — @{resetTarget.username}
              </h3>
              <button type="button" onClick={() => setResetTarget(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-4">
              <input
                type="password"
                required
                minLength={4}
                placeholder="Enter new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5E5E5] text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
