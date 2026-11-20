import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  ColorScheme,
  InfoWindow,
  Map as GoogleMap,
  RenderingType,
  useApiIsLoaded,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Clock,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  MousePointerClick,
  Plane,
  Plus,
  Repeat,
  Scale,
  Ship,
  TrainFront,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import {
  MODE_META,
  type LatLng,
  type LegMode,
  type PlacePoint,
  type RouteAlternative,
  type RouteLeg,
  type TransportMode,
} from '../types/logistics';
import { RA2_INCOTERMS, type Ra2IncotermCode } from '../data/ra2Cases';
import {
  analyzeRouteIncoterm,
  evaluateSimulatorIncotermEligibility,
  type RouteIncotermNodeStatus,
  type SimulatorIncotermEligibilitySummary,
} from '../utils/incotermRouteOverlay';
import { useMapAppearance, type MapPresetId } from '../utils/mapStyleConfig';
import { MapConfigPopover } from './MapConfigPopover';
import { formatDurationHuman } from './RouteComparator';

interface FreightMapProps {
  origin: PlacePoint | null;
  destination: PlacePoint | null;
  alternatives: RouteAlternative[];
  selectedRouteId: string | null;
  highlightedLegId: string | null;
  transferFocusNonce?: number;
  focusMode: TransportMode | 'all';
  selectedIncoterm?: Ra2IncotermCode | null;
  onSelectIncoterm?: (code: Ra2IncotermCode | null) => void;
  incotermEligibility?: SimulatorIncotermEligibilitySummary;
  incotermNotice?: string | null;
  onSelectRoute: (routeId: string) => void;
  onHighlightLeg?: (legId: string | null) => void;
  onFocusModeChange: (mode: TransportMode | 'all') => void;
  onEditRoute?: () => void;
  onRoadLegHydrated?: (
    legId: string,
    update: { distanceKm: number; durationHours: number; pathCoordinates: LatLng[] }
  ) => void;
}

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

interface CachedSdkRoute {
  pathCoordinates: LatLng[];
  distanceKm: number;
  durationHours: number;
}

function getRouteStrokeColor(alt: RouteAlternative, leg: RouteLeg, isSelected: boolean): string {
  if (isSelected && (alt.mode === 'multimodal' || leg.mode !== alt.mode)) {
    return MODE_META[leg.mode].color;
  }
  const palette = MODE_META[alt.mode].variantColors;
  const idx = (alt.variantIndex ?? 0) % palette.length;
  return palette[idx] || MODE_META[alt.mode].color;
}

const RoutePolylinesLayer: React.FC<{
  containerRef: React.RefObject<HTMLDivElement | null>;
  origin: PlacePoint | null;
  destination: PlacePoint | null;
  alternatives: RouteAlternative[];
  selectedRouteId: string | null;
  highlightedLegId: string | null;
  focusMode: TransportMode | 'all';
  onSelectRoute: (routeId: string) => void;
  onRoadLegHydrated?: (
    legId: string,
    update: { distanceKm: number; durationHours: number; pathCoordinates: LatLng[] }
  ) => void;
  fitTrigger: number;
}> = ({
  containerRef,
  origin,
  destination,
  alternatives,
  selectedRouteId,
  highlightedLegId,
  focusMode,
  onSelectRoute,
  onRoadLegHydrated,
  fitTrigger,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const sdkRouteCacheRef = useRef<Record<string, CachedSdkRoute>>({});
  const inFlightKeysRef = useRef<Record<string, boolean>>({});
  const [sdkVersion, setSdkVersion] = useState(0);
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);

  useEffect(() => {
    if (!map || !containerRef.current || typeof ResizeObserver === 'undefined') return;
    const el = containerRef.current;
    const observer = new ResizeObserver(() => {
      google.maps.event.trigger(map, 'resize');
    });
    observer.observe(el);
    google.maps.event.trigger(map, 'resize');
    return () => observer.disconnect();
  }, [map, containerRef]);

  useEffect(() => {
    if (!routesLib || !map) return;

    const selectedOrFirst =
      alternatives.find((alt) => alt.id === selectedRouteId && alt.feasible) ||
      alternatives.find((alt) => alt.feasible && (focusMode === 'all' || alt.mode === focusMode));

    const legsToHydrate: RouteLeg[] = [];
    if (selectedOrFirst) {
      for (const leg of selectedOrFirst.legs) {
        if (leg.mode !== 'road') continue;
        const needsHydration =
          !leg.pathCoordinates || leg.pathCoordinates.length <= 2 || leg.provenance !== 'REAL_API';
        if (!needsHydration) continue;
        const cacheKey = `${leg.from.location.lat.toFixed(5)},${leg.from.location.lng.toFixed(5)}->${leg.to.location.lat.toFixed(5)},${leg.to.location.lng.toFixed(5)}`;
        if (!sdkRouteCacheRef.current[cacheKey] && !inFlightKeysRef.current[cacheKey]) {
          legsToHydrate.push(leg);
        }
      }
    }

    if (legsToHydrate.length === 0) return;

    let cancelled = false;
    const RouteClass = routesLib.Route;

    legsToHydrate.forEach(async (leg) => {
      const cacheKey = `${leg.from.location.lat.toFixed(5)},${leg.from.location.lng.toFixed(5)}->${leg.to.location.lat.toFixed(5)},${leg.to.location.lng.toFixed(5)}`;
      inFlightKeysRef.current[cacheKey] = true;

      try {
        const request: google.maps.routes.ComputeRoutesRequest = {
          origin: leg.from.location,
          destination: leg.to.location,
          travelMode: 'DRIVING' as google.maps.TravelMode,
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
        };
        const response = await RouteClass.computeRoutes(request);
        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute || cancelled) return;

        const rawPath = primaryRoute.path ?? [];
        const pathCoordinates: LatLng[] = rawPath.map((pt) => ({
          lat: Number(pt.lat),
          lng: Number(pt.lng),
        }));

        if (pathCoordinates.length >= 2) {
          const distanceKm = Math.round(((primaryRoute.distanceMeters ?? 0) / 1000) * 10) / 10;
          const durationHours = Math.round(((primaryRoute.durationMillis ?? 0) / 3600000) * 10) / 10;
          sdkRouteCacheRef.current[cacheKey] = {
            pathCoordinates,
            distanceKm,
            durationHours,
          };
          setSdkVersion((v) => v + 1);
          onRoadLegHydrated?.(leg.id, {
            distanceKm,
            durationHours,
            pathCoordinates,
          });
        }
      } catch {
        // Keep proxy fallback
      } finally {
        delete inFlightKeysRef.current[cacheKey];
      }
    });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, alternatives, selectedRouteId, focusMode, onRoadLegHydrated]);

  useEffect(() => {
    if (!map) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const visibleAlternatives = alternatives.filter(
      (alt) => alt.feasible && (focusMode === 'all' || alt.mode === focusMode)
    );

    const created: google.maps.Polyline[] = [];

    const getResolvedPath = (leg: RouteLeg): LatLng[] => {
      if (leg.mode === 'road') {
        const cacheKey = `${leg.from.location.lat.toFixed(5)},${leg.from.location.lng.toFixed(5)}->${leg.to.location.lat.toFixed(5)},${leg.to.location.lng.toFixed(5)}`;
        const cached = sdkRouteCacheRef.current[cacheKey];
        if (cached && cached.pathCoordinates.length >= 2) {
          return cached.pathCoordinates;
        }
      }
      return leg.pathCoordinates;
    };

    const renderLegPolyline = (
      leg: RouteLeg,
      alt: RouteAlternative,
      isSelected: boolean,
      isHovered: boolean,
      isHighlightedLeg: boolean
    ) => {
      const path = getResolvedPath(leg);
      if (!path || path.length < 2) return;

      const strokeColor = getRouteStrokeColor(alt, leg, isSelected);
      const isAir = leg.mode === 'air';
      const isSea = leg.mode === 'sea';
      const isRail = leg.mode === 'rail';
      const isDashed = isAir || isSea || isRail;

      const variantShift = (alt.variantIndex ?? 0) * 3;
      const dashRepeat = isAir
        ? `${14 + variantShift}px`
        : isSea
          ? `${12 + variantShift}px`
          : `${9 + variantShift}px`;

      const dashSymbol: google.maps.IconSequence | null = isDashed
        ? {
            icon: {
              path: 'M 0,-1 0,1',
              strokeColor,
              strokeOpacity: isSelected ? 0.98 : isHovered ? 0.85 : 0.48,
              scale: isSelected ? (isHighlightedLeg ? 4 : 3.3) : isHovered ? 2.9 : 2.2,
            },
            offset: `${(alt.variantIndex ?? 0) * 4}px`,
            repeat: dashRepeat,
          }
        : null;

      if (isSelected || isHovered) {
        const casingPolyline = new google.maps.Polyline({
          path,
          geodesic: isAir || isSea,
          strokeColor: '#FFFFFF',
          strokeOpacity: isSelected ? 0.92 : 0.65,
          strokeWeight: isSelected ? (isHighlightedLeg ? 11 : 9) : 7,
          zIndex: isSelected ? (isHighlightedLeg ? 28 : 22) : 14,
          clickable: false,
          map,
        });
        created.push(casingPolyline);
      }

      const baseOpacity = isSelected ? 1 : isHovered ? 0.82 : 0.42;
      const icons: google.maps.IconSequence[] = [];
      if (dashSymbol) icons.push(dashSymbol);

      const polyline = new google.maps.Polyline({
        path,
        geodesic: isAir || isSea,
        strokeColor,
        strokeOpacity: dashSymbol ? 0 : baseOpacity,
        strokeWeight: isSelected ? (isHighlightedLeg ? 6.5 : 5) : isHovered ? 4.5 : 3.5,
        icons: icons.length > 0 ? icons : undefined,
        zIndex: isSelected ? (isHighlightedLeg ? 35 : 30) : isHovered ? 18 : 6,
        clickable: true,
        map,
      });

      polyline.addListener('click', () => {
        onSelectRoute(alt.id);
      });
      created.push(polyline);
    };

    for (const alt of visibleAlternatives) {
      if (alt.id === selectedRouteId) continue;
      const isHovered = hoveredRouteId === alt.id;
      for (const leg of alt.legs) {
        renderLegPolyline(leg, alt, false, isHovered, false);
      }
    }

    const selectedAlt = visibleAlternatives.find((a) => a.id === selectedRouteId);
    if (selectedAlt) {
      for (const leg of selectedAlt.legs) {
        renderLegPolyline(leg, selectedAlt, true, false, leg.id === highlightedLegId);
      }
    }

    polylinesRef.current = created;

    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, alternatives, selectedRouteId, hoveredRouteId, highlightedLegId, focusMode, onSelectRoute, sdkVersion]);

  useEffect(() => {
    if (!map) return;

    const bounds = new google.maps.LatLngBounds();
    let hasPoints = false;

    const selectedAlt = alternatives.find((a) => a.id === selectedRouteId && a.feasible);
    const targetLeg = selectedAlt?.legs.find((l) => l.id === highlightedLegId);

    if (targetLeg && targetLeg.pathCoordinates.length > 0) {
      targetLeg.pathCoordinates.forEach((pt) => {
        bounds.extend(pt);
        hasPoints = true;
      });
    } else if (selectedAlt && selectedAlt.legs.length > 0) {
      selectedAlt.legs.forEach((leg) => {
        leg.pathCoordinates.forEach((pt) => {
          bounds.extend(pt);
          hasPoints = true;
        });
      });
    } else {
      if (origin) {
        bounds.extend(origin.location);
        hasPoints = true;
      }
      if (destination) {
        bounds.extend(destination.location);
        hasPoints = true;
      }
    }

    if (hasPoints) {
      map.fitBounds(bounds, { top: 92, right: 64, bottom: 96, left: 48 });
    }
  }, [map, origin, destination, alternatives, selectedRouteId, highlightedLegId, fitTrigger, sdkVersion]);

  return null;
};

const MapControlsOverlay: React.FC<{
  onFitBounds: () => void;
  presetId: MapPresetId;
  onSelectPreset: (id: MapPresetId) => void;
}> = ({ onFitBounds, presetId, onSelectPreset }) => {
  const map = useMap();

  const handleZoom = (delta: number) => {
    if (!map) return;
    const current = map.getZoom() ?? 4;
    map.setZoom(Math.max(2, Math.min(20, current + delta)));
  };

  return (
    <div className="absolute right-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm flex flex-col overflow-hidden">
        <button
          type="button"
          onClick={() => handleZoom(1)}
          aria-label="Acercar mapa"
          className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors border-b border-slate-100 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => handleZoom(-1)}
          aria-label="Alejar mapa"
          className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={onFitBounds}
        aria-label="Encuadrar mapa"
        title="Encuadrar elementos"
        className="w-10 h-10 bg-white rounded-2xl border border-slate-200/90 shadow-sm flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors cursor-pointer"
      >
        <Maximize2 className="w-4 h-4" />
      </button>

      <MapConfigPopover presetId={presetId} onSelectPreset={onSelectPreset} />
    </div>
  );
};

function getTransferStopIcon(point: PlacePoint, incomingMode: LegMode, outgoingMode: LegMode) {
  if (point.stopKind === 'rest_stop') return Clock;
  if (point.stopKind === 'logistics_hub' || point.hubKind === 'logistics_terminal') return Warehouse;
  if (point.hubKind === 'port' || incomingMode === 'sea' || outgoingMode === 'sea') return Ship;
  if (point.hubKind === 'rail_terminal' || incomingMode === 'rail' || outgoingMode === 'rail') {
    return TrainFront;
  }
  if (point.hubKind === 'airport' || incomingMode === 'air' || outgoingMode === 'air') {
    return Plane;
  }
  return Repeat;
}

function buildStopInfoPayload(
  stop: TransferStopItem,
  incotermStatus?: RouteIncotermNodeStatus | null
) {
  const dwell = stop.incomingLeg.restAndDwellHours ?? stop.outgoingLeg.restAndDwellHours ?? 0;
  const isRest = stop.point.stopKind === 'rest_stop';
  const isGauge = stop.point.stopKind === 'gauge_change';
  const isLogHub = stop.point.stopKind === 'logistics_hub';
  const prefix = isRest ? `P${stop.index}` : `T${stop.index}`;

  const role = isRest
    ? `${prefix} · Descanso reglamentario HGV`
    : isGauge
      ? `${prefix} · Cambio de ancho ferroviario`
      : isLogHub
        ? `${prefix} · Plataforma Cross-Dock / ZAL`
        : `Transbordo ${stop.index} · Nodo intermodal`;

  const detail = stop.point.stopBadge
    ? `${stop.point.stopBadge} · ${MODE_META[stop.incomingLeg.mode].shortLabel} → ${MODE_META[stop.outgoingLeg.mode].shortLabel}`
    : `${MODE_META[stop.incomingLeg.mode].shortLabel} (${stop.incomingLeg.distanceKm.toLocaleString('es-ES')} km) → ${MODE_META[stop.outgoingLeg.mode].shortLabel} (${stop.outgoingLeg.distanceKm.toLocaleString('es-ES')} km)`;

  const subdetail =
    dwell > 0
      ? `Tiempo estimado de parada / escala: ${formatDurationHuman(dwell)} · ${stop.incomingLeg.provenanceDetail}`
      : stop.point.formattedAddress;

  return {
    point: stop.point,
    role,
    detail,
    subdetail,
    legId: stop.legId,
    incotermStatus: incotermStatus || null,
  };
}

interface TransferStopItem {
  index: number;
  nodeIndex: number;
  legId: string;
  nextLegId: string;
  point: PlacePoint;
  incomingLeg: RouteLeg;
  outgoingLeg: RouteLeg;
}

function extractRouteTransferStops(route: RouteAlternative | undefined): TransferStopItem[] {
  if (!route || route.legs.length <= 1) return [];
  const stops: TransferStopItem[] = [];
  for (let i = 0; i < route.legs.length - 1; i++) {
    const incomingLeg = route.legs[i];
    const outgoingLeg = route.legs[i + 1];
    const pt = incomingLeg.to;
    const prev = stops[stops.length - 1];
    if (
      prev &&
      Math.abs(prev.point.location.lat - pt.location.lat) < 0.002 &&
      Math.abs(prev.point.location.lng - pt.location.lng) < 0.002
    ) {
      continue;
    }
    stops.push({
      index: stops.length + 1,
      nodeIndex: i + 1,
      legId: incomingLeg.id,
      nextLegId: outgoingLeg.id,
      point: pt,
      incomingLeg,
      outgoingLeg,
    });
  }
  return stops;
}

export const FreightMap: React.FC<FreightMapProps> = ({
  origin,
  destination,
  alternatives,
  selectedRouteId,
  highlightedLegId,
  transferFocusNonce = 0,
  focusMode,
  selectedIncoterm = null,
  onSelectIncoterm,
  incotermEligibility,
  incotermNotice,
  onSelectRoute,
  onHighlightLeg,
  onFocusModeChange,
  onEditRoute,
  onRoadLegHydrated,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [incotermMenuOpen, setIncotermMenuOpen] = useState(false);
  const [activeInfoPoint, setActiveInfoPoint] = useState<{
    point: PlacePoint;
    role: string;
    detail?: string;
    subdetail?: string;
    legId?: string;
    incotermStatus?: RouteIncotermNodeStatus | null;
  } | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);
  const { presetId, preset, setPresetId } = useMapAppearance();

  const isApiLoaded = useApiIsLoaded();
  const apiStatus = useApiLoadingStatus();

  const selectedRoute = alternatives.find((a) => a.id === selectedRouteId && a.feasible);
  const transferStops = React.useMemo(
    () => extractRouteTransferStops(selectedRoute),
    [selectedRoute]
  );
  const resolvedEligibility = React.useMemo(
    () =>
      incotermEligibility ||
      evaluateSimulatorIncotermEligibility({
        origin,
        destination,
        focusMode,
        route: selectedRoute || null,
        routes: alternatives,
        selectedIncoterm,
      }),
    [incotermEligibility, origin, destination, focusMode, selectedRoute, alternatives, selectedIncoterm]
  );
  const incotermAnalysis = React.useMemo(
    () => analyzeRouteIncoterm(selectedRoute, selectedIncoterm, origin, destination),
    [selectedRoute, selectedIncoterm, origin, destination]
  );
  const feasibleModes = new Set(alternatives.filter((a) => a.feasible).map((a) => a.mode));

  const openInfoForNodeStatus = (nodeStatus: RouteIncotermNodeStatus) => {
    const matchingStop = transferStops.find((s) => s.nodeIndex === nodeStatus.nodeIndex);
    if (matchingStop) {
      onHighlightLeg?.(matchingStop.legId);
      setActiveInfoPoint(buildStopInfoPayload(matchingStop, nodeStatus));
      return;
    }
    const totalNodes = incotermAnalysis?.nodes.length || 0;
    const isOrig = nodeStatus.nodeIndex === 0;
    const isDest = nodeStatus.nodeIndex === totalNodes - 1;
    setActiveInfoPoint({
      point: nodeStatus.point,
      role: isOrig ? 'Origen del envío' : isDest ? 'Destino final' : 'Punto de ruta',
      incotermStatus: nodeStatus,
    });
  };

  useEffect(() => {
    if (!transferFocusNonce || !highlightedLegId) return;
    const stop = transferStops.find(
      (s) => s.legId === highlightedLegId || s.nextLegId === highlightedLegId
    );
    if (stop) {
      const nodeStatus =
        incotermAnalysis?.nodes.find((n) => n.nodeIndex === stop.nodeIndex) || null;
      setActiveInfoPoint(buildStopInfoPayload(stop, nodeStatus));
    }
  }, [transferFocusNonce, highlightedLegId, transferStops, incotermAnalysis]);

  useEffect(() => {
    setActiveInfoPoint(null);
  }, [selectedRouteId, selectedIncoterm]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full min-h-[400px] lg:min-h-0 bg-[#E8ECF2] overflow-hidden ${preset.containerClass}`}
    >
      {!isApiLoaded && apiStatus !== APILoadingStatus.FAILED && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#E8ECF2]/80 backdrop-blur-xs pointer-events-none">
          <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm flex items-center gap-2.5 text-xs font-medium text-slate-700">
            <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />
            <span>Cargando Google Maps...</span>
          </div>
        </div>
      )}

      {apiStatus === APILoadingStatus.FAILED && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-100 p-4">
          <div className="bg-white border border-rose-200 rounded-2xl p-4 max-w-sm text-center space-y-1.5 shadow-sm">
            <AlertTriangle className="w-5 h-5 text-rose-500 mx-auto" />
            <p className="text-xs font-semibold text-slate-900">Error al cargar Google Maps</p>
            <p className="text-[11px] text-slate-500">
              Verifica la clave de Google Maps Platform en el entorno del servidor.
            </p>
          </div>
        </div>
      )}

      {/* Top-Left Edit + Mode Filter Pills */}
      <div className="absolute top-3 left-3 right-3 sm:right-auto z-20 flex flex-wrap items-center gap-2 pointer-events-none">
        {onEditRoute && (
          <button
            type="button"
            onClick={onEditRoute}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-sm text-xs font-semibold text-slate-800 hover:text-[#1A4CE0] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Editar ruta</span>
          </button>
        )}

        <div className="pointer-events-auto bg-white/95 backdrop-blur-md rounded-xl border border-slate-200/90 p-1 shadow-sm flex items-center gap-1 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => onFocusModeChange('all')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              focusMode === 'all'
                ? 'bg-[#1A4CE0] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>Todos</span>
          </button>

          {(['road', 'rail', 'sea', 'air', 'multimodal'] as TransportMode[]).map((mode) => {
            if (!feasibleModes.has(mode)) return null;
            const meta = MODE_META[mode];
            const active = focusMode === mode;
            const ModeIcon =
              mode === 'road'
                ? Truck
                : mode === 'rail'
                  ? TrainFront
                  : mode === 'sea'
                    ? Ship
                    : mode === 'air'
                      ? Plane
                      : Layers;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onFocusModeChange(mode)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
                style={active ? { backgroundColor: meta.color } : undefined}
              >
                <ModeIcon className="w-3 h-3" />
                <span>{meta.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Interactive Incoterm 2020 Map Selector */}
        {onSelectIncoterm && (
          <div className="relative pointer-events-auto">
            <button
              type="button"
              onClick={() => setIncotermMenuOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border shadow-sm text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                selectedIncoterm
                  ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white hover:bg-[#153DB8]'
                  : 'bg-white/95 backdrop-blur-md border-slate-200/90 text-slate-800 hover:text-[#1A4CE0]'
              }`}
            >
              <Scale className="w-3.5 h-3.5 shrink-0" />
              <span>
                {selectedIncoterm ? `Incoterm: ${selectedIncoterm}` : 'Incoterm: Ninguno'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  incotermMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {incotermMenuOpen && (
              <div className="absolute top-full left-0 mt-1.5 w-72 sm:w-80 bg-white border border-slate-200 rounded-2xl shadow-xl p-3 space-y-2.5 z-40">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-800">
                    Ver traspaso en ruta (Incoterms 2020)
                  </span>
                  <button
                    type="button"
                    onClick={() => setIncotermMenuOpen(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectIncoterm(null);
                      setIncotermMenuOpen(false);
                    }}
                    className={`col-span-4 py-1.5 px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      selectedIncoterm === null
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-[#F8FAFC] border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    Sin Incoterm (ocultar marcadores de traspaso)
                  </button>
                  {RA2_INCOTERMS.map((inc) => {
                    const active = selectedIncoterm === inc.code;
                    const elig = resolvedEligibility.byCode[inc.code];
                    const allowed = elig ? elig.allowed : true;
                    return (
                      <button
                        key={inc.code}
                        type="button"
                        disabled={!allowed}
                        title={
                          !allowed
                            ? elig.reason
                            : elig?.expertTip || `Aplicar ${inc.code}`
                        }
                        onClick={() => {
                          onSelectIncoterm(inc.code);
                          setIncotermMenuOpen(false);
                        }}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-mono font-bold transition-colors ${
                          !allowed
                            ? 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-55 cursor-not-allowed'
                            : active
                              ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-[#1A4CE0] cursor-pointer'
                        }`}
                      >
                        {inc.code}
                      </button>
                    );
                  })}
                </div>

                <div className="p-2 rounded-xl bg-[#F8FAFC] border border-slate-200/80 text-[10px] text-slate-600 space-y-1">
                  <div className="font-semibold text-slate-800">
                    {resolvedEligibility.recommendedHint}
                  </div>
                  {resolvedEligibility.blockedItems.length > 0 && (
                    <div className="text-slate-500 leading-snug">
                      Bloqueados en esta ruta:{' '}
                      <strong>
                        {resolvedEligibility.blockedItems.map((b) => b.code).join(', ')}
                      </strong>
                      . {resolvedEligibility.blockedItems[0].reason}
                    </div>
                  )}
                </div>

                {incotermAnalysis && (
                  <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200/80 text-[11px] space-y-1 text-slate-700">
                    <div className="font-bold text-slate-900">
                      {incotermAnalysis.incoterm} · {incotermAnalysis.fullName}
                    </div>
                    <div className="text-amber-800">
                      ⚡ Riesgo → Comprador: <strong>{incotermAnalysis.riskTransferNodeName}</strong>
                    </div>
                    <div className="text-emerald-800">
                      💶 Coste → Comprador: <strong>{incotermAnalysis.costTransferNodeName}</strong>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {incotermNotice && !incotermMenuOpen && (
        <div className="absolute top-16 left-3 right-3 sm:right-auto sm:max-w-md z-20 pointer-events-auto bg-amber-50/95 backdrop-blur-md border border-amber-200 rounded-xl px-3 py-2 shadow-sm text-[11px] text-amber-950 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
          <span className="leading-snug">{incotermNotice}</span>
        </div>
      )}

      {/* Bottom Selected Route Summary + Live Incoterm Handoff Legend */}
      {selectedRoute && (
        <div className="absolute bottom-3 left-3 right-16 sm:right-auto z-20 pointer-events-none flex flex-col items-start gap-2 max-w-[calc(100%-5rem)]">
          {incotermAnalysis && (
            <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-3 py-2 shadow-sm text-[11px] space-y-1.5 max-w-xl">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="inline-flex items-center gap-1 font-mono font-bold text-[#1A4CE0]">
                  <Scale className="w-3.5 h-3.5" />
                  <span>{incotermAnalysis.incoterm}</span>
                </span>
                <span className="text-slate-400">·</span>
                <button
                  type="button"
                  onClick={() => {
                    const node = incotermAnalysis.nodes[incotermAnalysis.riskTransferNodeIndex];
                    if (node) openInfoForNodeStatus(node);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-semibold cursor-pointer transition-colors"
                  title="Pulsa para inspeccionar el punto donde pasa el riesgo"
                >
                  <span>⚡ Riesgo: {incotermAnalysis.riskTransferNodeName}</span>
                </button>

                {incotermAnalysis.hasCostRiskSplit ? (
                  <button
                    type="button"
                    onClick={() => {
                      const node = incotermAnalysis.nodes[incotermAnalysis.costTransferNodeIndex];
                      if (node) openInfoForNodeStatus(node);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 font-semibold cursor-pointer transition-colors"
                    title="Pulsa para inspeccionar el punto donde termina el coste del vendedor"
                  >
                    <span>💶 Coste: {incotermAnalysis.costTransferNodeName}</span>
                  </button>
                ) : (
                  <span className="text-slate-500 font-medium">(Coste y riesgo en el mismo punto)</span>
                )}
              </div>

              {incotermAnalysis.compatibilityWarning && (
                <div className="text-[10px] font-medium text-amber-800 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{incotermAnalysis.compatibilityWarning}</span>
                </div>
              )}
            </div>
          )}

          <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-3.5 py-2 shadow-sm text-xs pointer-events-auto">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor:
                  MODE_META[selectedRoute.mode].variantColors[
                    (selectedRoute.variantIndex ?? 0) %
                      MODE_META[selectedRoute.mode].variantColors.length
                  ],
              }}
            />
            <span className="font-semibold text-slate-900">{selectedRoute.label}</span>
            <span className="text-slate-300">|</span>
            <span className="font-mono font-semibold text-slate-800">
              {selectedRoute.totalDistanceKm.toLocaleString('es-ES')} km
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-medium text-slate-700">
              {formatDurationHuman(selectedRoute.totalDurationHours)}
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-500 ml-1">
              <MousePointerClick className="w-3 h-3" />
              <span>Pulsa otra línea para cambiar</span>
            </span>
          </div>
        </div>
      )}

      {/* Right-side floating controls */}
      <MapControlsOverlay
        onFitBounds={() => setFitTrigger((v) => v + 1)}
        presetId={presetId}
        onSelectPreset={setPresetId}
      />

      {/* Interactive Google Map */}
      <GoogleMap
        key={`freight-map-${preset.colorScheme}-${preset.useRaster ? 'raster' : 'vector'}`}
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: 46.5, lng: 3.0 }}
        defaultZoom={4}
        gestureHandling="greedy"
        disableDefaultUI={true}
        mapTypeId={preset.mapTypeId}
        colorScheme={preset.colorScheme === 'DARK' ? ColorScheme.DARK : ColorScheme.LIGHT}
        renderingType={preset.useRaster ? RenderingType.RASTER : undefined}
        internalUsageAttributionIds={ATTRIBUTION_IDS}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      >
        <RoutePolylinesLayer
          containerRef={containerRef}
          origin={origin}
          destination={destination}
          alternatives={alternatives}
          selectedRouteId={selectedRouteId}
          highlightedLegId={highlightedLegId}
          focusMode={focusMode}
          onSelectRoute={onSelectRoute}
          onRoadLegHydrated={onRoadLegHydrated}
          fitTrigger={fitTrigger}
        />

        {origin && (
          <AdvancedMarker
            position={origin.location}
            title={`Salida: ${origin.name}`}
            zIndex={incotermAnalysis?.nodes[0]?.badgeLabel ? 48 : 30}
            onClick={() =>
              setActiveInfoPoint({
                point: origin,
                role: 'Origen del envío',
                incotermStatus: incotermAnalysis?.nodes[0] || null,
              })
            }
          >
            <div className="flex flex-col items-center cursor-pointer group">
              {incotermAnalysis?.nodes[0]?.badgeLabel && (
                <div
                  className={`mb-1 px-2 py-0.5 rounded-md shadow-md text-[10px] font-bold whitespace-nowrap border ${
                    incotermAnalysis.nodes[0].riskTransfersHere &&
                    incotermAnalysis.nodes[0].costTransfersHere
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-amber-500 text-white border-amber-600'
                  }`}
                >
                  {incotermAnalysis.nodes[0].riskTransfersHere &&
                  incotermAnalysis.nodes[0].costTransfersHere
                    ? `⚡💶 ${incotermAnalysis.incoterm}: ${incotermAnalysis.nodes[0].badgeLabel}`
                    : `⚡ ${incotermAnalysis.incoterm}: ${incotermAnalysis.nodes[0].badgeLabel}`}
                </div>
              )}
              <div className="mb-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 shadow-md text-[11px] font-semibold text-slate-900 whitespace-nowrap max-w-[180px] truncate">
                <span className="text-[#1A4CE0] mr-1">Salida:</span>
                {origin.name}
              </div>
              <span className="w-7 h-7 rounded-full bg-[#1A4CE0]/20 flex items-center justify-center">
                <span className="w-4 h-4 rounded-full bg-[#1A4CE0] border-2 border-white shadow-md" />
              </span>
            </div>
          </AdvancedMarker>
        )}

        {transferStops.map((stop) => {
          const StopIcon = getTransferStopIcon(
            stop.point,
            stop.incomingLeg.mode,
            stop.outgoingLeg.mode
          );
          const nodeStatus =
            incotermAnalysis?.nodes.find((n) => n.nodeIndex === stop.nodeIndex) || null;
          const isFocused =
            highlightedLegId === stop.legId ||
            highlightedLegId === stop.nextLegId ||
            activeInfoPoint?.legId === stop.legId;
          const isRest = stop.point.stopKind === 'rest_stop';
          const isGauge = stop.point.stopKind === 'gauge_change';
          const prefix = isRest ? `P${stop.index}` : `T${stop.index}`;
          const stopColor = isRest
            ? '#1E40AF'
            : isGauge
              ? '#D97706'
              : MODE_META[stop.outgoingLeg.mode].color;

          return (
            <AdvancedMarker
              key={`transfer-${selectedRoute?.id}-${stop.legId}`}
              position={stop.point.location}
              title={`${prefix}: ${stop.point.name}`}
              zIndex={isFocused ? 55 : nodeStatus?.badgeLabel ? 46 : 35}
              onClick={() => {
                onHighlightLeg?.(stop.legId);
                setActiveInfoPoint(buildStopInfoPayload(stop, nodeStatus));
              }}
            >
              <div className="flex flex-col items-center cursor-pointer group">
                {nodeStatus?.badgeLabel && (
                  <div
                    className={`mb-1 px-2 py-0.5 rounded-md shadow-md text-[10px] font-bold whitespace-nowrap border ${
                      nodeStatus.riskTransfersHere && nodeStatus.costTransfersHere
                        ? 'bg-slate-900 text-white border-slate-900'
                        : nodeStatus.riskTransfersHere
                          ? 'bg-amber-500 text-white border-amber-600'
                          : 'bg-emerald-600 text-white border-emerald-700'
                    }`}
                  >
                    {nodeStatus.riskTransfersHere && nodeStatus.costTransfersHere
                      ? `⚡💶 ${incotermAnalysis?.incoterm}: ${nodeStatus.badgeLabel}`
                      : nodeStatus.riskTransfersHere
                        ? `⚡ ${incotermAnalysis?.incoterm}: ${nodeStatus.badgeLabel}`
                        : `💶 ${incotermAnalysis?.incoterm}: ${nodeStatus.badgeLabel}`}
                  </div>
                )}
                <div
                  className={`mb-1 px-2 py-0.5 rounded-lg shadow-md text-[10px] font-semibold whitespace-nowrap max-w-[185px] truncate border transition-all flex items-center gap-1 ${
                    isFocused
                      ? isRest
                        ? 'bg-[#1A4CE0] text-white border-[#1A4CE0] scale-105'
                        : 'bg-[#EA580C] text-white border-[#EA580C] scale-105'
                      : isRest
                        ? 'bg-white/95 text-slate-900 border-blue-300'
                        : 'bg-white/95 text-slate-900 border-amber-300'
                  }`}
                >
                  <span
                    className={`font-mono font-bold ${
                      isFocused
                        ? 'text-white'
                        : isRest
                          ? 'text-[#1A4CE0]'
                          : 'text-[#EA580C]'
                    }`}
                  >
                    {prefix}
                  </span>
                  <span className="truncate">{stop.point.name}</span>
                </div>
                <span
                  className={`w-8 h-8 rounded-full border-2 border-white shadow-lg flex items-center justify-center text-white transition-transform group-hover:scale-110 ${
                    isFocused
                      ? 'scale-115 ring-4 ring-[#EA580C]/35'
                      : nodeStatus?.badgeLabel
                        ? 'ring-4 ring-amber-400/50'
                        : 'ring-2 ring-white/80'
                  }`}
                  style={{ backgroundColor: stopColor }}
                >
                  <StopIcon className="w-4 h-4" />
                </span>
              </div>
            </AdvancedMarker>
          );
        })}

        {destination &&
          (() => {
            const destNodeStatus = incotermAnalysis
              ? incotermAnalysis.nodes[incotermAnalysis.nodes.length - 1] || null
              : null;
            return (
              <AdvancedMarker
                position={destination.location}
                title={`Llegada: ${destination.name}`}
                zIndex={destNodeStatus?.badgeLabel ? 49 : 45}
                onClick={() =>
                  setActiveInfoPoint({
                    point: destination,
                    role: 'Destino final',
                    incotermStatus: destNodeStatus,
                  })
                }
              >
                <div className="flex flex-col items-center cursor-pointer group">
                  {destNodeStatus?.badgeLabel && (
                    <div
                      className={`mb-1 px-2 py-0.5 rounded-md shadow-md text-[10px] font-bold whitespace-nowrap border ${
                        destNodeStatus.riskTransfersHere && destNodeStatus.costTransfersHere
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-emerald-600 text-white border-emerald-700'
                      }`}
                    >
                      {destNodeStatus.riskTransfersHere && destNodeStatus.costTransfersHere
                        ? `⚡💶 ${incotermAnalysis?.incoterm}: ${destNodeStatus.badgeLabel}`
                        : `💶 ${incotermAnalysis?.incoterm}: ${destNodeStatus.badgeLabel}`}
                    </div>
                  )}
                  <div className="mb-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white shadow-md text-[11px] font-semibold whitespace-nowrap max-w-[180px] truncate">
                    <span className="text-slate-300 mr-1">Llegada:</span>
                    {destination.name}
                  </div>
                  <span className="w-7 h-7 rounded-full bg-slate-900/15 flex items-center justify-center">
                    <span className="w-4 h-4 rounded-sm bg-slate-900 border-2 border-white shadow-md" />
                  </span>
                </div>
              </AdvancedMarker>
            );
          })()}

        {activeInfoPoint && (
          <InfoWindow
            position={activeInfoPoint.point.location}
            onCloseClick={() => setActiveInfoPoint(null)}
            maxWidth={320}
          >
            <div className="p-1 text-slate-900 font-sans space-y-2">
              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#1A4CE0]">
                  {activeInfoPoint.role}
                </span>
                <h4 className="text-xs font-bold leading-snug">{activeInfoPoint.point.name}</h4>
                {activeInfoPoint.detail && (
                  <p className="text-[11px] font-semibold text-slate-800 bg-[#F3F5F8] px-2 py-1 rounded-lg">
                    {activeInfoPoint.detail}
                  </p>
                )}
                <p className="text-[11px] text-slate-500">
                  {activeInfoPoint.subdetail || activeInfoPoint.point.formattedAddress}
                </p>
              </div>

              {activeInfoPoint.incotermStatus && incotermAnalysis && (
                <div
                  className={`p-2 rounded-xl border text-[11px] space-y-1.5 ${
                    activeInfoPoint.incotermStatus.riskTransfersHere ||
                    activeInfoPoint.incotermStatus.costTransfersHere
                      ? 'bg-[#EFF4FF] border-[#1A4CE0]/35'
                      : 'bg-[#F8FAFC] border-slate-200'
                  }`}
                >
                  <div className="font-bold text-slate-900">
                    {activeInfoPoint.incotermStatus.headline}
                  </div>
                  <p className="text-[10px] text-slate-700 leading-snug">
                    {activeInfoPoint.incotermStatus.explanation}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200/70 text-[10px]">
                    <div>
                      <span className="text-slate-500 block">Coste desde aquí:</span>
                      <strong
                        className={
                          activeInfoPoint.incotermStatus.costAfter === 'seller'
                            ? 'text-[#1A4CE0]'
                            : 'text-slate-900'
                        }
                      >
                        {activeInfoPoint.incotermStatus.costAfter === 'seller'
                          ? 'Vendedor'
                          : 'Comprador'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Riesgo desde aquí:</span>
                      <strong
                        className={
                          activeInfoPoint.incotermStatus.riskAfter === 'seller'
                            ? 'text-[#1A4CE0]'
                            : 'text-amber-700'
                        }
                      >
                        {activeInfoPoint.incotermStatus.riskAfter === 'seller'
                          ? 'Vendedor'
                          : 'Comprador'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>
    </div>
  );
};
