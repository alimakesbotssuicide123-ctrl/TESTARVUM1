import React from 'react';
import { RecommendationResult } from '../types/arvum';
import { getStatusStyles } from '../utils/recommendation';

interface EvaluationRationalePanelProps {
  recommendation: RecommendationResult;
  compact?: boolean;
}

export const EvaluationRationalePanel: React.FC<EvaluationRationalePanelProps> = ({
  recommendation,
  compact = false,
}) => {
  const { diagnostics, status, ruleLabel, explanation } = recommendation;
  const {
    dataIntegrity,
    soilIntelligence,
    cropIntelligence,
    weatherIntelligence,
    missingVariables,
    uncertainties,
  } = diagnostics;
  const styles = getStatusStyles(status);

  const calBadgeCls =
    dataIntegrity.calibrationStatus === 'CALIBRATED'
      ? 'bg-emerald-50 text-[#064e3b] border-emerald-200'
      : 'bg-amber-100 text-amber-900 border-amber-300';

  return (
    <div
      className={`rounded-lg border border-[#e2e8f0] bg-[#f8fafc] ${
        compact ? 'p-3 space-y-2.5 text-[11px]' : 'p-4 space-y-3 text-xs'
      }`}
      data-testid="diagnostic-calculation-trace"
    >
      {/* Header / Gate */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-[#e2e8f0]">
        <div className="min-w-0">
          <p className="font-semibold text-[#64748b] uppercase tracking-wider text-[10px]">
            {ruleLabel}
          </p>
          <p className="mt-0.5 font-medium text-[#0f172a] leading-snug">
            {explanation}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-md border px-2 py-0.5 font-display text-[10px] font-bold tracking-wide ${styles.badgeBg}`}
        >
          {status}
        </span>
      </div>

      {/* Diagnostic Trace Cards */}
      <div className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
        {/* Soil & AWC */}
        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5 space-y-0.5">
          <p className="font-semibold text-[#064e3b]">Soil Texture & AWC</p>
          <p className="text-[#0f172a] font-mono tabular-nums">
            {soilIntelligence.soilType} · FC {soilIntelligence.fcPct}% / PWP {soilIntelligence.pwpPct}% / AWC {soilIntelligence.awcPct}%
          </p>
          <p className="text-[#64748b] font-mono tabular-nums">
            Depletion: {dataIntegrity.effectiveSensorStatus === 'offline' ? '—' : `${soilIntelligence.depletionPctOfAWC}%`} ({soilIntelligence.moistureZone}) · Infil. {soilIntelligence.infiltrationFactor}
          </p>
          <p className="text-[#64748b] leading-snug">
            {soilIntelligence.phDiagnosticNote}
          </p>
        </div>

        {/* Evapotranspiration Pipeline (ETc = Kc × ETo) */}
        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5 space-y-0.5">
          <p className="font-semibold text-[#064e3b]">
            ETo, Kc & ETc Calculation
          </p>
          <p className="text-[#0f172a]">
            {cropIntelligence.cropType} ({cropIntelligence.variety}) · {cropIntelligence.stageDisplayLabel}
          </p>
          <p className="text-[#64748b] font-mono tabular-nums">
            Kc {cropIntelligence.kcValue.toFixed(2)} ({cropIntelligence.kcMin.toFixed(2)}–{cropIntelligence.kcMax.toFixed(2)}) · MAD {cropIntelligence.madTargetPct}%
          </p>
          {weatherIntelligence.etAvailable ? (
            <p className="font-mono font-semibold text-[#064e3b] tabular-nums">
              ETc = {cropIntelligence.kcValue.toFixed(2)} × {weatherIntelligence.etoMmDay} = {weatherIntelligence.etcMmDay} mm/day
            </p>
          ) : (
            <p className="text-amber-900 font-medium leading-snug">
              {weatherIntelligence.etFallbackNote}
            </p>
          )}
          {!cropIntelligence.isVarietySpecific && (
            <p className="text-amber-800 text-[10px] font-medium leading-snug">
              {cropIntelligence.varietyProfileLabel}
            </p>
          )}
        </div>

        {/* Effective Rainfall Audit */}
        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5 space-y-0.5">
          <p className="font-semibold text-[#064e3b]">Weather & Effective Rain</p>
          {weatherIntelligence.weatherAvailable ? (
            <>
              <p className="font-mono text-[#0f172a] tabular-nums">
                {weatherIntelligence.rainfallMm} mm × {weatherIntelligence.infiltrationFactor} = {weatherIntelligence.effectiveRainfallMm} mm eff.
              </p>
              <p className="text-[#64748b] leading-snug">
                {weatherIntelligence.impactSummary}
              </p>
            </>
          ) : (
            <p className="text-amber-900 font-medium leading-snug">
              Weather forecast missing — rainfall override disabled safely.
            </p>
          )}
        </div>

        {/* Sensor Calibration Matrix & Confidence */}
        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="font-semibold text-[#064e3b]">Sensor Calibration & Confidence</p>
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${calBadgeCls}`}>
              {dataIntegrity.calibrationStatus}
            </span>
          </div>
          <p className="font-mono font-semibold text-[#0f172a]">
            {dataIntegrity.dataConfidenceLabel}
          </p>
          <p className="text-[#64748b] font-mono tabular-nums">
            ADC: {dataIntegrity.adcValue === null ? 'Null' : dataIntegrity.adcValue} · Dry: {dataIntegrity.dryAdcRef ?? '—'} · Wet: {dataIntegrity.wetAdcRef ?? '—'}
          </p>
          {dataIntegrity.issues.length > 0 && (
            <p className="text-amber-900 leading-snug">{dataIntegrity.issues[0]}</p>
          )}
        </div>
      </div>

      {/* Missing Variables & Uncertainties */}
      <div className="rounded-md border border-amber-200/80 bg-amber-50/60 p-2.5 text-amber-950 space-y-1">
        <p className="font-semibold">Missing Variables & Benchmark Disclaimers</p>
        {missingVariables.length > 0 && (
          <p className="leading-snug">
            <strong>Missing:</strong> {missingVariables.join(' · ')}
          </p>
        )}
        <ul className="list-disc list-inside space-y-0.5 leading-snug">
          {uncertainties.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};
