import React, { useEffect, useRef } from 'react';
import {
  DataSourceTag,
  FieldRecord,
  RecommendationResult,
  WeatherState,
} from '../types/arvum';

interface FarmerApprovalModalProps {
  open: boolean;
  field: FieldRecord | null;
  weather: WeatherState;
  recommendation: RecommendationResult | null;
  dataSourceTag: DataSourceTag | null;
  onApprove: () => void;
  onDismiss: () => void;
  onClose: () => void;
}

export const FarmerApprovalModal: React.FC<FarmerApprovalModalProps> = ({
  open,
  field,
  weather,
  recommendation,
  dataSourceTag,
  onApprove,
  onDismiss,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !field || !recommendation) return null;
  const isBlocked = recommendation.status === 'REVIEW';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="approval-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg rounded-xl border border-[#e2e8f0] bg-white p-6 shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#e2e8f0]">
          <div>
            <p className="text-xs font-medium text-[#064e3b]">
              Farmer Decision Review · {dataSourceTag}
            </p>
            <h2
              id="approval-modal-title"
              className="mt-1 font-display text-xl font-bold text-[#0f172a]"
            >
              {field.name}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="rounded-lg p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-3 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] p-3.5">
          <div>
            <dt className="text-[11px] text-[#64748b]">Moisture (AWC Depl.)</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {field.moisture}% ({recommendation.diagnostics.soilIntelligence.depletionPctOfAWC}%)
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[#64748b]">MAD Trigger (Demo)</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {recommendation.diagnostics.cropIntelligence.madTargetPct}%
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[#64748b]">24h Rain (Eff.)</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {weather.weatherAvailable
                ? `${weather.rainfallMm} (${recommendation.diagnostics.weatherIntelligence.effectiveRainfallMm} mm)`
                : 'Unavailable'}
            </dd>
          </div>
        </dl>

        <div className="mt-4">
          <p className="text-xs font-semibold text-[#0f172a]">
            Recommendation Rationale ({recommendation.status}) · {recommendation.diagnostics.dataIntegrity.dataConfidenceLabel}
          </p>
          <p className="mt-1 text-sm text-[#64748b] leading-relaxed">
            {recommendation.explanation}
          </p>
        </div>

        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
          <p className="text-xs font-semibold text-[#064e3b]">
            Farmer Retains Final Authority
          </p>
          <p className="mt-1 text-xs text-[#064e3b]/90 leading-relaxed">
            Confirming records your decision inside the immutable Advisory History table. No physical irrigation pump or valve is connected in this prototype.
          </p>
        </div>

        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2.5 text-sm font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors"
          >
            Dismiss Recommendation
          </button>
          <button
            type="button"
            onClick={onApprove}
            disabled={isBlocked}
            className="rounded-lg bg-[#064e3b] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#053f30] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Approve Irrigation
          </button>
        </div>
      </div>
    </div>
  );
};
