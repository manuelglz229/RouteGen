import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  ChevronDown,
  ExternalLink,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  Network,
  Plane,
  Search,
  Ship,
  TrainFront,
  TrendingUp,
  Warehouse,
} from 'lucide-react';
import {
  STRUCTURE_KIND_META,
  type CargoCapabilityTag,
  type LatLng,
  type LogisticsStructure,
  type PlacePoint,
  type StructureConnectionsResult,
  type StructureKind,
} from '../types/logistics';
import {
  CARGO_CAPABILITY_LABELS,
  getDynamicCapacityFilters,
  getDynamicCargoFilters,
  getStructureTeuInfo,
  getTrafficLevelMeta,
  matchesDynamicStructureFilters,
} from '../utils/teuMetadata';
import { ConnectionsListModal } from './ConnectionsListModal';
import { StructuresMapView, structureToPlacePoint } from './StructuresMapView';

interface DirectoryViewProps {
  onSelectRouteFromStructure: (origin: PlacePoint, destination?: PlacePoint) => void;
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

export const DirectoryView: React.FC<DirectoryViewProps> = ({ onSelectRouteFromStructure }) => {
  const [activeTab, setActiveTab] = useState<'map' | 'search'>('map');
  const [kindFilter, setKindFilter] = useState<'all' | StructureKind>('all');
  const [capacityFilter, setCapacityFilter] = useState<string>('all');
  const [cargoFilter, setCargoFilter] = useState<'all' | CargoCapabilityTag>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Map tab state
  const [structures, setStructures] = useState<LogisticsStructure[]>([]);
  const [isLoadingMap, setIsLoadingMap] = useState<boolean>(false);

  // Catalog tab paginated state
  const [catalogStructures, setCatalogStructures] = useState<LogisticsStructure[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(false);
  const [isLoadingMoreCatalog, setIsLoadingMoreCatalog] = useState<boolean>(false);
  const [catalogOffset, setCatalogOffset] = useState<number>(0);
  const [catalogHasMore, setCatalogHasMore] = useState<boolean>(false);
  const [catalogTotalCount, setCatalogTotalCount] = useState<number>(0);
  const [catalogGoogleTokens, setCatalogGoogleTokens] = useState<Record<string, string>>({});
  const [catalogBootstrapped, setCatalogBootstrapped] = useState<boolean>(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [focusedStructureForMap, setFocusedStructureForMap] = useState<LogisticsStructure | null>(
    null
  );
  const [autoOpenConnections, setAutoOpenConnections] = useState<boolean>(false);
  const [mapInitialConnections, setMapInitialConnections] =
    useState<StructureConnectionsResult | null>(null);
  const [mapInitialHighlightId, setMapInitialHighlightId] = useState<string | null>(null);

  // Dropdown & Full Connections List Modal state
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [listModalOpen, setListModalOpen] = useState<boolean>(false);
  const [listModalLoading, setListModalLoading] = useState<boolean>(false);
  const [listModalError, setListModalError] = useState<string | null>(null);
  const [listModalResult, setListModalResult] = useState<StructureConnectionsResult | null>(null);
  const [listModalOriginName, setListModalOriginName] = useState<string>('');

  useEffect(() => {
    if (!openDropdownId) return;
    const handleOutside = () => setOpenDropdownId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openDropdownId]);

  const handleOpenConnectionsList = useCallback(async (hub: LogisticsStructure) => {
    setOpenDropdownId(null);
    setListModalOriginName(hub.name);
    setListModalOpen(true);
    setListModalLoading(true);
    setListModalError(null);
    setListModalResult(null);

    try {
      const res = await fetch('/api/structures/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structure: hub }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || 'No se pudieron calcular las conexiones.');
      }
      setListModalResult(data as StructureConnectionsResult);
    } catch (err) {
      setListModalError(
        err instanceof Error ? err.message : 'Error al cargar el listado de conexiones.'
      );
    } finally {
      setListModalLoading(false);
    }
  }, []);

  const handleDiscoverStructures = useCallback(
    async (opts: {
      bounds?: { north: number; south: number; east: number; west: number };
      center?: LatLng;
      kind: 'all' | StructureKind;
      teuTier?: string;
      cargoFilter?: 'all' | CargoCapabilityTag;
      query?: string;
      includeGooglePlaces?: boolean;
    }): Promise<{ viewportCenter?: LatLng }> => {
      setIsLoadingMap(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/structures/discover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...opts, catalogMode: false }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error?.message || 'Error al cargar estructuras logísticas.');
        }
        const list = Array.isArray(data?.structures)
          ? (data.structures as LogisticsStructure[])
          : [];
        setStructures(list);
        return { viewportCenter: data?.viewportCenter };
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo consultar el directorio.');
        return {};
      } finally {
        setIsLoadingMap(false);
      }
    },
    []
  );

  const fetchCatalogPage = useCallback(
    async (opts: {
      kind: 'all' | StructureKind;
      teuTier: string;
      cargoFilter: 'all' | CargoCapabilityTag;
      query: string;
      offset: number;
      googlePageTokens: Record<string, string>;
      append: boolean;
    }) => {
      if (opts.append) {
        setIsLoadingMoreCatalog(true);
      } else {
        setIsLoadingCatalog(true);
      }
      setErrorMsg(null);
      try {
        const res = await fetch('/api/structures/discover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: opts.kind,
            teuTier: opts.teuTier,
            cargoFilter: opts.cargoFilter,
            query: opts.query,
            includeGooglePlaces: true,
            catalogMode: true,
            offset: opts.offset,
            pageSize: 24,
            googlePageTokens: opts.googlePageTokens,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error?.message || 'Error al cargar el catálogo de infraestructuras.');
        }

        const list = Array.isArray(data?.structures)
          ? (data.structures as LogisticsStructure[])
          : [];

        setCatalogStructures((prev) => {
          if (!opts.append) return list;
          const seen = new Set(prev.map((item) => item.id));
          const merged = [...prev];
          for (const item of list) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });

        setCatalogOffset(typeof data?.nextOffset === 'number' ? data.nextOffset : opts.offset + list.length);
        setCatalogHasMore(Boolean(data?.hasMore));
        setCatalogTotalCount(typeof data?.totalCount === 'number' ? data.totalCount : list.length);
        setCatalogGoogleTokens(
          data?.nextGooglePageTokens && typeof data.nextGooglePageTokens === 'object'
            ? (data.nextGooglePageTokens as Record<string, string>)
            : {}
        );
        setCatalogBootstrapped(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo consultar el catálogo.');
      } finally {
        setIsLoadingCatalog(false);
        setIsLoadingMoreCatalog(false);
      }
    },
    []
  );

  // Bootstrap paginated catalog when user opens the Search tab for the first time
  useEffect(() => {
    if (activeTab === 'search' && !catalogBootstrapped && !isLoadingCatalog) {
      void fetchCatalogPage({
        kind: kindFilter,
        teuTier: capacityFilter,
        cargoFilter,
        query: searchQuery,
        offset: 0,
        googlePageTokens: {},
        append: false,
      });
    }
  }, [
    activeTab,
    catalogBootstrapped,
    isLoadingCatalog,
    fetchCatalogPage,
    kindFilter,
    capacityFilter,
    cargoFilter,
    searchQuery,
  ]);

  const handleCatalogSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchCatalogPage({
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter,
      query: searchQuery,
      offset: 0,
      googlePageTokens: {},
      append: false,
    });
  };

  const handleCatalogFilterChange = (nextKind: 'all' | StructureKind) => {
    setKindFilter(nextKind);
    // Auto-reset incompatible filters when switching structure kind
    const nextCap = 'all';
    setCapacityFilter(nextCap);
    const allowedCargo = getDynamicCargoFilters(nextKind).map((o) => o.id);
    const nextCargo = allowedCargo.includes(cargoFilter) ? cargoFilter : 'all';
    if (nextCargo !== cargoFilter) setCargoFilter(nextCargo);

    void fetchCatalogPage({
      kind: nextKind,
      teuTier: nextCap,
      cargoFilter: nextCargo,
      query: searchQuery,
      offset: 0,
      googlePageTokens: {},
      append: false,
    });
  };

  const handleCatalogCapacityChange = (nextCap: string) => {
    setCapacityFilter(nextCap);
    void fetchCatalogPage({
      kind: kindFilter,
      teuTier: nextCap,
      cargoFilter,
      query: searchQuery,
      offset: 0,
      googlePageTokens: {},
      append: false,
    });
  };

  const handleCatalogCargoChange = (nextCargo: 'all' | CargoCapabilityTag) => {
    setCargoFilter(nextCargo);
    void fetchCatalogPage({
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter: nextCargo,
      query: searchQuery,
      offset: 0,
      googlePageTokens: {},
      append: false,
    });
  };

  const handleLoadMoreCatalog = () => {
    if (isLoadingMoreCatalog || isLoadingCatalog || !catalogHasMore) return;
    void fetchCatalogPage({
      kind: kindFilter,
      teuTier: capacityFilter,
      cargoFilter,
      query: searchQuery,
      offset: catalogOffset,
      googlePageTokens: catalogGoogleTokens,
      append: true,
    });
  };

  const dynamicCapacityOptions = getDynamicCapacityFilters(kindFilter);
  const dynamicCargoOptions = getDynamicCargoFilters(kindFilter);

  const displayedCatalog = catalogStructures.filter((s) => {
    if (kindFilter !== 'all' && s.kind !== kindFilter) return false;
    return matchesDynamicStructureFilters(s, capacityFilter, cargoFilter);
  });

  return (
    <div className="flex-1 flex flex-col bg-[#F4F6FA] overflow-hidden">
      {/* Subheader Tabs */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0 z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-[#EFF4FF] text-[#1A4CE0] flex items-center justify-center shrink-0">
            <Network className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-slate-900 truncate">
              Infraestructuras Logísticas y Conexiones Globales
            </h1>
            <p className="text-xs text-slate-500 truncate">
              Puertos, terminales de tren, aeropuertos y plataformas logísticas conectados en el mapa
            </p>
          </div>
        </div>

        <div className="flex items-center bg-[#F4F6FA] border border-slate-200/80 p-0.5 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'map'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>Mapa Interactivo</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('search')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'search'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Buscador y Catálogo</span>
          </button>
        </div>
      </div>

      {activeTab === 'map' && (
        <StructuresMapView
          structures={structures}
          isLoadingStructures={isLoadingMap}
          kindFilter={kindFilter}
          onKindFilterChange={setKindFilter}
          capacityFilter={capacityFilter}
          onCapacityFilterChange={setCapacityFilter}
          cargoFilter={cargoFilter}
          onCargoFilterChange={setCargoFilter}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onDiscoverStructures={handleDiscoverStructures}
          onSimulateRoute={onSelectRouteFromStructure}
          onOpenFullList={(res) => {
            setListModalOriginName(res.origin.name);
            setListModalResult(res);
            setListModalError(null);
            setListModalLoading(false);
            setListModalOpen(true);
          }}
          initialSelectedStructure={focusedStructureForMap}
          autoOpenConnectionsForInitial={autoOpenConnections}
          initialConnectionsResult={mapInitialConnections}
          initialHighlightConnectionId={mapInitialHighlightId}
          onConsumedInitialStructure={() => {
            setFocusedStructureForMap(null);
            setAutoOpenConnections(false);
            setMapInitialConnections(null);
            setMapInitialHighlightId(null);
          }}
        />
      )}

      {activeTab === 'search' && (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Search & AJAX Filters */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
                <form onSubmit={handleCatalogSearchSubmit} className="flex items-center gap-2 flex-1 max-w-xl">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar puerto, estación, aeropuerto, código IATA/LOCODE o ciudad..."
                      className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0] focus:ring-2 focus:ring-[#1A4CE0]/12"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isLoadingCatalog}
                    className="px-4 py-2 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] disabled:bg-blue-400 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {isLoadingCatalog ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Buscar</span>
                  </button>
                </form>

                <div className="flex items-center gap-1 overflow-x-auto pb-1 lg:pb-0">
                  {(
                    [
                      { id: 'all', label: 'Todos' },
                      { id: 'port', label: 'Puertos' },
                      { id: 'rail_terminal', label: 'Terminales de tren' },
                      { id: 'airport', label: 'Aeropuertos' },
                      { id: 'logistics_terminal', label: 'Terminales logísticas' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleCatalogFilterChange(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        kindFilter === tab.id
                          ? 'bg-[#1A4CE0] text-white'
                          : 'bg-[#F4F6FA] text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dynamic Capacity & Cargo Filters Row */}
              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-[#1A4CE0]" />
                  <span>Tráfico y carga:</span>
                </span>
                <select
                  value={capacityFilter}
                  onChange={(e) => handleCatalogCapacityChange(e.target.value)}
                  aria-label="Filtrar catálogo por tráfico o volumen"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                >
                  {dynamicCapacityOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  value={cargoFilter}
                  onChange={(e) =>
                    handleCatalogCargoChange(e.target.value as 'all' | CargoCapabilityTag)
                  }
                  aria-label="Filtrar catálogo por tipo de carga"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                >
                  {dynamicCargoOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {(capacityFilter !== 'all' || cargoFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setCapacityFilter('all');
                      setCargoFilter('all');
                      void fetchCatalogPage({
                        kind: kindFilter,
                        teuTier: 'all',
                        cargoFilter: 'all',
                        query: searchQuery,
                        offset: 0,
                        googlePageTokens: {},
                        append: false,
                      });
                    }}
                    className="text-xs font-semibold text-[#1A4CE0] hover:underline cursor-pointer"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            </div>

            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs">
                {errorMsg}
              </div>
            )}

            {/* Count Banner */}
            {!isLoadingCatalog && displayedCatalog.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-slate-600">
                <span className="tabular-nums">
                  Mostrando{' '}
                  <strong className="font-mono text-slate-900">
                    {displayedCatalog.length.toLocaleString('es-ES')}
                  </strong>{' '}
                  {catalogTotalCount > displayedCatalog.length ? (
                    <>
                      de{' '}
                      <strong className="font-mono text-slate-900">
                        {catalogTotalCount.toLocaleString('es-ES')}+
                      </strong>{' '}
                      infraestructuras indexadas
                    </>
                  ) : (
                    <>infraestructuras encontradas</>
                  )}
                </span>
                {catalogHasMore && (
                  <span className="text-xs text-slate-500">
                    Más resultados disponibles al final del listado
                  </span>
                )}
              </div>
            )}

            {/* Results Grid */}
            {isLoadingCatalog ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-slate-600">
                <Loader2 className="w-6 h-6 text-[#1A4CE0] animate-spin" />
                <span>Cargando catálogo global de puertos, aeropuertos y terminales...</span>
              </div>
            ) : displayedCatalog.length > 0 ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {displayedCatalog.map((hub) => {
                    const meta = STRUCTURE_KIND_META[hub.kind];
                    const Icon = getKindIcon(hub.kind);
                    const teuInfo = getStructureTeuInfo(hub);
                    const trafficMeta = getTrafficLevelMeta(teuInfo.teuTier);
                    const cargoSummary = teuInfo.cargoCapabilities
                      .slice(0, 4)
                      .map((tag) => CARGO_CAPABILITY_LABELS[tag] || tag)
                      .join(' · ');
                    return (
                      <div
                        key={hub.id}
                        className="bg-white rounded-xl border border-slate-200 hover:border-slate-300 p-4 flex flex-col justify-between transition-colors"
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span
                              className="inline-flex items-center gap-1.5 font-semibold"
                              style={{ color: meta.textDark }}
                            >
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                              <span>{hub.kindLabel}</span>
                            </span>
                            {hub.code && (
                              <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                                {hub.code}
                              </span>
                            )}
                          </div>

                          <div>
                            <h2 className="text-sm font-bold text-slate-900 leading-snug">
                              {hub.name}
                            </h2>
                            <p className="text-xs text-slate-500 flex items-center gap-1 mt-1">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{hub.address}</span>
                            </p>
                          </div>

                          <div className="grid grid-cols-2 divide-x divide-slate-100 border-y border-slate-100 py-2.5">
                            <div className="pr-3 min-w-0">
                              <div className="text-[11px] text-slate-500">Tráfico anual</div>
                              <div
                                className="text-xs font-semibold font-mono text-slate-900 tabular-nums truncate mt-0.5"
                                title={teuInfo.teuLabel}
                              >
                                {teuInfo.teuLabel}
                              </div>
                            </div>
                            <div className="pl-3 min-w-0">
                              <div className="text-[11px] text-slate-500">Nivel operativo</div>
                              <div
                                className="text-xs font-semibold truncate mt-0.5 inline-flex items-center gap-1.5 max-w-full"
                                style={{ color: trafficMeta.textColor }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: trafficMeta.textColor }}
                                />
                                <span className="truncate">{trafficMeta.shortLabel}</span>
                              </div>
                            </div>
                          </div>

                          {cargoSummary && (
                            <p className="text-[11px] text-slate-500 leading-snug">
                              <span className="font-medium text-slate-700">Carga:</span>{' '}
                              {cargoSummary}
                            </p>
                          )}

                          {hub.connectionsHint && (
                            <p className="text-[11px] text-slate-500 leading-snug">
                              {hub.connectionsHint}
                            </p>
                          )}
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenDropdownId((prev) => (prev === hub.id ? null : hub.id));
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <Network className="w-3.5 h-3.5" />
                              <span>Ver conexiones</span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 transition-transform ${
                                  openDropdownId === hub.id ? 'rotate-180' : ''
                                }`}
                              />
                            </button>

                            {openDropdownId === hub.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute left-0 bottom-full mb-1.5 w-52 rounded-xl bg-white border border-slate-200 shadow-lg py-1 z-30"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenDropdownId(null);
                                    setMapInitialConnections(null);
                                    setMapInitialHighlightId(null);
                                    setFocusedStructureForMap(hub);
                                    setAutoOpenConnections(true);
                                    setActiveTab('map');
                                  }}
                                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-[#EFF4FF] hover:text-[#1A4CE0] flex items-center gap-2 transition-colors cursor-pointer"
                                >
                                  <MapIcon className="w-3.5 h-3.5 text-[#1A4CE0]" />
                                  <span>Ver en mapa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleOpenConnectionsList(hub)}
                                  className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-[#EFF4FF] hover:text-[#1A4CE0] flex items-center gap-2 transition-colors cursor-pointer"
                                >
                                  <List className="w-3.5 h-3.5 text-[#1A4CE0]" />
                                  <span>Ver listado completo</span>
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onSelectRouteFromStructure(structureToPlacePoint(hub, 'origin'))
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors cursor-pointer"
                            >
                              <span>Simular</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>

                            {hub.googleMapsUri && (
                              <a
                                href={hub.googleMapsUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Abrir en Google Maps"
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#1A4CE0] hover:bg-slate-50"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagination Load More Footer */}
                {catalogHasMore && (
                  <div className="pt-2 pb-6 flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={handleLoadMoreCatalog}
                      disabled={isLoadingMoreCatalog}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-slate-200 hover:border-[#1A4CE0]/50 hover:text-[#1A4CE0] text-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-65"
                    >
                      {isLoadingMoreCatalog ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[#1A4CE0]" />
                          <span>Cargando nuevas infraestructuras...</span>
                        </>
                      ) : (
                        <>
                          <Building2 className="w-4 h-4 text-[#1A4CE0]" />
                          <span>Cargar más infraestructuras</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-16 bg-white rounded-xl border border-slate-200">
                <Building2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <h2 className="text-sm font-semibold text-slate-900">
                  No se encontraron infraestructuras
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Prueba buscando otra ciudad, puerto, estación o cambia los filtros.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <ConnectionsListModal
        isOpen={listModalOpen}
        isLoading={listModalLoading}
        errorMsg={listModalError}
        connectionsResult={listModalResult}
        originNameFallback={listModalOriginName}
        onClose={() => setListModalOpen(false)}
        onViewInMap={(res, highlightId) => {
          setListModalOpen(false);
          setMapInitialConnections(res);
          setMapInitialHighlightId(highlightId || null);
          setActiveTab('map');
        }}
        onSimulateConnection={(originHub, conn) => {
          setListModalOpen(false);
          onSelectRouteFromStructure(
            structureToPlacePoint(originHub, 'origin'),
            structureToPlacePoint(conn.toStructure, 'destination')
          );
        }}
      />
    </div>
  );
};
