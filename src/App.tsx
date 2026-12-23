import { useEffect, useMemo, useState } from 'react';
import { AdvisoryHistoryTab } from './components/AdvisoryHistoryTab';
import { FarmerApprovalModal } from './components/FarmerApprovalModal';
import { FarmOnboarding } from './components/FarmOnboarding';
import { FarmSettings } from './components/FarmSettings';
import { FieldDetailModal } from './components/FieldDetailModal';
import { FieldManager } from './components/FieldManager';
import { OverviewTab } from './components/OverviewTab';
import { SimulationPanel } from './components/SimulationPanel';
import { TopNav } from './components/TopNav';
import {
  createInitialDemoFields,
  createInitialSeedLog,
  STORAGE_KEY,
  WEATHER_PRESETS,
} from './data/simulationData';
import {
  ArvumStoreState,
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
  evaluateFieldRecommendation,
  formatReadingTime,
  getDataSourceTag,
  getEffectiveSensorStatus,
} from './utils/recommendation';

function loadInitialState(): ArvumStoreState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ArvumStoreState>;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.fields)) {
        return {
          farm: parsed.farm ?? null,
          fields: parsed.fields,
          systemMode:
            parsed.systemMode === 'manual' || parsed.systemMode === 'live'
              ? parsed.systemMode
              : 'simulation',
          weatherPreset:
            parsed.weatherPreset === 'drizzle' || parsed.weatherPreset === 'heavy_rain'
              ? parsed.weatherPreset
              : 'dry',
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

export default function App() {
  const [store, setStore] = useState<ArvumStoreState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
  const [detailFieldId, setDetailFieldId] = useState<string | null>(null);
  const [approvalFieldId, setApprovalFieldId] = useState<string | null>(null);

  // Persist entire state to window.localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [store]);

  // Dynamic live clock
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const weather = WEATHER_PRESETS[store.weatherPreset];

  // Deterministic 3-state evaluations for every registered field
  const evaluations = useMemo<Record<string, RecommendationResult>>(() => {
    const map: Record<string, RecommendationResult> = {};
    for (const field of store.fields) {
      const effectiveSensorStatus = getEffectiveSensorStatus(field, store.systemMode);
      map[field.id] = evaluateFieldRecommendation({
        moisture: field.moisture,
        threshold: field.baselineThreshold,
        rainfallMm: weather.rainfallMm,
        sensorStatus: effectiveSensorStatus,
      });
    }
    return map;
  }, [store.fields, store.systemMode, weather.rainfallMm]);

  const summary = useMemo(
    () =>
      calculateFarmSummary(
        store.fields,
        store.fields.map((f) => evaluations[f.id])
      ),
    [store.fields, evaluations]
  );

  // Onboarding completion
  const handleCompleteOnboarding = (farm: FarmProfile, loadSampleFields: boolean) => {
    setStore({
      farm,
      fields: loadSampleFields ? createInitialDemoFields() : [],
      systemMode: 'simulation',
      weatherPreset: 'dry',
      historyLog: loadSampleFields ? createInitialSeedLog() : [],
    });
    setActiveTab('overview');
  };

  // Farm Settings save
  const handleSaveFarm = (updatedFarm: FarmProfile) => {
    setStore((prev) => ({ ...prev, farm: updatedFarm }));
  };

  // Full workspace reset (returns to onboarding)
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
    setDetailFieldId(null);
    setApprovalFieldId(null);
    setDrawerOpen(false);
    setActiveTab('overview');
  };

  // Field Manager CRUD
  const handleSaveField = (field: FieldRecord, isNew: boolean) => {
    setStore((prev) => {
      const nextFields = isNew
        ? [...prev.fields, field]
        : prev.fields.map((f) => (f.id === field.id ? field : f));
      const nextLog = isNew
        ? [
            createAuditEntry({
              field,
              rainfallMm: WEATHER_PRESETS[prev.weatherPreset].rainfallMm,
              recommendation: evaluateFieldRecommendation({
                moisture: field.moisture,
                threshold: field.baselineThreshold,
                rainfallMm: WEATHER_PRESETS[prev.weatherPreset].rainfallMm,
                sensorStatus: getEffectiveSensorStatus(field, prev.systemMode),
              }).status,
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
  };

  const handleDeleteField = (fieldId: string) => {
    setStore((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.id !== fieldId),
    }));
    if (detailFieldId === fieldId) setDetailFieldId(null);
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  // Hardware & Simulation controls (invalidate outdated approvals automatically)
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
              lastUpdated: ts,
              approvalAction: 'Pending',
              approvalTimestamp: null,
              approvalSnapshotKey: null,
            }
          : f
      ),
    }));
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  const handleToggleFault = (fieldId: string) => {
    const ts = formatReadingTime(new Date());
    setStore((prev) => ({
      ...prev,
      fields: prev.fields.map((f) =>
        f.id === fieldId
          ? {
              ...f,
              sensorStatus: f.sensorStatus === 'fault' ? 'nominal' : 'fault',
              lastUpdated: ts,
              approvalAction: 'Pending',
              approvalTimestamp: null,
              approvalSnapshotKey: null,
            }
          : f
      ),
    }));
    if (approvalFieldId === fieldId) setApprovalFieldId(null);
  };

  const handleResetReadings = () => {
    const defaults = createInitialDemoFields();
    const ts = formatReadingTime(new Date());
    setStore((prev) => ({
      ...prev,
      weatherPreset: 'dry',
      fields: prev.fields.map((f) => {
        const match = defaults.find((d) => d.id === f.id);
        return {
          ...f,
          moisture: match ? match.moisture : 34,
          sensorStatus: 'nominal',
          lastUpdated: ts,
          approvalAction: 'Pending',
          approvalTimestamp: null,
          approvalSnapshotKey: null,
        };
      }),
    }));
    setApprovalFieldId(null);
  };

  // Farmer Approval / Dismissal -> Append to Immutable Audit Log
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
      effSensor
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
          ? 'Farmer approved irrigation (demo only — no physical pump connected).'
          : 'Farmer dismissed irrigation recommendation.',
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

  // Show Onboarding if no farm profile exists in localStorage
  if (!store.farm) {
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
        {/* Top-level collapsible Simulation Drawer */}
        {drawerOpen && activeTab !== 'hardware' && (
          <SimulationPanel
            compact
            fields={store.fields}
            systemMode={store.systemMode}
            weatherPreset={store.weatherPreset}
            onModeChange={handleModeChange}
            onWeatherChange={handleWeatherChange}
            onMoistureChange={handleMoistureChange}
            onToggleFault={handleToggleFault}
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
            onModeChange={handleModeChange}
            onWeatherChange={handleWeatherChange}
            onMoistureChange={handleMoistureChange}
            onToggleFault={handleToggleFault}
            onResetReadings={handleResetReadings}
          />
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
            ARVUM 2.0 Prototype · Farmer-controlled decision support persisted in browser localStorage. No physical sensors, weather APIs, or pumps connected.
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
