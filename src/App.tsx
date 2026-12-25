import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  appRouteHref,
  classifyRoute,
  navigateToRoute,
  ONBOARDING_COMPLETION_ROUTE,
  readRoute,
  type AppRoute,
} from './routing/route';
import { PublicLayout } from './components/PublicLayout';
import { LandingPage } from './pages/LandingPage';
import { SimulatedDemoPage } from './pages/SimulatedDemoPage';
import { AdvisoryHistoryTab } from './components/AdvisoryHistoryTab';
import { FarmerApprovalModal } from './components/FarmerApprovalModal';
import { FarmOnboarding } from './components/FarmOnboarding';
import { FarmSettings } from './components/FarmSettings';
import { FieldDetailModal } from './components/FieldDetailModal';
import { FieldManager } from './components/FieldManager';
import { OverviewTab } from './components/OverviewTab';
import { SimulationPanel } from './components/SimulationPanel';
import { TopNav } from './components/TopNav';
import { ValidationTestSuiteTab } from './components/ValidationTestSuiteTab';
import {
  createContrastDemoFields,
  createInitialDemoFields,
  createInitialSeedLog,
  DEFAULT_DRY_ADC,
  DEFAULT_WET_ADC,
  moistureToDemoAdc,
  STORAGE_KEY,
  WEATHER_PRESETS,
} from './data/simulationData';
import {
  ArvumStoreState,
  CalibrationStatus,
  EngineTestPresetId,
  FarmProfile,
  FieldRecord,
  NavTab,
  RecommendationResult,
  SystemMode,
  WeatherPreset,
} from './types/arvum';
import {
  buildSnapshotKey,
  calculateFarmSummary,
  createAuditEntry,
  evaluateFieldRecord,
  formatReadingTime,
  getDataSourceTag,
  getEffectiveSensorStatus,
} from './utils/recommendation';

function normalizeField(raw: Partial<FieldRecord>, idx: number): FieldRecord {
  const moisture = typeof raw.moisture === 'number' && Number.isFinite(raw.moisture) ? raw.moisture : 30;
  const derivedStatus: CalibrationStatus =
    raw.calibrationStatus === 'UNCALIBRATED' ||
    raw.calibrationStatus === 'CALIBRATION_IN_PROGRESS' ||
    raw.calibrationStatus === 'CALIBRATED' ||
    raw.calibrationStatus === 'SENSOR_FAULT'
      ? raw.calibrationStatus
      : raw.sensorStatus === 'fault'
      ? 'SENSOR_FAULT'
      : raw.sensorCalibrated === false
      ? 'UNCALIBRATED'
      : 'CALIBRATED';

  return {
    id: raw.id || `fld-migrated-${idx}`,
    name: raw.name || `Field ${idx + 1}`,
    areaValue: typeof raw.areaValue === 'number' && raw.areaValue > 0 ? raw.areaValue : 1.0,
    areaUnit: raw.areaUnit === 'Acres' ? 'Acres' : 'Hectares',
    cropType: raw.cropType || 'Grapes',
    variety: raw.variety || 'Thompson Seedless',
    growthStage: raw.growthStage || 'Vegetative',
    irrigationMethod: raw.irrigationMethod || 'Drip',
    soilType: raw.soilType || 'Loamy',
    soilPh: typeof raw.soilPh === 'number' ? raw.soilPh : null,
    drainageNotes: raw.drainageNotes || '',
    organicMatterNotes: raw.organicMatterNotes || '',
    dataSource: raw.dataSource || 'Simulated Probe',
    esp32Pin: raw.esp32Pin || 'GPIO 34',
    baselineThreshold:
      typeof raw.baselineThreshold === 'number' && Number.isFinite(raw.baselineThreshold)
        ? raw.baselineThreshold
        : 35,
    moisture,
    adcValue:
      raw.adcValue !== undefined ? raw.adcValue : moistureToDemoAdc(moisture),
    dryAdcRef:
      raw.dryAdcRef !== undefined
        ? raw.dryAdcRef
        : derivedStatus === 'UNCALIBRATED'
        ? null
        : DEFAULT_DRY_ADC,
    wetAdcRef:
      raw.wetAdcRef !== undefined
        ? raw.wetAdcRef
        : derivedStatus === 'CALIBRATED'
        ? DEFAULT_WET_ADC
        : null,
    calibrationStatus: derivedStatus,
    sensorCalibrated: derivedStatus === 'CALIBRATED',
    sensorStatus:
      derivedStatus === 'SENSOR_FAULT'
        ? 'fault'
        : raw.sensorStatus === 'offline'
        ? 'offline'
        : 'nominal',
    lastUpdated: raw.lastUpdated || formatReadingTime(new Date()),
    history: Array.isArray(raw.history) && raw.history.length > 0
      ? raw.history
      : [
          { day: 'Mon', moisture: Math.min(90, moisture + 6) },
          { day: 'Tue', moisture: Math.min(90, moisture + 5) },
          { day: 'Wed', moisture: Math.min(90, moisture + 4) },
          { day: 'Thu', moisture: Math.min(90, moisture + 3) },
          { day: 'Fri', moisture: Math.min(90, moisture + 2) },
          { day: 'Sat', moisture: Math.min(90, moisture + 1) },
          { day: 'Sun', moisture },
        ],
    approvalAction: raw.approvalAction || 'Pending',
    approvalTimestamp: raw.approvalTimestamp ?? null,
    approvalSnapshotKey: raw.approvalSnapshotKey ?? null,
  };
}

function loadInitialState(): ArvumStoreState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ArvumStoreState>;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.fields)) {
        const validPreset: WeatherPreset =
          parsed.weatherPreset === 'heatwave' ||
          parsed.weatherPreset === 'drizzle' ||
          parsed.weatherPreset === 'heavy_rain' ||
          parsed.weatherPreset === 'incomplete'
            ? parsed.weatherPreset
            : 'dry';
        return {
          farm: parsed.farm ?? null,
          fields: parsed.fields.map((f, i) => normalizeField(f, i)),
          systemMode:
            parsed.systemMode === 'manual' || parsed.systemMode === 'live'
              ? parsed.systemMode
              : 'simulation',
          weatherPreset: validPreset,
          historyLog: Array.isArray(parsed.historyLog) ? parsed.historyLog : [],
        };
      }
    }
  } catch {
    // Fallback cleanly if localStorage is corrupted or unavailable
  }

  return {
    farm: null,
    fields: [],
    systemMode: 'simulation',
    weatherPreset: 'dry',
    historyLog: [],
  };
}

function DashboardApp({
  forceOnboarding = false,
  onOnboardingComplete,
}: {
  forceOnboarding?: boolean;
  onOnboardingComplete?: () => void;
}) {
  const [store, setStore] = useState<ArvumStoreState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [activeTestPreset, setActiveTestPreset] = useState<EngineTestPresetId | null>(null);
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
  const [detailFieldId, setDetailFieldId] = useState<string | null>(null);
  const [approvalFieldId, setApprovalFieldId] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [store]);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const weather = WEATHER_PRESETS[store.weatherPreset];

  const evaluations = useMemo<Record<string, RecommendationResult>>(() => {
    const map: Record<string, RecommendationResult> = {};
    for (const field of store.fields) {
      map[field.id] = evaluateFieldRecord(field, weather, store.systemMode);
    }
    return map;
  }, [store.fields, store.systemMode, weather]);

  const summary = useMemo(
    () =>
      calculateFarmSummary(
        store.fields,
        store.fields.map((f) => evaluations[f.id])
      ),
    [store.fields, evaluations]
  );

  const handleCompleteOnboarding = (farm: FarmProfile, loadSampleFields: boolean) => {
    setStore({
      farm,
      fields: loadSampleFields ? createInitialDemoFields() : [],
      systemMode: 'simulation',
      weatherPreset: 'dry',
      historyLog: loadSampleFields ? createInitialSeedLog() : [],
    });
    setActiveTestPreset(null);
    setActiveTab('overview');
    onOnboardingComplete?.();
  };

  const handleSaveFarm = (updatedFarm: FarmProfile) => {
    setStore((prev) => ({ ...prev, farm: updatedFarm }));
  };

  const handleResetWorkspace = () => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    setStore({
      farm: null,
      fields: [],
      systemMode: 'simulation',
      weatherPreset: 'dry',
      historyLog: [],
    });
    setActiveTestPreset(null);
    setDetailFieldId(null);
    setApprovalFieldId(null);
    setDrawerOpen(false);
    setActiveTab('overview');
  };

  const handleSaveField = (field: FieldRecord, isNew: boolean) => {
    setStore((prev) => {
      const nextFields = isNew
        ? [...prev.fields, field]
        : prev.fields.map((f) => (f.id === field.id ? field : f));
      const nextWeather = WEATHER_PRESETS[prev.weatherPreset];
      const nextLog = isNew
        ? [
            createAuditEntry({
              field,
              rainfallMm: nextWeather.rainfallMm,
              recommendation: evaluateFieldRecord(field, nextWeather, prev.systemMode).status,
              farmerAction: 'Pending',
              dataSourceTag: getDataSourceTag(field.dataSource, prev.systemMode),
              effectiveMoisture: field.moisture,
              note: 'New field registered in Field Manager.',
            }),
            ...prev.historyLog,
          ]
        : prev.historyLog;
      return { ...prev, fields: nextFields, historyLog: nextLog };
    });
    setActiveTestPreset(null);
  };

  const handleDeleteField = (fieldId: string) => {
    setStore((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.id !== fieldId),
    }));
    if (detailFieldId === fieldId) setDetailFieldId(null);
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  const handleModeChange = (mode: SystemMode) => {
    setStore((prev) => ({
      ...prev,
      systemMode: mode,
      fields: prev.fields.map((f) => ({
        ...f,
        approvalAction: 'Pending',
        approvalTimestamp: null,
        approvalSnapshotKey: null,
      })),
    }));
    setActiveTestPreset(null);
    setApprovalFieldId(null);
  };

  const handleWeatherChange = (preset: WeatherPreset) => {
    setStore((prev) => ({
      ...prev,
      weatherPreset: preset,
      fields: prev.fields.map((f) => ({
        ...f,
        approvalAction: 'Pending',
        approvalTimestamp: null,
        approvalSnapshotKey: null,
      })),
    }));
    setActiveTestPreset(null);
    setApprovalFieldId(null);
  };

  const handleMoistureChange = (fieldId: string, moisture: number) => {
    const ts = formatReadingTime(new Date());
    setStore((prev) => ({
      ...prev,
      fields: prev.fields.map((f) =>
        f.id === fieldId
          ? {
              ...f,
              moisture,
              adcValue: moistureToDemoAdc(
                moisture,
                f.dryAdcRef ?? DEFAULT_DRY_ADC,
                f.wetAdcRef ?? DEFAULT_WET_ADC
              ),
              lastUpdated: ts,
              approvalAction: 'Pending',
              approvalTimestamp: null,
              approvalSnapshotKey: null,
            }
          : f
      ),
    }));
    setActiveTestPreset(null);
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  const handleCalibrationChange = (fieldId: string, status: CalibrationStatus) => {
    const ts = formatReadingTime(new Date());
    setStore((prev) => ({
      ...prev,
      fields: prev.fields.map((f) =>
        f.id === fieldId
          ? {
              ...f,
              calibrationStatus: status,
              sensorCalibrated: status === 'CALIBRATED',
              sensorStatus: status === 'SENSOR_FAULT' ? 'fault' : 'nominal',
              dryAdcRef:
                status === 'UNCALIBRATED' ? null : f.dryAdcRef ?? DEFAULT_DRY_ADC,
              wetAdcRef:
                status === 'CALIBRATED' ? f.wetAdcRef ?? DEFAULT_WET_ADC : null,
              adcValue:
                status === 'SENSOR_FAULT'
                  ? 18
                  : moistureToDemoAdc(
                      f.moisture,
                      f.dryAdcRef ?? DEFAULT_DRY_ADC,
                      f.wetAdcRef ?? DEFAULT_WET_ADC
                    ),
              lastUpdated: ts,
              approvalAction: 'Pending',
              approvalTimestamp: null,
              approvalSnapshotKey: null,
            }
          : f
      ),
    }));
    setActiveTestPreset(null);
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  const handleResetReadings = () => {
    setStore((prev) => ({
      ...prev,
      systemMode: 'simulation',
      weatherPreset: 'dry',
      fields: createInitialDemoFields(),
    }));
    setActiveTestPreset(null);
    setApprovalFieldId(null);
  };

  const handleRunTestPreset = (presetId: EngineTestPresetId) => {
    const ts = formatReadingTime(new Date());
    setActiveTestPreset(presetId);
    setApprovalFieldId(null);

    if (presetId === 'sensor_uncalibrated') {
      const base = createInitialDemoFields();
      base[0] = {
        ...base[0],
        calibrationStatus: 'UNCALIBRATED',
        sensorCalibrated: false,
        dryAdcRef: null,
        wetAdcRef: null,
        sensorStatus: 'nominal',
        lastUpdated: ts,
      };
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'dry', fields: base }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'sensor_fault_adc') {
      const base = createInitialDemoFields();
      base[0] = {
        ...base[0],
        adcValue: 18,
        calibrationStatus: 'SENSOR_FAULT',
        sensorCalibrated: false,
        sensorStatus: 'fault',
        lastUpdated: ts,
      };
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'dry', fields: base }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'severe_deficit_clay') {
      const base = createInitialDemoFields();
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'dry', fields: base }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'high_etc_pre_stress') {
      const base = createInitialDemoFields();
      base[1] = {
        ...base[1],
        cropType: 'Grapes',
        variety: 'Thompson Seedless',
        growthStage: 'Flowering/Fruit Set',
        soilType: 'Loamy',
        moisture: 26,
        adcValue: moistureToDemoAdc(26),
        baselineThreshold: 35,
        calibrationStatus: 'CALIBRATED',
        sensorCalibrated: true,
        sensorStatus: 'nominal',
        lastUpdated: ts,
      };
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'heatwave', fields: base }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'low_moisture_heavy_rain') {
      const base = createInitialDemoFields();
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'heavy_rain', fields: base }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'sandy_vs_clay_contrast') {
      setStore((prev) => ({
        ...prev,
        systemMode: 'simulation',
        weatherPreset: 'dry',
        fields: createContrastDemoFields(),
      }));
      setActiveTab('overview');
      return;
    }

    if (presetId === 'incomplete_weather') {
      const base = createInitialDemoFields();
      setStore((prev) => ({ ...prev, systemMode: 'simulation', weatherPreset: 'incomplete', fields: base }));
      setActiveTab('overview');
    }
  };

  const handleFarmerDecision = (action: 'Approved' | 'Dismissed') => {
    if (!approvalFieldId) return;
    const field = store.fields.find((f) => f.id === approvalFieldId);
    if (!field) return;
    const evalRes = evaluations[field.id];
    const effSensor = getEffectiveSensorStatus(field, store.systemMode);
    if (action === 'Approved' && evalRes.status === 'REVIEW') return;

    const tag = getDataSourceTag(field.dataSource, store.systemMode);
    const snap = buildSnapshotKey(
      field.moisture,
      field.baselineThreshold,
      weather.rainfallMm,
      effSensor,
      field.soilType,
      field.calibrationStatus
    );
    const ts = formatReadingTime(new Date());

    const entry = createAuditEntry({
      field,
      rainfallMm: weather.rainfallMm,
      recommendation: evalRes.status,
      farmerAction: action,
      dataSourceTag: tag,
      effectiveMoisture: effSensor === 'offline' ? null : field.moisture,
      note:
        action === 'Approved'
          ? `Farmer approved irrigation (${evalRes.diagnostics.dataIntegrity.dataConfidenceLabel} — demo only, no physical pump connected).`
          : `Farmer dismissed irrigation recommendation (${evalRes.diagnostics.dataIntegrity.dataConfidenceLabel}).`,
    });

    setStore((prev) => ({
      ...prev,
      fields: prev.fields.map((f) =>
        f.id === field.id
          ? {
              ...f,
              approvalAction: action,
              approvalTimestamp: ts,
              approvalSnapshotKey: snap,
            }
          : f
      ),
      historyLog: [entry, ...prev.historyLog],
    }));
    setApprovalFieldId(null);
  };

  if (!store.farm || forceOnboarding) {
    return <FarmOnboarding onComplete={handleCompleteOnboarding} />;
  }

  const detailField = detailFieldId
    ? store.fields.find((f) => f.id === detailFieldId) ?? null
    : null;
  const approvalField = approvalFieldId
    ? store.fields.find((f) => f.id === approvalFieldId) ?? null
    : null;

  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#0f172a] flex flex-col">
      <TopNav
        farm={store.farm}
        fieldCount={store.fields.length}
        activeTab={activeTab}
        systemMode={store.systemMode}
        currentTime={currentTime}
        drawerOpen={drawerOpen}
        onSelectTab={setActiveTab}
        onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
      />

      <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {drawerOpen && activeTab !== 'hardware' && (
          <SimulationPanel
            compact
            fields={store.fields}
            systemMode={store.systemMode}
            weatherPreset={store.weatherPreset}
            activeTestPreset={activeTestPreset}
            onModeChange={handleModeChange}
            onWeatherChange={handleWeatherChange}
            onMoistureChange={handleMoistureChange}
            onCalibrationChange={handleCalibrationChange}
            onRunTestPreset={handleRunTestPreset}
            onResetReadings={handleResetReadings}
          />
        )}

        {activeTab === 'overview' && (
          <OverviewTab
            fields={store.fields}
            evaluations={evaluations}
            summary={summary}
            weather={weather}
            systemMode={store.systemMode}
            onSelectField={setDetailFieldId}
            onOpenApproval={setApprovalFieldId}
            onOpenAddField={() => setActiveTab('fields')}
          />
        )}

        {activeTab === 'fields' && (
          <FieldManager
            fields={store.fields}
            onSaveField={handleSaveField}
            onDeleteField={handleDeleteField}
          />
        )}

        {activeTab === 'hardware' && (
          <SimulationPanel
            fields={store.fields}
            systemMode={store.systemMode}
            weatherPreset={store.weatherPreset}
            activeTestPreset={activeTestPreset}
            onModeChange={handleModeChange}
            onWeatherChange={handleWeatherChange}
            onMoistureChange={handleMoistureChange}
            onCalibrationChange={handleCalibrationChange}
            onRunTestPreset={handleRunTestPreset}
            onResetReadings={handleResetReadings}
          />
        )}

        {activeTab === 'validation' && (
          <ValidationTestSuiteTab onApplyPreset={handleRunTestPreset} />
        )}

        {activeTab === 'history' && (
          <AdvisoryHistoryTab entries={store.historyLog} />
        )}

        {activeTab === 'settings' && (
          <FarmSettings
            farm={store.farm}
            onSaveFarm={handleSaveFarm}
            onResetWorkspace={handleResetWorkspace}
          />
        )}
      </main>

      <footer className="mt-6 border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#64748b]">
          <p>
            ARVUM 2.2 · Agricultural Logic Audit & Correction · Farmer-controlled decision support persisted in browser localStorage. Benchmarks labeled [FAO-56 Literature Derived], [Demonstration Benchmark], or [Provisional].
          </p>
          <p className="whitespace-nowrap">
            {store.farm.district}, {store.farm.state}, {store.farm.country}
          </p>
        </div>
      </footer>

      <FieldDetailModal
        field={detailField}
        recommendation={detailField ? evaluations[detailField.id] : null}
        weather={weather}
        systemMode={store.systemMode}
        onClose={() => setDetailFieldId(null)}
        onOpenApproval={setApprovalFieldId}
      />

      <FarmerApprovalModal
        open={approvalField !== null}
        field={approvalField}
        weather={weather}
        recommendation={approvalField ? evaluations[approvalField.id] : null}
        dataSourceTag={
          approvalField
            ? getDataSourceTag(approvalField.dataSource, store.systemMode)
            : null
        }
        onApprove={() => handleFarmerDecision('Approved')}
        onDismiss={() => handleFarmerDecision('Dismissed')}
        onClose={() => setApprovalFieldId(null)}
      />
    </div>
  );
}


// Public routes are deliberately kept outside DashboardApp. This means the
// landing page and public demo never mount the persistence-owning dashboard.

function getCurrentRoute(): AppRoute {
  return readRoute(window.location);
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(getCurrentRoute);

  const syncRoute = useCallback(() => {
    setRoute(getCurrentRoute());
  }, []);

  useEffect(() => {
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, [syncRoute]);

  useEffect(() => {
    if (route.path === '/' && route.section) {
      const id = route.section;
      window.requestAnimationFrame(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [route.path, route.section]);

  const routeKind = classifyRoute(route.path);
  const protocol =
    typeof window === 'undefined' ? 'https:' : window.location.protocol;

  const handleOnboardingComplete = useCallback(() => {
    if (classifyRoute(getCurrentRoute().path) === 'app_onboarding') {
      navigateToRoute(ONBOARDING_COMPLETION_ROUTE, { replace: true });
    }
  }, []);

  if (routeKind === 'demo') return <SimulatedDemoPage />;
  if (routeKind === 'landing') return <LandingPage />;
  if (routeKind === 'app_dashboard' || routeKind === 'app_onboarding') {
    return (
      <DashboardApp
        forceOnboarding={routeKind === 'app_onboarding'}
        onOnboardingComplete={handleOnboardingComplete}
      />
    );
  }

  return (
    <PublicLayout currentPath={route.path} showMobileSectionNav={false}>
      <main id="main-content" className="grid min-h-[60vh] place-items-center px-6 py-16">
        <div className="max-w-md text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
            ARVUM
          </p>
          <h1 className="mt-3 font-display text-3xl font-bold text-slate-900">
            Page not found
          </h1>
          <p className="mt-3 text-slate-600">
            The page you requested (<span className="font-mono text-sm">{route.path}</span>) does not exist.
          </p>
          <a
            className="mt-6 inline-flex rounded-full bg-emerald-900 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
            href={appRouteHref('/', protocol)}
          >
            Return to ARVUM
          </a>
        </div>
      </main>
    </PublicLayout>
  );
}
