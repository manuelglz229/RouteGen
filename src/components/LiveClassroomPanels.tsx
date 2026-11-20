import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  Clipboard,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Link2,
  Loader2,
  MapPin,
  Maximize2,
  Package,
  Play,
  QrCode,
  Radio,
  Sparkles,
  Square,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { CargoType } from '../types/logistics';
import type {
  LiveParticipant,
  LiveRoomSnapshot,
} from '../types/liveRoom';
import { exportLiveRoomGradesToExcel } from '../utils/examWorkbook';
import { fetchLiveRoomFromFirestore } from '../utils/firebase';
import {
  recomputeParticipantFromRounds,
  sortLiveParticipants,
} from '../utils/liveRoomHelpers';
import { ExamBuilderStudio } from './ExamBuilderStudio';
import {
  RA2_INCOTERMS,
  haversineKm,
  type LabLoadUnit,
  type Ra2Hub,
  type Ra2IncotermCode,
  type Ra2Mission,
} from '../data/ra2Cases';
import {
  WORLD_CITIES_CATALOG,
  createZoneHubFromCitySeed,
  spawnProceduralGameMission,
  type CitySeed,
} from '../data/worldGamePool';

const CARGO_TYPE_OPTIONS: Array<{ id: CargoType; label: string }> = [
  { id: 'general', label: 'Carga General / Seca' },
  { id: 'perishable', label: 'Perecederos / Agroalimentario Fresco' },
  { id: 'refrigerated', label: 'Refrigerada / Congelado (Reefer)' },
  { id: 'pharma', label: 'Farmacéutica / Biotech (GDP +2/+8 °C)' },
  { id: 'hazmat', label: 'Mercancía Peligrosa (ADR / IMDG)' },
  { id: 'heavy_bulk', label: 'Granel Sólido / Minerales, Cereales y Acero' },
  { id: 'liquid_bulk', label: 'Granel Líquido / Cisterna e ISO-Tank' },
  { id: 'oversized', label: 'Carga de Proyecto / Sobredimensionada (OOG)' },
  { id: 'automotive', label: 'Automoción / Vehículos y Carga Rodada' },
  { id: 'high_value', label: 'Alto Valor / Electrónica / Urgente' },
];

const LOAD_UNIT_LABELS: Array<{ id: LabLoadUnit; label: string }> = [
  { id: 'FCL_40', label: "40' FCL" },
  { id: 'FCL_20', label: "20' FCL" },
  { id: 'REEFER_40', label: "40' Reefer" },
  { id: 'FTL', label: 'Camión FTL' },
  { id: 'LCL', label: 'Grupaje LCL' },
  { id: 'LTL', label: 'Grupaje LTL' },
  { id: 'DRY_BULK', label: 'Granel Sólido' },
  { id: 'LIQUID_BULK', label: 'Granel Líquido' },
  { id: 'BREAKBULK', label: 'Breakbulk OOG' },
  { id: 'RORO', label: 'Ro-Ro Rodada' },
  { id: 'AIR_ULD', label: 'Aéreo ULD' },
];

function suggestRecommendedUnits(
  cargoType: CargoType,
  weightKg: number,
  volumeM3: number,
  maxDays: number,
  distKm: number
): LabLoadUnit[] {
  if (maxDays <= 5 && weightKg <= 4200 && distKm > 1200) return ['AIR_ULD'];
  if (cargoType === 'liquid_bulk') return distKm < 1800 ? ['LIQUID_BULK', 'FCL_20'] : ['LIQUID_BULK'];
  if (cargoType === 'oversized') return distKm < 2400 ? ['BREAKBULK', 'FTL'] : ['BREAKBULK'];
  if (cargoType === 'automotive') return distKm < 2400 ? ['RORO', 'FTL'] : ['RORO'];
  if (cargoType === 'refrigerated' || cargoType === 'pharma' || cargoType === 'perishable') {
    return distKm < 2400 ? ['REEFER_40', 'FTL'] : ['REEFER_40'];
  }
  if (cargoType === 'heavy_bulk' && weightKg >= 20000) {
    return distKm < 2400 ? ['DRY_BULK', 'FCL_20', 'FTL'] : ['DRY_BULK', 'FCL_20'];
  }
  if (weightKg <= 6500 && volumeM3 <= 18) {
    return distKm < 2400 ? ['LCL', 'LTL'] : ['LCL'];
  }
  if (volumeM3 <= 32 && weightKg <= 21800) {
    return distKm < 2400 ? ['FCL_20', 'FTL'] : ['FCL_20'];
  }
  return distKm < 2400 ? ['FCL_40', 'FTL'] : ['FCL_40'];
}

function suggestRecommendedIncoterms(
  origRegion: Ra2Hub['region'],
  destRegion: Ra2Hub['region'],
  distKm: number,
  isAir: boolean
): Ra2IncotermCode[] {
  if (isAir) return ['FCA', 'CPT', 'CIP', 'DAP', 'DDP'];
  if (origRegion === 'UE' && destRegion === 'UE' && distKm < 2400) {
    return ['DAP', 'DPU', 'FCA', 'CPT', 'EXW', 'DDP'];
  }
  return ['FOB', 'CFR', 'CIF', 'FCA', 'CIP', 'DAP'];
}

interface CityPickerProps {
  label: string;
  selectedCity: CitySeed;
  onSelectCity: (city: CitySeed) => void;
  useCustomCoords: boolean;
  onToggleCustomCoords: (v: boolean) => void;
  customName: string;
  onCustomNameChange: (v: string) => void;
  customCountry: string;
  onCustomCountryChange: (v: string) => void;
  customLat: string;
  onCustomLatChange: (v: string) => void;
  customLng: string;
  onCustomLngChange: (v: string) => void;
}

const CityOrCustomPicker: React.FC<CityPickerProps> = ({
  label,
  selectedCity,
  onSelectCity,
  useCustomCoords,
  onToggleCustomCoords,
  customName,
  onCustomNameChange,
  customCountry,
  onCustomCountryChange,
  customLat,
  onCustomLatChange,
  customLng,
  onCustomLngChange,
}) => {
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return WORLD_CITIES_CATALOG.slice(0, 60);
    return WORLD_CITIES_CATALOG.filter((c) =>
      `${c.city} ${c.country}`.toLowerCase().includes(q)
    ).slice(0, 60);
  }, [filter]);

  return (
    <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200/90 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#1A4CE0]" />
          <span>{label}</span>
        </span>
        <button
          type="button"
          onClick={() => onToggleCustomCoords(!useCustomCoords)}
          className="text-[11px] font-semibold text-[#1A4CE0] hover:underline cursor-pointer"
        >
          {useCustomCoords ? 'Elegir de lista (400+ ciudades)' : 'Usar coordenadas manuales'}
        </button>
      </div>

      {!useCustomCoords ? (
        <div className="space-y-2">
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar ciudad o país (ej. Zaragoza, Duisburgo, Shanghái...)"
            className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1A4CE0]"
          />
          <select
            value={`${selectedCity.city}::${selectedCity.country}`}
            onChange={(e) => {
              const found = WORLD_CITIES_CATALOG.find(
                (c) => `${c.city}::${c.country}` === e.target.value
              );
              if (found) onSelectCity(found);
            }}
            className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
          >
            {!filtered.some((c) => c.city === selectedCity.city && c.country === selectedCity.country) && (
              <option value={`${selectedCity.city}::${selectedCity.country}`}>
                {selectedCity.city}, {selectedCity.country} ({selectedCity.region})
              </option>
            )}
            {filtered.map((c) => (
              <option key={`${c.city}-${c.country}-${c.lat}`} value={`${c.city}::${c.country}`}>
                {c.city}, {c.country} ({c.region})
              </option>
            ))}
          </select>
          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
            Coordenadas: {selectedCity.lat.toFixed(4)}, {selectedCity.lng.toFixed(4)} · Región {selectedCity.region}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={customName}
            onChange={(e) => onCustomNameChange(e.target.value)}
            placeholder="Ciudad / Polígono (ej. Miranda de Ebro)"
            className="col-span-2 sm:col-span-1 h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
          />
          <input
            type="text"
            value={customCountry}
            onChange={(e) => onCustomCountryChange(e.target.value)}
            placeholder="País (ej. España)"
            className="col-span-2 sm:col-span-1 h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
          />
          <input
            type="number"
            step="0.0001"
            value={customLat}
            onChange={(e) => onCustomLatChange(e.target.value)}
            placeholder="Latitud (ej. 42.6865)"
            className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
          />
          <input
            type="number"
            step="0.0001"
            value={customLng}
            onChange={(e) => onCustomLngChange(e.target.value)}
            placeholder="Longitud (ej. -2.9467)"
            className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
          />
        </div>
      )}
    </div>
  );
};

interface TeacherCreateRoomPanelProps {
  defaultHostName: string;
  onCancel: () => void;
  onCreated: (payload: { code: string; hostSecret: string; room: LiveRoomSnapshot }) => void;
}

export const TeacherCreateRoomPanel: React.FC<TeacherCreateRoomPanelProps> = ({
  defaultHostName,
  onCancel,
  onCreated,
}) => {
  const defaultOrig = useMemo(
    () => WORLD_CITIES_CATALOG.find((c) => c.city === 'Zaragoza') || WORLD_CITIES_CATALOG[0],
    []
  );
  const defaultDest = useMemo(
    () => WORLD_CITIES_CATALOG.find((c) => c.city === 'Duisburgo') || WORLD_CITIES_CATALOG[10],
    []
  );

  const [hostName, setHostName] = useState<string>(defaultHostName || 'Profesor');
  const [origCity, setOrigCity] = useState<CitySeed>(defaultOrig);
  const [destCity, setDestCity] = useState<CitySeed>(defaultDest);

  const [origCustom, setOrigCustom] = useState(false);
  const [origCustomName, setOrigCustomName] = useState('');
  const [origCustomCountry, setOrigCustomCountry] = useState('España');
  const [origCustomLat, setOrigCustomLat] = useState('41.6488');
  const [origCustomLng, setOrigCustomLng] = useState('-0.8891');

  const [destCustom, setDestCustom] = useState(false);
  const [destCustomName, setDestCustomName] = useState('');
  const [destCustomCountry, setDestCustomCountry] = useState('Alemania');
  const [destCustomLat, setDestCustomLat] = useState('51.4344');
  const [destCustomLng, setDestCustomLng] = useState('6.7623');

  const [cargoType, setCargoType] = useState<CargoType>('heavy_bulk');
  const [productName, setProductName] = useState<string>('Autopartes y troqueles metálicos');
  const [weightKg, setWeightKg] = useState<string>('21500');
  const [volumeM3, setVolumeM3] = useState<string>('52');
  const [maxBudgetEur, setMaxBudgetEur] = useState<string>('4600');
  const [maxDays, setMaxDays] = useState<string>('7');
  const [briefing, setBriefing] = useState<string>('');
  const [startMode, setStartMode] = useState<'lobby' | 'active'>('lobby');
  const [customRuleOverride, setCustomRuleOverride] = useState<boolean>(false);
  const [selectedLoadUnits, setSelectedLoadUnits] = useState<LabLoadUnit[]>(['FCL_40', 'FTL']);
  const [selectedIncoterms, setSelectedIncoterms] = useState<Ra2IncotermCode[]>(['FCA', 'DAP', 'CPT']);

  const [creatorMode, setCreatorMode] = useState<'single' | 'exam'>('single');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAutoFillSample = () => {
    const sample = spawnProceduralGameMission();
    const oMatch = WORLD_CITIES_CATALOG.find((c) => c.city === sample.originHub.city);
    const dMatch = WORLD_CITIES_CATALOG.find((c) => c.city === sample.destinationHub.city);
    setOrigCustom(false);
    setDestCustom(false);
    if (oMatch) setOrigCity(oMatch);
    if (dMatch) setDestCity(dMatch);
    setCargoType(sample.mission.cargoType);
    const dashIdx = sample.mission.cargoLabel.indexOf('—');
    setProductName(
      dashIdx >= 0
        ? sample.mission.cargoLabel.slice(dashIdx + 1).trim()
        : sample.mission.cargoLabel
    );
    setWeightKg(String(sample.mission.weightKg));
    setVolumeM3(String(sample.mission.volumeM3));
    setMaxBudgetEur(String(sample.mission.maxBudgetEur));
    setMaxDays(String(sample.mission.maxDays));
    setBriefing(sample.mission.briefing);
    setSelectedLoadUnits(sample.mission.recommendedLoadUnits);
    setSelectedIncoterms(sample.mission.recommendedIncoterms);
    setErrorMsg(null);
  };

  const toggleLoadUnit = (id: LabLoadUnit) => {
    setSelectedLoadUnits((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  const toggleIncoterm = (code: Ra2IncotermCode) => {
    setSelectedIncoterms((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((x) => x !== code)
          : prev
        : [...prev, code]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const w = Number(weightKg);
    const v = Number(volumeM3);
    const b = Number(maxBudgetEur);
    const d = Number(maxDays);

    if (!productName.trim()) {
      setErrorMsg('Indica qué mercancía deben transportar los alumnos.');
      return;
    }
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(v) || v <= 0) {
      setErrorMsg('El peso (kg) y el volumen (m³) deben ser mayores que cero.');
      return;
    }
    if (!Number.isFinite(b) || b <= 0 || !Number.isFinite(d) || d <= 0) {
      setErrorMsg('El presupuesto máximo (€) y el plazo máximo (días) deben ser mayores que cero.');
      return;
    }

    const nonce = Date.now();
    let origSeed = origCity;
    if (origCustom) {
      const lat = Number(origCustomLat);
      const lng = Number(origCustomLng);
      if (!origCustomName.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        setErrorMsg('Completa ciudad y coordenadas válidas para el origen manual.');
        return;
      }
      origSeed = {
        city: origCustomName.trim(),
        country: origCustomCountry.trim() || 'Personalizado',
        region: lng < -30 ? 'América' : lng > 60 ? 'Asia' : lat >= 35 ? 'UE' : 'MENA',
        lat,
        lng,
      };
    }

    let destSeed = destCity;
    if (destCustom) {
      const lat = Number(destCustomLat);
      const lng = Number(destCustomLng);
      if (!destCustomName.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        setErrorMsg('Completa ciudad y coordenadas válidas para el destino manual.');
        return;
      }
      destSeed = {
        city: destCustomName.trim(),
        country: destCustomCountry.trim() || 'Personalizado',
        region: lng < -30 ? 'América' : lng > 60 ? 'Asia' : lat >= 35 ? 'UE' : 'MENA',
        lat,
        lng,
      };
    }

    const distKm = haversineKm(
      { lat: origSeed.lat, lng: origSeed.lng },
      { lat: destSeed.lat, lng: destSeed.lng }
    );
    if (distKm < 25) {
      setErrorMsg('El origen y el destino están demasiado cerca. Elige ciudades distintas.');
      return;
    }

    const originHub = createZoneHubFromCitySeed(origSeed, 'origin', nonce, false);
    const destinationHub = createZoneHubFromCitySeed(destSeed, 'destination', nonce, false);

    const recUnits = customRuleOverride
      ? selectedLoadUnits
      : suggestRecommendedUnits(cargoType, w, v, d, distKm);
    const isAirCase = recUnits.includes('AIR_ULD');
    const recIncoterms = customRuleOverride
      ? selectedIncoterms
      : suggestRecommendedIncoterms(originHub.region, destinationHub.region, distKm, isAirCase);

    const cleanBriefing =
      briefing.trim() ||
      `Reto en directo asignado por el profesor: transportar ${w.toLocaleString('es-ES')} kg (${v} m³) de ${productName.trim()} desde ${originHub.name} hasta ${destinationHub.name} sin superar ${b.toLocaleString('es-ES')} € ni ${d} días.`;

    const mission: Ra2Mission = {
      id: `live_${nonce}`,
      code: 'SALA EN VIVO',
      title: `${originHub.city} (${originHub.country}) → ${destinationHub.city} (${destinationHub.country})`,
      client: `Reto de clase (${hostName.trim() || 'Profesor'})`,
      difficulty: distKm > 4000 || cargoType === 'hazmat' ? 'Avanzado' : 'Intermedio',
      originHubId: originHub.id,
      destinationHubId: destinationHub.id,
      cargoType,
      cargoLabel: `${w.toLocaleString('es-ES')} kg · ${v} m³ — ${productName.trim()}`,
      weightKg: Math.round(w),
      volumeM3: Math.round(v * 10) / 10,
      maxBudgetEur: Math.round(b),
      maxDays: Math.round(d),
      briefing: cleanBriefing,
      keyChallenge: `Equilibrar el corredor ${originHub.city} → ${destinationHub.city} (~${distKm.toLocaleString('es-ES')} km), la unidad de carga e Incoterm dentro de ${b.toLocaleString('es-ES')} € y ${d} días.`,
      recommendedIncoterms: recIncoterms,
      recommendedLoadUnits: recUnits,
      recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
      idealTemplates: [],
      isProcedural: true,
    };

    setSubmitting(true);
    try {
      const res = await fetch('/api/live-rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: hostName.trim() || 'Profesor',
          mission,
          originHub,
          destinationHub,
          autoStart: startMode === 'active',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.code || !data?.hostSecret || !data?.room) {
        setErrorMsg(data?.error?.message || 'No se pudo crear la sala en vivo.');
        return;
      }
      onCreated({ code: data.code, hostSecret: data.hostSecret, room: data.room });
    } catch {
      setErrorMsg('Error de conexión con el servidor al crear la sala.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#F4F6FA]">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="bg-white border border-slate-200/90 rounded-3xl shadow-sm p-5 sm:p-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="w-9 h-9 rounded-xl border border-slate-200 hover:border-[#1A4CE0] text-slate-600 hover:text-[#1A4CE0] flex items-center justify-center cursor-pointer"
              aria-label="Volver"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Crear Sala de Clase en Vivo (Código y QR)
              </h2>
              <p className="text-xs text-slate-500">
                Elige un caso rápido o carga una batería de hasta 50 supuestos desde Excel para examen.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex p-1 rounded-xl bg-[#F3F5F8] border border-slate-200/80 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setCreatorMode('single')}
                className={`px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
                  creatorMode === 'single'
                    ? 'bg-white text-[#1A4CE0] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1 Supuesto rápido
              </button>
              <button
                type="button"
                onClick={() => setCreatorMode('exam')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
                  creatorMode === 'exam'
                    ? 'bg-white text-[#1A4CE0] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Examen / Excel (20+)</span>
              </button>
            </div>

            {creatorMode === 'single' && (
              <button
                type="button"
                onClick={handleAutoFillSample}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EFF4FF] border border-[#1A4CE0]/20 text-[#1A4CE0] text-xs font-bold hover:bg-[#E0EAFF] cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Aleatorio</span>
              </button>
            )}
          </div>
        </div>

        {creatorMode === 'exam' ? (
          <ExamBuilderStudio
            defaultHostName={defaultHostName}
            onLaunchLiveRoom={onCreated}
            onCancel={onCancel}
            compactHeader
          />
        ) : (
        <div className="bg-white border border-slate-200/90 rounded-3xl shadow-sm p-5 sm:p-8 space-y-6">
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CityOrCustomPicker
              label="Origen (Punto de recogida)"
              selectedCity={origCity}
              onSelectCity={setOrigCity}
              useCustomCoords={origCustom}
              onToggleCustomCoords={setOrigCustom}
              customName={origCustomName}
              onCustomNameChange={setOrigCustomName}
              customCountry={origCustomCountry}
              onCustomCountryChange={setOrigCustomCountry}
              customLat={origCustomLat}
              onCustomLatChange={setOrigCustomLat}
              customLng={origCustomLng}
              onCustomLngChange={setOrigCustomLng}
            />

            <CityOrCustomPicker
              label="Destino (Punto de entrega)"
              selectedCity={destCity}
              onSelectCity={setDestCity}
              useCustomCoords={destCustom}
              onToggleCustomCoords={setDestCustom}
              customName={destCustomName}
              onCustomNameChange={setDestCustomName}
              customCountry={destCustomCountry}
              onCustomCountryChange={setDestCustomCountry}
              customLat={destCustomLat}
              onCustomLatChange={setDestCustomLat}
              customLng={destCustomLng}
              onCustomLngChange={setDestCustomLng}
            />
          </div>

          <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200/90 space-y-4">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-[#1A4CE0]" />
              <span>Datos de la mercancía y condiciones del cliente</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Descripción de la mercancía
                </label>
                <input
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="Ej. Componentes electrónicos / Fruta fresca (+4 °C)"
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Naturaleza de carga
                </label>
                <select
                  value={cargoType}
                  onChange={(e) => setCargoType(e.target.value as CargoType)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                >
                  {CARGO_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Peso bruto (kg)
                </label>
                <input
                  type="number"
                  min={1}
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Volumen (m³)
                </label>
                <input
                  type="number"
                  min={0.1}
                  step="0.5"
                  value={volumeM3}
                  onChange={(e) => setVolumeM3(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Presupuesto máx (€)
                </label>
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={maxBudgetEur}
                  onChange={(e) => setMaxBudgetEur(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Plazo límite (días)
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={maxDays}
                  onChange={(e) => setMaxDays(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Situación / Contexto para el alumno (opcional)
                </label>
                <input
                  type="text"
                  value={briefing}
                  onChange={(e) => setBriefing(e.target.value)}
                  placeholder="Ej. Línea de producción parada, evita saturación en frontera terrestre..."
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tu nombre (Profesor)
                </label>
                <input
                  type="text"
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                />
              </div>
            </div>
          </div>

          {/* Optional Evaluation Criteria Override + Lobby/Immediate Toggle */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={customRuleOverride}
                  onChange={(e) => setCustomRuleOverride(e.target.checked)}
                  className="rounded border-slate-300 text-[#1A4CE0]"
                />
                <span>Personalizar qué Incoterms y contenedores dan la máxima puntuación (avanzado)</span>
              </label>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 font-medium">Inicio:</span>
                <button
                  type="button"
                  onClick={() => setStartMode('lobby')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    startMode === 'lobby'
                      ? 'bg-[#1A4CE0] text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Sala de espera (Kahoot)
                </button>
                <button
                  type="button"
                  onClick={() => setStartMode('active')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    startMode === 'active'
                      ? 'bg-[#1A4CE0] text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Abierta ya
                </button>
              </div>
            </div>

            {customRuleOverride && (
              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-700">
                    Unidades de carga recomendadas
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {LOAD_UNIT_LABELS.map((u) => {
                      const active = selectedLoadUnits.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => toggleLoadUnit(u.id)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            active
                              ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          {u.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-700">
                    Incoterms recomendados
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {RA2_INCOTERMS.map((inc) => {
                      const active = selectedIncoterms.includes(inc.code);
                      return (
                        <button
                          key={inc.code}
                          type="button"
                          onClick={() => toggleIncoterm(inc.code)}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-mono font-bold cursor-pointer ${
                            active
                              ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          {inc.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Radio className="w-4 h-4" />
              )}
              <span>Generar Código de Sala en Vivo</span>
            </button>
          </div>
        </form>
        </div>
        )}
      </div>
    </div>
  );
};

interface TeacherLiveDashboardProps {
  room: LiveRoomSnapshot;
  wsConnected: boolean;
  onStartRoom: () => void;
  onFinishRoom: () => void;
  onReopenRoom: () => void;
  onNextCase?: () => void;
  onSelectCase?: (idx: number) => void;
  onExitRoom: () => void;
}

const STEP_LABELS: Record<number, { label: string; cls: string }> = {
  0: { label: 'En sala de espera', cls: 'bg-slate-100 text-slate-700' },
  1: { label: 'Paso 1 · Contrato', cls: 'bg-blue-50 text-[#1A4CE0]' },
  2: { label: 'Paso 2 · Mapa', cls: 'bg-amber-50 text-amber-800' },
  3: { label: 'Paso 3 · Revisión', cls: 'bg-purple-50 text-purple-800' },
  4: { label: 'Entregado', cls: 'bg-emerald-50 text-emerald-800' },
};

export const TeacherLiveDashboard: React.FC<TeacherLiveDashboardProps> = ({
  room,
  wsConnected,
  onStartRoom,
  onFinishRoom,
  onReopenRoom,
  onNextCase,
  onSelectCase,
  onExitRoom,
}) => {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [inspectedParticipant, setInspectedParticipant] = useState<LiveParticipant | null>(null);

  const totalCases = room.cases?.length || 1;
  const isExam = totalCases > 1;
  const joinUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/?room=${room.code}`;

  const normalizedParticipants = useMemo(
    () =>
      sortLiveParticipants(
        (room.participants || []).map((p) => recomputeParticipantFromRounds(p, totalCases))
      ),
    [room.participants, totalCases]
  );

  const submittedList = useMemo(
    () =>
      normalizedParticipants.filter(
        (p) => (p.completedCount || (p.submitted ? 1 : 0)) > 0
      ),
    [normalizedParticipants]
  );

  const fullyFinishedCount = useMemo(
    () =>
      normalizedParticipants.filter(
        (p) => p.submitted || (p.completedCount || 0) >= totalCases
      ).length,
    [normalizedParticipants, totalCases]
  );

  const avgScore = useMemo(() => {
    if (submittedList.length === 0) return null;
    const sum = submittedList.reduce((acc, p) => acc + (p.scoreOutOf10 ?? 0), 0);
    return Math.round((sum / submittedList.length) * 10) / 10;
  }, [submittedList]);

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(room.code).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(joinUrl).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#F4F6FA]">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Projector Header: Room Code + Scannable QR + Controls */}
        <div className="bg-white border border-slate-200/90 rounded-3xl p-5 sm:p-6 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="flex flex-wrap items-center gap-4 sm:gap-5">
            {/* Scannable QR Code Card */}
            <button
              type="button"
              onClick={() => setQrZoomOpen(true)}
              title="Ampliar QR para proyector de aula"
              className="group relative p-2.5 rounded-2xl bg-white border border-slate-200 hover:border-[#1A4CE0] shadow-xs flex flex-col items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <QRCodeSVG value={joinUrl} size={86} level="M" bgColor="#FFFFFF" fgColor="#0F172A" />
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#1A4CE0]">
                <Maximize2 className="w-2.5 h-2.5" />
                <span>Ampliar QR</span>
              </span>
            </button>

            <div className="px-5 py-3.5 rounded-2xl bg-[#1A4CE0] text-white text-center shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-widest opacity-80">
                Código de Sala
              </div>
              <div className="text-3xl sm:text-4xl font-black font-mono tracking-[0.18em] mt-0.5 tabular-nums">
                {room.code}
              </div>
            </div>

            <div className="space-y-1.5 min-w-0 max-w-md">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {room.status === 'lobby'
                      ? 'Esperando a los alumnos'
                      : room.status === 'active'
                        ? isExam
                          ? `Examen en directo (${totalCases} supuestos)`
                          : 'Reto en curso (Tiempo real)'
                        : 'Sala finalizada'}
                  </span>
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600 font-medium">
                  Profesor: <strong className="text-slate-900">{room.hostName}</strong>
                </span>
              </div>

              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                {room.examTitle || room.mission.title}
              </h2>

              <div className="text-xs text-slate-600">
                {isExam ? (
                  <span>
                    {room.examPacing === 'teacher_paced'
                      ? `Supuesto activo ${room.currentCaseIndex + 1}/${totalCases}: ${room.mission.title}`
                      : `Batería continua de ${totalCases} supuestos · cada alumno avanza tras entregar`}
                  </span>
                ) : (
                  <>
                    {room.mission.cargoLabel} · Tope{' '}
                    <strong className="font-mono tabular-nums">
                      {room.mission.maxBudgetEur.toLocaleString('es-ES')} €
                    </strong>{' '}
                    / <strong className="font-mono tabular-nums">{room.mission.maxDays} días</strong>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQrZoomOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EFF4FF] hover:bg-[#E0EAFF] text-[#1A4CE0] text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Proyectar QR</span>
            </button>

            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Clipboard className="w-3.5 h-3.5" />}
              <span>{copiedCode ? 'Copiado' : 'Código'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Enlace copiado' : 'Enlace'}</span>
            </button>

            {normalizedParticipants.length > 0 && (
              <button
                type="button"
                onClick={() => exportLiveRoomGradesToExcel({ ...room, participants: normalizedParticipants })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-500 text-emerald-700 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Notas Excel</span>
              </button>
            )}

            {room.status === 'lobby' && (
              <button
                type="button"
                onClick={onStartRoom}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Empezar ({room.participants.length})</span>
              </button>
            )}

            {room.status === 'active' &&
              isExam &&
              room.examPacing === 'teacher_paced' &&
              room.currentCaseIndex + 1 < totalCases &&
              onNextCase && (
                <button
                  type="button"
                  onClick={onNextCase}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
                >
                  <span>
                    Siguiente ({room.currentCaseIndex + 2}/{totalCases})
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

            {room.status === 'active' && (
              <button
                type="button"
                onClick={onFinishRoom}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Finalizar</span>
              </button>
            )}

            {room.status === 'finished' && (
              <button
                type="button"
                onClick={onReopenRoom}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Reabrir</span>
              </button>
            )}

            <button
              type="button"
              onClick={onExitRoom}
              className="px-3 py-2 rounded-xl border border-slate-200 hover:border-slate-300 text-slate-600 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Salir
            </button>
          </div>
        </div>

        {/* Multi-case selector strip for Teacher Paced Kahoot mode */}
        {isExam && room.examPacing === 'teacher_paced' && onSelectCase && (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">
              Control de supuestos (Kahoot):
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {room.cases.map((c, idx) => {
                const isCurr = idx === room.currentCaseIndex;
                return (
                  <button
                    key={c.mission.id}
                    type="button"
                    onClick={() => onSelectCase(idx)}
                    title={c.mission.title}
                    className={`w-7 h-7 rounded-lg text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                      isCurr
                        ? 'bg-[#1A4CE0] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
            <div className="text-[11px] font-medium text-slate-500">Alumnos Conectados</div>
            <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">
              {room.participants.length}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
            <div className="text-[11px] font-medium text-slate-500">En Mapa ahora</div>
            <div className="text-2xl font-black font-mono tabular-nums text-[#1A4CE0] mt-1">
              {room.participants.filter((p) => p.step === 2).length}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
            <div className="text-[11px] font-medium text-slate-500">
              {isExam ? 'Examen Completado' : 'Han Entregado'}
            </div>
            <div className="text-2xl font-black font-mono tabular-nums text-emerald-700 mt-1">
              {fullyFinishedCount} / {room.participants.length}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
            <div className="text-[11px] font-medium text-slate-500">Nota Media Clase</div>
            <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">
              {avgScore !== null ? `${avgScore.toFixed(1)} / 10` : '—'}
            </div>
          </div>
        </div>

        {/* Top 3 Podium (when at least 1 student submitted) */}
        {submittedList.length > 0 && (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                <span>Podio en Tiempo Real (por Puntos Acumulados)</span>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                Máximo posible: {(totalCases * 10).toFixed(0)} pts
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {submittedList.slice(0, 3).map((p, idx) => (
                <div
                  key={p.participantId}
                  className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                    idx === 0
                      ? 'bg-amber-50/70 border-amber-300'
                      : idx === 1
                        ? 'bg-slate-50 border-slate-300'
                        : 'bg-orange-50/50 border-orange-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-slate-500">
                      #{idx + 1} Clasificado
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 truncate">{p.name}</div>
                    <div className="text-[11px] font-mono text-slate-600 mt-0.5 tabular-nums">
                      {isExam
                        ? `${p.completedCount}/${totalCases} sup. · Media ${(p.scoreOutOf10 ?? 0).toFixed(1)}/10`
                        : `Media ${(p.scoreOutOf10 ?? 0).toFixed(1)}/10 · ${(p.totalCostEur ?? 0).toLocaleString('es-ES')} € · ${p.incoterm || ''}`}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xl font-black font-mono tabular-nums text-[#1A4CE0]">
                      {(p.totalScorePoints || 0).toFixed(1)}
                    </div>
                    <div className="text-[10px] font-bold uppercase text-slate-500">pts acum.</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Full Live Participants & Ranking Table */}
        <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Clasificación y Progreso en Directo
            </h3>
            <span className="text-[11px] text-slate-500">
              {isExam
                ? 'Ordenado por puntos acumulados y nota media'
                : 'Ordenado por puntos acumulados, menor coste y rapidez'}
            </span>
          </div>

          {normalizedParticipants.length === 0 ? (
            <div className="p-10 text-center space-y-2 text-xs text-slate-500">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-semibold text-slate-700">
                Aún no se ha conectado ningún alumno.
              </p>
              <p>
                Pide a tus alumnos que escaneen el <strong>código QR</strong> o introduzcan{' '}
                <code className="font-mono font-bold text-[#1A4CE0] bg-blue-50 px-2 py-0.5 rounded">
                  {room.code}
                </code>
                .
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-bold text-slate-500">
                    <th className="py-2.5 px-4 w-12">#</th>
                    <th className="py-2.5 px-4">Alumno</th>
                    <th className="py-2.5 px-4">Estado en vivo</th>
                    <th className="py-2.5 px-4 text-right">Progreso</th>
                    {!isExam && (
                      <>
                        <th className="py-2.5 px-4">Incoterm / Carga</th>
                        <th className="py-2.5 px-4 text-right">Coste</th>
                        <th className="py-2.5 px-4 text-right">Plazo</th>
                      </>
                    )}
                    <th className="py-2.5 px-4 text-right">Nota Media</th>
                    <th className="py-2.5 px-4 text-right">Puntos Acum.</th>
                    <th className="py-2.5 px-4 w-20"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {normalizedParticipants.map((p, idx) => {
                    const stepMeta = STEP_LABELS[p.step] || STEP_LABELS[1];
                    const hasAnyResult = (p.completedCount || 0) > 0 || p.submitted;
                    return (
                      <tr key={p.participantId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-500 tabular-nums">
                          {hasAnyResult ? idx + 1 : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                p.connected ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                            />
                            <span className="truncate max-w-[180px]">{p.name}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <span className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold ${stepMeta.cls}`}>
                            {isExam && !p.submitted
                              ? `Sup. ${Math.min(totalCases, (p.currentCaseIndex || 0) + 1)}/${totalCases} · ${stepMeta.label}`
                              : stepMeta.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-800">
                          {p.completedCount || 0} / {totalCases}
                        </td>
                        {!isExam && (
                          <>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700">
                              {hasAnyResult ? `${p.incoterm || '—'} · ${(p.loadUnit || '').replace('_', ' ')}` : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                !hasAnyResult
                                  ? 'text-slate-400'
                                  : p.budgetOk
                                    ? 'text-emerald-700'
                                    : 'text-rose-700'
                              }`}
                            >
                              {hasAnyResult && p.totalCostEur !== null
                                ? `${p.totalCostEur.toLocaleString('es-ES')} €`
                                : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                !hasAnyResult
                                  ? 'text-slate-400'
                                  : p.deadlineOk
                                    ? 'text-emerald-700'
                                    : 'text-rose-700'
                              }`}
                            >
                              {hasAnyResult && p.totalDays !== null ? `${p.totalDays} d` : '—'}
                            </td>
                          </>
                        )}
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-700">
                          {hasAnyResult && p.scoreOutOf10 !== null
                            ? `${p.scoreOutOf10.toFixed(1)} / 10`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-sm tabular-nums text-[#1A4CE0]">
                          {hasAnyResult ? `${(p.totalScorePoints || 0).toFixed(1)} pts` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {hasAnyResult && (
                            <button
                              type="button"
                              onClick={() => setInspectedParticipant(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#EFF4FF] text-slate-700 hover:text-[#1A4CE0] text-[11px] font-semibold cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Ver</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Full-Screen Classroom Projector QR Modal */}
      {qrZoomOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full p-6 sm:p-8 text-center space-y-5 relative">
            <button
              type="button"
              onClick={() => setQrZoomOpen(false)}
              className="absolute top-4 right-4 w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              aria-label="Cerrar proyector QR"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-widest text-[#1A4CE0]">
                Escanea para entrar al examen en directo
              </div>
              <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                {room.examTitle || room.mission.title}
              </h3>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-2">
              <div className="p-4 rounded-3xl bg-white border-2 border-slate-200 shadow-md">
                <QRCodeSVG value={joinUrl} size={230} level="M" bgColor="#FFFFFF" fgColor="#0F172A" />
              </div>

              <div className="space-y-3 text-left sm:max-w-[230px]">
                <div className="px-5 py-4 rounded-2xl bg-[#1A4CE0] text-white text-center">
                  <div className="text-[11px] font-bold uppercase tracking-widest opacity-80">
                    Código de sala
                  </div>
                  <div className="text-4xl font-black font-mono tracking-[0.2em] mt-1 tabular-nums">
                    {room.code}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-[#F8FAFC] border border-slate-200 text-xs text-slate-700 space-y-1">
                  <div className="font-bold text-slate-900">
                    Alumnos conectados: <span className="font-mono text-[#1A4CE0]">{room.participants.length}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Solo tienen que escanear el QR, escribir su nombre y esperar a que pulses Empezar.
                  </div>
                </div>
              </div>
            </div>

            {room.status === 'lobby' && (
              <button
                type="button"
                onClick={() => {
                  onStartRoom();
                  setQrZoomOpen(false);
                }}
                className="inline-flex items-center gap-2 px-7 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-md cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Empezar Ahora ({room.participants.length} alumnos)</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Inspect Student Modal */}
      {inspectedParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900">{inspectedParticipant.name}</h4>
                <p className="text-[11px] text-slate-500">
                  Acumulado: <strong className="text-[#1A4CE0]">{(inspectedParticipant.totalScorePoints || 0).toFixed(1)} pts</strong> ·{' '}
                  Media: <strong>{inspectedParticipant.scoreOutOf10?.toFixed(1) ?? '—'}/10</strong> ·{' '}
                  {inspectedParticipant.incoterm || '—'} · {inspectedParticipant.loadUnit?.replace('_', ' ') || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedParticipant(null)}
                className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">Coste</div>
                  <div className="font-bold text-slate-900">
                    {inspectedParticipant.totalCostEur?.toLocaleString('es-ES')} €
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">Plazo</div>
                  <div className="font-bold text-slate-900">{inspectedParticipant.totalDays} d</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">Distancia</div>
                  <div className="font-bold text-slate-900">
                    {inspectedParticipant.totalDistanceKm?.toLocaleString('es-ES')} km
                  </div>
                </div>
              </div>
              {inspectedParticipant.roundResults && inspectedParticipant.roundResults.length > 0 ? (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  <div className="text-[11px] font-bold text-slate-700">
                    Desglose por supuesto ({inspectedParticipant.roundResults.length} · Total {(inspectedParticipant.totalScorePoints || 0).toFixed(1)} pts)
                  </div>
                  {inspectedParticipant.roundResults.map((r) => (
                    <div
                      key={r.caseIndex}
                      className="p-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 truncate">
                          #{r.caseIndex + 1} · {r.missionTitle}
                        </span>
                        <span className="font-mono font-black text-[#1A4CE0] shrink-0">
                          +{r.scoreOutOf10.toFixed(1)} pts
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600">
                        {r.incoterm} · {r.totalCostEur.toLocaleString('es-ES')} € · {r.totalDays} d ·{' '}
                        {r.totalDistanceKm.toLocaleString('es-ES')} km
                      </div>
                      <div className="text-[11px] text-slate-600">{r.legsSummary}</div>
                      {r.justificationText && (
                        <div className="text-[11px] text-slate-500 italic">«{r.justificationText}»</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1">
                    <div className="text-[11px] font-bold text-slate-700">Itinerario elegido</div>
                    <p className="text-slate-800">{inspectedParticipant.legsSummary || 'Sin tramos'}</p>
                  </div>
                  {inspectedParticipant.justificationText && (
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-1">
                      <div className="text-[11px] font-bold text-slate-700">Justificación del alumno</div>
                      <p className="text-slate-700">{inspectedParticipant.justificationText}</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface StudentJoinRoomModalProps {
  open: boolean;
  initialCode?: string;
  initialName?: string;
  onClose: () => void;
  onJoinSuccess: (payload: { code: string; name: string; room: LiveRoomSnapshot }) => void;
}

export const StudentJoinRoomModal: React.FC<StudentJoinRoomModalProps> = ({
  open,
  initialCode = '',
  initialName = '',
  onClose,
  onJoinSuccess,
}) => {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState(
    initialName && initialName !== 'Invitado Temporal' ? initialName : ''
  );
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    if (cleanCode.length < 4) {
      setErrMsg('Introduce el código de sala que te ha dado el profesor.');
      return;
    }
    if (cleanName.length < 2) {
      setErrMsg('Escribe tu nombre para aparecer en la clasificación de clase.');
      return;
    }
    setLoading(true);
    setErrMsg(null);
    try {
      const res = await fetch(`/api/live-rooms/${encodeURIComponent(cleanCode)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.room) {
        onJoinSuccess({ code: cleanCode, name: cleanName, room: data.room });
        return;
      }
      const firestoreRoom = await fetchLiveRoomFromFirestore(cleanCode);
      if (firestoreRoom) {
        onJoinSuccess({ code: cleanCode, name: cleanName, room: firestoreRoom });
        return;
      }
      setErrMsg(data?.error?.message || `No existe ninguna sala activa con el código ${cleanCode}.`);
    } catch {
      const firestoreRoom = await fetchLiveRoomFromFirestore(cleanCode).catch(() => null);
      if (firestoreRoom) {
        onJoinSuccess({ code: cleanCode, name: cleanName, room: firestoreRoom });
        return;
      }
      setErrMsg('Error de conexión con el servidor al buscar la sala.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">Unirse a Sala en Vivo</h3>
            <p className="text-xs text-slate-500">
              Introduce el código de 6 caracteres del profesor y tu nombre (sin necesidad de cuenta Google).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleJoin(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Código de Sala
            </label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={8}
              placeholder="EJ. K7M4P2"
              className="w-full h-12 px-4 rounded-2xl bg-[#F3F5F8] border border-slate-200 text-center text-lg font-black font-mono tracking-[0.2em] uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Tu Nombre y Apellidos
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={48}
              placeholder="Ej. Lucía García"
              className="w-full h-11 px-4 rounded-2xl bg-[#F3F5F8] border border-slate-200 text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
            />
          </div>

          {errMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {errMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 px-5 rounded-2xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            <span>Entrar en la Sala</span>
          </button>
        </form>
      </div>
    </div>
  );
};

interface StudentLobbyScreenProps {
  room: LiveRoomSnapshot;
  studentName: string;
  wsConnected: boolean;
  onLeave: () => void;
}

export const StudentLobbyScreen: React.FC<StudentLobbyScreenProps> = ({
  room,
  studentName,
  wsConnected,
  onLeave,
}) => {
  return (
    <div className="flex-1 flex items-center justify-center p-6 bg-[#F4F6FA]">
      <div className="w-full max-w-xl bg-white border border-slate-200/90 rounded-3xl shadow-sm p-6 sm:p-8 space-y-6 text-center">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-[#EFF4FF] text-[#1A4CE0] flex items-center justify-center">
          <Clock className="w-7 h-7 animate-pulse" />
        </div>

        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#1A4CE0]">
            <span
              className={`w-2 h-2 rounded-full ${
                wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span>Sala {room.code} · {studentName}</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900">
            ¡Estás dentro! Esperando a que el profesor inicie el reto
          </h2>
          <p className="text-xs text-slate-500">
            Cuando {room.hostName} pulse «Empezar Reto», esta pantalla abrirá automáticamente el expediente de la operación.
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200/80 text-left space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span>Compañeros conectados en sala ({room.participants.length})</span>
            <span className="font-mono text-[#1A4CE0]">{room.code}</span>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pt-1">
            {room.participants.map((p) => (
              <span
                key={p.participantId}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                  p.name === studentName
                    ? 'bg-[#1A4CE0] text-white border-[#1A4CE0]'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {p.name}
              </span>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onLeave}
          className="px-5 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
        >
          Salir de la sala
        </button>
      </div>
    </div>
  );
};

interface LiveClassLeaderboardCardProps {
  room: LiveRoomSnapshot;
  myParticipantId: string;
}

export const LiveClassLeaderboardCard: React.FC<LiveClassLeaderboardCardProps> = ({
  room,
  myParticipantId,
}) => {
  const totalCases = room.cases?.length || 1;
  const isExam = totalCases > 1;
  const submitted = useMemo(
    () =>
      sortLiveParticipants(
        (room.participants || [])
          .map((p) => recomputeParticipantFromRounds(p, totalCases))
          .filter((p) => (p.completedCount || (p.submitted ? 1 : 0)) > 0)
      ),
    [room.participants, totalCases]
  );
  const myIndex = submitted.findIndex((p) => p.participantId === myParticipantId);

  return (
    <div className="bg-white rounded-2xl border border-[#1A4CE0]/30 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <Award className="w-5 h-5 text-[#1A4CE0]" />
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Clasificación en Tiempo Real · Sala {room.code}
            </h3>
            <p className="text-xs text-slate-500">
              {submitted.length} de {room.participants.length} alumnos con entregas registradas (ordenado por puntos acumulados)
            </p>
          </div>
        </div>
        {myIndex >= 0 && (
          <div className="px-3 py-1.5 rounded-xl bg-[#EFF4FF] text-[#1A4CE0] text-xs font-extrabold font-mono tabular-nums">
            Tu puesto actual: #{myIndex + 1} · {(submitted[myIndex]?.totalScorePoints || 0).toFixed(1)} pts
          </div>
        )}
      </div>

      <div className="divide-y divide-slate-100 text-xs">
        {submitted.map((p, idx) => {
          const isMe = p.participantId === myParticipantId;
          return (
            <div
              key={p.participantId}
              className={`py-2.5 px-3 rounded-xl flex items-center justify-between gap-3 ${
                isMe ? 'bg-[#EFF4FF]/70 font-bold' : ''
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-mono text-xs font-black shrink-0 ${
                    idx === 0
                      ? 'bg-amber-100 text-amber-800'
                      : idx === 1
                        ? 'bg-slate-200 text-slate-700'
                        : idx === 2
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="text-slate-900 truncate flex items-center gap-1.5">
                    <span>{p.name}</span>
                    {isMe && (
                      <span className="text-[10px] font-bold text-[#1A4CE0]">(Tú)</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {isExam
                      ? `${p.completedCount || 0}/${totalCases} supuestos · Media ${(p.scoreOutOf10 ?? 0).toFixed(1)}/10`
                      : `${p.incoterm || '—'} · ${(p.totalCostEur ?? 0).toLocaleString('es-ES')} € · ${p.totalDays ?? 0} d`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-right">
                {p.budgetOk && p.deadlineOk && (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                )}
                <div>
                  <div className="font-mono text-sm font-black text-[#1A4CE0] tabular-nums">
                    {(p.totalScorePoints || 0).toFixed(1)} pts
                  </div>
                  {!isExam && (
                    <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                      {(p.scoreOutOf10 ?? 0).toFixed(1)}/10
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
