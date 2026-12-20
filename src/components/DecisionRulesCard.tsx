import React from 'react';

const RULES = [
  {
    order: 'Rule 1',
    title: 'Sensor integrity check',
    condition: 'moisture ≤ 5% or ≥ 95%',
    outcome: 'REVIEW',
    tone: 'text-amber-800 bg-amber-50 border-amber-200',
  },
  {
    order: 'Rule 2',
    title: 'Rainfall forecast override',
    condition: 'rainfallForecast ≥ 5 mm',
    outcome: 'WAIT',
    tone: 'text-blue-900 bg-blue-50 border-blue-200',
  },
  {
    order: 'Rule 3',
    title: 'Below baseline threshold',
    condition: 'moisture ≤ cropThreshold',
    outcome: 'IRRIGATE',
    tone: 'text-[#064e3b] bg-emerald-50 border-emerald-200',
  },
  {
    order: 'Rule 4',
    title: 'Adequate soil moisture',
    condition: 'otherwise',
    outcome: 'WAIT',
    tone: 'text-blue-900 bg-blue-50 border-blue-200',
  },
];

export const DecisionRulesCard: React.FC = () => {
  return (
    <section
      aria-labelledby="decision-rules-heading"
      className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6"
    >
      <div className="pb-3 border-b border-[#e2e8f0]">
        <h2
          id="decision-rules-heading"
          className="font-display text-base font-bold text-[#0f172a]"
        >
          Deterministic Rule Priority
        </h2>
        <p className="mt-0.5 text-xs text-[#64748b]">
          evaluatePlotRecommendation(moisture, cropThreshold, rainfallForecast) runs strictly in order — no black-box AI model.
        </p>
      </div>

      <ol className="mt-3 divide-y divide-[#e2e8f0]">
        {RULES.map((rule) => (
          <li
            key={rule.order}
            className="flex flex-wrap items-center justify-between gap-2 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0f172a]">
                {rule.order} · {rule.title}
              </p>
              <p className="font-mono text-[11px] text-[#64748b] mt-0.5">
                {rule.condition}
              </p>
            </div>
            <span
              className={`rounded-md border px-2 py-0.5 font-display text-[11px] font-bold tracking-wide whitespace-nowrap shrink-0 ${rule.tone}`}
            >
              {rule.outcome}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
};
