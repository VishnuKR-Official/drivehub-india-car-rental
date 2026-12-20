import { useEffect, useState } from 'react';
import { CalendarCheck, Home, LayoutDashboard, Mail, Search, ShieldCheck, X } from 'lucide-react';
import { api, onApiStatus, setAuthToken } from './lib/api.ts';
import { StatusModal, type StatusModalState } from './components/StatusModal.tsx';
import { addDaysIST, formatRoleLabel } from './lib/format.ts';
import type { AuthStateResponse, Booking, CityHub, UserProfile, Vehicle } from './shared/types.ts';
import { HomeScreen } from './components/HomeScreen.tsx';
import { SearchScreen } from './components/SearchScreen.tsx';
import { VehicleDetailsScreen } from './components/VehicleDetailsScreen.tsx';
import { BookingsScreen } from './components/BookingsScreen.tsx';
import { ProfileScreen } from './components/ProfileScreen.tsx';
import { DealerDashboardScreen } from './components/DealerDashboardScreen.tsx';
import { SuperAdminScreen } from './components/SuperAdminScreen.tsx';
import { ContactScreen } from './components/ContactScreen.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { CityPickerModal } from './components/CityPickerModal.tsx';

type Screen = 'home' | 'search' | 'vehicle' | 'bookings' | 'profile' | 'dealer' | 'admin' | 'contact';

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [cities, setCities] = useState<CityHub[]>([]);
  const [featuredVehicles, setFeaturedVehicles] = useState<Vehicle[]>([]);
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

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? '' : prev));
    }, 4500);
  }

  async function refreshPublicData() {
    const [citiesRes, vehiclesRes] = await Promise.all([
      api.getCities(),
      api.getVehicles({ sort: 'featured' }),
    ]);
    setCities(citiesRes.cities);
    setFeaturedVehicles(vehiclesRes.vehicles);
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
    showToast(note ? `Order ${booking.reference} created (pending payment).` : `Booking ${booking.reference} created.`);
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

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F8FA] text-[#111827]">
      {/* 3-zone header contract */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => navigateTo('home')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            DriveHub
          </button>

          <nav className="hidden items-center gap-7 md:flex" aria-label="Primary">
            {navLinks.map((item) => {
              const active = screen === item.id || (screen === 'vehicle' && item.id === 'search');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`border-b-2 py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'border-blue-700 text-slate-900'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {currentUser ? (
              <>
                <button
                  type="button"
                  onClick={() => navigateTo('profile')}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <span>{currentUser.name.split(' ')[0]}</span>
                  <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-slate-100">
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
                className="h-9 rounded-lg bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-20 sm:px-6 md:pb-10 lg:px-8">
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
          />
        )}

        {screen === 'bookings' && (
          <BookingsScreen
            currentUser={currentUser}
            highlightBookingId={highlightBookingId}
            onRequireAuth={() => openAuth('login')}
            onBrowseFleet={() => navigateTo('search')}
            onClearHighlight={() => setHighlightBookingId(null)}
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
      </main>

      <footer className="hidden border-t border-slate-200 bg-white md:block">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5 text-xs text-slate-500 lg:px-8">
          <span>DriveHub India · Multi-City Car Rental</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => navigateTo('contact')}
              className="font-medium text-blue-700 hover:underline"
            >
              Contact & Support
            </button>
            <span>
              {cities.length} cities across India · INR (₹) · IST (Asia/Kolkata)
            </span>
          </div>
        </div>
      </footer>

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
                active ? 'text-blue-700' : 'text-slate-500 hover:text-slate-900'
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
