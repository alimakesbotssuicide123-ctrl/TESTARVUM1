import React, { useState } from 'react';
import {
  AREA_UNITS,
  CROP_PRESETS,
  DATA_SOURCES,
  DEFAULT_DRY_ADC,
  DEFAULT_WET_ADC,
  getSuggestedThreshold,
  GROWTH_STAGES,
  IRRIGATION_METHODS,
  moistureToDemoAdc,
  resolveVarietyProfile,
  SOIL_TYPES,
  VARIETY_SUGGESTIONS,
} from '../data/simulationData';
import {
  AreaUnit,
  CalibrationStatus,
  DataSourceType,
  FieldRecord,
  GrowthStage,
  IrrigationMethod,
  SoilType,
} from '../types/arvum';
import { classifySoilPh } from '../utils/recommendation';

interface FieldManagerProps {
  fields: FieldRecord[];
  onSaveField: (field: FieldRecord, isNew: boolean) => void;
  onDeleteField: (fieldId: string) => void;
}

interface FieldFormState {
  id: string | null;
  name: string;
  areaValue: string;
  areaUnit: AreaUnit;
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  irrigationMethod: IrrigationMethod;
  soilType: SoilType;
  soilPh: string;
  drainageNotes: string;
  organicMatterNotes: string;
  dataSource: DataSourceType;
  esp32Pin: string;
  baselineThreshold: string;
  moisture: string;
  adcValue: string;
  dryAdcRef: string;
  wetAdcRef: string;
  calibrationStatus: CalibrationStatus;
  sensorCalibrated: boolean;
}

function emptyForm(): FieldFormState {
  return {
    id: null,
    name: '',
    areaValue: '1.0',
    areaUnit: 'Hectares',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    irrigationMethod: 'Drip',
    soilType: 'Loamy',
    soilPh: '',
    drainageNotes: '',
    organicMatterNotes: '',
    dataSource: 'Simulated Probe',
    esp32Pin: 'GPIO 33',
    baselineThreshold: String(getSuggestedThreshold('Grapes', 'Vegetative', 'Thompson Seedless')),
    moisture: '34',
    adcValue: '',
    dryAdcRef: String(DEFAULT_DRY_ADC),
    wetAdcRef: String(DEFAULT_WET_ADC),
    calibrationStatus: 'CALIBRATED',
    sensorCalibrated: true,
  };
}

function fieldToForm(field: FieldRecord): FieldFormState {
  return {
    id: field.id,
    name: field.name,
    areaValue: String(field.areaValue),
    areaUnit: field.areaUnit,
    cropType: field.cropType,
    variety: field.variety,
    growthStage: field.growthStage,
    irrigationMethod: field.irrigationMethod,
    soilType: field.soilType,
    soilPh: field.soilPh === null ? '' : String(field.soilPh),
    drainageNotes: field.drainageNotes,
    organicMatterNotes: field.organicMatterNotes,
    dataSource: field.dataSource,
    esp32Pin: field.esp32Pin,
    baselineThreshold: String(field.baselineThreshold),
    moisture: String(field.moisture),
    adcValue: field.adcValue === null ? '' : String(field.adcValue),
    dryAdcRef: field.dryAdcRef === null ? '' : String(field.dryAdcRef),
    wetAdcRef: field.wetAdcRef === null ? '' : String(field.wetAdcRef),
    calibrationStatus: field.calibrationStatus || 'CALIBRATED',
    sensorCalibrated: field.calibrationStatus === 'CALIBRATED',
  };
}

export const FieldManager: React.FC<FieldManagerProps> = ({
  fields,
  onSaveField,
  onDeleteField,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FieldFormState>(emptyForm);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const parsedPh = form.soilPh.trim() === '' ? null : parseFloat(form.soilPh);
  const phClass = classifySoilPh(parsedPh);

  const handleOpenAdd = () => {
    setForm(emptyForm());
    setError('');
    setFormOpen(true);
  };

  const handleOpenEdit = (field: FieldRecord) => {
    setForm(fieldToForm(field));
    setError('');
    setFormOpen(true);
  };

  const handleCropChange = (nextCrop: string) => {
    const preset = CROP_PRESETS.find((c) => c.cropType === nextCrop);
    setForm((prev) => ({
      ...prev,
      cropType: nextCrop,
      variety: preset ? preset.defaultVariety : prev.variety,
      baselineThreshold: String(getSuggestedThreshold(nextCrop, prev.growthStage)),
    }));
  };

  const handleStageChange = (nextStage: GrowthStage) => {
    setForm((prev) => ({
      ...prev,
      growthStage: nextStage,
      baselineThreshold: String(getSuggestedThreshold(prev.cropType, nextStage)),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const areaNum = parseFloat(form.areaValue);
    const thresholdNum = parseFloat(form.baselineThreshold);
    const moistureNum = parseFloat(form.moisture);

    if (!form.name.trim()) {
      setError('Field Identifier is required.');
      return;
    }
    if (Number.isNaN(areaNum) || areaNum <= 0) {
      setError('Field Area must be a positive number.');
      return;
    }
    if (Number.isNaN(thresholdNum) || thresholdNum < 10 || thresholdNum > 80) {
      setError('Demonstration baseline threshold must be between 10% and 80%.');
      return;
    }
    if (Number.isNaN(moistureNum) || moistureNum < 0 || moistureNum > 100) {
      setError('Initial soil moisture must be between 0% and 100%.');
      return;
    }
    const parsedAdc =
      form.adcValue.trim() === '' ? null : parseInt(form.adcValue, 10);

    if (parsedPh !== null && (Number.isNaN(parsedPh) || parsedPh < 0 || parsedPh > 14)) {
      setError('Soil pH must be between 0.0 and 14.0 (or left blank).');
      return;
    }
    if (
      parsedAdc !== null &&
      (Number.isNaN(parsedAdc) || parsedAdc < 0 || parsedAdc > 4095)
    ) {
      setError('ADC reading must be an integer between 0 and 4095 (or left blank).');
      return;
    }

    const nowTime = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });

    const isNew = form.id === null;
    const existing = !isNew ? fields.find((f) => f.id === form.id) : undefined;
    const finalMoisture = Math.round(moistureNum);
    const parsedDry = form.dryAdcRef.trim() === '' ? null : parseInt(form.dryAdcRef, 10);
    const parsedWet = form.wetAdcRef.trim() === '' ? null : parseInt(form.wetAdcRef, 10);

    const record: FieldRecord = {
      id: existing ? existing.id : `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: form.name.trim(),
      areaValue: Math.round(areaNum * 100) / 100,
      areaUnit: form.areaUnit,
      cropType: form.cropType,
      variety: form.variety.trim() || 'Unspecified',
      growthStage: form.growthStage,
      irrigationMethod: form.irrigationMethod,
      soilType: form.soilType,
      soilPh: parsedPh === null ? null : Math.round(parsedPh * 10) / 10,
      drainageNotes: form.drainageNotes.trim(),
      organicMatterNotes: form.organicMatterNotes.trim(),
      dataSource: form.dataSource,
      esp32Pin: form.esp32Pin.trim() || 'GPIO 33',
      baselineThreshold: Math.round(thresholdNum),
      moisture: finalMoisture,
      adcValue:
        parsedAdc === null ? moistureToDemoAdc(finalMoisture) : parsedAdc,
      dryAdcRef: parsedDry !== null && !Number.isNaN(parsedDry) ? parsedDry : null,
      wetAdcRef: parsedWet !== null && !Number.isNaN(parsedWet) ? parsedWet : null,
      calibrationStatus: form.calibrationStatus,
      sensorCalibrated: form.calibrationStatus === 'CALIBRATED',
      sensorStatus: form.calibrationStatus === 'SENSOR_FAULT' ? 'fault' : 'nominal',
      lastUpdated: nowTime,
      history: existing
        ? existing.history
        : [
            { day: 'Mon', moisture: Math.min(92, finalMoisture + 9) },
            { day: 'Tue', moisture: Math.min(90, finalMoisture + 7) },
            { day: 'Wed', moisture: Math.min(89, finalMoisture + 5) },
            { day: 'Thu', moisture: Math.min(88, finalMoisture + 4) },
            { day: 'Fri', moisture: Math.min(86, finalMoisture + 2) },
            { day: 'Sat', moisture: Math.min(85, finalMoisture + 1) },
            { day: 'Sun', moisture: finalMoisture },
          ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    };

    onSaveField(record, isNew);
    setFormOpen(false);
    setError('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0f172a]">
            Soil Profile & Field Manager
          </h2>
          <p className="text-xs text-[#64748b] mt-0.5">
            Add, edit, or delete any number of fields. Thresholds are <strong className="font-semibold text-[#064e3b]">Demonstration Baseline Thresholds</strong> only.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#064e3b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053f30] transition-colors whitespace-nowrap"
        >
          <span aria-hidden="true">+</span>
          <span>Add New Field</span>
        </button>
      </div>

      {/* Add / Edit Form Drawer */}
      {formOpen && (
        <section className="rounded-xl border border-[#064e3b]/30 bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between pb-3.5 border-b border-[#e2e8f0]">
            <h3 className="font-display text-base font-bold text-[#0f172a]">
              {form.id ? 'Edit Field Profile' : 'Register New Field'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs font-semibold text-[#64748b] hover:text-[#0f172a]"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {error && (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div className="md:col-span-2">
                <label htmlFor="fld-name" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Field Identifier *
                </label>
                <input
                  id="fld-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g., Block D - West Onion"
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="fld-area" className="block text-xs font-semibold text-[#0f172a] mb-1">
                    Area *
                  </label>
                  <input
                    id="fld-area"
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={form.areaValue}
                    onChange={(e) => setForm({ ...form, areaValue: e.target.value })}
                    className="w-full rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-2 font-mono text-sm tabular-nums text-[#0f172a]"
                  />
                </div>
                <div>
                  <label htmlFor="fld-unit" className="block text-xs font-semibold text-[#0f172a] mb-1">
                    Unit
                  </label>
                  <select
                    id="fld-unit"
                    value={form.areaUnit}
                    onChange={(e) => setForm({ ...form, areaUnit: e.target.value as AreaUnit })}
                    className="w-full rounded-lg border border-[#e2e8f0] bg-white px-2 py-2 text-xs text-[#0f172a]"
                  >
                    {AREA_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label htmlFor="fld-crop" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Crop Type
                </label>
                <select
                  id="fld-crop"
                  value={form.cropType}
                  onChange={(e) => handleCropChange(e.target.value)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                >
                  {CROP_PRESETS.map((c) => (
                    <option key={c.cropType} value={c.cropType}>
                      {c.cropType}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fld-variety" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Variety
                </label>
                <input
                  id="fld-variety"
                  type="text"
                  list="variety-suggestions"
                  value={form.variety}
                  onChange={(e) => setForm({ ...form, variety: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                />
                <datalist id="variety-suggestions">
                  {(VARIETY_SUGGESTIONS[form.cropType] ?? []).map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
                {(() => {
                  const vp = resolveVarietyProfile(form.cropType, form.variety);
                  return (
                    <p
                      className={`mt-1 text-[10px] leading-snug ${
                        vp.isVarietySpecific ? 'text-[#064e3b]' : 'text-amber-800 font-medium'
                      }`}
                    >
                      {vp.profileLabel}
                    </p>
                  );
                })()}
              </div>
              <div>
                <label htmlFor="fld-stage" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Growth Stage
                </label>
                <select
                  id="fld-stage"
                  value={form.growthStage}
                  onChange={(e) => handleStageChange(e.target.value as GrowthStage)}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                >
                  {GROWTH_STAGES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fld-irr" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Irrigation Method
                </label>
                <select
                  id="fld-irr"
                  value={form.irrigationMethod}
                  onChange={(e) =>
                    setForm({ ...form, irrigationMethod: e.target.value as IrrigationMethod })
                  }
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                >
                  {IRRIGATION_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-2 border-t border-[#e2e8f0]">
              <div>
                <label htmlFor="fld-soil" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Soil Type
                </label>
                <select
                  id="fld-soil"
                  value={form.soilType}
                  onChange={(e) => setForm({ ...form, soilType: e.target.value as SoilType })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                >
                  {SOIL_TYPES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fld-ph" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Soil pH (optional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="fld-ph"
                    type="number"
                    step="0.1"
                    min="0"
                    max="14"
                    placeholder="e.g., 6.8"
                    value={form.soilPh}
                    onChange={(e) => setForm({ ...form, soilPh: e.target.value })}
                    className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#0f172a]"
                  />
                  <span
                    className={`shrink-0 text-[11px] font-semibold px-2 py-1 rounded border whitespace-nowrap ${
                      phClass === 'Acidic'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : phClass === 'Alkaline'
                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                        : phClass === 'Neutral'
                        ? 'bg-emerald-50 text-[#064e3b] border-emerald-200'
                        : 'bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]'
                    }`}
                  >
                    {phClass}
                  </span>
                </div>
                <p className="text-[10px] text-[#64748b] mt-0.5">
                  Diagnostic only — never triggers irrigation
                </p>
              </div>
              <div>
                <label htmlFor="fld-threshold" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  MAD Target (% of AWC)
                </label>
                <input
                  id="fld-threshold"
                  type="number"
                  min="10"
                  max="80"
                  value={form.baselineThreshold}
                  onChange={(e) => setForm({ ...form, baselineThreshold: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#0f172a]"
                />
                <p className="text-[10px] text-[#64748b] mt-0.5">Demonstration Benchmark</p>
              </div>
              <div>
                <label htmlFor="fld-moisture" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Current Moisture (VWC %)
                </label>
                <input
                  id="fld-moisture"
                  type="number"
                  min="0"
                  max="100"
                  value={form.moisture}
                  onChange={(e) => setForm({ ...form, moisture: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#0f172a]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="fld-source" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Assigned Data Source
                </label>
                <select
                  id="fld-source"
                  value={form.dataSource}
                  onChange={(e) =>
                    setForm({ ...form, dataSource: e.target.value as DataSourceType })
                  }
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                >
                  {DATA_SOURCES.map((ds) => (
                    <option key={ds} value={ds}>
                      {ds}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fld-pin" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  ESP32 Pin Label
                </label>
                <input
                  id="fld-pin"
                  type="text"
                  value={form.esp32Pin}
                  onChange={(e) => setForm({ ...form, esp32Pin: e.target.value })}
                  placeholder="GPIO 34"
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs text-[#0f172a]"
                />
              </div>

              <div>
                <label htmlFor="fld-drainage" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Soil Drainage Notes (optional)
                </label>
                <input
                  id="fld-drainage"
                  type="text"
                  value={form.drainageNotes}
                  onChange={(e) => setForm({ ...form, drainageNotes: e.target.value })}
                  placeholder="e.g., Well-drained raised beds"
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
              <div>
                <label htmlFor="fld-cal-status" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Calibration Status
                </label>
                <select
                  id="fld-cal-status"
                  value={form.calibrationStatus}
                  onChange={(e) => {
                    const next = e.target.value as CalibrationStatus;
                    setForm({
                      ...form,
                      calibrationStatus: next,
                      sensorCalibrated: next === 'CALIBRATED',
                    });
                  }}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-2 font-mono text-xs text-[#0f172a]"
                >
                  <option value="CALIBRATED">CALIBRATED</option>
                  <option value="CALIBRATION_IN_PROGRESS">CALIBRATION_IN_PROGRESS</option>
                  <option value="UNCALIBRATED">UNCALIBRATED</option>
                  <option value="SENSOR_FAULT">SENSOR_FAULT</option>
                </select>
              </div>
              <div>
                <label htmlFor="fld-dry-adc" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Dry Air ADC (0%)
                </label>
                <input
                  id="fld-dry-adc"
                  type="number"
                  min="0"
                  max="4095"
                  placeholder="e.g., 3400"
                  value={form.dryAdcRef}
                  onChange={(e) => setForm({ ...form, dryAdcRef: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#0f172a]"
                />
              </div>
              <div>
                <label htmlFor="fld-wet-adc" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Wet Sat. ADC (100%)
                </label>
                <input
                  id="fld-wet-adc"
                  type="number"
                  min="0"
                  max="4095"
                  placeholder="e.g., 900"
                  value={form.wetAdcRef}
                  onChange={(e) => setForm({ ...form, wetAdcRef: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#0f172a]"
                />
              </div>
              <div>
                <label htmlFor="fld-adc" className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Raw ADC (0–4095)
                </label>
                <input
                  id="fld-adc"
                  type="number"
                  min="0"
                  max="4095"
                  placeholder="Auto"
                  value={form.adcValue}
                  onChange={(e) => setForm({ ...form, adcValue: e.target.value })}
                  className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#0f172a]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="fld-organic" className="block text-xs font-semibold text-[#0f172a] mb-1">
                Organic Matter Notes (optional)
              </label>
              <input
                id="fld-organic"
                type="text"
                value={form.organicMatterNotes}
                onChange={(e) => setForm({ ...form, organicMatterNotes: e.target.value })}
                placeholder="e.g., Compost applied pre-pruning, mulch cover"
                className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-sm text-[#0f172a]"
              />
            </div>

            <div className="pt-3 border-t border-[#e2e8f0] flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#064e3b] px-5 py-2 text-xs font-semibold text-white hover:bg-[#053f30]"
              >
                {form.id ? 'Update Field' : 'Save Field'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Registered Fields Table */}
      <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
        {fields.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-display text-base font-bold text-[#0f172a]">
              No fields registered yet
            </p>
            <p className="mt-1 text-xs text-[#64748b]">
              Click &ldquo;Add New Field&rdquo; to register your first plot with crop and soil profile settings.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e2e8f0] bg-[#f8fafc]">
                  <th className="py-2.5 px-4 text-xs font-semibold text-[#64748b]">Field</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Crop & Stage</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Soil & pH</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Area</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Threshold</th>
                  <th className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">Source</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-[#64748b] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2e8f0]">
                {fields.map((field) => {
                  const fieldPhClass = classifySoilPh(field.soilPh);
                  return (
                    <tr key={field.id} className="hover:bg-[#f8fafc]/80 transition-colors">
                      <td className="py-3 px-4">
                        <p className="text-sm font-semibold text-[#0f172a]">{field.name}</p>
                        <p className="text-[11px] text-[#64748b]">{field.irrigationMethod} irrigation</p>
                      </td>
                      <td className="py-3 px-3">
                        <p className="text-xs font-medium text-[#0f172a]">
                          {field.cropType} · {field.variety}
                        </p>
                        <p className="text-[11px] text-[#64748b]">{field.growthStage}</p>
                      </td>
                      <td className="py-3 px-3">
                        <p className="text-xs font-medium text-[#0f172a]">{field.soilType}</p>
                        <p className="text-[11px] text-[#64748b] font-mono tabular-nums">
                          {field.soilPh !== null ? `pH ${field.soilPh} · ${fieldPhClass}` : 'pH not set'}
                        </p>
                      </td>
                      <td className="py-3 px-3 font-mono text-xs tabular-nums text-[#0f172a] whitespace-nowrap">
                        {field.areaValue} {field.areaUnit}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs tabular-nums text-[#064e3b] whitespace-nowrap">
                        {field.baselineThreshold}%
                      </td>
                      <td className="py-3 px-3 text-xs text-[#64748b] whitespace-nowrap">
                        {field.dataSource}
                        {field.dataSource === 'Live ESP32 Pin' ? ` (${field.esp32Pin})` : ''}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirmDeleteId === field.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteField(field.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded border border-amber-400 bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-[#e2e8f0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0f172a]"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(field)}
                              className="text-xs font-semibold text-[#064e3b] hover:underline"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(field.id)}
                              className="text-xs font-semibold text-[#64748b] hover:text-amber-800 hover:underline"
                            >
                              Delete
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
