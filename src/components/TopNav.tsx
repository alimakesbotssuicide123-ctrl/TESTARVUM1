import React from 'react';
import { FarmProfile, NavTab, SystemMode } from '../types/arvum';
import { formatDynamicDateTime } from '../utils/recommendation';

interface TopNavProps {
  farm: FarmProfile;
  fieldCount: number;
  activeTab: NavTab;
  systemMode: SystemMode;
  currentTime: Date;
  drawerOpen: boolean;
  onSelectTab: (tab: NavTab) => void;
  onToggleDrawer: () => void;
}

const NAV_TABS: Array<{ id: NavTab; label: string }> = [
  { id: 'overview', label: 'Farm Overview' },
  { id: 'fields', label: 'Field Manager' },
  { id: 'hardware', label: 'Hardware & Simulation' },
  { id: 'validation', label: 'Validation & Tests' },
  { id: 'history', label: 'Advisory History' },
  { id: 'settings', label: 'Farm Settings' },
];

export const TopNav: React.FC<TopNavProps> = ({
  farm,
  fieldCount,
  activeTab,
  systemMode,
  currentTime,
  drawerOpen,
  onSelectTab,
  onToggleDrawer,
}) => {
  const modeLabel =
    systemMode === 'simulation'
      ? 'Simulation Mode'
      : systemMode === 'manual'
      ? 'Manual Data Entry'
      : 'Live ESP32 Mode · Offline';

  return (
    <header className="border-b border-[#e2e8f0] bg-white">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
        {/* Top Row: Brand + Farm Summary + Mode/Actions */}
        <div className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#064e3b] text-white"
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
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h1 className="flex items-baseline gap-1.5 font-display text-xl font-bold tracking-tight text-[#0f172a] leading-tight">
                  <span>ARVUM</span>
                  <span className="text-sm font-semibold text-[#064e3b]">2.2</span>
                </h1>
                <span className="text-xs text-[#64748b]">
                  Smarter irrigation. Stronger harvests.
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#0f172a] truncate">
                <strong className="font-semibold">{farm.name}</strong>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                <span className="text-[#64748b]">
                  {farm.village}, {farm.district}
                </span>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono text-[#064e3b] tabular-nums">
                  {fieldCount} {fieldCount === 1 ? 'Field' : 'Fields'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
            <div className="hidden xl:flex flex-col items-end mr-1">
              <span
                className={`text-[11px] font-semibold whitespace-nowrap ${
                  systemMode === 'live' ? 'text-amber-800' : 'text-[#064e3b]'
                }`}
              >
                {modeLabel}
              </span>
              <span className="font-mono text-[11px] text-[#64748b] tabular-nums whitespace-nowrap">
                {formatDynamicDateTime(currentTime)}
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleDrawer}
              aria-expanded={drawerOpen}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                drawerOpen
                  ? 'border-[#064e3b] bg-[#064e3b] text-white'
                  : 'border-[#e2e8f0] bg-[#f8fafc] text-[#0f172a] hover:bg-[#f1f5f9]'
              }`}
            >
              {drawerOpen ? 'Hide Simulator' : 'Simulation Drawer'}
            </button>

            <a
              href="/ARVUM.html"
              download="ARVUM.html"
              className="rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#064e3b] hover:bg-[#064e3b] hover:text-white hover:border-[#064e3b] transition-colors whitespace-nowrap"
            >
              Download ARVUM.html
            </a>
          </div>
        </div>

        {/* Bottom Row: Navigation Tabs */}
        <nav aria-label="Primary navigation" className="flex items-center gap-1 overflow-x-auto border-t border-[#e2e8f0]">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative px-3.5 py-2.5 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                  active
                    ? 'border-[#064e3b] text-[#064e3b] font-semibold'
                    : 'border-transparent text-[#64748b] hover:text-[#0f172a]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
