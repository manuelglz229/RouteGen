import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Clock,
  Globe2,
  Loader2,
  Map as MapIcon,
  Plane,
  Search,
  Ship,
  TrainFront,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import {
  MODE_META,
  STRUCTURE_KIND_META,
  type CargoCapabilityTag,
  type LegMode,
  type StructureConnection,
  type StructureConnectionsResult,
  type TradeIntensity,
} from '../types/logistics';
import {
  getConnectionTeuInfo,
  getDynamicConnectionCapacityOptions,
  getDynamicConnectionCargoOptions,
  getDynamicConnectionTradeOptions,
  getStructureTeuInfo,
  TRADE_INTENSITY_META,
} from '../utils/teuMetadata';
import { formatDurationHuman } from './RouteComparator';
import { LiveNewsCheckCard, RiskAlertBadges } from './RouteRiskAndNewsPanel';

interface ConnectionsListModalProps {
  isOpen: boolean;
  isLoading: boolean;
  errorMsg: string | null;
  connectionsResult: StructureConnectionsResult | null;
  originNameFallback?: string;
  onClose: () => void;
  onViewInMap: (result: StructureConnectionsResult, highlightConnId?: string) => void;
  onSimulateConnection: (
    origin: StructureConnectionsResult['origin'],
    conn: StructureConnection
  ) => void;
}

function getModeIcon(mode: LegMode) {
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

export const ConnectionsListModal: React.FC<ConnectionsListModalProps> = ({
  isOpen,
  isLoading,
  errorMsg,
  connectionsResult,
  originNameFallback,
  onClose,
  onViewInMap,
  onSimulateConnection,
}) => {
  const [filterText, setFilterText] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | LegMode>('all');
  const [tradeFilter, setTradeFilter] = useState<'all' | TradeIntensity>('all');
  const [teuFilter, setTeuFilter] = useState<string>('all');
  const [cargoFilter, setCargoFilter] = useState<'all' | CargoCapabilityTag>('all');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [sortBy, setSortBy] = useState<'default' | 'distance' | 'duration' | 'name'>('default');

  useEffect(() => {
    if (!isOpen) return;
    setFilterText('');
    setModeFilter('all');
    setTradeFilter('all');
    setTeuFilter('all');
    setCargoFilter('all');
    setOnlyAlerts(false);
    setSortBy('default');
  }, [isOpen, connectionsResult?.origin.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const availableModes = useMemo(() => {
    if (!connectionsResult) return [];
    return Array.from(new Set(connectionsResult.connections.map((c) => c.mode)));
  }, [connectionsResult]);

  const modeScopedConnections = useMemo(() => {
    if (!connectionsResult) return [];
    if (modeFilter === 'all') return connectionsResult.connections;
    return connectionsResult.connections.filter((c) => c.mode === modeFilter);
  }, [connectionsResult, modeFilter]);

  const dynamicTradeOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionTradeOptions(modeScopedConnections, connectionsResult.origin);
  }, [connectionsResult, modeScopedConnections]);

  const dynamicCapOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionCapacityOptions(modeScopedConnections, connectionsResult.origin);
  }, [connectionsResult, modeScopedConnections]);

  const dynamicCargoOptions = useMemo(() => {
    if (!connectionsResult) return [];
    return getDynamicConnectionCargoOptions(modeScopedConnections, connectionsResult.origin);
  }, [connectionsResult, modeScopedConnections]);

  const alertCount = useMemo(() => {
    if (!connectionsResult) return 0;
    return connectionsResult.connections.filter((c) => (c.riskAlerts?.length ?? 0) > 0).length;
  }, [connectionsResult]);

  const filteredConnections = useMemo(() => {
    if (!connectionsResult) return [];
    const q = filterText.trim().toLowerCase();

    const list = connectionsResult.connections.filter((c) => {
      if (modeFilter !== 'all' && c.mode !== modeFilter) return false;
      if (onlyAlerts && (!c.riskAlerts || c.riskAlerts.length === 0)) return false;

      const teuInfo = getConnectionTeuInfo(c, connectionsResult.origin);
      if (tradeFilter !== 'all' && teuInfo.tradeIntensity !== tradeFilter) {
        return false;
      }
      if (teuFilter !== 'all') {
        if (teuFilter === 'mega' || teuFilter === 'major' || teuFilter === 'regional') {
          if (teuInfo.teuTier !== teuFilter) return false;
        } else if (teuInfo.vesselTeuBand !== teuFilter) {
          return false;
        }
      }
      if (cargoFilter !== 'all' && !teuInfo.cargoCapabilities.includes(cargoFilter)) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        c.toStructure.name,
        c.toStructure.code || '',
        c.toStructure.city || '',
        c.toStructure.country || '',
        c.detail,
        teuInfo.vesselTeuLabel,
        teuInfo.tradeVolumeLabel,
        teuInfo.frequencyLabel,
        ...(c.airlines || []),
        ...(c.passages || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (sortBy === 'distance') {
      return [...list].sort((a, b) => a.distanceKm - b.distanceKm);
    }
    if (sortBy === 'duration') {
      return [...list].sort((a, b) => a.durationHours - b.durationHours);
    }
    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.toStructure.name.localeCompare(b.toStructure.name, 'es'));
    }
    return list;
  }, [
    connectionsResult,
    filterText,
    modeFilter,
    tradeFilter,
    teuFilter,
    cargoFilter,
    onlyAlerts,
    sortBy,
  ]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5">
      <div className="bg-white w-full max-w-6xl h-[92vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200/80 flex items-start justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0 space-y-1">
            {connectionsResult ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-bold text-white"
                    style={{
                      backgroundColor:
                        STRUCTURE_KIND_META[connectionsResult.origin.kind].color,
                    }}
                  >
                    {connectionsResult.origin.kindLabel}
                  </span>
                  {connectionsResult.origin.code && (
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-800">
                      {connectionsResult.origin.code}
                    </span>
                  )}
                  <span className="text-xs font-semibold text-[#1A4CE0] bg-[#EFF4FF] px-2.5 py-0.5 rounded-md">
                    {connectionsResult.connections.length.toLocaleString('es-ES')} conexiones
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug truncate">
                  Todas las conexiones desde {connectionsResult.origin.name}
                </h2>
                <p className="text-xs text-slate-500">{connectionsResult.summary}</p>
              </>
            ) : (
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Cargando conexiones desde {originNameFallback || 'infraestructura'}...
                </h2>
                <p className="text-xs text-slate-500">
                  Calculando todas las conexiones directas y corredores reales disponibles
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {connectionsResult && (
              <button
                type="button"
                onClick={() => onViewInMap(connectionsResult)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EFF4FF] hover:bg-[#E1EAFF] text-[#1A4CE0] text-xs font-semibold transition-colors cursor-pointer"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Ver todas en mapa</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar listado de conexiones"
              className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-xs text-slate-600">
            <Loader2 className="w-7 h-7 animate-spin text-[#1A4CE0]" />
            <span>Calculando todas las conexiones disponibles sin límites...</span>
          </div>
        ) : errorMsg ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 text-center space-y-2">
              <p className="font-semibold">{errorMsg}</p>
            </div>
          </div>
        ) : connectionsResult ? (
          <>
            {/* Search + Filters + AI News Toolbar */}
            <div className="px-4 sm:px-6 py-3 bg-[#F8FAFC] border-b border-slate-200/70 space-y-2.5 shrink-0">
              <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
                <div className="relative flex-1 max-w-xl">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Buscar destino, ciudad, país, código IATA/LOCODE, aerolínea o canal..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0] focus:ring-2 focus:ring-[#1A4CE0]/15"
                  />
                  {filterText && (
                    <button
                      type="button"
                      onClick={() => setFilterText('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {availableModes.length > 1 && (
                    <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setModeFilter('all');
                          setTradeFilter('all');
                          setTeuFilter('all');
                          setCargoFilter('all');
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          modeFilter === 'all'
                            ? 'bg-[#1A4CE0] text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Todos
                      </button>
                      {availableModes.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setModeFilter(m);
                            setTradeFilter('all');
                            setTeuFilter('all');
                            setCargoFilter('all');
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            modeFilter === m
                              ? 'bg-[#1A4CE0] text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {MODE_META[m].label}
                        </button>
                      ))}
                    </div>
                  )}

                  {alertCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setOnlyAlerts((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer ${
                        onlyAlerts
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Con alertas ({alertCount})</span>
                    </button>
                  )}

                  <select
                    value={tradeFilter}
                    onChange={(e) => setTradeFilter(e.target.value as 'all' | TradeIntensity)}
                    aria-label="Filtrar por nivel de comercio"
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    {dynamicTradeOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={teuFilter}
                    onChange={(e) => setTeuFilter(e.target.value)}
                    aria-label="Filtrar por capacidad o unidad"
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    {dynamicCapOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={cargoFilter}
                    onChange={(e) =>
                      setCargoFilter(e.target.value as 'all' | CargoCapabilityTag)
                    }
                    aria-label="Filtrar por tipo de carga"
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    {dynamicCargoOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as 'default' | 'distance' | 'duration' | 'name')
                    }
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#1A4CE0] cursor-pointer"
                  >
                    <option value="default">Orden: Relevancia</option>
                    <option value="distance">Menor distancia</option>
                    <option value="duration">Menor duración</option>
                    <option value="name">Nombre A–Z</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Mostrando{' '}
                  <strong className="font-mono text-slate-900">
                    {filteredConnections.length.toLocaleString('es-ES')}
                  </strong>{' '}
                  de{' '}
                  <strong className="font-mono text-slate-900">
                    {connectionsResult.connections.length.toLocaleString('es-ES')}
                  </strong>{' '}
                  conexiones
                </span>

                <div className="w-full sm:w-auto sm:min-w-[290px]">
                  <LiveNewsCheckCard
                    originLabel={connectionsResult.origin.name}
                    destinationLabel="corredores internacionales conectados"
                    mode={availableModes.length === 1 ? availableModes[0] : 'multimodal'}
                    resetKey={`modal-${connectionsResult.origin.id}`}
                    compact
                  />
                </div>
              </div>
            </div>

            {/* Full Scrollable Connections List */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {filteredConnections.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <Globe2 className="w-9 h-9 text-slate-300 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">
                    No hay conexiones que coincidan con el filtro
                  </p>
                  <p className="text-xs text-slate-500">
                    Prueba borrando el texto de búsqueda o cambiando el modo de transporte.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredConnections.map((conn) => {
                    const ModeIcon = getModeIcon(conn.mode);
                    const modeMeta = MODE_META[conn.mode];
                    return (
                      <div
                        key={conn.id}
                        className="rounded-2xl border border-slate-200/90 hover:border-slate-300 bg-white p-3.5 shadow-2xs flex flex-col justify-between gap-2.5 transition-all"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-white"
                              style={{ backgroundColor: modeMeta.color }}
                            >
                              <ModeIcon className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                                  {conn.toStructure.name}
                                </span>
                                {conn.toStructure.code && (
                                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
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

                        <p className="text-[11px] text-slate-600 leading-snug">{conn.detail}</p>

                        {(() => {
                          const teuInfo = getConnectionTeuInfo(conn, connectionsResult.origin);
                          const destTeu = getStructureTeuInfo(conn.toStructure);
                          const tradeMeta = TRADE_INTENSITY_META[teuInfo.tradeIntensity];
                          return (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: tradeMeta.bgColor,
                                    color: tradeMeta.textColor,
                                    borderColor: tradeMeta.borderColor,
                                  }}
                                >
                                  <TrendingUp className="w-2.5 h-2.5" />
                                  <span>{tradeMeta.shortLabel}</span>
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-semibold">
                                  {teuInfo.capacityEquivalentLabel}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200/80 text-slate-700 text-[10px] font-medium">
                                  <CalendarClock className="w-2.5 h-2.5 text-slate-500" />
                                  <span>{teuInfo.frequencyLabel}</span>
                                </span>
                                {typeof destTeu.annualTeuMillions === 'number' && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#EFF4FF] text-[#1A4CE0] text-[10px] font-semibold font-mono">
                                    ~{destTeu.annualTeuMillions.toLocaleString('es-ES')}M TEU/año
                                  </span>
                                )}
                                {teuInfo.cargoCapabilities.slice(0, 4).map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 text-[9px] font-bold"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })()}

                        {conn.riskAlerts && conn.riskAlerts.length > 0 && (
                          <RiskAlertBadges alerts={conn.riskAlerts} compact />
                        )}

                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <span
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-md"
                            style={{
                              backgroundColor: modeMeta.bgLight,
                              color: modeMeta.textDark,
                            }}
                          >
                            {conn.modeLabel}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onViewInMap(connectionsResult, conn.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#EFF4FF] hover:bg-[#E1EAFF] text-[#1A4CE0] text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              <MapIcon className="w-3 h-3" />
                              <span>Ver en mapa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onSimulateConnection(connectionsResult.origin, conn)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 hover:bg-[#1A4CE0] text-white text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              <span>Simular</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
