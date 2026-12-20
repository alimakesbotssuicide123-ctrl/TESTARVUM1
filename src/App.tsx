import { useEffect, useMemo, useState } from 'react';
import { Header } from './components/Header';
import { OverviewMetrics } from './components/OverviewMetrics';
import { DemoControls } from './components/DemoControls';
import { PlotCard } from './components/PlotCard';
import { WeatherPanel } from './components/WeatherPanel';
import { DecisionRulesCard } from './components/DecisionRulesCard';
import { SystemIntegrityPanel } from './components/SystemIntegrityPanel';
import { FarmerApprovalModal } from './components/FarmerApprovalModal';
import {
  FAULT_PRESETS,
  getSimulatedWeather,
  INITIAL_PLOTS,
} from './data/simulationData';
import {
  FaultType,
  PlotApprovalRecord,
  PlotFaultState,
  RainfallOption,
} from './types/arvum';
import {
  buildSystemIntegrityItems,
  calculateOverviewMetrics,
  evaluatePlotRecommendation,
  formatReadingTimestamp,
  getEffectiveMoisture,
} from './utils/recommendation';

const INITIAL_FAULT: PlotFaultState = {
  active: false,
  type: 'NONE',
  simulatedValue: null,
};

const INITIAL_APPROVAL: PlotApprovalRecord = {
  status: 'NONE',
  updatedAt: null,
};

const [PLOT_A, PLOT_B] = INITIAL_PLOTS;

export default function App() {
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
  const [controlsExpanded, setControlsExpanded] = useState<boolean>(false);

  // Telemetry inputs (simulated — prepared for future ESP32 source replacement)
  const [plotAMoisture, setPlotAMoisture] = useState<number>(PLOT_A.defaultMoisture);
  const [plotBMoisture, setPlotBMoisture] = useState<number>(PLOT_B.defaultMoisture);
  const [plotAThreshold, setPlotAThreshold] = useState<number>(PLOT_A.defaultThreshold);
  const [plotBThreshold, setPlotBThreshold] = useState<number>(PLOT_B.defaultThreshold);
  const [rainfallForecast, setRainfallForecast] = useState<RainfallOption>(0);

  // Separate sensor fault injection state
  const [plotAFault, setPlotAFault] = useState<PlotFaultState>(INITIAL_FAULT);
  const [plotBFault, setPlotBFault] = useState<PlotFaultState>(INITIAL_FAULT);

  // Reading timestamps per plot
  const [plotATimestamp, setPlotATimestamp] = useState<string>(() =>
    formatReadingTimestamp(new Date())
  );
  const [plotBTimestamp, setPlotBTimestamp] = useState<string>(() =>
    formatReadingTimestamp(new Date())
  );

  // Farmer approval state — kept strictly separate from recommendation state
  const [plotAApproval, setPlotAApproval] = useState<PlotApprovalRecord>(INITIAL_APPROVAL);
  const [plotBApproval, setPlotBApproval] = useState<PlotApprovalRecord>(INITIAL_APPROVAL);

  // Modal review target
  const [reviewPlotId, setReviewPlotId] = useState<'plot-a' | 'plot-b' | null>(null);

  // Dynamic clock tick
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Effective moisture readings (fault overrides slider cleanly without mutating slider)
  const effectiveA = getEffectiveMoisture(plotAMoisture, plotAFault);
  const effectiveB = getEffectiveMoisture(plotBMoisture, plotBFault);

  // Deterministic rule-based recommendation engine
  const recommendationA = useMemo(
    () => evaluatePlotRecommendation(effectiveA, plotAThreshold, rainfallForecast),
    [effectiveA, plotAThreshold, rainfallForecast]
  );

  const recommendationB = useMemo(
    () => evaluatePlotRecommendation(effectiveB, plotBThreshold, rainfallForecast),
    [effectiveB, plotBThreshold, rainfallForecast]
  );

  const weather = useMemo(
    () => getSimulatedWeather(rainfallForecast),
    [rainfallForecast]
  );

  const overview = useMemo(
    () =>
      calculateOverviewMetrics(
        [effectiveA, effectiveB],
        [recommendationA.status, recommendationB.status]
      ),
    [effectiveA, effectiveB, recommendationA.status, recommendationB.status]
  );

  const irrigateCount =
    (recommendationA.status === 'IRRIGATE' ? 1 : 0) +
    (recommendationB.status === 'IRRIGATE' ? 1 : 0);
  const reviewCount =
    (recommendationA.status === 'REVIEW' ? 1 : 0) +
    (recommendationB.status === 'REVIEW' ? 1 : 0);

  const integrityItems = useMemo(
    () =>
      buildSystemIntegrityItems(
        plotAFault.active || recommendationA.status === 'REVIEW',
        plotBFault.active || recommendationB.status === 'REVIEW'
      ),
    [plotAFault.active, plotBFault.active, recommendationA.status, recommendationB.status]
  );

  // Handlers that strictly clear outdated farmer approvals on any condition change
  const handlePlotAMoistureChange = (val: number) => {
    setPlotAMoisture(val);
    setPlotATimestamp(formatReadingTimestamp(new Date()));
    setPlotAApproval(INITIAL_APPROVAL);
    if (reviewPlotId === 'plot-a') setReviewPlotId(null);
  };

  const handlePlotBMoistureChange = (val: number) => {
    setPlotBMoisture(val);
    setPlotBTimestamp(formatReadingTimestamp(new Date()));
    setPlotBApproval(INITIAL_APPROVAL);
    if (reviewPlotId === 'plot-b') setReviewPlotId(null);
  };

  const handlePlotAThresholdChange = (val: number) => {
    setPlotAThreshold(val);
    setPlotAApproval(INITIAL_APPROVAL);
    if (reviewPlotId === 'plot-a') setReviewPlotId(null);
  };

  const handlePlotBThresholdChange = (val: number) => {
    setPlotBThreshold(val);
    setPlotBApproval(INITIAL_APPROVAL);
    if (reviewPlotId === 'plot-b') setReviewPlotId(null);
  };

  const handleRainfallChange = (val: RainfallOption) => {
    setRainfallForecast(val);
    // Rainfall affects both plots, so clear both authorisations immediately
    setPlotAApproval(INITIAL_APPROVAL);
    setPlotBApproval(INITIAL_APPROVAL);
    setReviewPlotId(null);
  };

  const handleSimulateFault = (
    plotId: 'plot-a' | 'plot-b',
    type: Exclude<FaultType, 'NONE'>
  ) => {
    const faultObj: PlotFaultState = {
      active: true,
      type,
      simulatedValue: FAULT_PRESETS[type].value,
    };
    const ts = formatReadingTimestamp(new Date());
    if (plotId === 'plot-a') {
      setPlotAFault(faultObj);
      setPlotATimestamp(ts);
      setPlotAApproval(INITIAL_APPROVAL);
    } else {
      setPlotBFault(faultObj);
      setPlotBTimestamp(ts);
      setPlotBApproval(INITIAL_APPROVAL);
    }
    if (reviewPlotId === plotId) setReviewPlotId(null);
  };

  const handleClearFault = (plotId: 'plot-a' | 'plot-b') => {
    const ts = formatReadingTimestamp(new Date());
    if (plotId === 'plot-a') {
      setPlotAFault(INITIAL_FAULT);
      setPlotATimestamp(ts);
      setPlotAApproval(INITIAL_APPROVAL);
    } else {
      setPlotBFault(INITIAL_FAULT);
      setPlotBTimestamp(ts);
      setPlotBApproval(INITIAL_APPROVAL);
    }
  };

  const handleResetAll = () => {
    const ts = formatReadingTimestamp(new Date());
    setPlotAMoisture(PLOT_A.defaultMoisture);
    setPlotBMoisture(PLOT_B.defaultMoisture);
    setPlotAThreshold(PLOT_A.defaultThreshold);
    setPlotBThreshold(PLOT_B.defaultThreshold);
    setRainfallForecast(0);
    setPlotAFault(INITIAL_FAULT);
    setPlotBFault(INITIAL_FAULT);
    setPlotAApproval(INITIAL_APPROVAL);
    setPlotBApproval(INITIAL_APPROVAL);
    setPlotATimestamp(ts);
    setPlotBTimestamp(ts);
    setReviewPlotId(null);
  };

  const handleConfirmApproval = () => {
    const ts = formatReadingTimestamp(new Date());
    if (reviewPlotId === 'plot-a' && recommendationA.status === 'IRRIGATE') {
      setPlotAApproval({ status: 'AUTHORISED', updatedAt: ts });
    } else if (reviewPlotId === 'plot-b' && recommendationB.status === 'IRRIGATE') {
      setPlotBApproval({ status: 'AUTHORISED', updatedAt: ts });
    }
    setReviewPlotId(null);
  };

  const handleDismissApproval = () => {
    const ts = formatReadingTimestamp(new Date());
    if (reviewPlotId === 'plot-a') {
      setPlotAApproval({ status: 'DISMISSED', updatedAt: ts });
    } else if (reviewPlotId === 'plot-b') {
      setPlotBApproval({ status: 'DISMISSED', updatedAt: ts });
    }
    setReviewPlotId(null);
  };

  const activeModalPlot =
    reviewPlotId === 'plot-a' ? PLOT_A : reviewPlotId === 'plot-b' ? PLOT_B : null;
  const activeModalMoisture = reviewPlotId === 'plot-a' ? effectiveA : effectiveB;
  const activeModalThreshold =
    reviewPlotId === 'plot-a' ? plotAThreshold : plotBThreshold;
  const activeModalRecommendation =
    reviewPlotId === 'plot-a'
      ? recommendationA
      : reviewPlotId === 'plot-b'
      ? recommendationB
      : null;

  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#0f172a] flex flex-col">
      <Header currentTime={currentTime} />

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* Overview Section */}
        <OverviewMetrics
          monitoredPlots={overview.monitoredPlots}
          averageMoisture={overview.averageMoisture}
          weather={weather}
          attentionCount={overview.attentionCount}
          irrigateCount={irrigateCount}
          reviewCount={reviewCount}
        />

        {/* Expandable Interactive Demo Controls */}
        <DemoControls
          expanded={controlsExpanded}
          onToggleExpanded={() => setControlsExpanded((prev) => !prev)}
          plotAMoisture={plotAMoisture}
          plotBMoisture={plotBMoisture}
          rainfallForecast={rainfallForecast}
          plotAFault={plotAFault}
          plotBFault={plotBFault}
          onPlotAMoistureChange={handlePlotAMoistureChange}
          onPlotBMoistureChange={handlePlotBMoistureChange}
          onRainfallChange={handleRainfallChange}
          onSimulateFault={handleSimulateFault}
          onClearFault={handleClearFault}
          onResetAll={handleResetAll}
        />

        {/* Two-Plot Monitoring Grid */}
        <section aria-label="Plot monitoring" className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <PlotCard
            plot={PLOT_A}
            effectiveMoisture={effectiveA}
            threshold={plotAThreshold}
            lastUpdated={plotATimestamp}
            recommendation={recommendationA}
            faultState={plotAFault}
            approval={plotAApproval}
            onThresholdChange={handlePlotAThresholdChange}
            onOpenReview={() => setReviewPlotId('plot-a')}
            onClearFault={() => handleClearFault('plot-a')}
          />

          <PlotCard
            plot={PLOT_B}
            effectiveMoisture={effectiveB}
            threshold={plotBThreshold}
            lastUpdated={plotBTimestamp}
            recommendation={recommendationB}
            faultState={plotBFault}
            approval={plotBApproval}
            onThresholdChange={handlePlotBThresholdChange}
            onOpenReview={() => setReviewPlotId('plot-b')}
            onClearFault={() => handleClearFault('plot-b')}
          />
        </section>

        {/* Weather, Deterministic Rule Priority & System Data Integrity */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <div className="flex flex-col gap-5">
            <WeatherPanel weather={weather} />
            <DecisionRulesCard />
          </div>
          <SystemIntegrityPanel items={integrityItems} />
        </div>
      </main>

      <footer className="mt-6 border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#64748b]">
          <p>
            ARVUM Prototype Demonstration · Farmer-controlled decision support only. No physical sensors, weather APIs, or irrigation pumps are connected.
          </p>
          <p className="whitespace-nowrap">
            Nashik, Maharashtra, India
          </p>
        </div>
      </footer>

      <FarmerApprovalModal
        open={reviewPlotId !== null}
        plot={activeModalPlot}
        effectiveMoisture={activeModalMoisture}
        threshold={activeModalThreshold}
        rainfallForecast={rainfallForecast}
        recommendation={activeModalRecommendation}
        onConfirm={handleConfirmApproval}
        onDismiss={handleDismissApproval}
        onClose={() => setReviewPlotId(null)}
      />
    </div>
  );
}
