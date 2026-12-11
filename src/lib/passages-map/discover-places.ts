/**
 * Progressive place discovery for the Passages Map.
 *
 * Sample track endpoints (and sparse mid-track points), then resolve the
 * closest curated port / reverse-geocoded town. Cells are keyed on a
 * ~0.1° grid so sailing the same coast again does not re-resolve or
 * stack duplicate labels.
 *
 * Curated MAJOR_CITIES are already drawn as static labels — discovery
 * must never re-emit those names at track coordinates (that caused
 * offshore / repeated “Palma”, “Antibes”, etc.).
 */

import { MAJOR_CITIES } from './major-cities';
import {
  CLOSE_MATCH_NM,
  findNearestPort,
} from './nearest-port';

/** ~0.1° ≈ 6 nm of latitude — same anchorage / port approach. */
export const PLACE_CELL_DEG = 0.1;

/** Sample along a long passage about every this many nautical miles. */
const SAMPLE_EVERY_NM = 120;

/** Cap how many brand-new cells we ask the API to resolve per batch. */
export const MAX_DISCOVER_PER_BATCH = 10;

/**
 * Same curated name within this distance collapses to one discovered label.
 * Wider than a single approach so coastal repeats don't stack.
 */
export const PLACE_NAME_MERGE_NM = 80;

export type DiscoveredPlaceKind = 'city' | 'town' | 'port';

export type DiscoveredPlace = {
  cellKey: string;
  lat: number;
  lon: number;
  name: string;
  kind: DiscoveredPlaceKind;
  /** Nearest curated hub when primary label is a geocoded town. */
  portName?: string | null;
};

export type TrackPlaceSample = {
  cellKey: string;
  lat: number;
  lon: number;
};

export function placeCellKey(lat: number, lon: number): string {
  const r = (n: number) =>
    (Math.round(n / PLACE_CELL_DEG) * PLACE_CELL_DEG).toFixed(1);
  return `${r(lat)},${r(lon)}`;
}

function haversineNm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 3440.065;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Collect unique place samples from passage LineStrings: start, end,
 * and sparse mid-track points so coastal hops unlock intermediate towns.
 */
export function collectTrackPlaceSamples(
  featureCollections: Array<GeoJSON.FeatureCollection | null | undefined>,
): TrackPlaceSample[] {
  const byCell = new Map<string, TrackPlaceSample>();

  const add = (lat: number, lon: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const cellKey = placeCellKey(lat, lon);
    if (byCell.has(cellKey)) return;
    byCell.set(cellKey, { cellKey, lat, lon });
  };

  for (const fc of featureCollections) {
    for (const feature of fc?.features ?? []) {
      if (feature.geometry?.type !== 'LineString') continue;
      const coords = feature.geometry.coordinates as [number, number][];
      if (!coords.length) continue;

      const [startLon, startLat] = coords[0]!;
      const [endLon, endLat] = coords[coords.length - 1]!;
      add(startLat, startLon);
      add(endLat, endLon);

      let sinceNm = 0;
      for (let i = 1; i < coords.length; i++) {
        const [lon0, lat0] = coords[i - 1]!;
        const [lon1, lat1] = coords[i]!;
        sinceNm += haversineNm(lat0, lon0, lat1, lon1);
        if (sinceNm >= SAMPLE_EVERY_NM) {
          add(lat1, lon1);
          sinceNm = 0;
        }
      }
    }
  }

  return [...byCell.values()];
}

/** True when `name` matches a curated MAJOR_CITIES entry (any location). */
export function isCuratedPlaceName(name: string): boolean {
  const needle = normalizePlaceName(name);
  if (!needle) return false;
  return MAJOR_CITIES.some((c) => normalizePlaceName(c.name) === needle);
}

/**
 * True when `name` is already covered by the static world city list
 * within `maxNm` of this sample (so we don't double-label Antibes etc.).
 */
export function isCoveredByMajorCity(
  lat: number,
  lon: number,
  name: string,
  maxNm = CLOSE_MATCH_NM,
): boolean {
  const needle = normalizePlaceName(name);
  if (!needle) return false;
  for (const c of MAJOR_CITIES) {
    if (normalizePlaceName(c.name) !== needle) continue;
    if (haversineNm(lat, lon, c.lat, c.lon) <= maxNm) return true;
  }
  return false;
}

export function normalizePlaceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Instant curated-port resolution (no network).
 *
 * Curated hubs are already drawn via MAJOR_CITIES — never invent a
 * second pin on the track line (that caused offshore / repeated names).
 */
export function resolveSampleFromCurated(
  _sample: TrackPlaceSample,
): DiscoveredPlace | null {
  return null;
}

/**
 * Prefer the better of two labels sharing a name (port over town;
 * closer to a curated hub; otherwise first-seen).
 */
function preferPlace(a: DiscoveredPlace, b: DiscoveredPlace): DiscoveredPlace {
  if (a.kind === 'port' && b.kind !== 'port') return a;
  if (b.kind === 'port' && a.kind !== 'port') return b;
  const hubA = findNearestPort(a.lat, a.lon, { maxDistanceNm: PLACE_NAME_MERGE_NM });
  const hubB = findNearestPort(b.lat, b.lon, { maxDistanceNm: PLACE_NAME_MERGE_NM });
  if (hubA && hubB) {
    return hubA.distanceNm <= hubB.distanceNm ? a : b;
  }
  if (hubA) return a;
  if (hubB) return b;
  return a;
}

/**
 * Collapse places that share a name within `mergeNm`.
 * Also drops any name that already exists on the static MAJOR_CITIES layer.
 */
export function dedupeDiscoveredPlaces(
  places: DiscoveredPlace[],
  mergeNm = PLACE_NAME_MERGE_NM,
): DiscoveredPlace[] {
  const out: DiscoveredPlace[] = [];
  for (const raw of places) {
    if (!raw?.name || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lon)) {
      continue;
    }
    // Never mirror curated hubs — those pins live on MAJOR_CITIES.
    if (isCuratedPlaceName(raw.name)) continue;
    if (raw.portName && isCuratedPlaceName(raw.portName) && raw.kind === 'port') {
      continue;
    }

    const key = normalizePlaceName(raw.name);
    if (!key) continue;

    const dupIdx = out.findIndex(
      (o) =>
        normalizePlaceName(o.name) === key &&
        haversineNm(o.lat, o.lon, raw.lat, raw.lon) <= mergeNm,
    );
    if (dupIdx >= 0) {
      out[dupIdx] = preferPlace(out[dupIdx]!, raw);
      continue;
    }

    // Same name far away still collapses if it's clearly one place name
    // (e.g. repeated coastal unlocks of the same town spelling).
    const farDupIdx = out.findIndex((o) => normalizePlaceName(o.name) === key);
    if (farDupIdx >= 0) {
      out[farDupIdx] = preferPlace(out[farDupIdx]!, raw);
      continue;
    }

    out.push(raw);
  }
  return out;
}

/**
 * Final gate before drawing HTML markers — curated names + towns stripped.
 */
export function filterDiscoveredPlacesForDisplay(
  places: DiscoveredPlace[],
): DiscoveredPlace[] {
  return dedupeDiscoveredPlaces(places).filter((p) => p.kind !== 'town');
}

const STORAGE_PREFIX = 'sj:passages-map:places:';

export function loadCachedDiscoveredPlaces(
  userId: string,
): DiscoveredPlace[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + userId);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DiscoveredPlace[];
    if (!Array.isArray(parsed)) return [];
    return dedupeDiscoveredPlaces(
      parsed.filter(
        (p) =>
          p &&
          typeof p.cellKey === 'string' &&
          typeof p.name === 'string' &&
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lon),
      ),
    );
  } catch {
    return [];
  }
}

export function saveCachedDiscoveredPlaces(
  userId: string,
  places: DiscoveredPlace[],
): void {
  if (typeof window === 'undefined') return;
  try {
    const deduped = dedupeDiscoveredPlaces(places);
    window.localStorage.setItem(
      STORAGE_PREFIX + userId,
      JSON.stringify(deduped),
    );
  } catch {
    /* quota / private mode */
  }
}

export function mergeDiscoveredPlaces(
  existing: DiscoveredPlace[],
  incoming: DiscoveredPlace[],
): DiscoveredPlace[] {
  const byCell = new Map<string, DiscoveredPlace>();
  for (const p of existing) byCell.set(p.cellKey, p);
  for (const p of incoming) {
    if (!byCell.has(p.cellKey)) byCell.set(p.cellKey, p);
  }
  return dedupeDiscoveredPlaces([...byCell.values()]);
}
