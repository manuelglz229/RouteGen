/**
 * Realistic Hierarchical Maritime Liner & Bulk Topology
 * Inspired by Eurostat maritime freight port-pair statistics (mar_go),
 * UNCTAD Liner Shipping Connectivity (Hub & Spoke), Puertos del Estado (Spain),
 * and APDL / APS (Portugal) regular liner & island cabotage structures.
 */

export type PortOperationalRole =
  | 'deepsea_hub'
  | 'regional_feeder'
  | 'island_cabotage'
  | 'industrial_bulk';

export type IslandArchipelagoId =
  | 'azores'
  | 'madeira'
  | 'baleares'
  | 'canarias'
  | 'corsica'
  | 'sardinia'
  | 'hawaii'
  | 'puertorico';

export interface PortOperationalProfile {
  role: PortOperationalRole;
  archipelago?: IslandArchipelagoId;
  /** Authorized mainland/regional liner hubs that operate regular services to this island */
  allowedIslandGateways?: string[];
  roleLabel: string;
  linerCapable: boolean;
}

/**
 * Tier 1: Global Deep-Sea Container & Transshipment Hubs
 * Served by intercontinental mainline alliances (ULCV / Neo-Panamax) + regional feeders.
 */
export const DEEPSEA_HUB_PORT_CODES = new Set<string>([
  // Iberia, Med & North Africa Mega/Major Gateways
  'ESALG', // Algeciras
  'ESVLC', // Valencia
  'ESBCN', // Barcelona
  'ESLPA', // Las Palmas (Mid-Atlantic & West Africa Hub)
  'PTSIN', // Sines
  'MAPTM', // Tanger Med
  'ITGOA', // Genoa
  'ITGIT', // Gioia Tauro
  'ITTRS', // Trieste
  'ITSPE', // La Spezia
  'GRPIR', // Piraeus
  'MTMLA', // Marsaxlokk (Malta)
  'MTMAR',
  'EGPSD', // Port Said
  'TRIST', // Istanbul / Ambarli
  'TRMER', // Mersin
  'FRMRS', // Marseille-Fos

  // Northern Europe & Baltic Gateways
  'NLRTM', // Rotterdam
  'BEANR', // Antwerp-Bruges
  'DEHAM', // Hamburg
  'DEBRV', // Bremerhaven
  'FRLEH', // Le Havre
  'GBFXT', // Felixstowe
  'GBSOU', // Southampton
  'GBLGP', // London Gateway
  'PLGDN', // Gdansk

  // East & Southeast Asia
  'CNSGH', // Shanghai
  'SGSIN', // Singapore
  'CNNGB', // Ningbo-Zhoushan
  'CNSZX', // Shenzhen
  'CNTAO', // Qingdao
  'CNCAN', // Guangzhou
  'CNTXG', // Tianjin
  'CNXMN', // Xiamen
  'CNDLC', // Dalian
  'HKHKG', // Hong Kong
  'TWKHH', // Kaohsiung
  'KRPUS', // Busan
  'JPTYO', // Tokyo
  'JPYOK', // Yokohama
  'JPOSA', // Osaka
  'JPUKB', // Kobe
  'MYPKG', // Port Klang
  'MYTPP', // Tanjung Pelepas
  'THLCH', // Laem Chabang
  'VNSGN', // Ho Chi Minh / Cai Mep
  'VNHPH', // Haiphong
  'IDJKT', // Tanjung Priok (Jakarta)

  // South Asia, Middle East & Africa
  'LKCMB', // Colombo
  'INNSA', // Nhava Sheva (JNPT)
  'INMUN', // Mundra
  'AEJEA', // Jebel Ali
  'AEKHL', // Khalifa Port
  'SAJED', // Jeddah
  'SADMM', // Dammam
  'OMSOH', // Sohar
  'OMSLL', // Salalah
  'ZADUR', // Durban
  'ZACPT', // Cape Town
  'NGAPP', // Lagos Apapa / Lekki
  'TGKPE', // Lomé (West Africa transshipment hub)

  // Americas & Oceania
  'USLAX', // Los Angeles
  'USLGB', // Long Beach
  'USOAK', // Oakland
  'USSEA', // Seattle
  'USTIW', // Tacoma
  'USNYC', // New York / New Jersey
  'USSAV', // Savannah
  'USHOU', // Houston
  'USORF', // Norfolk
  'USCHS', // Charleston
  'USMIA', // Miami
  'CAVAN', // Vancouver
  'CAMTR', // Montreal
  'CAHAL', // Halifax
  'MXZLO', // Manzanillo (MX)
  'MXLZC', // Lázaro Cárdenas
  'MXVER', // Veracruz
  'PABLB', // Balboa (Panama Pacific)
  'PAONX', // Colón / Manzanillo (Panama Atlantic)
  'COCTG', // Cartagena (CO)
  'PECLL', // Callao
  'CLSAI', // San Antonio (CL)
  'BRSSZ', // Santos
  'ARBUE', // Buenos Aires
  'AUSYD', // Sydney
  'AUMEL', // Melbourne
  'AUBNE', // Brisbane
]);

/**
 * Tier 2: Regional Container Feeder, Short-Sea Shipping & Ro-Ro Liner Ports
 * Connect via regular feeder vessels to regional Deep-Sea Hubs and same-basin short-sea ports,
 * NEVER directly to opposite-side-of-world ports without transshipment.
 */
export const REGIONAL_FEEDER_PORT_CODES = new Set<string>([
  // Spain Regional Container & Ro-Ro Ports (Puertos del Estado)
  'ESBIO', // Bilbao
  'ESVGO', // Vigo
  'ESGIJ', // Gijón (El Musel - Asturias container terminal)
  'ESSDR', // Santander
  'ESMAR', // Marín y Ría de Pontevedra
  'ESCAD', // Cádiz
  'ESSVQ', // Sevilla
  'ESHUV', // Huelva
  'ESAGP', // Málaga
  'ESALC', // Alicante
  'ESCAS', // Castellón
  'ESTAR', // Tarragona
  'ESMLN', // Melilla
  'ESCEU', // Ceuta

  // Portugal Mainland Container & Cabotage Gateways
  'PTLIS', // Lisboa (Mainland gateway to Azores, Madeira, Cape Verde, Brazil/Africa)
  'PTLEI', // Leixões / Oporto (Mainland gateway to Azores, Madeira & Northern Europe)
  'PTSET', // Setúbal

  // Rest of Europe & Med Feeder / Short-Sea Ports
  'IEDUB', // Dublin
  'IEORK', // Cork
  'GBLIV', // Liverpool
  'GBBRS', // Bristol
  'GBIMM', // Immingham / Hull
  'GBBEL', // Belfast
  'GBGRG', // Grangemouth
  'FRDKK', // Dunkirk
  'FRBOD', // Bordeaux
  'FRNTE', // Nantes-Saint-Nazaire
  'FRuro',
  'ITLIV', // Livorno
  'ITNAP', // Naples
  'ITVCE', // Venice
  'ITBRI', // Bari
  'ITSAL', // Salerno
  'ITCVV', // Civitavecchia
  'SIKOP', // Koper
  'HRRJK', // Rijeka
  'GRSKG', // Thessaloniki
  'ROCND', // Constanta
  'BGVAR', // Varna
  'SEGOT', // Gothenburg
  'SEHEL', // Helsingborg
  'DKCPH', // Copenhagen
  'DKAAR', // Aarhus
  'NOOSL', // Oslo
  'NOBGO', // Bergen
  'FIHEL', // Helsinki
  'FIKTK', // Kotka
  'EETLL', // Tallinn
  'LVRIX', // Riga
  'LTKLJ', // Klaipeda
  'PLGDY', // Gdynia
  'PLSZC', // Szczecin
  'RULED', // St. Petersburg
  'RUNVS', // Novorossiysk
  'UAODS', // Odesa

  // North Africa & Levant Regional Liner Ports
  'MACAS', // Casablanca
  'MAAGA', // Agadir
  'DZALG', // Algiers
  'DZORN', // Oran
  'TNRAD', // Rades (Tunis)
  'EGALY', // Alexandria
  'ILHFA', // Haifa
  'ILASH', // Ashdod
  'LBBEI', // Beirut
  'CYLMS', // Limassol
  'TRIZM', // Izmir / Aliaga

  // Americas, Africa & Asia-Pacific Regional Liner Ports
  'USBAL', // Baltimore
  'USJAX', // Jacksonville
  'USMSY', // New Orleans
  'USMOB', // Mobile
  'USPHL', // Philadelphia
  'USBOS', // Boston
  'MXATM', // Altamira
  'GTPRQ', // Puerto Quetzal
  'HNPCR', // Puerto Cortés
  'CRLIO', // Moín / Limón
  'DOHAI', // Caucedo / Haina
  'JMJMK', // Kingston
  'TTPOS', // Port of Spain
  'COBQA', // Barranquilla
  'COBUN', // Buenaventura
  'ECGYE', // Guayaquil
  'CLVAP', // Valparaíso
  'CLIQQ', // Iquique
  'UYMVD', // Montevideo
  'BRPNG', // Paranaguá
  'BRRIO', // Rio de Janeiro
  'BRSUA', // Suape
  'BRITA', // Itajaí / Navegantes
  'BRSSA', // Salvador
  'SNDKR', // Dakar
  'CIABJ', // Abidjan
  'GHTEM', // Tema
  'CMKBI', // Kribi / Douala
  'AOLAD', // Luanda
  'KENBA', // Mombasa
  'TZDAR', // Dar es Salaam
  'DJJIB', // Djibouti
  'MZMPM', // Maputo
  'MUPLU', // Port Louis
  'PKKHI', // Karachi
  'INMAA', // Chennai
  'INCCU', // Kolkata
  'BDCGP', // Chittagong
  'MMRGN', // Yangon
  'PHMNL', // Manila
  'PHCEB', // Cebu
  'IDSUB', // Surabaya
  'NZAKL', // Auckland
  'NZTRG', // Tauranga
]);

/**
 * Explicit Industrial, Steel, Dry/Liquid Bulk & Non-Liner Ports
 * Operate chartered tramp vessels (steel coils, coal, grain, clinker, LNG/oil) — ZERO regular container lines.
 */
export const EXPLICIT_INDUSTRIAL_BULK_PORT_CODES = new Set<string>([
  'ESAVI', // Avilés (Asturias — industrial/siderúrgico/graneles; contenedores salen por Gijón/Bilbao/Vigo)
  'ESFER', // Ferrol
  'ESLCG', // A Coruña (graneles/energético)
  'ESPAS', // Pasaia (siderúrgico/vehículos)
  'ESSAG', // Sagunto (siderúrgico/Ro-Ro)
  'ESMOT', // Motril
  'ESCAR', // Cartagena (energético/graneles)
  'ESLEI', // Almería
  'PTAVE', // Aveiro
  'PTVDC', // Viana do Castelo
  'PTFIG', // Figueira da Foz
]);

export const ISLAND_GATEWAY_BY_ARCHIPELAGO: Record<IslandArchipelagoId, string[]> = {
  // Azores: served exclusively by regular Portuguese cabotage lines from Lisboa & Leixões (+ inter-island Madeira)
  azores: ['PTLIS', 'PTLEI', 'PTFNC'],
  // Madeira: served by regular lines from Lisboa & Leixões (+ Azores & Las Palmas)
  madeira: ['PTLIS', 'PTLEI', 'PTPDL', 'ESLPA'],
  // Balearic Islands: daily regular Ro-Ro / container services from Barcelona, Valencia & Alicante/Dénia
  baleares: ['ESBCN', 'ESVLC', 'ESALC'],
  // Non-hub Canary Islands (Tenerife, Lanzarote, Fuerteventura, La Palma): linked to Las Palmas + Mainland Spain
  canarias: ['ESLPA', 'ESCAD', 'ESSVQ', 'ESHUV', 'ESALG', 'ESVGO', 'ESBIO', 'ESVLC', 'ESBCN'],
  // Corsica
  corsica: ['FRMRS', 'ITGOA', 'ITLIV'],
  // Sardinia
  sardinia: ['ITGOA', 'ITLIV', 'ITNAP', 'ITGIT', 'ESBCN'],
  // Hawaii
  hawaii: ['USLAX', 'USLGB', 'USOAK', 'USSEA', 'USTIW'],
  // Puerto Rico
  puertorico: ['USJAX', 'USMIA', 'USNYC', 'USHOU', 'USSAV', 'COCTG', 'DOHAI', 'PAONX'],
};

const AZORES_CODES = new Set(['PTPDL', 'PTHOR', 'PTTER', 'PTVDP', 'PTLAJ', 'PTGRW', 'PTPIX']);
const MADEIRA_CODES = new Set(['PTFNC', 'PTCNL', 'PTPXO']);
const BALEARES_CODES = new Set(['ESPMI', 'ESIBZ', 'ESMAH', 'ESPMO', 'ESFOR']);
const CANARIAS_CABOTAGE_CODES = new Set(['ESSCT', 'ESACE', 'ESFUE', 'ESSPC', 'ESGMZ', 'ESVDE']);
const HAWAII_CODES = new Set(['USHNL', 'USOGG', 'USITO', 'USLIH']);
const PUERTORICO_CODES = new Set(['USSJU', 'USPON', 'USMAZ']);

/**
 * Priority codes that must never be dropped by coarse coastal proximity deduplication
 * (e.g., Gijón ESGIJ vs Avilés ESAVI are 21 km apart and have completely different operational roles).
 */
export const PRIORITY_COASTAL_PORT_CODES = new Set<string>([
  ...DEEPSEA_HUB_PORT_CODES,
  ...REGIONAL_FEEDER_PORT_CODES,
  ...EXPLICIT_INDUSTRIAL_BULK_PORT_CODES,
  ...AZORES_CODES,
  ...MADEIRA_CODES,
  ...BALEARES_CODES,
  ...CANARIAS_CABOTAGE_CODES,
  ...HAWAII_CODES,
  ...PUERTORICO_CODES,
]);

function normalizeText(str?: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function detectIslandArchipelago(input: {
  code?: string;
  name?: string;
  lat?: number;
  lng?: number;
}): IslandArchipelagoId | undefined {
  const code = (input.code || '').toUpperCase().trim();
  const norm = normalizeText(input.name);
  const { lat, lng } = input;

  // Las Palmas (ESLPA) is a major Mid-Atlantic transshipment hub, not restricted to local cabotage
  if (code === 'ESLPA' || norm.includes('las palmas') || norm.includes('luz')) {
    return undefined;
  }

  if (
    AZORES_CODES.has(code) ||
    norm.includes('ponta delgada') ||
    norm.includes('azores') ||
    norm.includes('acores') ||
    norm.includes('horta') ||
    norm.includes('praia da vitoria') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 36.6 &&
      lat <= 39.95 &&
      lng >= -31.6 &&
      lng <= -24.7)
  ) {
    return 'azores';
  }

  if (
    MADEIRA_CODES.has(code) ||
    norm.includes('funchal') ||
    norm.includes('madeira') ||
    norm.includes('canical') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 32.3 &&
      lat <= 33.3 &&
      lng >= -17.5 &&
      lng <= -16.0)
  ) {
    return 'madeira';
  }

  if (
    BALEARES_CODES.has(code) ||
    norm.includes('palma de mallorca') ||
    norm.includes('alcudi') ||
    norm.includes('ibiza') ||
    norm.includes('eivissa') ||
    norm.includes('mahon') ||
    norm.includes('mao') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 38.6 &&
      lat <= 40.25 &&
      lng >= 1.1 &&
      lng <= 4.5)
  ) {
    return 'baleares';
  }

  if (
    CANARIAS_CABOTAGE_CODES.has(code) ||
    norm.includes('tenerife') ||
    norm.includes('arrecife') ||
    norm.includes('fuerteventura') ||
    norm.includes('santa cruz de la palma') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 27.5 &&
      lat <= 29.45 &&
      lng >= -18.3 &&
      lng <= -13.3 &&
      // Exclude Gran Canaria's Las Palmas bay (~28.14, -15.42)
      !(lat >= 27.95 && lat <= 28.22 && lng >= -15.55 && lng <= -15.32))
  ) {
    return 'canarias';
  }

  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    lat >= 41.32 &&
    lat <= 43.05 &&
    lng >= 8.5 &&
    lng <= 9.6
  ) {
    return 'corsica';
  }

  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    lat >= 38.85 &&
    lat <= 41.3 &&
    lng >= 8.1 &&
    lng <= 9.88
  ) {
    return 'sardinia';
  }

  if (
    HAWAII_CODES.has(code) ||
    norm.includes('honolulu') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 18.8 &&
      lat <= 22.4 &&
      lng >= -160.5 &&
      lng <= -154.7)
  ) {
    return 'hawaii';
  }

  if (
    PUERTORICO_CODES.has(code) ||
    norm.includes('san juan') ||
    (typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 17.85 &&
      lat <= 18.58 &&
      lng >= -67.35 &&
      lng <= -65.2)
  ) {
    return 'puertorico';
  }

  return undefined;
}

export function classifyPortProfile(input: {
  code?: string;
  name?: string;
  country?: string;
  lat?: number;
  lng?: number;
}): PortOperationalProfile {
  const code = (input.code || '').toUpperCase().trim();
  const norm = normalizeText(input.name);

  // 1. Check island cabotage archipelagos first
  const archipelago = detectIslandArchipelago(input);
  if (archipelago) {
    return {
      role: 'island_cabotage',
      archipelago,
      allowedIslandGateways: ISLAND_GATEWAY_BY_ARCHIPELAGO[archipelago],
      roleLabel: 'Puerto Insular de Cabotaje Regular',
      linerCapable: true,
    };
  }

  // 2. Check explicit industrial / bulk / non-liner ports by code or unmistakable name
  if (
    EXPLICIT_INDUSTRIAL_BULK_PORT_CODES.has(code) ||
    norm.includes('aviles') ||
    norm.includes('pasaia') ||
    norm.includes('pasajes') ||
    (norm.includes('ferrol') && !norm.includes('prioriño')) ||
    norm.includes('motril') ||
    norm.includes('aveiro') ||
    norm.includes('viana do castelo') ||
    norm.includes('figueira da foz') ||
    norm.includes('pesquero') ||
    norm.includes('deportivo') ||
    norm.includes('club nautico')
  ) {
    return {
      role: 'industrial_bulk',
      roleLabel: 'Puerto Industrial / Granelero (Fletamento Tramp)',
      linerCapable: false,
    };
  }

  // 3. Check Tier 1 Deep-Sea Hubs (by code or well-known hub name when coming from Google Places)
  if (
    DEEPSEA_HUB_PORT_CODES.has(code) ||
    norm.includes('algeciras') ||
    norm.includes('valencia') ||
    norm.includes('barcelona') ||
    norm.includes('las palmas') ||
    norm.includes('tanger med') ||
    norm.includes('sines') ||
    norm.includes('rotterdam') ||
    norm.includes('antwerp') ||
    norm.includes('amberes') ||
    norm.includes('hamburg') ||
    norm.includes('bremerhaven') ||
    norm.includes('felixstowe') ||
    norm.includes('le havre') ||
    norm.includes('pireo') ||
    norm.includes('piraeus') ||
    norm.includes('gioia tauro') ||
    norm.includes('shanghai') ||
    norm.includes('singapore') ||
    norm.includes('singapur') ||
    norm.includes('ningbo') ||
    norm.includes('busan') ||
    norm.includes('jebel ali')
  ) {
    return {
      role: 'deepsea_hub',
      roleLabel: 'Hub Portuario Oceánico (Línea Regular)',
      linerCapable: true,
    };
  }

  // 4. Check Tier 2 Regional Feeder / Short-Sea Liner Ports
  if (
    REGIONAL_FEEDER_PORT_CODES.has(code) ||
    norm.includes('gijon') ||
    norm.includes('musel') ||
    norm.includes('bilbao') ||
    norm.includes('vigo') ||
    norm.includes('santander') ||
    norm.includes('marin') ||
    norm.includes('cadiz') ||
    norm.includes('sevilla') ||
    norm.includes('huelva') ||
    norm.includes('malaga') ||
    norm.includes('alicante') ||
    norm.includes('castellon') ||
    norm.includes('tarragona') ||
    norm.includes('lisboa') ||
    norm.includes('lisbon') ||
    norm.includes('leixoes') ||
    norm.includes('oporto') ||
    norm.includes('porto') ||
    norm.includes('setubal')
  ) {
    return {
      role: 'regional_feeder',
      roleLabel: 'Puerto Regional Feeder / Short-Sea',
      linerCapable: true,
    };
  }

  // 5. Any uncurated secondary coastal harbor defaults to Industrial / Bulk / Local Tramp
  // so we never invent regular container lines from minor harbors.
  return {
    role: 'industrial_bulk',
    roleLabel: 'Puerto Comercial Local / Fletamento Tramp',
    linerCapable: false,
  };
}

export interface MaritimePairEvaluation {
  allowed: boolean;
  isRegularLiner: boolean;
  serviceKind:
    | 'deepsea_trunk'
    | 'feeder_to_hub'
    | 'shortsea_regional'
    | 'island_cabotage'
    | 'tramp_bulk'
    | 'none';
  modeLabel: string;
  frequencyLabel: string;
  tradeVolumeLabel: string;
}

/**
 * Determines whether two ports have a real/realistic direct maritime service:
 * - If `requireRegularContainerLiner = true` (used in the container Simulator):
 *   strictly rejects `industrial_bulk` ports and non-authorized island pairs.
 * - If `requireRegularContainerLiner = false` (used in Estructuras Logísticas explorer):
 *   shows realistic regular liner services for container/cabotage ports, and ONLY short-sea
 *   chartered tramp bulk corridors (clearly labeled "Bajo fletamento, sin línea regular") for industrial ports.
 */
export function evaluateMaritimePortPair(params: {
  originCode?: string;
  originProfile: PortOperationalProfile;
  destCode?: string;
  destProfile: PortOperationalProfile;
  seaDistanceKm: number;
  requireRegularContainerLiner?: boolean;
}): MaritimePairEvaluation {
  const {
    originCode = '',
    originProfile,
    destCode = '',
    destProfile,
    seaDistanceKm,
    requireRegularContainerLiner = false,
  } = params;

  const oCode = originCode.toUpperCase().trim();
  const dCode = destCode.toUpperCase().trim();

  const reject: MaritimePairEvaluation = {
    allowed: false,
    isRegularLiner: false,
    serviceKind: 'none',
    modeLabel: '',
    frequencyLabel: '',
    tradeVolumeLabel: '',
  };

  if (seaDistanceKm < 35) return reject;

  // 1. Industrial / Bulk ports NEVER have regular container lines, and NEVER serve island cabotage
  if (originProfile.role === 'industrial_bulk' || destProfile.role === 'industrial_bulk') {
    if (requireRegularContainerLiner) return reject;
    if (originProfile.role === 'island_cabotage' || destProfile.role === 'island_cabotage') {
      return reject;
    }
    const ISLAND_TRANSSHIPMENT_HUBS = new Set(['ESLPA', 'MTMLA', 'MTMAR']);
    if (ISLAND_TRANSSHIPMENT_HUBS.has(oCode) || ISLAND_TRANSSHIPMENT_HUBS.has(dCode)) {
      return reject;
    }
    // In Estructuras Logísticas, an industrial/bulk port only shows regional continental short-sea tramp bulk destinations (<= 2,500 km)
    // to major industrial/hub ports (not to hundreds of tiny fishing harbors or islands)
    const otherIsSignificant =
      (originProfile.role === 'industrial_bulk' &&
        (destProfile.role === 'deepsea_hub' ||
          EXPLICIT_INDUSTRIAL_BULK_PORT_CODES.has(dCode) ||
          ['ESBIO', 'ESGIJ', 'ESHUV', 'ESTAR', 'PTSET', 'FRDKK', 'GBIMM', 'GBLIV'].includes(dCode))) ||
      (destProfile.role === 'industrial_bulk' &&
        originProfile.role === 'deepsea_hub' &&
        EXPLICIT_INDUSTRIAL_BULK_PORT_CODES.has(dCode));

    if (!otherIsSignificant || seaDistanceKm > 2500) {
      return reject;
    }

    return {
      allowed: true,
      isRegularLiner: false,
      serviceKind: 'tramp_bulk',
      modeLabel: 'Fletamento Tramp (Granel / Industrial)',
      frequencyLabel: 'Bajo demanda (buque tramp · sin línea regular)',
      tradeVolumeLabel: 'Tráfico Industrial / Granelero',
    };
  }

  // 2. Island Cabotage Rules (Azores, Madeira, Baleares, Canarias, Hawaii, Corsica, Sardinia, PR)
  if (originProfile.role === 'island_cabotage' || destProfile.role === 'island_cabotage') {
    // Same archipelago inter-island service
    if (
      originProfile.role === 'island_cabotage' &&
      destProfile.role === 'island_cabotage' &&
      originProfile.archipelago === destProfile.archipelago &&
      seaDistanceKm <= 750
    ) {
      return {
        allowed: true,
        isRegularLiner: true,
        serviceKind: 'island_cabotage',
        modeLabel: 'Cabotaje Interinsular Regular',
        frequencyLabel: '~2–5 escalas/sem (cabotaje interinsular)',
        tradeVolumeLabel: 'Abastecimiento Interinsular',
      };
    }

    const checkIsland =
      originProfile.role === 'island_cabotage' ? originProfile : destProfile;
    const partnerCode = originProfile.role === 'island_cabotage' ? dCode : oCode;
    const allowedSet = new Set(checkIsland.allowedIslandGateways || []);

    if (!partnerCode || !allowedSet.has(partnerCode)) {
      return reject;
    }

    const isDailyRoRo = checkIsland.archipelago === 'baleares';
    return {
      allowed: true,
      isRegularLiner: true,
      serviceKind: 'island_cabotage',
      modeLabel: isDailyRoRo
        ? 'Línea Regular Ro-Ro / Contenedor Insular'
        : 'Línea Regular de Cabotaje Insular',
      frequencyLabel: isDailyRoRo
        ? '~1–3 salidas diarias (Ro-Ro / contenedor)'
        : '~1–2 salidas/sem (línea regular insular)',
      tradeVolumeLabel: ' Servicio Regular Abastecimiento Insular',
    };
  }

  // 3. Deep-Sea Hub <-> Deep-Sea Hub: Global Trunk Liner Network
  if (originProfile.role === 'deepsea_hub' && destProfile.role === 'deepsea_hub') {
    return {
      allowed: true,
      isRegularLiner: true,
      serviceKind: 'deepsea_trunk',
      modeLabel:
        seaDistanceKm > 3500
          ? 'Línea Oceánica Regular (Alianzas Globales)'
          : 'Línea Regular Principal (Intrarregional)',
      frequencyLabel:
        seaDistanceKm > 11000
          ? '~2–5 salidas/sem (alianzas oceánicas)'
          : '~3–7 salidas/sem (servicio regular)',
      tradeVolumeLabel: 'Comercio Troncal / Muy Alto',
    };
  }

  // 4. Regional Feeder <-> Deep-Sea Hub: Hub & Spoke Feeder Services (within regional maritime basin <= 3,200 km)
  if (
    (originProfile.role === 'regional_feeder' && destProfile.role === 'deepsea_hub') ||
    (originProfile.role === 'deepsea_hub' && destProfile.role === 'regional_feeder')
  ) {
    if (seaDistanceKm > 3200) {
      return reject;
    }
    return {
      allowed: true,
      isRegularLiner: true,
      serviceKind: 'feeder_to_hub',
      modeLabel: 'Servicio Feeder Regular (Hub & Spoke)',
      frequencyLabel:
        seaDistanceKm <= 1400
          ? '~2–4 feeders/sem hacia hub oceánico'
          : '~1–2 feeders/sem hacia hub oceánico',
      tradeVolumeLabel: 'Enlace Feeder a Hub de Transbordo',
    };
  }

  // 5. Regional Feeder <-> Regional Feeder: Short-Sea Shipping within same regional facade (<= 2,100 km)
  if (originProfile.role === 'regional_feeder' && destProfile.role === 'regional_feeder') {
    if (seaDistanceKm > 2100) {
      return reject;
    }
    return {
      allowed: true,
      isRegularLiner: true,
      serviceKind: 'shortsea_regional',
      modeLabel: 'Línea Short-Sea Shipping / Ro-Ro',
      frequencyLabel:
        seaDistanceKm <= 950
          ? '~2–4 salidas/sem (Short-Sea / Ro-Ro)'
          : '~1–2 salidas/sem (Short-Sea regional)',
      tradeVolumeLabel: 'Comercio Short-Sea Regional',
    };
  }

  return reject;
}
