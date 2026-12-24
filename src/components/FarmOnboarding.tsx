import React, { useState } from 'react';
import { AREA_UNITS, createSampleFarm } from '../data/simulationData';
import { AreaUnit, FarmProfile } from '../types/arvum';

interface FarmOnboardingProps {
  onComplete: (farm: FarmProfile, loadSampleFields: boolean) => void;
}

export const FarmOnboarding: React.FC<FarmOnboardingProps> = ({ onComplete }) => {
  const [name, setName] = useState('');
  const [country, setCountry] = useState('India');
  const [stateName, setStateName] = useState('Maharashtra');
  const [district, setDistrict] = useState('Nashik');
  const [village, setVillage] = useState('');
  const [coordinates, setCoordinates] = useState('');
  const [areaValue, setAreaValue] = useState('4.5');
  const [areaUnit, setAreaUnit] = useState<AreaUnit>('Hectares');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedArea = parseFloat(areaValue);
    if (!name.trim()) {
      setError('Please enter a farm name.');
      return;
    }
    if (!village.trim()) {
      setError('Please enter your village or locality.');
      return;
    }
    if (Number.isNaN(parsedArea) || parsedArea <= 0) {
      setError('Please enter a valid positive land area.');
      return;
    }
    setError('');
    onComplete(
      {
        name: name.trim(),
        country: country.trim() || 'India',
        state: stateName.trim() || 'Maharashtra',
        district: district.trim() || 'Nashik',
        village: village.trim(),
        coordinates: coordinates.trim(),
        totalAreaValue: Math.round(parsedArea * 100) / 100,
        totalAreaUnit: areaUnit,
        updatedAt: new Date().toLocaleString('en-IN'),
      },
      true
    );
  };

  const handleLoadSample = () => {
    onComplete(createSampleFarm(), true);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        {/* Brand header */}
        <div className="flex items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#064e3b] text-white"
              aria-hidden="true"
            >
              <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none">
                <path
                  d="M14 4C14 4 7 11.4 7 16.5C7 20.366 10.134 23.5 14 23.5C17.866 23.5 21 20.366 21 16.5C21 11.4 14 4 14 4Z"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path d="M14 11V20.5" stroke="#10b981" strokeWidth="1.8" strokeLinecap="round" />
                <path d="M14 14.5L17.5 12" stroke="#10b981" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M14 17.2L10.5 14.7" stroke="#10b981" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#0f172a] leading-tight flex items-baseline gap-1.5">
                <span>ARVUM</span>
                <span className="text-lg font-semibold text-[#064e3b] tracking-normal">2.1</span>
              </h1>
              <p className="text-xs text-[#64748b]">
                Smarter irrigation. Stronger harvests. · Prototype Demonstration
              </p>
            </div>
          </div>

          <a
            href="/ARVUM.html"
            download="ARVUM.html"
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#064e3b] hover:bg-[#064e3b] hover:text-white transition-colors whitespace-nowrap"
          >
            Download ARVUM.html
          </a>
        </div>

        {/* Onboarding card */}
        <div className="rounded-xl border border-[#e2e8f0] bg-white p-6 sm:p-8">
          <div className="pb-5 border-b border-[#e2e8f0]">
            <h2 className="font-display text-xl font-bold text-[#0f172a]">
              Register your farm profile
            </h2>
            <p className="mt-1 text-sm text-[#64748b]">
              Your farm profile, field configurations, and advisory history are stored locally in your browser via <span className="font-mono text-xs">localStorage</span>. No external account or live hardware is required.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="onb-name" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Farm Name *
              </label>
              <input
                id="onb-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Patil Heritage Vineyards"
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] placeholder:text-slate-400 focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="onb-country" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Country
                </label>
                <input
                  id="onb-country"
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
              <div>
                <label htmlFor="onb-state" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  State
                </label>
                <input
                  id="onb-state"
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
              <div>
                <label htmlFor="onb-district" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  District
                </label>
                <input
                  id="onb-district"
                  type="text"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="onb-village" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Village / Locality *
                </label>
                <input
                  id="onb-village"
                  type="text"
                  value={village}
                  onChange={(e) => setVillage(e.target.value)}
                  placeholder="e.g., Niphad / Dindori"
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] placeholder:text-slate-400 focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
              <div>
                <label htmlFor="onb-coords" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  GPS / Coordinates (optional)
                </label>
                <input
                  id="onb-coords"
                  type="text"
                  value={coordinates}
                  onChange={(e) => setCoordinates(e.target.value)}
                  placeholder="e.g., 20.0757° N, 74.1112° E"
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs text-[#0f172a] placeholder:text-slate-400 focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
              <div className="col-span-1 sm:col-span-2">
                <label htmlFor="onb-area" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Total Land Area *
                </label>
                <input
                  id="onb-area"
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={areaValue}
                  onChange={(e) => setAreaValue(e.target.value)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-sm text-[#0f172a] tabular-nums focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                />
              </div>
              <div>
                <label htmlFor="onb-unit" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Unit
                </label>
                <select
                  id="onb-unit"
                  value={areaUnit}
                  onChange={(e) => setAreaUnit(e.target.value as AreaUnit)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
                >
                  {AREA_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-4 border-t border-[#e2e8f0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
              <button
                type="button"
                onClick={handleLoadSample}
                className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-4 py-2.5 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap"
              >
                Load Nashik Demo Farm
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#064e3b] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#053f30] transition-colors whitespace-nowrap"
              >
                Create Farm & Open Dashboard
              </button>
            </div>
          </form>
        </div>

        <p className="mt-4 text-center text-xs text-[#64748b]">
          Farmer-controlled decision support prototype · No physical sensors, weather APIs, or pumps connected.
        </p>
      </div>
    </div>
  );
};
