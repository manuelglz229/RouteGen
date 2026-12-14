import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Anchor,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Compass,
  Globe,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minus,
  PanelLeftOpen,
  PanelRightClose,
  Plane,
  Plus,
  Search,
  ShieldAlert,
  Ship,
  TrainFront,
  Truck,
  X,
  ExternalLink,
} from 'lucide-react';
import {
  MODE_META,
  type LegMode,
  type MajorChokepoint,
  type MajorTradeCorridor,
  type PlacePoint,
} from '../types/logistics';
import { useMapAppearance, type MapPresetId } from '../utils/mapStyleConfig';
import { MapConfigPopover } from './MapConfigPopover';

interface MajorCorridorsViewProps {
  onSimulateCorridor: (origin: PlacePoint, destination: PlacePoint) => void;
}

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

type ModeFilter = 'all' | LegMode | 'fluvial';
type CapacityFilter = 'all' | 'mega' | 'large' | 'feeder_barge' | 'rail_block' | 'road_ftl' | 'air_cargo';
type DeckSection = 'corridors' | 'chokepoints';

function inferCorridorCapacityTier(c: MajorTradeCorridor): Exclude<CapacityFilter, 'all'> {
  if (c.capacityTier) {
    if (c.capacityTier === 'mid') return 'large';
    return c.capacityTier;
  }
  if (c.id.startsWith('fluvial-')) return 'feeder_barge';
  if (c.mode === 'rail') return 'rail_block';
  if (c.mode === 'road') return 'road_ftl';
  if (c.mode === 'air') return 'air_cargo';
  const label = c.unitCapacityLabel.toLowerCase();
  if (label.includes('ulcv') || label.includes('24.000') || label.includes('18.000')) return 'mega';
  if (label.includes('feeder') || label.includes('short sea') || label.includes('barcaza') || label.includes('ro-pax')) {
    return 'feeder_barge';
  }
  return 'large';
}

function getModeIcon(mode: LegMode) {
  switch (mode) {
    case 'sea':
      return Ship;
    case 'rail':
      return TrainFront;
    case 'air':
      return Plane;
    case 'road':
      return Truck;
  }
}

function getRiskMeta(level: 'high' | 'medium' | 'nominal') {
  if (level === 'high') {
    return {
      Icon: ShieldAlert,
      text: 'Riesgo geopolítico / operativo alto',
      shortText: 'Punto geopolítico sensible',
      textClass: 'text-rose-700',
      bgClass: 'bg-rose-50 border-rose-200/90',
      pinClass: 'bg-rose-600 border-white text-white',
    };
  }
  if (level === 'medium') {
    return {
      Icon: AlertTriangle,
      text: 'Sensibilidad climática o congestión',
      shortText: 'Sujeto a cupos o desvíos',
      textClass: 'text-amber-800',
      bgClass: 'bg-amber-50 border-amber-200/90',
      pinClass: 'bg-amber-600 border-white text-white',
    };
  }
  return {
    Icon: CheckCircle2,
    text: 'Operación nominal estable',
    shortText: 'Flujo regular estable',
    textClass: 'text-emerald-700',
    bgClass: 'bg-emerald-50 border-emerald-200/90',
    pinClass: 'bg-slate-800 border-white text-white',
  };
}

const CorridorsPolylinesAndCamera: React.FC<{
  containerRef: React.RefObject<HTMLDivElement | null>;
  corridors: MajorTradeCorridor[];
  selectedCorridor: MajorTradeCorridor | null;
  selectedChokepoint: MajorChokepoint | null;
  onSelectCorridor: (corridorId: string, fromMap?: boolean) => void;
  worldResetTrigger: number;
}> = ({
  containerRef,
  corridors,
  selectedCorridor,
  selectedChokepoint,
  onSelectCorridor,
  worldResetTrigger,
}) => {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFrameKeyRef = useRef<string>('');
  const lastMapInstanceRef = useRef<google.maps.Map | null>(null);

  useEffect(() => {
    if (!map || !containerRef.current || typeof ResizeObserver === 'undefined') return;
    const el = containerRef.current;
    const obs = new ResizeObserver(() => {
      google.maps.event.trigger(map, 'resize');
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [map, containerRef]);

  useEffect(() => {
    if (!map) return;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const created: google.maps.Polyline[] = [];

    const drawCorridor = (corridor: MajorTradeCorridor, isSelected: boolean, isRelated: boolean) => {
      if (!corridor.pathCoordinates || corridor.pathCoordinates.length < 2) return;
      const color = MODE_META[corridor.mode].color;
      const isGeodesic = corridor.mode === 'air';
      const isDashed = corridor.mode === 'rail' || corridor.mode === 'air';

      if (isSelected || isRelated) {
        const casing = new google.maps.Polyline({
          path: corridor.pathCoordinates,
          geodesic: isGeodesic,
          strokeColor: '#FFFFFF',
          strokeOpacity: isSelected ? 0.94 : 0.72,
          strokeWeight: isSelected ? 9 : 6.5,
          zIndex: isSelected ? 26 : 16,
          clickable: false,
          map,
        });
        created.push(casing);
      }

      const dashIcon: google.maps.IconSequence | undefined = isDashed
        ? {
            icon: {
              path: 'M 0,-1 0,1',
              strokeColor: color,
              strokeOpacity: isSelected ? 0.98 : isRelated ? 0.85 : 0.62,
              scale: isSelected ? 3.5 : 2.6,
            },
            offset: '0',
            repeat: corridor.mode === 'air' ? '14px' : '10px',
          }
        : undefined;

      const line = new google.maps.Polyline({
        path: corridor.pathCoordinates,
        geodesic: isGeodesic,
        strokeColor: color,
        strokeOpacity: dashIcon ? 0 : isSelected ? 0.96 : isRelated ? 0.82 : 0.56,
        strokeWeight: isSelected ? 5.2 : isRelated ? 4 : 3.2,
        icons: dashIcon ? [dashIcon] : undefined,
        zIndex: isSelected ? 32 : isRelated ? 20 : 8,
        clickable: true,
        map,
      });

      line.addListener('click', () => {
        onSelectCorridor(corridor.id, true);
      });
      created.push(line);
    };

    for (const c of corridors) {
      if (selectedCorridor?.id === c.id) continue;
      const isRelated = Boolean(
        selectedChokepoint && selectedChokepoint.relatedCorridorIds.includes(c.id)
      );
      drawCorridor(c, false, isRelated);
    }

    if (selectedCorridor && corridors.some((c) => c.id === selectedCorridor.id)) {
      drawCorridor(selectedCorridor, true, false);
    }

    polylinesRef.current = created;
    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, corridors, selectedCorridor, selectedChokepoint, onSelectCorridor]);

  // Camera framing that triggers when selection changes, global reset triggers, or map remounts (e.g. Dark mode switch)
  useEffect(() => {
    if (!map) return;
    if (lastMapInstanceRef.current !== map) {
      lastMapInstanceRef.current = map;
      lastFrameKeyRef.current = '';
    }
    const frameKey = `${worldResetTrigger}|chk:${selectedChokepoint?.id || 'none'}|corr:${selectedCorridor?.id || 'none'}`;
    if (lastFrameKeyRef.current === frameKey) return;
    lastFrameKeyRef.current = frameKey;

    if (selectedChokepoint) {
      map.panTo(selectedChokepoint.location);
      map.setZoom(selectedChokepoint.recommendedZoom);
      return;
    }

    if (selectedCorridor && selectedCorridor.pathCoordinates.length >= 2) {
      const bounds = new google.maps.LatLngBounds();
      selectedCorridor.pathCoordinates.forEach((pt) => bounds.extend(pt));
      map.fitBounds(bounds, { top: 80, right: 68, bottom: 80, left: 60 });
      return;
    }

    map.setCenter({ lat: 24, lng: 10 });
    map.setZoom(2);
  }, [map, selectedCorridor, selectedChokepoint, worldResetTrigger]);

  return null;
};

const CorridorMapControls: React.FC<{
  presetId: MapPresetId;
  onSelectPreset: (id: MapPresetId) => void;
  onResetWorld: () => void;
}> = ({ presetId, onSelectPreset, onResetWorld }) => {
  const map = useMap();

  const changeZoom = (delta: number) => {
    if (!map) return;
    const z = map.getZoom() ?? 3;
    map.setZoom(Math.max(2, Math.min(18, z + delta)));
  };

  return (
    <div className="absolute right-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
        <button
          type="button"
          onClick={() => changeZoom(1)}
          aria-label="Acercar mapa"
          className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors border-b border-slate-100 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => changeZoom(-1)}
          aria-label="Alejar mapa"
          className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={onResetWorld}
        title="Vista mundial completa"
        aria-label="Vista mundial completa"
        className="w-9 h-9 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-center text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0] transition-colors cursor-pointer"
      >
        <Maximize2 className="w-4 h-4" />
      </button>

      <MapConfigPopover presetId={presetId} onSelectPreset={onSelectPreset} />
    </div>
  );
};

export const MajorCorridorsView: React.FC<MajorCorridorsViewProps> = ({ onSimulateCorridor }) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const corridorCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const chokepointCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const isApiLoaded = useApiIsLoaded();
  const apiStatus = useApiLoadingStatus();
  const { presetId, preset, setPresetId } = useMapAppearance();

  const [corridors, setCorridors] = useState<MajorTradeCorridor[]>([]);
  const [chokepoints, setChokepoints] = useState<MajorChokepoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [detailDrawerOpen, setDetailDrawerOpen] = useState<boolean>(false);
  const [sidebarQuery, setSidebarQuery] = useState<string>('');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [capacityFilter, setCapacityFilter] = useState<CapacityFilter>('all');
  const [deckSection, setDeckSection] = useState<DeckSection>('corridors');
  const [showChokepointPins, setShowChokepointPins] = useState<boolean>(true);
  const [selectedCorridorId, setSelectedCorridorId] = useState<string | null>('sea-asia-eu-suez');
  const [selectedChokepointId, setSelectedChokepointId] = useState<string | null>(null);
  const [worldResetTrigger, setWorldResetTrigger] = useState<number>(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch('/api/corridors/major')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setCorridors(Array.isArray(data?.corridors) ? data.corridors : []);
        setChokepoints(Array.isArray(data?.chokepoints) ? data.chokepoints : []);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'No se pudieron cargar las rutas principales.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const modeCounts = useMemo(() => {
    const counts: Record<ModeFilter, number> = {
      all: corridors.length,
      sea: 0,
      fluvial: 0,
      rail: 0,
      air: 0,
      road: 0,
    };
    for (const c of corridors) {
      if (c.id.startsWith('fluvial-')) {
        counts.fluvial = (counts.fluvial || 0) + 1;
      }
      counts[c.mode] = (counts[c.mode] || 0) + 1;
    }
    return counts;
  }, [corridors]);

  const mapCorridors = useMemo(() => {
    return corridors.filter((c) => {
      const modeOk =
        modeFilter === 'all'
          ? true
          : modeFilter === 'fluvial'
            ? c.id.startsWith('fluvial-')
            : c.mode === modeFilter && !c.id.startsWith('fluvial-');
      if (!modeOk) return false;
      if (capacityFilter === 'all') return true;
      return inferCorridorCapacityTier(c) === capacityFilter;
    });
  }, [corridors, modeFilter, capacityFilter]);

  const filteredCorridors = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    return mapCorridors.filter((c) => {
      if (!q) return true;
      return [
        c.name,
        c.shortName,
        c.code,
        c.regionLabel,
        c.origin.city,
        c.origin.country,
        c.destination.city,
        c.destination.country,
        c.didacticNote,
        ...c.keyCargoes,
        ...c.waypoints.map((w) => w.name),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [mapCorridors, sidebarQuery]);

  const filteredChokepoints = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return chokepoints;
    return chokepoints.filter((chk) =>
      [chk.name, chk.region, chk.kindLabel, chk.summary, chk.disruptionImpact, chk.globalShareLabel]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [chokepoints, sidebarQuery]);

  const selectedCorridor = useMemo(
    () => corridors.find((c) => c.id === selectedCorridorId) || null,
    [corridors, selectedCorridorId]
  );

  const selectedChokepoint = useMemo(
    () => chokepoints.find((c) => c.id === selectedChokepointId) || null,
    [chokepoints, selectedChokepointId]
  );

  const chokepointById = useMemo(
    () => new Map(chokepoints.map((chk) => [chk.id, chk])),
    [chokepoints]
  );

  const scrollCardIntoSidebar = useCallback((type: DeckSection, id: string) => {
    window.setTimeout(() => {
      const target =
        type === 'corridors' ? corridorCardRefs.current[id] : chokepointCardRefs.current[id];
      const container = listScrollRef.current;
      if (!target) return;
      if (container && container.scrollHeight > container.clientHeight) {
        const cRect = container.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const nextTop =
          container.scrollTop + (tRect.top - cRect.top) - container.clientHeight / 2 + tRect.height / 2;
        container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
      } else {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 75);
  }, []);

  const handleSelectCorridor = useCallback(
    (id: string, fromMap = false) => {
      setSelectedChokepointId(null);
      setSelectedCorridorId(id);
      if (fromMap) {
        setSidebarOpen(true);
        setDeckSection('corridors');
        setDetailDrawerOpen(false);
        setSidebarQuery('');
        scrollCardIntoSidebar('corridors', id);
      }
    },
    [scrollCardIntoSidebar]
  );

  const handleSelectChokepoint = useCallback(
    (id: string, fromMap = false) => {
      setSelectedChokepointId(id);
      if (fromMap) {
        setSidebarOpen(true);
        setDeckSection('chokepoints');
        setDetailDrawerOpen(false);
        setSidebarQuery('');
        scrollCardIntoSidebar('chokepoints', id);
      }
    },
    [scrollCardIntoSidebar]
  );

  const handleModeFilterChange = useCallback(
    (nextMode: ModeFilter) => {
      setModeFilter(nextMode);
      if (nextMode !== 'all' && selectedCorridor && selectedCorridor.mode !== nextMode) {
        const firstOfMode = corridors.find((c) => c.mode === nextMode);
        if (firstOfMode) {
          setSelectedChokepointId(null);
          setSelectedCorridorId(firstOfMode.id);
        }
      }
    },
    [corridors, selectedCorridor]
  );

  const handleSimulate = (c: MajorTradeCorridor) => {
    const orig: PlacePoint = {
      id: `corridor-orig-${c.id}`,
      name: c.origin.name,
      formattedAddress: `${c.origin.city}, ${c.origin.country}`,
      location: c.origin.location,
      placeSource: 'CORRIDOR_PRESET',
      hubKind: 'origin',
    };
    const dest: PlacePoint = {
      id: `corridor-dest-${c.id}`,
      name: c.destination.name,
      formattedAddress: `${c.destination.city}, ${c.destination.country}`,
      location: c.destination.location,
      placeSource: 'CORRIDOR_PRESET',
      hubKind: 'destination',
    };
    onSimulateCorridor(orig, dest);
  };

  return (
    <main className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden overflow-y-auto bg-[#F4F6FA]">
      {/* Interactive Global Map Stage */}
      <div
        ref={mapContainerRef}
        className={`order-1 lg:order-2 relative w-full min-w-0 flex-none h-[420px] sm:h-[500px] lg:flex-1 lg:h-full bg-[#E8ECF2] ${preset.containerClass}`}
      >
        {(!isApiLoaded || loading) && apiStatus !== APILoadingStatus.FAILED && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#E8ECF2]/80 backdrop-blur-xs pointer-events-none">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm flex items-center gap-2.5 text-xs font-medium text-slate-700">
              <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />
              <span>Cargando cartografía de corredores globales...</span>
            </div>
          </div>
        )}

        {/* Top-Left Floating Mode Filter Bar + Reopen Sidebar Chip + Chokepoints Toggle */}
        <div className="absolute top-3 left-3 right-14 sm:right-auto z-20 flex flex-wrap items-center gap-2 pointer-events-none">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 shadow-sm text-xs font-semibold text-slate-800 hover:text-[#1A4CE0] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-3.5 h-3.5 text-[#1A4CE0]" />
              <span>
                {deckSection === 'corridors'
                  ? `Ver rutas (${filteredCorridors.length})`
                  : `Ver estrechos (${filteredChokepoints.length})`}
              </span>
            </button>
          )}

          <div className="pointer-events-auto bg-white/95 backdrop-blur-md rounded-xl border border-slate-200/90 p-1 shadow-sm flex items-center gap-1 overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: 'Todos', Icon: Layers },
                { id: 'sea', label: 'Marítimo', Icon: Ship },
                { id: 'fluvial', label: 'Fluvial / Ríos', Icon: Compass },
                { id: 'rail', label: 'Ferrocarril', Icon: TrainFront },
                { id: 'air', label: 'Aéreo', Icon: Plane },
                { id: 'road', label: 'Carretera', Icon: Truck },
              ] as const
            ).map((item) => {
              const active = modeFilter === item.id;
              const Icon = item.Icon;
              const bgColor =
                item.id === 'all'
                  ? '#1A4CE0'
                  : item.id === 'fluvial'
                    ? '#0EA5E9'
                    : MODE_META[item.id as LegMode].color;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleModeFilterChange(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                  style={active ? { backgroundColor: bgColor } : undefined}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      active ? 'text-white/85' : 'text-slate-400'
                    }`}
                  >
                    {modeCounts[item.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowChokepointPins((v) => !v)}
            className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border shadow-sm text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              showChokepointPins
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Anchor className="w-3.5 h-3.5" />
            <span>Estrechos y canales ({chokepoints.length})</span>
          </button>
        </div>

        {/* Bottom Floating Legend / Active Selection Strip */}
        {(selectedChokepoint || selectedCorridor) && (
          <div className="absolute bottom-3 left-3 right-16 sm:right-auto z-20 pointer-events-none">
            <div className="pointer-events-auto inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-3.5 py-2 shadow-sm text-xs">
              {selectedChokepoint ? (
                <>
                  <span className="font-semibold text-slate-900">{selectedChokepoint.name}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-700">{selectedChokepoint.globalShareLabel}</span>
                  <button
                    type="button"
                    onClick={() => setPresetId(presetId === 'hybrid' ? 'clean_light' : 'hybrid')}
                    className="ml-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#1A4CE0] hover:underline cursor-pointer"
                  >
                    <Compass className="w-3 h-3" />
                    <span>{presetId === 'hybrid' ? 'Volver a mapa claro' : 'Ver satélite'}</span>
                  </button>
                </>
              ) : selectedCorridor ? (
                <>
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: MODE_META[selectedCorridor.mode].color }}
                  />
                  <span className="font-semibold text-slate-900">{selectedCorridor.shortName}</span>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono font-semibold text-slate-800 tabular-nums">
                    {selectedCorridor.distanceKm.toLocaleString('es-ES')} km
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-700">{selectedCorridor.typicalDurationLabel}</span>
                </>
              ) : null}
            </div>
          </div>
        )}

        <CorridorMapControls
          presetId={presetId}
          onSelectPreset={setPresetId}
          onResetWorld={() => {
            setSelectedChokepointId(null);
            setSelectedCorridorId(null);
            setDetailDrawerOpen(false);
            setWorldResetTrigger((n) => n + 1);
          }}
        />

        <GoogleMap
          key={`corridors-${preset.colorScheme}-${preset.useRaster ? 'raster' : 'vector'}`}
          mapId="DEMO_MAP_ID"
          defaultCenter={{ lat: 24, lng: 10 }}
          defaultZoom={2}
          gestureHandling="greedy"
          disableDefaultUI={true}
          mapTypeId={preset.mapTypeId}
          colorScheme={preset.colorScheme === 'DARK' ? ColorScheme.DARK : ColorScheme.LIGHT}
          renderingType={preset.useRaster ? RenderingType.RASTER : undefined}
          internalUsageAttributionIds={ATTRIBUTION_IDS}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        >
          <CorridorsPolylinesAndCamera
            containerRef={mapContainerRef}
            corridors={mapCorridors}
            selectedCorridor={selectedCorridor}
            selectedChokepoint={selectedChokepoint}
            onSelectCorridor={handleSelectCorridor}
            worldResetTrigger={worldResetTrigger}
          />

          {/* Selected Corridor Origin, Destination & Waypoint Pins */}
          {selectedCorridor && (
            <>
              <AdvancedMarker
                position={selectedCorridor.origin.location}
                title={`Origen: ${selectedCorridor.origin.name}`}
                zIndex={38}
                onClick={() => handleSelectCorridor(selectedCorridor.id, true)}
              >
                <div className="flex flex-col items-center cursor-pointer">
                  <div className="mb-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 shadow-md text-[10px] font-semibold text-slate-900 whitespace-nowrap">
                    <span className="text-[#1A4CE0] mr-1">Origen:</span>
                    {selectedCorridor.origin.city}
                  </div>
                  <span
                    className="w-4 h-4 rounded-full border-2 border-white shadow-md"
                    style={{ backgroundColor: MODE_META[selectedCorridor.mode].color }}
                  />
                </div>
              </AdvancedMarker>

              <AdvancedMarker
                position={selectedCorridor.destination.location}
                title={`Destino: ${selectedCorridor.destination.name}`}
                zIndex={38}
                onClick={() => handleSelectCorridor(selectedCorridor.id, true)}
              >
                <div className="flex flex-col items-center cursor-pointer">
                  <div className="mb-1 px-2 py-0.5 rounded-lg bg-slate-900 text-white shadow-md text-[10px] font-semibold whitespace-nowrap">
                    <span className="text-slate-300 mr-1">Destino:</span>
                    {selectedCorridor.destination.city}
                  </div>
                  <span className="w-4 h-4 rounded-xs bg-slate-900 border-2 border-white shadow-md" />
                </div>
              </AdvancedMarker>

              {selectedCorridor.waypoints
                .filter((wp) => !wp.chokepointId)
                .map((wp, idx) => (
                  <AdvancedMarker
                    key={`${selectedCorridor.id}-wp-${idx}`}
                    position={wp.location}
                    title={`${wp.name} · ${wp.role}`}
                    zIndex={30}
                  >
                    <div className="flex flex-col items-center">
                      <div className="mb-0.5 px-2 py-0.5 rounded-md bg-white/95 border border-slate-300 shadow-xs text-[10px] font-medium text-slate-800 whitespace-nowrap">
                        {wp.name}
                      </div>
                      <span
                        className="w-3 h-3 rounded-full border-2 border-white shadow-sm"
                        style={{ backgroundColor: MODE_META[selectedCorridor.mode].color }}
                      />
                    </div>
                  </AdvancedMarker>
                ))}
            </>
          )}

          {/* Global Strategic Chokepoints */}
          {showChokepointPins &&
            chokepoints.map((chk) => {
              const isSelectedChk = selectedChokepointId === chk.id;
              const isHighlightedByCorridor = Boolean(
                selectedCorridor && selectedCorridor.chokepointIds.includes(chk.id)
              );
              const risk = getRiskMeta(chk.riskLevel);
              const RiskIcon = risk.Icon;

              return (
                <AdvancedMarker
                  key={chk.id}
                  position={chk.location}
                  title={`${chk.name} · ${chk.globalShareLabel}`}
                  zIndex={isSelectedChk ? 55 : isHighlightedByCorridor ? 46 : 34}
                  onClick={() => handleSelectChokepoint(chk.id, true)}
                >
                  <div className="flex flex-col items-center cursor-pointer group">
                    <div
                      className={`mb-1 px-2 py-0.5 rounded-lg border shadow-md text-[10px] font-semibold whitespace-nowrap transition-transform flex items-center gap-1 ${
                        isSelectedChk
                          ? 'bg-slate-900 text-white border-slate-900 scale-105'
                          : isHighlightedByCorridor
                            ? 'bg-amber-500 text-white border-amber-600 scale-105'
                            : 'bg-white/95 text-slate-900 border-slate-300 group-hover:scale-105'
                      }`}
                    >
                      <RiskIcon className="w-3 h-3 shrink-0" />
                      <span>{chk.name}</span>
                    </div>
                    <span
                      className={`w-7 h-7 rounded-full border-2 shadow-md flex items-center justify-center transition-transform group-hover:scale-110 ${risk.pinClass}`}
                    >
                      <Anchor className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </AdvancedMarker>
              );
            })}

          {selectedChokepoint && (
            <InfoWindow
              position={selectedChokepoint.location}
              onCloseClick={() => setSelectedChokepointId(null)}
              maxWidth={320}
            >
              <div className="p-1.5 text-slate-900 font-sans space-y-2">
                <div className="text-[11px] font-semibold text-[#1A4CE0]">
                  {selectedChokepoint.kindLabel} · {selectedChokepoint.region}
                </div>
                <h4 className="text-sm font-bold leading-snug text-slate-900">{selectedChokepoint.name}</h4>
                <div className="grid grid-cols-2 gap-1.5 bg-[#F8FAFC] border border-slate-200/80 rounded-lg p-2 text-[11px]">
                  <div>
                    <div className="text-[10px] text-slate-500">Cuota mundial</div>
                    <div className="font-semibold text-slate-900 font-mono tabular-nums">{selectedChokepoint.globalShareLabel}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Tráfico diario</div>
                    <div className="font-semibold text-slate-900 font-mono tabular-nums">{selectedChokepoint.dailyTrafficLabel}</div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {selectedChokepoint.summary}
                </p>
                <div className="pt-1 border-t border-slate-100 text-[11px] text-rose-700 font-medium leading-snug">
                  Impacto si se bloquea: {selectedChokepoint.disruptionImpact}
                </div>
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </div>

      {/* Left Sidebar Drawer (Mirrors Estructuras Logísticas & Simulador clean list <-> detail drawer UX) */}
      {sidebarOpen && (
        <aside className="order-2 lg:order-1 w-full lg:w-[410px] xl:w-[440px] lg:h-full shrink-0 border-t lg:border-t-0 lg:border-r border-slate-200/80 bg-white flex flex-col lg:overflow-hidden z-20">
          {detailDrawerOpen && (selectedCorridor || selectedChokepoint) ? (
            /* Focused Didactic Detail View */
            <>
              <div className="p-4 border-b border-slate-100 bg-white flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDetailDrawerOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A4CE0] hover:text-[#153DB8] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>
                    Volver al listado (
                    {deckSection === 'corridors'
                      ? `${filteredCorridors.length} rutas`
                      : `${filteredChokepoints.length} puntos`}
                    )
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Ocultar panel lateral"
                  title="Ocultar panel lateral"
                  className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <PanelRightClose className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {selectedChokepoint ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#1A4CE0]">
                        {selectedChokepoint.kindLabel} · {selectedChokepoint.region}
                      </div>
                      <h2 className="text-base font-bold text-slate-900 leading-snug">
                        {selectedChokepoint.name}
                      </h2>
                      <div className="text-xs font-semibold text-slate-700 tabular-nums">
                        {selectedChokepoint.globalShareLabel} · {selectedChokepoint.dailyTrafficLabel}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-3 text-xs space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Límite técnico / calado o ancho de vía
                      </div>
                      <div className="font-semibold text-slate-900">
                        {selectedChokepoint.maxVesselOrGaugeLabel}
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {selectedChokepoint.summary}
                    </p>

                    <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-rose-800">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>¿Qué ocurre si se bloquea o congestiona?</span>
                      </div>
                      <p className="leading-relaxed text-rose-800/95">
                        {selectedChokepoint.disruptionImpact}
                      </p>
                    </div>

                    {selectedChokepoint.newsLinks && selectedChokepoint.newsLinks.length > 0 && (
                      <div className="space-y-2 pt-2">
                        <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5 text-[#1A4CE0]" />
                          <span>Noticias e inteligencia operativa en directo</span>
                        </div>
                        <div className="space-y-1.5">
                          {selectedChokepoint.newsLinks.map((news, idx) => (
                            <a
                              key={idx}
                              href={news.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block p-3 rounded-lg border border-slate-200 bg-[#F8FAFF] hover:border-[#1A4CE0] hover:bg-[#EEF4FF] transition-colors group"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="text-xs font-semibold text-slate-900 group-hover:text-[#1A4CE0] transition-colors leading-snug">
                                  {news.title}
                                </div>
                                <ExternalLink className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0 mt-0.5" />
                              </div>
                              <div className="flex items-center gap-2 mt-1.5 text-[10px] text-slate-500">
                                <span className="font-semibold text-slate-700">{news.source}</span>
                                <span>·</span>
                                <span>{news.date}</span>
                              </div>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setPresetId(presetId === 'hybrid' ? 'clean_light' : 'hybrid')}
                      className="w-full py-2 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Compass className="w-4 h-4 text-[#1A4CE0]" />
                      <span>
                        {presetId === 'hybrid'
                          ? 'Volver a mapa claro logístico'
                          : 'Inspeccionar este paso en satélite híbrido'}
                      </span>
                    </button>

                    {selectedChokepoint.relatedCorridorIds.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <div className="text-xs font-semibold text-slate-600">
                          Corredores vinculados a este paso
                        </div>
                        <div className="space-y-1.5">
                          {selectedChokepoint.relatedCorridorIds.map((cid) => {
                            const corr = corridors.find((x) => x.id === cid);
                            if (!corr) return null;
                            const Icon = getModeIcon(corr.mode);
                            return (
                              <button
                                key={cid}
                                type="button"
                                onClick={() => {
                                  setDeckSection('corridors');
                                  setModeFilter('all');
                                  handleSelectCorridor(corr.id);
                                }}
                                className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:border-[#1A4CE0] hover:bg-[#F8FAFF] flex items-center justify-between gap-2 transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-6 h-6 rounded-md flex items-center justify-center text-white shrink-0"
                                    style={{ backgroundColor: MODE_META[corr.mode].color }}
                                  >
                                    <Icon className="w-3.5 h-3.5" />
                                  </span>
                                  <span className="text-xs font-semibold text-slate-800 truncate">
                                    {corr.shortName}
                                  </span>
                                </div>
                                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                ) : selectedCorridor ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[#1A4CE0]">
                          {MODE_META[selectedCorridor.mode].label} · {selectedCorridor.regionLabel}
                        </div>
                        <h2 className="text-base font-bold text-slate-900 leading-snug mt-0.5">
                          {selectedCorridor.name}
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] font-medium text-slate-500 shrink-0">
                        {selectedCorridor.code}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-2.5">
                        <div className="text-[10px] font-medium text-slate-500">Distancia</div>
                        <div className="text-xs font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                          {selectedCorridor.distanceKm.toLocaleString('es-ES')} km
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-2.5">
                        <div className="text-[10px] font-medium text-slate-500">Tránsito</div>
                        <div className="text-xs font-bold text-slate-900 mt-0.5">
                          {selectedCorridor.typicalDurationLabel}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-2.5">
                        <div className="text-[10px] font-medium text-slate-500">Capacidad</div>
                        <div className="text-[11px] font-semibold text-slate-900 mt-0.5 leading-tight">
                          {selectedCorridor.unitCapacityLabel}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600 space-y-2 leading-relaxed">
                      <p>
                        <strong className="text-slate-900">Peso comercial:</strong>{' '}
                        {selectedCorridor.tradeShareLabel}.
                      </p>
                      <p>
                        <strong className="text-slate-900">Frecuencia típica:</strong>{' '}
                        {selectedCorridor.frequencyLabel}.
                      </p>
                      <p>
                        <strong className="text-slate-900">Cargas clave:</strong>{' '}
                        {selectedCorridor.keyCargoes.join(' · ')}.
                      </p>
                      <p>
                        <strong className="text-slate-900">Clave didáctica:</strong>{' '}
                        {selectedCorridor.didacticNote}
                      </p>
                    </div>

                    {(() => {
                      const risk = getRiskMeta(selectedCorridor.riskLevel);
                      const RiskIcon = risk.Icon;
                      return (
                        <div
                          className={`rounded-xl border p-3 flex items-start gap-2.5 text-xs leading-snug ${risk.bgClass}`}
                        >
                          <RiskIcon className={`w-4 h-4 shrink-0 mt-0.5 ${risk.textClass}`} />
                          <div>
                            <span className={`font-semibold ${risk.textClass}`}>{risk.text}: </span>
                            <span className="text-slate-700">{selectedCorridor.riskSummary}</span>
                          </div>
                        </div>
                      );
                    })()}

                    {selectedCorridor.waypoints.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-slate-600">
                          Pasos estratégicos y escalas (pulsa para enfocar)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedCorridor.waypoints.map((wp, idx) => {
                            const linkedChk = wp.chokepointId
                              ? chokepointById.get(wp.chokepointId)
                              : undefined;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  if (linkedChk) {
                                    handleSelectChokepoint(linkedChk.id);
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  linkedChk
                                    ? 'bg-white border-amber-300 text-slate-900 hover:border-[#1A4CE0] hover:text-[#1A4CE0] cursor-pointer'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 cursor-default'
                                }`}
                              >
                                <MapPin className="w-3 h-3 text-[#EA580C] shrink-0" />
                                <span>{wp.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                ) : null}
              </div>

              {selectedCorridor && !selectedChokepoint && (
                <div className="p-3.5 border-t border-slate-100 bg-white shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSimulate(selectedCorridor)}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <span>
                      Simular en comparador ({selectedCorridor.origin.city} →{' '}
                      {selectedCorridor.destination.city})
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          ) : (
            /* Clean Scrollable List Drawer (No tall top card pushing list down!) */
            <>
              <div className="p-4 border-b border-slate-100 space-y-3 shrink-0 bg-white">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h1 className="text-sm font-bold text-slate-900 tracking-tight">
                      Rutas Principales y Puntos Críticos
                    </h1>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Grandes arterias mundiales, estrechos y canales estratégicos
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChokepointId(null);
                        setSelectedCorridorId(null);
                        setWorldResetTrigger((n) => n + 1);
                      }}
                      title="Ver mapa mundial completo"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-slate-200/70 text-[11px] font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-[#1A4CE0]" />
                      <span>Global</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(false)}
                      aria-label="Ocultar panel lateral"
                      title="Ocultar panel lateral"
                      className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <PanelRightClose className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Section Switcher */}
                <div className="grid grid-cols-2 gap-1 bg-[#F3F5F8] p-1 rounded-lg text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setDeckSection('corridors');
                      setSelectedChokepointId(null);
                    }}
                    className={`py-1.5 px-2.5 rounded-md transition-all whitespace-nowrap cursor-pointer ${
                      deckSection === 'corridors'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Corredores ({filteredCorridors.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeckSection('chokepoints')}
                    className={`py-1.5 px-2.5 rounded-md transition-all whitespace-nowrap cursor-pointer ${
                      deckSection === 'chokepoints'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Estrechos y canales ({filteredChokepoints.length})
                  </button>
                </div>

                {/* Search Input matching Estructuras Logísticas */}
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={sidebarQuery}
                    onChange={(e) => setSidebarQuery(e.target.value)}
                    placeholder={
                      deckSection === 'corridors'
                        ? 'Buscar ruta, ciudad, región o carga...'
                        : 'Buscar estrecho, canal o frontera...'
                    }
                    className="w-full h-9 pl-9 pr-8 rounded-lg bg-[#F3F5F8] border border-slate-200/80 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
                  />
                  {sidebarQuery && (
                    <button
                      type="button"
                      onClick={() => setSidebarQuery('')}
                      aria-label="Limpiar búsqueda"
                      className="absolute right-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Quick Mode Chips + Capacity TEU Filter inside Sidebar */}
                {deckSection === 'corridors' && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                      {(
                        [
                          { id: 'all', label: 'Todos' },
                          { id: 'sea', label: 'Mar' },
                          { id: 'fluvial', label: 'Ríos' },
                          { id: 'rail', label: 'Tren' },
                          { id: 'road', label: 'Carretera' },
                          { id: 'air', label: 'Aéreo' },
                        ] as const
                      ).map((m) => {
                        const active = modeFilter === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleModeFilterChange(m.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1A4CE0] text-white'
                                : 'bg-[#F3F5F8] text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {m.label} ({modeCounts[m.id]})
                          </button>
                        );
                      })}
                    </div>

                    <select
                      aria-label="Filtrar por capacidad TEU o equivalente"
                      value={capacityFilter}
                      onChange={(e) => setCapacityFilter(e.target.value as CapacityFilter)}
                      className="w-full h-8 px-2.5 rounded-lg bg-[#F3F5F8] border border-slate-200/80 text-[11px] font-semibold text-slate-700 focus:outline-none focus:bg-white focus:border-[#1A4CE0] cursor-pointer"
                    >
                      <option value="all">Capacidad TEU / Equivalente: Todas las escalas</option>
                      <option value="mega">Megabuques ULCV (18.000 – 24.000+ TEU)</option>
                      <option value="large">Panamax / Post-Panamax (4.000 – 15.000 TEU)</option>
                      <option value="feeder_barge">Short Sea Feeder y Barcazas Fluviales (150 – 3.500 TEU)</option>
                      <option value="rail_block">Tren Bloque Intermodal (70 – 100+ TEU / convóy)</option>
                      <option value="road_ftl">Carretera FTL / Mega-Tráiler (2 TEU / 24-40 t)</option>
                      <option value="air_cargo">Carguero Aéreo Widebody (ULD / 80-130 t)</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Scrollable Items List */}
              <div ref={listScrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                {error && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    {error}
                  </div>
                )}

                {deckSection === 'corridors' && (
                  <>
                    {filteredCorridors.length === 0 ? (
                      <div className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] text-center space-y-2">
                        <p className="text-xs text-slate-600">
                          No hay corredores que coincidan con ese filtro o búsqueda.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setSidebarQuery('');
                            setModeFilter('all');
                            setCapacityFilter('all');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#1A4CE0] hover:bg-slate-50 cursor-pointer"
                        >
                          Restablecer filtros
                        </button>
                      </div>
                    ) : (
                      filteredCorridors.map((c) => {
                        const isSelected = selectedCorridor?.id === c.id && !selectedChokepoint;
                        const Icon = getModeIcon(c.mode);
                        const modeColor = MODE_META[c.mode].color;
                        const risk = getRiskMeta(c.riskLevel);
                        const RiskIcon = risk.Icon;

                        return (
                          <div
                            key={c.id}
                            ref={(el) => {
                              corridorCardRefs.current[c.id] = el;
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleSelectCorridor(c.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectCorridor(c.id);
                              }
                            }}
                            className={`p-3.5 rounded-xl border transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-[#1A4CE0] bg-[#F8FAFF] ring-1 ring-[#1A4CE0]/20'
                                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <span
                                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-white"
                                  style={{ backgroundColor: modeColor }}
                                >
                                  <Icon className="w-4 h-4" />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-slate-900 leading-snug">
                                    {c.shortName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {c.origin.city} → {c.destination.city} · {c.regionLabel}
                                  </div>
                                </div>
                              </div>

                              <div className="text-right shrink-0 tabular-nums">
                                <div className="text-xs font-bold font-mono text-slate-900">
                                  {c.distanceKm.toLocaleString('es-ES')} km
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {c.typicalDurationLabel}
                                </div>
                              </div>
                            </div>

                            <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                              <span className={`inline-flex items-center gap-1 font-medium ${risk.textClass}`}>
                                <RiskIcon className="w-3 h-3 shrink-0" />
                                <span>{risk.shortText}</span>
                              </span>
                              <span className="text-slate-500 truncate">
                                {c.chokepointIds.length > 0
                                  ? `${c.chokepointIds.length} estrecho/paso`
                                  : c.unitCapacityLabel}
                              </span>
                            </div>

                            {isSelected && (
                              <div className="mt-2.5 pt-2.5 border-t border-blue-100/80 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDetailDrawerOpen(true);
                                  }}
                                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                >
                                  <span>Ver ficha didáctica</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSimulate(c);
                                  }}
                                  className="py-1.5 px-2.5 rounded-lg bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 hover:text-[#1A4CE0] text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
                                >
                                  Simular
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </>
                )}

                {deckSection === 'chokepoints' && (
                  <>
                    {filteredChokepoints.length === 0 ? (
                      <div className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] text-center space-y-2">
                        <p className="text-xs text-slate-600">
                          No hay pasos estratégicos que coincidan con «{sidebarQuery}».
                        </p>
                        <button
                          type="button"
                          onClick={() => setSidebarQuery('')}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-[#1A4CE0] hover:bg-slate-50 cursor-pointer"
                        >
                          Limpiar búsqueda
                        </button>
                      </div>
                    ) : (
                      filteredChokepoints.map((chk) => {
                        const isSelected = selectedChokepointId === chk.id;
                        const risk = getRiskMeta(chk.riskLevel);
                        const RiskIcon = risk.Icon;

                        return (
                          <div
                            key={chk.id}
                            ref={(el) => {
                              chokepointCardRefs.current[chk.id] = el;
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleSelectChokepoint(chk.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectChokepoint(chk.id);
                              }
                            }}
                            className={`p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                              isSelected
                                ? 'border-[#1A4CE0] bg-[#F8FAFF] ring-1 ring-[#1A4CE0]/20'
                                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-[11px] font-medium text-slate-500">
                                  {chk.kindLabel} · {chk.region}
                                </div>
                                <h3 className="text-xs font-bold text-slate-900 mt-0.5">
                                  {chk.name}
                                </h3>
                              </div>
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${risk.textClass}`}
                              >
                                <RiskIcon className="w-3.5 h-3.5" />
                                <span>{chk.riskLabel}</span>
                              </span>
                            </div>

                            <div className="text-[11px] text-slate-700 tabular-nums">
                              <strong>{chk.globalShareLabel}</strong> · {chk.dailyTrafficLabel}
                            </div>

                            {isSelected && (
                              <div className="pt-2 mt-1 border-t border-blue-100/80 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDetailDrawerOpen(true);
                                  }}
                                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                >
                                  <span>Ver ficha e impacto</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPresetId(presetId === 'hybrid' ? 'clean_light' : 'hybrid');
                                  }}
                                  className="py-1.5 px-2.5 rounded-lg bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 hover:text-[#1A4CE0] text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
                                >
                                  {presetId === 'hybrid' ? 'Mapa claro' : 'Satélite'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      )}
    </main>
  );
};
