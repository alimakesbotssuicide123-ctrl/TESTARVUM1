import React from 'react';
import {
  BENCHMARK_TAG,
  CROP_BENCHMARKS,
  SOIL_BENCHMARKS,
} from '../data/simulationData';

export const BenchmarkDatabasePanel: React.FC = () => {
  const soilRows = Object.values(SOIL_BENCHMARKS);
  const grapes = CROP_BENCHMARKS.Grapes;
  const pomegranate = CROP_BENCHMARKS.Pomegranate;
  const onion = CROP_BENCHMARKS.Onion;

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
            Transparent parameter tables referencing established public frameworks (FAO-56 concepts). Soil texture governs available water capacity — ARVUM 2.1 never uses universal moisture percentages or pH triggers.
          </p>
        </div>
        <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-[10px] font-semibold text-amber-900">
          {BENCHMARK_TAG}
        </span>
      </div>

      {/* Soil Texture Water Retention Table */}
      <div>
        <h3 className="text-xs font-semibold text-[#0f172a] mb-2">
          Soil Texture Water Retention Benchmarks (Volumetric Water Content %)
        </h3>
        <div className="overflow-x-auto rounded-lg border border-[#e2e8f0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]">
                <th className="py-2 px-3 font-semibold">Soil Texture</th>
                <th className="py-2 px-3 font-semibold">FC (%)</th>
                <th className="py-2 px-3 font-semibold">PWP (%)</th>
                <th className="py-2 px-3 font-semibold">AWC (%)</th>
                <th className="py-2 px-3 font-semibold">Drainage</th>
                <th className="py-2 px-3 font-semibold">Agronomic Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2e8f0]">
              {soilRows.map((row) => (
                <tr key={row.soilType} className="hover:bg-[#f8fafc]">
                  <td className="py-2.5 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                    {row.label}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#064e3b]">
                    {row.fcPct}%
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#0f172a]">
                    {row.pwpPct}%
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold tabular-nums text-[#0f172a]">
                    {row.awcPct}%
                  </td>
                  <td className="py-2.5 px-3 text-[#64748b] whitespace-nowrap">
                    {row.drainageClass}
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

      {/* Crop & Stage Benchmark Table */}
      <div>
        <h3 className="text-xs font-semibold text-[#0f172a] mb-2">
          Crop & Growth Stage Benchmarks (Nashik Region · FAO-56 Conceptual Structure)
        </h3>
        <div className="overflow-x-auto rounded-lg border border-[#e2e8f0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]">
                <th className="py-2 px-3 font-semibold">Crop / Variety</th>
                <th className="py-2 px-3 font-semibold">Growth Stage</th>
                <th className="py-2 px-3 font-semibold">Demo MAD (%)</th>
                <th className="py-2 px-3 font-semibold">Demo Kc Range</th>
                <th className="py-2 px-3 font-semibold">Label</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2e8f0]">
              {[grapes, pomegranate, onion].map((crop) =>
                Object.values(crop.stages).map((st) => (
                  <tr key={`${crop.cropType}-${st.stage}`} className="hover:bg-[#f8fafc]">
                    <td className="py-2 px-3 font-medium text-[#0f172a] whitespace-nowrap">
                      {crop.cropType} ({crop.defaultVariety})
                    </td>
                    <td className="py-2 px-3 text-[#0f172a] whitespace-nowrap">
                      {st.displayLabel}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-[#064e3b] whitespace-nowrap">
                      {st.madMinPct}–{st.madMaxPct}% (target {st.madTargetPct}%)
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-[#0f172a] whitespace-nowrap">
                      {st.kcMin.toFixed(2)}–{st.kcMax.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-amber-800 whitespace-nowrap">
                      Demonstration Benchmark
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
