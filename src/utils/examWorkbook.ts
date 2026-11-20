import * as XLSX from 'xlsx';
import type { CargoType } from '../types/logistics';
import type { LiveRoomCase, LiveRoomSnapshot } from '../types/liveRoom';
import type { Ra2SubmissionRecord } from './firebase';
import {
  recomputeParticipantFromRounds,
  sortLiveParticipants,
} from './liveRoomHelpers';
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

export interface ExamCaseDraft {
  id: string;
  title: string;
  originCity: string;
  originCountry: string;
  originLat: number;
  originLng: number;
  originRegion: Ra2Hub['region'];
  destinationCity: string;
  destinationCountry: string;
  destinationLat: number;
  destinationLng: number;
  destinationRegion: Ra2Hub['region'];
  productName: string;
  cargoType: CargoType;
  weightKg: number;
  volumeM3: number;
  maxBudgetEur: number;
  maxDays: number;
  briefing: string;
  recommendedIncoterms: Ra2IncotermCode[];
  recommendedLoadUnits: LabLoadUnit[];
  locationNotice?: string;
}

const VALID_INCOTERMS = new Set<Ra2IncotermCode>(RA2_INCOTERMS.map((i) => i.code));
const VALID_LOAD_UNITS = new Set<LabLoadUnit>([
  'FCL_40',
  'FCL_20',
  'REEFER_40',
  'FTL',
  'LCL',
  'LTL',
  'DRY_BULK',
  'LIQUID_BULK',
  'BREAKBULK',
  'RORO',
  'AIR_ULD',
]);

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const CITY_ALIASES: Record<string, string> = {
  shanghai: 'shanghai',
  duisburg: 'duisburgo',
  munich: 'munich',
  moscow: 'moscu',
  genoa: 'genova',
  marseille: 'marsella',
  antwerp: 'amberes',
  london: 'londres',
  'new york': 'nueva york',
  'los angeles': 'los angeles',
  tokyo: 'tokio',
  beijing: 'pekin',
  peking: 'pekin',
  seoul: 'seul',
  cairo: 'el cairo',
  tangier: 'tanger',
  algiers: 'argel',
  lisbon: 'lisboa',
  milan: 'milano',
  naples: 'napoles',
  venice: 'venecia',
  gothenburg: 'gotemburgo',
  copenhagen: 'copenhague',
  warsaw: 'varsovia',
  prague: 'praga',
  vienna: 'viena',
  geneva: 'ginebra',
  zurich: 'zurich',
  bordeaux: 'burdeos',
  rome: 'roma',
  florence: 'florencia',
  brussels: 'bruselas',
  cologne: 'colonia',
  frankfurt: 'francfort',
  hamburg: 'hamburgo',
  hannover: 'hannover',
  nuremberg: 'nuremberg',
  stuttgart: 'stuttgart',
  athens: 'atenas',
  istanbul: 'estambul',
  singapore: 'singapur',
  'hong kong': 'hong kong',
  mexico: 'ciudad de mexico',
  'mexico city': 'ciudad de mexico',
  bogota: 'bogota',
  panama: 'ciudad de panama',
};

function inferRegionFromCoords(lat: number, lng: number): Ra2Hub['region'] {
  if (lng < -30) return 'América';
  if (lng > 55) return 'Asia';
  if (lat >= 34.5) return 'UE';
  return 'MENA';
}

export function suggestRecommendedUnits(
  cargoType: CargoType,
  weightKg: number,
  volumeM3: number,
  maxDays: number,
  distKm: number
): LabLoadUnit[] {
  if (maxDays <= 5 && weightKg <= 4500 && distKm > 1200) return ['AIR_ULD'];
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

export function suggestRecommendedIncoterms(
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

export function resolveCitySeedForExam(
  cityNameRaw: string,
  countryRaw?: string,
  explicitLat?: number,
  explicitLng?: number
): { seed: CitySeed; matchedCatalog: boolean; warning?: string } {
  const cleanCity = cityNameRaw.trim();
  const cleanCountry = (countryRaw || '').trim();

  if (
    typeof explicitLat === 'number' &&
    typeof explicitLng === 'number' &&
    Number.isFinite(explicitLat) &&
    Number.isFinite(explicitLng) &&
    Math.abs(explicitLat) <= 85 &&
    Math.abs(explicitLng) <= 180
  ) {
    return {
      seed: {
        city: cleanCity || 'Ubicación manual',
        country: cleanCountry || 'Personalizado',
        region: inferRegionFromCoords(explicitLat, explicitLng),
        lat: explicitLat,
        lng: explicitLng,
      },
      matchedCatalog: true,
    };
  }

  const normCity = normalizeText(cleanCity);
  const aliased = CITY_ALIASES[normCity] || normCity;
  const normCountry = normalizeText(cleanCountry);

  if (aliased) {
    // 1. Exact city + country match
    if (normCountry) {
      const exactBoth = WORLD_CITIES_CATALOG.find(
        (c) => normalizeText(c.city) === aliased && normalizeText(c.country).includes(normCountry)
      );
      if (exactBoth) return { seed: exactBoth, matchedCatalog: true };
    }
    // 2. Exact city match
    const exactCity = WORLD_CITIES_CATALOG.find((c) => normalizeText(c.city) === aliased);
    if (exactCity) return { seed: exactCity, matchedCatalog: true };

    // 3. Partial match
    const partial = WORLD_CITIES_CATALOG.find((c) => {
      const nc = normalizeText(c.city);
      return nc.includes(aliased) || aliased.includes(nc);
    });
    if (partial) return { seed: partial, matchedCatalog: true };
  }

  // Fallback to Madrid / hub warning if not found and no manual coords provided
  const fallback = WORLD_CITIES_CATALOG[0];
  return {
    seed: {
      city: cleanCity || fallback.city,
      country: cleanCountry || fallback.country,
      region: fallback.region,
      lat: fallback.lat,
      lng: fallback.lng,
    },
    matchedCatalog: false,
    warning: `No se halló «${cleanCity}» en el catálogo ni trae lat/lng manuales; se usaron coordenadas de referencia de ${fallback.city}.`,
  };
}

function parseCargoType(raw: unknown): CargoType {
  const v = normalizeText(raw);
  if (v.includes('pharma') || v.includes('farma') || v.includes('vacun') || v.includes('biotech') || v.includes('gdp')) {
    return 'pharma';
  }
  if (v.includes('perish') || v.includes('pereced') || v.includes('fruta') || v.includes('flor') || v.includes('agro')) {
    return 'perishable';
  }
  if (v.includes('refrig') || v.includes('frio') || v.includes('reefer') || v.includes('congel')) {
    return 'refrigerated';
  }
  if (v.includes('liquid') || v.includes('cisterna') || v.includes('tank') || v.includes('aceite') || v.includes('vino')) {
    return 'liquid_bulk';
  }
  if (v.includes('oversiz') || v.includes('sobredim') || v.includes('oog') || v.includes('proyect') || v.includes('breakbulk') || v.includes('turbina')) {
    return 'oversized';
  }
  if (v.includes('auto') || v.includes('vehic') || v.includes('coche') || v.includes('roro') || v.includes('ro-ro')) {
    return 'automotive';
  }
  if (v.includes('hazmat') || v.includes('peligr') || v.includes('adr') || v.includes('imdg')) {
    return 'hazmat';
  }
  if (v.includes('high') || v.includes('alto') || v.includes('urgent') || v.includes('valor') || v.includes('electr')) {
    return 'high_value';
  }
  if (v.includes('heavy') || v.includes('pesad') || v.includes('maquin') || v.includes('acero') || v.includes('bulk') || v.includes('granel')) {
    return 'heavy_bulk';
  }
  return 'general';
}

function parseIncotermsList(raw: unknown): Ra2IncotermCode[] | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  const parts = s
    .split(/[,;/\s]+/)
    .map((p) => p.trim() as Ra2IncotermCode)
    .filter((p) => VALID_INCOTERMS.has(p));
  return parts.length > 0 ? Array.from(new Set(parts)) : null;
}

function parseLoadUnitsList(raw: unknown): LabLoadUnit[] | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  const normalized = s.replace(/'/g, '').replace(/-/g, '_');
  const parts = normalized
    .split(/[,;/\s]+/)
    .map((p) => {
      const clean = p.trim();
      if (clean === '20FCL' || clean === 'FCL20') return 'FCL_20';
      if (clean === '40FCL' || clean === 'FCL40') return 'FCL_40';
      if (clean === '40REEFER' || clean === 'REEFER40' || clean === 'REEFER') return 'REEFER_40';
      if (clean === 'GRANEL' || clean === 'GRANEL_SOLIDO' || clean === 'BULK' || clean === 'DRYBULK') return 'DRY_BULK';
      if (clean === 'GRANEL_LIQUIDO' || clean === 'CISTERNA' || clean === 'ISOTANK' || clean === 'LIQUIDBULK') return 'LIQUID_BULK';
      if (clean === 'BREAK_BULK' || clean === 'OOG' || clean === 'PROYECTO') return 'BREAKBULK';
      if (clean === 'RO_RO' || clean === 'RODADA') return 'RORO';
      if (clean === 'AIR' || clean === 'AIRULD' || clean === 'ULD') return 'AIR_ULD';
      return clean;
    })
    .filter((p): p is LabLoadUnit => VALID_LOAD_UNITS.has(p as LabLoadUnit));
  return parts.length > 0 ? Array.from(new Set(parts)) : null;
}

function toFiniteNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function pickCol(row: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(row);
  for (const cand of candidates) {
    const nc = normalizeText(cand);
    const found = entries.find(([k]) => normalizeText(k) === nc);
    if (found && String(found[1] ?? '').trim() !== '') return found[1];
  }
  return undefined;
}

export function createDraftFromProceduralSample(indexHint = 0): ExamCaseDraft {
  const sample = spawnProceduralGameMission();
  const dashIdx = sample.mission.cargoLabel.indexOf('—');
  const productName =
    dashIdx >= 0
      ? sample.mission.cargoLabel.slice(dashIdx + 1).trim()
      : sample.mission.cargoLabel;

  return {
    id: `case_${Date.now()}_${indexHint}_${Math.random().toString(36).slice(2, 6)}`,
    title: sample.mission.title,
    originCity: sample.originHub.city,
    originCountry: sample.originHub.country,
    originLat: sample.originHub.location.lat,
    originLng: sample.originHub.location.lng,
    originRegion: sample.originHub.region,
    destinationCity: sample.destinationHub.city,
    destinationCountry: sample.destinationHub.country,
    destinationLat: sample.destinationHub.location.lat,
    destinationLng: sample.destinationHub.location.lng,
    destinationRegion: sample.destinationHub.region,
    productName,
    cargoType: sample.mission.cargoType,
    weightKg: sample.mission.weightKg,
    volumeM3: sample.mission.volumeM3,
    maxBudgetEur: sample.mission.maxBudgetEur,
    maxDays: sample.mission.maxDays,
    briefing: sample.mission.briefing,
    recommendedIncoterms: sample.mission.recommendedIncoterms,
    recommendedLoadUnits: sample.mission.recommendedLoadUnits,
  };
}

export function generateSampleExamCases(count = 20): ExamCaseDraft[] {
  const list: ExamCaseDraft[] = [];
  for (let i = 0; i < count; i++) {
    list.push(createDraftFromProceduralSample(i));
  }
  return list;
}

export async function parseExamSpreadsheetFile(
  file: File
): Promise<{ cases: ExamCaseDraft[]; warnings: string[] }> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('El archivo Excel no contiene ninguna hoja de cálculo.');
  }
  const sheet = wb.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  if (!rawRows || rawRows.length === 0) {
    throw new Error('La primera hoja del archivo está vacía. Descarga la plantilla Excel para ver las columnas.');
  }

  const warnings: string[] = [];
  const cases: ExamCaseDraft[] = [];

  const sliced = rawRows.slice(0, 50);
  if (rawRows.length > 50) {
    warnings.push(`Se han importado los primeros 50 supuestos de ${rawRows.length} filas (máximo por examen: 50).`);
  }

  sliced.forEach((row, idx) => {
    const rowNum = idx + 2;
    const origCityRaw = String(
      pickCol(row, ['origen_ciudad', 'origen', 'origin_city', 'origin', 'ciudad_origen']) ?? ''
    ).trim();
    const destCityRaw = String(
      pickCol(row, ['destino_ciudad', 'destino', 'destination_city', 'destination', 'ciudad_destino']) ?? ''
    ).trim();

    if (!origCityRaw && !destCityRaw) return;

    const origCountryRaw = String(
      pickCol(row, ['origen_pais', 'pais_origen', 'origin_country']) ?? ''
    ).trim();
    const destCountryRaw = String(
      pickCol(row, ['destino_pais', 'pais_destino', 'destination_country']) ?? ''
    ).trim();

    const origLat = toFiniteNumber(pickCol(row, ['origen_lat', 'lat_origen', 'origin_lat']));
    const origLng = toFiniteNumber(pickCol(row, ['origen_lng', 'lng_origen', 'origin_lng', 'origen_lon']));
    const destLat = toFiniteNumber(pickCol(row, ['destino_lat', 'lat_destino', 'destination_lat']));
    const destLng = toFiniteNumber(pickCol(row, ['destino_lng', 'lng_destino', 'destination_lng', 'destino_lon']));

    const origRes = resolveCitySeedForExam(origCityRaw, origCountryRaw, origLat, origLng);
    const destRes = resolveCitySeedForExam(destCityRaw, destCountryRaw, destLat, destLng);

    if (origRes.warning) warnings.push(`Fila ${rowNum}: ${origRes.warning}`);
    if (destRes.warning) warnings.push(`Fila ${rowNum}: ${destRes.warning}`);

    const productRaw = String(
      pickCol(row, ['mercancia', 'producto', 'carga', 'cargo', 'product']) ?? 'Carga general industrial paletizada'
    ).trim();
    const cargoType = parseCargoType(pickCol(row, ['tipo_carga', 'tipo', 'cargo_type', 'naturaleza']));
    const weightKg = Math.max(1, Math.round(toFiniteNumber(pickCol(row, ['peso_kg', 'peso', 'weight_kg', 'weight'])) ?? 12000));
    const volumeM3 = Math.max(0.5, Math.round((toFiniteNumber(pickCol(row, ['volumen_m3', 'volumen', 'volume_m3', 'volume'])) ?? 34) * 10) / 10);
    const maxBudgetEur = Math.max(150, Math.round(toFiniteNumber(pickCol(row, ['presupuesto_eur', 'presupuesto', 'budget_eur', 'budget', 'tope_eur'])) ?? 4800));
    const maxDays = Math.max(1, Math.round(toFiniteNumber(pickCol(row, ['plazo_dias', 'plazo', 'dias', 'max_days', 'days'])) ?? 14));

    const distKm = haversineKm(
      { lat: origRes.seed.lat, lng: origRes.seed.lng },
      { lat: destRes.seed.lat, lng: destRes.seed.lng }
    );

    const parsedUnits = parseLoadUnitsList(pickCol(row, ['unidades_validas', 'unidades', 'contenedor', 'load_units']));
    const recUnits = parsedUnits ?? suggestRecommendedUnits(cargoType, weightKg, volumeM3, maxDays, distKm);

    const parsedIncoterms = parseIncotermsList(pickCol(row, ['incoterms_validos', 'incoterms', 'incoterm']));
    const recIncoterms =
      parsedIncoterms ??
      suggestRecommendedIncoterms(
        origRes.seed.region,
        destRes.seed.region,
        distKm,
        recUnits.includes('AIR_ULD')
      );

    const customTitle = String(pickCol(row, ['titulo', 'title', 'supuesto']) ?? '').trim();
    const customBriefing = String(pickCol(row, ['contexto', 'enunciado', 'briefing', 'descripcion']) ?? '').trim();

    const title =
      customTitle ||
      `${origRes.seed.city} (${origRes.seed.country}) → ${destRes.seed.city} (${destRes.seed.country})`;

    const briefing =
      customBriefing ||
      `Expedición asignada por el docente: transportar ${weightKg.toLocaleString('es-ES')} kg (${volumeM3} m³) de ${productRaw} desde ${origRes.seed.city} hasta ${destRes.seed.city} sin superar ${maxBudgetEur.toLocaleString('es-ES')} € ni ${maxDays} días.`;

    cases.push({
      id: `xls_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      originCity: origRes.seed.city,
      originCountry: origRes.seed.country,
      originLat: origRes.seed.lat,
      originLng: origRes.seed.lng,
      originRegion: origRes.seed.region,
      destinationCity: destRes.seed.city,
      destinationCountry: destRes.seed.country,
      destinationLat: destRes.seed.lat,
      destinationLng: destRes.seed.lng,
      destinationRegion: destRes.seed.region,
      productName: productRaw,
      cargoType,
      weightKg,
      volumeM3,
      maxBudgetEur,
      maxDays,
      briefing,
      recommendedIncoterms: recIncoterms,
      recommendedLoadUnits: recUnits,
      locationNotice: !origRes.matchedCatalog || !destRes.matchedCatalog ? 'Revisar coordenadas' : undefined,
    });
  });

  if (cases.length === 0) {
    throw new Error('No se encontraron filas válidas con origen y destino en el Excel.');
  }

  return { cases, warnings };
}

export function downloadExamExcelTemplate(sampleRowsCount = 20): void {
  const samples = generateSampleExamCases(sampleRowsCount);
  const rows = samples.map((c, idx) => ({
    titulo: `Supuesto ${idx + 1}: ${c.originCity} → ${c.destinationCity}`,
    origen_ciudad: c.originCity,
    origen_pais: c.originCountry,
    origen_lat: '',
    origen_lng: '',
    destino_ciudad: c.destinationCity,
    destino_pais: c.destinationCountry,
    destino_lat: '',
    destino_lng: '',
    mercancia: c.productName,
    tipo_carga: c.cargoType,
    peso_kg: c.weightKg,
    volumen_m3: c.volumeM3,
    presupuesto_eur: c.maxBudgetEur,
    plazo_dias: c.maxDays,
    incoterms_validos: c.recommendedIncoterms.join(','),
    unidades_validas: c.recommendedLoadUnits.join(','),
    contexto: c.briefing,
  }));

  const instructions = [
    { Campo: 'origen_ciudad / destino_ciudad', Descripcion: 'Nombre de ciudad (más de 400 ciudades globales reconocidas automáticamente).', Ejemplo: 'Zaragoza / Duisburgo / Shanghái' },
    { Campo: 'origen_lat / origen_lng (opcional)', Descripcion: 'Solo necesario si quieres usar un polígono o ciudad que no esté en el catálogo.', Ejemplo: '41.6488 / -0.8891' },
    { Campo: 'tipo_carga', Descripcion: 'Valores admitidos: general, perishable, refrigerated, pharma, hazmat, heavy_bulk, liquid_bulk, oversized, automotive, high_value', Ejemplo: 'liquid_bulk' },
    { Campo: 'peso_kg / volumen_m3', Descripcion: 'Números positivos en kg y m³.', Ejemplo: '18500 / 48' },
    { Campo: 'presupuesto_eur / plazo_dias', Descripcion: 'Topes máximos que el alumno no debe superar.', Ejemplo: '4600 / 7' },
    { Campo: 'incoterms_validos (opcional)', Descripcion: 'Lista separada por comas entre los 11 Incoterms 2020. Si se deja vacío se sugieren los óptimos.', Ejemplo: 'FCA,DAP,CPT' },
    { Campo: 'unidades_validas (opcional)', Descripcion: 'FCL_20, FCL_40, REEFER_40, FTL, LCL, LTL, DRY_BULK, LIQUID_BULK, BREAKBULK, RORO, AIR_ULD.', Ejemplo: 'DRY_BULK,FCL_20' },
  ];

  const wb = XLSX.utils.book_new();
  const wsCases = XLSX.utils.json_to_sheet(rows);
  const wsHelp = XLSX.utils.json_to_sheet(instructions);
  XLSX.utils.book_append_sheet(wb, wsCases, 'Supuestos');
  XLSX.utils.book_append_sheet(wb, wsHelp, 'Instrucciones');
  XLSX.writeFile(wb, `Plantilla_Examen_RouteGen_${sampleRowsCount}_Supuestos.xlsx`);
}

export function buildLiveRoomCasesFromDrafts(
  drafts: ExamCaseDraft[],
  hostName: string
): LiveRoomCase[] {
  const baseNonce = Date.now();
  return drafts.map((d, idx) => {
    const nonce = baseNonce + idx * 17;
    const origSeed: CitySeed = {
      city: d.originCity,
      country: d.originCountry,
      region: d.originRegion || inferRegionFromCoords(d.originLat, d.originLng),
      lat: d.originLat,
      lng: d.originLng,
    };
    const destSeed: CitySeed = {
      city: d.destinationCity,
      country: d.destinationCountry,
      region: d.destinationRegion || inferRegionFromCoords(d.destinationLat, d.destinationLng),
      lat: d.destinationLat,
      lng: d.destinationLng,
    };
    const originHub = createZoneHubFromCitySeed(origSeed, 'origin', nonce, false);
    const destinationHub = createZoneHubFromCitySeed(destSeed, 'destination', nonce, false);
    const distKm = Math.round(haversineKm(originHub.location, destinationHub.location));

    const mission: Ra2Mission = {
      id: `exam_${nonce}_${idx}`,
      code: drafts.length > 1 ? `SUPUESTO ${idx + 1}/${drafts.length}` : 'SALA EN VIVO',
      title: d.title || `${originHub.city} (${originHub.country}) → ${destinationHub.city} (${destinationHub.country})`,
      client: `Examen práctico (${hostName.trim() || 'Profesor'})`,
      difficulty: distKm > 4000 || d.cargoType === 'hazmat' ? 'Avanzado' : 'Intermedio',
      originHubId: originHub.id,
      destinationHubId: destinationHub.id,
      cargoType: d.cargoType,
      cargoLabel: `${d.weightKg.toLocaleString('es-ES')} kg · ${d.volumeM3} m³ — ${d.productName}`,
      weightKg: Math.round(d.weightKg),
      volumeM3: Math.round(d.volumeM3 * 10) / 10,
      maxBudgetEur: Math.round(d.maxBudgetEur),
      maxDays: Math.round(d.maxDays),
      briefing:
        d.briefing.trim() ||
        `Supuesto ${idx + 1}: transportar ${d.weightKg.toLocaleString('es-ES')} kg (${d.volumeM3} m³) de ${d.productName} desde ${originHub.name} hasta ${destinationHub.name} sin superar ${d.maxBudgetEur.toLocaleString('es-ES')} € ni ${d.maxDays} días.`,
      keyChallenge: `Corredor ${originHub.city} → ${destinationHub.city} (~${distKm.toLocaleString('es-ES')} km) · Tope ${d.maxBudgetEur.toLocaleString('es-ES')} € / ${d.maxDays} días.`,
      recommendedIncoterms: d.recommendedIncoterms.length > 0 ? d.recommendedIncoterms : ['FCA', 'CIF', 'DAP'],
      recommendedLoadUnits: d.recommendedLoadUnits.length > 0 ? d.recommendedLoadUnits : ['FCL_40', 'FTL'],
      recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
      idealTemplates: [],
      isProcedural: true,
    };

    return { mission, originHub, destinationHub };
  });
}

export function exportLiveRoomGradesToExcel(room: LiveRoomSnapshot): void {
  const totalCases = Math.max(1, room.cases?.length || 1);
  const maxPossiblePoints = totalCases * 10;
  const normalizedParticipants = sortLiveParticipants(
    (room.participants || []).map((p) => recomputeParticipantFromRounds(p, totalCases))
  );

  const summaryRows = normalizedParticipants.map((p, idx) => {
    const completed = p.completedCount ?? (p.submitted ? 1 : 0);
    const rounds = p.roundResults || [];
    const totalPts =
      rounds.length > 0
        ? Math.round(rounds.reduce((s, r) => s + (Number(r.scoreOutOf10) || 0), 0) * 10) / 10
        : Math.round((p.totalScorePoints ?? (p.submitted ? p.scoreOutOf10 ?? 0 : 0)) * 10) / 10;
    const avgOutOf10 =
      completed > 0 ? Math.round((totalPts / completed) * 100) / 100 : (p.scoreOutOf10 ?? 0);

    const baseRow: Record<string, unknown> = {
      Puesto: completed > 0 ? idx + 1 : '-',
      Alumno: p.name,
      Completados: `${completed} / ${totalCases}`,
      Puntos_Acumulados: totalPts,
      Puntos_Maximos: maxPossiblePoints,
      Nota_Media_10: Number((avgOutOf10 ?? 0).toFixed(2)),
    };

    for (let cIdx = 0; cIdx < totalCases; cIdx++) {
      const round = rounds.find((r) => r.caseIndex === cIdx);
      baseRow[`Supuesto_${cIdx + 1}`] = round ? Number(round.scoreOutOf10.toFixed(1)) : '-';
    }

    baseRow.Ultimo_Incoterm = p.incoterm || '';
    baseRow.Ultimo_Coste_EUR = p.totalCostEur ?? '';
    baseRow.Ultimo_Plazo_Dias = p.totalDays ?? '';
    baseRow.Estado = p.submitted
      ? 'Examen terminado'
      : completed > 0
        ? 'En curso'
        : 'Sin entregas';
    baseRow.Ultima_Entrega = p.submittedAt
      ? new Date(p.submittedAt).toLocaleString('es-ES')
      : '';

    return baseRow;
  });

  const detailRows: Array<Record<string, unknown>> = [];
  normalizedParticipants.forEach((p, rankIdx) => {
    const results = p.roundResults || [];
    if (results.length > 0) {
      let runningSum = 0;
      results.forEach((r) => {
        runningSum = Math.round((runningSum + (Number(r.scoreOutOf10) || 0)) * 10) / 10;
        detailRows.push({
          Puesto_Final: rankIdx + 1,
          Alumno: p.name,
          Supuesto_Num: r.caseIndex + 1,
          Supuesto_Titulo: r.missionTitle,
          Puntos_Supuesto: Number(r.scoreOutOf10.toFixed(2)),
          Puntos_Acumulados_Hasta_Aqui: runningSum,
          Incoterm: r.incoterm,
          Unidad_Carga: r.loadUnit,
          Coste_EUR: r.totalCostEur,
          Presupuesto_OK: r.budgetOk ? 'Sí' : 'No',
          Plazo_Dias: r.totalDays,
          Plazo_OK: r.deadlineOk ? 'Sí' : 'No',
          Distancia_KM: r.totalDistanceKm,
          Tramos: r.legsCount,
          Itinerario: r.legsSummary,
          Justificacion: r.justificationText,
          Fecha: new Date(r.submittedAt).toLocaleString('es-ES'),
        });
      });
    } else if (p.submitted && p.scoreOutOf10 !== null) {
      detailRows.push({
        Puesto_Final: rankIdx + 1,
        Alumno: p.name,
        Supuesto_Num: 1,
        Supuesto_Titulo: room.mission?.title || room.examTitle,
        Puntos_Supuesto: Number(p.scoreOutOf10.toFixed(2)),
        Puntos_Acumulados_Hasta_Aqui: Number((p.totalScorePoints || p.scoreOutOf10).toFixed(2)),
        Incoterm: p.incoterm || '',
        Unidad_Carga: p.loadUnit || '',
        Coste_EUR: p.totalCostEur ?? '',
        Presupuesto_OK: p.budgetOk ? 'Sí' : 'No',
        Plazo_Dias: p.totalDays ?? '',
        Plazo_OK: p.deadlineOk ? 'Sí' : 'No',
        Distancia_KM: p.totalDistanceKm ?? '',
        Tramos: p.legsCount ?? 0,
        Itinerario: p.legsSummary || '',
        Justificacion: p.justificationText || '',
        Fecha: p.submittedAt ? new Date(p.submittedAt).toLocaleString('es-ES') : '',
      });
    }
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumen_Notas');
  if (detailRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Detalle_Supuestos');
  }
  const safeTitle = (room.examTitle || room.code)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 28);
  XLSX.writeFile(wb, `Notas_${safeTitle}_${room.code}.xlsx`);
}

export function exportPracticeSubmissionsToExcel(submissions: Ra2SubmissionRecord[]): void {
  const byStudent = new Map<
    string,
    {
      studentName: string;
      studentEmail: string;
      count: number;
      totalPoints: number;
      lastDate: string;
      lastIncoterm: string;
    }
  >();

  for (const s of submissions) {
    const key = (s.userId || s.studentEmail || s.studentName || 'anon').toLowerCase();
    const prev = byStudent.get(key);
    const pts = Number(s.scoreOutOf10) || 0;
    if (!prev) {
      byStudent.set(key, {
        studentName: s.studentName || 'Alumno',
        studentEmail: s.studentEmail || '',
        count: 1,
        totalPoints: pts,
        lastDate: s.createdAt || '',
        lastIncoterm: s.incoterm || '',
      });
    } else {
      prev.count += 1;
      prev.totalPoints += pts;
      if ((s.createdAt || '') > prev.lastDate) {
        prev.lastDate = s.createdAt || '';
        prev.lastIncoterm = s.incoterm || '';
      }
    }
  }

  const rankingRows = Array.from(byStudent.values())
    .sort((a, b) => b.totalPoints - a.totalPoints || b.count - a.count)
    .map((item, idx) => ({
      Puesto: idx + 1,
      Alumno: item.studentName,
      Email: item.studentEmail,
      Practicas_Completadas: item.count,
      Puntos_Acumulados: Math.round(item.totalPoints * 10) / 10,
      Nota_Media_10: Math.round((item.totalPoints / Math.max(1, item.count)) * 100) / 100,
      Ultimo_Incoterm: item.lastIncoterm,
      Ultima_Practica: item.lastDate ? new Date(item.lastDate).toLocaleString('es-ES') : '',
    }));

  const detailRows = submissions.map((s) => ({
    Alumno: s.studentName,
    Email: s.studentEmail,
    Caso: s.missionTitle,
    Incoterm: s.incoterm,
    Puntos_10: Number((s.scoreOutOf10 || 0).toFixed(2)),
    Coste_EUR: s.estimatedCostEur,
    Horas: s.totalDurationHours,
    Distancia_KM: s.totalDistanceKm,
    CO2_KG: s.co2Kg,
    Itinerario: s.legsSummary,
    Justificacion: s.justificationText,
    Fecha: s.createdAt ? new Date(s.createdAt).toLocaleString('es-ES') : '',
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rankingRows), 'Ranking_Acumulado');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Detalle_Practicas');
  XLSX.writeFile(wb, `Practicas_Acumuladas_RouteGen_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

