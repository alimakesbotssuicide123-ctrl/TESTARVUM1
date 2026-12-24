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
    uncertainties,
  } = diagnostics;
  const styles = getStatusStyles(status);

  return (
    <div
      className={`rounded-lg border border-[#e2e8f0] bg-[#f8fafc] ${
        compact ? 'p-3 space-y-2.5 text-[11px]' : 'p-4 space-y-3 text-xs'
      }`}
      data-testid="evaluation-rationale-panel"
    >
      {/* Primary Recommendation & Core Reason */}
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

      {/* Factors Evaluated Grid */}
      <div className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5">
          <p className="font-semibold text-[#064e3b] mb-1">Soil Status</p>
          <p className="text-[#0f172a] leading-snug">
            {soilIntelligence.soilType} · FC{' '}
            <span className="font-mono tabular-nums">{soilIntelligence.fcPct}%</span> / PWP{' '}
            <span className="font-mono tabular-nums">{soilIntelligence.pwpPct}%</span> / AWC{' '}
            <span className="font-mono tabular-nums">{soilIntelligence.awcPct}%</span>
          </p>
          <p className="text-[#64748b] mt-0.5 leading-snug">
            Current:{' '}
            <span className="font-mono text-[#0f172a] tabular-nums">
              {dataIntegrity.effectiveSensorStatus === 'offline'
                ? 'Offline'
                : `${soilIntelligence.currentMoisturePct}%`}
            </span>{' '}
            · Depletion:{' '}
            <span className="font-mono text-[#0f172a] tabular-nums">
              {dataIntegrity.effectiveSensorStatus === 'offline'
                ? '—'
                : `${soilIntelligence.depletionPctOfAWC}%`}
            </span>{' '}
            ({soilIntelligence.moistureZone})
          </p>
          <p className="text-[#64748b] mt-0.5 leading-snug">
            {soilIntelligence.phDiagnosticNote}
          </p>
        </div>

        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5">
          <p className="font-semibold text-[#064e3b] mb-1">Crop Stage</p>
          <p className="text-[#0f172a] leading-snug">
            {cropIntelligence.cropType} ({cropIntelligence.variety})
          </p>
          <p className="text-[#64748b] mt-0.5 leading-snug">
            Phase: <span className="text-[#0f172a] font-medium">{cropIntelligence.stageDisplayLabel}</span>
          </p>
          <p className="text-[#64748b] mt-0.5 leading-snug font-mono tabular-nums">
            MAD trigger: {cropIntelligence.madTargetPct}% (range {cropIntelligence.madMinPct}–{cropIntelligence.madMaxPct}%) · Kc {cropIntelligence.kcMin.toFixed(2)}–{cropIntelligence.kcMax.toFixed(2)}
          </p>
        </div>

        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5">
          <p className="font-semibold text-[#064e3b] mb-1">Weather Impact</p>
          {weatherIntelligence.weatherAvailable ? (
            <>
              <p className="text-[#0f172a] leading-snug font-mono tabular-nums">
                Raw Rain: {weatherIntelligence.rainfallMm} mm · Effective: {weatherIntelligence.effectiveRainfallMm} mm
              </p>
              <p className="text-[#64748b] mt-0.5 leading-snug">
                {weatherIntelligence.impactSummary}
              </p>
            </>
          ) : (
            <p className="text-amber-900 leading-snug font-medium">
              {weatherIntelligence.impactSummary}
            </p>
          )}
        </div>

        <div className="rounded-md border border-[#e2e8f0] bg-white p-2.5">
          <p className="font-semibold text-[#064e3b] mb-1">Data Confidence</p>
          <p className="font-mono font-semibold text-[#0f172a]">
            {dataIntegrity.dataConfidenceLabel}
          </p>
          <p className="text-[#64748b] mt-0.5 leading-snug font-mono tabular-nums">
            ADC: {dataIntegrity.adcValue === null ? 'Offline / Null' : `${dataIntegrity.adcValue} / 4095`}{' '}
            · {dataIntegrity.calibrated ? 'Calibrated' : 'Uncalibrated'}
          </p>
          {dataIntegrity.issues.length > 0 && (
            <p className="text-amber-900 mt-0.5 leading-snug">
              Flag: {dataIntegrity.issues[0]}
            </p>
          )}
        </div>
      </div>

      {/* Uncertainties / Limitations */}
      <div className="rounded-md border border-amber-200/80 bg-amber-50/60 p-2.5 text-amber-950">
        <p className="font-semibold mb-1">Uncertainties & Limitations</p>
        <ul className="list-disc list-inside space-y-0.5 leading-snug">
          {uncertainties.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};
