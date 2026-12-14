import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Boxes,
  CarFront,
  Check,
  ChevronDown,
  Container,
  Cpu,
  Droplets,
  Flame,
  Info,
  Layers,
  Leaf,
  Loader2,
  Maximize2,
  Mountain,
  Navigation,
  Package,
  Pill,
  Plane,
  Scale,
  ShieldCheck,
  Ship,
  SlidersHorizontal,
  Snowflake,
  TrainFront,
  Truck,
} from 'lucide-react';
import {
  CARGO_TYPE_META,
  LOAD_TYPE_META,
  type CargoSpec,
  type CargoType,
  type PlacePoint,
  type ShipmentLoadType,
  type TransportMode,
} from '../types/logistics';
import {
  computeChargeableWeightKg,
  formatContainerEquivalent,
} from '../providers/costAndEmissions';
import { PlaceAutocompleteInput, resolvePlaceByTextQuery } from './PlaceAutocompleteInput';
import {
  RA2_INCOTERMS,
  SEA_ONLY_INCOTERMS,
  type Ra2IncotermCode,
} from '../data/ra2Cases';
import {
  evaluateSimulatorIncotermEligibility,
  type SimulatorIncotermEligibilitySummary,
} from '../utils/incotermRouteOverlay';
import { evaluateSmartLogisticsAdvisor } from '../utils/logisticsAdvisor';

interface RouteFormScreenProps {
  origin: PlacePoint | null;
  destination: PlacePoint | null;
  originText: string;
  destinationText: string;
  onOriginTextChange: (t: string) => void;
  onDestinationTextChange: (t: string) => void;
  onOriginChange: (p: PlacePoint | null) => void;
  onDestinationChange: (p: PlacePoint | null) => void;
  cargo: CargoSpec;
  onCargoChange: (c: CargoSpec) => void;
  focusMode: TransportMode | 'all';
  onFocusModeChange: (m: TransportMode | 'all') => void;
  onCalculate: () => void;
  validationError: string | null;
  hasExistingResults: boolean;
  onViewExistingResults: () => void;
  selectedIncoterm?: Ra2IncotermCode | null;
  onSelectIncoterm?: (code: Ra2IncotermCode | null) => void;
  incotermEligibility?: SimulatorIncotermEligibilitySummary;
  incotermNotice?: string | null;
}

const CORRIDOR_PRESETS = [
  { label: 'Madrid → Rotterdam', originQuery: 'Madrid, España', destQuery: 'Rotterdam, Países Bajos' },
  { label: 'Valencia → Nueva York', originQuery: 'Valencia, España', destQuery: 'New York, USA' },
  { label: 'Barcelona → Shanghái', originQuery: 'Barcelona, España', destQuery: 'Shanghai, China' },
  { label: 'Zaragoza → Duisburg', originQuery: 'Zaragoza, España', destQuery: 'Duisburg, Alemania' },
];

const CORE_LOAD_TYPES: ShipmentLoadType[] = [
  'auto',
  'FCL',
  'LCL',
  'FTL',
  'LTL',
  'AIR_EXPRESS',
];

const SPECIALTY_LOAD_TYPES: ShipmentLoadType[] = [
  'DRY_BULK',
  'LIQUID_BULK',
  'BREAKBULK',
  'RORO',
];

function getCargoTypeIcon(type: CargoType): React.ComponentType<{ className?: string }> {
  switch (type) {
    case 'general':
      return Package;
    case 'perishable':
      return Leaf;
    case 'refrigerated':
      return Snowflake;
    case 'pharma':
      return Pill;
    case 'hazmat':
      return Flame;
    case 'heavy_bulk':
      return Mountain;
    case 'liquid_bulk':
      return Droplets;
    case 'oversized':
      return Maximize2;
    case 'automotive':
      return CarFront;
    case 'high_value':
      return ShieldCheck;
  }
}

function getLoadTypeIcon(loadType: ShipmentLoadType): React.ComponentType<{ className?: string }> {
  switch (loadType) {
    case 'auto':
      return SlidersHorizontal;
    case 'FCL':
      return Container;
    case 'LCL':
      return Boxes;
    case 'FTL':
      return Truck;
    case 'LTL':
      return Package;
    case 'AIR_EXPRESS':
      return Plane;
    case 'DRY_BULK':
      return Mountain;
    case 'LIQUID_BULK':
      return Droplets;
    case 'BREAKBULK':
      return Maximize2;
    case 'RORO':
      return CarFront;
  }
}

function getFocusModeLabel(mode: TransportMode | 'all'): string {
  if (mode === 'road') return 'Carretera';
  if (mode === 'rail') return 'Ferrocarril';
  if (mode === 'sea') return 'Marítimo';
  if (mode === 'air') return 'Aéreo';
  return 'Todas';
}

export const RouteFormScreen: React.FC<RouteFormScreenProps> = ({
  origin,
  destination,
  originText,
  destinationText,
  onOriginTextChange,
  onDestinationTextChange,
  onOriginChange,
  onDestinationChange,
  cargo,
  onCargoChange,
  focusMode,
  onFocusModeChange,
  onCalculate,
  validationError,
  hasExistingResults,
  onViewExistingResults,
  selectedIncoterm = null,
  onSelectIncoterm,
  incotermEligibility,
  incotermNotice,
}) => {
  const placesLib = useMapsLibrary('places');
  const [loadingPreset, setLoadingPreset] = useState<string | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [cargoDropdownOpen, setCargoDropdownOpen] = useState<boolean>(false);
  const [otherLoadDropdownOpen, setOtherLoadDropdownOpen] = useState<boolean>(false);

  const cargoDropdownRef = useRef<HTMLDivElement>(null);
  const otherLoadDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cargoDropdownOpen && !otherLoadDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        cargoDropdownOpen &&
        cargoDropdownRef.current &&
        !cargoDropdownRef.current.contains(e.target as Node)
      ) {
        setCargoDropdownOpen(false);
      }
      if (
        otherLoadDropdownOpen &&
        otherLoadDropdownRef.current &&
        !otherLoadDropdownRef.current.contains(e.target as Node)
      ) {
        setOtherLoadDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCargoDropdownOpen(false);
        setOtherLoadDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cargoDropdownOpen, otherLoadDropdownOpen]);

  const resolvedEligibility = useMemo(
    () =>
      incotermEligibility ||
      evaluateSimulatorIncotermEligibility({
        origin,
        destination,
        loadType: cargo.loadType,
        focusMode,
        selectedIncoterm,
      }),
    [incotermEligibility, origin, destination, cargo.loadType, focusMode, selectedIncoterm]
  );

  const advisor = useMemo(
    () => evaluateSmartLogisticsAdvisor({ origin, destination, cargo }),
    [origin, destination, cargo]
  );

  const checkLoadDisabledByIncoterm = (
    lt: ShipmentLoadType
  ): { disabled: boolean; reason?: string } => {
    const meta = LOAD_TYPE_META[lt];
    const isSeaInc = Boolean(
      selectedIncoterm && SEA_ONLY_INCOTERMS.includes(selectedIncoterm)
    );
    if (isSeaInc) {
      if (lt === 'FTL' || lt === 'LTL' || lt === 'AIR_EXPRESS') {
        return {
          disabled: true,
          reason: `Incoterm ${selectedIncoterm} es exclusivamente marítimo y no aplica a ${meta.shortLabel}.`,
        };
      }
      if (
        selectedIncoterm === 'FAS' &&
        (lt === 'FCL' || lt === 'LCL' || lt === 'RORO')
      ) {
        return {
          disabled: true,
          reason: `Incoterm FAS no procede para ${meta.shortLabel}; usa graneles o Breakbulk.`,
        };
      }
    } else if (selectedIncoterm === 'EXW') {
      if (lt === 'FCL' || lt === 'LCL' || lt === 'AIR_EXPRESS') {
        return {
          disabled: true,
          reason: `Incoterm EXW no aplica a ${meta.shortLabel}; usa FCA.`,
        };
      }
    }
    return { disabled: false };
  };

  const handleApplyRecommendation = () => {
    onCargoChange({
      ...cargo,
      loadType: advisor.recommendedLoadType,
    });
    if (onSelectIncoterm) {
      onSelectIncoterm(advisor.recommendedIncoterm);
    }
    onFocusModeChange(advisor.recommendedFocusMode);
    setOtherLoadDropdownOpen(false);
  };

  const isRecommendationApplied =
    cargo.loadType === advisor.recommendedLoadType &&
    (!onSelectIncoterm || selectedIncoterm === advisor.recommendedIncoterm) &&
    focusMode === advisor.recommendedFocusMode;

  const handleSwap = () => {
    const prevO = origin;
    const prevD = destination;
    const prevOText = originText;
    const prevDText = destinationText;
    onOriginChange(prevD);
    onDestinationChange(prevO);
    onOriginTextChange(prevDText);
    onDestinationTextChange(prevOText);
  };

  const handlePresetClick = async (preset: (typeof CORRIDOR_PRESETS)[number]) => {
    setLoadingPreset(preset.label);
    setPresetError(null);
    try {
      const [o, d] = await Promise.all([
        resolvePlaceByTextQuery(placesLib, preset.originQuery, 'origin'),
        resolvePlaceByTextQuery(placesLib, preset.destQuery, 'destination'),
      ]);
      if (o && d) {
        onOriginChange(o);
        onDestinationChange(d);
        onOriginTextChange(o.name);
        onDestinationTextChange(d.name);
        onCargoChange({
          ...cargo,
          routeName: preset.label,
        });
      } else {
        setPresetError('No se pudo geocodificar el corredor con Places API.');
      }
    } catch {
      setPresetError('Error al consultar Google Places API para el corredor.');
    } finally {
      setLoadingPreset(null);
    }
  };

  const airChargeableKg = computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'air');
  const containerEq = formatContainerEquivalent(cargo.weightKg, cargo.volumeM3, cargo.loadType);
  const canCalculate =
    (Boolean(origin) || originText.trim().length >= 2) &&
    (Boolean(destination) || destinationText.trim().length >= 2);

  const ActiveCargoIcon = getCargoTypeIcon(cargo.cargoType);
  const ActiveLoadIcon = getLoadTypeIcon(cargo.loadType);
  const RecommendedLoadIcon = getLoadTypeIcon(advisor.recommendedLoadType);
  const isSpecialtySelected = SPECIALTY_LOAD_TYPES.includes(cargo.loadType);
  const ActiveSpecialtyIcon = isSpecialtySelected
    ? getLoadTypeIcon(cargo.loadType)
    : Layers;

  const modeButtons: Array<{
    key: TransportMode | 'all';
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'all', label: 'Todas', Icon: Layers },
    { key: 'road', label: 'Carretera', Icon: Truck },
    { key: 'rail', label: 'Ferrocarril', Icon: TrainFront },
    { key: 'sea', label: 'Marítimo', Icon: Ship },
    { key: 'air', label: 'Aéreo', Icon: Plane },
  ];

  return (
    <main className="flex-1 overflow-y-auto bg-[#F4F6FA] py-6 sm:py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 sm:p-8 space-y-6">
          {/* Card Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Nueva simulación de ruta internacional
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Define origen y destino, caracteriza tu mercancía y aplica el empaquetado e Incoterm óptimos.
              </p>
            </div>

            {hasExistingResults && (
              <button
                type="button"
                onClick={onViewExistingResults}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF4FF] hover:bg-[#E1EAFF] text-[#1A4CE0] text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span>Ver mapa calculado</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Route Name & Departure Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="route-name" className="block text-xs font-medium text-slate-600 mb-1.5">
                Nombre / Referencia de envío
              </label>
              <input
                id="route-name"
                type="text"
                value={cargo.routeName}
                onChange={(e) => onCargoChange({ ...cargo, routeName: e.target.value })}
                placeholder="Ej. Exp-2026-RTM"
                className="w-full bg-[#F8FAFC] text-slate-900 placeholder:text-slate-400 text-sm font-medium rounded-lg px-3.5 py-2.5 border border-slate-200 focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1A4CE0]/12 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="dep-date" className="block text-xs font-medium text-slate-600 mb-1.5">
                Fecha prevista de salida
              </label>
              <input
                id="dep-date"
                type="date"
                value={cargo.departureDate}
                onChange={(e) => onCargoChange({ ...cargo, departureDate: e.target.value })}
                className="w-full bg-[#F8FAFC] text-slate-900 text-sm font-medium rounded-lg px-3.5 py-2.5 border border-slate-200 focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1A4CE0]/12 transition-colors tabular-nums"
              />
            </div>
          </div>

          {/* 0. Origin & Destination Block */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Origen y destino del corredor
              </span>
              <button
                type="button"
                onClick={handleSwap}
                disabled={!origin && !destination && !originText && !destinationText}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A4CE0] hover:text-[#153DB8] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                <span>Invertir puntos</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <PlaceAutocompleteInput
                id="origin-input"
                label="Ubicación de salida"
                placeholder="Ciudad, puerto o polígono..."
                value={origin}
                textValue={originText}
                onTextChange={onOriginTextChange}
                onSelect={onOriginChange}
                dotColor="#1A4CE0"
              />

              <PlaceAutocompleteInput
                id="destination-input"
                label="Ubicación de llegada"
                placeholder="Ciudad, puerto o destino final..."
                value={destination}
                textValue={destinationText}
                onTextChange={onDestinationTextChange}
                onSelect={onDestinationChange}
                dotColor="#111827"
              />
            </div>

            {/* Quick Corridor Presets */}
            <div className="pt-1">
              <span className="block text-[11px] font-medium text-slate-500 mb-2">
                Corredores internacionales frecuentes:
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {CORRIDOR_PRESETS.map((preset) => {
                  const isBusy = loadingPreset === preset.label;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={Boolean(loadingPreset)}
                      onClick={() => void handlePresetClick(preset)}
                      className="text-left px-3 py-2 rounded-lg border border-slate-200/80 bg-[#F8FAFC] hover:bg-[#EFF4FF] hover:border-[#1A4CE0]/30 hover:text-[#1A4CE0] text-slate-700 text-xs font-medium transition-colors truncate flex items-center justify-between gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <span className="truncate">{preset.label}</span>
                      {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#1A4CE0]" />}
                    </button>
                  );
                })}
              </div>
              {presetError && <p className="text-xs text-red-600 mt-1.5">{presetError}</p>}
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 1. Product / Cargo Type, Weight & Volume FIRST */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                1. Producto y dimensiones de la carga
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                Densidad: {advisor.densityKgPerM3.toLocaleString('es-ES')} kg/m³
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              {/* Custom Icon Dropdown for Cargo Type */}
              <div className="sm:col-span-6 relative" ref={cargoDropdownRef}>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Tipo de mercancía
                </label>
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={cargoDropdownOpen}
                  onClick={() => setCargoDropdownOpen((prev) => !prev)}
                  className="w-full bg-[#F8FAFC] hover:bg-white text-slate-900 text-sm font-medium rounded-lg px-3 py-2 border border-slate-200 focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1A4CE0]/12 transition-colors flex items-center justify-between gap-2.5 cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-md bg-white border border-slate-200 text-[#1A4CE0] flex items-center justify-center shrink-0">
                      <ActiveCargoIcon className="w-4 h-4" />
                    </span>
                    <span className="truncate font-semibold text-slate-900">
                      {CARGO_TYPE_META[cargo.cargoType].label}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-150 ${
                      cargoDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {cargoDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Seleccionar tipo de mercancía"
                    className="absolute left-0 right-0 sm:w-[440px] top-full mt-1.5 z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-2 grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-80 overflow-y-auto"
                  >
                    {(Object.keys(CARGO_TYPE_META) as CargoType[]).map((type) => {
                      const meta = CARGO_TYPE_META[type];
                      const TypeIcon = getCargoTypeIcon(type);
                      const selected = cargo.cargoType === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            onCargoChange({ ...cargo, cargoType: type });
                            setCargoDropdownOpen(false);
                          }}
                          className={`flex items-start gap-2.5 p-2 rounded-lg text-left transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#EFF4FF] text-[#1A4CE0]'
                              : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                              selected
                                ? 'bg-[#1A4CE0] text-white'
                                : 'bg-[#F4F6FA] text-slate-600'
                            }`}
                          >
                            <TypeIcon className="w-3.5 h-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold leading-snug">
                              {meta.label}
                            </span>
                            <span className="block text-[11px] text-slate-500 leading-snug mt-0.5 line-clamp-2">
                              {meta.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="cargo-weight" className="block text-xs font-medium text-slate-600 mb-1.5">
                  Peso bruto (kg)
                </label>
                <input
                  id="cargo-weight"
                  type="number"
                  min={50}
                  max={500000}
                  step={50}
                  value={cargo.weightKg}
                  onChange={(e) =>
                    onCargoChange({
                      ...cargo,
                      weightKg: Math.max(1, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full bg-[#F8FAFC] text-slate-900 text-sm font-medium rounded-lg px-3.5 py-2.5 border border-slate-200 focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1A4CE0]/12 transition-colors tabular-nums font-mono"
                />
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="cargo-volume" className="block text-xs font-medium text-slate-600 mb-1.5">
                  Volumen (m³)
                </label>
                <input
                  id="cargo-volume"
                  type="number"
                  min={0.5}
                  max={1000}
                  step={0.5}
                  value={cargo.volumeM3}
                  onChange={(e) =>
                    onCargoChange({
                      ...cargo,
                      volumeM3: Math.max(0.1, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full bg-[#F8FAFC] text-slate-900 text-sm font-medium rounded-lg px-3.5 py-2.5 border border-slate-200 focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1A4CE0]/12 transition-colors tabular-nums font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 tabular-nums">
              <span>{CARGO_TYPE_META[cargo.cargoType].description}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700">{containerEq}</span>
              <span aria-hidden="true">·</span>
              <span>Tasable aéreo: {airChargeableKg.toLocaleString('es-ES')} kg</span>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 2. Algorithmic Suggestion + Packaging / Logistics Modality */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                2. Empaquetado y modalidad logística
              </h2>
              <span className="text-xs text-slate-500">
                Calculado según mercancía, peso, volumen y corredor
              </span>
            </div>

            {/* Algorithmic Smart Recommendation Strip */}
            <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#EFF4FF] border border-[#1A4CE0]/20 text-[#1A4CE0] flex items-center justify-center shrink-0">
                  <RecommendedLoadIcon className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#1A4CE0]">
                      <Cpu className="w-3.5 h-3.5" />
                      <span>Sugerencia algorítmica</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-bold text-slate-900">{advisor.packagingLabel}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono font-semibold text-slate-700">
                      Incoterm {advisor.recommendedIncoterm}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      Modo {getFocusModeLabel(advisor.recommendedFocusMode)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {advisor.rationale}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleApplyRecommendation}
                disabled={isRecommendationApplied}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 transition-colors ${
                  isRecommendationApplied
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800 cursor-default'
                    : 'bg-[#1A4CE0] hover:bg-[#153DB8] text-white cursor-pointer'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isRecommendationApplied ? 'Sugerencia aplicada' : 'Aplicar sugerencia'}</span>
              </button>
            </div>

            {/* 6 Core Modalities + Clean "Otros" Dropdown */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {CORE_LOAD_TYPES.map((lt) => {
                  const meta = LOAD_TYPE_META[lt];
                  const Icon = getLoadTypeIcon(lt);
                  const active = cargo.loadType === lt;
                  const isSuggested = advisor.recommendedLoadType === lt;
                  const lockCheck = checkLoadDisabledByIncoterm(lt);
                  return (
                    <button
                      key={lt}
                      type="button"
                      disabled={lockCheck.disabled}
                      title={lockCheck.reason || meta.description}
                      onClick={() => onCargoChange({ ...cargo, loadType: lt })}
                      className={`p-2.5 rounded-lg border text-left transition-colors flex flex-col justify-between gap-2 ${
                        lockCheck.disabled
                          ? 'bg-slate-100 border-slate-200 text-slate-400 opacity-55 cursor-not-allowed'
                          : active
                            ? 'bg-[#EFF4FF] border-[#1A4CE0] text-[#1A4CE0] ring-1 ring-[#1A4CE0]/20 cursor-pointer'
                            : 'bg-[#F8FAFC] border-slate-200/80 text-slate-700 hover:bg-white hover:border-slate-300 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <Icon className="w-4 h-4 shrink-0" />
                        {isSuggested && !lockCheck.disabled && (
                          <span className="text-[10px] font-bold text-[#1A4CE0]">
                            Sugerido
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{meta.shortLabel}</div>
                        <div className="text-[10px] opacity-80 truncate mt-0.5">{meta.scope}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* "Otros" Specialty Load Modalities Dropdown */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-0.5">
                <div className="relative" ref={otherLoadDropdownRef}>
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={otherLoadDropdownOpen}
                    onClick={() => setOtherLoadDropdownOpen((prev) => !prev)}
                    className={`w-full sm:w-auto px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center justify-between gap-3 cursor-pointer ${
                      isSpecialtySelected
                        ? 'bg-[#EFF4FF] border-[#1A4CE0] text-[#1A4CE0] ring-1 ring-[#1A4CE0]/20'
                        : advisor.isSpecialtyLoad
                          ? 'bg-white border-[#1A4CE0]/40 text-slate-800 hover:border-[#1A4CE0]'
                          : 'bg-[#F8FAFC] border-slate-200 text-slate-700 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <ActiveSpecialtyIcon className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {isSpecialtySelected
                          ? `Otros: ${LOAD_TYPE_META[cargo.loadType].shortLabel}`
                          : 'Otros (Granel sólido, líquido, Breakbulk, Ro-Ro)'}
                      </span>
                      {advisor.isSpecialtyLoad && !isSpecialtySelected && (
                        <span className="text-[10px] font-bold text-[#1A4CE0] shrink-0">
                          · Sugerido: {LOAD_TYPE_META[advisor.recommendedLoadType].shortLabel}
                        </span>
                      )}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                        otherLoadDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {otherLoadDropdownOpen && (
                    <div
                      role="listbox"
                      aria-label="Otras modalidades de carga especializadas"
                      className="absolute left-0 bottom-full sm:bottom-auto sm:top-full mb-1.5 sm:mb-0 sm:mt-1.5 w-full sm:w-[420px] z-30 bg-white border border-slate-200 rounded-xl shadow-lg p-2 space-y-1"
                    >
                      <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500">
                        Cargas especiales (Graneles, Proyecto y Carga Rodada)
                      </div>
                      {SPECIALTY_LOAD_TYPES.map((lt) => {
                        const meta = LOAD_TYPE_META[lt];
                        const Icon = getLoadTypeIcon(lt);
                        const active = cargo.loadType === lt;
                        const isSuggested = advisor.recommendedLoadType === lt;
                        const lockCheck = checkLoadDisabledByIncoterm(lt);
                        return (
                          <button
                            key={lt}
                            type="button"
                            role="option"
                            aria-selected={active}
                            disabled={lockCheck.disabled}
                            title={lockCheck.reason || meta.description}
                            onClick={() => {
                              onCargoChange({ ...cargo, loadType: lt });
                              setOtherLoadDropdownOpen(false);
                            }}
                            className={`w-full flex items-start gap-3 p-2 rounded-lg text-left transition-colors ${
                              lockCheck.disabled
                                ? 'bg-slate-50 text-slate-400 opacity-60 cursor-not-allowed'
                                : active
                                  ? 'bg-[#EFF4FF] text-[#1A4CE0] cursor-pointer'
                                  : 'hover:bg-slate-50 text-slate-800 cursor-pointer'
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                                active
                                  ? 'bg-[#1A4CE0] text-white'
                                  : 'bg-[#F4F6FA] text-slate-700'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold">{meta.shortLabel}</span>
                                <span className="text-[11px] font-medium text-slate-500">
                                  {isSuggested && !lockCheck.disabled
                                    ? 'Sugerido por algoritmo'
                                    : meta.scope}
                                </span>
                              </span>
                              <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">
                                {lockCheck.disabled ? lockCheck.reason : meta.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-600 min-w-0">
                  <ActiveLoadIcon className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />
                  <span className="truncate">
                    <strong className="text-slate-800">{LOAD_TYPE_META[cargo.loadType].label}:</strong>{' '}
                    {LOAD_TYPE_META[cargo.loadType].description}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* 3. Incoterm 2020 AFTER Origin/Dest, Product, and Packaging */}
          {onSelectIncoterm && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                  <Scale className="w-4 h-4 text-[#1A4CE0]" />
                  <span>3. Incoterm 2020 aplicable a la operación</span>
                </h2>
                <span className="text-xs font-mono font-semibold text-[#1A4CE0]">
                  {selectedIncoterm ? `Activo: ${selectedIncoterm}` : `Sugerido: ${advisor.recommendedIncoterm}`}
                </span>
              </div>

              {incotermNotice && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>{incotermNotice}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectIncoterm(null)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    selectedIncoterm === null
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-[#F3F5F8] border-transparent text-slate-700 hover:bg-white hover:border-slate-200'
                  }`}
                >
                  Sin Incoterm
                </button>
                {RA2_INCOTERMS.map((inc) => {
                  const active = selectedIncoterm === inc.code;
                  const elig = resolvedEligibility.byCode[inc.code];
                  const allowed = elig ? elig.allowed : true;
                  const isAdvisorPick = advisor.recommendedIncoterm === inc.code && allowed;
                  return (
                    <button
                      key={inc.code}
                      type="button"
                      disabled={!allowed}
                      title={
                        !allowed
                          ? elig.reason
                          : elig?.expertTip ||
                            (isAdvisorPick
                              ? `Recomendado para ${LOAD_TYPE_META[cargo.loadType].shortLabel} en esta ruta`
                              : `Aplicar ${inc.code}`)
                      }
                      onClick={() => onSelectIncoterm(inc.code)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-bold transition-colors whitespace-nowrap ${
                        !allowed
                          ? 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-55 cursor-not-allowed'
                          : active
                            ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white shadow-xs cursor-pointer'
                            : isAdvisorPick
                              ? 'bg-[#EFF4FF] border-[#1A4CE0]/40 text-[#1A4CE0] hover:bg-[#E1EAFF] cursor-pointer'
                              : 'bg-[#F3F5F8] border-transparent text-slate-700 hover:bg-white hover:border-slate-200 cursor-pointer'
                      }`}
                    >
                      {inc.code}
                      {isAdvisorPick && !active ? ' *' : ''}
                    </button>
                  );
                })}
              </div>

              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80 text-xs text-slate-600 space-y-1">
                <div className="flex items-start gap-2 text-slate-800 font-medium">
                  <Info className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0 mt-0.5" />
                  <span>
                    {resolvedEligibility.recommendedHint}{' '}
                    <span className="text-[#1A4CE0] font-semibold">
                      (*Sugerido: {advisor.recommendedIncoterm}
                      {advisor.alternativeIncoterms.length > 0
                        ? ` · alt. ${advisor.alternativeIncoterms.join(', ')}`
                        : ''}
                      )
                    </span>
                  </span>
                </div>
                {resolvedEligibility.activeTip && (
                  <div className="text-amber-800 font-medium pl-5">
                    {resolvedEligibility.activeTip}
                  </div>
                )}
                {resolvedEligibility.blockedItems.length > 0 && (
                  <div className="text-[11px] text-slate-500 pl-5 leading-snug">
                    <strong className="text-slate-700">No disponibles aquí:</strong>{' '}
                    {resolvedEligibility.blockedItems.map((b) => b.code).join(', ')} —{' '}
                    {resolvedEligibility.blockedItems[0].reason}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. Mode Focus & Road Routing Preferences */}
          <div className="border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900">
                4. Modo prioritario y parámetros viales
              </span>
              <span className="text-xs text-slate-500">
                Comparará alternativas compatibles con el Incoterm elegido
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1 bg-[#F4F6FA] border border-slate-200/80 p-1 rounded-xl">
              {modeButtons.map(({ key, label, Icon }) => {
                const active = focusMode === key;
                const isSeaInc = Boolean(
                  selectedIncoterm && SEA_ONLY_INCOTERMS.includes(selectedIncoterm)
                );
                const disabledByIncoterm =
                  (isSeaInc && (key === 'road' || key === 'rail' || key === 'air')) ||
                  (selectedIncoterm === 'EXW' &&
                    (key === 'rail' || key === 'sea' || key === 'air'));
                const disabledTitle = disabledByIncoterm
                  ? isSeaInc
                    ? `Incoterm ${selectedIncoterm} es exclusivo marítimo: no permite priorizar ${label.toLowerCase()}.`
                    : `Incoterm EXW solo aplica a recogida directa por carretera.`
                  : label;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={disabledByIncoterm}
                    title={disabledTitle}
                    onClick={() => onFocusModeChange(key)}
                    className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      disabledByIncoterm
                        ? 'text-slate-400 opacity-50 line-through cursor-not-allowed'
                        : active
                          ? 'bg-[#1A4CE0] text-white cursor-pointer'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              {[
                {
                  key: 'allowFerries' as const,
                  label: 'Permitir ferris',
                  checked: cargo.allowFerries,
                },
                {
                  key: 'avoidTolls' as const,
                  label: 'Evitar peajes',
                  checked: cargo.avoidTolls,
                },
                {
                  key: 'avoidHighways' as const,
                  label: 'Evitar autopistas',
                  checked: cargo.avoidHighways,
                },
                {
                  key: 'truckProfile' as const,
                  label: 'Perfil camión HGV',
                  checked: cargo.truckProfile,
                },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() =>
                    onCargoChange({
                      ...cargo,
                      [item.key]: !item.checked,
                    })
                  }
                  className="flex items-center gap-2.5 text-left text-xs font-medium text-slate-700 py-1 cursor-pointer group"
                >
                  <span
                    className={`w-4.5 h-4.5 rounded flex items-center justify-center shrink-0 transition-colors ${
                      item.checked
                        ? 'bg-[#1A4CE0] text-white'
                        : 'bg-[#F8FAFC] border border-slate-300 text-transparent group-hover:border-[#1A4CE0]'
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {validationError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700">
              {validationError}
            </div>
          )}

          {/* Primary CTA */}
          <button
            type="button"
            onClick={onCalculate}
            disabled={!canCalculate}
            className="w-full py-3 px-6 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <Navigation className="w-4 h-4" />
            <span>Calcular rutas internacionales</span>
          </button>
        </div>
      </div>
    </main>
  );
};
