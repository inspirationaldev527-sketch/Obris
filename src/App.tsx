import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Calendar,
  Layers,
  Ticket,
  CreditCard,
  ScanLine,
  Users,
  Radio,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  QrCode,
} from 'lucide-react';
import { apiRequest, createLiveSocket, setAuthToken } from './lib/api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { PublicMarketplace } from './components/PublicMarketplace.tsx';
import { CheckoutFlow } from './components/CheckoutFlow.tsx';
import { MyTicketsView } from './components/MyTicketsView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { EventsView } from './components/EventsView.tsx';
import { GenerateTicketsView } from './components/GenerateTicketsView.tsx';
import { TicketsView } from './components/TicketsView.tsx';
import { SalesManagementView } from './components/SalesManagementView.tsx';
import { ScannerView } from './components/ScannerView.tsx';
import { ScannerManagementView } from './components/ScannerManagementView.tsx';
import { SituationRoomView } from './components/SituationRoomView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import type {
  AuthUser,
  BrandingConfig,
  EventRecord,
  GateRecord,
  NavPage,
  PublicEvent,
  TicketCategory,
} from './types.ts';

interface AuthStatusResponse {
  adminConfigured: boolean;
  envPasscodeActive: boolean;
  branding: BrandingConfig;
}

type PublicView =
  | { type: 'MARKETPLACE' }
  | { type: 'CHECKOUT'; event: PublicEvent | null; verifyRef?: string | null }
  | { type: 'MY_TICKETS'; ref?: string; email?: string }
  | { type: 'LOGIN'; mode: 'ADMIN' | 'SCANNER' };

function getInitialPublicView(): PublicView {
  if (typeof window === 'undefined') return { type: 'MARKETPLACE' };
  const params = new URLSearchParams(window.location.search);
  const paystackRef = params.get('paystack_ref') || params.get('reference') || params.get('trxref');
  if (paystackRef) {
    return { type: 'CHECKOUT', event: null, verifyRef: paystackRef };
  }
  if (params.get('view') === 'my-tickets') {
    return {
      type: 'MY_TICKETS',
      ref: params.get('ref') || '',
      email: params.get('email') || '',
    };
  }
  return { type: 'MARKETPLACE' };
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>({
    adminConfigured: true,
    envPasscodeActive: false,
    branding: {
      platformName: 'TEAM TICKETING',
      platformLogoUrl: '',
      currency: 'NGN',
      currencySymbol: '₦',
    },
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [publicView, setPublicView] = useState<PublicView>(getInitialPublicView);
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [situationFullscreen, setSituationFullscreen] = useState(false);

  const [events, setEvents] = useState<EventRecord[]>([]);
  const [categories, setCategories] = useState<TicketCategory[]>([]);
  const [gates, setGates] = useState<GateRecord[]>([]);
  const [liveRefreshKey, setLiveRefreshKey] = useState(0);
  const [preselectedEventForGen, setPreselectedEventForGen] = useState<number | null>(null);
  const [openCreateEventModal, setOpenCreateEventModal] = useState(false);

  const [bootError, setBootError] = useState('');

  const loadAuthStatus = useCallback(async () => {
    try {
      setBootError('');
      const res = await apiRequest<AuthStatusResponse>('/api/auth/status');
      setAuthStatus(res);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Unable to reach ticketing server.');
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const loadCoreData = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{
        events: EventRecord[];
        categories: TicketCategory[];
        gates: GateRecord[];
      }>('/api/events');
      setEvents(res.events);
      setCategories(res.categories);
      setGates(res.gates);
    } catch {
      // handled in child views
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadCoreData();
    }
  }, [user, loadCoreData, liveRefreshKey]);

  // Real-time WebSocket subscription for Admin Live Situation Room, Sales & Dashboard
  useEffect(() => {
    if (!user || user.role !== 'ADMIN') return;
    const disconnect = createLiveSocket(() => {
      setLiveRefreshKey((k) => k + 1);
    });
    return disconnect;
  }, [user]);

  const resetUrlToHome = () => {
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    setPublicView({ type: 'MARKETPLACE' });
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setEvents([]);
    setCategories([]);
    setGates([]);
    setSituationFullscreen(false);
    resetUrlToHome();
    loadAuthStatus();
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="w-10 h-10 rounded-xl bg-[#F58220] animate-pulse" />
      </div>
    );
  }

  if (bootError && !user) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-[#E5E5E5] p-6 text-center space-y-4">
          <div className="font-display text-lg font-bold text-[#171717]">Connection Required</div>
          <p className="text-sm text-[#525252]">{bootError}</p>
          <button
            type="button"
            onClick={() => {
              setBooting(true);
              loadAuthStatus();
            }}
            className="px-5 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  // Public Marketplace / Customer Purchase / My Tickets / Auth Gate when unauthenticated
  if (!user) {
    if (publicView.type === 'LOGIN') {
      return (
        <AuthGate
          adminConfigured={authStatus.adminConfigured}
          envPasscodeActive={authStatus.envPasscodeActive}
          branding={authStatus.branding}
          initialMode={publicView.mode}
          onBackToPublic={resetUrlToHome}
          onAuthenticated={(authedUser) => {
            setUser(authedUser);
            setActivePage(authedUser.role === 'SCANNER' ? 'scanner' : 'dashboard');
          }}
        />
      );
    }

    if (publicView.type === 'CHECKOUT') {
      return (
        <CheckoutFlow
          event={publicView.event}
          pendingVerifyRef={publicView.verifyRef}
          branding={authStatus.branding}
          onBackToMarketplace={resetUrlToHome}
          onViewMyTickets={(ref, email) => setPublicView({ type: 'MY_TICKETS', ref, email })}
        />
      );
    }

    if (publicView.type === 'MY_TICKETS') {
      return (
        <MyTicketsView
          branding={authStatus.branding}
          initialOrderRef={publicView.ref}
          initialEmail={publicView.email}
          onBackToMarketplace={resetUrlToHome}
        />
      );
    }

    return (
      <PublicMarketplace
        branding={authStatus.branding}
        onSelectEvent={(ev) => setPublicView({ type: 'CHECKOUT', event: ev, verifyRef: null })}
        onOpenMyTickets={() => setPublicView({ type: 'MY_TICKETS' })}
        onOpenAdminLogin={() => setPublicView({ type: 'LOGIN', mode: 'ADMIN' })}
        onOpenScannerLogin={() => setPublicView({ type: 'LOGIN', mode: 'SCANNER' })}
      />
    );
  }

  // Dedicated Mobile-Optimized Interface for Gate Scanner Personnel
  if (user.role === 'SCANNER') {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <header className="border-b border-[#E5E5E5] bg-white px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm text-[#171717] truncate">
                {authStatus.branding.platformName} Gate Scanner
              </div>
              <div className="text-xs text-[#525252] truncate">
                {user.name} · {user.assignedEventName || 'All Active Events'}
                {user.assignedGateName ? ` · ${user.assignedGateName}` : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-xs font-semibold text-[#171717] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-[#F58220]" />
            <span>Logout</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <ScannerView user={user} gates={gates} />
        </main>
      </div>
    );
  }

  const navItems: { id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'events', label: 'Events', icon: Calendar },
    { id: 'generate', label: 'Generate Tickets', icon: Layers },
    { id: 'tickets', label: 'All Tickets', icon: Ticket },
    { id: 'sales', label: 'Ticket Sales', icon: CreditCard },
    { id: 'scanner', label: 'QR Scanner', icon: ScanLine },
    { id: 'scanners', label: 'Scanner Management', icon: Users },
    { id: 'situation-room', label: 'Live Situation Room', icon: Radio },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const navigateTo = (page: NavPage) => {
    setActivePage(page);
    setMobileMenuOpen(false);
    if (page !== 'situation-room') setSituationFullscreen(false);
  };

  return (
    <div className="min-h-screen bg-white text-[#171717] flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#E5E5E5] bg-white">
        <div className="h-16 px-6 flex items-center gap-3 border-b border-[#E5E5E5]">
          {authStatus.branding.platformLogoUrl ? (
            <img
              src={authStatus.branding.platformLogoUrl}
              alt={authStatus.branding.platformName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-[#F58220] text-white flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
          )}
          <span className="font-display font-bold text-lg text-[#171717] truncate">
            {authStatus.branding.platformName}
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#F58220] text-white font-semibold'
                    : 'text-[#525252] hover:bg-[#FFF6EE] hover:text-[#171717]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#F58220]'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E5E5E5] space-y-3">
          <div className="px-2">
            <div className="text-xs font-semibold text-[#171717] truncate">{user.name}</div>
            <div className="text-[11px] text-[#737373] truncate">{user.identifier}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-sm font-medium text-[#171717] transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-[#F58220]" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Collapsible Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[82vw] bg-white h-full flex flex-col border-r border-[#E5E5E5]">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#E5E5E5]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#F58220] text-white flex items-center justify-center">
                  <QrCode className="w-4 h-4" />
                </div>
                <span className="font-display font-bold text-base text-[#171717]">
                  {authStatus.branding.platformName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-[#525252]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium cursor-pointer ${
                      active ? 'bg-[#F58220] text-white font-semibold' : 'text-[#525252] hover:bg-[#FFF6EE]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#F58220]'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-4 border-t border-[#E5E5E5]">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] text-sm font-semibold text-[#171717] cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-[#F58220]" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Mobile Bar */}
        <header className="no-print lg:hidden sticky top-0 z-30 h-14 px-4 bg-white border-b border-[#E5E5E5] flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="p-2 -ml-2 rounded-xl text-[#171717] hover:bg-[#FFF6EE] cursor-pointer"
            aria-label="Open navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-display font-bold text-base text-[#171717] truncate">
            {navItems.find((n) => n.id === activePage)?.label}
          </span>
          <button
            type="button"
            onClick={() => navigateTo('scanner')}
            className="p-2 rounded-xl bg-[#F58220] text-white cursor-pointer"
            aria-label="Quick Scan"
          >
            <ScanLine className="w-4 h-4" />
          </button>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-[1440px] w-full mx-auto">
          {activePage === 'dashboard' && (
            <DashboardView
              branding={authStatus.branding}
              onNavigate={navigateTo}
              onQuickCreateEvent={() => {
                setOpenCreateEventModal(true);
                navigateTo('events');
              }}
              liveRefreshKey={liveRefreshKey}
            />
          )}

          {activePage === 'events' && (
            <EventsView
              events={events}
              categories={categories}
              gates={gates}
              branding={authStatus.branding}
              openCreateInitially={openCreateEventModal}
              onResetCreateFlag={() => setOpenCreateEventModal(false)}
              onRefresh={loadCoreData}
              onSelectGenerateForEvent={(evId) => {
                setPreselectedEventForGen(evId);
                navigateTo('generate');
              }}
            />
          )}

          {activePage === 'generate' && (
            <GenerateTicketsView
              events={events}
              categories={categories}
              branding={authStatus.branding}
              preselectedEventId={preselectedEventForGen}
              onGenerated={async () => {
                await loadCoreData();
                setLiveRefreshKey((k) => k + 1);
              }}
              onViewAllTickets={() => navigateTo('tickets')}
            />
          )}

          {activePage === 'tickets' && (
            <TicketsView
              events={events}
              categories={categories}
              branding={authStatus.branding}
              liveRefreshKey={liveRefreshKey}
            />
          )}

          {activePage === 'sales' && (
            <SalesManagementView
              events={events}
              branding={authStatus.branding}
              liveRefreshKey={liveRefreshKey}
            />
          )}

          {activePage === 'scanner' && (
            <ScannerView
              user={user}
              gates={gates}
              onVerified={() => setLiveRefreshKey((k) => k + 1)}
            />
          )}

          {activePage === 'scanners' && <ScannerManagementView events={events} gates={gates} />}

          {activePage === 'situation-room' && (
            <SituationRoomView
              events={events}
              liveRefreshKey={liveRefreshKey}
              isFullscreen={situationFullscreen}
              onToggleFullscreen={() => setSituationFullscreen((f) => !f)}
            />
          )}

          {activePage === 'reports' && <ReportsView events={events} branding={authStatus.branding} />}

          {activePage === 'settings' && <SettingsView onSettingsUpdated={loadAuthStatus} />}
        </main>
      </div>
    </div>
  );
}
