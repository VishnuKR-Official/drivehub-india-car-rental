import { useEffect, useState } from 'react';
import { MapPin, Search, SlidersHorizontal, Star, RotateCcw } from 'lucide-react';
import type { CityHub, Vehicle, VehicleCategory } from '../shared/types.ts';
import { api } from '../lib/api.ts';
import { MediaImage } from './MediaImage.tsx';
import { formatINRFromPaise, vehicleStatusLabel } from '../lib/format.ts';

interface SearchFiltersState {
  cityId: string;
  category: string;
  startDate: string;
  endDate: string;
}

interface SearchScreenProps {
  cities: CityHub[];
  initialFilters: SearchFiltersState;
  onOpenCityPicker: () => void;
  onCityChange: (cityId: string) => void;
  onSelectVehicle: (vehicleId: string, dates: { startDate: string; endDate: string }) => void;
}

const CATEGORY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'Hatchback', label: 'Hatchback' },
  { value: 'Sedan', label: 'Sedan' },
  { value: 'SUV', label: 'SUV' },
  { value: 'MUV', label: 'MUV' },
  { value: 'EV', label: 'EV' },
  { value: 'Luxury', label: 'Luxury' },
];

export function SearchScreen({
  cities,
  initialFilters,
  onOpenCityPicker,
  onCityChange,
  onSelectVehicle,
}: SearchScreenProps) {
  const [search, setSearch] = useState('');
  const [cityId, setCityId] = useState(initialFilters.cityId || 'all');
  const [category, setCategory] = useState<string>(initialFilters.category || 'all');
  const [transmission, setTransmission] = useState('all');
  const [fuelType, setFuelType] = useState('all');
  const [feature, setFeature] = useState('all');
  const [startDate, setStartDate] = useState(initialFilters.startDate || '');
  const [endDate, setEndDate] = useState(initialFilters.endDate || '');
  const [minSeats, setMinSeats] = useState(0);
  const [maxPriceRupees, setMaxPriceRupees] = useState(12000);
  const [sort, setSort] = useState('featured');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setCityId(initialFilters.cityId || 'all');
    setCategory(initialFilters.category || 'all');
    if (initialFilters.startDate) setStartDate(initialFilters.startDate);
    if (initialFilters.endDate) setEndDate(initialFilters.endDate);
  }, [initialFilters.cityId, initialFilters.category, initialFilters.startDate, initialFilters.endDate]);

  const selectedCity = cities.find((c) => c.id === cityId);
  const cityUnavailable = Boolean(selectedCity && selectedCity.serviceAvailability !== 'available');

  useEffect(() => {
    if (cityUnavailable) {
      setVehicles([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const res = await api.getVehicles({
          cityId,
          category,
          transmission,
          fuelType,
          feature,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          minSeats: minSeats > 0 ? minSeats : undefined,
          maxPricePaise: maxPriceRupees * 100,
          search,
          sort,
        });
        if (active) setVehicles(res.vehicles);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load vehicles.');
      } finally {
        if (active) setLoading(false);
      }
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cityId, category, transmission, fuelType, feature, startDate, endDate, minSeats, maxPriceRupees, search, sort, cityUnavailable]);

  function resetFilters() {
    setSearch('');
    setCityId('all');
    onCityChange('all');
    setCategory('all');
    setTransmission('all');
    setFuelType('all');
    setFeature('all');
    setStartDate('');
    setEndDate('');
    setMinSeats(0);
    setMaxPriceRupees(12000);
    setSort('featured');
  }

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            {selectedCity ? `Cars in ${selectedCity.name}` : 'Search Indian fleet'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {selectedCity?.activeDealerName
              ? `Operated exclusively by ${selectedCity.activeDealerName} · ${selectedCity.pickupInfo}`
              : 'Showing vehicles from approved active dealers only.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCityPicker}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
        >
          <MapPin className="h-4 w-4 text-blue-700" aria-hidden="true" />
          {selectedCity ? selectedCity.name : 'Choose city'}
        </button>
      </div>

      {/* Filters */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Tata, Innova, KL-07, Bengaluru..."
              className="h-11 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={transmission}
              onChange={(e) => setTransmission(e.target.value)}
              aria-label="Filter by transmission"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="all">Any transmission</option>
              <option value="Automatic">Automatic</option>
              <option value="Manual">Manual</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={fuelType}
              onChange={(e) => setFuelType(e.target.value)}
              aria-label="Filter by fuel"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="all">Any fuel</option>
              <option value="Petrol">Petrol</option>
              <option value="Diesel">Diesel</option>
              <option value="Electric">Electric</option>
              <option value="Hybrid">Hybrid</option>
              <option value="CNG">CNG</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={minSeats}
              onChange={(e) => setMinSeats(Number(e.target.value))}
              aria-label="Minimum seats"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value={0}>Any seating</option>
              <option value={5}>5+ seats</option>
              <option value={7}>7+ seats</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort results"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="featured">Recommended</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
              <option value="rating">Highest rated</option>
              <option value="year">Newest</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Pickup date (availability)</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Return date (availability)</label>
            <input
              type="date"
              min={startDate || undefined}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Feature filter</label>
            <select
              value={feature}
              onChange={(e) => setFeature(e.target.value)}
              aria-label="Filter by feature"
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="all">Any feature</option>
              <option value="Fast charging">Fast charging</option>
              <option value="Sunroof">Sunroof</option>
              <option value="ADAS">ADAS</option>
              <option value="Rear camera">Rear camera</option>
              <option value="Cruise control">Cruise control</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCategory(opt.value as 'all' | VehicleCategory)}
                className={`min-h-[34px] rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  category === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-3 text-xs text-slate-600">
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>Max/day</span>
              <input
                type="range"
                min={1500}
                max={12000}
                step={250}
                value={maxPriceRupees}
                onChange={(e) => setMaxPriceRupees(Number(e.target.value))}
                className="w-28 accent-blue-700"
              />
              <span className="w-20 font-mono font-semibold text-slate-900 tabular-nums">
                {formatINRFromPaise(maxPriceRupees * 100)}
              </span>
            </label>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {cityUnavailable && selectedCity ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="text-xl font-semibold text-slate-900">
            DriveHub is coming soon to {selectedCity.name}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            No approved partner dealer is currently assigned to {selectedCity.name}, {selectedCity.state}. Customers can only book in cities with an active dealer assignment.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenCityPicker}
              className="h-10 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800"
            >
              Choose a live city
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="h-10 rounded-lg border border-slate-200 px-5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Show all live cars
            </button>
          </div>
        </div>
      ) : loading ? (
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
      ) : vehicles.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="text-lg font-semibold text-slate-900">No vehicles match your filters</h2>
          <p className="mt-2 text-sm text-slate-600">
            Try raising your INR daily budget or picking another active city hub.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-5 h-10 rounded-lg bg-blue-700 px-5 text-sm font-medium text-white hover:bg-blue-800"
          >
            Reset all filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {vehicles.map((vehicle) => {
            const st = vehicleStatusLabel(vehicle.status);
            return (
              <article
                key={vehicle.id}
                onClick={() =>
                  onSelectVehicle(vehicle.id, {
                    startDate: startDate || initialFilters.startDate,
                    endDate: endDate || initialFilters.endDate,
                  })
                }
                className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="aspect-[4/3] overflow-hidden bg-slate-100">
                  <MediaImage
                    src={vehicle.imageUrl}
                    alt={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    fallbackTitle={`${vehicle.make} ${vehicle.model}`}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="truncate">
                      {vehicle.cityName} · {vehicle.category}
                    </span>
                    <span className={`shrink-0 font-medium ${st.colorClass}`}>{st.text}</span>
                  </div>

                  <div className="mt-2 flex items-baseline justify-between gap-3">
                    <h2 className="truncate text-base font-semibold text-slate-900">
                      {vehicle.year} {vehicle.make} {vehicle.model}
                    </h2>
                    <span className="shrink-0 font-mono text-base font-semibold text-slate-900 tabular-nums">
                      {formatINRFromPaise(vehicle.dailyRatePaise)}
                      <span className="text-xs font-normal text-slate-500">/d</span>
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600">
                    {vehicle.fuelType} · {vehicle.transmission} · {vehicle.seats} seats · {vehicle.efficiencyLabel}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Dealer: {vehicle.dealerName} · Deposit {formatINRFromPaise(vehicle.securityDepositPaise)}
                  </p>

                  <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-3.5 text-xs">
                    <span className="inline-flex items-center gap-1 text-slate-700 tabular-nums">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                      {vehicle.rating.toFixed(1)} ({vehicle.tripCount} trips)
                    </span>
                    <span className="font-semibold text-blue-700 group-hover:underline">Reserve</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
