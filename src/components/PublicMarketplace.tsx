import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ticket,
  Calendar,
  Clock,
  MapPin,
  Search,
  QrCode,
  ShieldCheck,
  ArrowRight,
  ScanLine,
  Lock,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { apiRequest } from '../lib/api.ts';
import { formatMoney } from '../lib/exports.ts';
import type { BrandingConfig, PublicEvent } from '../types.ts';

interface PublicMarketplaceProps {
  branding: BrandingConfig;
  onSelectEvent: (event: PublicEvent) => void;
  onOpenMyTickets: () => void;
  onOpenAdminLogin: () => void;
  onOpenScannerLogin: () => void;
}

export const PublicMarketplace: React.FC<PublicMarketplaceProps> = ({
  branding,
  onSelectEvent,
  onOpenMyTickets,
  onOpenAdminLogin,
  onOpenScannerLogin,
}) => {
  const [events, setEvents] = useState<PublicEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [priceFilter, setPriceFilter] = useState<'ALL' | 'PAID' | 'FREE' | 'AVAILABLE'>('ALL');
  const [sortBy, setSortBy] = useState<'DATE' | 'PRICE_ASC'>('DATE');

  const marketplaceRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loadMarketplace = async () => {
    try {
      setError('');
      setLoading(true);
      const res = await apiRequest<{ events: PublicEvent[] }>('/api/public/events');
      setEvents(res.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load available events.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMarketplace();
  }, []);

  const scrollToMarketplace = () => {
    marketplaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => searchInputRef.current?.focus(), 450);
  };

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter((ev) => {
      if (q) {
        const hay = `${ev.name} ${ev.venue} ${ev.organizer} ${ev.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (priceFilter === 'PAID' && ev.starting_price <= 0 && !ev.categories.some((c) => c.price > 0)) {
        return false;
      }
      if (priceFilter === 'FREE' && !ev.categories.some((c) => c.price === 0)) {
        return false;
      }
      if (priceFilter === 'AVAILABLE' && ev.total_available <= 0) {
        return false;
      }
      return true;
    });

    if (sortBy === 'PRICE_ASC') {
      return [...list].sort((a, b) => a.starting_price - b.starting_price);
    }
    return list;
  }, [events, search, priceFilter, sortBy]);

  return (
    <div className="min-h-screen bg-white text-[#171717] flex flex-col">
      {/* Main Sticky Public Navigation */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-[#E5E5E5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {branding.platformLogoUrl ? (
              <img
                src={branding.platformLogoUrl}
                alt={branding.platformName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-xl object-cover border border-[#E5E5E5]"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5" />
              </div>
            )}
            <span className="font-display font-bold text-lg text-[#171717] tracking-tight truncate">
              {branding.platformName}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#525252]">
            <button
              type="button"
              onClick={scrollToMarketplace}
              className="hover:text-[#F58220] transition-colors cursor-pointer"
            >
              Events
            </button>
            <button
              type="button"
              onClick={onOpenMyTickets}
              className="hover:text-[#F58220] transition-colors cursor-pointer"
            >
              My Tickets
            </button>
            <button
              type="button"
              onClick={onOpenScannerLogin}
              className="hover:text-[#F58220] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5 text-[#F58220]" />
              <span>Gate Scanner</span>
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenMyTickets}
              className="md:hidden px-3 py-2 rounded-xl border border-[#E5E5E5] text-xs font-semibold text-[#171717] cursor-pointer"
            >
              My Tickets
            </button>
            <button
              type="button"
              onClick={scrollToMarketplace}
              className="px-4 py-2 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm hover:-translate-y-0.5 active:translate-y-0 transition-all cursor-pointer whitespace-nowrap"
            >
              <Ticket className="w-4 h-4" />
              <span>BUY TICKETS</span>
            </button>
            <button
              type="button"
              onClick={onOpenAdminLogin}
              className="px-3.5 py-2 rounded-xl border border-[#171717] hover:border-[#F58220] hover:text-[#F58220] text-xs sm:text-sm font-semibold text-[#171717] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ADMIN LOGIN</span>
              <span className="sm:hidden">ADMIN</span>
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-[#E5E5E5] bg-white">
        <div
          className="absolute inset-0 pointer-events-none opacity-45"
          style={{
            backgroundImage: 'radial-gradient(#F58220 0.75px, transparent 0.75px)',
            backgroundSize: '28px 28px',
          }}
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="lg:col-span-7 space-y-6"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#FFF6EE] border border-[#F58220]/30 text-xs font-semibold text-[#F58220]">
              <ShieldCheck className="w-4 h-4" />
              <span>Instant Cryptographic QR Passes · Gate-Verified Entry</span>
            </div>

            <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-bold text-[#171717] tracking-tight leading-[1.08] [text-wrap:balance]">
              Reserve Official Event Passes in Seconds.
            </h1>

            <p className="text-base sm:text-lg text-[#525252] max-w-2xl leading-relaxed">
              Browse live events, select your preferred tier, pay securely with Paystack, and receive tamper-proof QR admission tickets delivered immediately to your screen and inbox.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <button
                type="button"
                onClick={scrollToMarketplace}
                className="px-7 py-4 rounded-2xl bg-[#F58220] hover:bg-[#DF7114] text-white font-display font-bold text-base inline-flex items-center gap-2.5 shadow-lg shadow-[#F58220]/25 hover:-translate-y-0.5 active:translate-y-0 transition-all cursor-pointer"
              >
                <Ticket className="w-5 h-5" />
                <span>BUY TICKETS</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onOpenMyTickets}
                className="px-6 py-4 rounded-2xl border border-[#E5E5E5] bg-white hover:border-[#F58220] text-[#171717] font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-[#F58220]" />
                <span>Retrieve My Tickets</span>
              </button>
            </div>

            <div className="pt-4 grid grid-cols-3 gap-4 max-w-lg border-t border-[#E5E5E5]">
              <div>
                <div className="font-display text-xl font-bold text-[#171717] tabular-nums">
                  {events.length}
                </div>
                <div className="text-xs text-[#737373]">Published Events</div>
              </div>
              <div>
                <div className="font-display text-xl font-bold text-[#F58220] tabular-nums">
                  Instant
                </div>
                <div className="text-xs text-[#737373]">QR Ticket Issuance</div>
              </div>
              <div>
                <div className="font-display text-xl font-bold text-[#171717]">
                  Paystack
                </div>
                <div className="text-xs text-[#737373]">Verified Checkout</div>
              </div>
            </div>
          </motion.div>

          {/* Architectural Pass Specimen Preview */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, delay: 0.08 }}
            className="lg:col-span-5"
          >
            <div className="rounded-3xl border-2 border-[#F58220] bg-white shadow-xl overflow-hidden">
              <div className="bg-[#F58220] px-6 py-5 text-white flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-widest opacity-90">
                    Official Digital Pass
                  </div>
                  <div className="font-display text-xl font-bold mt-0.5">
                    {events[0]?.name || 'Upcoming Featured Event'}
                  </div>
                </div>
                <Ticket className="w-7 h-7 opacity-95 shrink-0" />
              </div>

              <div className="p-6 space-y-5">
                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <div className="text-[#737373] uppercase tracking-wider font-mono text-[10px]">Venue</div>
                    <div className="font-semibold text-[#171717] mt-1">
                      {events[0]?.venue || 'Main Convention Hall'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#737373] uppercase tracking-wider font-mono text-[10px]">Schedule</div>
                    <div className="font-semibold text-[#171717] mt-1">
                      {events[0] ? `${events[0].event_date} · ${events[0].start_time}` : 'Scheduled Admission'}
                    </div>
                  </div>
                </div>

                <div className="border-t border-dashed border-[#F58220]/50 pt-5 flex items-center justify-between gap-4">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F58220]">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Single-Entry Cryptographic Token</span>
                    </div>
                    <p className="text-xs text-[#525252] leading-relaxed">
                      Each purchased ticket locks from verified event stock and scans instantly at entrance gates.
                    </p>
                  </div>
                  <div className="w-20 h-20 rounded-2xl border border-[#E5E5E5] bg-[#FFF6EE] flex items-center justify-center shrink-0">
                    <QrCode className="w-12 h-12 text-[#171717]" />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Public Event Marketplace */}
      <main id="marketplace" ref={marketplaceRef} className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="text-xs font-mono uppercase tracking-wider text-[#F58220] font-semibold">
              Public Event Marketplace
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] mt-1 tracking-tight">
              Available Published Events
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'ALL', label: 'All Events' },
                { id: 'AVAILABLE', label: 'Tickets In Stock' },
                { id: 'PAID', label: 'Paid Tiers' },
                { id: 'FREE', label: 'Complimentary' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPriceFilter(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  priceFilter === tab.id
                    ? 'bg-[#F58220] text-white'
                    : 'bg-white border border-[#E5E5E5] text-[#525252] hover:border-[#F58220]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search & Sort Bar */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-3.5 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events by title, venue, city, or organizer..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'DATE' | 'PRICE_ASC')}
            className="px-4 py-2.5 rounded-xl border border-[#E5E5E5] bg-white text-sm font-medium text-[#171717]"
          >
            <option value="DATE">Sort by Event Date</option>
            <option value="PRICE_ASC">Sort by Starting Price</option>
          </select>
        </div>

        {error && (
          <div className="rounded-2xl border border-[#171717] bg-[#FFF6EE] p-5 flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-[#171717]">{error}</span>
            <button
              type="button"
              onClick={loadMarketplace}
              className="px-4 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-[420px] rounded-2xl border border-[#E5E5E5] bg-white animate-pulse" />
            ))}
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F58220] bg-[#FFF6EE] p-12 text-center">
            <Sparkles className="w-8 h-8 text-[#F58220] mx-auto mb-3" />
            <h3 className="font-display text-lg font-bold text-[#171717]">No matching published events</h3>
            <p className="text-sm text-[#525252] mt-1 max-w-md mx-auto">
              Try clearing your search filter, or check back shortly as organizers publish new ticket batches.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredEvents.map((ev) => {
              const hasPublicTiers = ev.categories.length > 0;
              const canPurchase = hasPublicTiers && ev.total_available > 0;
              return (
                <article
                  key={ev.id}
                  className="rounded-2xl border border-[#E5E5E5] hover:border-[#F58220] bg-white overflow-hidden flex flex-col transition-all shadow-sm hover:shadow-md"
                >
                  {/* Event Banner */}
                  <div className="aspect-[16/9] bg-[#FFF6EE] relative overflow-hidden border-b border-[#E5E5E5]">
                    {ev.banner_url ? (
                      <img
                        src={ev.banner_url}
                        alt={ev.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#F58220] text-white p-6 flex flex-col justify-between">
                        <span className="font-mono text-[11px] uppercase tracking-widest opacity-90">
                          {ev.organizer || branding.platformName}
                        </span>
                        <span className="font-display text-2xl font-bold leading-tight line-clamp-2">
                          {ev.name}
                        </span>
                      </div>
                    )}
                    <div className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-white border border-[#E5E5E5] text-[11px] font-mono font-bold text-[#171717] tabular-nums">
                      {ev.total_available > 0 ? `${ev.total_available.toLocaleString()} left` : 'Sold Out'}
                    </div>
                  </div>

                  {/* Body */}
                  <div className="p-6 flex-1 flex flex-col justify-between space-y-5">
                    <div className="space-y-3">
                      <h3 className="font-display text-xl font-bold text-[#171717] leading-snug">
                        {ev.name}
                      </h3>

                      <div className="space-y-1.5 text-xs text-[#525252]">
                        <div className="flex items-center gap-2">
                          <Calendar className="w-3.5 h-3.5 text-[#F58220] shrink-0" />
                          <span>{ev.event_date}</span>
                          <span className="text-[#E5E5E5]">·</span>
                          <Clock className="w-3.5 h-3.5 text-[#F58220] shrink-0" />
                          <span>
                            {ev.start_time} – {ev.end_time}
                          </span>
                        </div>
                        <div className="flex items-start gap-2">
                          <MapPin className="w-3.5 h-3.5 text-[#F58220] shrink-0 mt-0.5" />
                          <span className="line-clamp-1">{ev.venue}</span>
                        </div>
                      </div>

                      {ev.description && (
                        <p className="text-xs text-[#525252] line-clamp-2 leading-relaxed">{ev.description}</p>
                      )}

                      {/* Available Categories */}
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {ev.categories.length === 0 ? (
                          <span className="text-[11px] text-[#737373] border border-[#E5E5E5] rounded-lg px-2 py-1">
                            No public categories open
                          </span>
                        ) : (
                          ev.categories.map((cat) => (
                            <span
                              key={cat.id}
                              className="text-[11px] font-medium px-2.5 py-1 rounded-lg border border-[#E5E5E5] bg-[#FFF6EE] text-[#171717] tabular-nums"
                            >
                              {cat.name} ·{' '}
                              <span className="font-mono font-semibold text-[#F58220]">
                                {cat.price > 0 ? formatMoney(cat.price, branding.currencySymbol) : 'Free'}
                              </span>
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-[#E5E5E5] flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] font-mono uppercase tracking-wider text-[#737373]">
                          Starting From
                        </div>
                        <div className="font-display text-lg font-bold text-[#171717] tabular-nums">
                          {ev.starting_price > 0
                            ? formatMoney(ev.starting_price, branding.currencySymbol)
                            : hasPublicTiers
                              ? 'Complimentary'
                              : '—'}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!canPurchase}
                        onClick={() => onSelectEvent(ev)}
                        className={`px-4 py-2.5 rounded-xl font-semibold text-xs inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
                          canPurchase
                            ? 'bg-[#F58220] hover:bg-[#DF7114] text-white cursor-pointer active:scale-95'
                            : 'bg-white border border-[#E5E5E5] text-[#737373] cursor-not-allowed'
                        }`}
                      >
                        <Ticket className="w-3.5 h-3.5" />
                        <span>{canPurchase ? 'BUY TICKET' : hasPublicTiers ? 'SOLD OUT' : 'UNAVAILABLE'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-[#E5E5E5] bg-white py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#737373]">
          <div>
            <strong className="text-[#171717]">{branding.platformName}</strong> · Enterprise QR Ticketing &amp; Verification
          </div>
          <div className="flex items-center gap-5">
            <button type="button" onClick={onOpenMyTickets} className="hover:text-[#F58220] cursor-pointer">
              My Tickets
            </button>
            <button type="button" onClick={onOpenScannerLogin} className="hover:text-[#F58220] cursor-pointer">
              Scanner Portal
            </button>
            <button type="button" onClick={onOpenAdminLogin} className="hover:text-[#F58220] cursor-pointer">
              Administrator Login
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
