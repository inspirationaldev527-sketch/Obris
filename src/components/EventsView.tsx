import React, { useState } from 'react';
import {
  Plus,
  Calendar,
  MapPin,
  Clock,
  Edit3,
  Trash2,
  Tag,
  DoorOpen,
  X,
  PauseCircle,
  PlayCircle,
  Lock,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatMoney } from '../lib/exports.ts';
import type { BrandingConfig, EventRecord, GateRecord, TicketCategory } from '../types.ts';

interface EventsViewProps {
  events: EventRecord[];
  categories: TicketCategory[];
  gates: GateRecord[];
  branding: BrandingConfig;
  openCreateInitially?: boolean;
  onResetCreateFlag?: () => void;
  onRefresh: () => Promise<void>;
  onSelectGenerateForEvent: (eventId: number) => void;
}

const emptyEventForm = {
  name: '',
  description: '',
  venue: '',
  event_date: new Date().toISOString().slice(0, 10),
  start_time: '09:00',
  end_time: '17:00',
  banner_url: '',
  organizer: '',
  contact_info: '',
  sales_open_date: new Date().toISOString().slice(0, 10),
  sales_close_date: '',
  status: 'PUBLISHED' as EventRecord['status'],
  verification_rules: 'SINGLE_ENTRY_STRICT',
  public_sales_enabled: true,
  max_tickets_per_order: 10,
  service_fee_percent: 0,
};

export const EventsView: React.FC<EventsViewProps> = ({
  events,
  categories,
  gates,
  branding,
  openCreateInitially,
  onResetCreateFlag,
  onRefresh,
  onSelectGenerateForEvent,
}) => {
  const [showModal, setShowModal] = useState(Boolean(openCreateInitially));
  const [editingEventId, setEditingEventId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyEventForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Detail drawer for categories & gates
  const [activeEventId, setActiveEventId] = useState<number | null>(events[0]?.id || null);
  const [catForm, setCatForm] = useState({
    name: '',
    price: '0',
    quota: '500',
    design_style: 'ORANGE_EXECUTIVE',
    access_permissions: 'Standard Entry Access',
    distribution_mode: 'PAID',
    allow_public_sales: true,
    max_per_order: '10',
  });
  const [gateForm, setGateForm] = useState({ name: '', code: '', location: '' });
  const [subSaving, setSubSaving] = useState(false);
  const [subError, setSubError] = useState('');

  const openCreate = () => {
    setEditingEventId(null);
    setForm(emptyEventForm);
    setError('');
    setShowModal(true);
    onResetCreateFlag?.();
  };

  const openEdit = (ev: EventRecord) => {
    setEditingEventId(ev.id);
    setForm({
      name: ev.name,
      description: ev.description,
      venue: ev.venue,
      event_date: ev.event_date,
      start_time: ev.start_time,
      end_time: ev.end_time,
      banner_url: ev.banner_url,
      organizer: ev.organizer,
      contact_info: ev.contact_info,
      sales_open_date: ev.sales_open_date,
      sales_close_date: ev.sales_close_date,
      status: ev.status,
      verification_rules: ev.verification_rules,
      public_sales_enabled: Number(ev.public_sales_enabled ?? 1) === 1,
      max_tickets_per_order: Number(ev.max_tickets_per_order ?? 10),
      service_fee_percent: Number(ev.service_fee_percent ?? 0),
    });
    setError('');
    setShowModal(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editingEventId) {
        await apiRequest(`/api/events/${editingEventId}`, {
          method: 'PATCH',
          body: JSON.stringify(form),
        });
      } else {
        const res = await apiRequest<{ event: EventRecord }>('/api/events', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setActiveEventId(res.event.id);
      }
      await onRefresh();
      setShowModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save event.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (ev: EventRecord, status: EventRecord['status']) => {
    try {
      await apiRequest(`/api/events/${ev.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to update event status.');
    }
  };

  const handleDeleteEvent = async (ev: EventRecord) => {
    try {
      await apiRequest(`/api/events/${ev.id}`, { method: 'DELETE' });
      if (activeEventId === ev.id) setActiveEventId(null);
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to delete event.');
    }
  };

  const handleBannerUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, banner_url: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEventId) return;
    setSubSaving(true);
    setSubError('');
    try {
      await apiRequest(`/api/events/${activeEventId}/categories`, {
        method: 'POST',
        body: JSON.stringify({
          name: catForm.name,
          price: Number(catForm.price || 0),
          quota: Number(catForm.quota || 500),
          design_style: catForm.design_style,
          access_permissions: catForm.access_permissions,
          distribution_mode: catForm.distribution_mode,
          allow_public_sales: catForm.allow_public_sales,
          max_per_order: Number(catForm.max_per_order || 10),
        }),
      });
      setCatForm({
        name: '',
        price: '0',
        quota: '500',
        design_style: 'ORANGE_EXECUTIVE',
        access_permissions: 'Standard Entry Access',
        distribution_mode: 'PAID',
        allow_public_sales: true,
        max_per_order: '10',
      });
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to add category.');
    } finally {
      setSubSaving(false);
    }
  };

  const handleToggleCategoryPublic = async (cat: TicketCategory) => {
    setSubError('');
    try {
      await apiRequest(`/api/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ allow_public_sales: Number(cat.allow_public_sales ?? 1) !== 1 }),
      });
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to update category visibility.');
    }
  };

  const handleDeleteCategory = async (catId: number) => {
    setSubError('');
    try {
      await apiRequest(`/api/categories/${catId}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to delete category.');
    }
  };

  const handleAddGate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEventId) return;
    setSubSaving(true);
    setSubError('');
    try {
      await apiRequest(`/api/events/${activeEventId}/gates`, {
        method: 'POST',
        body: JSON.stringify(gateForm),
      });
      setGateForm({ name: '', code: '', location: '' });
      await onRefresh();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to add gate.');
    } finally {
      setSubSaving(false);
    }
  };

  const activeEvent = events.find((e) => e.id === activeEventId) || events[0] || null;
  const eventCategories = activeEvent ? categories.filter((c) => c.event_id === activeEvent.id) : [];
  const eventGates = activeEvent ? gates.filter((g) => g.event_id === activeEvent.id) : [];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            Event Management
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Configure multi-event ticketing schedules, ticket tiers, verification rules, and entrance gates.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2.5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create New Event</span>
        </button>
      </div>

      {/* Events List */}
      {events.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#F58220] bg-[#FFF6EE] p-12 text-center">
          <Calendar className="w-8 h-8 text-[#F58220] mx-auto mb-3" />
          <h3 className="font-display text-lg font-bold text-[#171717]">No events created yet</h3>
          <p className="text-sm text-[#525252] mt-1 max-w-md mx-auto">
            Create your first event to define ticket categories, configure entrance gates, and generate QR admission passes.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-5 px-5 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-semibold cursor-pointer"
          >
            Create First Event
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Event Cards */}
          <div className="lg:col-span-7 space-y-4">
            {events.map((ev) => {
              const isSelected = activeEvent?.id === ev.id;
              return (
                <div
                  key={ev.id}
                  onClick={() => setActiveEventId(ev.id)}
                  className={`rounded-2xl border p-5 transition-colors cursor-pointer ${
                    isSelected ? 'border-[#F58220] bg-[#FFF6EE]/60' : 'border-[#E5E5E5] bg-white hover:border-[#F58220]/50'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3.5 min-w-0">
                      {ev.banner_url ? (
                        <img
                          src={ev.banner_url}
                          alt={ev.name}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 rounded-xl object-cover border border-[#E5E5E5] shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-[#F58220] text-white flex items-center justify-center font-display font-bold text-lg shrink-0">
                          {ev.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-display text-lg font-bold text-[#171717] truncate">{ev.name}</h3>
                          <span
                            className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${
                              ev.status === 'PUBLISHED'
                                ? 'bg-[#F58220] text-white border-[#F58220]'
                                : 'bg-white text-[#171717] border-[#171717]'
                            }`}
                          >
                            {ev.status}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#525252]">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-[#F58220]" />
                            {ev.event_date}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-[#F58220]" />
                            {ev.start_time} – {ev.end_time}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-[#F58220]" />
                            {ev.venue}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-base font-bold text-[#171717] tabular-nums">
                        {formatMoney(Number(ev.revenue || 0), branding.currencySymbol)}
                      </div>
                      <div className="text-xs text-[#737373] tabular-nums">
                        {Number(ev.used_tickets || 0)} / {Number(ev.total_tickets || 0)} used
                      </div>
                    </div>
                  </div>

                  {ev.description && (
                    <p className="mt-3 text-xs text-[#525252] line-clamp-2 leading-relaxed">{ev.description}</p>
                  )}

                  <div
                    className="mt-4 pt-3 border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectGenerateForEvent(ev.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#F58220] text-white text-xs font-semibold cursor-pointer"
                      >
                        Generate Tickets
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(ev)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:border-[#F58220] text-[#171717] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      {ev.status !== 'PUBLISHED' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ev, 'PUBLISHED')}
                          className="px-2.5 py-1.5 rounded-lg border border-[#F58220] text-[#F58220] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          Publish
                        </button>
                      )}
                      {ev.status === 'PUBLISHED' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ev, 'SUSPENDED')}
                          className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] text-[#525252] hover:text-[#171717] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          Suspend
                        </button>
                      )}
                      {ev.status !== 'CLOSED' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(ev, 'CLOSED')}
                          className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] text-[#525252] hover:text-[#171717] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Close
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteEvent(ev)}
                      className="p-1.5 rounded-lg text-[#737373] hover:text-[#171717] hover:bg-[#FFF6EE] cursor-pointer"
                      title="Delete event"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Categories & Gates Panel for Selected Event */}
          {activeEvent && (
            <div className="lg:col-span-5 space-y-6">
              {subError && (
                <div className="p-3 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
                  {subError}
                </div>
              )}

              {/* Ticket Categories */}
              <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
                <div className="flex items-center gap-2 mb-1">
                  <Tag className="w-4 h-4 text-[#F58220]" />
                  <h2 className="font-display text-base font-bold text-[#171717]">
                    Ticket Categories — {activeEvent.name}
                  </h2>
                </div>
                <p className="text-xs text-[#525252] mb-4">
                  Define unlimited tiers (VIP, Regular, VVIP, Students, Staff, Complimentary) with custom pricing &amp; quotas.
                </p>

                <div className="divide-y divide-[#E5E5E5] mb-5">
                  {eventCategories.map((cat) => {
                    const isPublic = Number(cat.allow_public_sales ?? 1) === 1;
                    return (
                      <div key={cat.id} className="py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-[#171717]">
                            {cat.name}{' '}
                            <span className="font-mono text-xs text-[#F58220]">
                              {cat.price > 0 ? formatMoney(cat.price, branding.currencySymbol) : 'Complimentary'}
                            </span>
                          </div>
                          <div className="text-xs text-[#737373] truncate">
                            Quota: {cat.quota.toLocaleString()} · Max/Order: {cat.max_per_order ?? 10} · {cat.access_permissions}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleCategoryPublic(cat)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-mono font-semibold border cursor-pointer ${
                              isPublic
                                ? 'bg-[#FFF6EE] border-[#F58220] text-[#F58220]'
                                : 'bg-white border-[#E5E5E5] text-[#737373]'
                            }`}
                            title="Toggle public marketplace visibility"
                          >
                            {isPublic ? 'PUBLIC' : 'PRIVATE'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat.id)}
                            className="p-1.5 rounded-lg text-[#737373] hover:text-[#171717] cursor-pointer"
                            title="Remove category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form onSubmit={handleAddCategory} className="space-y-3 pt-4 border-t border-[#E5E5E5]">
                  <div className="text-xs font-semibold text-[#171717]">Add Ticket Category</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      placeholder="Category (e.g. VVIP, Staff)"
                      value={catForm.name}
                      onChange={(e) => setCatForm((p) => ({ ...p, name: e.target.value }))}
                      className="col-span-2 px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                    />
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder={`Price (${branding.currencySymbol})`}
                      value={catForm.price}
                      onChange={(e) => setCatForm((p) => ({ ...p, price: e.target.value }))}
                      className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      placeholder="Quota"
                      value={catForm.quota}
                      onChange={(e) => setCatForm((p) => ({ ...p, quota: e.target.value }))}
                      className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Access Permissions"
                      value={catForm.access_permissions}
                      onChange={(e) => setCatForm((p) => ({ ...p, access_permissions: e.target.value }))}
                      className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      max="50"
                      placeholder="Max/Order"
                      value={catForm.max_per_order}
                      onChange={(e) => setCatForm((p) => ({ ...p, max_per_order: e.target.value }))}
                      className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                    />
                    <label className="col-span-2 flex items-center gap-2 text-xs text-[#525252] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={catForm.allow_public_sales}
                        onChange={(e) => setCatForm((p) => ({ ...p, allow_public_sales: e.target.checked }))}
                        className="accent-[#F58220] w-3.5 h-3.5"
                      />
                      <span>Allow public online purchase / claim for this tier</span>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={subSaving}
                    className="w-full py-2 px-4 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold cursor-pointer"
                  >
                    Add Category
                  </button>
                </form>
              </div>

              {/* Gates */}
              <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6">
                <div className="flex items-center gap-2 mb-1">
                  <DoorOpen className="w-4 h-4 text-[#F58220]" />
                  <h2 className="font-display text-base font-bold text-[#171717]">Entrance Gates</h2>
                </div>
                <p className="text-xs text-[#525252] mb-4">
                  Each gate records independent scanner telemetry and prevents cross-gate duplicate entries.
                </p>

                <div className="divide-y divide-[#E5E5E5] mb-4">
                  {eventGates.map((g) => (
                    <div key={g.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-semibold text-[#171717]">{g.name}</span>
                        {g.location && <span className="text-[#737373]"> · {g.location}</span>}
                      </div>
                      <span className="font-mono font-semibold text-[#F58220]">{g.code}</span>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddGate} className="grid grid-cols-2 gap-2.5 pt-3 border-t border-[#E5E5E5]">
                  <input
                    type="text"
                    required
                    placeholder="Gate Name (e.g. Gate C)"
                    value={gateForm.name}
                    onChange={(e) => setGateForm((p) => ({ ...p, name: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Code (e.g. GATE-C)"
                    value={gateForm.code}
                    onChange={(e) => setGateForm((p) => ({ ...p, code: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Location / Wing"
                    value={gateForm.location}
                    onChange={(e) => setGateForm((p) => ({ ...p, location: e.target.value }))}
                    className="col-span-2 px-3 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
                  />
                  <button
                    type="submit"
                    disabled={subSaving}
                    className="col-span-2 py-2 px-4 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold cursor-pointer"
                  >
                    Add Entrance Gate
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Event Create/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E5E5E5] w-full max-w-2xl max-h-[92vh] overflow-y-auto p-6 sm:p-8">
            <div className="flex items-center justify-between mb-6">
              <h2 className="font-display text-xl font-bold text-[#171717]">
                {editingEventId ? 'Edit Event' : 'Create New Event'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-2 rounded-lg text-[#525252] hover:bg-[#FFF6EE] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveEvent} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Event Name *</label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Annual Conference 2027"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Description</label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Keynote program, admission instructions, and venue notes"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Event Venue *</label>
                  <input
                    type="text"
                    required
                    value={form.venue}
                    onChange={(e) => setForm((p) => ({ ...p, venue: e.target.value }))}
                    placeholder="e.g. Eko Convention Centre, Lagos"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Event Date *</label>
                  <input
                    type="date"
                    required
                    value={form.event_date}
                    onChange={(e) => setForm((p) => ({ ...p, event_date: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">Start Time</label>
                    <input
                      type="time"
                      value={form.start_time}
                      onChange={(e) => setForm((p) => ({ ...p, start_time: e.target.value }))}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#171717] mb-1">End Time</label>
                    <input
                      type="time"
                      value={form.end_time}
                      onChange={(e) => setForm((p) => ({ ...p, end_time: e.target.value }))}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Organizer</label>
                  <input
                    type="text"
                    value={form.organizer}
                    onChange={(e) => setForm((p) => ({ ...p, organizer: e.target.value }))}
                    placeholder="Organization or Host"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Contact Information</label>
                  <input
                    type="text"
                    value={form.contact_info}
                    onChange={(e) => setForm((p) => ({ ...p, contact_info: e.target.value }))}
                    placeholder="Email / Support Phone"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Sales Opening Date</label>
                  <input
                    type="date"
                    value={form.sales_open_date}
                    onChange={(e) => setForm((p) => ({ ...p, sales_open_date: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Sales Closing Date</label>
                  <input
                    type="date"
                    value={form.sales_close_date}
                    onChange={(e) => setForm((p) => ({ ...p, sales_close_date: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Event Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as EventRecord['status'] }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm bg-white"
                  >
                    <option value="PUBLISHED">Published (Active for Verification)</option>
                    <option value="DRAFT">Draft</option>
                    <option value="SUSPENDED">Suspended</option>
                    <option value="CLOSED">Closed</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Verification Rules</label>
                  <select
                    value={form.verification_rules}
                    onChange={(e) => setForm((p) => ({ ...p, verification_rules: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm bg-white"
                  >
                    <option value="SINGLE_ENTRY_STRICT">Strict Single Entry (No Re-entry)</option>
                    <option value="STRICT_TIME_WINDOW">Event Day Window Enforcement</option>
                    <option value="GATE_SPECIFIC">Gate-Locked Verification</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Max Tickets Per Order</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={form.max_tickets_per_order}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, max_tickets_per_order: Math.max(1, Number(e.target.value || 10)) }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1">
                    Event Service Fee % (0 = platform default)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="25"
                    step="0.5"
                    value={form.service_fee_percent}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, service_fee_percent: Math.max(0, Number(e.target.value || 0)) }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="flex items-center gap-2.5 p-3 rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.public_sales_enabled}
                      onChange={(e) => setForm((p) => ({ ...p, public_sales_enabled: e.target.checked }))}
                      className="accent-[#F58220] w-4 h-4"
                    />
                    <span className="text-xs font-medium text-[#171717]">
                      List this event in the Public Ticket Marketplace when Published
                    </span>
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1">Event Logo / Banner Upload</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleBannerUpload}
                    className="block w-full text-xs text-[#525252] file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border file:border-[#F58220] file:text-xs file:font-semibold file:bg-white file:text-[#F58220] hover:file:bg-[#FFF6EE]"
                  />
                </div>
              </div>

              <div className="pt-4 flex items-center justify-end gap-3 border-t border-[#E5E5E5]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#E5E5E5] text-sm font-medium text-[#525252] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? 'Saving...' : editingEventId ? 'Save Changes' : 'Create Event'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
