import { useState, type FormEvent } from 'react';
import { ArrowRight, MapPin, ShieldCheck, Clock, IndianRupee } from 'lucide-react';
import type { CityHub, Vehicle, VehicleCategory } from '../shared/types.ts';
import { MediaImage } from './MediaImage.tsx';
import { HERO_IMAGE_URL, addDaysIST, formatINRFromPaise } from '../lib/format.ts';

interface HomeScreenProps {
  cities: CityHub[];
  selectedCityId: string;
  featuredVehicles: Vehicle[];
  loading: boolean;
  onOpenCityPicker: () => void;
  onSearch: (filters: {
    cityId: string;
    startDate: string;
    endDate: string;
    category: string;
  }) => void;
  onSelectVehicle: (vehicleId: string) => void;
  onOpenDealer: () => void;
}

const CATEGORIES: Array<{ value: 'all' | VehicleCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'Hatchback', label: 'Hatchback' },
  { value: 'Sedan', label: 'Sedan' },
  { value: 'SUV', label: 'SUV' },
  { value: 'MUV', label: 'MUV' },
  { value: 'EV', label: 'EV' },
  { value: 'Luxury', label: 'Luxury' },
];

export function HomeScreen({
  cities,
  selectedCityId,
  featuredVehicles,
  loading,
  onOpenCityPicker,
  onSearch,
  onSelectVehicle,
  onOpenDealer,
}: HomeScreenProps) {
  const [startDate, setStartDate] = useState(addDaysIST(2));
  const [endDate, setEndDate] = useState(addDaysIST(5));
  const [category, setCategory] = useState<'all' | VehicleCategory>('all');

  const liveCities = cities.filter((c) => c.serviceAvailability === 'available');
  const selectedCity = cities.find((c) => c.id === selectedCityId);
  const popularCities = cities.filter((c) => c.popular).slice(0, 10);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    onSearch({ cityId: selectedCityId, startDate, endDate, category });
  }

  return (
    <div className="space-y-14 pb-12">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-slate-950 text-white shadow-xl">
        <div className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full bg-emerald-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 -bottom-24 h-72 w-72 rounded-full bg-amber-500/15 blur-3xl" />
        <div className="relative grid items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-6 sm:p-10 lg:col-span-6 lg:p-12">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-300 tabular-nums">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                {cities.length} Indian cities listed · {liveCities.length} live with verified dealers
              </p>
              <h1 className="mt-4 text-balance text-3xl font-bold tracking-tight text-white sm:text-5xl sm:leading-[1.06]">
                Car rental across India,{' '}
                <span className="bg-gradient-to-r from-emerald-400 via-teal-300 to-amber-300 bg-clip-text text-transparent">
                  booked in rupees.
                </span>
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-300">
                Each live city is operated exclusively by one approved DriveHub partner dealer, with transparent INR pricing, GST invoices, and refundable security deposits.
              </p>

              <div className="mt-5 flex flex-wrap gap-4 text-xs font-medium text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  1 Exclusive Dealer / City
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <IndianRupee className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  GST SAC 996601 Invoices
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  15-Min Instant Holds
                </span>
              </div>
            </div>

            <form onSubmit={handleSearchSubmit} className="mt-8 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-inner">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <span className="block text-xs font-medium text-slate-300">City across India</span>
                  <button
                    type="button"
                    onClick={onOpenCityPicker}
                    className="mt-1.5 flex h-11 w-full items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-3 text-left text-sm text-white hover:border-emerald-400"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <MapPin className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span className="truncate font-medium">
                        {selectedCity
                          ? `${selectedCity.name}, ${selectedCity.state}`
                          : 'All live Indian cities'}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-emerald-400">Change city</span>
                  </button>
                </div>

                <div>
                  <label htmlFor="home-start" className="block text-xs font-medium text-slate-300">
                    Pickup date (IST)
                  </label>
                  <input
                    id="home-start"
                    type="date"
                    value={startDate}
                    min={addDaysIST(0)}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setStartDate(nextStart);
                      if (nextStart && endDate && nextStart > endDate) {
                        setEndDate(nextStart);
                      }
                    }}
                    className="mt-1.5 h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="home-end" className="block text-xs font-medium text-slate-300">
                    Return date (IST)
                  </label>
                  <input
                    id="home-end"
                    type="date"
                    value={endDate}
                    min={startDate || addDaysIST(1)}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {CATEGORIES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setCategory(item.value)}
                    className={`min-h-[34px] rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                      category === item.value
                        ? 'bg-emerald-500 text-slate-950 font-semibold'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-6 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 whitespace-nowrap"
                >
                  Search cars
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenDealer}
                  className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-700 bg-slate-950/60 px-4 text-sm font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800 whitespace-nowrap"
                >
                  Partner as dealer
                </button>
              </div>
            </form>
          </div>

          <div className="relative min-h-[280px] lg:col-span-6 lg:min-h-[540px]">
            <MediaImage
              src={HERO_IMAGE_URL}
              alt="Silver luxury SUV parked overlooking a sunlit coastal highway"
              fallbackTitle="DriveHub India"
              className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent lg:bg-gradient-to-r lg:from-slate-950/60 lg:via-transparent lg:to-transparent" />
            <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-2xl border border-white/15 bg-slate-950/75 p-4 backdrop-blur-md sm:inset-x-6 sm:bottom-6 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-white">
                    Toyota Innova Hycross & Hyundai Ioniq 5
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300 tabular-nums">
                    Kochi · Bengaluru · Mumbai · Starting ₹1,950/day
                  </p>
                </div>
                <span className="rounded-full bg-amber-400/15 px-3 py-1 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-400/30">
                  UPI, Cards & Net Banking
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Featured fleet */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Featured fleet</h2>
            <p className="mt-1 text-sm text-slate-600">
              Verified vehicles operated by active city-assigned dealers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSearch({ cityId: 'all', startDate, endDate, category: 'all' })}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
          >
            Browse all vehicles
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="aspect-[4/3] animate-pulse bg-slate-200" />
                <div className="space-y-3 p-5">
                  <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200" />
                  <div className="h-5 w-3/4 animate-pulse rounded bg-slate-200" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {featuredVehicles.slice(0, 6).map((vehicle) => (
              <article
                key={vehicle.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectVehicle(vehicle.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectVehicle(vehicle.id);
                  }
                }}
                className="group cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <div className="aspect-[4/3] overflow-hidden bg-slate-100">
                  <MediaImage
                    src={vehicle.imageUrl}
                    alt={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    fallbackTitle={`${vehicle.make} ${vehicle.model}`}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="p-5">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{vehicle.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{vehicle.cityName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{vehicle.registrationNumber}</span>
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-3">
                    <h3 className="truncate text-base font-semibold text-slate-900">
                      {vehicle.make} {vehicle.model}
                    </h3>
                    <span className="shrink-0 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {formatINRFromPaise(vehicle.dailyRatePaise)}/d
                    </span>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                    <span>
                      {vehicle.fuelType} · {vehicle.efficiencyLabel}
                    </span>
                    <span className="font-medium text-blue-700 group-hover:underline">View details</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Popular Indian cities */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              Popular Indian cities
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Cities without an assigned partner dealer show as coming soon until launch.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCityPicker}
            className="text-sm font-medium text-blue-700 hover:underline whitespace-nowrap"
          >
            View all {cities.length} cities
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {popularCities.map((city) => {
            const isAvailable = city.serviceAvailability === 'available';
            return (
              <button
                key={city.id}
                type="button"
                onClick={() => onSearch({ cityId: city.id, startDate, endDate, category: 'all' })}
                className="flex flex-col items-start justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/20"
              >
                <div>
                  <span className="font-mono text-xs font-medium text-blue-700">{city.stateCode}</span>
                  <h3 className="mt-1 text-base font-semibold text-slate-900">{city.name}</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {city.activeDealerName || city.state}
                  </p>
                </div>
                <p
                  className={`mt-4 text-xs font-medium tabular-nums ${
                    isAvailable ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {isAvailable
                    ? `${city.availableCount ?? 0} cars available`
                    : 'Coming soon'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Standards strip */}
      <section className="grid grid-cols-1 gap-6 border-t border-slate-200 pt-10 md:grid-cols-3">
        <div className="space-y-2">
          <IndianRupee className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h3 className="text-base font-semibold text-slate-900">Transparent INR & GST quotes</h3>
          <p className="text-sm leading-relaxed text-slate-600">
            CGST/SGST or IGST, delivery fee, and refundable security deposit are itemized separately before checkout.
          </p>
        </div>
        <div className="space-y-2">
          <ShieldCheck className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h3 className="text-base font-semibold text-slate-900">Exclusive city operators</h3>
          <p className="text-sm leading-relaxed text-slate-600">
            Every live city has one approved DriveHub partner dealer accountable for vehicle quality and pickup support.
          </p>
        </div>
        <div className="space-y-2">
          <Clock className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h3 className="text-base font-semibold text-slate-900">Razorpay-ready checkout</h3>
          <p className="text-sm leading-relaxed text-slate-600">
            Built for UPI, credit/debit cards, net banking, and Indian wallets with server-verified webhooks.
          </p>
        </div>
      </section>
    </div>
  );
}
