import React, { useMemo, useState } from 'react';
import {
  AuditLogEntry,
  DataSourceTag,
  RecommendationStatus,
} from '../types/arvum';
import { getStatusStyles } from '../utils/recommendation';

interface AdvisoryHistoryTabProps {
  entries: AuditLogEntry[];
}

export const AdvisoryHistoryTab: React.FC<AdvisoryHistoryTabProps> = ({ entries }) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | RecommendationStatus>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | DataSourceTag>('ALL');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return entries.filter((entry) => {
      if (statusFilter !== 'ALL' && entry.recommendation !== statusFilter) return false;
      if (sourceFilter !== 'ALL' && entry.dataSourceTag !== sourceFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          entry.fieldName.toLowerCase().includes(q) ||
          entry.farmerAction.toLowerCase().includes(q) ||
          entry.note.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [entries, statusFilter, sourceFilter, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0f172a]">
            Immutable Advisory & Decision History
          </h2>
          <p className="text-xs text-[#64748b] mt-0.5">
            Append-only farmer decision audit log persisted in browser <span className="font-mono">localStorage</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by field or action..."
            aria-label="Filter history entries"
            className="rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs text-[#0f172a] placeholder:text-slate-400"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | RecommendationStatus)}
            aria-label="Filter by recommendation"
            className="rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-1.5 text-xs text-[#0f172a]"
          >
            <option value="ALL">All Recommendations</option>
            <option value="IRRIGATE">IRRIGATE</option>
            <option value="WAIT">WAIT</option>
            <option value="REVIEW">REVIEW</option>
          </select>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'ALL' | DataSourceTag)}
            aria-label="Filter by data source tag"
            className="rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-1.5 text-xs text-[#0f172a]"
          >
            <option value="ALL">All Data Sources</option>
            <option value="[SIMULATED]">[SIMULATED]</option>
            <option value="[MANUAL ENTRY]">[MANUAL ENTRY]</option>
            <option value="[LIVE SENSOR]">[LIVE SENSOR]</option>
          </select>
        </div>
      </div>

      <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-display text-sm font-bold text-[#0f172a]">
              No matching audit log entries
            </p>
            <p className="mt-1 text-xs text-[#64748b]">
              Approve or dismiss an IRRIGATE recommendation to record a farmer decision here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e2e8f0] bg-[#f8fafc]">
                  <th className="py-2.5 px-4 text-xs font-semibold text-[#64748b]">Timestamp</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Field Name</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Moisture & Rain</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Recommendation</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Farmer Action</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-[#64748b]">Data Source Tag</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2e8f0]">
                {filtered.map((entry) => {
                  const st = getStatusStyles(entry.recommendation);
                  return (
                    <tr key={entry.id} className="hover:bg-[#f8fafc] transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-[#64748b] tabular-nums whitespace-nowrap">
                        {entry.timestamp}
                      </td>
                      <td className="py-3 px-3">
                        <p className="text-xs font-semibold text-[#0f172a]">{entry.fieldName}</p>
                        <p className="text-[11px] text-[#64748b]">{entry.note}</p>
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[#0f172a] tabular-nums whitespace-nowrap">
                        {entry.moisturePct === null ? 'Offline' : `${entry.moisturePct}%`} · {entry.rainfallMm === null ? 'Weather N/A' : `${entry.rainfallMm} mm`}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`rounded-md border px-2 py-0.5 font-display text-[11px] font-bold tracking-wide ${st.badgeBg}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            entry.farmerAction === 'Approved'
                              ? 'text-[#064e3b]'
                              : entry.farmerAction === 'Dismissed'
                              ? 'text-[#0f172a]'
                              : 'text-[#64748b]'
                          }`}
                        >
                          {entry.farmerAction}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] font-semibold text-[#0f172a]">
                        {entry.dataSourceTag}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
