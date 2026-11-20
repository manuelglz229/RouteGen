import React, { useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ArrowRight,
  ArrowUpDown,
  Box,
  Check,
  Layers,
  Loader2,
  Navigation,
  Plane,
  Ship,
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
import { RA2_INCOTERMS, type Ra2IncotermCode } from '../data/ra2Cases';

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
}

const CORRIDOR_PRESETS = [
  { label: 'Madrid → Rotterdam', originQuery: 'Madrid, España', destQuery: 'Rotterdam, Países Bajos' },
  { label: 'Valencia → Nueva York', originQuery: 'Valencia, España', destQuery: 'New York, USA' },
  { label: 'Barcelona → Shanghái', originQuery: 'Barcelona, España', destQuery: 'Shanghai, China' },
  { label: 'Zaragoza → Duisburg', originQuery: 'Zaragoza, España', destQuery: 'Duisburg, Alemania' },
];

const LOAD_TYPE_ORDER: ShipmentLoadType[] = [
  'auto',
  'FCL',
  'LCL',
  'FTL',
  'LTL',
  'AIR_EXPRESS',
];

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
}) => {
  const placesLib = useMapsLibrary('places');
  const [loadingPreset, setLoadingPreset] = useState<string | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);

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
        <div className="bg-white border border-slate-200/80 rounded-3xl shadow-sm p-6 sm:p-8 space-y-6">
          {/* Card Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Nueva simulación de ruta internacional
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Introduce origen, destino, modalidad de carga y especificaciones para comparar alternativas de transporte internacional.
              </p>
            </div>

            {hasExistingResults && (
              <button
                type="button"
                onClick={onViewExistingResults}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EFF4FF] hover:bg-[#E1EAFF] text-[#1A4CE0] text-xs font-semibold transition-colors cursor-pointer shrink-0"
              >
                <span>Ver mapa calculado</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Route Name & Departure Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="route-name" className="block text-xs font-medium text-slate-500 mb-1.5">
                Nombre / Referencia de envío
              </label>
              <input
                id="route-name"
                type="text"
                value={cargo.routeName}
                onChange={(e) => onCargoChange({ ...cargo, routeName: e.target.value })}
                placeholder="Ej. Exp-2026-RTM"
                className="w-full bg-[#F3F5F8] text-slate-900 placeholder:text-slate-400 text-sm font-medium rounded-xl px-4 py-3 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all"
              />
            </div>

            <div>
              <label htmlFor="dep-date" className="block text-xs font-medium text-slate-500 mb-1.5">
                Fecha prevista de salida
              </label>
              <input
                id="dep-date"
                type="date"
                value={cargo.departureDate}
                onChange={(e) => onCargoChange({ ...cargo, departureDate: e.target.value })}
                className="w-full bg-[#F3F5F8] text-slate-900 text-sm font-medium rounded-xl px-4 py-3 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all tabular-nums"
              />
            </div>
          </div>

          {/* Origin & Destination Block */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Origen y Destino
              </span>
              <button
                type="button"
                onClick={handleSwap}
                disabled={!origin && !destination && !originText && !destinationText}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A4CE0] hover:text-[#153DB8] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                Invertir puntos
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
                      className="text-left px-3 py-2 rounded-xl bg-[#F3F5F8] hover:bg-[#E8EEF9] hover:text-[#1A4CE0] text-slate-700 text-xs font-medium transition-colors truncate flex items-center justify-between gap-1.5 cursor-pointer disabled:opacity-50"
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

          {/* Cargo Specifications + FCL / LCL / FTL / LTL Modality */}
          <div className="space-y-4">
            <span className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
              Especificaciones de la mercancía y modalidad
            </span>

            {/* Load Type Selector (FCL / LCL / FTL / LTL / Air Express) */}
            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                <Box className="w-3.5 h-3.5 text-[#1A4CE0]" />
                <span>Modalidad logística (FCL · LCL · FTL · LTL)</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {LOAD_TYPE_ORDER.map((lt) => {
                  const meta = LOAD_TYPE_META[lt];
                  const active = cargo.loadType === lt;
                  return (
                    <button
                      key={lt}
                      type="button"
                      onClick={() => onCargoChange({ ...cargo, loadType: lt })}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'bg-[#EFF4FF] border-[#1A4CE0] text-[#1A4CE0] ring-2 ring-[#1A4CE0]/12'
                          : 'bg-[#F3F5F8] border-transparent text-slate-700 hover:bg-white hover:border-slate-200'
                      }`}
                    >
                      <div className="text-xs font-bold">{meta.shortLabel}</div>
                      <div className="text-[10px] opacity-80 truncate mt-0.5">{meta.scope}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                <span className="font-semibold text-slate-700">
                  {LOAD_TYPE_META[cargo.loadType].label}:
                </span>{' '}
                {LOAD_TYPE_META[cargo.loadType].description}
              </p>
            </div>

            {onSelectIncoterm && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-500">
                    Incoterm 2020 (opcional · marca el punto de traspaso de coste y riesgo en el mapa)
                  </label>
                  <span className="text-[11px] font-mono font-semibold text-[#1A4CE0]">
                    {selectedIncoterm ? `Activo: ${selectedIncoterm}` : 'Sin aplicar'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectIncoterm(null)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                      selectedIncoterm === null
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-[#F3F5F8] border-transparent text-slate-700 hover:bg-white hover:border-slate-200'
                    }`}
                  >
                    Sin Incoterm
                  </button>
                  {RA2_INCOTERMS.map((inc) => {
                    const active = selectedIncoterm === inc.code;
                    return (
                      <button
                        key={inc.code}
                        type="button"
                        onClick={() => onSelectIncoterm(inc.code)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white shadow-xs'
                            : 'bg-[#F3F5F8] border-transparent text-slate-700 hover:bg-white hover:border-slate-200'
                        }`}
                      >
                        {inc.code}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-6">
                <label htmlFor="cargo-type" className="block text-xs font-medium text-slate-500 mb-1.5">
                  Tipo de mercancía
                </label>
                <select
                  id="cargo-type"
                  value={cargo.cargoType}
                  onChange={(e) =>
                    onCargoChange({ ...cargo, cargoType: e.target.value as CargoType })
                  }
                  className="w-full bg-[#F3F5F8] text-slate-900 text-sm font-medium rounded-xl px-4 py-3 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all"
                >
                  {(Object.keys(CARGO_TYPE_META) as CargoType[]).map((type) => (
                    <option key={type} value={type}>
                      {CARGO_TYPE_META[type].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="cargo-weight" className="block text-xs font-medium text-slate-500 mb-1.5">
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
                  className="w-full bg-[#F3F5F8] text-slate-900 text-sm font-medium rounded-xl px-4 py-3 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all tabular-nums font-mono"
                />
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="cargo-volume" className="block text-xs font-medium text-slate-500 mb-1.5">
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
                  className="w-full bg-[#F3F5F8] text-slate-900 text-sm font-medium rounded-xl px-4 py-3 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all tabular-nums font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 tabular-nums">
              <span>{CARGO_TYPE_META[cargo.cargoType].description}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700">{containerEq}</span>
              <span aria-hidden="true">·</span>
              <span>Peso tasable aéreo: {airChargeableKg.toLocaleString('es-ES')} kg</span>
            </div>
          </div>

          {/* Mode Focus & Road Routing Preferences Card */}
          <div className="border border-slate-200/90 rounded-2xl p-4 sm:p-5 space-y-4 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900">
                Modo prioritario y parámetros viales
              </span>
              <span className="text-xs text-slate-500">
                Se generarán múltiples alternativas por cada medio de transporte
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1.5 bg-[#F3F5F8] p-1.5 rounded-2xl">
              {modeButtons.map(({ key, label, Icon }) => {
                const active = focusMode === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onFocusModeChange(key)}
                    className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1A4CE0] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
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
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      item.checked
                        ? 'bg-[#1A4CE0] text-white'
                        : 'bg-[#F3F5F8] border border-slate-300 text-transparent group-hover:border-[#1A4CE0]'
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
            <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700">
              {validationError}
            </div>
          )}

          {/* Primary CTA */}
          <button
            type="button"
            onClick={onCalculate}
            disabled={!canCalculate}
            className="w-full py-3.5 px-6 rounded-2xl bg-[#1A4CE0] hover:bg-[#153DB8] disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold tracking-wide transition-all flex items-center justify-center gap-2.5 shadow-sm cursor-pointer disabled:cursor-not-allowed"
          >
            <Navigation className="w-4 h-4" />
            <span>CALCULAR RUTAS</span>
          </button>
        </div>
      </div>
    </main>
  );
};
