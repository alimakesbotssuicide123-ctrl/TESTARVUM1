import React from 'react';
import {
  BENCHMARK_DEMO_TAG,
  BENCHMARK_FAO_TAG,
  BENCHMARK_PROVISIONAL_TAG,
  CROP_BENCHMARKS,
  SOIL_BENCHMARKS,
} from '../data/simulationData';

export const BenchmarkDatabasePanel: React.FC = () => {
  const soilRows = Object.values(SOIL_BENCHMARKS);
  const thompson = CROP_BENCHMARKS.Grapes.varieties['Thompson Seedless'];
  const wine = CROP_BENCHMARKS.Grapes.varieties['Cabernet Sauvignon'];
  const genericGrape = CROP_BENCHMARKS.Grapes.genericProfile;

  return (
    <section
      aria-label="Agronomic parameter benchmark database"
      className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#e2e8f0]">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-[#0f172a]">
            Embedded Agronomic Parameter Benchmark Database
          </h2>
          <p className="mt-0.5 text-xs text-[#64748b]">
            Variety-aware Kc profiles and soil infiltration factors. Effective Rain = Total Rain × Infiltration Factor.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px] font-semibold">
          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[#064e3b]">
            {BENCHMARK_FAO_TAG}
          </span>
          <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-900">
            {BENCHMARK_DEMO_TAG}
          </span>
          <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-slate-700">
            {BENCHMARK_PROVISIONAL_TAG}
          </span>
        </div>
      </div>

      {/* Soil Texture Water Retention & Infiltration Table */}
      <div>
        <h3 className="text-xs font-semibold text-[#0f172a] mb-2">
          Soil Texture Water Retention & Infiltration Benchmarks
        </h3>
        <div className="overflow-x-auto rounded-lg border border-[#e2e8f0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]">
                <th className="py-2 px-3 font-semibold">Soil Texture</th>
                <th className="py-2 px-3 font-semibold">FC / PWP / AWC</th>
                <th className="py-2 px-3 font-semibold">Infiltration</th>
                <th className="py-2 px-3 font-semibold">Tag</th>
                <th className="py-2 px-3 font-semibold">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2e8f0]">
              {soilRows.map((row) => (
                <tr key={row.soilType} className="hover:bg-[#f8fafc]">
                  <td className="py-2.5 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                    {row.label}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#064e3b] whitespace-nowrap">
                    {row.fcPct}% / {row.pwpPct}% / {row.awcPct}%
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold tabular-nums text-[#0f172a]">
                    {row.infiltrationFactor.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[10px] text-amber-800 whitespace-nowrap">
                    {row.benchmarkTag}
                  </td>
                  <td className="py-2.5 px-3 text-[#64748b] leading-snug">
                    {row.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Variety-Aware Grape Comparison Table */}
      <div>
        <h3 className="text-xs font-semibold text-[#0f172a] mb-2">
          Variety-Aware Grape Profiles: Thompson Seedless (Table) vs Wine Grape vs General Fallback
        </h3>
        <div className="overflow-x-auto rounded-lg border border-[#e2e8f0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]">
                <th className="py-2 px-3 font-semibold">Variety Profile</th>
                <th className="py-2 px-3 font-semibold">Growth Stage</th>
                <th className="py-2 px-3 font-semibold">Kc Value (Range)</th>
                <th className="py-2 px-3 font-semibold">MAD Target</th>
                <th className="py-2 px-3 font-semibold">Source Tag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2e8f0]">
              {[thompson, wine, genericGrape].map((profile) =>
                Object.values(profile.stages).map((st) => (
                  <tr key={`${profile.varietyName}-${st.stage}`} className="hover:bg-[#f8fafc]">
                    <td className="py-2 px-3 font-medium text-[#0f172a] whitespace-nowrap">
                      {profile.varietyName}
                      {!profile.isVarietySpecific && (
                        <span className="ml-1.5 text-[10px] text-amber-800">(Fallback)</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-[#0f172a] whitespace-nowrap">
                      {st.displayLabel}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-[#064e3b] whitespace-nowrap">
                      {st.kcValue.toFixed(2)} ({st.kcMin.toFixed(2)}–{st.kcMax.toFixed(2)})
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-[#0f172a] whitespace-nowrap">
                      {st.madTargetPct}% ({st.madMinPct}–{st.madMaxPct}%)
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-[#64748b] whitespace-nowrap">
                      {st.benchmarkTag}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
