import React, { useState } from 'react';
import { EngineTestPresetId, ValidationAssertionResult } from '../types/arvum';
import { runValidationTestSuite } from '../utils/recommendation';

interface ValidationTestSuiteTabProps {
  onApplyPreset: (presetId: EngineTestPresetId) => void;
}

const TEST_TO_PRESET: Record<string, EngineTestPresetId | undefined> = {
  'test-2-etc-fallback': 'incomplete_weather',
  'test-3-uncalibrated': 'sensor_uncalibrated',
  'test-4-effective-rain': 'low_moisture_heavy_rain',
  'test-7-high-etc-escalation': 'high_etc_pre_stress',
  'test-8-sensor-fault-adc': 'sensor_fault_adc',
};

export const ValidationTestSuiteTab: React.FC<ValidationTestSuiteTabProps> = ({
  onApplyPreset,
}) => {
  const [results, setResults] = useState<ValidationAssertionResult[]>(() =>
    runValidationTestSuite()
  );
  const [lastRunAt, setLastRunAt] = useState<string>(() =>
    new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
  );

  const passedCount = results.filter((r) => r.passed).length;
  const allPassed = passedCount === results.length;

  const handleRerun = () => {
    setResults(runValidationTestSuite());
    setLastRunAt(
      new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      })
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0f172a]">
            System Validation & Test Suite
          </h2>
          <p className="mt-0.5 text-xs text-[#64748b]">
            Live automated assertions executing directly against the ARVUM 2.2 recommendation engine in your browser.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`rounded-md border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
              allPassed
                ? 'border-emerald-200 bg-emerald-100 text-[#064e3b]'
                : 'border-amber-300 bg-amber-100 text-amber-900'
            }`}
            data-testid="validation-summary-badge"
          >
            {passedCount}/{results.length} PASS
          </span>
          <button
            type="button"
            onClick={handleRerun}
            className="rounded-lg bg-[#064e3b] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#053f30] transition-colors whitespace-nowrap"
          >
            Re-run All Tests
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#e2e8f0] bg-[#f8fafc] px-4 py-2.5 text-[11px] text-[#64748b]">
          <span>Deterministic Agronomic & Safety Assertions</span>
          <span className="font-mono tabular-nums">Last executed: {lastRunAt}</span>
        </div>

        <div className="divide-y divide-[#e2e8f0]">
          {results.map((item) => {
            const presetId = TEST_TO_PRESET[item.id];
            return (
              <div
                key={item.id}
                className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 p-4 hover:bg-[#f8fafc]/70 transition-colors"
                data-testid={`validation-row-${item.id}`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wide shrink-0 ${
                        item.passed
                          ? 'border-emerald-200 bg-emerald-100 text-[#064e3b]'
                          : 'border-amber-300 bg-amber-100 text-amber-900'
                      }`}
                    >
                      [{item.passed ? 'PASS' : 'FAIL'}]
                    </span>
                    <h3 className="text-sm font-semibold text-[#0f172a]">
                      {item.title}
                    </h3>
                  </div>
                  <p className="text-xs text-[#64748b]">
                    <strong className="font-medium text-[#0f172a]">Expected:</strong> {item.expected}
                  </p>
                  <p className="text-xs font-mono text-[#064e3b]">
                    Actual: {item.actual}
                  </p>
                  <p className="text-[11px] text-[#64748b] leading-snug">
                    {item.detail}
                  </p>
                </div>

                {presetId && (
                  <button
                    type="button"
                    onClick={() => onApplyPreset(presetId)}
                    className="self-start lg:self-center shrink-0 rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#064e3b] hover:bg-[#064e3b] hover:text-white hover:border-[#064e3b] transition-colors whitespace-nowrap"
                  >
                    Inspect on Overview
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
