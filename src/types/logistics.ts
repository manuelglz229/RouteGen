export type TransportMode = 'road' | 'rail' | 'sea' | 'air' | 'multimodal';

export type LegMode = 'road' | 'rail' | 'sea' | 'air';

export type CargoType =
  | 'general'
  | 'perishable'
  | 'refrigerated'
  | 'pharma'
  | 'hazmat'
  | 'heavy_bulk'
  | 'liquid_bulk'
  | 'oversized'
  | 'automotive'
  | 'high_value';

export type ShipmentLoadType =
  | 'auto'
  | 'FCL'
  | 'LCL'
  | 'FTL'
  | 'LTL'
  | 'DRY_BULK'
  | 'LIQUID_BULK'
  | 'BREAKBULK'
  | 'RORO'
  | 'AIR_EXPRESS';

export type DataProvenance = 'REAL_API' | 'ESTIMATED_MODEL' | 'SIMULATED_CORRIDOR';

export interface LatLng {
  lat: number;
  lng: number;
}

export type StructureKind = 'port' | 'rail_terminal' | 'airport' | 'logistics_terminal';

export type TeuTier = 'mega' | 'major' | 'regional' | 'inland';

export type VesselTeuBand = 'ulcv' | 'panamax' | 'feeder' | 'rail_block' | 'truck' | 'air_uld';

export type CargoCapabilityTag =
  | 'FCL'
  | 'LCL'
  | 'FTL'
  | 'LTL'
  | 'DRY_BULK'
  | 'LIQUID_BULK'
  | 'BREAKBULK'
  | 'RORO'
  | 'REEFER'
  | 'ADR'
  | 'AIR_ULD';

export type TradeIntensity = 'trunk' | 'major' | 'regional';

export interface PlacePoint {
  id: string;
  name: string;
  formattedAddress: string;
  location: LatLng;
  countryCode?: string;
  placeSource: 'GOOGLE_PLACES' | 'CORRIDOR_PRESET' | 'HUB_REFERENCE';
  googleMapsUri?: string;
  hubKind?: 'origin' | 'destination' | StructureKind;
  stopKind?: 'transfer' | 'gauge_change' | 'rest_stop' | 'logistics_hub';
  stopBadge?: string;
}

export interface LogisticsStructure {
  id: string;
  name: string;
  kind: StructureKind;
  kindLabel: string;
  code?: string;
  city?: string;
  country?: string;
  address: string;
  location: LatLng;
  googleMapsUri?: string;
  source: 'GOOGLE_MAPS' | 'GLOBAL_AIR_NETWORK' | 'GLOBAL_PORT_NETWORK' | 'RAIL_NETWORK';
  connectionsHint?: string;
  teuTier?: TeuTier;
  capacityClass?: string;
  annualTeuMillions?: number;
  teuLabel?: string;
  cargoCapabilities?: CargoCapabilityTag[];
}

export interface RouteRiskAlert {
  id: string;
  severity: 'high' | 'medium' | 'info';
  category: 'sanctions' | 'conflict' | 'airspace' | 'chokepoint';
  title: string;
  description: string;
  affectedModes: TransportMode[];
}

export interface LiveNewsCheckResult {
  status: 'NORMAL' | 'PRECAUCION' | 'RESTRINGIDA' | 'CERRADA';
  headline: string;
  summary: string;
  bullets: string[];
  sources: Array<{ title: string; uri: string }>;
  checkedAt: string;
  cached?: boolean;
}

export interface StructureConnection {
  id: string;
  mode: LegMode;
  modeLabel: string;
  toStructure: LogisticsStructure;
  distanceKm: number;
  durationHours: number;
  detail: string;
  passages?: string[];
  airlines?: string[];
  riskAlerts?: RouteRiskAlert[];
  teuTier?: TeuTier;
  vesselTeuBand?: VesselTeuBand;
  vesselTeuLabel?: string;
  capacityEquivalentLabel?: string;
  tradeIntensity?: TradeIntensity;
  tradeVolumeLabel?: string;
  frequencyLabel?: string;
  cargoCapabilities?: CargoCapabilityTag[];
  pathCoordinates: LatLng[];
}

export interface StructureConnectionsResult {
  origin: LogisticsStructure;
  summary: string;
  connections: StructureConnection[];
}

export interface CargoSpec {
  routeName: string;
  departureDate: string;
  cargoType: CargoType;
  loadType: ShipmentLoadType;
  weightKg: number;
  volumeM3: number;
  avoidTolls: boolean;
  avoidHighways: boolean;
  allowFerries: boolean;
  truckProfile: boolean;
}

export interface RouteStepSummary {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  transitLineName?: string;
  transitAgency?: string;
  departureStop?: string;
  arrivalStop?: string;
}

export interface RouteLeg {
  id: string;
  order: number;
  mode: LegMode;
  title: string;
  from: PlacePoint;
  to: PlacePoint;
  distanceKm: number;
  durationHours: number;
  drivingHours?: number;
  restAndDwellHours?: number;
  costEur: number;
  co2Kg: number;
  encodedPolyline?: string;
  pathCoordinates: LatLng[];
  provenance: DataProvenance;
  provenanceDetail: string;
  steps?: RouteStepSummary[];
  tollEur?: number;
  tollCurrency?: string;
  warnings?: string[];
}

export interface RouteAlternative {
  id: string;
  mode: TransportMode;
  label: string;
  subtitle: string;
  variantLabel?: string;
  variantIndex?: number;
  effectiveLoadType?: Exclude<ShipmentLoadType, 'auto'>;
  providerId: string;
  providerName: string;
  feasible: boolean;
  infeasibleReason?: string;
  totalDistanceKm: number;
  totalDurationHours: number;
  transitDurationHours: number;
  handlingAndRestHours: number;
  transfersCount: number;
  estimatedCostEur: number;
  costRangeEur: [number, number];
  tollCostEur: number;
  co2Kg: number;
  co2GramsPerTonneKm: number;
  chargeableWeightKg: number;
  primaryProvenance: DataProvenance;
  provenanceSummary: string;
  disclaimer: string;
  legs: RouteLeg[];
  recommendedFor?: string;
  routeLabels?: string[];
  riskAlerts?: RouteRiskAlert[];
  vesselTeuBand?: VesselTeuBand;
  vesselTeuLabel?: string;
  estimatedTeuCount?: number;
  cargoCapabilities?: CargoCapabilityTag[];
}

export interface ProviderStatusInfo {
  id: string;
  mode: TransportMode;
  name: string;
  providerType: string;
  active: boolean;
  externalHookEnv?: string;
  externalConnected?: boolean;
  capabilities: string[];
  notes: string;
}

export interface MajorChokepoint {
  id: string;
  name: string;
  kind: 'strait' | 'canal' | 'cape' | 'rail_border' | 'land_border';
  kindLabel: string;
  region: string;
  location: LatLng;
  recommendedZoom: number;
  globalShareLabel: string;
  dailyTrafficLabel: string;
  maxVesselOrGaugeLabel: string;
  riskLevel: 'high' | 'medium' | 'nominal';
  riskLabel: string;
  summary: string;
  disruptionImpact: string;
  relatedCorridorIds: string[];
  newsLinks?: Array<{
    title: string;
    source: string;
    url: string;
    date: string;
  }>;
}

export interface MajorCorridorWaypoint {
  name: string;
  role: string;
  location: LatLng;
  chokepointId?: string;
}

export interface MajorTradeCorridor {
  id: string;
  code: string;
  name: string;
  shortName: string;
  mode: LegMode;
  regionLabel: string;
  origin: {
    name: string;
    city: string;
    country: string;
    code?: string;
    location: LatLng;
  };
  destination: {
    name: string;
    city: string;
    country: string;
    code?: string;
    location: LatLng;
  };
  distanceKm: number;
  typicalDurationLabel: string;
  typicalDurationHours: number;
  unitCapacityLabel: string;
  tradeShareLabel: string;
  frequencyLabel: string;
  keyCargoes: string[];
  chokepointIds: string[];
  waypoints: MajorCorridorWaypoint[];
  riskLevel: 'high' | 'medium' | 'nominal';
  riskSummary: string;
  didacticNote: string;
  pathCoordinates: LatLng[];
  capacityTier?: 'mega' | 'large' | 'mid' | 'feeder_barge' | 'road_ftl' | 'rail_block' | 'air_cargo';
}

export const MODE_META: Record<
  TransportMode,
  {
    label: string;
    shortLabel: string;
    color: string;
    variantColors: string[];
    bgLight: string;
    borderLight: string;
    textDark: string;
  }
> = {
  road: {
    label: 'Carretera',
    shortLabel: 'Carretera',
    color: '#1A4CE0',
    variantColors: ['#1A4CE0', '#2563EB', '#3B82F6'],
    bgLight: '#EFF4FF',
    borderLight: '#C7D7FE',
    textDark: '#153DB8',
  },
  rail: {
    label: 'Ferrocarril',
    shortLabel: 'Ferrocarril',
    color: '#0D9488',
    variantColors: ['#0D9488', '#0F766E', '#14B8A6'],
    bgLight: '#F0FDFA',
    borderLight: '#99F6E4',
    textDark: '#0F766E',
  },
  sea: {
    label: 'Marítimo',
    shortLabel: 'Marítimo',
    color: '#0284C7',
    variantColors: ['#0284C7', '#0369A1', '#0EA5E9'],
    bgLight: '#F0F9FF',
    borderLight: '#BAE6FD',
    textDark: '#0369A1',
  },
  air: {
    label: 'Aéreo',
    shortLabel: 'Aéreo',
    color: '#7C3AED',
    variantColors: ['#7C3AED', '#6D28D9', '#8B5CF6'],
    bgLight: '#F5F3FF',
    borderLight: '#DDD6FE',
    textDark: '#6D28D9',
  },
  multimodal: {
    label: 'Multimodal',
    shortLabel: 'Multimodal',
    color: '#EA580C',
    variantColors: ['#EA580C', '#C2410C', '#F97316'],
    bgLight: '#FFF7ED',
    borderLight: '#FED7AA',
    textDark: '#C2410C',
  },
};

export const CARGO_TYPE_META: Record<
  CargoType,
  {
    label: string;
    costMultiplier: number;
    co2Multiplier: number;
    description: string;
  }
> = {
  general: {
    label: 'Carga general (Dry / Paletizada)',
    costMultiplier: 1.0,
    co2Multiplier: 1.0,
    description: 'Mercancía seca estándar en palés, cajas o contenedor dry van.',
  },
  perishable: {
    label: 'Perecederos / Agroalimentario fresco',
    costMultiplier: 1.22,
    co2Multiplier: 1.12,
    description: 'Fruta, hortalizas o flor cortada con vida útil corta y prioridad de tránsito.',
  },
  refrigerated: {
    label: 'Refrigerada / Congelado (Reefer -18/+4 °C)',
    costMultiplier: 1.32,
    co2Multiplier: 1.18,
    description: 'Requiere equipo térmico activo continuo y monitorización de cadena de frío.',
  },
  pharma: {
    label: 'Farmacéutica / Biotech (GDP +2/+8 °C)',
    costMultiplier: 1.42,
    co2Multiplier: 1.12,
    description: 'Control térmico certificado GDP, trazabilidad y baja tolerancia a transbordos.',
  },
  hazmat: {
    label: 'Mercancías peligrosas (ADR / IMDG / DGR)',
    costMultiplier: 1.4,
    co2Multiplier: 1.05,
    description: 'Sujeta a permisos especiales, etiquetado IMO/ADR y restricciones aéreas o de túneles.',
  },
  heavy_bulk: {
    label: 'Granel sólido / Minerales, cereales y acero',
    costMultiplier: 1.1,
    co2Multiplier: 1.06,
    description: 'Alta densidad por tonelada; optimizada para bodega granera, tolva ferroviaria o volquete.',
  },
  liquid_bulk: {
    label: 'Granel líquido / Cisterna e ISO-Tank',
    costMultiplier: 1.24,
    co2Multiplier: 1.08,
    description: 'Aceites, graneles líquidos alimentarios o químicos en tanque/flexitank o buque cisterna.',
  },
  oversized: {
    label: 'Carga de proyecto / Sobredimensionada (OOG)',
    costMultiplier: 1.48,
    co2Multiplier: 1.2,
    description: 'Maquinaria pesada, aerogeneradores o piezas fuera de gálibo (Breakbulk / Flat-Rack).',
  },
  automotive: {
    label: 'Automoción / Vehículos y maquinaria rodada',
    costMultiplier: 1.18,
    co2Multiplier: 1.06,
    description: 'Vehículos terminados o maquinaria autopropulsada óptima para buque Ro-Ro o portavehículos.',
  },
  high_value: {
    label: 'Alto valor / Electrónica y envío urgente',
    costMultiplier: 1.25,
    co2Multiplier: 1.02,
    description: 'Prioriza menor tiempo de tránsito, seguridad reforzada y mínimas manipulaciones.',
  },
};

export const LOAD_TYPE_META: Record<
  ShipmentLoadType,
  {
    label: string;
    shortLabel: string;
    scope: string;
    description: string;
  }
> = {
  auto: {
    label: 'Automático (según peso y volumen)',
    shortLabel: 'Auto',
    scope: 'Todos los modos',
    description: 'Asigna FCL/FTL o LCL/LTL automáticamente en función de m³ y kg.',
  },
  FCL: {
    label: 'FCL · Contenedor completo',
    shortLabel: 'FCL',
    scope: 'Marítimo / Rail',
    description: 'Contenedor exclusivo (20\'/40\'). Menor tiempo de escala (CY/CY) sin consolidación CFS.',
  },
  LCL: {
    label: 'LCL · Grupaje marítimo / rail',
    shortLabel: 'LCL',
    scope: 'Marítimo / Rail',
    description: 'Carga consolidada compartida. Requiere desconsolidación en almacén CFS (+48 h y transbordos).',
  },
  FTL: {
    label: 'FTL · Camión completo',
    shortLabel: 'FTL',
    scope: 'Carretera / Acarreos',
    description: 'Tráiler exclusivo puerta a puerta sin paradas en plataformas cross-dock.',
  },
  LTL: {
    label: 'LTL · Grupaje terrestre (Palés)',
    shortLabel: 'LTL',
    scope: 'Carretera',
    description: 'Carga parcial paletizada con paso por plataforma cross-dock regional (+transbordo y +horas).',
  },
  DRY_BULK: {
    label: 'Granel sólido (Bodega / Tolva / Volquete)',
    shortLabel: 'Granel Sólido',
    scope: 'Buque / Rail / Bañera',
    description: 'Mercancía sin envasar (cereal, mineral, fertilizante, chatarra) cargada a granel en bodega o tolva. Permite FAS.',
  },
  LIQUID_BULK: {
    label: 'Granel líquido (Cisterna / ISO-Tank)',
    shortLabel: 'Granel Líquido',
    scope: 'Tanque / Cisterna',
    description: 'Fluidos en buque tanque, contenedor ISO-Tank o camión cisterna con bombeo especializado. Permite FAS.',
  },
  BREAKBULK: {
    label: 'Breakbulk / Carga general no contenerizada',
    shortLabel: 'Breakbulk',
    scope: 'Muelle / Góndola',
    description: 'Bultos pesados, bobinas o carga de proyecto manipulada pieza a pieza con grúa en muelle. Permite FAS.',
  },
  RORO: {
    label: 'Ro-Ro · Carga rodada / Semirremolques',
    shortLabel: 'Ro-Ro',
    scope: 'Rampa Buque / Portavehículos',
    description: 'Vehículos, remolques o maquinaria sobre ruedas que embarcan por rampa con operativa portuaria ágil.',
  },
  AIR_EXPRESS: {
    label: 'Air Express / ULD Prioritario',
    shortLabel: 'Air Express',
    scope: 'Aéreo',
    description: 'Aceptación prioritaria en aeropuerto (~8 h despacho frente a ~16 h en carga consolidada).',
  },
};

export const STRUCTURE_KIND_META: Record<
  StructureKind,
  {
    label: string;
    pluralLabel: string;
    color: string;
    bgLight: string;
    borderLight: string;
    textDark: string;
  }
> = {
  port: {
    label: 'Puerto Marítimo',
    pluralLabel: 'Puertos',
    color: '#0284C7',
    bgLight: '#F0F9FF',
    borderLight: '#BAE6FD',
    textDark: '#0369A1',
  },
  rail_terminal: {
    label: 'Terminal Ferroviaria',
    pluralLabel: 'Terminales de tren',
    color: '#0D9488',
    bgLight: '#F0FDFA',
    borderLight: '#99F6E4',
    textDark: '#0F766E',
  },
  airport: {
    label: 'Aeropuerto',
    pluralLabel: 'Aeropuertos',
    color: '#7C3AED',
    bgLight: '#F5F3FF',
    borderLight: '#DDD6FE',
    textDark: '#6D28D9',
  },
  logistics_terminal: {
    label: 'Terminal Logística / ZAL',
    pluralLabel: 'Terminales logísticas',
    color: '#EA580C',
    bgLight: '#FFF7ED',
    borderLight: '#FED7AA',
    textDark: '#C2410C',
  },
};
