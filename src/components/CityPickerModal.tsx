import { useMemo, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import type { CityHub } from '../shared/types.ts';

interface CityPickerModalProps {
  open: boolean;
  cities: CityHub[];
  selectedCityId: string;
  onClose: () => void;
  onSelectCity: (cityId: string) => void;
}

export function CityPickerModal({
  open,
  cities,
  selectedCityId,
  onClose,
  onSelectCity,
}: CityPickerModalProps) {
  const [query, setQuery] = useState('');
  const [selectedState, setSelectedState] = useState('ALL');

  const states = useMemo(() => {
    const set = new Set<string>();
    cities.forEach((c) => set.add(c.state));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [cities]);

  const popularCities = useMemo(() => cities.filter((c) => c.popular), [cities]);

  const filteredCities = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cities.filter((c) => {
      if (selectedState !== 'ALL' && c.state !== selectedState) return false;
      if (!q) return true;
      return `${c.name} ${c.state} ${c.stateCode} ${c.regionTag || ''}`.toLowerCase().includes(q);
    });
  }, [cities, query, selectedState]);

  const groupedByState = useMemo(() => {
    const groups = new Map<string, CityHub[]>();
    for (const city of filteredCities) {
      const list = groups.get(city.state) || [];
      list.push(city);
      groups.set(city.state, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredCities]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="city-picker-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
          <div>
            <h2 id="city-picker-title" className="text-xl font-semibold tracking-tight text-slate-900">
              Select an Indian city
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Browse {cities.length} cities across India. Live availability depends on an active assigned dealer.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close city picker"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 border-b border-slate-100 px-5 py-4 sm:grid-cols-12 sm:px-6">
          <div className="relative sm:col-span-7">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Kochi, Bengaluru, Mumbai, Delhi NCR..."
              className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-5">
            <select
              value={selectedState}
              onChange={(e) => setSelectedState(e.target.value)}
              aria-label="Filter cities by state"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All states & union territories</option>
              {states.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
          {query === '' && selectedState === 'ALL' && (
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-500">Popular cities</h3>
                <button
                  type="button"
                  onClick={() => {
                    onSelectCity('all');
                    onClose();
                  }}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Show all live cities
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {popularCities.map((city) => {
                  const isAvailable = city.serviceAvailability === 'available';
                  const active = selectedCityId === city.id;
                  return (
                    <button
                      key={city.id}
                      type="button"
                      onClick={() => {
                        onSelectCity(city.id);
                        onClose();
                      }}
                      className={`rounded-xl border p-3 text-left transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/50'
                          : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
                        <span className="truncate">{city.name}</span>
                      </div>
                      <p
                        className={`mt-1 text-xs tabular-nums ${
                          isAvailable ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {isAvailable ? `${city.availableCount ?? 0} cars live` : 'Coming soon'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {groupedByState.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              No Indian cities match your search.
            </p>
          ) : (
            <div className="space-y-5">
              {groupedByState.map(([stateName, stateCities]) => (
                <section key={stateName} className="space-y-2">
                  <h3 className="border-b border-slate-100 pb-1.5 text-xs font-semibold text-slate-500">
                    {stateName} ({stateCities.length})
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {stateCities.map((city) => {
                      const isAvailable = city.serviceAvailability === 'available';
                      const active = selectedCityId === city.id;
                      return (
                        <button
                          key={city.id}
                          type="button"
                          onClick={() => {
                            onSelectCity(city.id);
                            onClose();
                          }}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50/50'
                              : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">{city.name}</p>
                            <p className="truncate text-[11px] text-slate-500">
                              {city.regionTag ? `${city.regionTag} · ` : ''}
                              {city.stateCode}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 text-[11px] font-medium tabular-nums ${
                              isAvailable ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {isAvailable ? `${city.availableCount ?? 0} live` : 'Coming soon'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
