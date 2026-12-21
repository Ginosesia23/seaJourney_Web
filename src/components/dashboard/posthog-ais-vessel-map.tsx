'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import {
  ComposableMap,
  Geographies,
  Geography,
  Marker,
  ZoomableGroup,
} from 'react-simple-maps';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const GEO_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';
const DEFAULT_CENTER: [number, number] = [10, 20];
const MIN_ZOOM = 1;
const MAX_ZOOM = 16;
const ZOOM_STEP = 1.45;

export type AisMapVessel = {
  id: string;
  name: string;
  mmsi: string | null;
  imo: string | null;
  managerId: string | null;
  managerName: string | null;
  trackingEnabled: boolean;
  pollEnabled: boolean;
  crewTracked: boolean;
  lat: number | null;
  lng: number | null;
  speedKn: number | null;
  course: number | null;
  heading: number | null;
  state: string | null;
  navStatus: string | null;
  positionAt: string | null;
  fetchedAt: string | null;
  stale: boolean;
  error: string | null;
};

function stateFill(state: string | null, stale: boolean): string {
  if (stale) return 'hsl(var(--muted-foreground))';
  switch (state) {
    case 'underway':
      return 'hsl(199 89% 48%)';
    case 'at-anchor':
      return 'hsl(38 92% 50%)';
    case 'in-port':
      return 'hsl(160 84% 39%)';
    case 'in-yard':
      return 'hsl(271 81% 56%)';
    default:
      return 'hsl(var(--primary))';
  }
}

function formatAge(iso: string | null): string {
  if (!iso) return 'No fix yet';
  try {
    return formatDistanceToNow(parseISO(iso), { addSuffix: true });
  } catch {
    return iso;
  }
}

function trackingLabel(vessel: AisMapVessel): string {
  if (vessel.trackingEnabled && vessel.crewTracked) return 'Vessel + crew tracking';
  if (vessel.trackingEnabled) return 'Vessel tracking';
  if (vessel.crewTracked) return 'Crew tracking';
  if (vessel.pollEnabled) return 'AIS polling';
  return 'Tracked';
}

export function PostHogAisVesselMap({
  vessels,
}: {
  vessels: AisMapVessel[];
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [markerZoom, setMarkerZoom] = useState(1);
  const [center, setCenter] = useState<[number, number]>(DEFAULT_CENTER);
  const [query, setQuery] = useState('');
  const mapShellRef = useRef<HTMLDivElement | null>(null);

  const mapped = useMemo(
    () => vessels.filter((vessel) => vessel.lat != null && vessel.lng != null),
    [vessels],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return vessels;
    return vessels.filter((vessel) =>
      [vessel.name, vessel.mmsi, vessel.imo, vessel.managerName, vessel.state]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [query, vessels]);
  const selected = vessels.find((vessel) => vessel.id === selectedId) ?? null;
  const inv = 1 / Math.max(markerZoom, 1);

  useEffect(() => {
    const shell = mapShellRef.current;
    if (!shell) return;
    const stopPageScroll = (event: WheelEvent) => {
      event.preventDefault();
    };
    shell.addEventListener('wheel', stopPageScroll, { passive: false });
    return () => shell.removeEventListener('wheel', stopPageScroll);
  }, [vessels.length]);

  const clampZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

  const zoomBy = (factor: number) => {
    const next = clampZoom(Number((zoom * factor).toFixed(3)));
    setZoom(next);
    setMarkerZoom(next);
  };

  const resetView = () => {
    setZoom(1);
    setMarkerZoom(1);
    setCenter(DEFAULT_CENTER);
  };

  const focusVessel = (vessel: AisMapVessel) => {
    setSelectedId(vessel.id);
    if (vessel.lat == null || vessel.lng == null) return;
    setCenter([vessel.lng, vessel.lat]);
    const next = Math.max(zoom, 4);
    setZoom(next);
    setMarkerZoom(next);
  };

  if (vessels.length === 0) {
    return (
      <p className="px-4 py-8 text-sm text-muted-foreground">
        No vessels are using AIS tracking right now.
      </p>
    );
  }

  return (
    <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div
        ref={mapShellRef}
        className="relative overflow-hidden rounded-lg border bg-muted/20 overscroll-contain"
        style={{ touchAction: 'none' }}
      >
        <div className="absolute right-2 top-2 z-10 flex flex-col gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 bg-background/95"
            onClick={() => zoomBy(ZOOM_STEP)}
            aria-label="Zoom in"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 bg-background/95"
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            aria-label="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 bg-background/95"
            onClick={resetView}
            aria-label="Reset map"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        </div>
        <ComposableMap
          projection="geoMercator"
          projectionConfig={{ scale: 120, center: DEFAULT_CENTER }}
          className="h-[420px] w-full"
          style={{ width: '100%', height: 420 }}
        >
          <ZoomableGroup
            center={center}
            zoom={zoom}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            onMove={({ zoom: nextZoom }) => {
              if (Math.abs(nextZoom - markerZoom) > 0.02) setMarkerZoom(clampZoom(nextZoom));
            }}
            onMoveEnd={({ coordinates, zoom: nextZoom }) => {
              const next = clampZoom(nextZoom);
              setCenter(coordinates as [number, number]);
              setZoom(next);
              setMarkerZoom(next);
            }}
          >
            <Geographies geography={GEO_URL}>
              {({ geographies }) =>
                geographies.map((geo) => (
                  <Geography
                    key={geo.rsmKey}
                    geography={geo}
                    fill="hsl(var(--muted))"
                    stroke="hsl(var(--border))"
                    strokeWidth={0.4 * inv}
                    style={{
                      default: { outline: 'none' },
                      hover: { outline: 'none', fill: 'hsl(var(--muted-foreground) / 0.25)' },
                      pressed: { outline: 'none' },
                    }}
                  />
                ))
              }
            </Geographies>
            {mapped.map((vessel) => {
              const heading = vessel.heading ?? vessel.course ?? 0;
              const active = selectedId === vessel.id;
              return (
                <Marker key={vessel.id} coordinates={[vessel.lng as number, vessel.lat as number]}>
                  <g
                    className="cursor-pointer"
                    transform={`rotate(${heading})`}
                    onClick={() => focusVessel(vessel)}
                  >
                    <circle
                      r={(active ? 7 : 5.2) * inv}
                      fill={stateFill(vessel.state, vessel.stale)}
                      fillOpacity={vessel.stale ? 0.45 : 0.92}
                      stroke="hsl(var(--background))"
                      strokeWidth={1.2 * inv}
                    />
                    <path
                      d={`M 0 ${-8 * inv} L ${3.2 * inv} ${-2.4 * inv} L ${-3.2 * inv} ${-2.4 * inv} Z`}
                      fill={stateFill(vessel.state, vessel.stale)}
                      opacity={vessel.stale ? 0.5 : 1}
                    />
                    <title>
                      {vessel.name}
                      {vessel.state ? ` · ${vessel.state}` : ''}
                    </title>
                  </g>
                  {zoom >= 2.4 ? (
                    <text
                      textAnchor="start"
                      x={8 * inv}
                      y={3 * inv}
                      fontSize={9 * inv}
                      fill="hsl(var(--foreground))"
                      stroke="hsl(var(--background))"
                      strokeWidth={2.4 * inv}
                      paintOrder="stroke"
                      style={{ pointerEvents: 'none' }}
                    >
                      {vessel.name}
                    </text>
                  ) : null}
                </Marker>
              );
            })}
          </ZoomableGroup>
        </ComposableMap>
        <div className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-[11px] text-muted-foreground">
          <span>{mapped.length} mapped</span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> Underway
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> At anchor
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> In port
          </span>
          <span>Use + / − or scroll over the map to zoom. The page stays still.</span>
        </div>
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search vessel, MMSI, manager…"
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
        />
        {selected ? (
          <div className="rounded-lg border px-3 py-3">
            <div className="text-sm font-medium">{selected.name}</div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {trackingLabel(selected)}
              {selected.mmsi ? ` · MMSI ${selected.mmsi}` : ''}
            </p>
            <dl className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">State</dt>
                <dd className="capitalize">{selected.state?.replace(/-/g, ' ') || '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Speed</dt>
                <dd>{selected.speedKn != null ? `${selected.speedKn.toFixed(1)} kn` : '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Last fix</dt>
                <dd>{formatAge(selected.positionAt)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Position</dt>
                <dd className="font-mono text-[11px]">
                  {selected.lat != null && selected.lng != null
                    ? `${selected.lat.toFixed(4)}, ${selected.lng.toFixed(4)}`
                    : 'No position stored'}
                </dd>
              </div>
              {selected.managerName ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Manager</dt>
                  <dd className="truncate">{selected.managerName}</dd>
                </div>
              ) : null}
            </dl>
            {selected.stale ? (
              <p className="mt-2 text-[11px] text-amber-700">Last fix is more than 6 hours old.</p>
            ) : null}
            {selected.error ? (
              <p className="mt-2 text-[11px] text-destructive">{selected.error}</p>
            ) : null}
            {selected.managerId ? (
              <Link
                href={`/dashboard/users/${selected.managerId}`}
                className="mt-3 inline-block text-xs hover:underline"
              >
                Open manager profile
              </Link>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Click a vessel on the map or in the list to inspect its last AIS fix.
          </p>
        )}
        <div className="max-h-[280px] overflow-y-auto rounded-lg border">
          {filtered.map((vessel) => (
            <button
              key={vessel.id}
              type="button"
              onClick={() => focusVessel(vessel)}
              className={cn(
                'flex w-full items-start justify-between gap-2 border-b px-3 py-2 text-left last:border-b-0 hover:bg-muted/40',
                selectedId === vessel.id && 'bg-muted/50',
              )}
            >
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium">{vessel.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {vessel.lat == null ? 'No position stored' : formatAge(vessel.positionAt)}
                </span>
              </span>
              <span
                className="mt-1 h-2 w-2 shrink-0 rounded-full"
                style={{ background: stateFill(vessel.state, vessel.stale) }}
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
