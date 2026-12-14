import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Plus,
  Radio,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CargoType } from '../types/logistics';
import type { ExamPacingMode, LiveRoomSnapshot } from '../types/liveRoom';
import {
  RA2_INCOTERMS,
  haversineKm,
  type LabLoadUnit,
  type Ra2IncotermCode,
} from '../data/ra2Cases';
import { WORLD_CITIES_CATALOG, type CitySeed } from '../data/worldGamePool';
import {
  buildLiveRoomCasesFromDrafts,
  createDraftFromProceduralSample,
  downloadExamExcelTemplate,
  generateSampleExamCases,
  parseExamSpreadsheetFile,
  suggestRecommendedIncoterms,
  suggestRecommendedUnits,
  type ExamCaseDraft,
} from '../utils/examWorkbook';
import {
  deleteExamBank,
  fetchExamBanks,
  saveExamBank,
  type ExamBankCaseItem,
  type ExamBankRecord,
} from '../utils/firebase';

const CARGO_LABELS: Record<CargoType, string> = {
  general: 'Carga General',
  perishable: 'Perecederos / Agro',
  refrigerated: 'Refrigerada (Reefer)',
  pharma: 'Farma / Biotech (GDP)',
  hazmat: 'ADR / Peligrosa',
  heavy_bulk: 'Granel Sólido / Acero',
  liquid_bulk: 'Granel Líquido / Cisterna',
  oversized: 'Proyecto / OOG',
  automotive: 'Automoción / Ro-Ro',
  high_value: 'Alto Valor / Urgente',
};

const LOAD_UNITS: Array<{ id: LabLoadUnit; label: string }> = [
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

interface ExamBuilderStudioProps {
  defaultHostName: string;
  onLaunchLiveRoom: (payload: {
    code: string;
    hostSecret: string;
    room: LiveRoomSnapshot;
  }) => void;
  onCancel?: () => void;
  compactHeader?: boolean;
}

export const ExamBuilderStudio: React.FC<ExamBuilderStudioProps> = ({
  defaultHostName,
  onLaunchLiveRoom,
  onCancel,
  compactHeader = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [examTitle, setExamTitle] = useState<string>('Examen Práctico RA2 · Rutas Multimodales');
  const [hostName, setHostName] = useState<string>(defaultHostName || 'Profesor');
  const [examPacing, setExamPacing] = useState<ExamPacingMode>('student_paced');
  const [startMode, setStartMode] = useState<'lobby' | 'active'>('lobby');
  const [editingBankId, setEditingBankId] = useState<string | undefined>(undefined);
  const [editingCreatedAt, setEditingCreatedAt] = useState<string | undefined>(undefined);

  const [cases, setCases] = useState<ExamCaseDraft[]>(() => [createDraftFromProceduralSample(0)]);
  const [savedBanks, setSavedBanks] = useState<ExamBankRecord[]>([]);
  const [loadingBanks, setLoadingBanks] = useState<boolean>(true);
  const [savingBank, setSavingBank] = useState<boolean>(false);
  const [launching, setLaunching] = useState<boolean>(false);
  const [importingExcel, setImportingExcel] = useState<boolean>(false);

  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
    details?: string[];
  } | null>(null);

  // Manual quick-add form state
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [origFilter, setOrigFilter] = useState('');
  const [destFilter, setDestFilter] = useState('');
  const [newOrigCity, setNewOrigCity] = useState<CitySeed>(
    () => WORLD_CITIES_CATALOG.find((c) => c.city === 'Zaragoza') || WORLD_CITIES_CATALOG[0]
  );
  const [newDestCity, setNewDestCity] = useState<CitySeed>(
    () => WORLD_CITIES_CATALOG.find((c) => c.city === 'Duisburgo') || WORLD_CITIES_CATALOG[5]
  );
  const [newProduct, setNewProduct] = useState('Autopartes y troqueles industriales');
  const [newCargoType, setNewCargoType] = useState<CargoType>('heavy_bulk');
  const [newWeightKg, setNewWeightKg] = useState('19500');
  const [newVolumeM3, setNewVolumeM3] = useState('46');
  const [newBudgetEur, setNewBudgetEur] = useState('4500');
  const [newMaxDays, setNewMaxDays] = useState('7');
  const [newBriefing, setNewBriefing] = useState('');
  const [newCustomRules, setNewCustomRules] = useState(false);
  const [newUnits, setNewUnits] = useState<LabLoadUnit[]>(['FCL_40', 'FTL']);
  const [newIncoterms, setNewIncoterms] = useState<Ra2IncotermCode[]>(['FCA', 'DAP', 'CPT']);

  const filteredOrigCities = useMemo(() => {
    const q = origFilter.trim().toLowerCase();
    if (!q) return WORLD_CITIES_CATALOG.slice(0, 60);
    return WORLD_CITIES_CATALOG.filter((c) => `${c.city} ${c.country}`.toLowerCase().includes(q)).slice(0, 60);
  }, [origFilter]);

  const filteredDestCities = useMemo(() => {
    const q = destFilter.trim().toLowerCase();
    if (!q) return WORLD_CITIES_CATALOG.slice(0, 60);
    return WORLD_CITIES_CATALOG.filter((c) => `${c.city} ${c.country}`.toLowerCase().includes(q)).slice(0, 60);
  }, [destFilter]);

  const refreshSavedBanks = async () => {
    setLoadingBanks(true);
    try {
      const list = await fetchExamBanks();
      setSavedBanks(list);
    } finally {
      setLoadingBanks(false);
    }
  };

  useEffect(() => {
    void refreshSavedBanks();
  }, []);

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingExcel(true);
    setStatusNotice(null);
    try {
      const { cases: parsed, warnings } = await parseExamSpreadsheetFile(file);
      setCases(parsed);
      const baseTitle = file.name.replace(/\.(xlsx|xls|csv)$/i, '').replace(/[_-]+/g, ' ').trim();
      if (baseTitle) setExamTitle(baseTitle);
      setEditingBankId(undefined);
      setEditingCreatedAt(undefined);

      setStatusNotice({
        type: warnings.length > 0 ? 'warning' : 'success',
        text: `Importados ${parsed.length} supuestos desde «${file.name}».`,
        details: warnings.slice(0, 6),
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo leer el archivo Excel.',
      });
    } finally {
      setImportingExcel(false);
    }
  };

  const handleGenerate20SampleCases = () => {
    const batch = generateSampleExamCases(20);
    setCases(batch);
    setEditingBankId(undefined);
    setEditingCreatedAt(undefined);
    setExamTitle('Batería de Examen (20 supuestos multimodales)');
    setStatusNotice({
      type: 'success',
      text: 'Generados 20 supuestos diversos listos para editar, guardar o lanzar con QR.',
    });
  };

  const handleAddManualCase = (e: React.FormEvent) => {
    e.preventDefault();
    const w = Number(newWeightKg);
    const v = Number(newVolumeM3);
    const b = Number(newBudgetEur);
    const d = Number(newMaxDays);
    if (!newProduct.trim() || !Number.isFinite(w) || w <= 0 || !Number.isFinite(v) || v <= 0) {
      setStatusNotice({
        type: 'error',
        text: 'Indica mercancía, peso (kg) y volumen (m³) válidos.',
      });
      return;
    }
    if (!Number.isFinite(b) || b <= 0 || !Number.isFinite(d) || d <= 0) {
      setStatusNotice({
        type: 'error',
        text: 'El presupuesto (€) y el plazo (días) deben ser mayores que cero.',
      });
      return;
    }

    const distKm = haversineKm(newOrigCity, newDestCity);
    if (distKm < 25) {
      setStatusNotice({
        type: 'error',
        text: 'El origen y destino están demasiado cerca. Elige ciudades distintas.',
      });
      return;
    }

    const units = newCustomRules
      ? newUnits
      : suggestRecommendedUnits(newCargoType, w, v, d, distKm);
    const incoterms = newCustomRules
      ? newIncoterms
      : suggestRecommendedIncoterms(
          newOrigCity.region,
          newDestCity.region,
          distKm,
          units.includes('AIR_ULD')
        );

    const draft: ExamCaseDraft = {
      id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: `${newOrigCity.city} (${newOrigCity.country}) → ${newDestCity.city} (${newDestCity.country})`,
      originCity: newOrigCity.city,
      originCountry: newOrigCity.country,
      originLat: newOrigCity.lat,
      originLng: newOrigCity.lng,
      originRegion: newOrigCity.region,
      destinationCity: newDestCity.city,
      destinationCountry: newDestCity.country,
      destinationLat: newDestCity.lat,
      destinationLng: newDestCity.lng,
      destinationRegion: newDestCity.region,
      productName: newProduct.trim(),
      cargoType: newCargoType,
      weightKg: Math.round(w),
      volumeM3: Math.round(v * 10) / 10,
      maxBudgetEur: Math.round(b),
      maxDays: Math.round(d),
      briefing:
        newBriefing.trim() ||
        `Transportar ${Math.round(w).toLocaleString('es-ES')} kg (${v} m³) de ${newProduct.trim()} desde ${newOrigCity.city} hasta ${newDestCity.city} sin superar ${Math.round(b).toLocaleString('es-ES')} € ni ${Math.round(d)} días.`,
      recommendedIncoterms: incoterms,
      recommendedLoadUnits: units,
    };

    setCases((prev) => [...prev, draft].slice(0, 50));
    setShowAddForm(false);
    setNewBriefing('');
    setStatusNotice({
      type: 'success',
      text: `Supuesto añadido (${cases.length + 1} en la batería).`,
    });
  };

  const handleSaveBank = async () => {
    if (cases.length === 0) {
      setStatusNotice({ type: 'error', text: 'Añade al menos 1 supuesto antes de guardar el examen.' });
      return;
    }
    setSavingBank(true);
    setStatusNotice(null);
    try {
      const cleanCases: ExamBankCaseItem[] = cases.slice(0, 50).map((c) => ({
        id: c.id,
        title: c.title,
        originCity: c.originCity,
        originCountry: c.originCountry,
        originLat: c.originLat,
        originLng: c.originLng,
        originRegion: c.originRegion,
        destinationCity: c.destinationCity,
        destinationCountry: c.destinationCountry,
        destinationLat: c.destinationLat,
        destinationLng: c.destinationLng,
        destinationRegion: c.destinationRegion,
        productName: c.productName,
        cargoType: c.cargoType,
        weightKg: c.weightKg,
        volumeM3: c.volumeM3,
        maxBudgetEur: c.maxBudgetEur,
        maxDays: c.maxDays,
        briefing: c.briefing,
        recommendedIncoterms: c.recommendedIncoterms,
        recommendedLoadUnits: c.recommendedLoadUnits,
      }));

      const saved = await saveExamBank({
        id: editingBankId,
        createdAt: editingCreatedAt,
        title: examTitle,
        examPacing,
        cases: cleanCases,
      });
      setEditingBankId(saved.id);
      setEditingCreatedAt(saved.createdAt);
      await refreshSavedBanks();
      setStatusNotice({
        type: 'success',
        text: `Examen «${saved.title}» guardado con ${saved.casesCount} supuesto(s). Ya puedes lanzarlo en cualquier momento con código y QR.`,
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudo guardar el examen en Firestore.',
      });
    } finally {
      setSavingBank(false);
    }
  };

  const handleLoadBank = (bank: ExamBankRecord) => {
    setExamTitle(bank.title);
    setExamPacing(bank.examPacing);
    setEditingBankId(bank.id);
    setEditingCreatedAt(bank.createdAt);
    setCases(
      bank.cases.map((c) => ({
        ...c,
        recommendedIncoterms: (c.recommendedIncoterms || ['FCA', 'CIF', 'DAP']) as Ra2IncotermCode[],
        recommendedLoadUnits: (c.recommendedLoadUnits || ['FCL_40', 'FTL']) as LabLoadUnit[],
      }))
    );
    setStatusNotice({
      type: 'success',
      text: `Cargado examen «${bank.title}» (${bank.cases.length} supuestos).`,
    });
  };

  const handleDeleteBank = async (id: string) => {
    await deleteExamBank(id);
    if (editingBankId === id) {
      setEditingBankId(undefined);
      setEditingCreatedAt(undefined);
    }
    await refreshSavedBanks();
  };

  const handleLaunchCases = async (
    targetCases: ExamCaseDraft[],
    title: string,
    pacing: ExamPacingMode
  ) => {
    if (targetCases.length === 0) {
      setStatusNotice({ type: 'error', text: 'Debe haber al menos 1 supuesto para iniciar la sala.' });
      return;
    }
    setLaunching(true);
    setStatusNotice(null);
    try {
      const builtCases = buildLiveRoomCasesFromDrafts(targetCases, hostName);
      const res = await fetch('/api/live-rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: hostName.trim() || 'Profesor',
          examTitle: title.trim() || `Examen (${builtCases.length} supuestos)`,
          examPacing: pacing,
          cases: builtCases,
          mission: builtCases[0].mission,
          originHub: builtCases[0].originHub,
          destinationHub: builtCases[0].destinationHub,
          autoStart: startMode === 'active',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.code || !data?.hostSecret || !data?.room) {
        setStatusNotice({
          type: 'error',
          text: data?.error?.message || 'No se pudo iniciar la sala en vivo.',
        });
        return;
      }
      onLaunchLiveRoom({
        code: data.code,
        hostSecret: data.hostSecret,
        room: data.room,
      });
    } catch {
      setStatusNotice({
        type: 'error',
        text: 'Error de conexión con el servidor al crear la sala de examen.',
      });
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Excel Quick Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            {!compactHeader && (
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Generador de Exámenes Prácticos (Excel + Código y QR)
              </h2>
            )}
            <p className="text-xs text-slate-600 max-w-2xl">
              Prepara baterías de 1 a 50 supuestos manualmente o importando un Excel (ciudad de origen, destino, mercancía, peso, volumen, presupuesto y plazo), guárdalas y lánzalas en directo con QR estilo Kahoot.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleImportExcelFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => downloadExamExcelTemplate(20)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 hover:text-[#1A4CE0] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Plantilla Excel (20)</span>
            </button>

            <button
              type="button"
              disabled={importingExcel}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-2xs cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {importingExcel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>Subir Excel (.xlsx / .csv)</span>
            </button>

            <button
              type="button"
              onClick={handleGenerate20SampleCases}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#EFF4FF] border border-[#1A4CE0]/20 text-[#1A4CE0] hover:bg-[#E0EAFF] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Generar 20 supuestos</span>
            </button>
          </div>
        </div>

        {/* Exam Metadata + Pacing Controls */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Nombre del examen / convocatoria
            </label>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              placeholder="Ej. Examen Final Logística · 20 Supuestos"
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Profesor / Anfitrión
            </label>
            <input
              type="text"
              value={hostName}
              onChange={(e) => setHostName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Dinámica de avance entre supuestos
            </label>
            <div className="inline-flex w-full p-0.5 rounded-lg bg-[#F3F5F8] border border-slate-200/80 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setExamPacing('student_paced')}
                className={`flex-1 py-1.5 px-2 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  examPacing === 'student_paced'
                    ? 'bg-white text-[#1A4CE0] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Examen continuo (1→N)
              </button>
              <button
                type="button"
                onClick={() => setExamPacing('teacher_paced')}
                className={`flex-1 py-1.5 px-2 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  examPacing === 'teacher_paced'
                    ? 'bg-white text-[#1A4CE0] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Paso a paso (Kahoot)
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-500">Al pulsar Lanzar:</span>
            <button
              type="button"
              onClick={() => setStartMode('lobby')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                startMode === 'lobby'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Sala de espera con QR (recomendado)
            </button>
            <button
              type="button"
              onClick={() => setStartMode('active')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                startMode === 'active'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Acceso directo abierto
            </button>
          </div>

          <span className="text-[11px] text-slate-500">
            {examPacing === 'student_paced'
              ? 'Cada alumno avanza del supuesto 1 al último tras entregar cada caso.'
              : 'Toda la clase resuelve el mismo supuesto hasta que tú pulses Siguiente.'}
          </span>
        </div>
      </div>

      {statusNotice && (
        <div
          className={`p-3.5 rounded-xl border text-xs space-y-1 ${
            statusNotice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : statusNotice.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="font-semibold flex items-center gap-1.5">
            {statusNotice.type === 'success' && <Check className="w-4 h-4 shrink-0" />}
            <span>{statusNotice.text}</span>
          </div>
          {statusNotice.details && statusNotice.details.length > 0 && (
            <ul className="list-disc pl-5 text-[11px] space-y-0.5 opacity-90">
              {statusNotice.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Cases Table + Manual Add */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#1A4CE0]" />
            <h3 className="text-xs font-bold text-slate-900">
              Supuestos incluidos en este examen ({cases.length} / 50)
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-slate-200 hover:border-[#1A4CE0] text-xs font-semibold text-slate-700 hover:text-[#1A4CE0] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showAddForm ? 'Cerrar formulario' : 'Añadir supuesto manual'}</span>
            </button>
            {cases.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCases([]);
                  setEditingBankId(undefined);
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                Vaciar lista
              </button>
            )}
          </div>
        </div>

        {/* Inline Manual Case Composer */}
        {showAddForm && (
          <form
            onSubmit={handleAddManualCase}
            className="p-4 sm:p-5 bg-[#F8FAFC] border-b border-slate-200 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-700">Origen</label>
                <input
                  type="text"
                  value={origFilter}
                  onChange={(e) => setOrigFilter(e.target.value)}
                  placeholder="Filtrar ciudad origen..."
                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                />
                <select
                  value={`${newOrigCity.city}::${newOrigCity.country}`}
                  onChange={(e) => {
                    const match = WORLD_CITIES_CATALOG.find(
                      (c) => `${c.city}::${c.country}` === e.target.value
                    );
                    if (match) setNewOrigCity(match);
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold"
                >
                  {!filteredOrigCities.some((c) => c.city === newOrigCity.city) && (
                    <option value={`${newOrigCity.city}::${newOrigCity.country}`}>
                      {newOrigCity.city}, {newOrigCity.country}
                    </option>
                  )}
                  {filteredOrigCities.map((c) => (
                    <option key={`${c.city}-${c.country}-${c.lat}`} value={`${c.city}::${c.country}`}>
                      {c.city}, {c.country} ({c.region})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-700">Destino</label>
                <input
                  type="text"
                  value={destFilter}
                  onChange={(e) => setDestFilter(e.target.value)}
                  placeholder="Filtrar ciudad destino..."
                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                />
                <select
                  value={`${newDestCity.city}::${newDestCity.country}`}
                  onChange={(e) => {
                    const match = WORLD_CITIES_CATALOG.find(
                      (c) => `${c.city}::${c.country}` === e.target.value
                    );
                    if (match) setNewDestCity(match);
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold"
                >
                  {!filteredDestCities.some((c) => c.city === newDestCity.city) && (
                    <option value={`${newDestCity.city}::${newDestCity.country}`}>
                      {newDestCity.city}, {newDestCity.country}
                    </option>
                  )}
                  {filteredDestCities.map((c) => (
                    <option key={`${c.city}-${c.country}-${c.lat}`} value={`${c.city}::${c.country}`}>
                      {c.city}, {c.country} ({c.region})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Mercancía
                </label>
                <input
                  type="text"
                  value={newProduct}
                  onChange={(e) => setNewProduct(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tipo carga
                </label>
                <select
                  value={newCargoType}
                  onChange={(e) => setNewCargoType(e.target.value as CargoType)}
                  className="w-full h-9 px-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold"
                >
                  {(Object.keys(CARGO_LABELS) as CargoType[]).map((k) => (
                    <option key={k} value={k}>
                      {CARGO_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Peso (kg)
                </label>
                <input
                  type="number"
                  min={1}
                  value={newWeightKg}
                  onChange={(e) => setNewWeightKg(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Vol (m³)
                </label>
                <input
                  type="number"
                  min={0.5}
                  step="0.5"
                  value={newVolumeM3}
                  onChange={(e) => setNewVolumeM3(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold"
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tope €
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={50}
                    value={newBudgetEur}
                    onChange={(e) => setNewBudgetEur(e.target.value)}
                    className="w-full h-9 px-2 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Días
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={newMaxDays}
                    onChange={(e) => setNewMaxDays(e.target.value)}
                    className="w-full h-9 px-2 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Enunciado / nota para el alumno (opcional)
                </label>
                <input
                  type="text"
                  value={newBriefing}
                  onChange={(e) => setNewBriefing(e.target.value)}
                  placeholder="Si lo dejas vacío se redacta automáticamente con los datos anteriores."
                  className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs"
                />
              </div>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Añadir a la batería
              </button>
            </div>

            <div className="pt-1">
              <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newCustomRules}
                  onChange={(e) => setNewCustomRules(e.target.checked)}
                />
                <span>Personalizar Incoterms y unidades con máxima puntuación para este supuesto</span>
              </label>

              {newCustomRules && (
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70">
                  <div className="flex flex-wrap gap-1">
                    {LOAD_UNITS.map((u) => {
                      const active = newUnits.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() =>
                            setNewUnits((prev) =>
                              prev.includes(u.id)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== u.id)
                                  : prev
                                : [...prev, u.id]
                            )
                          }
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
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

                  <div className="flex flex-wrap gap-1">
                    {RA2_INCOTERMS.map((inc) => {
                      const active = newIncoterms.includes(inc.code);
                      return (
                        <button
                          key={inc.code}
                          type="button"
                          onClick={() =>
                            setNewIncoterms((prev) =>
                              prev.includes(inc.code)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== inc.code)
                                  : prev
                                : [...prev, inc.code]
                            )
                          }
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
              )}
            </div>
          </form>
        )}

        {cases.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <p className="font-semibold text-slate-700">No hay supuestos cargados todavía.</p>
            <p>
              Pulsa <strong>Subir Excel</strong>, descarga la <strong>Plantilla de 20 supuestos</strong> o pulsa <strong>Generar 20 supuestos</strong> para empezar al instante.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-bold text-slate-500 sticky top-0 z-10">
                <tr>
                  <th className="py-2.5 px-3 w-10">#</th>
                  <th className="py-2.5 px-3">Corredor (Origen → Destino)</th>
                  <th className="py-2.5 px-3">Mercancía</th>
                  <th className="py-2.5 px-3 text-right">Peso / Vol</th>
                  <th className="py-2.5 px-3 text-right">Topes</th>
                  <th className="py-2.5 px-3">Criterio Óptimo</th>
                  <th className="py-2.5 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cases.map((c, idx) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-400 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900">
                        {c.originCity} → {c.destinationCity}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.originCountry} · {c.destinationCountry}
                        {c.locationNotice ? ` · ${c.locationNotice}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-800 max-w-[230px] truncate">
                        {c.productName}
                      </div>
                      <div className="text-[11px] text-slate-500">{CARGO_LABELS[c.cargoType]}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      <div>{c.weightKg.toLocaleString('es-ES')} kg</div>
                      <div className="text-[11px] text-slate-500">{c.volumeM3} m³</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      <div>{c.maxBudgetEur.toLocaleString('es-ES')} €</div>
                      <div className="text-[11px] text-slate-500">{c.maxDays} días</div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] font-mono text-slate-600">
                      <div className="truncate max-w-[160px]">{c.recommendedIncoterms.join(', ')}</div>
                      <div className="text-slate-400 truncate max-w-[160px]">
                        {c.recommendedLoadUnits.join(', ')}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setCases((prev) => prev.filter((item) => item.id !== c.id))}
                        aria-label="Eliminar supuesto"
                        className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Sticky Footer Bar: Save + Launch QR */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200/80 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
          ) : (
            <div className="text-xs text-slate-500">
              Guarda el examen en tu banco o lánzalo directamente al proyector con código y QR.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={savingBank || cases.length === 0}
              onClick={() => void handleSaveBank()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-800 hover:text-[#1A4CE0] text-xs font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              {savingBank ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{editingBankId ? 'Actualizar examen guardado' : 'Guardar examen'}</span>
            </button>

            <button
              type="button"
              disabled={launching || cases.length === 0}
              onClick={() => void handleLaunchCases(cases, examTitle, examPacing)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              {launching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Radio className="w-4 h-4" />}
              <span>Iniciar examen en vivo (Código + QR)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Saved Exam Banks */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#1A4CE0]" />
            <h3 className="text-xs font-bold text-slate-900">
              Banco de exámenes guardados ({savedBanks.length})
            </h3>
          </div>
          {loadingBanks && <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />}
        </div>

        {savedBanks.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Aún no has guardado ningún examen. Cuando pulses <strong>Guardar examen</strong> aparecerá aquí para reutilizarlo en futuras clases con un clic.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {savedBanks.map((bank) => (
              <div
                key={bank.id}
                className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    {bank.title}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {bank.casesCount} supuestos ·{' '}
                    {bank.examPacing === 'teacher_paced'
                      ? 'Paso a paso (Kahoot)'
                      : 'Examen continuo (1→N)'}{' '}
                    · Actualizado {new Date(bank.updatedAt).toLocaleDateString('es-ES')}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoadBank(bank)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Editar / Ver
                  </button>
                  <button
                    type="button"
                    disabled={launching}
                    onClick={() =>
                      void handleLaunchCases(
                        bank.cases.map((c) => ({
                          ...c,
                          recommendedIncoterms: (c.recommendedIncoterms || ['FCA', 'CIF', 'DAP']) as Ra2IncotermCode[],
                          recommendedLoadUnits: (c.recommendedLoadUnits || ['FCL_40', 'FTL']) as LabLoadUnit[],
                        })),
                        bank.title,
                        bank.examPacing
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span>Lanzar QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBank(bank.id)}
                    aria-label="Eliminar examen guardado"
                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
