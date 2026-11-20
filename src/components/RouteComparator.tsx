import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Boxes,
  CarFront,
  ChevronDown,
  ChevronRight,
  Clock,
  Container,
  Droplets,
  ExternalLink,
  Layers,
  Leaf,
  MapPin,
  Maximize2,
  Mountain,
  Navigation,
  Package,
  PanelRightClose,
  Plane,
  Repeat,
  Route as RouteIcon,
  Scale,
  Ship,
  TrainFront,
  Truck,
  X,
} from 'lucide-react';
import {
  MODE_META,
  type DataProvenance,
  type PlacePoint,
  type RouteAlternative,
  type TransportMode,
} from '../types/logistics';
import {
  INCOTERM_BREAKDOWNS,
  RA2_INCOTERMS,
  type Ra2IncotermCode,
} from '../data/ra2Cases';
import {
  analyzeRouteIncoterm,
  evaluateSimulatorIncotermEligibility,
  type SimulatorIncotermEligibilitySummary,
} from '../utils/incotermRouteOverlay';
import { LiveNewsCheckCard, RiskAlertBadges, RiskAlertList } from './RouteRiskAndNewsPanel';
import { saveRouteFavorite } from '../utils/freightAuth';

interface RouteComparatorProps {
  origin?: PlacePoint | null;
  destination?: PlacePoint | null;
  cargo?: any;
  alternatives: RouteAlternative[];
  focusMode?: TransportMode | 'all';
  onFocusModeChange?: (mode: TransportMode | 'all') => void;
  selectedRouteId: string | null;
  highlightedLegId: string | null;
  mapRouteSelectNonce?: number;
  onSelectRoute: (routeId: string) => void;
  onHighlightLeg: (legId: string | null) => void;
  onSelectTransferStop?: (routeId: string, legId: string) => void;
  selectedIncoterm?: Ra2IncotermCode | null;
  onSelectIncoterm?: (code: Ra2IncotermCode | null) => void;
  incotermEligibility?: SimulatorIncotermEligibilitySummary;
  incotermNotice?: string | null;
  isCalculating: boolean;
  onCloseDrawer?: () => void;
  onEditRoute?: () => void;
  onOpenDossier?: (route: RouteAlternative) => void;
}

type SortKey = 'default' | 'fastest' | 'greenest';
type CapacityFilterKey =
  | 'all'
  | 'FCL'
  | 'LCL'
  | 'FTL'
  | 'LTL'
  | 'DRY_BULK'
  | 'LIQUID_BULK'
  | 'BREAKBULK'
  | 'RORO'
  | 'high_teu';

function formatLoadBadge(loadType?: string): string {
  if (!loadType) return 'Estándar';
  if (loadType === 'AIR_EXPRESS') return 'AIR EXPRESS';
  if (loadType === 'DRY_BULK') return 'GRANEL SÓLIDO';
  if (loadType === 'LIQUID_BULK') return 'GRANEL LÍQUIDO';
  if (loadType === 'BREAKBULK') return 'BREAKBULK';
  if (loadType === 'RORO') return 'RO-RO';
  return loadType;
}

interface ComparatorTransferStop {
  index: number;
  legId: string;
  name: string;
  prefix: string;
  stopKind?: PlacePoint['stopKind'];
  stopBadge?: string;
  fromModeLabel: string;
  toModeLabel: string;
}

function getComparatorTransferStops(alt: RouteAlternative): ComparatorTransferStop[] {
  if (!alt.legs || alt.legs.length <= 1) return [];
  const stops: ComparatorTransferStop[] = [];
  for (let i = 0; i < alt.legs.length - 1; i++) {
    const incoming = alt.legs[i];
    const outgoing = alt.legs[i + 1];
    const pt = incoming.to;
    const prev = stops[stops.length - 1];
    if (prev && prev.name === pt.name) continue;
    const idx = stops.length + 1;
    const isRest = pt.stopKind === 'rest_stop';
    stops.push({
      index: idx,
      legId: incoming.id,
      name: pt.name,
      prefix: isRest ? `P${idx}` : `T${idx}`,
      stopKind: pt.stopKind,
      stopBadge: pt.stopBadge,
      fromModeLabel: MODE_META[incoming.mode].shortLabel,
      toModeLabel: MODE_META[outgoing.mode].shortLabel,
    });
  }
  return stops;
}

export function formatDurationHuman(hours: number): string {
  if (!hours || hours <= 0) return '0 h';
  if (hours < 24) {
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return m > 0 ? `${h} h ${m} min` : `${h} h`;
  }
  const days = Math.floor(hours / 24);
  const remH = Math.round(hours - days * 24);
  return remH > 0 ? `${days} d ${remH} h` : `${days} d`;
}

export function formatProvenanceLabel(p: DataProvenance): string {
  if (p === 'REAL_API') return 'API Real';
  if (p === 'ESTIMATED_MODEL') return 'Mixto / Estimado';
  return 'Corredor simulado';
}

function getModeIcon(mode: TransportMode) {
  switch (mode) {
    case 'road':
      return Truck;
    case 'rail':
      return TrainFront;
    case 'sea':
      return Ship;
    case 'air':
      return Plane;
    case 'multimodal':
      return Layers;
  }
}

function buildGoogleMapsDirectionsUrl(
  origin: PlacePoint | null | undefined,
  destination: PlacePoint | null | undefined
): string | null {
  if (!origin || !destination) return null;
  const o = `${origin.location.lat},${origin.location.lng}`;
  const d = `${destination.location.lat},${destination.location.lng}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}&travelmode=driving`;
}

export const RouteComparator: React.FC<RouteComparatorProps> = ({
  origin,
  destination,
  cargo,
  alternatives,
  focusMode = 'all',
  onFocusModeChange,
  selectedRouteId,
  highlightedLegId,
  mapRouteSelectNonce,
  onSelectRoute,
  onHighlightLeg,
  onSelectTransferStop,
  selectedIncoterm = null,
  onSelectIncoterm,
  incotermEligibility,
  incotermNotice,
  isCalculating,
  onCloseDrawer,
  onEditRoute,
  onOpenDossier,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [capacityFilter, setCapacityFilter] = useState<CapacityFilterKey>('all');
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [expandedStepsLegId, setExpandedStepsLegId] = useState<string | null>(null);
  const [openStopsDropdownIds, setOpenStopsDropdownIds] = useState<Record<string, boolean>>({});
  const [detailStopsOpen, setDetailStopsOpen] = useState<boolean>(false);
  const [mapScrolledRouteId, setMapScrolledRouteId] = useState<string | null>(null);
  const [savedRouteId, setSavedRouteId] = useState<string | null>(null);
  const [otherFilterOpen, setOtherFilterOpen] = useState<boolean>(false);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const otherFilterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!otherFilterOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (otherFilterRef.current && !otherFilterRef.current.contains(e.target as Node)) {
        setOtherFilterOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [otherFilterOpen]);

  const allFeasibleCount = alternatives.filter((a) => a.feasible).length;
  const feasibleList = alternatives.filter(
    (a) => a.feasible && (focusMode === 'all' || a.mode === focusMode)
  );
  const infeasibleList = alternatives.filter(
    (a) => !a.feasible && (focusMode === 'all' || a.mode === focusMode)
  );

  const filteredFeasible = feasibleList.filter((alt) => {
    if (capacityFilter === 'all') return true;
    if (capacityFilter === 'high_teu') {
      return alt.vesselTeuBand === 'ulcv' || alt.vesselTeuBand === 'panamax';
    }
    return (
      alt.effectiveLoadType === capacityFilter ||
      (alt.cargoCapabilities || []).includes(capacityFilter)
    );
  });

  const sortedFeasible = [...filteredFeasible].sort((a, b) => {
    if (sortBy === 'fastest') return a.totalDurationHours - b.totalDurationHours;
    if (sortBy === 'greenest') return a.co2Kg - b.co2Kg;
    return 0;
  });

  const selectedRoute =
    feasibleList.find((a) => a.id === selectedRouteId) ||
    sortedFeasible[0] ||
    feasibleList[0] ||
    null;

  // Automatically expand first leg with Google steps when details are open
  useEffect(() => {
    setDetailStopsOpen(false);
    if (!selectedRoute) {
      setExpandedStepsLegId(null);
      return;
    }
    const firstLegWithSteps = selectedRoute.legs.find((l) => l.steps && l.steps.length > 0);
    setExpandedStepsLegId(firstLegWithSteps ? firstLegWithSteps.id : null);
  }, [selectedRoute?.id]);

  // If alternatives clear or active focusMode hides the inspected route, return to list view
  useEffect(() => {
    if (alternatives.length === 0) {
      setShowDetails(false);
      setOpenStopsDropdownIds({});
      return;
    }
    if (focusMode !== 'all' && showDetails) {
      const stillVisible = feasibleList.some((a) => a.id === selectedRoute?.id);
      if (!stillVisible) setShowDetails(false);
    }
  }, [alternatives.length, focusMode, feasibleList, selectedRoute?.id, showDetails]);

  // Smooth auto-scroll in sidebar when user clicks a route polyline on the map
  useEffect(() => {
    if (!mapRouteSelectNonce || !selectedRouteId) return;
    setShowDetails(false);
    const visibleInCurrentFilter = filteredFeasible.some((a) => a.id === selectedRouteId);
    if (!visibleInCurrentFilter) {
      setCapacityFilter('all');
    }
    setMapScrolledRouteId(selectedRouteId);

    const scrollTimer = window.setTimeout(() => {
      const targetEl = cardRefs.current[selectedRouteId];
      if (!targetEl) return;
      const container = listContainerRef.current;
      if (container && container.scrollHeight > container.clientHeight) {
        const cRect = container.getBoundingClientRect();
        const tRect = targetEl.getBoundingClientRect();
        const nextTop =
          container.scrollTop +
          (tRect.top - cRect.top) -
          container.clientHeight / 2 +
          tRect.height / 2;
        container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
      } else {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);

    const clearHighlightTimer = window.setTimeout(() => {
      setMapScrolledRouteId((curr) => (curr === selectedRouteId ? null : curr));
    }, 1100);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearHighlightTimer);
    };
  }, [mapRouteSelectNonce]);

  if (isCalculating) {
    return (
      <aside className="w-full h-full bg-white p-5 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="h-5 w-44 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-20 bg-slate-100 rounded animate-pulse" />
        </div>
        {[1, 2, 3, 4].map((n) => (
          <div
            key={n}
            className="p-4 rounded-2xl border border-slate-200 space-y-3 animate-pulse"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-36 bg-slate-200 rounded" />
              <div className="h-4 w-16 bg-slate-200 rounded" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="h-8 bg-slate-100 rounded-lg" />
              <div className="h-8 bg-slate-100 rounded-lg" />
              <div className="h-8 bg-slate-100 rounded-lg" />
            </div>
          </div>
        ))}
      </aside>
    );
  }

  if (alternatives.length === 0) {
    return (
      <aside className="w-full h-full bg-white p-6 flex flex-col justify-center">
        <div className="max-w-xs mx-auto text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#EFF4FF] text-[#1A4CE0] flex items-center justify-center mx-auto">
            <RouteIcon className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-900">
            Sin rutas calculadas todavía
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            Configura origen, destino y mercancía para visualizar todas las alternativas en el mapa.
          </p>
        </div>
      </aside>
    );
  }

  const minTime = feasibleList.length
    ? Math.min(...feasibleList.map((a) => a.totalDurationHours))
    : 0;
  const minCo2 = feasibleList.length ? Math.min(...feasibleList.map((a) => a.co2Kg)) : 0;
  const googleMapsDirUrl = buildGoogleMapsDirectionsUrl(origin, destination);

  const openDetailsForRoute = (routeId: string) => {
    onSelectRoute(routeId);
    onHighlightLeg(null);
    setShowDetails(true);
  };

  // Responsive On-Demand Route Details Panel (Bottom-sheet overlay on mobile < lg, full drawer on lg+)
  if (showDetails && selectedRoute && selectedRoute.feasible) {
    const meta = MODE_META[selectedRoute.mode];
    const SelectedIcon = getModeIcon(selectedRoute.mode);
    const incotermAnalysis = analyzeRouteIncoterm(
      selectedRoute,
      selectedIncoterm,
      origin,
      destination
    );
    const resolvedEligibility =
      incotermEligibility ||
      evaluateSimulatorIncotermEligibility({
        origin,
        destination,
        loadType: cargo?.loadType,
        focusMode,
        route: selectedRoute,
        routes: alternatives,
        selectedIncoterm,
      });

    return (
      <aside className="fixed inset-x-0 bottom-0 top-14 z-40 bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 flex flex-col overflow-hidden lg:static lg:inset-auto lg:z-auto lg:rounded-none lg:shadow-none lg:border-t-0 lg:w-full lg:h-full">
        {/* Mobile bottom-sheet pull handle */}
        <div className="lg:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Sticky Details Header */}
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0 bg-white">
          <button
            type="button"
            onClick={() => {
              setShowDetails(false);
              onHighlightLeg(null);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F3F5F8] hover:bg-[#E7ECF5] text-xs font-semibold text-slate-800 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver a las rutas</span>
          </button>

          <div className="flex items-center gap-1.5">
            {googleMapsDirUrl && (
              <a
                href={googleMapsDirUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[#1A4CE0] hover:bg-[#EFF4FF] transition-colors"
              >
                <span className="hidden sm:inline">Google Maps</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setShowDetails(false);
                onHighlightLeg(null);
              }}
              aria-label="Cerrar detalles"
              className="lg:hidden p-1.5 rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Details Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Selected Route Header Card */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span
                className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 text-white shadow-xs"
                style={{
                  backgroundColor:
                    meta.variantColors[(selectedRoute.variantIndex ?? 0) % meta.variantColors.length],
                }}
              >
                <SelectedIcon className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                    {selectedRoute.label}
                  </h3>
                  {selectedRoute.effectiveLoadType && (
                    <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] text-[#1A4CE0] text-[10px] font-bold">
                      {formatLoadBadge(selectedRoute.effectiveLoadType)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {selectedRoute.subtitle}
                </p>
              </div>
            </div>

            {highlightedLegId && (
              <button
                type="button"
                onClick={() => onHighlightLeg(null)}
                className="text-[11px] font-semibold text-[#1A4CE0] hover:underline shrink-0 cursor-pointer"
              >
                Ver todo
              </button>
            )}
          </div>

          {/* Operational Metrics Strip (No Prices) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-[#F3F5F8] rounded-2xl p-3 text-xs tabular-nums">
            <div>
              <span className="block text-[10px] text-slate-500">Distancia total</span>
              <span className="font-bold font-mono text-slate-900">
                {selectedRoute.totalDistanceKm.toLocaleString('es-ES')} km
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-slate-500">Duración total</span>
              <span className="font-bold text-slate-900">
                {formatDurationHuman(selectedRoute.totalDurationHours)}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-slate-500">
                {selectedRoute.mode === 'road' && selectedRoute.transfersCount === 0
                  ? 'Paradas HGV'
                  : 'Transbordos'}
              </span>
              <span className="font-bold font-mono text-slate-900">
                {selectedRoute.mode === 'road' && selectedRoute.transfersCount === 0
                  ? Math.max(0, selectedRoute.legs.length - 1)
                  : selectedRoute.transfersCount}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-slate-500">Emisiones CO₂</span>
              <span className="font-bold font-mono text-slate-900">
                {selectedRoute.co2Kg >= 1000
                  ? `${(selectedRoute.co2Kg / 1000).toFixed(2)} t`
                  : `${Math.round(selectedRoute.co2Kg)} kg`}
              </span>
            </div>
          </div>

          {/* Transit vs Dwell & Load Efficiency Summary */}
          <div className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-3 space-y-2 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <Clock className="w-3.5 h-3.5 text-[#1A4CE0]" />
                Movimiento / tránsito: {formatDurationHuman(selectedRoute.transitDurationHours)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Descansos / escalas / carga:{' '}
                <strong className="text-slate-800">
                  {formatDurationHuman(selectedRoute.handlingAndRestHours)}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <Leaf className="w-3.5 h-3.5 text-emerald-600" />
                Intensidad: {selectedRoute.co2GramsPerTonneKm} gCO₂e/t·km
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Package className="w-3.5 h-3.5 text-slate-500" />
                Modalidad:{' '}
                <strong className="text-slate-800">
                  {selectedRoute.effectiveLoadType || 'Estándar'}
                </strong>
              </span>
              {selectedRoute.vesselTeuLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-800">
                    {selectedRoute.vesselTeuLabel}
                    {typeof selectedRoute.estimatedTeuCount === 'number'
                      ? ` (~${selectedRoute.estimatedTeuCount} TEU envío)`
                      : ''}
                  </span>
                </>
              )}
            </div>

            {(() => {
              const detailStops = getComparatorTransferStops(selectedRoute);
              if (detailStops.length === 0) return null;
              const allRest = detailStops.every((s) => s.stopKind === 'rest_stop');
              const countLabel = allRest
                ? `${detailStops.length} ${
                    detailStops.length === 1
                      ? 'parada de descanso HGV (Reg. CE 561/2006)'
                      : 'paradas de descanso HGV (Reg. CE 561/2006)'
                  }`
                : `${detailStops.length} ${
                    detailStops.length === 1
                      ? 'transbordo / parada en ruta'
                      : 'transbordos y paradas en ruta'
                  }`;

              return (
                <div className="pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => setDetailStopsOpen((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 py-1 px-2 rounded-xl bg-white border border-slate-200/80 hover:border-slate-300 text-[11px] font-semibold text-slate-700 transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {allRest ? (
                        <Clock className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />
                      ) : (
                        <Repeat className="w-3.5 h-3.5 text-[#EA580C] shrink-0" />
                      )}
                      <span className="truncate">{countLabel}</span>
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform duration-150 ${
                        detailStopsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {detailStopsOpen && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {detailStops.map((stop) => {
                        const activeStop = highlightedLegId === stop.legId;
                        const isRest = stop.stopKind === 'rest_stop';
                        return (
                          <button
                            key={stop.legId}
                            type="button"
                            onClick={() =>
                              onSelectTransferStop
                                ? onSelectTransferStop(selectedRoute.id, stop.legId)
                                : onHighlightLeg(stop.legId)
                            }
                            title={stop.stopBadge ? `${stop.name} · ${stop.stopBadge}` : stop.name}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                              activeStop
                                ? isRest
                                  ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
                                  : 'bg-[#EA580C] border-[#EA580C] text-white'
                                : isRest
                                  ? 'bg-white border-blue-200 text-[#1E40AF] hover:border-[#1A4CE0] hover:bg-[#EFF4FF]'
                                  : 'bg-white border-slate-200 text-slate-800 hover:border-[#EA580C] hover:text-[#EA580C]'
                            }`}
                          >
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>
                              {stop.prefix}. {stop.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {selectedRoute.riskAlerts && selectedRoute.riskAlerts.length > 0 && (
            <RiskAlertList alerts={selectedRoute.riskAlerts} />
          )}

          {origin && destination && (
            <LiveNewsCheckCard
              originLabel={origin.name}
              destinationLabel={destination.name}
              mode={selectedRoute.mode}
              waypoints={selectedRoute.legs.slice(0, -1).map((l) => l.to.name)}
              resetKey={`${origin.id}-${destination.id}-${selectedRoute.id}`}
            />
          )}

          {/* Incoterm 2020 Route Integration Panel */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Scale className="w-4 h-4 text-[#1A4CE0] shrink-0" />
                <span className="text-xs font-bold text-slate-900 truncate">
                  Incoterm 2020 sobre la ruta
                </span>
              </div>
              {onSelectIncoterm ? (
                <select
                  value={selectedIncoterm || ''}
                  onChange={(e) =>
                    onSelectIncoterm(
                      e.target.value ? (e.target.value as Ra2IncotermCode) : null
                    )
                  }
                  aria-label="Seleccionar Incoterm 2020"
                  className="px-2.5 py-1 rounded-xl bg-[#F3F5F8] border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                >
                  <option value="">Sin Incoterm</option>
                  {RA2_INCOTERMS.map((inc) => {
                    const elig = resolvedEligibility.byCode[inc.code];
                    const allowed = elig ? elig.allowed : true;
                    return (
                      <option key={inc.code} value={inc.code} disabled={!allowed}>
                        {inc.code} · {INCOTERM_BREAKDOWNS[inc.code].fullName}
                        {!allowed ? ' (No aplica)' : ''}
                      </option>
                    );
                  })}
                </select>
              ) : selectedIncoterm ? (
                <span className="px-2 py-0.5 rounded-lg bg-[#EFF4FF] text-[#1A4CE0] text-xs font-bold">
                  {selectedIncoterm}
                </span>
              ) : null}
            </div>

            {incotermNotice && (
              <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                <span>{incotermNotice}</span>
              </div>
            )}

            {!incotermAnalysis ? (
              <div className="space-y-1 text-[11px] text-slate-500 leading-snug">
                <p>
                  {resolvedEligibility.recommendedHint} Elige un Incoterm válido para marcar en el
                  mapa y en cada tramo dónde pasan riesgo y coste.
                </p>
                {resolvedEligibility.blockedItems.length > 0 && (
                  <p className="text-[10px] text-slate-500">
                    <strong className="text-slate-700">Bloqueados en esta ruta:</strong>{' '}
                    {resolvedEligibility.blockedItems.map((b) => b.code).join(', ')}.{' '}
                    {resolvedEligibility.blockedItems[0].reason}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {incotermAnalysis.compatibilityWarning && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-[11px] text-amber-950">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <span>{incotermAnalysis.compatibilityWarning}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="px-2.5 py-2 rounded-xl bg-amber-50/70 border border-amber-200/80">
                    <div className="text-[10px] font-bold text-amber-800 uppercase tracking-wide">
                      ⚡ Traspaso de Riesgo
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5 leading-snug">
                      {incotermAnalysis.riskTransferNodeName}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                    <div className="text-[10px] font-bold text-emerald-800 uppercase tracking-wide">
                      💶 Traspaso de Coste
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5 leading-snug">
                      {incotermAnalysis.costTransferNodeName}
                    </div>
                  </div>
                </div>

                {incotermAnalysis.hasCostRiskSplit && (
                  <p className="text-[11px] text-amber-900 bg-amber-50/60 border border-amber-200/70 rounded-xl px-2.5 py-1.5 leading-snug">
                    <strong>Regla Grupo C ({incotermAnalysis.incoterm}):</strong> el riesgo pasa al
                    comprador en origen, mientras el vendedor sigue pagando el flete principal hasta
                    destino.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Vertical Timeline of Legs + Expandable Google Turn-by-Turn */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Desglose por tramos (pulsa un tramo para destacarlo en el mapa)
            </h4>

            {selectedRoute.legs.map((leg, idx) => {
              const legColor = MODE_META[leg.mode].color;
              const LegIcon = getModeIcon(leg.mode);
              const isLegHighlighted = highlightedLegId === leg.id;
              const stepsOpen = expandedStepsLegId === leg.id;
              const legInc = incotermAnalysis?.legs[idx];
              const nodeBefore = incotermAnalysis?.nodes[idx];

              return (
                <React.Fragment key={leg.id}>
                  {nodeBefore?.badgeLabel && (
                    <button
                      type="button"
                      onClick={() => {
                        if (idx > 0) {
                          const prevLeg = selectedRoute.legs[idx - 1];
                          if (onSelectTransferStop) {
                            onSelectTransferStop(selectedRoute.id, prevLeg.id);
                          } else {
                            onHighlightLeg(prevLeg.id);
                          }
                        } else {
                          onHighlightLeg(leg.id);
                        }
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-[11px] flex items-start gap-2 transition-colors cursor-pointer ${
                        nodeBefore.riskTransfersHere && !nodeBefore.costTransfersHere
                          ? 'bg-amber-50 border-amber-200 text-amber-950 hover:border-amber-400'
                          : nodeBefore.costTransfersHere && !nodeBefore.riskTransfersHere
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950 hover:border-emerald-400'
                            : 'bg-[#EFF4FF] border-[#1A4CE0]/30 text-slate-900 hover:border-[#1A4CE0]'
                      }`}
                    >
                      <Scale className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1A4CE0]" />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold leading-snug">
                          {nodeBefore.point.name} · {nodeBefore.badgeLabel}
                        </div>
                        <div className="text-[10px] opacity-85 leading-snug mt-0.5">
                          {nodeBefore.explanation}
                        </div>
                      </div>
                    </button>
                  )}

                  <div
                    className={`rounded-2xl border transition-all ${
                      isLegHighlighted
                        ? 'border-[#1A4CE0] bg-[#F8FAFF] ring-2 ring-[#1A4CE0]/12'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onHighlightLeg(isLegHighlighted ? null : leg.id)}
                      className="w-full text-left p-3.5 cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="flex flex-col items-center pt-0.5 shrink-0">
                          <span
                            className="w-7 h-7 rounded-xl flex items-center justify-center text-white"
                            style={{ backgroundColor: legColor }}
                          >
                            <LegIcon className="w-3.5 h-3.5" />
                          </span>
                          {idx < selectedRoute.legs.length - 1 && (
                            <span className="w-0.5 h-5 bg-slate-200 mt-1" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 leading-snug">
                              {idx + 1}. {leg.title}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 font-mono tabular-nums shrink-0">
                              {leg.distanceKm.toLocaleString('es-ES')} km
                            </span>
                          </div>

                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                            <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                            <span className="truncate">
                              {leg.from.name} → {leg.to.name}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                            <span className="font-medium text-slate-800">
                              {formatDurationHuman(leg.durationHours)}
                            </span>
                            {typeof leg.drivingHours === 'number' &&
                              typeof leg.restAndDwellHours === 'number' &&
                              leg.restAndDwellHours > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-slate-500">
                                    ({formatDurationHuman(leg.drivingHours)} en ruta +{' '}
                                    {formatDurationHuman(leg.restAndDwellHours)} pausas/escala)
                                  </span>
                                </>
                              )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{Math.round(leg.co2Kg)} kg CO₂</span>
                          </div>

                          {legInc && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                              <span
                                className={`px-2 py-0.5 rounded-md border ${
                                  legInc.costBy === 'seller'
                                    ? 'bg-[#EFF4FF] border-[#1A4CE0]/25 text-[#1A4CE0]'
                                    : 'bg-slate-100 border-slate-200 text-slate-700'
                                }`}
                              >
                                Coste: {legInc.costBy === 'seller' ? 'Vendedor' : 'Comprador'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border ${
                                  legInc.riskBy === 'seller'
                                    ? 'bg-[#EFF4FF] border-[#1A4CE0]/25 text-[#1A4CE0]'
                                    : 'bg-amber-50 border-amber-200 text-amber-800'
                                }`}
                              >
                                Riesgo: {legInc.riskBy === 'seller' ? 'Vendedor' : 'Comprador'}
                              </span>
                            </div>
                          )}

                          <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
                            {leg.provenanceDetail}
                          </p>
                        </div>
                      </div>
                    </button>

                    {leg.steps && leg.steps.length > 0 && (
                      <div className="px-3.5 pb-3 pt-1.5 border-t border-slate-100 bg-[#FAFBFD] rounded-b-2xl">
                        <button
                          type="button"
                          onClick={() => setExpandedStepsLegId(stepsOpen ? null : leg.id)}
                          className="w-full flex items-center justify-between text-[11px] font-semibold text-[#1A4CE0] hover:text-[#153DB8] py-1 cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Navigation className="w-3 h-3" />
                            <span>Indicaciones del recorrido ({leg.steps.length} tramos)</span>
                          </span>
                          {stepsOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {stepsOpen && (
                          <ol className="mt-1.5 space-y-1.5 max-h-56 overflow-y-auto pr-1 text-[11px] text-slate-700">
                            {leg.steps.map((step, sIdx) => (
                              <li
                                key={sIdx}
                                className="flex items-start justify-between gap-2 py-1 border-b border-slate-100 last:border-b-0"
                              >
                                <div className="leading-snug min-w-0">
                                  <span className="font-mono text-slate-400 mr-1.5">
                                    {sIdx + 1}.
                                  </span>
                                  <span>{step.instruction}</span>
                                  {(step.transitLineName || step.departureStop) && (
                                    <div className="text-[10px] text-[#0D9488] font-medium mt-0.5">
                                      {[
                                        step.transitLineName,
                                        step.transitAgency,
                                        step.departureStop && step.arrivalStop
                                          ? `${step.departureStop} → ${step.arrivalStop}`
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  )}
                                </div>
                                <span className="font-mono tabular-nums text-slate-400 shrink-0 text-[10px]">
                                  {step.distanceMeters >= 1000
                                    ? `${(step.distanceMeters / 1000).toFixed(1)} km`
                                    : `${Math.round(step.distanceMeters)} m`}
                                </span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}

            {(() => {
              const finalNode = incotermAnalysis?.nodes[selectedRoute.legs.length];
              if (!finalNode?.badgeLabel) return null;
              return (
                <div
                  className={`px-3 py-2 rounded-xl border text-[11px] flex items-start gap-2 ${
                    finalNode.costTransfersHere && !finalNode.riskTransfersHere
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-[#EFF4FF] border-[#1A4CE0]/30 text-slate-900'
                  }`}
                >
                  <Scale className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1A4CE0]" />
                  <div className="min-w-0">
                    <div className="font-bold leading-snug">
                      {finalNode.point.name} · {finalNode.badgeLabel}
                    </div>
                    <div className="text-[10px] opacity-85 leading-snug mt-0.5">
                      {finalNode.explanation}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {selectedRoute.disclaimer && (
            <div className="rounded-2xl bg-[#F3F5F8] p-3 text-[11px] text-slate-600 leading-relaxed">
              {selectedRoute.disclaimer}
            </div>
          )}

          {selectedRoute.legs.some((l) => l.warnings && l.warnings.length > 0) && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 flex items-start gap-2 text-[11px] text-amber-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                {selectedRoute.legs
                  .flatMap((l) => l.warnings || [])
                  .slice(0, 2)
                  .join(' · ')}
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // Default View: Clean, Compact Multi-Alternative Route Selector (No details expanded until user clicks)
  return (
    <aside className="w-full h-full bg-white flex flex-col overflow-hidden">
      {/* Header + Origin/Dest Summary + 3 Sort Tabs (No Prices) */}
      <div className="p-4 border-b border-slate-100 space-y-3 shrink-0">
        {origin && destination && (
          <div className="bg-[#F3F5F8] rounded-2xl p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1.5 flex-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#1A4CE0] shrink-0" />
                  <span className="font-semibold text-slate-900 truncate">{origin.name}</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 shrink-0" />
                  <span className="font-semibold text-slate-900 truncate">{destination.name}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onEditRoute && (
                  <button
                    type="button"
                    onClick={onEditRoute}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:text-[#1A4CE0] cursor-pointer"
                  >
                    Editar
                  </button>
                )}
                {onCloseDrawer && (
                  <button
                    type="button"
                    onClick={onCloseDrawer}
                    title="Ocultar panel"
                    className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-xl transition-colors cursor-pointer"
                  >
                    <PanelRightClose className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="pt-1 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-600 font-medium">
                {focusMode !== 'all' ? (
                  <>
                    Solo <strong className="text-slate-900">{MODE_META[focusMode].label}</strong> (
                    {feasibleList.length} de {allFeasibleCount})
                  </>
                ) : (
                  <>{feasibleList.length} rutas disponibles (elige en lista o en mapa)</>
                )}
              </span>
              {focusMode !== 'all' && onFocusModeChange ? (
                <button
                  type="button"
                  onClick={() => onFocusModeChange('all')}
                  className="font-semibold text-[#1A4CE0] hover:underline shrink-0 cursor-pointer"
                >
                  Ver todos ({allFeasibleCount})
                </button>
              ) : (
                googleMapsDirUrl && (
                  <a
                    href={googleMapsDirUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#1A4CE0] hover:underline shrink-0"
                  >
                    <span className="hidden sm:inline">Google Maps</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )
              )}
            </div>

            {selectedIncoterm && (
              <div className="px-2.5 py-1.5 rounded-xl bg-[#EFF4FF] border border-[#1A4CE0]/20 text-[11px] text-[#153DB8] flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
                  <Scale className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Regla {selectedIncoterm} activa · rutas incompatibles bloqueadas
                  </span>
                </span>
                {onSelectIncoterm && (
                  <button
                    type="button"
                    onClick={() => onSelectIncoterm(null)}
                    className="font-bold text-[#1A4CE0] hover:underline shrink-0 cursor-pointer"
                  >
                    Quitar
                  </button>
                )}
              </div>
            )}

            {selectedRoute && selectedRoute.feasible && (
              <LiveNewsCheckCard
                originLabel={origin.name}
                destinationLabel={destination.name}
                mode={selectedRoute.mode}
                waypoints={selectedRoute.legs.slice(0, -1).map((l) => l.to.name)}
                resetKey={`compact-${origin.id}-${destination.id}-${selectedRoute.id}`}
                compact
              />
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1 bg-[#F3F5F8] p-1 rounded-xl text-[11px] font-medium">
          {[
            { key: 'default' as const, label: 'Por modo' },
            { key: 'fastest' as const, label: 'Más rápida' },
            { key: 'greenest' as const, label: 'Menor CO₂' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSortBy(tab.key)}
              className={`py-1.5 px-2 rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                sortBy === tab.key
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Capacity / TEU & Load Filter Chips + "Otros" Specialty Dropdown */}
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { key: 'all', label: 'Todas', Icon: Layers },
              { key: 'FCL', label: 'FCL', Icon: Container },
              { key: 'LCL', label: 'LCL', Icon: Boxes },
              { key: 'FTL', label: 'FTL', Icon: Truck },
              { key: 'LTL', label: 'LTL', Icon: Package },
              { key: 'high_teu', label: '>5k TEU', Icon: Ship },
            ] as const
          ).map(({ key, label, Icon }) => {
            const active = capacityFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setCapacityFilter(key);
                  setOtherFilterOpen(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}

          <div className="relative" ref={otherFilterRef}>
            {(() => {
              const specialtyOptions = [
                { key: 'DRY_BULK' as const, label: 'Granel Sólido', Icon: Mountain },
                { key: 'LIQUID_BULK' as const, label: 'Granel Líquido', Icon: Droplets },
                { key: 'BREAKBULK' as const, label: 'Breakbulk', Icon: Maximize2 },
                { key: 'RORO' as const, label: 'Ro-Ro', Icon: CarFront },
              ];
              const activeSpec = specialtyOptions.find((o) => o.key === capacityFilter);
              const SpecIcon = activeSpec ? activeSpec.Icon : Layers;
              return (
                <>
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={otherFilterOpen}
                    onClick={() => setOtherFilterOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                      activeSpec
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <SpecIcon className="w-3 h-3 shrink-0" />
                    <span>{activeSpec ? activeSpec.label : 'Otros'}</span>
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${
                        otherFilterOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {otherFilterOpen && (
                    <div
                      role="listbox"
                      aria-label="Filtrar cargas especiales"
                      className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1 w-44 z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-1 space-y-0.5"
                    >
                      {specialtyOptions.map(({ key, label, Icon }) => {
                        const active = capacityFilter === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              setCapacityFilter(key);
                              setOtherFilterOpen(false);
                            }}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#EFF4FF] text-[#1A4CE0]'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Compact Route Cards List */}
      <div
        ref={listContainerRef}
        className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5"
      >
        {sortedFeasible.map((alt) => {
          const isSelected = selectedRoute?.id === alt.id;
          const isMapHighlighted = mapScrolledRouteId === alt.id;
          const meta = MODE_META[alt.mode];
          const Icon = getModeIcon(alt.mode);
          const color =
            meta.variantColors[(alt.variantIndex ?? 0) % meta.variantColors.length] || meta.color;

          const highlights: string[] = [];
          if (alt.totalDurationHours === minTime && feasibleList.length > 1) highlights.push('Más rápida');
          if (alt.co2Kg === minCo2 && feasibleList.length > 1) highlights.push('Menor CO₂');

          return (
            <div
              key={alt.id}
              ref={(el) => {
                cardRefs.current[alt.id] = el;
              }}
              onClick={() => {
                onSelectRoute(alt.id);
                onHighlightLeg(null);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectRoute(alt.id);
                  onHighlightLeg(null);
                }
              }}
              className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                isSelected
                  ? isMapHighlighted
                    ? 'bg-[#EFF4FF] border-[#1A4CE0] ring-2 ring-[#1A4CE0]/30 shadow-sm'
                    : 'bg-[#F8FAFF] border-[#1A4CE0] ring-2 ring-[#1A4CE0]/12 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-white"
                    style={{ backgroundColor: color }}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900 leading-snug">
                        {alt.label}
                      </span>
                      {alt.effectiveLoadType && (
                        <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                          {formatLoadBadge(alt.effectiveLoadType)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{alt.subtitle}</p>
                  </div>
                </div>

                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-sm font-bold text-slate-900">
                    {formatDurationHuman(alt.totalDurationHours)}
                  </div>
                  <div className="text-[11px] font-mono font-semibold text-emerald-700">
                    ~{alt.estimatedCostEur.toLocaleString('es-ES')} €
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {alt.totalDistanceKm.toLocaleString('es-ES')} km
                  </div>
                </div>
              </div>

              {/* Compact Metrics Row + TEU Band */}
              <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                <div>
                  <span className="block text-slate-400">
                    {alt.mode === 'road' && alt.transfersCount === 0
                      ? 'Paradas HGV'
                      : 'Transbordos'}
                  </span>
                  <span className="font-semibold text-slate-800 font-mono">
                    {alt.mode === 'road' && alt.transfersCount === 0
                      ? Math.max(0, alt.legs.length - 1)
                      : alt.transfersCount}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Emisiones CO₂</span>
                  <span className="font-semibold text-slate-800 font-mono">
                    {alt.co2Kg >= 1000
                      ? `${(alt.co2Kg / 1000).toFixed(2)} t`
                      : `${Math.round(alt.co2Kg)} kg`}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Capacidad / Unidad</span>
                  <span className="font-medium text-slate-700 truncate block">
                    {alt.vesselTeuLabel || alt.provenanceSummary}
                  </span>
                </div>
              </div>

              {/* Collapsible Dropdown for Transfer / HGV Rest Stops */}
              {(() => {
                const stops = getComparatorTransferStops(alt);
                if (stops.length === 0) return null;
                const allRest = stops.every((s) => s.stopKind === 'rest_stop');
                const hasRest = stops.some((s) => s.stopKind === 'rest_stop');
                const hasTransfer = stops.some((s) => s.stopKind !== 'rest_stop');
                const isOpen = Boolean(openStopsDropdownIds[alt.id]);

                const countText = allRest
                  ? `${stops.length} ${stops.length === 1 ? 'parada HGV' : 'paradas HGV'}`
                  : hasRest && hasTransfer
                    ? `${stops.length} transbordos y paradas`
                    : `${stops.length} ${stops.length === 1 ? 'transbordo' : 'transbordos'}`;

                const previewNames = stops
                  .slice(0, 2)
                  .map((s) =>
                    s.name
                      .replace(/^(Puerto de|Terminal|Aeropuerto de|Área descanso)\s+/i, '')
                      .replace(/\s*\([^)]+\)\s*$/g, '')
                      .trim()
                  )
                  .join(' · ');

                return (
                  <div className="mt-2 pt-2 border-t border-slate-100/80">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenStopsDropdownIds((prev) => ({
                          ...prev,
                          [alt.id]: !prev[alt.id],
                        }));
                      }}
                      aria-expanded={isOpen}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-slate-200/80 text-[11px] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        {allRest ? (
                          <Clock className="w-3 h-3 text-[#1A4CE0] shrink-0" />
                        ) : (
                          <Repeat className="w-3 h-3 text-[#EA580C] shrink-0" />
                        )}
                        <span className="font-semibold text-slate-800 whitespace-nowrap shrink-0">
                          {isOpen ? `Ocultar ${countText}` : `Ver ${countText}`}
                        </span>
                        {!isOpen && previewNames && (
                          <>
                            <span className="text-slate-300 shrink-0" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-slate-500 truncate">{previewNames}</span>
                          </>
                        )}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform duration-150 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="mt-1.5 p-2 rounded-xl bg-[#F8FAFC] border border-slate-200/70 flex flex-wrap gap-1.5">
                        {stops.map((stop) => {
                          const isFocusedStop =
                            isSelected && highlightedLegId === stop.legId;
                          const isRest = stop.stopKind === 'rest_stop';
                          return (
                            <button
                              key={stop.legId}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onSelectTransferStop) {
                                  onSelectTransferStop(alt.id, stop.legId);
                                } else {
                                  onSelectRoute(alt.id);
                                  onHighlightLeg(stop.legId);
                                }
                              }}
                              title={
                                stop.stopBadge
                                  ? `${stop.prefix}: ${stop.name} (${stop.stopBadge})`
                                  : `Ubicar ${stop.prefix}: ${stop.name} (${stop.fromModeLabel} → ${stop.toModeLabel})`
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer max-w-full ${
                                isFocusedStop
                                  ? isRest
                                    ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
                                    : 'bg-[#EA580C] border-[#EA580C] text-white'
                                  : isRest
                                    ? 'bg-white border-blue-200 text-[#1E40AF] hover:bg-[#1A4CE0] hover:text-white hover:border-[#1A4CE0]'
                                    : 'bg-white border-amber-200 text-[#C2410C] hover:bg-[#EA580C] hover:text-white hover:border-[#EA580C]'
                              }`}
                            >
                              <MapPin className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">
                                {stop.prefix}. {stop.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {alt.riskAlerts && alt.riskAlerts.length > 0 && (
                <div className="mt-2">
                  <RiskAlertBadges alerts={alt.riskAlerts} compact />
                </div>
              )}

              {isSelected && (
                <div className="mt-2.5 pt-2.5 border-t border-blue-100/90 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        saveRouteFavorite({
                          title: `${alt.label} (${origin?.name || 'Origen'} → ${destination?.name || 'Destino'})`,
                          originName: origin?.name || 'Origen',
                          destinationName: destination?.name || 'Destino',
                          mode: alt.label,
                          distanceKm: alt.totalDistanceKm,
                          durationHours: alt.totalDurationHours,
                          estimatedCostEur: alt.estimatedCostEur,
                          cargoSummary: `${cargo?.weightKg || 14500} kg`,
                          origin,
                          destination,
                          cargo,
                        });
                        setSavedRouteId(alt.id);
                        window.setTimeout(() => {
                          setSavedRouteId((curr) => (curr === alt.id ? null : curr));
                        }, 2500);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer ${
                        savedRouteId === alt.id
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : 'bg-white border-slate-200 hover:border-[#1A4CE0] text-slate-700 hover:text-[#1A4CE0]'
                      }`}
                      title="Guardar ruta en favoritas para reutilizarla"
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${savedRouteId === alt.id ? 'text-emerald-600' : 'text-[#1A4CE0]'}`} />
                      <span>{savedRouteId === alt.id ? 'Guardada en favoritas' : 'Guardar ruta'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onOpenDossier) onOpenDossier(alt);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold shadow-xs transition-colors cursor-pointer"
                      title="Generar Booking Confirmation y Dossier de Expedición"
                    >
                      <span>Generar Dossier</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDetailsForRoute(alt.id);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1A4CE0] text-white hover:bg-[#153DB8] text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <span>Detalles</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {!isSelected && (highlights.length > 0) && (
                <div className="mt-2.5 pt-2 border-t border-slate-100/80 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#1A4CE0]">
                    {highlights.join(' · ')}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDetailsForRoute(alt.id);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer bg-[#EFF4FF] text-[#1A4CE0] hover:bg-[#E1EAFF]"
                  >
                    <span>Ver más detalles de la ruta</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {infeasibleList.map((alt) => (
          <div
            key={alt.id}
            className="p-3 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] text-slate-500"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">{alt.label}</span>
              <span className="text-[11px] text-slate-500">No viable</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">{alt.infeasibleReason}</p>
          </div>
        ))}

        {sortedFeasible.length === 0 && infeasibleList.length === 0 && focusMode !== 'all' && (
          <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFC] text-center space-y-2">
            <p className="text-xs text-slate-600">
              No hay rutas calculadas para el modo{' '}
              <strong className="text-slate-900">{MODE_META[focusMode].label}</strong> con los filtros activos.
            </p>
            {onFocusModeChange && (
              <button
                type="button"
                onClick={() => {
                  onFocusModeChange('all');
                  setCapacityFilter('all');
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-[#1A4CE0] hover:bg-slate-50 cursor-pointer"
              >
                Ver todos los modos ({allFeasibleCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sticky Footer CTA on Desktop & Mobile for the currently selected route */}
      {selectedRoute && selectedRoute.feasible && (
        <div className="p-3 border-t border-slate-100 bg-white shrink-0">
          <button
            type="button"
            onClick={() => openDetailsForRoute(selectedRoute.id)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <span>Ver más detalles de la ruta · {selectedRoute.label}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </aside>
  );
};
