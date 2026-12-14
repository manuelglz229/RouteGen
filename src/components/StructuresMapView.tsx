import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  ColorScheme,
  InfoWindow,
  Map as GoogleMap,
  RenderingType,
  useApiIsLoaded,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  ChevronDown,
  Clock,
  ExternalLink,
  Globe2,
  List,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minus,
  Network,
  Plane,
  Plus,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Search,
  Ship,
  SlidersHorizontal,
  TrainFront,
  TrendingUp,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import {
  MODE_META,
  STRUCTURE_KIND_META,
  type CargoCapabilityTag,
  type LatLng,
  type LogisticsStructure,
  type PlacePoint,
  type StructureConnection,
  type StructureConnectionsResult,
  type StructureKind,
  type TradeIntensity,
} from '../types/logistics';
import { useMapAppearance, type MapPresetId } from '../utils/mapStyleConfig';
import {
  CARGO_CAPABILITY_LABELS,
  getConnectionTeuInfo,
  getDynamicCapacityFilters,
  getDynamicCargoFilters,
  getDynamicConnectionCapacityOptions,
  getDynamicConnectionCargoOptions,
  getDynamicConnectionTradeOptions,
  getStructureTeuInfo,
  getTrafficLevelMeta,
  matchesDynamicStructureFilters,
  TRADE_INTENSITY_META,
} from '../utils/teuMetadata';
import { MapConfigPopover } from './MapConfigPopover';
import { formatDurationHuman } from './RouteComparator';
import { LiveNewsCheckCard, RiskAlertBadges } from './RouteRiskAndNewsPanel';

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function classifyGeoRegion(loc: LatLng): string {
  const { lat, lng } = loc;
  if (lat >= 15 && lng >= 100) return 'east_asia_cn';
  if (lat < 15 && lng >= 92) return 'se_asia_oceania';
  if (lat >= 5 && lat <= 38 && lng >= 45 && lng < 100) return 'me_south_asia';
  if (lat < 35 && lng >= -20 && lng < 52) return 'africa';
  if (lat >= 23 && lng <= -50) return 'north_america';
  if (lat < 23 && lng <= -30) return 'latam';
  if (lat >= 46 && lng >= -15 && lng < 45) return 'europe_north_west';
  return 'med_black_sea';
}

function selectDiverseMapConnections(
  list: StructureConnection[],
  origin: LogisticsStructure,
  maxCap: number,
  highlightedId: string | null
): StructureConnection[] {
  if (list.length <= maxCap) return list;

  const selected: StructureConnection[] = [];
  const usedIds = new Set<string>();
  const addConn = (c: StructureConnection) => {
    if (usedIds.has(c.id)) return;
    usedIds.add(c.id);
    selected.push(c);
  };

  if (highlightedId) {
    const hl = list.find((c) => c.id === highlightedId);
    if (hl) addConn(hl);
  }

  // 1. Always guarantee top Mega-Hubs globally (Shanghai, Ningbo, Shenzhen, Singapore, Rotterdam, LA, etc.)
  const megaHubs = list.filter((c) => getConnectionTeuInfo(c, origin).teuTier === 'mega');
  for (const m of megaHubs) {
    if (selected.length >= Math.min(maxCap, 38)) break;
    addConn(m);
  }

  // 2. Round-robin across world geographic regions (prioritizing higher TEU hubs within each region)
  const buckets = new Map<string, StructureConnection[]>();
  const regionOrder = [
    'east_asia_cn',
    'se_asia_oceania',
    'north_america',
    'me_south_asia',
    'latam',
    'africa',
    'med_black_sea',
    'europe_north_west',
  ];
  for (const r of regionOrder) buckets.set(r, []);

  for (const c of list) {
    if (usedIds.has(c.id)) continue;
    const reg = classifyGeoRegion(c.toStructure.location);
    const arr = buckets.get(reg) || [];
    arr.push(c);
    buckets.set(reg, arr);
  }

  // Sort each regional bucket by TEU tier/benchmark first, then distance
  for (const [reg, arr] of buckets.entries()) {
    arr.sort((a, b) => {
      const tA = a.toStructure.annualTeuMillions ?? (getConnectionTeuInfo(a, origin).teuTier === 'major' ? 1.5 : 0);
      const tB = b.toStructure.annualTeuMillions ?? (getConnectionTeuInfo(b, origin).teuTier === 'major' ? 1.5 : 0);
      if (tA !== tB) return tB - tA;
      return a.distanceKm - b.distanceKm;
    });
    buckets.set(reg, arr);
  }

  let cursor = 0;
  while (selected.length < maxCap) {
    let addedInRound = false;
    for (const reg of regionOrder) {
      if (selected.length >= maxCap) break;
      const arr = buckets.get(reg);
      if (arr && cursor < arr.length) {
        addConn(arr[cursor]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    cursor++;
  }

  return selected;
}

const REGION_PRESETS: Array<{
  id: string;
  label: string;
  center: LatLng;
  zoom: number;
}> = [
  { id: 'spain', label: 'España', center: { lat: 40.2, lng: -3.5 }, zoom: 6 },
  { id: 'europe', label: 'Europa', center: { lat: 48.2, lng: 7.5 }, zoom: 4 },
  { id: 'americas', label: 'América', center: { lat: 34.5, lng: -85.0 }, zoom: 4 },
  { id: 'asia', label: 'Asia-Pacífico', center: { lat: 28.0, lng: 114.0 }, zoom: 4 },
  { id: 'world', label: 'Global', center: { lat: 25.0, lng: 10.0 }, zoom: 2 },
];

export function structureToPlacePoint(
  s: LogisticsStructure,
  roleOverride?: 'origin' | 'destination'
): PlacePoint {
  return {
    id: s.id,
    name: s.name,
    formattedAddress: s.address || [s.city, s.country].filter(Boolean).join(', '),
    location: s.location,
    placeSource: s.source === 'GOOGLE_MAPS' ? 'GOOGLE_PLACES' : 'HUB_REFERENCE',
    googleMapsUri: s.googleMapsUri,
    hubKind: roleOverride ?? s.kind,
  };
}

function getKindIcon(kind: StructureKind) {
  switch (kind) {
    case 'port':
      return Ship;
    case 'rail_terminal':
      return TrainFront;
    case 'airport':
      return Plane;
    case 'logistics_terminal':
      return Warehouse;
  }
}

function getModeIcon(mode: 'road' | 'rail' | 'sea' | 'air') {
  switch (mode) {
    case 'road':
      return Truck;
    case 'rail':
      return TrainFront;
    case 'sea':
      return Ship;
    case 'air':
      return Plane;
  }
}

function buildGoogleMapsPlaceUrl(s: LogisticsStructure): string {
  if (s.googleMapsUri) return s.googleMapsUri;
  const q = encodeURIComponent(`${s.name} ${s.city || ''}`.trim());
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

interface ConnectionsPolylinesLayerProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  originLocation?: LatLng;
  connectionsToDraw: StructureConnection[];
  highlightedConnectionId: string | null;
  onSelectConnection: (connId: string) => void;
  fitTrigger: number;
  targetViewport: { center: LatLng; zoom: number } | null;
}

const ConnectionsPolylinesLayer: React.FC<ConnectionsPolylinesLayerProps> = ({
  containerRef,
  originLocation,
  connectionsToDraw,
  highlightedConnectionId,
  onSelectConnection,
  fitTrigger,
  targetViewport,
}) => {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFitSignatureRef = useRef<string>('');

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
    if (!map || !targetViewport) return;
    map.panTo(targetViewport.center);
    map.setZoom(targetViewport.zoom);
  }, [map, targetViewport]);

  // Render radiating connection polylines when Connections mode is active
  useEffect(() => {
    if (!map) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (connectionsToDraw.length === 0) return;

    const created: google.maps.Polyline[] = [];

    const drawConnection = (conn: StructureConnection, isHighlighted: boolean, dimmed: boolean) => {
      const path = conn.pathCoordinates;
      if (!path || path.length < 2) return;

      const color = MODE_META[conn.mode].color;
      const isAir = conn.mode === 'air';
      const isSea = conn.mode === 'sea';
      const isRail = conn.mode === 'rail';
      const isDashed = isAir || isSea || isRail;

      if (isHighlighted || !dimmed) {
        const casing = new google.maps.Polyline({
          path,
          geodesic: isAir || isSea,
          strokeColor: '#FFFFFF',
          strokeOpacity: isHighlighted ? 0.95 : 0.72,
          strokeWeight: isHighlighted ? 9 : 6.5,
          zIndex: isHighlighted ? 26 : 12,
          clickable: false,
          map,
        });
        created.push(casing);
      }

      const dashRepeat = isAir ? '14px' : isSea ? '11px' : '9px';
      const dashSymbol: google.maps.IconSequence | null = isDashed
        ? {
            icon: {
              path: 'M 0,-1 0,1',
              strokeColor: color,
              strokeOpacity: isHighlighted ? 1 : dimmed ? 0.35 : 0.88,
              scale: isHighlighted ? 4 : dimmed ? 2.2 : 3.1,
            },
            offset: '0',
            repeat: dashRepeat,
          }
        : null;

      const line = new google.maps.Polyline({
        path,
        geodesic: isAir || isSea,
        strokeColor: color,
        strokeOpacity: dashSymbol ? 0 : isHighlighted ? 1 : dimmed ? 0.35 : connectionsToDraw.length > 180 ? 0.62 : 0.88,
        strokeWeight: isHighlighted ? 6 : dimmed ? 2.5 : connectionsToDraw.length > 180 ? 2.6 : 4.2,
        icons: dashSymbol ? [dashSymbol] : undefined,
        zIndex: isHighlighted ? 34 : 18,
        clickable: true,
        map,
      });

      line.addListener('click', () => {
        onSelectConnection(conn.id);
      });
      created.push(line);
    };

    const hasHighlight = Boolean(highlightedConnectionId);

    for (const conn of connectionsToDraw) {
      if (conn.id === highlightedConnectionId) continue;
      drawConnection(conn, false, hasHighlight);
    }

    const highlighted = connectionsToDraw.find((c) => c.id === highlightedConnectionId);
    if (highlighted) {
      drawConnection(highlighted, true, false);
    }

    polylinesRef.current = created;
    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, connectionsToDraw, highlightedConnectionId, onSelectConnection]);

  // Fit bounds smoothly ONLY when origin, highlighted connection, filter set, or explicit fitTrigger changes
  // (never snap back when user manually zooms or pans the map)
  useEffect(() => {
    if (!map || !originLocation || connectionsToDraw.length === 0) {
      if (!originLocation || connectionsToDraw.length === 0) {
        lastFitSignatureRef.current = '';
      }
      return;
    }

    const firstId = connectionsToDraw[0]?.id ?? '';
    const lastId = connectionsToDraw[connectionsToDraw.length - 1]?.id ?? '';
    const fitSignature = `${originLocation.lat.toFixed(4)},${originLocation.lng.toFixed(4)}|${
      highlightedConnectionId || ''
    }|${fitTrigger}|${connectionsToDraw.length}:${firstId}:${lastId}`;

    if (lastFitSignatureRef.current === fitSignature) {
      return;
    }
    lastFitSignatureRef.current = fitSignature;

    const target = connectionsToDraw.find((c) => c.id === highlightedConnectionId);
    if (target) {
      const bounds = new google.maps.LatLngBounds();
      bounds.extend(originLocation);
      target.pathCoordinates.forEach((pt) => bounds.extend(pt));
      bounds.extend(target.toStructure.location);
      map.fitBounds(bounds, { top: 90, right: 56, bottom: 72, left: 56 });
      return;
    }

    // Check longitudinal spread: if intercontinental global (>150 deg span), frame world cleanly
    let minLng = originLocation.lng;
    let maxLng = originLocation.lng;
    connectionsToDraw.forEach((c) => {
      minLng = Math.min(minLng, c.toStructure.location.lng);
      maxLng = Math.max(maxLng, c.toStructure.location.lng);
    });
    if (maxLng - minLng > 150) {
      map.panTo({ lat: 24, lng: originLocation.lng > 60 ? 50 : 12 });
      map.setZoom(2);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    bounds.extend(originLocation);
    connectionsToDraw.forEach((conn) => {
      bounds.extend(conn.toStructure.location);
      if (conn.pathCoordinates.length > 0) {
        const mid = conn.pathCoordinates[Math.floor(conn.pathCoordinates.length / 2)];
        bounds.extend(mid);
      }
    });

    map.fitBounds(bounds, { top: 90, right: 56, bottom: 72, left: 56 });
  }, [map, originLocation, connectionsToDraw, highlightedConnectionId, fitTrigger]);

  return null;
};

const MapToolbarControls: React.FC<{
  onFitBounds: () => void;
  onLocateUser: () => void;
  onUserZoom?: () => void;
  isLocatingUser: boolean;
  hasUserLocation: boolean;
  presetId: MapPresetId;
  onSelectPreset: (id: MapPresetId) => void;
}> = ({
  onFitBounds,
  onLocateUser,
  onUserZoom,
  isLocatingUser,
  hasUserLocation,
  presetId,
  onSelectPreset,
}) => {
  const map = useMap();

  const handleZoom = (delta: number) => {
    if (!map) return;
    const current = map.getZoom() ?? 6;
    map.setZoom(Math.max(2, Math.min(20, current + delta)));
    onUserZoom?.();
  };

  return (
    <div className="absolute right-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
        <button
          type="button"
          onClick={() => handleZoom(1)}
          aria-label="Acercar mapa"
          className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-[#F4F6FA] hover:text-[#1A4CE0] transition-colors border-b border-slate-100 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => handleZoom(-1)}
          aria-label="Alejar mapa"
          className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-[#F4F6FA] hover:text-[#1A4CE0] transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={onLocateUser}
        disabled={isLocatingUser}
        aria-label="Centrar en mi ubicación (escala país)"
        title="Mi ubicación · Ver red nacional disponible"
        className={`w-9 h-9 rounded-xl border shadow-sm flex items-center justify-center transition-colors cursor-pointer ${
          hasUserLocation
            ? 'bg-white border-[#1A4CE0]/40 text-[#1A4CE0] hover:bg-[#EFF4FF]'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-[#F4F6FA] hover:text-[#1A4CE0]'
        }`}
      >
        {isLocatingUser ? (
          <Loader2 className="w-4 h-4 animate-spin text-[#1A4CE0]" />
        ) : (
          <LocateFixed className="w-4 h-4" />
        )}
      </button>

      <button
        type="button"
        onClick={onFitBounds}
        aria-label="Encuadrar conexiones"
        title="Encuadrar mapa"
        className="w-9 h-9 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-center text-slate-700 hover:bg-[#F4F6FA] hover:text-[#1A4CE0] transition-colors cursor-pointer"
      >
        <Maximize2 className="w-4 h-4" />
      </button>

      <MapConfigPopover presetId={presetId} onSelectPreset={onSelectPreset} />
    </div>
  );
};

interface StructuresMapViewProps {
  structures: LogisticsStructure[];
  isLoadingStructures: boolean;
  kindFilter: 'all' | StructureKind;
  onKindFilterChange: (kind: 'all' | StructureKind) => void;
  capacityFilter: string;
  onCapacityFilterChange: (c: string) => void;
  cargoFilter: 'all' | CargoCapabilityTag;
  onCargoFilterChange: (c: 'all' | CargoCapabilityTag) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onDiscoverStructures: (opts: {
    bounds?: { north: number; south: number; east: number; west: number };
    center?: LatLng;
    kind: 'all' | StructureKind;
    teuTier?: string;
    cargoFilter?: 'all' | CargoCapabilityTag;
    query?: string;
    includeGooglePlaces?: boolean;
  }) => Promise<{ viewportCenter?: LatLng }>;
  onSimulateRoute: (origin: PlacePoint, destination?: PlacePoint) => void;
  onOpenFullList?: (result: StructureConnectionsResult) => void;
  initialSelectedStructure?: LogisticsStructure | null;
  autoOpenConnectionsForInitial?: boolean;
  initialConnectionsResult?: StructureConnectionsResult | null;
  initialHighlightConnectionId?: string | null;
  onConsumedInitialStructure?: () => void;
}

export const StructuresMapView: React.FC<StructuresMapViewProps> = ({
  structures,
  isLoadingStructures,
  kindFilter,
  onKindFilterChange,
  capacityFilter,
  onCapacityFilterChange,
  cargoFilter,
  onCargoFilterChange,
  searchQuery,
  onSearchQueryChange,
  onDiscoverStructures,
  onSimulateRoute,
  onOpenFullList,
  initialSelectedStructure,
  autoOpenConnectionsForInitial = false,
  initialConnectionsResult = null,
  initialHighlightConnectionId = null,
  onConsumedInitialStructure,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const map = useMap();
  const isApiLoaded = useApiIsLoaded();

  const { presetId, preset, setPresetId } = useMapAppearance();
  const [selectedStructure, setSelectedStructure] = useState<LogisticsStructure | null>(null);
  const [connectionsResult, setConnectionsResult] = useState<StructureConnectionsResult | null>(
    null
  );
  const [isLoadingConnections, setIsLoadingConnections] = useState<boolean>(false);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);
  const [highlightedConnectionId, setHighlightedConnectionId] = useState<string | null>(null);
  const [drawerFilterText, setDrawerFilterText] = useState<string>('');
  const [connTradeFilter, setConnTradeFilter] = useState<'all' | TradeIntensity>('all');
  const [connTeuFilter, setConnTeuFilter] = useState<string>('all');
  const [connCargoFilter, setConnCargoFilter] = useState<'all' | CargoCapabilityTag>('all');
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);
  const [showAllMapLines, setShowAllMapLines] = useState<boolean>(false);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [targetViewport, setTargetViewport] = useState<{ center: LatLng; zoom: number } | null>(
    null
  );
  const [mapNeedsRefresh, setMapNeedsRefresh] = useState<boolean>(false);
  const [currentZoom, setCurrentZoom] = useState<number>(6);
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [isLocatingUser, setIsLocatingUser] = useState<boolean>(false);
  const hasBootstrappedInitialRef = useRef(false);

  const buildCountryBoundsAround = useCallback((center: LatLng) => {
    // Zoom ~6 spans approx. 9 deg lat x 14 deg lng (roughly Spain / national scale)
    return {
      north: Math.min(82, center.lat + 4.8),
      south: Math.max(-75, center.lat - 4.8),
      east: Math.min(179, center.lng + 7.2),
      west: Math.max(-179, center.lng - 7.2),
    };
  }, []);

  const getMapBoundsPayload = useCallback(() => {
    if (!map) return undefined;
    const b = map.getBounds();
    const c = map.getCenter();
    if (!b) return undefined;
    const ne = b.getNorthEast();
    const sw = b.getSouthWest();
    return {
      bounds: {
        north: ne.lat(),
        south: sw.lat(),
        east: ne.lng(),
        west: sw.lng(),
      },
      center: c ? { lat: c.lat(), lng: c.lng() } : undefined,
    };
  }, [map]);

  const discoverNationalNetworkAt = useCallback(
    (center: LatLng, zoomLevel = 6) => {
      setConnectionsResult(null);
      setSelectedStructure(null);
      setMapNeedsRefresh(false);
      setTargetViewport({ center, zoom: zoomLevel });
      if (map) {
        map.panTo(center);
        map.setZoom(zoomLevel);
      }
      void onDiscoverStructures({
        bounds: buildCountryBoundsAround(center),
        center,
        kind: kindFilter,
        teuTier: capacityFilter,
        cargoFilter,
        query: '',
        includeGooglePlaces: false,
      });
    },
    [map, buildCountryBoundsAround, onDiscoverStructures, kindFilter, capacityFilter, cargoFilter]
  );

  const handleLocateUserClick = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      discoverNationalNetworkAt({ lat: 40.2, lng: -3.5 }, 6);
      return;
    }
    setIsLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(loc);
        setIsLocatingUser(false);
        discoverNationalNetworkAt(loc, 6);
      },
      () => {
        setIsLocatingUser(false);
        discoverNationalNetworkAt({ lat: 40.2, lng: -3.5 }, 6);
      },
      { enableHighAccuracy: false, timeout: 6500, maximumAge: 300000 }
    );
  }, [discoverNationalNetworkAt]);

  // Initial geolocation + national-scale (Spain-size zoom ~6) full network discovery
  useEffect(() => {
    if (!map || hasBootstrappedInitialRef.current) return;
    hasBootstrappedInitialRef.current = true;

    if (initialSelectedStructure || initialConnectionsResult) {
      return;
    }

    let initialLoaded = false;
    const loadDefaultSpain = () => {
      if (initialLoaded) return;
      initialLoaded = true;
      const geo = getMapBoundsPayload();
      void onDiscoverStructures({
        bounds: geo?.bounds ?? buildCountryBoundsAround({ lat: 40.2, lng: -3.5 }),
        center: geo?.center ?? { lat: 40.2, lng: -3.5 },
        kind: kindFilter,
        teuTier: capacityFilter,
        cargoFilter,
        query: searchQuery,
        includeGooglePlaces: false,
      });
    };

    const fallbackTimer = window.setTimeout(loadDefaultSpain, 950);

    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      setIsLocatingUser(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(fallbackTimer);
          initialLoaded = true;
          const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserLocation(loc);
          setIsLocatingUser(false);
          discoverNationalNetworkAt(loc, 6);
        },
        () => {
          window.clearTimeout(fallbackTimer);
          setIsLocatingUser(false);
          loadDefaultSpain();
        },
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 300000 }
      );
    }

    return () => window.clearTimeout(fallbackTimer);
  }, [
    map,
    initialSelectedStructure,
    initialConnectionsResult,
    getMapBoundsPayload,
    buildCountryBoundsAround,
    onDiscoverStructures,
    discoverNationalNetworkAt,
    kindFilter,
    capacityFilter,
    cargoFilter,
    searchQuery,
  ]);

  const handleLoadConnections = useCallback(async (structure: LogisticsStructure) => {
    setSelectedStructure(structure);
    setIsLoadingConnections(true);
    setConnectionsError(null);
    setHighlightedConnectionId(null);
    setDrawerFilterText('');
    setConnTradeFilter('all');
    setConnTeuFilter('all');
    setConnCargoFilter('all');
    setFiltersOpen(false);
    setShowAllMapLines(false);

    try {
      const res = await fetch('/api/structures/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structure }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || 'No se pudieron calcular las conexiones.');
      }
      setConnectionsResult(data as StructureConnectionsResult);
      setFitTrigger((v) => v + 1);
    } catch (err) {
      setConnectionsError(
        err instanceof Error ? err.message : 'Error al cargar las conexiones desde este punto.'
      );
    } finally {
      setIsLoadingConnections(false);
    }
  }, []);

  // Handle jump from Catalog tab or Full List modal into Map
  useEffect(() => {
    if (initialConnectionsResult) {
      setSelectedStructure(initialConnectionsResult.origin);
      setConnectionsResult(initialConnectionsResult);
      setHighlightedConnectionId(initialHighlightConnectionId || null);
      setDrawerFilterText('');
      setConnTradeFilter('all');
      setConnTeuFilter('all');
      setConnCargoFilter('all');
      setFiltersOpen(false);
      setShowAllMapLines(false);
      setFitTrigger((v) => v + 1);
      onConsumedInitialStructure?.();
      return;
    }
    if (!initialSelectedStructure) return;
    setSelectedStructure(initialSelectedStructure);
    setTargetViewport({ center: initialSelectedStructure.location, zoom: 9 });
    if (autoOpenConnectionsForInitial) {
      void handleLoadConnections(initialSelectedStructure);
    } else {
      setConnectionsResult(null);
    }
    onConsumedInitialStructure?.();
  }, [
    initialSelectedStructure,
    autoOpenConnectionsForInitial,
    initialConnectionsResult,
    initialHighlightConnectionId,
    handleLoadConnections,
    onConsumedInitialStructure,
  ]);

  const handleKindChangeAjax = (nextKind: 'all' | StructureKind) => {
    onKindFilterChange(nextKind);
    const nextCap = 'all';
    onCapacityFilterChange(nextCap);
    const allowedCargo = getDynamicCargoFilters(nextKind).map((o) => o.id);
    const nextCargo = allowedCargo.includes(cargoFilter) ? cargoFilter : 'all';
    if (nextCargo !== cargoFilter) onCargoFilterChange(nextCargo);

    setMapNeedsRefresh(false);
    const geo = getMapBoundsPayload();
    void onDiscoverStructures({
      bounds: geo?.bounds,
      center: geo?.center,
      kind: nextKind,
      teuTier: nextCap,
      cargoFilter: nextCargo,
      query: searchQuery,
      includeGooglePlaces: currentZoom >= 8,
    });
  };

  const handleCapacityChangeAjax = (nextCap: string) => {
    onCapacityFilterChange(nextCap);
    setMapNeedsRefresh(false);
    const geo = getMapBoundsPayload();
    void onDiscoverStructures({
      bounds: geo?.bounds,
      center: geo?.center,
      kind: kindFilter,
      teuTier: nextCap,
      cargoFilter,
      query: searchQuery,
      includeGooglePlaces: false,
    });
  };

  const handleCargoChangeAjax = (nextCargo: 'all' | CargoCapabilityTag) => {
    onCargoFilterChange(nextCargo);
    setMapNeedsRefresh(false);
    const geo = getMapBoundsPayload();
    void onDiscoverStructures({
      bounds: geo?.bounds,
      center: geo?.center,
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter: nextCargo,
      query: searchQuery,
      includeGooglePlaces: false,
    });
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMapNeedsRefresh(false);
    setFiltersOpen(false);
    setConnectionsResult(null);
    setSelectedStructure(null);
    const geo = getMapBoundsPayload();
    const res = await onDiscoverStructures({
      bounds: geo?.bounds,
      center: geo?.center,
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter,
      query: searchQuery,
      includeGooglePlaces: true,
    });
    if (res.viewportCenter) {
      setTargetViewport({ center: res.viewportCenter, zoom: 10 });
    }
  };

  const handleExploreThisArea = () => {
    setMapNeedsRefresh(false);
    const geo = getMapBoundsPayload();
    void onDiscoverStructures({
      bounds: geo?.bounds,
      center: geo?.center,
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter,
      query: '',
      includeGooglePlaces: true,
    });
  };

  const handleJumpRegion = (preset: (typeof REGION_PRESETS)[number]) => {
    setConnectionsResult(null);
    setSelectedStructure(null);
    setMapNeedsRefresh(false);
    setFiltersOpen(false);
    setTargetViewport({ center: preset.center, zoom: preset.zoom });

    const latSpan = preset.zoom >= 6 ? 6.5 : preset.zoom >= 4 ? 18 : 60;
    const lngSpan = preset.zoom >= 6 ? 9 : preset.zoom >= 4 ? 26 : 120;
    void onDiscoverStructures({
      bounds: {
        north: Math.min(82, preset.center.lat + latSpan),
        south: Math.max(-75, preset.center.lat - latSpan),
        east: Math.min(179, preset.center.lng + lngSpan),
        west: Math.max(-179, preset.center.lng - lngSpan),
      },
      center: preset.center,
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter,
      query: '',
      includeGooglePlaces: preset.zoom >= 5,
    });
  };

  const dynamicMapCapacityOptions = useMemo(
    () => getDynamicCapacityFilters(kindFilter),
    [kindFilter]
  );
  const dynamicMapCargoOptions = useMemo(
    () => getDynamicCargoFilters(kindFilter),
    [kindFilter]
  );

  const visibleStructures = useMemo(
    () =>
      structures.filter((s) => {
        if (kindFilter !== 'all' && s.kind !== kindFilter) return false;
        return matchesDynamicStructureFilters(s, capacityFilter, cargoFilter);
      }),
    [structures, kindFilter, capacityFilter, cargoFilter]
  );

  const inConnectionsMode = Boolean(connectionsResult);

  const connTradeOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionTradeOptions(
      connectionsResult.connections,
      connectionsResult.origin
    );
  }, [connectionsResult]);

  const connCapacityOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionCapacityOptions(
      connectionsResult.connections,
      connectionsResult.origin
    );
  }, [connectionsResult]);

  const connCargoOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionCargoOptions(
      connectionsResult.connections,
      connectionsResult.origin
    );
  }, [connectionsResult]);

  const drawerConnections = useMemo(() => {
    if (!connectionsResult) return [];
    return connectionsResult.connections.filter((c) => {
      const teuInfo = getConnectionTeuInfo(c, connectionsResult.origin);
      if (connTradeFilter !== 'all' && teuInfo.tradeIntensity !== connTradeFilter) {
        return false;
      }
      if (connTeuFilter !== 'all') {
        if (
          connTeuFilter === 'mega' ||
          connTeuFilter === 'major' ||
          connTeuFilter === 'regional'
        ) {
          if (teuInfo.teuTier !== connTeuFilter) return false;
        } else if (teuInfo.vesselTeuBand !== connTeuFilter) {
          return false;
        }
      }
      if (connCargoFilter !== 'all' && !teuInfo.cargoCapabilities.includes(connCargoFilter)) {
        return false;
      }

      const q = drawerFilterText.trim().toLowerCase();
      if (!q) return true;
      return [
        c.toStructure.name,
        c.toStructure.code || '',
        c.toStructure.city || '',
        c.toStructure.country || '',
        c.detail,
        teuInfo.vesselTeuLabel,
        teuInfo.tradeVolumeLabel,
        teuInfo.frequencyLabel,
        ...(c.airlines || []),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [connectionsResult, connTradeFilter, connTeuFilter, connCargoFilter, drawerFilterText]);

  // Default cap 160 globally balanced across ALL continents (guaranteeing China, Asia, Americas, ME, Africa, Europe),
  // and <= 240 drawn in full; user can also toggle 100% of 600+ ports on demand.
  const MAP_DEFAULT_CAP = 160;
  const hasActiveDrawerFilters =
    Boolean(drawerFilterText.trim()) ||
    connTradeFilter !== 'all' ||
    connTeuFilter !== 'all' ||
    connCargoFilter !== 'all';

  const activeFiltersCount = inConnectionsMode
    ? [connTradeFilter !== 'all', connTeuFilter !== 'all', connCargoFilter !== 'all'].filter(
        Boolean
      ).length
    : [kindFilter !== 'all', capacityFilter !== 'all', cargoFilter !== 'all'].filter(Boolean)
        .length;

  const mapConnectionsToDraw = useMemo(() => {
    if (!connectionsResult) return [];
    const baseList = hasActiveDrawerFilters ? drawerConnections : connectionsResult.connections;
    if (showAllMapLines || baseList.length <= 240 || hasActiveDrawerFilters) {
      return baseList;
    }
    return selectDiverseMapConnections(
      baseList,
      connectionsResult.origin,
      MAP_DEFAULT_CAP,
      highlightedConnectionId
    );
  }, [
    connectionsResult,
    hasActiveDrawerFilters,
    drawerConnections,
    showAllMapLines,
    highlightedConnectionId,
  ]);

  const highlightedConnection = useMemo(() => {
    if (!connectionsResult || !highlightedConnectionId) return null;
    return (
      mapConnectionsToDraw.find((c) => c.id === highlightedConnectionId) ??
      connectionsResult.connections.find((c) => c.id === highlightedConnectionId) ??
      null
    );
  }, [connectionsResult, mapConnectionsToDraw, highlightedConnectionId]);

  return (
    <div className="flex-1 flex flex-col lg:flex-row relative overflow-hidden bg-[#E8ECF2]">
      {/* Connections Drawer (Desktop Left Sidebar / Mobile Bottom Panel when exploring connections) */}
      {connectionsResult && (
        <aside className="order-2 lg:order-1 w-full lg:w-[400px] xl:w-[430px] max-h-[46vh] lg:max-h-none lg:h-full bg-white border-t lg:border-t-0 lg:border-r border-slate-200/80 flex flex-col shrink-0 z-20 overflow-hidden">
          <div className="p-4 border-b border-slate-200/80 space-y-3 shrink-0 bg-white">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setConnectionsResult(null);
                  setHighlightedConnectionId(null);
                  setConnectionsError(null);
                  setDrawerFilterText('');
                  setConnTradeFilter('all');
                  setConnTeuFilter('all');
                  setConnCargoFilter('all');
                  setFiltersOpen(false);
                  setShowAllMapLines(false);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Volver al mapa</span>
              </button>

              <div className="flex items-center gap-1.5">
                {onOpenFullList && (
                  <button
                    type="button"
                    onClick={() => onOpenFullList(connectionsResult)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors cursor-pointer tabular-nums"
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Listado ({connectionsResult.connections.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onSimulateRoute(structureToPlacePoint(connectionsResult.origin, 'origin'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EFF4FF] hover:bg-[#E1EAFF] text-[#1A4CE0] text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RouteIcon className="w-3.5 h-3.5" />
                  <span>Simulador</span>
                </button>
              </div>
            </div>

            <div className="bg-[#F8FAFC] border border-slate-200/90 rounded-xl p-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span
                  className="inline-flex items-center gap-1.5 font-semibold"
                  style={{
                    color: STRUCTURE_KIND_META[connectionsResult.origin.kind].textDark,
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: STRUCTURE_KIND_META[connectionsResult.origin.kind].color,
                    }}
                  />
                  <span>{connectionsResult.origin.kindLabel}</span>
                </span>
                {connectionsResult.origin.code && (
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    {connectionsResult.origin.code}
                  </span>
                )}
              </div>
              <h2 className="text-sm font-bold text-slate-900 leading-snug">
                {connectionsResult.origin.name}
              </h2>
              <p className="text-xs text-slate-500">{connectionsResult.summary}</p>
            </div>

            {(() => {
              const highlightedConn = connectionsResult.connections.find(
                (c) => c.id === highlightedConnectionId
              );
              const targetLabel = highlightedConn
                ? highlightedConn.toStructure.name
                : 'corredores internacionales conectados';
              return (
                <LiveNewsCheckCard
                  originLabel={connectionsResult.origin.name}
                  destinationLabel={targetLabel}
                  mode={highlightedConn?.mode || 'multimodal'}
                  resetKey={`${connectionsResult.origin.id}-${highlightedConn?.id || 'hub'}`}
                  compact
                />
              );
            })()}

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={drawerFilterText}
                    onChange={(e) => setDrawerFilterText(e.target.value)}
                    placeholder={`Filtrar ${connectionsResult.connections.length} conexiones (ej. Shanghai, CN, ULCV)...`}
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                  />
                  {drawerFilterText && (
                    <button
                      type="button"
                      onClick={() => setDrawerFilterText('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {connectionsResult.connections.length > 240 && !hasActiveDrawerFilters && (
                  <button
                    type="button"
                    onClick={() => setShowAllMapLines((v) => !v)}
                    title="Mostrar todas las líneas en el mapa"
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      showAllMapLines
                        ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-[#1A4CE0]/40'
                    }`}
                  >
                    {showAllMapLines
                      ? `Mapa: ${connectionsResult.connections.length}`
                      : `Ver ${connectionsResult.connections.length} en mapa`}
                  </button>
                )}
              </div>

              {/* Nivel de comercio + Capacidad TEU / Unidad + Carga Filters inside Drawer */}
              <div className="space-y-1.5">
                <select
                  value={connTradeFilter}
                  onChange={(e) => setConnTradeFilter(e.target.value as 'all' | TradeIntensity)}
                  aria-label="Filtrar por nivel de comercio entre rutas"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                >
                  {connTradeOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={connTeuFilter}
                    onChange={(e) => setConnTeuFilter(e.target.value)}
                    aria-label="Filtrar por capacidad TEU o unidad"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    {connCapacityOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={connCargoFilter}
                    onChange={(e) =>
                      setConnCargoFilter(e.target.value as 'all' | CargoCapabilityTag)
                    }
                    aria-label="Filtrar por tipo de carga"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    {connCargoOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
            {drawerConnections.length === 0 ? (
              <div className="text-center py-10 px-4 space-y-2">
                <Globe2 className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">
                  {drawerFilterText.trim()
                    ? 'Ninguna conexión coincide con tu filtro'
                    : 'Sin rutas directas detectadas desde este nodo'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {drawerFilterText.trim()
                    ? 'Prueba con otro destino, código o ciudad.'
                    : 'Prueba con un puerto comercial principal, aeropuerto internacional o terminal ferroviaria conectada.'}
                </p>
              </div>
            ) : (
              drawerConnections.map((conn) => {
                const isHighlighted = highlightedConnectionId === conn.id;
                const ModeIcon = getModeIcon(conn.mode);
                const modeColor = MODE_META[conn.mode].color;

                return (
                  <div
                    key={conn.id}
                    onClick={() =>
                      setHighlightedConnectionId(isHighlighted ? null : conn.id)
                    }
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setHighlightedConnectionId(isHighlighted ? null : conn.id);
                      }
                    }}
                    className={`rounded-xl border p-3 transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-[#F8FAFF] border-[#1A4CE0] ring-1 ring-[#1A4CE0]/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-white"
                          style={{ backgroundColor: modeColor }}
                        >
                          <ModeIcon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 leading-snug">
                              {conn.toStructure.name}
                            </span>
                            {conn.toStructure.code && (
                              <span className="font-mono text-[11px] font-semibold text-slate-500">
                                {conn.toStructure.code}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {conn.toStructure.address || conn.modeLabel}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-xs font-bold font-mono text-slate-900">
                          {conn.distanceKm.toLocaleString('es-ES')} km
                        </div>
                        <div className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatDurationHuman(conn.durationHours)}</span>
                        </div>
                      </div>
                    </div>

                    <p className="mt-2 text-[11px] text-slate-600 leading-snug">{conn.detail}</p>

                    {(() => {
                      const teuInfo = getConnectionTeuInfo(conn, connectionsResult.origin);
                      const destTeu = getStructureTeuInfo(conn.toStructure);
                      const tradeMeta = TRADE_INTENSITY_META[teuInfo.tradeIntensity];
                      return (
                        <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span
                              className="font-semibold"
                              style={{ color: tradeMeta.textColor }}
                            >
                              {tradeMeta.shortLabel}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="font-medium text-slate-700">
                              {teuInfo.capacityEquivalentLabel}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <CalendarClock className="w-3 h-3 text-slate-400" />
                              <span>{teuInfo.frequencyLabel}</span>
                            </span>
                            {typeof destTeu.annualTeuMillions === 'number' && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono font-medium text-[#1A4CE0] tabular-nums">
                                  ~{destTeu.annualTeuMillions.toLocaleString('es-ES')}M TEU/año
                                </span>
                              </>
                            )}
                            {teuInfo.cargoCapabilities.length > 0 && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="text-slate-600">
                                  {teuInfo.cargoCapabilities.slice(0, 3).join(' · ')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {conn.riskAlerts && conn.riskAlerts.length > 0 && (
                      <div className="mt-2">
                        <RiskAlertBadges alerts={conn.riskAlerts} compact />
                      </div>
                    )}

                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span
                        className="text-[11px] font-semibold"
                        style={{ color: MODE_META[conn.mode].textDark }}
                      >
                        {conn.modeLabel}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSimulateRoute(
                            structureToPlacePoint(connectionsResult.origin, 'origin'),
                            structureToPlacePoint(conn.toStructure, 'destination')
                          );
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-[#1A4CE0] text-white text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <span>Simular ruta completa</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Map Canvas */}
      <div
        ref={containerRef}
        className={`order-1 lg:order-2 relative flex-1 w-full min-h-[440px] lg:min-h-0 bg-[#E8ECF2] overflow-hidden ${preset.containerClass}`}
      >
        {!isApiLoaded && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#E8ECF2]/80 backdrop-blur-xs pointer-events-none">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm flex items-center gap-2.5 text-xs font-medium text-slate-700">
              <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />
              <span>Cargando mapa interactivo...</span>
            </div>
          </div>
        )}

        {/* WikiBarrio-style Floating Search Dock + Collapsible Inspector Filters */}
        <div className="absolute top-3 left-3 right-3 sm:right-auto sm:w-[540px] max-w-[calc(100%-1.5rem)] z-20 flex flex-col gap-2 pointer-events-none">
          <form
            onSubmit={handleSearchSubmit}
            className="bg-white rounded-xl border border-slate-200 p-1.5 shadow-md flex items-center gap-1.5 pointer-events-auto"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder="Buscar puerto, aeropuerto, estación o ciudad..."
                className="w-full pl-9 pr-7 py-1.5 rounded-lg bg-[#F4F6FA] text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1A4CE0]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    onSearchQueryChange('');
                    const geo = getMapBoundsPayload();
                    void onDiscoverStructures({
                      bounds: geo?.bounds,
                      center: geo?.center,
                      kind: kindFilter,
                      teuTier: capacityFilter,
                      cargoFilter,
                      query: '',
                      includeGooglePlaces: true,
                    });
                  }}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoadingStructures}
              className="px-3 py-1.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] disabled:bg-blue-400 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
            >
              {isLoadingStructures ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Buscar</span>
            </button>

            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              aria-label="Mostrar u ocultar filtros del mapa"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                filtersOpen || activeFiltersCount > 0
                  ? 'bg-[#EFF4FF] border-[#1A4CE0]/35 text-[#1A4CE0]'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filtros</span>
              {activeFiltersCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-[#1A4CE0] text-white text-[10px] font-bold font-mono tabular-nums">
                  {activeFiltersCount}
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${filtersOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </form>

          {/* Expandable Filters Panel */}
          {filtersOpen && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-lg p-3.5 space-y-3 pointer-events-auto">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#1A4CE0]" />
                  <span className="text-xs font-bold text-slate-900">
                    {inConnectionsMode
                      ? 'Filtros de rutas, comercio y capacidad'
                      : 'Filtros de infraestructuras y zona'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {activeFiltersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (inConnectionsMode) {
                          setConnTradeFilter('all');
                          setConnTeuFilter('all');
                          setConnCargoFilter('all');
                        } else {
                          handleKindChangeAjax('all');
                          onCargoFilterChange('all');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-[#1A4CE0] hover:bg-[#EFF4FF] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restablecer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFiltersOpen(false)}
                    aria-label="Cerrar filtros"
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {!inConnectionsMode ? (
                <>
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-slate-500">
                      Tipo de infraestructura
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'Todas', dot: '#1A4CE0' },
                          { id: 'port', label: 'Puertos', dot: STRUCTURE_KIND_META.port.color },
                          {
                            id: 'rail_terminal',
                            label: 'Terminales de tren',
                            dot: STRUCTURE_KIND_META.rail_terminal.color,
                          },
                          {
                            id: 'airport',
                            label: 'Aeropuertos',
                            dot: STRUCTURE_KIND_META.airport.color,
                          },
                          {
                            id: 'logistics_terminal',
                            label: 'Terminales logísticas',
                            dot: STRUCTURE_KIND_META.logistics_terminal.color,
                          },
                        ] as const
                      ).map((f) => {
                        const active = kindFilter === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => handleKindChangeAjax(f.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1A4CE0] text-white'
                                : 'bg-[#F4F6FA] text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: active ? '#FFFFFF' : f.dot }}
                            />
                            <span>{f.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-500">
                        Tráfico y volumen
                      </div>
                      <select
                        value={capacityFilter}
                        onChange={(e) => handleCapacityChangeAjax(e.target.value)}
                        aria-label="Filtrar por tráfico o volumen"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                      >
                        {dynamicMapCapacityOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-500">
                        Tipo de carga
                      </div>
                      <select
                        value={cargoFilter}
                        onChange={(e) =>
                          handleCargoChangeAjax(e.target.value as 'all' | CargoCapabilityTag)
                        }
                        aria-label="Filtrar por tipo de carga"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                      >
                        {dynamicMapCargoOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-slate-100">
                    <div className="text-xs font-medium text-slate-500">
                      Salto rápido por región
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {REGION_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleJumpRegion(preset)}
                          className="px-2.5 py-1 rounded-lg bg-[#F4F6FA] text-xs font-medium text-slate-700 hover:text-[#1A4CE0] hover:bg-[#EFF4FF] transition-colors cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-slate-500">
                      Nivel de comercio entre rutas
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {connTradeOptions.map((opt) => {
                        const active = connTradeFilter === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setConnTradeFilter(opt.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1A4CE0] text-white'
                                : 'bg-[#F4F6FA] text-slate-700 hover:bg-slate-200/70'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-500">
                        Capacidad (TEU / Unidad)
                      </div>
                      <select
                        value={connTeuFilter}
                        onChange={(e) => setConnTeuFilter(e.target.value)}
                        aria-label="Filtrar conexiones por capacidad"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                      >
                        {connCapacityOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-500">
                        Tipo de carga
                      </div>
                      <select
                        value={connCargoFilter}
                        onChange={(e) =>
                          setConnCargoFilter(e.target.value as 'all' | CargoCapabilityTag)
                        }
                        aria-label="Filtrar conexiones por tipo de carga"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                      >
                        {connCargoOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {connectionsResult && connectionsResult.connections.length > 240 && !hasActiveDrawerFilters && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                      <span className="text-slate-600">
                        Vista global equilibrada (160) o red completa
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAllMapLines((v) => !v)}
                        className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                          showAllMapLines
                            ? 'bg-[#1A4CE0] text-white'
                            : 'bg-[#F4F6FA] text-slate-800 hover:bg-slate-200/70'
                        }`}
                      >
                        {showAllMapLines
                          ? 'Volver a 160 equilibradas'
                          : `Dibujar todas (${connectionsResult.connections.length})`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Refresh / Search this area button when user pans the map */}
        {!inConnectionsMode && mapNeedsRefresh && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20">
            <button
              type="button"
              onClick={handleExploreThisArea}
              disabled={isLoadingStructures}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white border border-slate-200 shadow-md text-xs font-semibold text-slate-900 hover:text-[#1A4CE0] hover:border-[#1A4CE0]/40 transition-colors cursor-pointer"
            >
              {isLoadingStructures ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A4CE0]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#1A4CE0]" />
              )}
              <span>Buscar estructuras en esta zona</span>
            </button>
          </div>
        )}

        {/* Loading Connections Toast */}
        {isLoadingConnections && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 bg-slate-900 text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 text-xs font-medium">
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
            <span>Calculando rutas y conexiones reales...</span>
          </div>
        )}

        {/* Error toast */}
        {connectionsError && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2 rounded-lg shadow-md flex items-center gap-2 text-xs font-medium">
            <span>{connectionsError}</span>
            <button
              type="button"
              onClick={() => setConnectionsError(null)}
              className="p-0.5 hover:bg-rose-100 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Structures or Connections count bar (bottom-left) */}
        {!inConnectionsMode && !mapNeedsRefresh && (
          <div className="absolute bottom-4 left-4 z-10 bg-white border border-slate-200 rounded-lg px-3 py-1.5 shadow-sm text-xs text-slate-600 flex items-center gap-2">
            {isLoadingStructures ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A4CE0]" />
                <span>Cargando puntos logísticos...</span>
              </>
            ) : (
              <>
                <MapPin className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />
                <span className="tabular-nums">
                  <strong className="font-mono text-slate-900">{visibleStructures.length}</strong>{' '}
                  infraestructuras en pantalla · Selecciona un nodo para inspeccionar
                </span>
              </>
            )}
          </div>
        )}

        {inConnectionsMode && connectionsResult && (
          <div className="absolute bottom-4 left-4 z-10 bg-white border border-slate-200 rounded-lg px-3 py-1.5 shadow-sm text-xs text-slate-600 flex flex-wrap items-center gap-2 max-w-[92%]">
            <Network className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />
            {highlightedConnection ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <strong className="text-slate-900">
                  {connectionsResult.origin.code || connectionsResult.origin.name} →{' '}
                  {highlightedConnection.toStructure.code ||
                    highlightedConnection.toStructure.name}
                </strong>
                <span className="text-slate-300">·</span>
                <span className="font-mono font-semibold text-[#1A4CE0] tabular-nums">
                  ~{formatDurationHuman(highlightedConnection.durationHours)}
                </span>
                <span className="text-slate-500 font-mono tabular-nums">
                  ({Math.round(highlightedConnection.distanceKm).toLocaleString('es-ES')} km)
                </span>
              </span>
            ) : (
              <span className="tabular-nums">
                Trazando <strong className="font-mono text-slate-900">{mapConnectionsToDraw.length}</strong> de{' '}
                <strong className="font-mono text-slate-900">{connectionsResult.connections.length}</strong>{' '}
                conexiones
              </span>
            )}
            {connectionsResult.connections.length > mapConnectionsToDraw.length &&
              !hasActiveDrawerFilters && (
                <button
                  type="button"
                  onClick={() => setShowAllMapLines(true)}
                  className="px-2 py-0.5 rounded bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-[11px] font-medium transition-colors cursor-pointer"
                >
                  Mostrar todas ({connectionsResult.connections.length})
                </button>
              )}
          </div>
        )}

        {/* Right-side Map Controls */}
        <MapToolbarControls
          onFitBounds={() => setFitTrigger((v) => v + 1)}
          onLocateUser={handleLocateUserClick}
          onUserZoom={() => {
            if (!inConnectionsMode) setMapNeedsRefresh(true);
          }}
          isLocatingUser={isLocatingUser}
          hasUserLocation={Boolean(userLocation)}
          presetId={presetId}
          onSelectPreset={setPresetId}
        />

        {/* Google Map */}
        <GoogleMap
          key={`structures-map-${preset.colorScheme}-${preset.useRaster ? 'raster' : 'vector'}`}
          mapId="DEMO_MAP_ID"
          defaultCenter={userLocation ?? { lat: 40.2, lng: -3.5 }}
          defaultZoom={6}
          gestureHandling="greedy"
          disableDefaultUI={true}
          mapTypeId={preset.mapTypeId}
          colorScheme={preset.colorScheme === 'DARK' ? ColorScheme.DARK : ColorScheme.LIGHT}
          renderingType={preset.useRaster ? RenderingType.RASTER : undefined}
          internalUsageAttributionIds={ATTRIBUTION_IDS}
          onIdle={(ev) => {
            const z = ev.map.getZoom();
            if (typeof z === 'number') setCurrentZoom(z);
          }}
          onDragend={() => {
            if (!inConnectionsMode) setMapNeedsRefresh(true);
          }}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        >
          <ConnectionsPolylinesLayer
            containerRef={containerRef}
            originLocation={connectionsResult?.origin.location}
            connectionsToDraw={mapConnectionsToDraw}
            highlightedConnectionId={highlightedConnectionId}
            onSelectConnection={(id) =>
              setHighlightedConnectionId((prev) => (prev === id ? null : id))
            }
            fitTrigger={fitTrigger}
            targetViewport={targetViewport}
          />

          {/* Subtle User Location Pulse Dot */}
          {userLocation && !inConnectionsMode && (
            <AdvancedMarker
              position={userLocation}
              title="Tu ubicación aproximada"
              zIndex={5}
            >
              <div className="relative flex items-center justify-center pointer-events-none">
                <span className="w-6 h-6 rounded-full bg-[#1A4CE0]/20 animate-ping absolute" />
                <span className="w-3.5 h-3.5 rounded-full bg-[#1A4CE0] border-2 border-white shadow-md relative" />
              </div>
            </AdvancedMarker>
          )}

          {/* MODE A: Normal Exploration -> Show all discovered POI structures */}
          {!inConnectionsMode &&
            visibleStructures.map((s) => {
              const Icon = getKindIcon(s.kind);
              const meta = STRUCTURE_KIND_META[s.kind];
              const sTeu = getStructureTeuInfo(s);
              const isMega = sTeu.teuTier === 'mega';
              const isRegional = sTeu.teuTier === 'regional';
              const isSelected = selectedStructure?.id === s.id;
              const showLabel = isSelected || currentZoom >= 8;
              const shortTraffic = sTeu.teuLabel.split('·')[0].trim();

              return (
                <AdvancedMarker
                  key={s.id}
                  position={s.location}
                  title={`${s.name} · ${sTeu.teuLabel}`}
                  zIndex={isSelected ? 40 : isMega ? 20 : 10}
                  onClick={() => setSelectedStructure(s)}
                >
                  <div className="flex flex-col items-center cursor-pointer group">
                    {showLabel && (
                      <div
                        className={`mb-1 px-2 py-0.5 rounded-lg shadow-md text-[10px] font-semibold whitespace-nowrap max-w-[220px] truncate border transition-transform ${
                          isSelected
                            ? 'bg-slate-900 text-white border-slate-900 scale-105'
                            : 'bg-white/95 text-slate-900 border-slate-200'
                        }`}
                      >
                        {s.code ? `${s.code} · ` : ''}
                        {s.name}
                        <span
                          className={`ml-1 font-mono ${
                            isSelected ? 'text-blue-300' : 'text-[#1A4CE0]'
                          }`}
                        >
                          · {shortTraffic}
                        </span>
                      </div>
                    )}
                    <div
                      className={`${
                        isMega ? 'w-9 h-9' : isRegional ? 'w-7 h-7 opacity-95' : 'w-8 h-8'
                      } rounded-full border-2 border-white shadow-md flex items-center justify-center text-white transition-transform group-hover:scale-110 ${
                        isSelected
                          ? 'scale-115 ring-4 ring-[#1A4CE0]/25'
                          : isMega
                            ? 'ring-2 ring-amber-300/80'
                            : ''
                      }`}
                      style={{ backgroundColor: meta.color }}
                    >
                      <Icon className={isMega ? 'w-4.5 h-4.5' : isRegional ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                    </div>
                  </div>
                </AdvancedMarker>
              );
            })}

          {/* MODE B: Connections Active -> Show Origin Anchor + Connected Destination Pins */}
          {connectionsResult && (
            <>
              <AdvancedMarker
                position={connectionsResult.origin.location}
                title={connectionsResult.origin.name}
                zIndex={60}
              >
                <div className="flex flex-col items-center">
                  <div className="mb-1 px-2.5 py-1 rounded-xl bg-slate-900 text-white shadow-lg text-[11px] font-bold whitespace-nowrap max-w-[200px] truncate">
                    Origen: {connectionsResult.origin.code || connectionsResult.origin.name}
                  </div>
                  <div
                    className="w-10 h-10 rounded-full border-3 border-white shadow-xl flex items-center justify-center text-white ring-4 ring-[#1A4CE0]/30"
                    style={{
                      backgroundColor: STRUCTURE_KIND_META[connectionsResult.origin.kind].color,
                    }}
                  >
                    {React.createElement(getKindIcon(connectionsResult.origin.kind), {
                      className: 'w-5 h-5',
                    })}
                  </div>
                </div>
              </AdvancedMarker>

              {mapConnectionsToDraw.map((conn) => {
                const isHighlighted = highlightedConnectionId === conn.id;
                const DestIcon = getKindIcon(conn.toStructure.kind);
                const destColor = MODE_META[conn.mode].color;
                const connTeu = getConnectionTeuInfo(conn, connectionsResult.origin);
                const showLabelPill =
                  isHighlighted ||
                  mapConnectionsToDraw.length <= 70 ||
                  (mapConnectionsToDraw.length <= 200 && connTeu.teuTier === 'mega') ||
                  currentZoom >= 6;
                return (
                  <AdvancedMarker
                    key={conn.id}
                    position={conn.toStructure.location}
                    title={`${conn.toStructure.name} (${Math.round(conn.distanceKm).toLocaleString('es-ES')} km)`}
                    zIndex={isHighlighted ? 55 : connTeu.teuTier === 'mega' ? 32 : 20}
                    onClick={() =>
                      setHighlightedConnectionId(isHighlighted ? null : conn.id)
                    }
                  >
                    <div className="flex flex-col items-center cursor-pointer group">
                      {showLabelPill && (
                        <div
                          className={`mb-1 px-2 py-0.5 rounded-lg shadow-md text-[10px] font-semibold whitespace-nowrap border transition-all ${
                            isHighlighted
                              ? 'bg-[#1A4CE0] text-white border-[#1A4CE0] scale-105'
                              : 'bg-white/95 text-slate-900 border-slate-200'
                          }`}
                        >
                          {conn.toStructure.code || conn.toStructure.city || conn.toStructure.name}{' '}
                          <span className="font-mono opacity-85">
                            · {Math.round(conn.distanceKm).toLocaleString('es-ES')} km
                            {(isHighlighted || mapConnectionsToDraw.length <= 45) &&
                              ` · ~${formatDurationHuman(conn.durationHours)}`}
                          </span>
                        </div>
                      )}
                      <div
                        className={`${
                          mapConnectionsToDraw.length > 220 && !isHighlighted
                            ? 'w-4 h-4 border'
                            : 'w-7 h-7 border-2'
                        } rounded-full border-white shadow-md flex items-center justify-center text-white transition-transform group-hover:scale-125 ${
                          isHighlighted ? 'scale-115 ring-4 ring-white' : ''
                        }`}
                        style={{ backgroundColor: destColor }}
                      >
                        {(mapConnectionsToDraw.length <= 220 || isHighlighted) && (
                          <DestIcon className="w-3.5 h-3.5" />
                        )}
                      </div>
                    </div>
                  </AdvancedMarker>
                );
              })}

              {/* InfoWindow with Trade Volume, TEU/Equivalent, Frequency & Estimated Transit Time */}
              {highlightedConnection && (
                <InfoWindow
                  position={highlightedConnection.toStructure.location}
                  onCloseClick={() => setHighlightedConnectionId(null)}
                  maxWidth={360}
                >
                  {(() => {
                    const connTeu = getConnectionTeuInfo(
                      highlightedConnection,
                      connectionsResult.origin
                    );
                    const destTeu = getStructureTeuInfo(highlightedConnection.toStructure);
                    const modeMeta = MODE_META[highlightedConnection.mode];
                    const tradeMeta = TRADE_INTENSITY_META[connTeu.tradeIntensity];
                    return (
                      <div className="p-1.5 text-slate-900 font-sans space-y-2.5 min-w-[270px]">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className="inline-flex items-center gap-1.5 font-semibold"
                              style={{ color: modeMeta.textDark }}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: modeMeta.color }}
                              />
                              <span>{highlightedConnection.modeLabel}</span>
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className="font-semibold"
                              style={{ color: tradeMeta.textColor }}
                            >
                              {tradeMeta.shortLabel}
                            </span>
                          </div>
                          {highlightedConnection.toStructure.code && (
                            <span className="font-mono text-[11px] font-semibold text-slate-500">
                              {highlightedConnection.toStructure.code}
                            </span>
                          )}
                        </div>

                        <div>
                          <div className="text-[11px] font-medium text-slate-500">
                            {connectionsResult.origin.code || connectionsResult.origin.name} →
                          </div>
                          <h4 className="text-sm font-bold leading-snug text-slate-900">
                            {highlightedConnection.toStructure.name}
                          </h4>
                          {highlightedConnection.toStructure.address && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {highlightedConnection.toStructure.address}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-x-3 gap-y-2 bg-[#F8FAFC] border border-slate-200/80 rounded-lg p-2.5">
                          <div>
                            <div className="text-[11px] text-slate-500">
                              Tiempo enlace
                            </div>
                            <div className="text-xs font-bold font-mono text-[#1A4CE0] inline-flex items-center gap-1 mt-0.5 tabular-nums">
                              <Clock className="w-3 h-3" />
                              <span>~{formatDurationHuman(highlightedConnection.durationHours)}</span>
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              Distancia
                            </div>
                            <div className="text-xs font-bold font-mono text-slate-900 mt-0.5 tabular-nums">
                              {Math.round(highlightedConnection.distanceKm).toLocaleString('es-ES')}{' '}
                              km
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              Capacidad
                            </div>
                            <div className="text-[11px] font-semibold text-slate-900 mt-0.5 leading-tight">
                              {connTeu.capacityEquivalentLabel}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              Frecuencia
                            </div>
                            <div className="text-[11px] font-semibold text-slate-900 mt-0.5 leading-tight">
                              {connTeu.frequencyLabel}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-600 leading-snug">
                          {typeof destTeu.annualTeuMillions === 'number' && (
                            <span className="font-mono font-semibold text-[#1A4CE0] tabular-nums">
                              Destino ~{destTeu.annualTeuMillions.toLocaleString('es-ES')}M TEU/año
                            </span>
                          )}
                          {typeof destTeu.annualTeuMillions === 'number' &&
                            connTeu.cargoCapabilities.length > 0 && (
                              <span className="text-slate-300 mx-1.5">·</span>
                            )}
                          {connTeu.cargoCapabilities.length > 0 && (
                            <span>
                              {connTeu.cargoCapabilities
                                .slice(0, 4)
                                .map((tag) => CARGO_CAPABILITY_LABELS[tag] || tag)
                                .join(' · ')}
                            </span>
                          )}
                        </div>

                        <p className="text-[11px] text-slate-500 leading-snug">
                          {highlightedConnection.detail}
                        </p>

                        <button
                          type="button"
                          onClick={() =>
                            onSimulateRoute(
                              structureToPlacePoint(connectionsResult.origin, 'origin'),
                              structureToPlacePoint(highlightedConnection.toStructure, 'destination')
                            )
                          }
                          className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-[#1A4CE0] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <RouteIcon className="w-3.5 h-3.5" />
                          <span>Simular ruta completa</span>
                        </button>
                      </div>
                    );
                  })()}
                </InfoWindow>
              )}
            </>
          )}

          {/* InfoWindow when a structure is clicked in Exploration Mode */}
          {!inConnectionsMode && selectedStructure && (
            <InfoWindow
              position={selectedStructure.location}
              onCloseClick={() => setSelectedStructure(null)}
              maxWidth={330}
            >
              <div className="p-1.5 text-slate-900 font-sans space-y-2.5 min-w-[250px]">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className="inline-flex items-center gap-1.5 font-semibold"
                    style={{
                      color: STRUCTURE_KIND_META[selectedStructure.kind].textDark,
                    }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: STRUCTURE_KIND_META[selectedStructure.kind].color,
                      }}
                    />
                    <span>{selectedStructure.kindLabel}</span>
                  </span>
                  {selectedStructure.code && (
                    <span className="font-mono text-[11px] font-semibold text-slate-500">
                      {selectedStructure.code}
                    </span>
                  )}
                </div>

                <div>
                  <h4 className="text-sm font-bold leading-snug text-slate-900">
                    {selectedStructure.name}
                  </h4>
                  {selectedStructure.address && (
                    <p className="text-[11px] text-slate-500 mt-0.5">{selectedStructure.address}</p>
                  )}
                </div>

                {(() => {
                  const sTeu = getStructureTeuInfo(selectedStructure);
                  const trafficMeta = getTrafficLevelMeta(sTeu.teuTier);
                  const cargoNames = sTeu.cargoCapabilities
                    .map((tag) => CARGO_CAPABILITY_LABELS[tag] || tag)
                    .join(' · ');
                  return (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 divide-x divide-slate-200/80 rounded-lg bg-[#F8FAFC] border border-slate-200/80 p-2.5">
                        <div className="pr-2.5 min-w-0">
                          <div className="text-[11px] text-slate-500">Tráfico anual</div>
                          <div className="text-xs font-bold text-[#1A4CE0] font-mono tabular-nums mt-0.5">
                            {sTeu.teuLabel}
                          </div>
                        </div>
                        <div className="pl-2.5 min-w-0">
                          <div className="text-[11px] text-slate-500">Nivel</div>
                          <div
                            className="text-xs font-semibold mt-0.5 inline-flex items-center gap-1.5"
                            style={{ color: trafficMeta.textColor }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: trafficMeta.textColor }}
                            />
                            <span>{trafficMeta.shortLabel}</span>
                          </div>
                        </div>
                      </div>

                      {cargoNames && (
                        <p className="text-[11px] text-slate-600 leading-snug">
                          <span className="font-medium text-slate-700">Carga admitida:</span>{' '}
                          {cargoNames}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {selectedStructure.connectionsHint && (
                  <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">
                    {selectedStructure.connectionsHint}
                  </p>
                )}

                <div className="flex flex-col gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleLoadConnections(selectedStructure)}
                    className="w-full py-2 px-3 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Network className="w-3.5 h-3.5" />
                    <span>Ver conexiones desde aquí</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onSimulateRoute(structureToPlacePoint(selectedStructure, 'origin'))
                      }
                      className="flex-1 py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    >
                      <RouteIcon className="w-3 h-3" />
                      <span>Usar en simulador</span>
                    </button>

                    <a
                      href={buildGoogleMapsPlaceUrl(selectedStructure)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-1.5 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[#1A4CE0] text-xs font-medium inline-flex items-center gap-1"
                    >
                      <span>Maps</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </div>
    </div>
  );
};
