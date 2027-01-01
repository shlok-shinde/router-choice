import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minus,
  Plus,
  Wind,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  computeHeatmapRiskGrid,
  interpolateTruckPosition,
  RISK_COLORS_DARK,
  RISK_COLORS_LIGHT,
  RISK_LABELS,
} from '../domain/riskEngine';
import {
  IdwCanvasFallback,
  IdwWebGLController,
  prepareHeatmapData,
} from './idwHeatmapLayer';
import { RiskBadge } from '../components/RiskBadge';
import type {
  Checkpoint,
  CorridorHeatmap,
  HeatmapMetric,
  PinnedCheckpoint,
  Recommendation,
  RouteOption,
  ThemeMode,
} from '../types/api';

const STYLE_LIGHT =
  (import.meta.env.VITE_MAP_STYLE_LIGHT as string | undefined) ||
  'https://tiles.openfreemap.org/styles/positron';
const STYLE_DARK =
  (import.meta.env.VITE_MAP_STYLE_DARK as string | undefined) ||
  'https://tiles.openfreemap.org/styles/fiord';

interface MapCanvasProps {
  routes: RouteOption[];
  recommendation: Recommendation;
  heatmap: CorridorHeatmap | null;
  metric: HeatmapMetric;
  theme: ThemeMode;
  loadWeightLb: number;
  selectedRouteId: string;
  hoveredRouteId: string | null;
  sliderHourRef: React.MutableRefObject<number>;
  sliderTickVersion: number; // increments when scrub triggers DOM marker updates (~15-60Hz via imperative call too!)
  railOpen: boolean;
  pinnedCheckpoint: PinnedCheckpoint | null;
  onSelectRoute: (routeId: string) => void;
  onHoverRoute: (routeId: string | null) => void;
  onPinCheckpoint: (cp: PinnedCheckpoint | null) => void;
  registerImperativeTimeHook: (fn: (hour: number) => void) => void;
  fitTrigger: number;
}

interface HoverTipState {
  x: number;
  y: number;
  routeLabel: string;
  cp: Checkpoint;
}

type LineFeature = {
  type: 'Feature';
  id?: string | number;
  properties: Record<string, unknown>;
  geometry: { type: 'LineString'; coordinates: [number, number][] };
};

type PointFeature = {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: { type: 'Point'; coordinates: [number, number] };
};

function haversineMiles(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 3958.7613;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Compute cumulative geodesic miles along polyline vertices, scaled to route.total_miles
 * so checkpoint mile markers align identically even on non-uniform OSRM/TomTom polylines.
 */
function buildCumulativeMiles(coords: [number, number][], targetTotalMiles: number): number[] {
  const cum = new Array<number>(coords.length);
  cum[0] = 0;
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + haversineMiles(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  const havTotal = cum[cum.length - 1];
  if (havTotal > 0.01 && targetTotalMiles > 0.01) {
    const scale = targetTotalMiles / havTotal;
    for (let i = 1; i < cum.length; i++) {
      cum[i] *= scale;
    }
  }
  return cum;
}

function buildSegmentedRouteGeoJson(routes: RouteOption[], recommendedId: string) {
  const features: LineFeature[] = [];

  for (const route of routes) {
    const coords = route.geometry.coordinates;
    const cps = route.checkpoints || route.checkpoints_base_10mi;
    const isRec = route.id === recommendedId;

    if (cps.length < 2 || coords.length < 2) {
      features.push({
        type: 'Feature',
        id: route.id,
        properties: {
          routeId: route.id,
          routeLabel: route.label,
          isRecommended: isRec,
          riskScore: cps[0]?.risk.score ?? 0,
        },
        geometry: { type: 'LineString', coordinates: coords },
      });
      continue;
    }

    // Slice polyline vertices STRICTLY by cumulative geodesic distance [a.mile, b.mile]
    // (never linear index mapping — prevents zig-zags on dense-city/sparse-highway OSRM geometries!)
    const totalMiles = route.total_miles > 0 ? route.total_miles : cps[cps.length - 1].mile;
    const cumMiles = buildCumulativeMiles(coords, totalMiles);
    let vertexCursor = 0;

    for (let i = 0; i < cps.length - 1; i++) {
      const a = cps[i];
      const b = cps[i + 1];
      const mStart = a.mile;
      const mEnd = b.mile;

      // Advance cursor to first vertex strictly past mStart
      while (vertexCursor < cumMiles.length && cumMiles[vertexCursor] <= mStart + 1e-4) {
        vertexCursor++;
      }

      const segCoords: [number, number][] = [[a.lon, a.lat]];
      let k = vertexCursor;
      while (k < cumMiles.length && cumMiles[k] < mEnd - 1e-4) {
        segCoords.push(coords[k]);
        k++;
      }
      segCoords.push([b.lon, b.lat]);
      vertexCursor = k;

      // Segment risk = worst of endpoints (conservative trucking safety)
      const segRisk = Math.max(a.risk.score, b.risk.score);
      features.push({
        type: 'Feature',
        properties: {
          routeId: route.id,
          routeLabel: route.label,
          isRecommended: isRec,
          riskScore: segRisk,
        },
        geometry: { type: 'LineString', coordinates: segCoords },
      });
    }
  }

  return { type: 'FeatureCollection' as const, features };
}

function buildRouteLinesGeoJson(routes: RouteOption[], recommendedId: string) {
  return {
    type: 'FeatureCollection' as const,
    features: routes.map((r, i) => ({
      type: 'Feature' as const,
      id: i + 1,
      properties: {
        routeId: r.id,
        routeLabel: r.label,
        isRecommended: r.id === recommendedId,
      },
      geometry: r.geometry,
    })),
  };
}

function buildCheckpointsGeoJson(routes: RouteOption[], recommendedId: string) {
  const features: PointFeature[] = [];
  for (const r of routes) {
    const cps = r.checkpoints || r.checkpoints_base_10mi;
    const isRec = r.id === recommendedId;
    cps.forEach((cp, idx) => {
      features.push({
        type: 'Feature',
        properties: {
          routeId: r.id,
          routeLabel: r.label,
          cpIndex: idx,
          isRecommended: isRec,
          mile: Math.round(cp.mile),
          mileLabel: `MI ${Math.round(cp.mile)}`,
          riskScore: cp.risk.score,
          isHazard: cp.risk.score >= 3,
          isNoTravel: cp.risk.score === 4,
          evenStep: idx % 2 === 0,
        },
        geometry: { type: 'Point', coordinates: [cp.lon, cp.lat] },
      });
    });
  }
  return { type: 'FeatureCollection' as const, features };
}

function buildOriginDestEl(label: 'A' | 'B', theme: ThemeMode): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '24px';
  el.style.height = '24px';
  el.style.borderRadius = '999px';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.fontFamily = '"JetBrains Mono", monospace';
  el.style.fontSize = '11px';
  el.style.fontWeight = '700';
  el.style.color = '#FFFFFF';
  el.style.background = label === 'A' ? '#0D9488' : '#043D4C';
  el.style.border = `2px solid ${theme === 'dark' ? '#061B22' : '#FFFFFF'}`;
  el.style.boxShadow = '0 3px 10px rgba(4, 61, 76, 0.38)';
  el.textContent = label;
  return el;
}

function buildTruckChevronEl(): { root: HTMLDivElement; rotor: HTMLDivElement; pill: HTMLDivElement } {
  const root = document.createElement('div');
  root.style.position = 'relative';
  root.style.width = '28px';
  root.style.height = '28px';
  root.style.pointerEvents = 'none';

  const pulse = document.createElement('div');
  pulse.className = 'truck-pulse-ring';
  root.appendChild(pulse);

  const badge = document.createElement('div');
  badge.style.position = 'relative';
  badge.style.width = '28px';
  badge.style.height = '28px';
  badge.style.borderRadius = '999px';
  badge.style.background = '#043D4C';
  badge.style.border = '2.5px solid #FFFFFF';
  badge.style.boxShadow = '0 4px 14px rgba(4, 61, 76, 0.5)';
  badge.style.display = 'flex';
  badge.style.alignItems = 'center';
  badge.style.justifyContent = 'center';

  const rotor = document.createElement('div');
  rotor.style.width = '14px';
  rotor.style.height = '14px';
  rotor.style.display = 'flex';
  rotor.style.alignItems = 'center';
  rotor.style.justifyContent = 'center';
  rotor.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M8 1.5L13.5 13.5L8 10.6L2.5 13.5L8 1.5Z" fill="#2DD4BF" stroke="#FFFFFF" stroke-width="0.8" stroke-linejoin="round"/></svg>`;
  badge.appendChild(rotor);
  root.appendChild(badge);

  const pill = document.createElement('div');
  pill.style.position = 'absolute';
  pill.style.left = '50%';
  pill.style.top = '-18px';
  pill.style.transform = 'translateX(-50%)';
  pill.style.background = '#043D4C';
  pill.style.color = '#FFFFFF';
  pill.style.fontFamily = '"JetBrains Mono", monospace';
  pill.style.fontSize = '9.5px';
  pill.style.fontWeight = '700';
  pill.style.padding = '1px 5px';
  pill.style.borderRadius = '999px';
  pill.style.whiteSpace = 'nowrap';
  pill.style.boxShadow = '0 2px 6px rgba(0,0,0,0.28)';
  pill.style.border = '1px solid rgba(188,221,222,0.4)';
  pill.textContent = 'At origin';
  root.appendChild(pill);

  return { root, rotor, pill };
}

function buildGhostDotEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '11px';
  el.style.height = '11px';
  el.style.borderRadius = '999px';
  el.style.background = 'rgba(255,255,255,0.92)';
  el.style.border = '2.5px solid #4A5A61';
  el.style.opacity = '0.72';
  el.style.boxShadow = '0 2px 6px rgba(0,0,0,0.25)';
  el.style.pointerEvents = 'none';
  return el;
}

export function MapCanvas({
  routes,
  recommendation,
  heatmap,
  metric,
  theme,
  loadWeightLb,
  selectedRouteId,
  hoveredRouteId,
  sliderHourRef,
  railOpen,
  pinnedCheckpoint,
  onSelectRoute,
  onHoverRoute,
  onPinCheckpoint,
  registerImperativeTimeHook,
  fitTrigger,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const styleLoadedRef = useRef(false);
  const currentThemeRef = useRef<ThemeMode>(theme);
  const routesRef = useRef(routes);
  const recRef = useRef(recommendation);
  const metricRef = useRef(metric);
  const loadRef = useRef(loadWeightLb);
  const selectedRef = useRef(selectedRouteId);
  const hoveredRef = useRef(hoveredRouteId);
  const heatmapRef = useRef(heatmap);

  // Keep refs fresh for imperative callbacks & style reloads
  routesRef.current = routes;
  recRef.current = recommendation;
  metricRef.current = metric;
  loadRef.current = loadWeightLb;
  selectedRef.current = selectedRouteId;
  hoveredRef.current = hoveredRouteId;
  heatmapRef.current = heatmap;

  const webglCtrlRef = useRef<IdwWebGLController | null>(null);
  const canvasCtrlRef = useRef<IdwCanvasFallback | null>(null);
  const useCanvasFallbackRef = useRef(false);

  const originMarkerRef = useRef<Marker | null>(null);
  const destMarkerRef = useRef<Marker | null>(null);
  const truckRecRef = useRef<{ marker: Marker; rotor: HTMLDivElement; pill: HTMLDivElement } | null>(null);
  const truckAltsRef = useRef<Marker[]>([]);

  const [mapReady, setMapReady] = useState(false);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [heatmapEngine, setHeatmapEngine] = useState<'webgl2' | 'canvas'>('webgl2');

  const routeMap = useMemo(() => {
    const m: Record<string, RouteOption> = {};
    for (const r of routes) m[r.id] = r;
    return m;
  }, [routes]);

  // Fit bounds helper accounting for floating rail + bottom scrubber
  const fitToRoutes = (duration = 600) => {
    const map = mapRef.current;
    const rts = routesRef.current;
    if (!map || rts.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    for (const r of rts) {
      for (const coord of r.geometry.coordinates) {
        bounds.extend(coord);
      }
    }
    if (bounds.isEmpty()) return;

    const isDesktop = window.innerWidth >= 1024;
    map.fitBounds(bounds, {
      padding: isDesktop
        ? { top: 76, right: 135, bottom: 142, left: railOpen ? 416 : 64 }
        : { top: 68, right: 32, bottom: 225, left: 32 },
      duration,
      maxZoom: 8.2,
    });
  };

  // Sync imperative Truck Ghost markers + Heatmap u_timeMix at 60fps
  const updateTimeImperative = (hour: number) => {
    if (useCanvasFallbackRef.current && canvasCtrlRef.current) {
      canvasCtrlRef.current.setTime(hour);
      const map = mapRef.current;
      const src = map?.getSource('spotter-idw-canvas') as any;
      if (src?.play) src.play();
      map?.triggerRepaint();
    } else if (webglCtrlRef.current) {
      webglCtrlRef.current.setTime(hour);
    }

    const rts = routesRef.current;
    const recId = recRef.current.recommended_route_id;
    const elapsedSec = hour * 3600;

    const recRoute = rts.find((r) => r.id === recId) || rts[0];
    if (recRoute && truckRecRef.current) {
      const state = interpolateTruckPosition(recRoute, elapsedSec);
      truckRecRef.current.marker.setLngLat([state.lon, state.lat]);
      truckRecRef.current.rotor.style.transform = `rotate(${state.bearing}deg)`;
      truckRecRef.current.pill.textContent = state.label;
    }

    const alts = rts.filter((r) => r.id !== recRoute?.id);
    alts.forEach((alt, i) => {
      const m = truckAltsRef.current[i];
      if (!m) return;
      const state = interpolateTruckPosition(alt, elapsedSec);
      m.setLngLat([state.lon, state.lat]);
    });
  };

  useEffect(() => {
    registerImperativeTimeHook(updateTimeImperative);
  }, [registerImperativeTimeHook]);

  // Helper to install all vector layers & heatmap layer in proper Z-order
  const installDataLayers = (map: MapLibreMap, mode: ThemeMode) => {
    const palette = mode === 'dark' ? RISK_COLORS_DARK : RISK_COLORS_LIGHT;
    const casingColor = mode === 'dark' ? '#071C24' : '#FFFFFF';
    const altCasingColor = mode === 'dark' ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.78)';
    const labelColor = mode === 'dark' ? '#ECF4F6' : '#0D242B';
    const labelHalo = mode === 'dark' ? '#061B22' : '#FFFFFF';

    // Find first symbol/label layer so heatmap stays UNDER crisp road/city labels
    const styleLayers = map.getStyle()?.layers || [];
    const firstLabelLayer = styleLayers.find((l) => l.type === 'symbol')?.id;

    // 1. Add Heatmap Layer (WebGL2 IDW primary, CanvasSource graceful fallback)
    if (!useCanvasFallbackRef.current) {
      try {
        if (!webglCtrlRef.current) {
          webglCtrlRef.current = new IdwWebGLController();
        }
        if (!map.getLayer(webglCtrlRef.current.id)) {
          map.addLayer(webglCtrlRef.current.createLayer(), firstLabelLayer);
        }
        if (webglCtrlRef.current.failed) {
          useCanvasFallbackRef.current = true;
          setHeatmapEngine('canvas');
        }
      } catch (err) {
        console.warn('[MapCanvas] WebGL2 IDW fallback triggered:', err);
        useCanvasFallbackRef.current = true;
        setHeatmapEngine('canvas');
      }
    }

    if (useCanvasFallbackRef.current) {
      if (!canvasCtrlRef.current) {
        canvasCtrlRef.current = new IdwCanvasFallback();
      }
      if (!map.getSource('spotter-idw-canvas')) {
        map.addSource('spotter-idw-canvas', {
          type: 'canvas',
          canvas: canvasCtrlRef.current.canvas,
          coordinates: canvasCtrlRef.current.getCoordinates(),
          animate: false,
        });
      }
      if (!map.getLayer('spotter-idw-canvas-layer')) {
        map.addLayer(
          {
            id: 'spotter-idw-canvas-layer',
            type: 'raster',
            source: 'spotter-idw-canvas',
            paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 },
          },
          firstLabelLayer
        );
      }
    }

    const rts = routesRef.current;
    const recId = recRef.current.recommended_route_id;

    // 2. Route Sources
    if (!map.getSource('routes-lines')) {
      map.addSource('routes-lines', {
        type: 'geojson',
        data: buildRouteLinesGeoJson(rts, recId),
      });
    }
    if (!map.getSource('routes-segments')) {
      map.addSource('routes-segments', {
        type: 'geojson',
        data: buildSegmentedRouteGeoJson(rts, recId),
      });
    }
    if (!map.getSource('checkpoints-src')) {
      map.addSource('checkpoints-src', {
        type: 'geojson',
        data: buildCheckpointsGeoJson(rts, recId),
      });
    }

    const colorExpr: any = [
      'match',
      ['get', 'riskScore'],
      0, palette[0],
      1, palette[1],
      2, palette[2],
      3, palette[3],
      4, palette[4],
      palette[0],
    ];

    // Alternate routes: casing + risk-segmented lines
    map.addLayer({
      id: 'alt-route-casing',
      type: 'line',
      source: 'routes-segments',
      filter: ['==', ['get', 'isRecommended'], false],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': altCasingColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5.5, 9, 8.5],
        'line-opacity': 0.65,
      },
    });

    map.addLayer({
      id: 'alt-route-line',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], false], ['!=', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': colorExpr,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3.6, 9, 5.5],
        'line-opacity': 0.68,
      },
    });

    // No Travel double-dash on alternates
    map.addLayer({
      id: 'alt-route-notravel-base',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], false], ['==', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': mode === 'dark' ? '#E11D48' : '#F43F5E',
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 4.5, 9, 6.8],
        'line-opacity': 0.9,
      },
    });
    map.addLayer({
      id: 'alt-route-notravel-dash',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], false], ['==', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': palette[4],
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3.5, 9, 5.5],
        'line-dasharray': [2, 1.5],
        'line-opacity': 0.95,
      },
    });

    // Recommended Route: soft glow + crisp casing + bold risk-segmented line
    map.addLayer({
      id: 'rec-route-glow',
      type: 'line',
      source: 'routes-segments',
      filter: ['==', ['get', 'isRecommended'], true],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': mode === 'dark' ? '#2DD4BF' : '#043D4C',
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 14, 9, 19],
        'line-blur': 7,
        'line-opacity': mode === 'dark' ? 0.3 : 0.2,
      },
    });

    map.addLayer({
      id: 'rec-route-casing',
      type: 'line',
      source: 'routes-segments',
      filter: ['==', ['get', 'isRecommended'], true],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': casingColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 9.5, 9, 12.5],
        'line-opacity': 0.96,
      },
    });

    map.addLayer({
      id: 'rec-route-line',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], true], ['!=', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': colorExpr,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5.5, 9, 8],
        'line-opacity': 1,
      },
    });

    map.addLayer({
      id: 'rec-route-notravel-base',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], true], ['==', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': mode === 'dark' ? '#E11D48' : '#F43F5E',
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 6.2, 9, 8.8],
        'line-opacity': 1,
      },
    });
    map.addLayer({
      id: 'rec-route-notravel-dash',
      type: 'line',
      source: 'routes-segments',
      filter: ['all', ['==', ['get', 'isRecommended'], true], ['==', ['get', 'riskScore'], 4]],
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': palette[4],
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5.2, 9, 7.6],
        'line-dasharray': [2, 1.5],
        'line-opacity': 1,
      },
    });

    // Invisible wide hit-target layer for crisp route hovering/clicking
    map.addLayer({
      id: 'route-hit-layer',
      type: 'line',
      source: 'routes-lines',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#000000',
        'line-opacity': 0.001,
        'line-width': 18,
      },
    });

    // Adaptive Zoom Checkpoint Markers (zero chaotic overlapping clusters!)
    map.addLayer({
      id: 'checkpoint-dots-all',
      type: 'circle',
      source: 'checkpoints-src',
      filter: [
        'step',
        ['zoom'],
        ['>=', ['get', 'riskScore'], 2],
        5.5,
        ['any', ['>=', ['get', 'riskScore'], 1], ['==', ['get', 'evenStep'], true]],
        7.0,
        true,
      ],
      paint: {
        'circle-color': colorExpr,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          4,
          ['match', ['get', 'riskScore'], 4, 7.5, 3, 6.2, 2, 4.8, 3.2],
          8,
          ['match', ['get', 'riskScore'], 4, 8.8, 3, 7.5, 2, 6.2, 4.8],
        ],
        'circle-stroke-color': [
          'match',
          ['get', 'riskScore'],
          4, mode === 'dark' ? '#E11D48' : '#F43F5E',
          casingColor,
        ],
        'circle-stroke-width': ['match', ['get', 'riskScore'], 4, 2.5, 3, 2, 1.5],
        'circle-opacity': 0.95,
      },
    });

    // Non-color redundant glyph on No Travel checkpoints (⊘)
    map.addLayer({
      id: 'checkpoint-notravel-glyph',
      type: 'symbol',
      source: 'checkpoints-src',
      filter: ['==', ['get', 'isNoTravel'], true],
      layout: {
        'text-field': '⊘',
        'text-size': 11,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': mode === 'dark' ? '#2E1065' : '#FFFFFF',
      },
    });

    // Mile marker labels at z >= 7.5 with collision avoidance
    map.addLayer({
      id: 'checkpoint-mile-labels',
      type: 'symbol',
      source: 'checkpoints-src',
      minzoom: 7.4,
      layout: {
        'text-field': ['get', 'mileLabel'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 10,
        'text-offset': [0, -1.4],
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': labelColor,
        'text-halo-color': labelHalo,
        'text-halo-width': 1.5,
      },
    });

    // Wire interactions
    map.on('mouseenter', 'checkpoint-dots-all', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'checkpoint-dots-all', () => {
      map.getCanvas().style.cursor = '';
      setHoverTip(null);
    });
    map.on('mousemove', 'checkpoint-dots-all', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const routeId = f.properties?.routeId as string;
      const cpIndex = Number(f.properties?.cpIndex);
      const route = routesRef.current.find((r) => r.id === routeId);
      const cp = route?.checkpoints?.[cpIndex] ?? route?.checkpoints_base_10mi?.[cpIndex];
      if (!route || !cp) return;
      setHoverTip({ x: e.point.x, y: e.point.y, routeLabel: route.label, cp });
      onHoverRoute(routeId);
    });
    map.on('click', 'checkpoint-dots-all', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const routeId = f.properties?.routeId as string;
      const cpIndex = Number(f.properties?.cpIndex);
      onSelectRoute(routeId);
      onPinCheckpoint({ routeId, checkpointIndex: cpIndex });
    });

    map.on('mouseenter', 'route-hit-layer', (e) => {
      map.getCanvas().style.cursor = 'pointer';
      const rid = e.features?.[0]?.properties?.routeId as string | undefined;
      if (rid) onHoverRoute(rid);
    });
    map.on('mouseleave', 'route-hit-layer', () => {
      map.getCanvas().style.cursor = '';
      onHoverRoute(null);
    });
    map.on('click', 'route-hit-layer', (e) => {
      const rid = e.features?.[0]?.properties?.routeId as string | undefined;
      if (rid) onSelectRoute(rid);
    });
  };

  // Initialize MapLibre instance ONCE
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: theme === 'dark' ? STYLE_DARK : STYLE_LIGHT,
      center: [-108.4, 40.3],
      zoom: 5.5,
      pitchWithRotate: false,
      dragRotate: false,
      attributionControl: {
        compact: false,
        customAttribution: 'OpenFreeMap · Open-Meteo (CC-BY 4.0)',
      },
    });

    mapRef.current = map;

    map.on('load', () => {
      styleLoadedRef.current = true;
      installDataLayers(map, currentThemeRef.current);
      setMapReady(true);
      if (routesRef.current.length > 0) {
        fitToRoutes(0);
      }
    });

    return () => {
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      truckRecRef.current?.marker.remove();
      truckAltsRef.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
      styleLoadedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch OpenFreeMap style cleanly on theme toggle (Positron ↔ Fiord)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    if (currentThemeRef.current === theme) return;
    currentThemeRef.current = theme;

    webglCtrlRef.current?.setTheme(theme);
    canvasCtrlRef.current?.setTheme(theme);

    const onStyleLoad = () => {
      installDataLayers(map, theme);
      // Re-push latest heatmap data immediately
      if (heatmapRef.current && routesRef.current.length > 0) {
        const prepared = prepareHeatmapData(heatmapRef.current, routesRef.current, loadRef.current);
        if (useCanvasFallbackRef.current && canvasCtrlRef.current) {
          canvasCtrlRef.current.setData(prepared);
          canvasCtrlRef.current.setTheme(theme);
          canvasCtrlRef.current.setMetric(metricRef.current);
          canvasCtrlRef.current.setTime(sliderHourRef.current);
          const src = map.getSource('spotter-idw-canvas') as any;
          src?.setCoordinates?.(canvasCtrlRef.current.getCoordinates());
        } else if (webglCtrlRef.current) {
          webglCtrlRef.current.setData(prepared);
          webglCtrlRef.current.setTheme(theme);
          webglCtrlRef.current.setMetric(metricRef.current);
          webglCtrlRef.current.setTime(sliderHourRef.current);
        }
      }
    };

    map.once('style.load', onStyleLoad);
    map.setStyle(theme === 'dark' ? STYLE_DARK : STYLE_LIGHT, { diff: false });
  }, [theme]);

  // Update GeoJSON sources + DOM markers when routes, recommendation, or risk scores change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || routes.length === 0) return;

    const linesSrc = map.getSource('routes-lines') as GeoJSONSource | undefined;
    const segSrc = map.getSource('routes-segments') as GeoJSONSource | undefined;
    const cpSrc = map.getSource('checkpoints-src') as GeoJSONSource | undefined;

    linesSrc?.setData(buildRouteLinesGeoJson(routes, recommendation.recommended_route_id));
    segSrc?.setData(buildSegmentedRouteGeoJson(routes, recommendation.recommended_route_id));
    cpSrc?.setData(buildCheckpointsGeoJson(routes, recommendation.recommended_route_id));

    // Update ≤5 DOM markers (Origin A, Dest B, Recommended Truck Chevron, 2 Alternate Ghost dots)
    const primary = routes[0];
    const start = primary.geometry.coordinates[0];
    const end = primary.geometry.coordinates[primary.geometry.coordinates.length - 1];

    if (start) {
      if (!originMarkerRef.current) {
        originMarkerRef.current = new Marker({ element: buildOriginDestEl('A', theme) })
          .setLngLat(start)
          .addTo(map);
      } else {
        originMarkerRef.current.setLngLat(start);
      }
    }
    if (end) {
      if (!destMarkerRef.current) {
        destMarkerRef.current = new Marker({ element: buildOriginDestEl('B', theme) })
          .setLngLat(end)
          .addTo(map);
      } else {
        destMarkerRef.current.setLngLat(end);
      }
    }

    if (!truckRecRef.current) {
      const { root, rotor, pill } = buildTruckChevronEl();
      const marker = new Marker({ element: root, anchor: 'center' })
        .setLngLat(start || [-104.99, 39.74])
        .addTo(map);
      truckRecRef.current = { marker, rotor, pill };
    }

    // Ensure 2 alternate ghost dots exist
    while (truckAltsRef.current.length < Math.max(0, routes.length - 1)) {
      const m = new Marker({ element: buildGhostDotEl(), anchor: 'center' })
        .setLngLat(start || [-104.99, 39.74])
        .addTo(map);
      truckAltsRef.current.push(m);
    }

    updateTimeImperative(sliderHourRef.current);
  }, [mapReady, routes, recommendation.recommended_route_id, theme]);

  // Refit bounds on explicit fit trigger (e.g., new corridor loaded or user clicked Fit button)
  useEffect(() => {
    if (!mapReady || routes.length === 0) return;
    fitToRoutes(fitTrigger === 0 ? 0 : 620);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, mapReady]);

  // Update cross-highlight emphasis when hovering cards or selecting routes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const focusId = hoveredRouteId || selectedRouteId;
    if (map.getLayer('alt-route-line')) {
      map.setPaintProperty('alt-route-line', 'line-opacity', [
        'case',
        ['==', ['get', 'routeId'], focusId],
        1.0,
        0.52,
      ]);
      map.setPaintProperty('alt-route-line', 'line-width', [
        'interpolate',
        ['linear'],
        ['zoom'],
        4,
        ['case', ['==', ['get', 'routeId'], focusId], 5.2, 3.3],
        9,
        ['case', ['==', ['get', 'routeId'], focusId], 7.4, 5.0],
      ]);
    }
  }, [hoveredRouteId, selectedRouteId, mapReady]);

  // Prepare & upload corridor heatmap stations whenever heatmap or routes geometry changes
  useEffect(() => {
    if (!mapReady || !heatmap || routes.length === 0) return;
    const prepared = prepareHeatmapData(heatmap, routes, loadWeightLb);

    if (useCanvasFallbackRef.current && canvasCtrlRef.current) {
      canvasCtrlRef.current.setData(prepared);
      canvasCtrlRef.current.setMetric(metric);
      canvasCtrlRef.current.setTheme(theme);
      canvasCtrlRef.current.setTime(sliderHourRef.current);
      const src = mapRef.current?.getSource('spotter-idw-canvas') as any;
      src?.setCoordinates?.(canvasCtrlRef.current.getCoordinates());
    } else if (webglCtrlRef.current) {
      webglCtrlRef.current.setData(prepared);
      webglCtrlRef.current.setMetric(metric);
      webglCtrlRef.current.setTheme(theme);
      webglCtrlRef.current.setTime(sliderHourRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, heatmap, routes.length > 0 ? routes[0].id + routes[0].total_miles : '']);

  // Instant 0ms Combined Risk heatmap update when Load Weight changes!
  useEffect(() => {
    if (!mapReady || !heatmap) return;
    const riskGrid = computeHeatmapRiskGrid(heatmap, loadWeightLb);
    if (useCanvasFallbackRef.current && canvasCtrlRef.current) {
      canvasCtrlRef.current.updateRiskGrid(riskGrid);
    } else if (webglCtrlRef.current) {
      webglCtrlRef.current.updateRiskGrid(riskGrid);
    }
  }, [mapReady, heatmap, loadWeightLb]);

  // Instant metric switch (Risk | Wind | Rain | Snow)
  useEffect(() => {
    if (!mapReady) return;
    if (useCanvasFallbackRef.current && canvasCtrlRef.current) {
      canvasCtrlRef.current.setMetric(metric);
    } else if (webglCtrlRef.current) {
      webglCtrlRef.current.setMetric(metric);
    }
  }, [mapReady, metric]);

  // Active pinned checkpoint data for Rule Trace popover
  const pinnedData = useMemo(() => {
    if (!pinnedCheckpoint) return null;
    const route = routeMap[pinnedCheckpoint.routeId];
    if (!route) return null;
    const cps = route.checkpoints || route.checkpoints_base_10mi;
    const idx = Math.max(0, Math.min(cps.length - 1, pinnedCheckpoint.checkpointIndex));
    const cp = cps[idx];
    if (!cp) return null;
    return { route, cps, idx, cp };
  }, [pinnedCheckpoint, routeMap]);

  // Fly gently when stepping Prev/Next checkpoint
  const stepPinned = (delta: number) => {
    if (!pinnedData) return;
    const nextIdx = Math.max(0, Math.min(pinnedData.cps.length - 1, pinnedData.idx + delta));
    const nextCp = pinnedData.cps[nextIdx];
    onPinCheckpoint({ routeId: pinnedData.route.id, checkpointIndex: nextIdx });
    mapRef.current?.easeTo({ center: [nextCp.lon, nextCp.lat], duration: 280 });
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" aria-label="Interactive route weather map" />

      {/* Lightweight Hover Tooltip */}
      {hoverTip && !pinnedData && (
        <div
          className="pointer-events-none absolute z-30 w-52 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)]/96 p-2 text-[11px] shadow-[var(--shadow-popover)] backdrop-blur"
          style={{
            left: Math.min(window.innerWidth - 220, Math.max(12, hoverTip.x + 14)),
            top: Math.max(12, hoverTip.y - 78),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
              {hoverTip.routeLabel} · MI {Math.round(hoverTip.cp.mile)}
            </span>
            <RiskBadge score={hoverTip.cp.risk.score} size="xs" compact />
          </div>
          <div className="mt-1 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            {formatLocalEta(hoverTip.cp)}
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono-tabular text-[10.5px] font-medium text-[var(--text-secondary)]">
            <span>W {hoverTip.cp.weather.wind_mph !== null ? `${Math.round(hoverTip.cp.weather.wind_mph)}` : '—'}</span>
            <span>R {hoverTip.cp.weather.rain_in_hr !== null ? hoverTip.cp.weather.rain_in_hr.toFixed(2) : '—'}</span>
            <span>S {hoverTip.cp.weather.snow_in_hr !== null ? hoverTip.cp.weather.snow_in_hr.toFixed(1) : '—'}</span>
          </div>
        </div>
      )}

      {/* Click-to-pin Rule Trace Popover */}
      {pinnedData && (
        <div
          role="dialog"
          aria-label="Checkpoint rule trace"
          className="panel-frosted absolute right-3 top-3 z-30 w-[300px] max-w-[calc(100vw-24px)] rounded-xl p-3.5 sm:right-[112px] sm:top-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-[13px] font-bold text-[var(--text-primary)] truncate">
                  {pinnedData.route.label}
                </span>
                <span className="font-mono-tabular rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--text-secondary)]">
                  MI {Math.round(pinnedData.cp.mile)}
                </span>
              </div>
              <div className="mt-0.5 font-mono-tabular text-[10.5px] text-[var(--text-muted)]">
                ETA {formatLocalEta(pinnedData.cp)}
                {pinnedData.cp.day_offset > 0 && (
                  <span className="ml-1 rounded bg-[#043D4C]/10 px-1 py-0.2 text-[9.5px] font-bold text-[#043D4C] dark:bg-teal-400/20 dark:text-teal-200">
                    +{pinnedData.cp.day_offset}d
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onPinCheckpoint(null)}
              aria-label="Close checkpoint details"
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <RiskBadge score={pinnedData.cp.risk.score} />
            {pinnedData.cp.risk.escalated_by_load && (
              <span className="rounded-full border border-[#F43F5E]/40 bg-[#FFE4E6] px-2 py-0.5 text-[10px] font-bold text-[#881337] dark:bg-[#4C0519] dark:text-[#FECDD3]">
                Load escalated
              </span>
            )}
            {pinnedData.cp.weather.is_extended_forecast && (
              <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                Extended
              </span>
            )}
          </div>

          {/* Telemetry Breakdown */}
          <div className="mt-2.5 grid grid-cols-3 gap-1.5 font-mono-tabular text-center">
            <MetricBox
              label="Wind"
              value={
                pinnedData.cp.weather.wind_mph !== null
                  ? `${pinnedData.cp.weather.wind_mph.toFixed(1)}`
                  : '—'
              }
              unit="mph"
              sub={`Base: ${RISK_LABELS[pinnedData.cp.risk.base_wind_score]}`}
            />
            <MetricBox
              label="Rain"
              value={
                pinnedData.cp.weather.rain_in_hr !== null
                  ? pinnedData.cp.weather.rain_in_hr.toFixed(2)
                  : '—'
              }
              unit="in/hr"
              sub={RISK_LABELS[pinnedData.cp.risk.rain_score]}
            />
            <MetricBox
              label="Snow"
              value={
                pinnedData.cp.weather.snow_in_hr !== null
                  ? pinnedData.cp.weather.snow_in_hr.toFixed(2)
                  : '—'
              }
              unit="in/hr"
              sub={RISK_LABELS[pinnedData.cp.risk.snow_score]}
            />
          </div>

          {/* Gust Advisory when gust >= 45 mph */}
          {(pinnedData.cp.weather.wind_gust_mph ?? 0) >= 45 && (
            <div className="mt-2 flex items-center gap-1.5 rounded-md border border-[var(--risk-1-border)] bg-[var(--risk-1-bg)] px-2 py-1 font-mono-tabular text-[10px] font-semibold text-[var(--risk-1-text)]">
              <Wind className="h-3 w-3 shrink-0" />
              <span>
                Gust advisory: {Math.round(pinnedData.cp.weather.wind_gust_mph!)} mph (info only)
              </span>
            </div>
          )}

          {/* Missing Weather Guard Warning */}
          {pinnedData.cp.weather.weather_missing && (
            <div className="mt-2 flex items-center gap-1.5 rounded-md border border-amber-400/50 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>Weather telemetry missing at this checkpoint.</span>
            </div>
          )}

          {/* Exact Rule Trace */}
          <div className="mt-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-2 text-[11px] leading-snug">
            <div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Rule Trace · {pinnedData.cp.risk.dominant_factor}
            </div>
            <div className="mt-0.5 font-mono-tabular text-[10.5px] font-semibold text-[var(--text-primary)]">
              {pinnedData.cp.risk.rule_triggered || pinnedData.cp.risk.explanation}
            </div>
            {pinnedData.cp.risk.escalated_by_load && (
              <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                Raw {RISK_LABELS[pinnedData.cp.risk.base_wind_score]} → Adjusted{' '}
                <strong>{RISK_LABELS[pinnedData.cp.risk.score]}</strong> at{' '}
                {loadWeightLb.toLocaleString('en-US')} lb
              </div>
            )}
          </div>

          {/* Prev / Next Checkpoint Stepping */}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={pinnedData.idx === 0}
              onClick={() => stepPinned(-1)}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] py-1 text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[#0B5C6E] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <span className="font-mono-tabular text-[10px] font-semibold text-[var(--text-muted)]">
              {pinnedData.idx + 1}/{pinnedData.cps.length}
            </span>
            <button
              type="button"
              disabled={pinnedData.idx >= pinnedData.cps.length - 1}
              onClick={() => stepPinned(1)}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] py-1 text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[#0B5C6E] disabled:opacity-40 cursor-pointer"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Right-Side Map Legend + Zoom/Fit Controls */}
      <div className="pointer-events-none absolute right-3 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-end gap-2 sm:flex">
        <MapLegend metric={metric} theme={theme} loadWeightLb={loadWeightLb} engine={heatmapEngine} />

        <div className="pointer-events-auto panel-frosted flex flex-col overflow-hidden rounded-xl">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
            aria-label="Zoom in"
            className="flex h-8 w-8 items-center justify-center text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <div className="h-px bg-[var(--border-hairline)]" />
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
            aria-label="Zoom out"
            className="flex h-8 w-8 items-center justify-center text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <div className="h-px bg-[var(--border-hairline)]" />
          <button
            type="button"
            onClick={() => fitToRoutes(520)}
            title="Fit all 3 routes"
            aria-label="Fit all routes"
            className="flex h-8 w-8 items-center justify-center text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function MetricBox({ label, value, unit, sub }: { label: string; value: string; unit: string; sub: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] px-1.5 py-1.5">
      <div className="text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">{label}</div>
      <div className="mt-0.5 text-[13px] font-bold leading-none text-[var(--text-primary)]">
        {value}
      </div>
      <div className="mt-0.5 text-[9px] text-[var(--text-muted)]">{unit}</div>
      <div className="mt-0.5 truncate text-[9px] font-medium text-[var(--text-secondary)]">{sub}</div>
    </div>
  );
}

function MapLegend({
  metric,
  theme,
  loadWeightLb,
  engine,
}: {
  metric: HeatmapMetric;
  theme: ThemeMode;
  loadWeightLb: number;
  engine: 'webgl2' | 'canvas';
}) {
  const palette = theme === 'dark' ? RISK_COLORS_DARK : RISK_COLORS_LIGHT;

  const config: Record<
    HeatmapMetric,
    { title: string; unit: string; gradient: string; ticks: string[] }
  > = {
    risk: {
      title: 'Combined Risk',
      unit: `@ ${Math.round(loadWeightLb / 1000)}k lb`,
      gradient:
        theme === 'dark'
          ? 'linear-gradient(to top, rgba(45,212,191,0.18), #2DD4BF, #FBBF24, #FB923C, #F43F5E, #A855F7)'
          : 'linear-gradient(to top, rgba(13,148,136,0.18), #0D9488, #D97706, #EA580C, #BE123C, #2E1065)',
      ticks: ['4 NT', '3 Sev', '2 High', '1 Mod', '0 Low'],
    },
    wind: {
      title: 'Wind Speed',
      unit: 'mph',
      gradient: 'linear-gradient(to top, rgba(148,163,184,0.15), #FDE047, #FB923C, #E11D48, #4C0564)',
      ticks: ['55+', '45*', '35*', '25', '<15'],
    },
    rain: {
      title: 'Rain Rate',
      unit: 'in/hr',
      gradient: 'linear-gradient(to top, rgba(56,189,248,0.15), #38BDF8, #2563EB, #4338CA, #581C87)',
      ticks: ['>1.0', '0.50', '0.25', '0.10', 'Dry'],
    },
    snow: {
      title: 'Snow Rate',
      unit: 'in/hr',
      gradient: 'linear-gradient(to top, rgba(165,243,252,0.15), #67E8F9, #60A5FA, #818CF8, #C026D3)',
      ticks: ['>3.0', '2.0', '1.0', '0.5', 'Dry'],
    },
  };

  const c = config[metric];

  return (
    <div className="pointer-events-auto panel-frosted w-[92px] rounded-xl p-2 text-[10px]">
      <div className="font-bold leading-tight text-[var(--text-primary)]">{c.title}</div>
      <div className="font-mono-tabular text-[9px] text-[var(--text-muted)]">{c.unit}</div>

      <div className="mt-2 flex items-stretch gap-2">
        <div
          className="w-2.5 shrink-0 rounded-full ring-1 ring-black/10"
          style={{ background: c.gradient, height: '94px' }}
        />
        <div className="flex flex-col justify-between font-mono-tabular text-[9px] font-semibold leading-none text-[var(--text-secondary)]">
          {c.ticks.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      </div>

      {metric === 'wind' && (
        <div className="mt-1.5 border-t border-[var(--border-hairline)] pt-1 text-[8.5px] leading-tight text-[var(--text-muted)]">
          *35+: &gt;40k Sev
          <br />
          *45+: &gt;30k NT
        </div>
      )}

      {metric === 'risk' && (
        <div className="mt-1.5 flex items-center gap-1 border-t border-[var(--border-hairline)] pt-1 text-[8.5px] font-medium text-[var(--text-secondary)]">
          <span
            className="inline-block h-2 w-3 rounded-[2px]"
            style={{ backgroundColor: palette[4], border: `1px solid ${theme === 'dark' ? '#E11D48' : '#F43F5E'}` }}
          />
          <span>⊘ Dash = NT</span>
        </div>
      )}

      <div className="mt-1 text-[8px] uppercase tracking-wider text-[var(--text-muted)]">
        IDW · {engine === 'webgl2' ? 'GPU' : 'Canvas'}
      </div>
    </div>
  );
}

function formatLocalEta(cp: Checkpoint): string {
  // eta_local looks like 2026-12-30T11:30:00-07:00
  const ms = Date.parse(cp.eta_utc);
  if (Number.isNaN(ms)) return `${cp.eta_local} ${cp.tz_abbr}`;
  const d = new Date(ms);
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d);
  const timeMatch = cp.eta_local?.match(/T(\d{2}):(\d{2})/);
  if (timeMatch) {
    let hh = Number(timeMatch[1]);
    const mm = timeMatch[2];
    const ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12 || 12;
    return `${weekday} ${hh}:${mm} ${ampm} ${cp.tz_abbr}`;
  }
  return `${weekday} ${cp.tz_abbr}`;
}
