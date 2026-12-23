import React, { useState } from 'react';
import { AREA_UNITS } from '../data/simulationData';
import { AreaUnit, FarmProfile } from '../types/arvum';

interface FarmSettingsProps {
  farm: FarmProfile;
  onSaveFarm: (updated: FarmProfile) => void;
  onResetWorkspace: () => void;
}

export const FarmSettings: React.FC<FarmSettingsProps> = ({
  farm,
  onSaveFarm,
  onResetWorkspace,
}) => {
  const [name, setName] = useState(farm.name);
  const [country, setCountry] = useState(farm.country);
  const [stateName, setStateName] = useState(farm.state);
  const [district, setDistrict] = useState(farm.district);
  const [village, setVillage] = useState(farm.village);
  const [coordinates, setCoordinates] = useState(farm.coordinates);
  const [areaValue, setAreaValue] = useState(String(farm.totalAreaValue));
  const [areaUnit, setAreaUnit] = useState<AreaUnit>(farm.totalAreaUnit);
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedArea = parseFloat(areaValue);
    if (!name.trim() || !village.trim()) {
      setError('Farm name and village/locality are required.');
      return;
    }
    if (Number.isNaN(parsedArea) || parsedArea <= 0) {
      setError('Total land area must be greater than zero.');
      return;
    }
    setError('');
    onSaveFarm({
      name: name.trim(),
      country: country.trim() || 'India',
      state: stateName.trim() || 'Maharashtra',
      district: district.trim() || 'Nashik',
      village: village.trim(),
      coordinates: coordinates.trim(),
      totalAreaValue: Math.round(parsedArea * 100) / 100,
      totalAreaUnit: areaUnit,
      updatedAt: new Date().toLocaleString('en-IN'),
    });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 3000);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <section className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6">
        <div className="pb-4 border-b border-[#e2e8f0]">
          <h2 className="font-display text-lg font-bold text-[#0f172a]">
            Farm Settings & Profile
          </h2>
          <p className="mt-1 text-xs text-[#64748b]">
            Last updated: {farm.updatedAt} · Persisted in browser localStorage.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
              {error}
            </div>
          )}

          {savedNotice && (
            <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#064e3b]">
              Farm profile saved to localStorage.
            </div>
          )}

          <div>
            <label htmlFor="set-name" className="block text-xs font-semibold text-[#0f172a] mb-1">
              Farm Name
            </label>
            <input
              id="set-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a] focus:border-[#064e3b] focus:outline-none focus:ring-2 focus:ring-[#10b981]/25"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label htmlFor="set-country" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Country
              </label>
              <input
                id="set-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              />
            </div>
            <div>
              <label htmlFor="set-state" className="block text-xs font-semibold text-[#0f172a] mb-1">
                State
              </label>
              <input
                id="set-state"
                type="text"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              />
            </div>
            <div>
              <label htmlFor="set-district" className="block text-xs font-semibold text-[#0f172a] mb-1">
                District
              </label>
              <input
                id="set-district"
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="set-village" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Village / Locality
              </label>
              <input
                id="set-village"
                type="text"
                value={village}
                onChange={(e) => setVillage(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              />
            </div>
            <div>
              <label htmlFor="set-coords" className="block text-xs font-semibold text-[#0f172a] mb-1">
                GPS / Coordinates
              </label>
              <input
                id="set-coords"
                type="text"
                value={coordinates}
                onChange={(e) => setCoordinates(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs text-[#0f172a]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
            <div className="col-span-1 sm:col-span-2">
              <label htmlFor="set-area" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Registered Land Area
              </label>
              <input
                id="set-area"
                type="number"
                step="0.1"
                min="0.1"
                value={areaValue}
                onChange={(e) => setAreaValue(e.target.value)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-sm text-[#0f172a] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="set-unit" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Unit
              </label>
              <select
                id="set-unit"
                value={areaUnit}
                onChange={(e) => setAreaUnit(e.target.value as AreaUnit)}
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              >
                {AREA_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-[#e2e8f0] flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-[#064e3b] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#053f30] transition-colors"
            >
              Save Farm Profile
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6">
        <h3 className="font-display text-base font-bold text-[#0f172a]">
          Reset Local Workspace
        </h3>
        <p className="mt-1 text-xs text-[#64748b] leading-relaxed">
          Clears saved farm profile, fields, and advisory history from browser <span className="font-mono">localStorage</span> and returns to onboarding.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
            >
              Clear All Local Data
            </button>
          ) : (
            <>
              <span className="text-xs font-medium text-amber-900">
                Confirm reset? This clears all localStorage records.
              </span>
              <button
                type="button"
                onClick={onResetWorkspace}
                className="rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 transition-colors"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-lg border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors"
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
};
