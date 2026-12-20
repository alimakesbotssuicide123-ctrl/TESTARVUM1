import React from 'react';
import {
  PROTOTYPE_LABEL,
  REGION_LABEL,
  SYSTEM_STATUS_LABEL,
} from '../data/simulationData';
import { formatDynamicDateTime } from '../utils/recommendation';

interface HeaderProps {
  currentTime: Date;
}

export const Header: React.FC<HeaderProps> = ({ currentTime }) => {
  return (
    <header className="border-b border-[#e2e8f0] bg-white">
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-3.5">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          {/* Brand Identity */}
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#064e3b] text-white"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 28 28"
                className="h-6 w-6"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M14 4C14 4 7 11.4 7 16.5C7 20.366 10.134 23.5 14 23.5C17.866 23.5 21 20.366 21 16.5C21 11.4 14 4 14 4Z"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M14 11V20.5"
                  stroke="#10b981"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <path
                  d="M14 14.5L17.5 12"
                  stroke="#10b981"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  d="M14 17.2L10.5 14.7"
                  stroke="#10b981"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#0f172a] leading-tight">
                  ARVUM
                </h1>
                <span className="text-xs font-medium text-[#064e3b]">
                  {PROTOTYPE_LABEL}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#64748b] leading-snug mt-0.5">
                Smarter irrigation. Stronger harvests.{' '}
                <span className="text-slate-300" aria-hidden="true">·</span>{' '}
                {REGION_LABEL}
              </p>
            </div>
          </div>

          {/* Right metadata and standalone file download */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5 border-t border-[#e2e8f0] pt-3 lg:border-t-0 lg:pt-0">
            <div className="flex flex-col sm:items-end gap-0.5">
              <div className="text-xs font-medium text-[#064e3b] whitespace-nowrap">
                {SYSTEM_STATUS_LABEL}
              </div>
              <div
                className="font-mono text-xs text-[#64748b] tabular-nums whitespace-nowrap"
                aria-label="Current date and time"
              >
                {formatDynamicDateTime(currentTime)}
              </div>
            </div>

            <a
              href="/ARVUM.html"
              download="ARVUM.html"
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2 text-xs font-semibold text-[#064e3b] hover:bg-[#064e3b] hover:text-white hover:border-[#064e3b] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
            >
              <svg
                viewBox="0 0 20 20"
                className="h-3.5 w-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 3v9m0 0l-3.5-3.5M10 12l3.5-3.5M4 15.5h12" />
              </svg>
              <span>Download ARVUM.html</span>
            </a>
          </div>
        </div>
      </div>
    </header>
  );
};
