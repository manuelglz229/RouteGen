import type {
  CargoCapabilityTag,
  CargoSpec,
  LegMode,
  LogisticsStructure,
  RouteAlternative,
  StructureConnection,
  StructureKind,
  TeuTier,
  TradeIntensity,
  VesselTeuBand,
} from '../types/logistics.ts';
import { classifyPortProfile } from '../data/maritimeNetwork.ts';

/**
 * Reference annual container throughput (Million TEU / year) based on public
 * UNCTAD / World Shipping Council port traffic benchmarks.
 * Used as an educational capacity reference rather than a live terminal feed.
 */
export const PORT_ANNUAL_TEU_BENCHMARKS: Record<string, number> = {
  // East Asia & China Mega-Hubs
  CNSGH: 49.2,
  SGSIN: 39.0,
  CNNGB: 35.3,
  CNSZX: 29.9,
  CNTAO: 26.4,
  CNQDG: 26.4,
  CNCAN: 25.4,
  KRPUS: 22.7,
  CNTXG: 22.2,
  CNTJN: 22.2,
  HKHKG: 14.4,
  CNXMN: 12.6,
  CNDLC: 5.0,
  TWKHH: 8.8,
  MYPKG: 14.1,
  MYTPP: 10.5,
  THLCH: 8.9,
  VNSGN: 8.4,
  IDJKT: 7.6,
  PHMNL: 5.3,
  JPTYO: 4.5,
  JPYOK: 3.0,
  JPOSA: 2.4,
  JPUKB: 2.8,
  JPKOB: 2.8,
  JPNGO: 2.7,

  // Middle East, South Asia & Africa
  AEJEA: 14.5,
  AEAUH: 4.9,
  INNSA: 6.4,
  INMUN: 7.4,
  INMAA: 1.6,
  LKCMB: 6.9,
  PKKHI: 2.1,
  SAJED: 5.6,
  QAHMD: 1.4,
  OMSOH: 1.9,
  MAPTM: 8.6,
  MACAS: 1.1,
  EGPSD: 4.1,
  EGALY: 1.9,
  ILHFA: 1.5,
  KEMBA: 1.6,
  NGLOS: 1.5,
  SNDKR: 0.8,
  CIABJ: 0.9,
  ZADUR: 2.6,
  ZACPT: 0.9,

  // Europe & Mediterranean
  NLRTM: 13.8,
  BEANR: 12.5,
  BEZEE: 1.9,
  DEHAM: 7.7,
  GRPIR: 5.1,
  ESVLC: 4.8,
  ESALG: 4.7,
  DEBRV: 4.2,
  GBFXT: 3.6,
  ESBCN: 3.3,
  ITGOA: 2.6,
  ITTRS: 0.9,
  ITNAP: 0.7,
  ITLIV: 0.8,
  FRLEH: 2.6,
  MTMLA: 2.9,
  PLGDN: 2.1,
  TRIST: 3.1,
  TRAMB: 3.2,
  TRMER: 2.1,
  PTSIN: 1.7,
  FRMRS: 1.4,
  GBLGP: 2.0,
  GBSOU: 1.9,
  SEGOT: 0.9,
  ROCND: 0.8,
  ESBIO: 0.5,
  ESTGN: 0.3,
  ESLPA: 1.2,
  ESSCT: 0.5,
  ESVGO: 0.2,
  PTLEI: 0.7,
  PTLIS: 0.5,

  // Americas & Oceania
  USLAX: 8.6,
  USLGB: 8.0,
  USNYC: 7.8,
  USSAV: 4.9,
  BRSSZ: 4.8,
  BRPNG: 1.3,
  BRRIO: 0.9,
  USHOU: 3.8,
  USORF: 3.3,
  USCHS: 2.5,
  USMIA: 1.2,
  PAONX: 5.1,
  PABLB: 3.6,
  PAPTY: 3.6,
  CAVAN: 3.1,
  MXZLO: 3.7,
  MXVER: 1.2,
  COCTG: 3.4,
  PECLL: 2.7,
  CLVAP: 0.9,
  USOAK: 2.1,
  USSEA: 2.9,
  CAMTR: 1.6,
  ARBUE: 1.5,
  CLSAI: 1.7,
  AUSYD: 2.8,
  AUMEL: 3.2,
  AUBNE: 1.6,
  NZAKL: 0.9,
};

/**
 * Reference annual air cargo throughput (thousand metric tons / year) for major global cargo airports.
 */
export const AIRPORT_CARGO_KT_BENCHMARKS: Record<string, number> = {
  HKG: 4300,
  MEM: 3880,
  PVG: 3440,
  ANC: 3380,
  ICN: 2740,
  SDF: 2730,
  MIA: 2520,
  DOH: 2350,
  LAX: 2130,
  TPE: 2110,
  ORD: 1920,
  NRT: 1900,
  FRA: 1880,
  CDG: 1860,
  CAN: 2030,
  DXB: 1800,
  SIN: 1740,
  LHR: 1430,
  LEJ: 1390,
  AMS: 1380,
  BKK: 1210,
  LGG: 1010,
  BOG: 770,
  MAD: 643,
  GRU: 550,
  JFK: 1460,
  DFW: 890,
  ATL: 620,
  VCP: 340,
  MEX: 580,
  NLU: 440,
  SCL: 390,
  LIM: 310,
  JNB: 340,
  NBO: 370,
  BCN: 156,
  ZAZ: 130,
  VIT: 72,
  VLC: 15,
};

export interface TrafficLevelMeta {
  tier: TeuTier;
  label: string;
  shortLabel: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}

export function getTrafficLevelMeta(tier: TeuTier): TrafficLevelMeta {
  if (tier === 'mega') {
    return {
      tier: 'mega',
      label: 'Tráfico Muy Alto · Mega-Hub',
      shortLabel: 'Tráfico Muy Alto',
      bgColor: '#ECFDF5',
      textColor: '#047857',
      borderColor: '#A7F3D0',
    };
  }
  if (tier === 'major') {
    return {
      tier: 'major',
      label: 'Tráfico Alto · Hub Principal',
      shortLabel: 'Tráfico Alto',
      bgColor: '#EFF6FF',
      textColor: '#1D4ED8',
      borderColor: '#BFDBFE',
    };
  }
  return {
    tier: 'regional',
    label: 'Tráfico Medio / Regional',
    shortLabel: 'Tráfico Regional',
    bgColor: '#F8FAFC',
    textColor: '#475569',
    borderColor: '#E2E8F0',
  };
}

export const TEU_TIER_META: Record<
  TeuTier,
  { label: string; shortLabel: string; rangeLabel: string }
> = {
  mega: {
    label: 'Mega-Hub (>10M TEU/año)',
    shortLabel: 'Mega >10M TEU',
    rangeLabel: '>10M TEU/año',
  },
  major: {
    label: 'Hub Principal (2M–10M TEU/año)',
    shortLabel: 'Hub 2–10M TEU',
    rangeLabel: '2M–10M TEU/año',
  },
  regional: {
    label: 'Puerto / Nodo Regional (<2M TEU/año)',
    shortLabel: 'Regional <2M TEU',
    rangeLabel: '<2M TEU/año',
  },
  inland: {
    label: 'Nodo Terrestre / Aéreo',
    shortLabel: 'Terrestre / ULD',
    rangeLabel: 'Capacidad intermodal',
  },
};

export const VESSEL_TEU_BAND_META: Record<
  VesselTeuBand,
  { label: string; shortLabel: string }
> = {
  ulcv: { label: 'Buque ULCV (14.000–24.000 TEU)', shortLabel: 'ULCV 14k–24k TEU' },
  panamax: { label: 'Buque Neo-Panamax (5.000–14.000 TEU)', shortLabel: 'Panamax 5k–14k TEU' },
  feeder: { label: 'Buque Feeder / Short-Sea (800–4.500 TEU)', shortLabel: 'Feeder 800–4,5k TEU' },
  rail_block: { label: 'Tren bloque intermodal (70–90 TEU)', shortLabel: 'Tren ~85 TEU' },
  truck: { label: 'Tráiler / Portacontenedor (1–2 TEU)', shortLabel: 'Camión 1–2 TEU' },
  air_uld: { label: 'Bodega / Carguero ULD (Aéreo)', shortLabel: 'Aéreo ULD' },
};

export const CARGO_CAPABILITY_LABELS: Record<CargoCapabilityTag, string> = {
  FCL: 'FCL (Contenedor)',
  LCL: 'LCL (Grupaje)',
  FTL: 'FTL (Camión completo)',
  LTL: 'LTL (Palés/Grupaje)',
  DRY_BULK: 'Granel Sólido',
  LIQUID_BULK: 'Granel Líquido / ISO-Tank',
  BREAKBULK: 'Breakbulk / Proyecto',
  RORO: 'Ro-Ro (Carga rodada)',
  REEFER: 'Reefer (Frío)',
  ADR: 'ADR / IMDG',
  AIR_ULD: 'Aéreo ULD',
};

export const TRADE_INTENSITY_META: Record<
  TradeIntensity,
  {
    label: string;
    shortLabel: string;
    bgColor: string;
    textColor: string;
    borderColor: string;
  }
> = {
  trunk: {
    label: 'Comercio Troncal / Muy Alto',
    shortLabel: 'Troncal · Muy Alto',
    bgColor: '#ECFDF5',
    textColor: '#047857',
    borderColor: '#A7F3D0',
  },
  major: {
    label: 'Comercio Principal / Medio-Alto',
    shortLabel: 'Principal · Medio-Alto',
    bgColor: '#EFF6FF',
    textColor: '#1D4ED8',
    borderColor: '#BFDBFE',
  },
  regional: {
    label: 'Comercio Feeder / Regional',
    shortLabel: 'Regional / Feeder',
    bgColor: '#F8FAFC',
    textColor: '#475569',
    borderColor: '#E2E8F0',
  },
};

export function getDynamicCapacityFilters(
  kind: 'all' | StructureKind
): Array<{ id: string; label: string }> {
  switch (kind) {
    case 'port':
      return [
        { id: 'all', label: 'Tráfico TEU: Todos' },
        { id: 'mega', label: 'Muy Alto (>10M TEU/año)' },
        { id: 'major', label: 'Alto (2M–10M TEU/año)' },
        { id: 'regional', label: 'Medio / Feeder (<2M TEU/año)' },
      ];
    case 'rail_terminal':
      return [
        { id: 'all', label: 'Tráfico ferroviario: Todos' },
        { id: 'mega', label: 'Muy Alto · Mega-Hub (>200k TEU/año)' },
        { id: 'rail_intl', label: 'Corredor Internacional (~85+ TEU/tren)' },
        { id: 'rail_reg', label: 'Terminal Regional (~70 TEU/tren)' },
      ];
    case 'airport':
      return [
        { id: 'all', label: 'Tráfico carga aérea: Todos' },
        { id: 'air_mega', label: 'Muy Alto · Mega-Hub (>500k t / >80 rutas)' },
        { id: 'air_intl', label: 'Alto · Internacional (20–80 rutas)' },
        { id: 'air_reg', label: 'Medio / Regional (<20 rutas)' },
      ];
    case 'logistics_terminal':
      return [
        { id: 'all', label: 'Tráfico y plataforma: Todos' },
        { id: 'mega', label: 'Tráfico Muy Alto (>300k TEU eq./año)' },
        { id: 'major', label: 'Tráfico Alto (80k–300k TEU eq./año)' },
        { id: 'regional', label: 'Tráfico Medio (<80k TEU eq./año)' },
        { id: 'log_intermodal', label: 'Solo ZAL / Puerto Seco Intermodal' },
        { id: 'log_crossdock', label: 'Solo Cross-dock Terrestre (FTL/LTL)' },
      ];
    case 'all':
    default:
      return [
        { id: 'all', label: 'Tráfico / Volumen: Todos' },
        { id: 'global_hub', label: 'Tráfico Muy Alto (Mega-Hubs)' },
        { id: 'international', label: 'Tráfico Alto (Internacionales)' },
        { id: 'regional', label: 'Tráfico Medio / Regional' },
      ];
  }
}

export function getDynamicCargoFilters(
  kind: 'all' | StructureKind
): Array<{ id: 'all' | CargoCapabilityTag; label: string }> {
  switch (kind) {
    case 'port':
      return [
        { id: 'all', label: 'Carga: Todas' },
        { id: 'FCL', label: CARGO_CAPABILITY_LABELS.FCL },
        { id: 'LCL', label: CARGO_CAPABILITY_LABELS.LCL },
        { id: 'REEFER', label: CARGO_CAPABILITY_LABELS.REEFER },
        { id: 'RORO', label: CARGO_CAPABILITY_LABELS.RORO },
        { id: 'DRY_BULK', label: CARGO_CAPABILITY_LABELS.DRY_BULK },
        { id: 'LIQUID_BULK', label: CARGO_CAPABILITY_LABELS.LIQUID_BULK },
        { id: 'BREAKBULK', label: CARGO_CAPABILITY_LABELS.BREAKBULK },
        { id: 'ADR', label: CARGO_CAPABILITY_LABELS.ADR },
      ];
    case 'rail_terminal':
      return [
        { id: 'all', label: 'Carga: Todas' },
        { id: 'FCL', label: CARGO_CAPABILITY_LABELS.FCL },
        { id: 'LCL', label: CARGO_CAPABILITY_LABELS.LCL },
        { id: 'FTL', label: CARGO_CAPABILITY_LABELS.FTL },
        { id: 'REEFER', label: CARGO_CAPABILITY_LABELS.REEFER },
        { id: 'DRY_BULK', label: CARGO_CAPABILITY_LABELS.DRY_BULK },
        { id: 'ADR', label: CARGO_CAPABILITY_LABELS.ADR },
      ];
    case 'airport':
      return [
        { id: 'all', label: 'Carga: Todas' },
        { id: 'AIR_ULD', label: CARGO_CAPABILITY_LABELS.AIR_ULD },
        { id: 'REEFER', label: CARGO_CAPABILITY_LABELS.REEFER },
        { id: 'LCL', label: CARGO_CAPABILITY_LABELS.LCL },
        { id: 'ADR', label: CARGO_CAPABILITY_LABELS.ADR },
      ];
    case 'logistics_terminal':
      return [
        { id: 'all', label: 'Carga: Todas' },
        { id: 'FCL', label: CARGO_CAPABILITY_LABELS.FCL },
        { id: 'LCL', label: CARGO_CAPABILITY_LABELS.LCL },
        { id: 'FTL', label: CARGO_CAPABILITY_LABELS.FTL },
        { id: 'LTL', label: CARGO_CAPABILITY_LABELS.LTL },
        { id: 'REEFER', label: CARGO_CAPABILITY_LABELS.REEFER },
        { id: 'ADR', label: CARGO_CAPABILITY_LABELS.ADR },
        { id: 'AIR_ULD', label: CARGO_CAPABILITY_LABELS.AIR_ULD },
        { id: 'RORO', label: CARGO_CAPABILITY_LABELS.RORO },
      ];
    case 'all':
    default:
      return [
        { id: 'all', label: 'Carga: Todas' },
        ...(Object.keys(CARGO_CAPABILITY_LABELS) as CargoCapabilityTag[]).map((tag) => ({
          id: tag,
          label: CARGO_CAPABILITY_LABELS[tag],
        })),
      ];
  }
}

export function inferStructureTeuAndCargo(input: {
  kind: StructureKind;
  code?: string;
  isMajorHub?: boolean;
  connectionsHint?: string;
  name?: string;
  capacityClass?: string;
  teuTier?: TeuTier;
  teuLabel?: string;
  cargoCapabilities?: CargoCapabilityTag[];
}): {
  teuTier: TeuTier;
  capacityClass: string;
  annualTeuMillions?: number;
  teuLabel: string;
  cargoCapabilities: CargoCapabilityTag[];
} {
  const code = (input.code || '').toUpperCase().trim();
  if (input.kind === 'port') {
    const bench = code ? PORT_ANNUAL_TEU_BENCHMARKS[code] : undefined;
    const profile = classifyPortProfile({
      code,
      name: input.name,
    });

    if (profile.role === 'industrial_bulk' && typeof bench !== 'number') {
      return {
        teuTier: 'regional',
        capacityClass: 'regional',
        teuLabel: 'Industrial / Granelero (~15M–40M t/año ref.)',
        cargoCapabilities: ['DRY_BULK', 'LIQUID_BULK', 'BREAKBULK', 'ADR'],
      };
    }

    if (profile.role === 'island_cabotage' && typeof bench !== 'number') {
      return {
        teuTier: 'regional',
        capacityClass: 'regional',
        teuLabel: 'Cabotaje Insular (~0,2M–0,8M TEU/año ref.)',
        cargoCapabilities: ['FCL', 'LCL', 'RORO', 'REEFER'],
      };
    }

    let teuTier: TeuTier = 'regional';
    if (typeof bench === 'number') {
      teuTier = bench >= 10 ? 'mega' : bench >= 2 ? 'major' : 'regional';
    } else if (
      profile.role === 'deepsea_hub' ||
      input.isMajorHub ||
      input.connectionsHint?.includes('internacional')
    ) {
      teuTier = 'major';
    }
    const teuLabel =
      typeof bench === 'number'
        ? `~${bench.toLocaleString('es-ES', { maximumFractionDigits: 1 })}M TEU/año (ref.)`
        : teuTier === 'major'
          ? 'Hub Oceánico ~2M–6M TEU/año (est.)'
          : 'Puerto Feeder / Regional ~0,2M–1,5M TEU/año';

    const cargoCapabilities: CargoCapabilityTag[] =
      teuTier === 'mega'
        ? ['FCL', 'LCL', 'REEFER', 'ADR', 'BREAKBULK', 'DRY_BULK', 'LIQUID_BULK', 'RORO']
        : teuTier === 'major'
          ? ['FCL', 'LCL', 'REEFER', 'ADR', 'RORO', 'BREAKBULK']
          : ['FCL', 'LCL', 'REEFER', 'RORO'];

    return {
      teuTier,
      capacityClass: teuTier,
      annualTeuMillions: bench,
      teuLabel,
      cargoCapabilities,
    };
  }

  if (input.kind === 'rail_terminal') {
    const lower = `${input.name || ''} ${input.connectionsHint || ''}`.toLowerCase();
    const isIntl =
      input.capacityClass === 'rail_intl' ||
      input.teuTier === 'mega' ||
      input.teuTier === 'major' ||
      lower.includes('internacional') ||
      lower.includes('corredor') ||
      lower.includes('intermodal') ||
      lower.includes('duisburg') ||
      lower.includes('plaza') ||
      lower.includes('abroñigal') ||
      lower.includes('vicálvaro') ||
      lower.includes('rotterdam') ||
      lower.includes('hamburg');
    const resolvedTier: TeuTier =
      input.teuTier || (isIntl ? 'major' : 'regional');
    const defaultRailLabel =
      resolvedTier === 'mega'
        ? '~220k+ TEU/año · >90 TEU/tren'
        : isIntl
          ? '~85k–200k TEU/año · ~85 TEU/tren'
          : '~25k–75k TEU/año · ~70 TEU/tren';

    return {
      teuTier: resolvedTier,
      capacityClass: input.capacityClass || (isIntl ? 'rail_intl' : 'rail_reg'),
      teuLabel:
        input.teuLabel && /\d/.test(input.teuLabel)
          ? `${input.teuLabel}${input.teuLabel.includes('año') ? '' : resolvedTier === 'mega' ? ' · ~220k+ TEU/año' : isIntl ? ' · ~90k TEU/año' : ' · ~40k TEU/año'}`
          : defaultRailLabel,
      cargoCapabilities:
        input.cargoCapabilities ||
        (resolvedTier === 'mega'
          ? ['FCL', 'LCL', 'FTL', 'REEFER', 'ADR', 'DRY_BULK']
          : ['FCL', 'LCL', 'FTL', 'ADR']),
    };
  }

  if (input.kind === 'airport') {
    const matchDeg = (input.connectionsHint || '').match(/(\d+)/);
    const deg = matchDeg ? Number(matchDeg[1]) : 0;
    const airBenchKt = code ? AIRPORT_CARGO_KT_BENCHMARKS[code] : undefined;
    const isMega = (typeof airBenchKt === 'number' && airBenchKt >= 500) || deg >= 80;
    const isMajor = isMega || (typeof airBenchKt === 'number' && airBenchKt >= 120) || deg >= 20;
    const capacityClass = isMega ? 'air_mega' : isMajor ? 'air_intl' : 'air_reg';
    const teuTier: TeuTier = isMega ? 'mega' : isMajor ? 'major' : 'regional';

    const airVolumeStr =
      typeof airBenchKt === 'number'
        ? airBenchKt >= 1000
          ? `~${(airBenchKt / 1000).toLocaleString('es-ES', { maximumFractionDigits: 2 })}M t carga/año`
          : `~${airBenchKt.toLocaleString('es-ES')}k t carga/año`
        : isMega
          ? '~750k+ t carga/año (est.)'
          : isMajor
            ? '~120k–500k t carga/año (est.)'
            : '<120k t carga/año (est.)';

    return {
      teuTier,
      capacityClass,
      teuLabel: deg > 0 ? `${airVolumeStr} · ${deg} rutas` : airVolumeStr,
      cargoCapabilities: isMega
        ? ['AIR_ULD', 'REEFER', 'LCL', 'ADR']
        : ['AIR_ULD', 'REEFER', 'LCL'],
    };
  }

  // logistics_terminal / ZAL / Puerto Seco
  const lower = `${input.name || ''} ${input.connectionsHint || ''}`.toLowerCase();
  const isIntermodal =
    input.capacityClass === 'log_intermodal' ||
    lower.includes('zal') ||
    lower.includes('puerto seco') ||
    lower.includes('intermodal') ||
    lower.includes('plaza') ||
    lower.includes('distripark') ||
    lower.includes('logport') ||
    lower.includes('interporto') ||
    lower.includes('jafza');
  const resolvedTier: TeuTier = input.teuTier || (isIntermodal ? 'major' : 'regional');
  const fallbackTraffic =
    resolvedTier === 'mega'
      ? '~350k–950k TEU eq./año'
      : resolvedTier === 'major'
        ? '~120k–300k TEU eq./año'
        : '~35k–110k TEU eq./año';

  const rawLabel = input.teuLabel || '';
  const hasNumericVolume =
    /\d+\s*(?:k|m|mil|millones)?\s*(?:teu|t|camiones|toneladas)/i.test(rawLabel);

  return {
    teuTier: resolvedTier,
    capacityClass: input.capacityClass || (isIntermodal ? 'log_intermodal' : 'log_crossdock'),
    teuLabel: rawLabel
      ? hasNumericVolume
        ? rawLabel
        : `${rawLabel} · ${fallbackTraffic}`
      : isIntermodal
        ? `ZAL / Puerto Seco · ${fallbackTraffic}`
        : `Cross-dock Terrestre · ${fallbackTraffic}`,
    cargoCapabilities:
      input.cargoCapabilities ||
      (isIntermodal
        ? ['FCL', 'LCL', 'FTL', 'LTL', 'REEFER', 'ADR']
        : ['FTL', 'LTL', 'REEFER']),
  };
}

export function matchesDynamicStructureFilters(
  s: LogisticsStructure,
  capacityFilter: string,
  cargoFilter: string
): boolean {
  const info =
    s.capacityClass && s.teuTier && s.cargoCapabilities
      ? {
          teuTier: s.teuTier,
          capacityClass: s.capacityClass,
          cargoCapabilities: s.cargoCapabilities,
        }
      : inferStructureTeuAndCargo({
          kind: s.kind,
          code: s.code,
          connectionsHint: s.connectionsHint,
          name: s.name,
          capacityClass: s.capacityClass,
          teuTier: s.teuTier,
          teuLabel: s.teuLabel,
          cargoCapabilities: s.cargoCapabilities,
        });

  if (capacityFilter && capacityFilter !== 'all') {
    if (capacityFilter === 'global_hub') {
      if (info.teuTier !== 'mega') return false;
    } else if (capacityFilter === 'international') {
      if (info.teuTier !== 'major' && info.teuTier !== 'mega') return false;
    } else if (capacityFilter === 'regional') {
      if (info.teuTier !== 'regional' && info.capacityClass !== 'rail_reg' && info.capacityClass !== 'air_reg') {
        return false;
      }
    } else if (
      info.capacityClass !== capacityFilter &&
      info.teuTier !== capacityFilter
    ) {
      return false;
    }
  }

  if (
    cargoFilter &&
    cargoFilter !== 'all' &&
    !info.cargoCapabilities.includes(cargoFilter as CargoCapabilityTag)
  ) {
    return false;
  }

  return true;
}

export function inferConnectionTeuAndCargo(input: {
  mode: LegMode;
  distanceKm: number;
  originStructure: Pick<LogisticsStructure, 'kind' | 'code' | 'teuTier'>;
  destStructure: Pick<LogisticsStructure, 'kind' | 'code' | 'teuTier'>;
  airlinesCount?: number;
}): {
  teuTier: TeuTier;
  vesselTeuBand: VesselTeuBand;
  vesselTeuLabel: string;
  capacityEquivalentLabel: string;
  tradeIntensity: TradeIntensity;
  tradeVolumeLabel: string;
  frequencyLabel: string;
  cargoCapabilities: CargoCapabilityTag[];
} {
  if (input.mode === 'sea') {
    const origBench = input.originStructure.code
      ? PORT_ANNUAL_TEU_BENCHMARKS[input.originStructure.code]
      : undefined;
    const dstBench = input.destStructure.code
      ? PORT_ANNUAL_TEU_BENCHMARKS[input.destStructure.code]
      : undefined;
    const isOrigMega = input.originStructure.teuTier === 'mega' || (origBench ?? 0) >= 10;
    const isOrigMajor =
      isOrigMega || input.originStructure.teuTier === 'major' || (origBench ?? 0) >= 2;
    const isDstMega = input.destStructure.teuTier === 'mega' || (dstBench ?? 0) >= 10;
    const isDstMajor =
      isDstMega || input.destStructure.teuTier === 'major' || (dstBench ?? 0) >= 2;

    let vesselTeuBand: VesselTeuBand = 'feeder';
    if (input.distanceKm >= 6000 && (isOrigMega || isDstMega || (origBench ?? 0) >= 4.5)) {
      vesselTeuBand = 'ulcv';
    } else if (input.distanceKm >= 2600 && (isOrigMajor || isDstMajor)) {
      vesselTeuBand = 'panamax';
    }

    const teuTier: TeuTier = isDstMega
      ? 'mega'
      : isDstMajor
        ? 'major'
        : 'regional';

    const cargoCapabilities: CargoCapabilityTag[] =
      vesselTeuBand === 'feeder'
        ? ['FCL', 'LCL', 'REEFER']
        : ['FCL', 'LCL', 'REEFER', 'ADR'];

    let tradeIntensity: TradeIntensity = 'regional';
    let tradeVolumeLabel = 'Comercio Feeder / Regional';
    let frequencyLabel =
      input.distanceKm <= 900 ? '~3–6 feeders/sem (short-sea)' : '~1–2 salidas/sem (feeder)';

    if ((isOrigMega && isDstMega) || (vesselTeuBand === 'ulcv' && (isOrigMega || isDstMega))) {
      tradeIntensity = 'trunk';
      tradeVolumeLabel = 'Comercio Troncal / Muy Alto';
      frequencyLabel =
        input.distanceKm > 12000
          ? '~2–4 buques/sem (alianzas oceánicas)'
          : '~4–7 salidas/sem (ref. corredor)';
    } else if (
      vesselTeuBand === 'panamax' ||
      (isOrigMajor && isDstMajor) ||
      isDstMega ||
      input.distanceKm >= 2600
    ) {
      tradeIntensity = 'major';
      tradeVolumeLabel = 'Comercio Principal / Medio-Alto';
      frequencyLabel = '~2–4 salidas/sem (ref. corredor)';
    }

    const capacityEquivalentLabel =
      vesselTeuBand === 'ulcv'
        ? '14.000–24.000 TEU/buque (ULCV)'
        : vesselTeuBand === 'panamax'
          ? '5.000–14.000 TEU/buque (Neo-Panamax)'
          : '800–4.500 TEU/buque (Feeder)';

    return {
      teuTier,
      vesselTeuBand,
      vesselTeuLabel: VESSEL_TEU_BAND_META[vesselTeuBand].shortLabel,
      capacityEquivalentLabel,
      tradeIntensity,
      tradeVolumeLabel,
      frequencyLabel,
      cargoCapabilities,
    };
  }

  if (input.mode === 'rail') {
    const origIsIntl =
      input.originStructure.teuTier === 'major' || input.originStructure.teuTier === 'mega';
    const destIsIntl =
      input.destStructure.teuTier === 'major' || input.destStructure.teuTier === 'mega';

    let tradeIntensity: TradeIntensity = 'regional';
    let tradeVolumeLabel = 'Tráfico Ferroviario Regional';
    let frequencyLabel = '~2–3 circulaciones/sem (ref.)';

    if (origIsIntl && destIsIntl && input.distanceKm >= 550) {
      tradeIntensity = 'trunk';
      tradeVolumeLabel = 'Corredor Ferroviario Troncal';
      frequencyLabel =
        input.distanceKm <= 1200
          ? '~5–7 trenes bloque/sem (ref.)'
          : '~2–4 trenes bloque/sem (ref.)';
    } else if (origIsIntl || destIsIntl || input.distanceKm >= 450) {
      tradeIntensity = 'major';
      tradeVolumeLabel = 'Corredor Ferroviario Principal';
      frequencyLabel = '~3–5 trenes bloque/sem (ref.)';
    }

    return {
      teuTier: input.destStructure.teuTier || 'inland',
      vesselTeuBand: 'rail_block',
      vesselTeuLabel: VESSEL_TEU_BAND_META.rail_block.shortLabel,
      capacityEquivalentLabel: '~70–90 TEU/tren (~1.100 t · ~1.800 palés)',
      tradeIntensity,
      tradeVolumeLabel,
      frequencyLabel,
      cargoCapabilities: ['FCL', 'LCL', 'ADR'],
    };
  }

  if (input.mode === 'air') {
    const carriers = input.airlinesCount ?? 0;
    const isMegaDest = input.destStructure.teuTier === 'mega';
    const isMajorDest = input.destStructure.teuTier === 'major';

    let tradeIntensity: TradeIntensity = 'regional';
    let tradeVolumeLabel = 'Enlace Aéreo Regional';
    let frequencyLabel = '~3–6 vuelos/sem (ref.)';

    if (isMegaDest || carriers >= 3) {
      tradeIntensity = 'trunk';
      tradeVolumeLabel = 'Eje Aéreo Troncal / Muy Alto';
      frequencyLabel =
        carriers >= 4 ? '~2–5+ vuelos/día (múltiples aerolíneas)' : '~7–14 vuelos/sem (ref.)';
    } else if (isMajorDest || carriers >= 2) {
      tradeIntensity = 'major';
      tradeVolumeLabel = 'Eje Aéreo Internacional';
      frequencyLabel = '~4–7 vuelos/sem (ref.)';
    }

    const capacityEquivalentLabel =
      isMegaDest || input.distanceKm >= 3500
        ? '~80–110 t · 25–35 ULD (~4–5 TEU eq.)'
        : '~15–45 t · 6–14 ULD (~1–2 TEU eq.)';

    return {
      teuTier: input.destStructure.teuTier || 'inland',
      vesselTeuBand: 'air_uld',
      vesselTeuLabel: VESSEL_TEU_BAND_META.air_uld.shortLabel,
      capacityEquivalentLabel,
      tradeIntensity,
      tradeVolumeLabel,
      frequencyLabel,
      cargoCapabilities: ['AIR_ULD', 'REEFER', 'LCL'],
    };
  }

  // road
  const hasPortOrAir =
    input.destStructure.kind === 'port' || input.destStructure.kind === 'airport';
  const hasPortOrRail =
    input.destStructure.kind === 'port' || input.destStructure.kind === 'rail_terminal';

  let tradeIntensity: TradeIntensity = 'regional';
  let tradeVolumeLabel = 'Corredor Terrestre Larga Distancia';
  let frequencyLabel = 'Salidas bajo demanda / líneas LTL';

  if (hasPortOrAir && input.distanceKm <= 160) {
    tradeIntensity = 'trunk';
    tradeVolumeLabel = 'Acarreo Troncal Puerto / Aeropuerto';
    frequencyLabel = 'Lanzadera diaria continua (24/7)';
  } else if (hasPortOrRail || input.distanceKm <= 650) {
    tradeIntensity = 'major';
    tradeVolumeLabel = 'Corredor Carretero Principal';
    frequencyLabel = 'Salidas diarias FTL/LTL (ref.)';
  }

  return {
    teuTier: input.destStructure.teuTier || 'inland',
    vesselTeuBand: 'truck',
    vesselTeuLabel: VESSEL_TEU_BAND_META.truck.shortLabel,
    capacityEquivalentLabel: '1–2 TEU/tráiler (24 t · 33 europalés)',
    tradeIntensity,
    tradeVolumeLabel,
    frequencyLabel,
    cargoCapabilities: hasPortOrRail
      ? ['FCL', 'FTL', 'LTL', 'REEFER', 'ADR']
      : ['FTL', 'LTL', 'REEFER', 'ADR'],
  };
}

export function attachTeuMetaToAlternative(
  alt: RouteAlternative,
  cargo: CargoSpec
): RouteAlternative {
  if (!alt.feasible) return alt;

  // Approximate 20ft container equivalent (1 TEU ~ 33 m3 or 21.6t max payload)
  const teuByVol = cargo.volumeM3 / 33;
  const teuByWeight = cargo.weightKg / 21600;
  const estimatedTeuCount = Math.max(
    0.1,
    Math.round(Math.max(teuByVol, teuByWeight) * 10) / 10
  );

  const seaLeg = alt.legs.find((l) => l.mode === 'sea');
  const railLeg = alt.legs.find((l) => l.mode === 'rail');
  const airLeg = alt.legs.find((l) => l.mode === 'air');

  let vesselTeuBand: VesselTeuBand = 'truck';
  if (seaLeg) {
    if (seaLeg.distanceKm >= 6500) vesselTeuBand = 'ulcv';
    else if (seaLeg.distanceKm >= 2200) vesselTeuBand = 'panamax';
    else vesselTeuBand = 'feeder';
  } else if (railLeg) {
    vesselTeuBand = 'rail_block';
  } else if (airLeg) {
    vesselTeuBand = 'air_uld';
  }

  const caps = new Set<CargoCapabilityTag>();
  if (alt.effectiveLoadType) {
    if (alt.effectiveLoadType === 'AIR_EXPRESS') caps.add('AIR_ULD');
    else caps.add(alt.effectiveLoadType);
  }
  if (alt.mode === 'sea' || alt.mode === 'rail' || alt.mode === 'multimodal') {
    caps.add('FCL');
    caps.add('LCL');
  }
  if (alt.mode === 'road' || alt.mode === 'multimodal') {
    caps.add('FTL');
    caps.add('LTL');
  }
  if (alt.mode === 'air') {
    caps.add('AIR_ULD');
  }
  if (cargo.cargoType === 'refrigerated' || cargo.cargoType === 'pharma') caps.add('REEFER');
  if (cargo.cargoType === 'hazmat') caps.add('ADR');

  return {
    ...alt,
    vesselTeuBand,
    vesselTeuLabel: VESSEL_TEU_BAND_META[vesselTeuBand].shortLabel,
    estimatedTeuCount,
    cargoCapabilities: Array.from(caps),
  };
}

export function getStructureTeuInfo(s: LogisticsStructure): {
  teuTier: TeuTier;
  capacityClass: string;
  annualTeuMillions?: number;
  teuLabel: string;
  cargoCapabilities: CargoCapabilityTag[];
} {
  if (s.teuTier && s.capacityClass && s.teuLabel && s.cargoCapabilities) {
    return {
      teuTier: s.teuTier,
      capacityClass: s.capacityClass,
      annualTeuMillions: s.annualTeuMillions,
      teuLabel: s.teuLabel,
      cargoCapabilities: s.cargoCapabilities,
    };
  }
  return inferStructureTeuAndCargo({
    kind: s.kind,
    code: s.code,
    connectionsHint: s.connectionsHint,
    name: s.name,
    capacityClass: s.capacityClass,
    teuTier: s.teuTier,
    teuLabel: s.teuLabel,
    cargoCapabilities: s.cargoCapabilities,
  });
}

export function getDynamicConnectionCapacityOptions(
  connections: StructureConnection[],
  origin: LogisticsStructure
): Array<{ id: string; label: string }> {
  const modes = new Set(connections.map((c) => c.mode));
  const bands = new Set(connections.map((c) => getConnectionTeuInfo(c, origin).vesselTeuBand));
  const opts: Array<{ id: string; label: string }> = [
    { id: 'all', label: 'Capacidad / Unidad: Todas' },
  ];

  if (modes.has('sea')) {
    opts.push(
      { id: 'mega', label: 'Destino Mega-Hub (>10M TEU)' },
      { id: 'major', label: 'Destino Hub (2M–10M TEU)' },
      { id: 'regional', label: 'Destino Regional (<2M TEU)' }
    );
    if (bands.has('ulcv')) opts.push({ id: 'ulcv', label: 'Buque ULCV (14k–24k TEU)' });
    if (bands.has('panamax')) opts.push({ id: 'panamax', label: 'Panamax (5k–14k TEU)' });
    if (bands.has('feeder')) opts.push({ id: 'feeder', label: 'Feeder (800–4,5k TEU)' });
  }
  if (modes.has('rail') || bands.has('rail_block')) {
    opts.push({ id: 'rail_block', label: 'Tren bloque (~85 TEU)' });
  }
  if (modes.has('air') || bands.has('air_uld')) {
    opts.push({ id: 'air_uld', label: 'Carguero / Bodega ULD' });
  }
  if (modes.has('road') || bands.has('truck')) {
    opts.push({ id: 'truck', label: 'Camión / Tráiler (1–2 TEU)' });
  }

  return opts;
}

export function getDynamicConnectionCargoOptions(
  connections: StructureConnection[],
  origin: LogisticsStructure
): Array<{ id: 'all' | CargoCapabilityTag; label: string }> {
  const present = new Set<CargoCapabilityTag>();
  for (const c of connections) {
    for (const tag of getConnectionTeuInfo(c, origin).cargoCapabilities) {
      present.add(tag);
    }
  }
  const ordered = (Object.keys(CARGO_CAPABILITY_LABELS) as CargoCapabilityTag[]).filter((t) =>
    present.has(t)
  );
  return [
    { id: 'all', label: 'Carga: Todas' },
    ...ordered.map((tag) => ({ id: tag, label: CARGO_CAPABILITY_LABELS[tag] })),
  ];
}

export function getDynamicConnectionTradeOptions(
  connections: StructureConnection[],
  origin: LogisticsStructure
): Array<{ id: 'all' | TradeIntensity; label: string; count: number }> {
  const counts: Record<TradeIntensity, number> = { trunk: 0, major: 0, regional: 0 };
  for (const c of connections) {
    const info = getConnectionTeuInfo(c, origin);
    counts[info.tradeIntensity] = (counts[info.tradeIntensity] || 0) + 1;
  }
  const opts: Array<{ id: 'all' | TradeIntensity; label: string; count: number }> = [
    { id: 'all', label: `Comercio: Todos (${connections.length})`, count: connections.length },
  ];
  if (counts.trunk > 0) {
    opts.push({
      id: 'trunk',
      label: `Troncal / Muy Alto (${counts.trunk})`,
      count: counts.trunk,
    });
  }
  if (counts.major > 0) {
    opts.push({
      id: 'major',
      label: `Principal / Medio-Alto (${counts.major})`,
      count: counts.major,
    });
  }
  if (counts.regional > 0) {
    opts.push({
      id: 'regional',
      label: `Feeder / Regional (${counts.regional})`,
      count: counts.regional,
    });
  }
  return opts;
}

export function getConnectionTeuInfo(
  conn: StructureConnection,
  origin: LogisticsStructure
): {
  teuTier: TeuTier;
  vesselTeuBand: VesselTeuBand;
  vesselTeuLabel: string;
  capacityEquivalentLabel: string;
  tradeIntensity: TradeIntensity;
  tradeVolumeLabel: string;
  frequencyLabel: string;
  cargoCapabilities: CargoCapabilityTag[];
} {
  if (
    conn.teuTier &&
    conn.vesselTeuBand &&
    conn.vesselTeuLabel &&
    conn.capacityEquivalentLabel &&
    conn.tradeIntensity &&
    conn.tradeVolumeLabel &&
    conn.frequencyLabel &&
    conn.cargoCapabilities
  ) {
    return {
      teuTier: conn.teuTier,
      vesselTeuBand: conn.vesselTeuBand,
      vesselTeuLabel: conn.vesselTeuLabel,
      capacityEquivalentLabel: conn.capacityEquivalentLabel,
      tradeIntensity: conn.tradeIntensity,
      tradeVolumeLabel: conn.tradeVolumeLabel,
      frequencyLabel: conn.frequencyLabel,
      cargoCapabilities: conn.cargoCapabilities,
    };
  }
  return inferConnectionTeuAndCargo({
    mode: conn.mode,
    distanceKm: conn.distanceKm,
    originStructure: origin,
    destStructure: conn.toStructure,
    airlinesCount: conn.airlines?.length,
  });
}
