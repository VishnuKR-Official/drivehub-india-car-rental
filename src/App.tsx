import { useEffect, useState } from 'react';
import { CalendarCheck, Car, Home, LayoutDashboard, Mail, MapPin, Megaphone, Menu, Scale, Search, ShieldCheck, User, X } from 'lucide-react';
import { api, onApiStatus, setAuthToken } from './lib/api.ts';
import { StatusModal, type StatusModalState } from './components/StatusModal.tsx';
import { addDaysIST, formatINRFromPaise, formatRoleLabel } from './lib/format.ts';
import type { AuthStateResponse, Booking, CityHub, DealerOffer, UserProfile, Vehicle } from './shared/types.ts';
import { HomeScreen } from './components/HomeScreen.tsx';
import { SearchScreen } from './components/SearchScreen.tsx';
import { VehicleDetailsScreen } from './components/VehicleDetailsScreen.tsx';
import { BookingsScreen } from './components/BookingsScreen.tsx';
import { ProfileScreen } from './components/ProfileScreen.tsx';
import { DealerDashboardScreen } from './components/DealerDashboardScreen.tsx';
import { SuperAdminScreen } from './components/SuperAdminScreen.tsx';
import { ContactScreen } from './components/ContactScreen.tsx';
import { TermsScreen } from './components/TermsScreen.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { CityPickerModal } from './components/CityPickerModal.tsx';

type Screen = 'home' | 'search' | 'vehicle' | 'bookings' | 'profile' | 'dealer' | 'admin' | 'contact' | 'terms';

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [cities, setCities] = useState<CityHub[]>([]);
  const [featuredVehicles, setFeaturedVehicles] = useState<Vehicle[]>([]);
  const [offers, setOffers] = useState<DealerOffer[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [authState, setAuthState] = useState<AuthStateResponse>({
    superAdminClaimed: false,
    superAdminEnvConfigured: false,
    dealerEnvConfigured: false,
    paymentProvider: 'razorpay',
    paymentSandbox: true,
    razorpayKeyId: null,
    smsSandbox: true,
    encryptionConfigured: false,
    databaseEngine: 'sqlite_wal',
  });
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'dealer_apply' | 'admin'>('login');
  const [cityPickerOpen, setCityPickerOpen] = useState(false);

  const [searchFilters, setSearchFilters] = useState({
    cityId: 'all',
    category: 'all',
    startDate: addDaysIST(2),
    endDate: addDaysIST(5),
  });
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [highlightBookingId, setHighlightBookingId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [statusModal, setStatusModal] = useState<StatusModalState | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? '' : prev));
    }, 4500);
  }

  async function refreshPublicData(cityId = searchFilters.cityId) {
    const [citiesRes, vehiclesRes, offersRes] = await Promise.all([
      api.getCities(),
      api.getVehicles({ sort: 'featured' }),
      api.getOffers(cityId).catch(() => ({ offers: [] as DealerOffer[] })),
    ]);
    setCities(citiesRes.cities);
    setFeaturedVehicles(vehiclesRes.vehicles);
    setOffers(offersRes.offers);
  }

  async function refreshAuthState() {
    const state = await api.getAuthState();
    setAuthState(state);
  }

  useEffect(() => {
    Promise.all([refreshPublicData(), refreshAuthState()])
      .catch(() => {})
      .finally(() => setLoadingInitial(false));
  }, []);

  useEffect(() => {
    api.getOffers(searchFilters.cityId)
      .then((res) => setOffers(res.offers))
      .catch(() => {});
  }, [searchFilters.cityId]);

  useEffect(() => {
    return onApiStatus((err) => {
      if (err.status === 401) {
        setAuthToken(null, null);
        setCurrentUser(null);
      }
      setStatusModal({
        status: err.status,
        message: err.message,
      });
    });
  }, []);

  function navigateTo(next: Screen) {
    setScreen(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAuth(mode: 'login' | 'register' | 'dealer_apply' | 'admin') {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }

  function handleSearchFromHome(filters: {
    cityId: string;
    startDate: string;
    endDate: string;
    category: string;
  }) {
    setSearchFilters(filters);
    navigateTo('search');
  }

  function handleSelectVehicle(vehicleId: string, dates?: { startDate: string; endDate: string }) {
    if (dates) {
      setSearchFilters((prev) => ({ ...prev, startDate: dates.startDate, endDate: dates.endDate }));
    }
    setSelectedVehicleId(vehicleId);
    navigateTo('vehicle');
  }

  function handleBookingCreated(booking: Booking, note?: string) {
    setHighlightBookingId(booking.id);
    const isPaid = booking.paymentStatus === 'paid';
    showToast(note ? `Order ${booking.reference} created (pending payment).` : `Booking ${booking.reference} created.`);
    setStatusModal({
      status: 201,
      kind: 'success',
      badge: isPaid ? 'Payment Verified · Booking Confirmed' : 'Booking Order Created',
      title: isPaid
        ? `Booking ${booking.reference} Confirmed`
        : `Order ${booking.reference} Created (Pending Payment)`,
      message:
        note ||
        (isPaid
          ? 'Your payment has been verified on the server and your vehicle reservation is confirmed.'
          : 'Your booking order has been reserved. Complete payment verification from My Bookings to confirm handover.'),
      details: [
        { label: 'Booking Reference', value: booking.reference },
        { label: 'Vehicle', value: booking.vehicleTitle },
        { label: 'City Hub', value: booking.cityName },
        { label: 'Total Payable', value: formatINRFromPaise(booking.priceSnapshot.totalPayablePaise) },
        { label: 'Payment Status', value: booking.paymentStatus.replace(/_/g, ' ').toUpperCase() },
      ],
      cancelLabel: 'View My Bookings',
    });
    refreshPublicData().catch(() => {});
    navigateTo('bookings');
  }

  function handleLogout() {
    api.logout().catch(() => {});
    setAuthToken(null, null);
    setCurrentUser(null);
    showToast('Signed out.');
    if (screen === 'dealer' || screen === 'admin') {
      navigateTo('home');
    }
  }

  const navLinks: Array<{ id: Screen; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'search', label: 'Search' },
    { id: 'bookings', label: 'Bookings' },
    { id: 'dealer', label: 'Dealer' },
    { id: 'admin', label: 'Admin' },
    { id: 'contact', label: 'Contact' },
  ];

  const mobileTabs: Array<{ id: Screen; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'bookings', label: 'Bookings', icon: CalendarCheck },
    { id: 'dealer', label: 'Dealer', icon: LayoutDashboard },
    { id: 'admin', label: 'Admin', icon: ShieldCheck },
    { id: 'contact', label: 'Contact', icon: Mail },
  ];

  const sidebarLinks: Array<{ id: Screen; label: string; icon: typeof Home }> = [
    ...mobileTabs,
    { id: 'terms', label: 'Terms & Conditions', icon: Scale },
  ];

  const liveCitiesCount = cities.filter((c) => c.serviceAvailability === 'available').length;
  const selectedCityObj = cities.find((c) => c.id === searchFilters.cityId);

  const marqueeItems =
    offers.length === 0
      ? []
      : offers.length === 1
        ? [offers[0], offers[0], offers[0], offers[0]]
        : [...offers, ...offers];

  function handleOfferClick(offer: DealerOffer) {
    if (offer.cityId) {
      setSearchFilters((prev) => ({ ...prev, cityId: offer.cityId! }));
    }
    navigateTo('search');
    if (offer.promoCode) {
      showToast(`Offer applied: Use promo code ${offer.promoCode} at checkout.`);
    } else {
      showToast(`${offer.dealerName}: ${offer.title}`);
    }
  }

  return (
    <div className="flex min-h-screen bg-[#f8fafc] text-[#0b1120]">
      {/* Persistent Midnight Obsidian Sidebar (Desktop) + Slide-over (Mobile/Tablet) */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-950 text-slate-200 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
          <button
            type="button"
            onClick={() => {
              navigateTo('home');
              setSidebarOpen(false);
            }}
            className="flex items-center gap-2.5 text-left"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/30">
              <Car className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <span className="block font-display text-base font-bold tracking-tight text-white">DriveHub</span>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-emerald-400">India Mobility</span>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Marketplace
            </p>
            {sidebarLinks.map((item) => {
              const Icon = item.icon;
              const active = screen === item.id || (screen === 'vehicle' && item.id === 'search');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    navigateTo(item.id);
                    setSidebarOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-emerald-400' : 'text-slate-400'}`} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="text-[11px] font-semibold text-slate-300">Active Hub Filter</p>
            <button
              type="button"
              onClick={() => {
                setCityPickerOpen(true);
                setSidebarOpen(false);
              }}
              className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-2 text-left text-xs text-slate-200 hover:border-emerald-500/60"
            >
              <span className="flex items-center gap-1.5 truncate">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                <span className="truncate">{selectedCityObj ? selectedCityObj.name : 'All Live Cities'}</span>
              </span>
              <span className="text-[10px] font-semibold text-emerald-400">Change</span>
            </button>
            <p className="mt-2 text-[11px] text-slate-400 tabular-nums">
              {liveCitiesCount} live hubs · {cities.length} listed
            </p>
          </div>
        </div>

        <div className="border-t border-slate-800/80 p-3.5">
          {currentUser ? (
            <div className="space-y-2.5 rounded-xl bg-slate-900/80 p-3">
              <button
                type="button"
                onClick={() => {
                  navigateTo('profile');
                  setSidebarOpen(false);
                }}
                className="flex w-full items-center gap-2.5 text-left"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                  <User className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">{currentUser.name}</p>
                  <p className="text-[10px] font-medium text-emerald-400">{formatRoleLabel(currentUser.role)}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleLogout();
                  setSidebarOpen(false);
                }}
                className="w-full rounded-lg border border-slate-700 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                openAuth('login');
                setSidebarOpen(false);
              }}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Sign in / Register
            </button>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open menu"
                className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 lg:hidden"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-950 text-emerald-400">
                  <Car className="h-4 w-4" aria-hidden="true" />
                </span>
                DriveHub
              </button>
              <button
                type="button"
                onClick={() => setCityPickerOpen(true)}
                className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-emerald-400 hover:bg-white sm:inline-flex"
              >
                <MapPin className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>{selectedCityObj ? `${selectedCityObj.name}, ${selectedCityObj.stateCode}` : 'All India Hubs'}</span>
              </button>
            </div>

            <nav className="hidden items-center gap-6 md:flex lg:hidden" aria-label="Primary">
              {navLinks.map((item) => {
                const active = screen === item.id || (screen === 'vehicle' && item.id === 'search');
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`border-b-2 py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'border-emerald-600 text-slate-900'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {marqueeItems.length > 0 && (
              <div
                aria-label="Dealer offers and announcements"
                className="hidden min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-full border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white shadow-sm lg:flex"
              >
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  <Megaphone className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  Offers
                </span>
                <div className="relative min-w-0 flex-1 overflow-hidden">
                  <div className="animate-offer-marquee items-center gap-8">
                    {marqueeItems.map((offer, idx) => (
                      <button
                        key={`${offer.id}-${idx}`}
                        type="button"
                        onClick={() => handleOfferClick(offer)}
                        className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-left text-xs text-slate-200 transition-colors hover:text-emerald-300"
                      >
                        <span className="rounded bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-950">
                          {offer.badgeText}
                        </span>
                        <span className="font-medium">{offer.title}</span>
                        {offer.cityName && (
                          <span className="text-[11px] text-slate-400">· {offer.cityName}</span>
                        )}
                        {offer.promoCode && (
                          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                            {offer.promoCode}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500">— {offer.dealerName}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0">
              {currentUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => navigateTo('profile')}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-950 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <span>{currentUser.name.split(' ')[0]}</span>
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      {formatRoleLabel(currentUser.role)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => openAuth('login')}
                  className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  Sign in
                </button>
              )}
            </div>
          </div>
          {marqueeItems.length > 0 && (
            <div className="border-t border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white lg:hidden">
              <div className="mx-auto flex max-w-7xl items-center gap-2 overflow-hidden">
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  <Megaphone className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  Offers
                </span>
                <div className="relative min-w-0 flex-1 overflow-hidden">
                  <div className="animate-offer-marquee items-center gap-8">
                    {marqueeItems.map((offer, idx) => (
                      <button
                        key={`m-${offer.id}-${idx}`}
                        type="button"
                        onClick={() => handleOfferClick(offer)}
                        className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-left text-xs text-slate-200 hover:text-emerald-300"
                      >
                        <span className="rounded bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-950">
                          {offer.badgeText}
                        </span>
                        <span className="font-medium">{offer.title}</span>
                        {offer.promoCode && (
                          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                            {offer.promoCode}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-20 sm:px-6 md:pb-12 lg:px-8">
        {toast && (
          <div role="status" className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 shadow-sm">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast('')}
              aria-label="Dismiss notification"
              className="rounded-md p-1 text-emerald-700 hover:bg-emerald-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {screen === 'home' && (
          <HomeScreen
            cities={cities}
            selectedCityId={searchFilters.cityId}
            featuredVehicles={featuredVehicles}
            loading={loadingInitial}
            onOpenCityPicker={() => setCityPickerOpen(true)}
            onSearch={handleSearchFromHome}
            onSelectVehicle={(id) => handleSelectVehicle(id)}
            onOpenDealer={() => navigateTo('dealer')}
          />
        )}

        {screen === 'search' && (
          <SearchScreen
            cities={cities}
            initialFilters={searchFilters}
            onOpenCityPicker={() => setCityPickerOpen(true)}
            onCityChange={(cityId) => setSearchFilters((prev) => ({ ...prev, cityId }))}
            onSelectVehicle={handleSelectVehicle}
          />
        )}

        {screen === 'vehicle' && selectedVehicleId && (
          <VehicleDetailsScreen
            vehicleId={selectedVehicleId}
            initialStartDate={searchFilters.startDate}
            initialEndDate={searchFilters.endDate}
            currentUser={currentUser}
            authState={authState}
            onBack={() => navigateTo('search')}
            onRequireAuth={() => openAuth('login')}
            onBookingCreated={handleBookingCreated}
            onNotifyModal={(modal) => setStatusModal(modal)}
          />
        )}

        {screen === 'bookings' && (
          <BookingsScreen
            currentUser={currentUser}
            highlightBookingId={highlightBookingId}
            onRequireAuth={() => openAuth('login')}
            onBrowseFleet={() => navigateTo('search')}
            onClearHighlight={() => setHighlightBookingId(null)}
            onNotifyModal={(modal) => setStatusModal(modal)}
          />
        )}

        {screen === 'profile' && (
          <ProfileScreen
            currentUser={currentUser}
            cities={cities}
            onRequireAuth={() => openAuth('login')}
            onUserUpdated={(user) => {
              setCurrentUser(user);
              showToast('Profile saved.');
            }}
            onLogout={handleLogout}
            onOpenDealer={() => navigateTo('dealer')}
            onOpenAdmin={() => navigateTo('admin')}
          />
        )}

        {screen === 'dealer' && (
          <DealerDashboardScreen
            currentUser={currentUser}
            onRequireDealerAuth={() => openAuth('dealer_apply')}
            onDataChanged={refreshPublicData}
          />
        )}

        {screen === 'admin' && (
          <SuperAdminScreen
            currentUser={currentUser}
            authState={authState}
            onRequireAdminAuth={() => openAuth('admin')}
            onDataChanged={refreshPublicData}
            onAuthStateChange={refreshAuthState}
          />
        )}

        {screen === 'contact' && <ContactScreen currentUser={currentUser} />}

        {screen === 'terms' && <TermsScreen />}
      </main>

      <footer className="hidden border-t border-slate-800 bg-slate-950 text-slate-300 md:block">
        <div className="mx-auto max-w-7xl px-6 py-10 lg:px-8">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-slate-950">
                  <Car className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="font-display text-base font-bold text-white">DriveHub India</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                India-first multi-city self-drive car rental marketplace with city-exclusive verified dealers, transparent INR pricing, and GST-compliant invoicing.
              </p>
              <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                {liveCitiesCount} Live Hubs · {cities.length} Cities
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Explore</h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li><button type="button" onClick={() => navigateTo('home')} className="hover:text-emerald-400">Home</button></li>
                <li><button type="button" onClick={() => navigateTo('search')} className="hover:text-emerald-400">Browse Fleet</button></li>
                <li><button type="button" onClick={() => navigateTo('bookings')} className="hover:text-emerald-400">My Bookings</button></li>
                <li><button type="button" onClick={() => setCityPickerOpen(true)} className="hover:text-emerald-400">Indian City Hubs</button></li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Partners & Operations</h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li><button type="button" onClick={() => openAuth('dealer_apply')} className="hover:text-emerald-400">Partner as Dealer</button></li>
                <li><button type="button" onClick={() => navigateTo('dealer')} className="hover:text-emerald-400">Dealer Console</button></li>
                <li><button type="button" onClick={() => navigateTo('admin')} className="hover:text-emerald-400">Super Admin Console</button></li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Support & Compliance</h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li><button type="button" onClick={() => navigateTo('contact')} className="hover:text-emerald-400">Contact & Support</button></li>
                <li><button type="button" onClick={() => navigateTo('terms')} className="hover:text-emerald-400">Terms & Conditions</button></li>
                <li><button type="button" onClick={() => navigateTo('profile')} className="hover:text-emerald-400">Account & KYC</button></li>
                <li className="text-slate-500">Currency: INR (₹) · Timezone: IST</li>
                <li className="text-slate-500">GST SAC 996601 Ready</li>
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-6 text-xs text-slate-500">
            <span>© {new Date().getFullYear()} DriveHub India. Multi-City Car Rental Marketplace.</span>
            <span>Secured with AES-256-GCM KYC Encryption & SQLite WAL</span>
          </div>
        </div>
      </footer>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-6 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = screen === item.id || (screen === 'vehicle' && item.id === 'search');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <CityPickerModal
        open={cityPickerOpen}
        cities={cities}
        selectedCityId={searchFilters.cityId}
        onClose={() => setCityPickerOpen(false)}
        onSelectCity={(cityId) => {
          setSearchFilters((prev) => ({ ...prev, cityId }));
          if (screen === 'home' && cityId !== 'all') {
            navigateTo('search');
          }
        }}
      />

      <AuthModal
        key={authModalOpen ? authModalMode : 'closed'}
        open={authModalOpen}
        initialMode={authModalMode}
        authState={authState}
        cities={cities}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          showToast(`Welcome, ${user.name}! Signed in as ${formatRoleLabel(user.role)}.`);
          setStatusModal({
            status: 200,
            kind: 'welcome',
            badge: `Welcome · ${formatRoleLabel(user.role)}`,
            title: `Welcome, ${user.name}!`,
            message:
              user.role === 'SUPER_ADMIN'
                ? 'You are signed in as Super Admin. You have full platform governance access.'
                : user.role.startsWith('DEALER_')
                  ? 'You are signed in to your Dealership Console. Manage your fleet, bookings, KYC reviews, and offers.'
                  : 'You are signed in to DriveHub India. Select your city hub and reserve your self-drive car with transparent INR pricing.',
            details: [
              { label: 'Account Name', value: user.name },
              { label: 'Role', value: formatRoleLabel(user.role) },
              { label: 'Email', value: user.email },
            ],
            cancelLabel: 'Continue',
          });
          if (user.role === 'SUPER_ADMIN') navigateTo('admin');
          else if (authModalMode === 'dealer_apply') navigateTo('dealer');
        }}
        onAuthStateChange={refreshAuthState}
      />

      <StatusModal
        modal={statusModal}
        onClose={() => setStatusModal(null)}
        onSignIn={() => openAuth('login')}
      />
    </div>
  );
}
