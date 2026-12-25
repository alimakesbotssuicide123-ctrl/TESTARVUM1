import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { STORAGE_KEY } from '../data/simulationData.ts';
import { detectActiveFarm, isValidFarmProfile } from './farmDetection.ts';

function validFarm() {
  return {
    name: 'Patil Heritage Vineyards',
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'Niphad',
    coordinates: '20.0757° N, 74.1112° E',
    totalAreaValue: 4.5,
    totalAreaUnit: 'Hectares' as const,
    updatedAt: '25/12/2026, 03:30:00 pm',
  };
}

function makeReadOnlyStorage(entries: Record<string, string>) {
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null;
    },
    setItem() {
      throw new Error('setItem must never be called during farm detection');
    },
    removeItem() {
      throw new Error('removeItem must never be called during farm detection');
    },
    clear() {
      throw new Error('clear must never be called during farm detection');
    },
  };
}

test('detectActiveFarm accepts a schema-valid arvum_v2_state record without writing', () => {
  const storage = makeReadOnlyStorage({
    [STORAGE_KEY]: JSON.stringify({
      farm: validFarm(),
      fields: [],
      systemMode: 'simulation',
      weatherPreset: 'dry',
      historyLog: [],
    }),
  });
  const result = detectActiveFarm(storage);
  assert.equal(result.hasActiveFarm, true);
  assert.equal(result.storageKey, STORAGE_KEY);
  assert.equal(result.farm?.name, 'Patil Heritage Vineyards');
});

test('detectActiveFarm returns false when storage is absent, empty, malformed, or farm is null', () => {
  const invalidPayloads: Array<Record<string, string>> = [
    {},
    { [STORAGE_KEY]: '' },
    { [STORAGE_KEY]: '   ' },
    { [STORAGE_KEY]: '{not valid json' },
    { [STORAGE_KEY]: '[]' },
    { [STORAGE_KEY]: '"string"' },
    { [STORAGE_KEY]: JSON.stringify({ farm: null, fields: [] }) },
    { [STORAGE_KEY]: JSON.stringify({ farm: validFarm(), fields: 'not-an-array' }) },
    { [STORAGE_KEY]: JSON.stringify({ farm: { ...validFarm(), name: '' }, fields: [] }) },
    { [STORAGE_KEY]: JSON.stringify({ farm: { ...validFarm(), totalAreaValue: -1 }, fields: [] }) },
    { [STORAGE_KEY]: JSON.stringify({ farm: { ...validFarm(), totalAreaUnit: 'Bigha' }, fields: [] }) },
    { [STORAGE_KEY]: JSON.stringify({ farm: { ...validFarm(), updatedAt: '' }, fields: [] }) },
    // Unrelated keys must never be treated as valid farm persistence.
    { arvum_v2_domain_state: JSON.stringify({ farm: validFarm(), fields: [] }) },
    { arvum_fields: JSON.stringify([{ id: 'x' }]) },
  ];

  for (const entries of invalidPayloads) {
    const result = detectActiveFarm(makeReadOnlyStorage(entries));
    assert.equal(result.hasActiveFarm, false);
    assert.equal(result.farm, null);
    assert.equal(result.storageKey, null);
  }
});

test('isValidFarmProfile rejects incomplete or non-object farm records', () => {
  assert.equal(isValidFarmProfile(validFarm()), true);
  assert.equal(isValidFarmProfile(null), false);
  assert.equal(isValidFarmProfile([]), false);
  assert.equal(isValidFarmProfile({ ...validFarm(), village: '   ' }), false);
  assert.equal(isValidFarmProfile({ ...validFarm(), totalAreaValue: Number.NaN }), false);
  assert.equal(isValidFarmProfile({ ...validFarm(), totalAreaValue: 0 }), false);
  // Blank coordinates are valid (optional field persisted as ''), non-strings are not.
  assert.equal(isValidFarmProfile({ ...validFarm(), coordinates: '' }), true);
  assert.equal(isValidFarmProfile({ ...validFarm(), coordinates: '   ' }), true);
  assert.equal(isValidFarmProfile({ ...validFarm(), coordinates: undefined }), false);
  assert.equal(isValidFarmProfile({ ...validFarm(), coordinates: null }), false);
});

test('public surfaces stay isolated from recommendation engine, writes, and hardware APIs', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const files = [
    path.join(root, 'components/PublicLayout.tsx'),
    path.join(root, 'pages/LandingPage.tsx'),
    path.join(root, 'pages/SimulatedDemoPage.tsx'),
  ];
  const forbidden = [
    'utils/recommendation',
    'simulationData',
    'localStorage',
    'sessionStorage',
    'WebSocket',
    'navigator.serial',
    'fetch(',
    'XMLHttpRequest',
    'EventSource',
    'ESP32',
  ];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const token of forbidden) {
      assert.equal(
        content.includes(token),
        false,
        `Unexpected token "${token}" found in ${path.basename(filePath)}`
      );
    }
  }
});
