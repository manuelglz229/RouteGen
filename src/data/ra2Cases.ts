import type { CargoType, LatLng, LogisticsStructure } from '../types/logistics';
import { estimateLegCostAndCo2 } from '../providers/costAndEmissions';

export type Ra2CriterionId =
  | 'GEO'
  | 'PROV'
  | 'NODOS'
  | 'CONTRATO'
  | 'COSTES'
  | 'CARGA'
  | 'GESTION'
  | 'CALIDAD'
  | 'ECO';

export interface Ra2CriterionMeta {
  id: Ra2CriterionId;
  shortTitle: string;
  weightLabel: string;
  officialText: string;
}

export const RA2_CRITERIA: Ra2CriterionMeta[] = [
  {
    id: 'GEO',
    shortTitle: 'Corredor geográfico completo',
    weightLabel: '',
    officialText: 'Conexión continua entre origen, escalas y destino final.',
  },
  {
    id: 'PROV',
    shortTitle: 'Operadores compatibles por tramo',
    weightLabel: '',
    officialText: 'Selección de transportistas acordes a cada modo elegido.',
  },
  {
    id: 'NODOS',
    shortTitle: 'Nodos de transbordo y desvíos',
    weightLabel: '',
    officialText: 'Uso adecuado de puertos, terminales y pasos sin bloqueos activos.',
  },
  {
    id: 'CONTRATO',
    shortTitle: 'Incoterm y condiciones de entrega',
    weightLabel: '',
    officialText: 'Coherencia entre el Incoterm elegido, el país y el medio de transporte.',
  },
  {
    id: 'COSTES',
    shortTitle: 'Presupuesto, plazo y análisis de riesgo',
    weightLabel: '',
    officialText: 'Cumplimiento del presupuesto máximo, días límite y recargos.',
  },
  {
    id: 'CARGA',
    shortTitle: 'Unidad de carga y seguridad (Frío / Peligrosa)',
    weightLabel: '',
    officialText: 'Elección correcta de contenedor/camión y respeto a normativa de carga.',
  },
  {
    id: 'GESTION',
    shortTitle: 'Modelo de gestión (Propia / 3PL / 4PL)',
    weightLabel: '',
    officialText: 'Adecuación de flota propia o transitario externo según complejidad.',
  },
  {
    id: 'CALIDAD',
    shortTitle: 'Indicadores de seguimiento',
    weightLabel: '',
    officialText: 'Definición de indicadores clave para controlar la operación.',
  },
  {
    id: 'ECO',
    shortTitle: 'Reducción de emisiones CO₂',
    weightLabel: '',
    officialText: 'Uso de modos eficientes (tren, barco, río) o combustibles sostenibles.',
  },
];

export type LabMode = 'road' | 'rail' | 'sea' | 'fluvial' | 'air';

export const LAB_MODE_META: Record<
  LabMode,
  {
    label: string;
    color: string;
    speedKmh: number;
    costBaseFactor: number;
    co2GramsPerTonneKm: number;
  }
> = {
  road: {
    label: 'Carretera (Camión)',
    color: '#1A4CE0',
    speedKmh: 72,
    costBaseFactor: 1.0,
    co2GramsPerTonneKm: 76,
  },
  rail: {
    label: 'Ferrocarril Intermodal',
    color: '#0D9488',
    speedKmh: 56,
    costBaseFactor: 0.45,
    co2GramsPerTonneKm: 22,
  },
  sea: {
    label: 'Marítimo / Short Sea',
    color: '#0284C7',
    speedKmh: 33,
    costBaseFactor: 0.18,
    co2GramsPerTonneKm: 14,
  },
  fluvial: {
    label: 'Fluvial (Barcaza)',
    color: '#0EA5E9',
    speedKmh: 17,
    costBaseFactor: 0.16,
    co2GramsPerTonneKm: 19,
  },
  air: {
    label: 'Aéreo Carga',
    color: '#7C3AED',
    speedKmh: 780,
    costBaseFactor: 5.5,
    co2GramsPerTonneKm: 540,
  },
};

export interface Ra2Hub {
  id: string;
  code: string;
  name: string;
  city: string;
  country: string;
  region: 'UE' | 'Asia' | 'América' | 'MENA';
  kind: 'port' | 'rail_terminal' | 'airport' | 'logistics_hub' | 'fluvial_port';
  kindLabel: string;
  location: LatLng;
  supportedModes: LabMode[];
  strategicRole: string;
}

export const RA2_HUBS: Ra2Hub[] = [
  {
    id: 'madrid_coslada',
    code: 'ES-MAD-DRY',
    name: 'Puerto Seco / ZAL Madrid-Coslada',
    city: 'Madrid',
    country: 'España',
    region: 'UE',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco y Hub Carretera/Rail',
    location: { lat: 40.4285, lng: -3.5418 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Nodo central ibérico con conexión directa ferroviaria hacia puertos y frontera francesa.',
  },
  {
    id: 'mad_airport',
    code: 'MAD',
    name: 'Aeropuerto Adolfo Suárez Madrid-Barajas (Centro Carga)',
    city: 'Madrid',
    country: 'España',
    region: 'UE',
    kind: 'airport',
    kindLabel: 'Aeropuerto Carga Farma',
    location: { lat: 40.4719, lng: -3.5626 },
    supportedModes: ['air', 'road'],
    strategicRole: 'Principal hub aéreo carga UE–LatAm con certificación IATA CEIV Pharma.',
  },
  {
    id: 'zaragoza_plaza',
    code: 'ES-ZAZ-PLZ',
    name: 'PLAZA Zaragoza Terminal Intermodal',
    city: 'Zaragoza',
    country: 'España',
    region: 'UE',
    kind: 'rail_terminal',
    kindLabel: 'Plataforma Logística Ferroviaria',
    location: { lat: 41.6353, lng: -0.9998 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Mayor plataforma logística del sur de Europa equidistante de Madrid, Barcelona y Bilbao.',
  },
  {
    id: 'valencia_port',
    code: 'ESVLC',
    name: 'Puerto de Valencia',
    city: 'Valencia',
    country: 'España',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Puerto Marítimo Deep-Sea',
    location: { lat: 39.4465, lng: -0.3125 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Primer puerto español en tráfico de contenedores y puerta natural de Madrid hacia el Mediterráneo.',
  },
  {
    id: 'barcelona_port',
    code: 'ESBCN',
    name: 'Puerto de Barcelona (ZAL / BEST)',
    city: 'Barcelona',
    country: 'España',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Puerto Marítimo & Ancho UIC',
    location: { lat: 41.3452, lng: 2.1558 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Único gran puerto español conectado con ancho europeo estándar UIC hacia Francia y Europa Central.',
  },
  {
    id: 'algeciras_port',
    code: 'ESALG',
    name: 'Puerto Bahía de Algeciras',
    city: 'Algeciras',
    country: 'España',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Hub Transbordo Estrecho Gibraltar',
    location: { lat: 36.1277, lng: -5.4366 },
    supportedModes: ['sea', 'road', 'rail'],
    strategicRole: 'Nodo clave de transbordo en el Estrecho de Gibraltar para rutas Asia-Europa y América-Mediterráneo.',
  },
  {
    id: 'irun_hendaye',
    code: 'ES-FR-IRU',
    name: 'Paso Fronterizo Irún / Hendaya (Cambio de Ancho)',
    city: 'Irún',
    country: 'España / Francia',
    region: 'UE',
    kind: 'rail_terminal',
    kindLabel: 'Frontera Atlántica TEN-T',
    location: { lat: 43.3531, lng: -1.7815 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Paso clave del Corredor Atlántico con cambio de ancho ibérico (1.668 mm) a estándar UIC (1.435 mm).',
  },
  {
    id: 'lyon_venissieux',
    code: 'FR-LYN-T',
    name: 'Terminal Multimodal Lyon-Vénissieux',
    city: 'Lyon',
    country: 'Francia',
    region: 'UE',
    kind: 'rail_terminal',
    kindLabel: 'Hub Carretera-Rail Francia',
    location: { lat: 45.7024, lng: 4.8632 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Corazón de distribución francesa y nudo del Corredor Mediterráneo TEN-T.',
  },
  {
    id: 'milan_segrate',
    code: 'IT-MIL-DRY',
    name: 'Puerto Seco / Terminal Intermodal Milán-Segrate',
    city: 'Milán',
    country: 'Italia',
    region: 'UE',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco Triángulo Industrial',
    location: { lat: 45.4852, lng: 9.2784 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Principal nodo intermodal del norte de Italia conectando puertos de Liguria con Europa Central.',
  },
  {
    id: 'verona_quadrante',
    code: 'IT-VRN-Q',
    name: 'Interporto Verona Quadrante Europa',
    city: 'Verona',
    country: 'Italia',
    region: 'UE',
    kind: 'logistics_hub',
    kindLabel: 'Terminal Intermodal Líder Europea',
    location: { lat: 45.4184, lng: 10.9321 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Reconocido como el mejor interporto de Europa en conectividad alpina y corredores brennero.',
  },
  {
    id: 'munich_freiham',
    code: 'DE-MUC-GVZ',
    name: 'Centro Logístico GVZ Múnich-Freiham',
    city: 'Múnich',
    country: 'Alemania',
    region: 'UE',
    kind: 'logistics_hub',
    kindLabel: 'Plataforma Logística Sur Alemania',
    location: { lat: 48.1351, lng: 11.4124 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Nodo estratégico de distribución sur-alemana y conexión con Austria y Europa del Este.',
  },
  {
    id: 'lodz_terminal',
    code: 'PL-LDZ-DRY',
    name: 'Terminal Intermodal Łódź (Puerto Seco Ruta de la Seda)',
    city: 'Łódź',
    country: 'Polonia',
    region: 'UE',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco Eurasia',
    location: { lat: 51.7592, lng: 19.456 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Principal terminal de trenes de carga directos desde China hacia la Unión Europea.',
  },
  {
    id: 'budapest_bilk',
    code: 'HU-BUD-BILK',
    name: 'Terminal Ferroviaria BILK Budapest',
    city: 'Budapest',
    country: 'Hungría',
    region: 'UE',
    kind: 'rail_terminal',
    kindLabel: 'Hub Logístico Europa Central',
    location: { lat: 47.4125, lng: 19.1248 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Mayor centro intermodal de Europa Central para tráficos este-oeste y balcánicos.',
  },
  {
    id: 'chicago_centerpoint',
    code: 'US-CHI-INT',
    name: 'CenterPoint Intermodal Center Chicago (Joliet)',
    city: 'Chicago',
    country: 'EE. UU.',
    region: 'América',
    kind: 'logistics_hub',
    kindLabel: 'Capital Ferroviaria de Norteamérica',
    location: { lat: 41.525, lng: -88.182 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'El mayor centro intermodal de transferencia de contenedores ferrocarril-carretera de EE. UU.',
  },
  {
    id: 'inland_empire_ca',
    code: 'US-LAX-IE',
    name: 'Inland Empire Logistics Hub (San Bernardino / Riverside)',
    city: 'Los Ángeles',
    country: 'EE. UU.',
    region: 'América',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco de los Puertos de LA/Long Beach',
    location: { lat: 34.1083, lng: -117.2898 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Inmenso conglomerado de almacenes y centros de distribución que abastece a todo el oeste americano.',
  },
  {
    id: 'monterrey_apodaca',
    code: 'MX-MTY-DRY',
    name: 'Interpuerto Monterrey / Apodaca Hub',
    city: 'Monterrey',
    country: 'México',
    region: 'América',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco Fronterizo MX-USA',
    location: { lat: 25.7781, lng: -100.1925 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Principal nodo de consolidación y manufactura para el comercio transfronterizo del T-MEC.',
  },
  {
    id: 'campinas_viracopos',
    code: 'BR-VCP-DRY',
    name: 'Viracopos / Campinas Dry Port & Cargo Terminal',
    city: 'Campinas',
    country: 'Brasil',
    region: 'América',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco y Carga Aérea Brasil',
    location: { lat: -23.0074, lng: -47.1345 },
    supportedModes: ['air', 'road', 'rail'],
    strategicRole: 'Corazón logístico del estado de São Paulo para importación industrial y distribución nacional.',
  },
  {
    id: 'xian_railway',
    code: 'CN-XIA-DRY',
    name: 'Xi\'an International Trade & Logistics Park',
    city: 'Xi\'an',
    country: 'China',
    region: 'Asia',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco Chino Tren Eurasia',
    location: { lat: 34.3416, lng: 109.0398 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Punto de partida neurálgico de los trenes de carga transcontinentales China-Europa (Chang\'an).',
  },
  {
    id: 'yiwu_railway',
    code: 'CN-YIW-DRY',
    name: 'Yiwu Railway Port (Global Commodity Hub)',
    city: 'Yiwu',
    country: 'China',
    region: 'Asia',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco de Mercancías Generales',
    location: { lat: 29.3156, lng: 120.0765 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Mayor mercado mayorista del mundo conectado por líneas ferroviarias directas hasta Madrid y Londres.',
  },
  {
    id: 'riyadh_dry_port',
    code: 'SA-RUH-DRY',
    name: 'Riyadh Dry Port (Conexión Dammam)',
    city: 'Riad',
    country: 'Arabia Saudí',
    region: 'MENA',
    kind: 'logistics_hub',
    kindLabel: 'Puerto Seco Capital Península Arábiga',
    location: { lat: 24.6321, lng: 46.7214 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Terminal interior conectada por ferrocarril directo con el puerto de contenedores de Dammam en el Golfo.',
  },
  {
    id: 'cairo_6th_october',
    code: 'EG-CAI-6TH',
    name: '6th of October Dry Port (El Cairo)',
    city: 'El Cairo',
    country: 'Egipto',
    region: 'MENA',
    kind: 'logistics_hub',
    kindLabel: 'Primer Puerto Seco de Egipto',
    location: { lat: 29.9624, lng: 30.9231 },
    supportedModes: ['road', 'rail'],
    strategicRole: 'Nodo logístico avanzado para descongestionar Alejandría y conectar el Valle del Nilo con el Mar Rojo.',
  },
  {
    id: 'rotterdam_maasvlakte',
    code: 'NLRTM',
    name: 'Puerto de Róterdam (Maasvlakte II)',
    city: 'Róterdam',
    country: 'Países Bajos',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Megapuerto + Hub Fluvial Rin',
    location: { lat: 51.9554, lng: 4.0205 },
    supportedModes: ['sea', 'fluvial', 'rail', 'road'],
    strategicRole: 'Mayor puerto de Europa; enlaza buques ULCV con barcazas por el Rin y trenes hacia Alemania.',
  },
  {
    id: 'antwerp_port',
    code: 'BEANR',
    name: 'Puerto de Amberes-Brujas',
    city: 'Amberes',
    country: 'Bélgica',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Megapuerto Químico y Contenedor',
    location: { lat: 51.2856, lng: 4.3248 },
    supportedModes: ['sea', 'fluvial', 'rail', 'road'],
    strategicRole: 'Líder europeo en industria química/ADR y carga general con fuerte red de barcazas.',
  },
  {
    id: 'hamburg_port',
    code: 'DEHAM',
    name: 'Puerto de Hamburgo (Waltershof)',
    city: 'Hamburgo',
    country: 'Alemania',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Puerto Ferroviario Norte Europa',
    location: { lat: 53.5262, lng: 9.9324 },
    supportedModes: ['sea', 'rail', 'road', 'fluvial'],
    strategicRole: 'Mayor puerto ferroviario de Europa y hub hacia Escandinavia, Báltico y Europa Central.',
  },
  {
    id: 'duisburg_duisport',
    code: 'DEDUI',
    name: 'Duisport — Terminal Fluvial y Rail de Duisburgo',
    city: 'Duisburgo',
    country: 'Alemania',
    region: 'UE',
    kind: 'fluvial_port',
    kindLabel: 'Mayor Puerto Interior del Mundo',
    location: { lat: 51.4488, lng: 6.7478 },
    supportedModes: ['fluvial', 'rail', 'road'],
    strategicRole: 'Trimodal Rin-Ruhr: conecta barcazas desde Róterdam con trenes bloque europeos y euroasiáticos.',
  },
  {
    id: 'basel_kleinhuningen',
    code: 'CHBSL',
    name: 'Puerto Fluvial de Basilea (Rin Alto)',
    city: 'Basilea',
    country: 'Suiza',
    region: 'UE',
    kind: 'fluvial_port',
    kindLabel: 'Puerto Fluvial Alpino',
    location: { lat: 47.5831, lng: 7.5892 },
    supportedModes: ['fluvial', 'rail', 'road'],
    strategicRole: 'Puerta fluvial y ferroviaria transalpina que alimenta la industria farmacéutica suiza.',
  },
  {
    id: 'frankfurt_cargo',
    code: 'FRA',
    name: 'Frankfurt CargoCity South',
    city: 'Fráncfort',
    country: 'Alemania',
    region: 'UE',
    kind: 'airport',
    kindLabel: 'Megahub Aéreo Europeo',
    location: { lat: 50.0264, lng: 8.5431 },
    supportedModes: ['air', 'road', 'rail'],
    strategicRole: 'Mayor hub de carga aérea de la UE, especializado en farma, maquinaria urgente y cargueros B777F.',
  },
  {
    id: 'genoa_port',
    code: 'ITGOA',
    name: 'Puerto de Génova (VTE)',
    city: 'Génova',
    country: 'Italia',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Puerto Industrial Norte Italia',
    location: { lat: 44.4142, lng: 8.8871 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Salida marítima natural del triángulo industrial Milán-Turín-Boloña y puerto SSS desde Barcelona.',
  },
  {
    id: 'piraeus_port',
    code: 'GRPIR',
    name: 'Puerto de El Pireo (Atenas)',
    city: 'Atenas',
    country: 'Grecia',
    region: 'UE',
    kind: 'port',
    kindLabel: 'Puerta Este Mediterráneo UE',
    location: { lat: 37.9422, lng: 23.6285 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Primer puerto tras cruzar el Canal de Suez entrando en el Mediterráneo oriental y los Balcanes.',
  },
  {
    id: 'istanbul_ambarli',
    code: 'TRIST',
    name: 'Puerto de Estambul (Ambarlı / Halkalı)',
    city: 'Estambul',
    country: 'Turquía',
    region: 'MENA',
    kind: 'port',
    kindLabel: 'Hub Bósforo Europa-Asia',
    location: { lat: 40.9682, lng: 28.6788 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Puerta euroasiática en el Estrecho del Bósforo con enlace ferroviario bajo el estrecho (Marmaray).',
  },
  {
    id: 'tanger_med',
    code: 'MAPTM',
    name: 'Puerto de Tánger-Med',
    city: 'Tánger',
    country: 'Marruecos',
    region: 'MENA',
    kind: 'port',
    kindLabel: 'Megahub Estrecho Gibraltar',
    location: { lat: 35.8913, lng: -5.5022 },
    supportedModes: ['sea', 'road'],
    strategicRole: 'Mayor puerto de África y alternativa de transbordo frente a desvíos por el Cabo de Buena Esperanza.',
  },
  {
    id: 'suez_port_said',
    code: 'EGPSD',
    name: 'Puerto Saíd / Canal de Suez (Entrada Norte)',
    city: 'Puerto Saíd',
    country: 'Egipto',
    region: 'MENA',
    kind: 'port',
    kindLabel: 'Paso Estratégico Canal de Suez',
    location: { lat: 31.2565, lng: 32.3019 },
    supportedModes: ['sea'],
    strategicRole: 'Chokepoint vital entre el Mar Rojo y el Mediterráneo (~12% del comercio mundial).',
  },
  {
    id: 'cape_town',
    code: 'ZACPT',
    name: 'Cabo de Buena Esperanza (Escala Cape Town)',
    city: 'Ciudad del Cabo',
    country: 'Sudáfrica',
    region: 'MENA',
    kind: 'port',
    kindLabel: 'Ruta Alternativa Sin Suez',
    location: { lat: -33.9032, lng: 18.4316 },
    supportedModes: ['sea'],
    strategicRole: 'Ruta de desvío marítimo (+10 a 14 días) cuando el Mar Rojo / Bab el-Mandeb sufre bloqueos o ataques.',
  },
  {
    id: 'shanghai_yangshan',
    code: 'CNSGH',
    name: 'Puerto de Shanghái (Yangshan)',
    city: 'Shanghái',
    country: 'China',
    region: 'Asia',
    kind: 'port',
    kindLabel: 'Puerto Nº1 Mundial en TEU',
    location: { lat: 30.6264, lng: 122.0649 },
    supportedModes: ['sea', 'air', 'rail', 'fluvial'],
    strategicRole: 'Mayor terminal automatizada de contenedores del planeta (>49 M TEU/año).',
  },
  {
    id: 'singapore_tuas',
    code: 'SGSIN',
    name: 'Puerto de Singapur (Estrecho de Malaca)',
    city: 'Singapur',
    country: 'Singapur',
    region: 'Asia',
    kind: 'port',
    kindLabel: 'Megahub Mundial Transbordo',
    location: { lat: 1.2644, lng: 103.822 },
    supportedModes: ['sea', 'air'],
    strategicRole: 'Nodo esencial del Estrecho de Malaca (~30% del tráfico marítimo mundial de mercancías).',
  },
  {
    id: 'panama_balboa',
    code: 'PABLB',
    name: 'Canal de Panamá (Balboa / Colón)',
    city: 'Ciudad de Panamá',
    country: 'Panamá',
    region: 'América',
    kind: 'port',
    kindLabel: 'Chokepoint Interoceánico',
    location: { lat: 8.9522, lng: -79.5665 },
    supportedModes: ['sea', 'rail'],
    strategicRole: 'Enlace Atlántico-Pacífico con esclusas Neo-Panamax sensibles a sequías en el Lago Gatún.',
  },
  {
    id: 'miami_hub',
    code: 'MIA',
    name: 'Miami International Cargo Hub',
    city: 'Miami',
    country: 'EE. UU.',
    region: 'América',
    kind: 'airport',
    kindLabel: 'Hub Aéreo Perecederos / Farma',
    location: { lat: 25.7959, lng: -80.287 },
    supportedModes: ['air', 'road', 'sea'],
    strategicRole: 'Puerta aérea de EE. UU. para perecederos, cadena de frío farmacéutica y distribución hacia Norteamérica.',
  },
  {
    id: 'newark_ny_port',
    code: 'USNYC',
    name: 'Puerto de Nueva York / Newark',
    city: 'Newark / NY',
    country: 'EE. UU.',
    region: 'América',
    kind: 'port',
    kindLabel: 'Principal Puerto Costa Este USA',
    location: { lat: 40.684, lng: -74.1497 },
    supportedModes: ['sea', 'rail', 'road'],
    strategicRole: 'Puerta marítima hacia el Noreste de EE. UU. y conexión ferroviaria directa al Medio Oeste (Chicago).',
  },
  {
    id: 'chicago_intermodal',
    code: 'USCHI',
    name: 'Chicago Global Intermodal Rail Yard',
    city: 'Chicago',
    country: 'EE. UU.',
    region: 'América',
    kind: 'rail_terminal',
    kindLabel: 'Mayor Hub Ferroviario Norteamérica',
    location: { lat: 41.8339, lng: -87.7321 },
    supportedModes: ['rail', 'road', 'air'],
    strategicRole: 'Corazón ferroviario de EE. UU. donde convergen las 6 grandes operadoras Class I.',
  },
];

export type Ra2IncotermCode =
  | 'EXW'
  | 'FCA'
  | 'CPT'
  | 'CIP'
  | 'DAP'
  | 'DPU'
  | 'DDP'
  | 'FAS'
  | 'FOB'
  | 'CFR'
  | 'CIF';

export const SEA_ONLY_INCOTERMS: Ra2IncotermCode[] = ['FAS', 'FOB', 'CFR', 'CIF'];

export interface Ra2IncotermOption {
  code: Ra2IncotermCode;
  suitedForModes: 'all' | 'sea_only';
}

export const RA2_INCOTERMS: Ra2IncotermOption[] = [
  { code: 'EXW', suitedForModes: 'all' },
  { code: 'FCA', suitedForModes: 'all' },
  { code: 'CPT', suitedForModes: 'all' },
  { code: 'CIP', suitedForModes: 'all' },
  { code: 'DAP', suitedForModes: 'all' },
  { code: 'DPU', suitedForModes: 'all' },
  { code: 'DDP', suitedForModes: 'all' },
  { code: 'FAS', suitedForModes: 'sea_only' },
  { code: 'FOB', suitedForModes: 'sea_only' },
  { code: 'CFR', suitedForModes: 'sea_only' },
  { code: 'CIF', suitedForModes: 'sea_only' },
];

export type IncotermParty = 'seller' | 'buyer';

export interface IncotermStageRow {
  stage: string;
  costBy: IncotermParty;
  riskBy: IncotermParty;
}

export interface IncotermBreakdown {
  code: Ra2IncotermCode;
  fullName: string;
  modeScope: 'Cualquier modo de transporte' | 'Solo marítimo / fluvial';
  riskTransferPoint: string;
  costTransferPoint: string;
  insuranceRule: string;
  keyNote: string;
  hasCostRiskSplit: boolean;
  stages: IncotermStageRow[];
}

function buildIncotermStages(
  pairs: Array<[IncotermParty, IncotermParty]>
): IncotermStageRow[] {
  const labels = [
    'Aduana de exportación',
    'Transporte interior en origen',
    'Carga / manipulación en origen',
    'Transporte principal internacional',
    'Aduana de importación y aranceles',
    'Entrega en punto de destino',
    'Descarga en destino final',
  ];
  return labels.map((stage, i) => ({
    stage,
    costBy: pairs[i][0],
    riskBy: pairs[i][1],
  }));
}

export const INCOTERM_BREAKDOWNS: Record<Ra2IncotermCode, IncotermBreakdown> = {
  EXW: {
    code: 'EXW',
    fullName: 'Ex Works (En Fábrica)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'Al poner la mercancía a disposición en fábrica/almacén del vendedor (sin cargar).',
    costTransferPoint: 'En fábrica de origen: el comprador asume toda la cadena desde la recogida.',
    insuranceRule: 'No obligatorio (el comprador asume todo el riesgo desde origen).',
    keyNote: 'En exportaciones fuera de la UE suele causar problemas porque obliga al comprador extranjero a despachar aduana de salida.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  FCA: {
    code: 'FCA',
    fullName: 'Free Carrier (Franco Porteador)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'Al entregar la mercancía al primer transportista designado por el comprador.',
    costTransferPoint: 'Hasta la entrega al porteador pactado (despacho de exportación incluido).',
    insuranceRule: 'No obligatorio (el comprador soporta el riesgo durante el transporte principal).',
    keyNote: 'Regla multimodal más recomendada para contenedores (FCL), grupaje (LCL/LTL) y carga aérea frente a EXW o FOB.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  CPT: {
    code: 'CPT',
    fullName: 'Carriage Paid To (Transporte Pagado Hasta)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'En origen, al entregar la carga al primer transportista.',
    costTransferPoint: 'En destino, el vendedor paga el flete principal hasta el lugar convenido.',
    insuranceRule: 'No obligatorio (el riesgo viaja por cuenta del comprador desde origen).',
    keyNote: 'Regla del Grupo C: coste y riesgo se separan en puntos distintos.',
    hasCostRiskSplit: true,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  CIP: {
    code: 'CIP',
    fullName: 'Carriage and Insurance Paid To (Transporte y Seguro Pagados Hasta)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'En origen, al entregar la carga al primer transportista.',
    costTransferPoint: 'En destino, el vendedor paga el flete principal y el seguro obligatorio hasta el punto pactado.',
    insuranceRule: 'Obligatorio por el vendedor con cobertura máxima (Cláusula ICC A · todo riesgo).',
    keyNote: 'En Incoterms 2020 exige cobertura ICC A (mayor protección que CIF), ideal para carga aérea o mercancía de alto valor.',
    hasCostRiskSplit: true,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  DAP: {
    code: 'DAP',
    fullName: 'Delivered at Place (Entregada en Lugar)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'En el punto de destino acordado, lista para ser descargada.',
    costTransferPoint: 'Hasta el lugar de destino convenido (antes de descarga y aduana de importación).',
    insuranceRule: 'No obligatorio (el vendedor soporta el riesgo durante todo el trayecto).',
    keyNote: 'Muy habitual en entregas puerta a puerta dentro de la UE o cuando el vendedor controla toda la cadena logística sin pagar aranceles locales.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
    ]),
  },
  DPU: {
    code: 'DPU',
    fullName: 'Delivered at Place Unloaded (Entregada en Lugar Descargada)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'En el lugar o terminal de destino, una vez descargada del medio de transporte.',
    costTransferPoint: 'Hasta la descarga efectiva en destino (sin incluir despacho de importación).',
    insuranceRule: 'No obligatorio (el vendedor asume el riesgo incluso durante la descarga).',
    keyNote: 'Es el único Incoterm 2020 en el que el vendedor asume expresamente el coste y el riesgo de la descarga en destino.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
      ['seller', 'seller'],
      ['seller', 'seller'],
    ]),
  },
  DDP: {
    code: 'DDP',
    fullName: 'Delivered Duty Paid (Entregada Derechos Pagados)',
    modeScope: 'Cualquier modo de transporte',
    riskTransferPoint: 'En el destino final convenido, lista para descargar y ya despachada de importación.',
    costTransferPoint: 'Máxima obligación del vendedor: incluye flete, aduana de importación, aranceles e impuestos.',
    insuranceRule: 'No obligatorio (el vendedor soporta todo el riesgo hasta destino).',
    keyNote: 'Exige que el vendedor pueda despachar aduana e impuestos en el país del comprador (riesgo fiscal si no está establecido allí).',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
    ]),
  },
  FAS: {
    code: 'FAS',
    fullName: 'Free Alongside Ship (Franco al Costado del Buque)',
    modeScope: 'Solo marítimo / fluvial',
    riskTransferPoint: 'En el muelle de origen, al colocar la mercancía al costado del buque.',
    costTransferPoint: 'Hasta situar la carga al costado del barco en el puerto de embarque.',
    insuranceRule: 'No obligatorio (riesgo del comprador desde el muelle antes de izar la carga).',
    keyNote: 'Uso casi exclusivo para graneles o carga sobredimensionada en muelle; poco práctico para contenedores cerrados.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  FOB: {
    code: 'FOB',
    fullName: 'Free On Board (Franco a Bordo)',
    modeScope: 'Solo marítimo / fluvial',
    riskTransferPoint: 'En origen, cuando la mercancía queda cargada a bordo del buque en el puerto de embarque.',
    costTransferPoint: 'Hasta la puesta a bordo del buque (incluye despacho de exportación y carga portuaria origen).',
    insuranceRule: 'No obligatorio (el riesgo pasa al comprador una vez estibada en el barco).',
    keyNote: 'Regla clásica en tráfico marítimo convencional; solo válida cuando existe transporte por mar o vía navegable.',
    hasCostRiskSplit: false,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  CFR: {
    code: 'CFR',
    fullName: 'Cost and Freight (Coste y Flete)',
    modeScope: 'Solo marítimo / fluvial',
    riskTransferPoint: 'En origen, a bordo del buque en el puerto de embarque (igual que FOB).',
    costTransferPoint: 'En destino, el vendedor contrata y paga el flete marítimo hasta el puerto de llegada.',
    insuranceRule: 'No obligatorio (el comprador debe asegurar si quiere cubrir la travesía marítima).',
    keyNote: 'Regla marítima del Grupo C: aunque el vendedor paga el barco hasta destino, el riesgo viaja por cuenta del comprador desde el puerto de salida.',
    hasCostRiskSplit: true,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
  CIF: {
    code: 'CIF',
    fullName: 'Cost, Insurance and Freight (Coste, Seguro y Flete)',
    modeScope: 'Solo marítimo / fluvial',
    riskTransferPoint: 'En origen, a bordo del buque en el puerto de embarque.',
    costTransferPoint: 'En destino, el vendedor paga el flete marítimo y el seguro hasta el puerto de llegada.',
    insuranceRule: 'Obligatorio por el vendedor con cobertura mínima (Cláusula ICC C) a favor del comprador.',
    keyNote: 'Igual que CFR pero obliga al vendedor a contratar seguro marítimo mínimo (ICC C); el riesgo durante el viaje sigue siendo del comprador.',
    hasCostRiskSplit: true,
    stages: buildIncotermStages([
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'seller'],
      ['seller', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
      ['buyer', 'buyer'],
    ]),
  },
};

export type LabLoadUnit =
  | 'FCL_20'
  | 'FCL_40'
  | 'LCL'
  | 'FTL'
  | 'LTL'
  | 'REEFER_40'
  | 'DRY_BULK'
  | 'LIQUID_BULK'
  | 'BREAKBULK'
  | 'RORO'
  | 'AIR_ULD';
export type OutsourcingModel = 'own_fleet' | '3pl_forwarder' | '4pl_control_tower';

export interface Ra2CarrierOption {
  id: string;
  name: string;
  mode: LabMode;
  specialty: string;
  reliabilityPct: number;
  costMultiplier: number;
}

export const RA2_CARRIERS: Ra2CarrierOption[] = [
  {
    id: 'carrier_road_dsv',
    name: 'DSV Road / Primafrío EuroLine',
    mode: 'road',
    specialty: 'FTL, LTL y cadena de frío ATP en corredores UE',
    reliabilityPct: 96,
    costMultiplier: 1.0,
  },
  {
    id: 'carrier_road_dhl_freight',
    name: 'DHL Freight EuroConnect',
    mode: 'road',
    specialty: 'Grupaje LTL y red cross-dock capilar en Europa',
    reliabilityPct: 95,
    costMultiplier: 1.04,
  },
  {
    id: 'carrier_rail_db',
    name: 'DB Cargo / Renfe Mercancías TEN-T',
    mode: 'rail',
    specialty: 'Trenes bloque intermodales y mercancía industrial/ADR',
    reliabilityPct: 92,
    costMultiplier: 0.96,
  },
  {
    id: 'carrier_rail_captrain',
    name: 'Captrain / VIIA Autopista Ferroviaria',
    mode: 'rail',
    specialty: 'Semirremolques y contenedores UIC España-Francia-Alemania',
    reliabilityPct: 93,
    costMultiplier: 1.02,
  },
  {
    id: 'carrier_sea_maersk',
    name: 'Maersk / Gemini Cooperation',
    mode: 'sea',
    specialty: 'FCL / Reefer en grandes rutas oceánicas y Short Sea',
    reliabilityPct: 91,
    costMultiplier: 1.0,
  },
  {
    id: 'carrier_sea_msc',
    name: 'MSC / Grimaldi Short Sea Lines',
    mode: 'sea',
    specialty: 'Rutas Mediterráneo (Autopistas del Mar) y Deep-Sea',
    reliabilityPct: 90,
    costMultiplier: 0.97,
  },
  {
    id: 'carrier_fluvial_contargo',
    name: 'Contargo / Rhenus Rhine Barge',
    mode: 'fluvial',
    specialty: 'Barcazas portacontenedores Rin (Róterdam–Duisburgo–Basilea)',
    reliabilityPct: 94,
    costMultiplier: 0.95,
  },
  {
    id: 'carrier_air_lufthansa',
    name: 'Lufthansa Cargo / Iberia Cargo GDP',
    mode: 'air',
    specialty: 'Carga farmacéutica controlada (CEIV Pharma) y ULD urgente',
    reliabilityPct: 98,
    costMultiplier: 1.06,
  },
  {
    id: 'carrier_air_dhl_express',
    name: 'DHL Aviation / Cargojet Freighter',
    mode: 'air',
    specialty: 'Cargueros dedicados para alta urgencia y DGR autorizada',
    reliabilityPct: 99,
    costMultiplier: 1.12,
  },
];

export interface Ra2KpiOption {
  id: string;
  name: string;
  formula: string;
  target: string;
  bestFor: string;
}

export const RA2_KPIS: Ra2KpiOption[] = [
  {
    id: 'otif',
    name: 'OTIF (On-Time In-Full)',
    formula: '(Entregas a tiempo y completas / Total envíos) × 100',
    target: '≥ 96,0%',
    bestFor: 'Cadena de frío, just-in-time industrial y urgencia aérea',
  },
  {
    id: 'damage_rate',
    name: 'Tasa de Siniestralidad y Rotura',
    formula: '(Unidades dañadas o con rotura térmica / Total) × 100',
    target: '< 0,3%',
    bestFor: 'Mercancía frágil, farmacéutica y ADR/IMDG',
  },
  {
    id: 'cost_per_tonne_km',
    name: 'Coste Total por Tonelada-Km',
    formula: 'Coste Puerta a Puerta (€) / (Toneladas × Km)',
    target: 'Minimizar según presupuesto',
    bestFor: 'Rutas oceánicas, ferrocarril y consolidación FCL/FTL',
  },
  {
    id: 'co2_intensity',
    name: 'Intensidad de Carbono (GLEC / ISO 14083)',
    formula: 'kg CO₂e emitidos / (Toneladas × Km)',
    target: '< 35 g CO₂ / t·km',
    bestFor: 'Estrategias de descarbonización rail + marítimo/fluvial',
  },
  {
    id: 'dwell_compliance',
    name: 'Tiempo Medio de Escala y Despacho (Dwell Time)',
    formula: 'Horas paradas en puertos/terminales/aduanas',
    target: '< 24 h en nodo intermodal',
    bestFor: 'Operaciones con transbordo multimodal y cambio de ancho',
  },
];

export interface Ra2GreenPolicyOption {
  id: string;
  label: string;
  co2ReductionPct: number;
  costPremiumPct: number;
  summary: string;
}

export const RA2_GREEN_POLICIES: Ra2GreenPolicyOption[] = [
  {
    id: 'standard',
    label: 'Sin política verde adicional (Estándar)',
    co2ReductionPct: 0,
    costPremiumPct: 0,
    summary: 'Operación estándar sin cambio modal ni combustibles sostenibles.',
  },
  {
    id: 'modal_shift',
    label: 'Cambio Modal Rail / Short Sea / Fluvial (Marco UE)',
    co2ReductionPct: 18,
    costPremiumPct: 0,
    summary: 'Prioriza tren eléctrico TEN-T, autopista del mar o barcaza fluvial frente a carretera pura.',
  },
  {
    id: 'saf_biofuel',
    label: 'Book & Claim Biofuel / SAF / HVO100',
    co2ReductionPct: 35,
    costPremiumPct: 6,
    summary: 'Sustitución certificada por biocombustible marino, HVO100 en camión o SAF aéreo.',
  },
  {
    id: 'consolidation_eco',
    label: 'Consolidación Máxima + Conducción Eficiente ISO 14083',
    co2ReductionPct: 12,
    costPremiumPct: -3,
    summary: 'Optimiza el factor de ocupación (load factor) reduciendo viajes vacíos y coste unitario.',
  },
];

export interface Ra2CrisisScenario {
  id: 'red_sea_crisis' | 'panama_drought' | 'eu_border_strike' | 'rhine_low_water' | 'fuel_baf_spike';
  title: string;
  shortLabel: string;
  impactSummary: string;
  affectedRegion: string;
}

export const RA2_CRISIS_SCENARIOS: Ra2CrisisScenario[] = [
  {
    id: 'red_sea_crisis',
    title: 'Crisis en el Mar Rojo (Bab el-Mandeb)',
    shortLabel: 'Mar Rojo / Suez',
    impactSummary:
      'Los buques portacontenedores evitan Suez y rodean África por Buena Esperanza (+11 días y +1.350 € si cruzas Suez).',
    affectedRegion: 'Asia / Índico ↔ Europa / Mediterráneo',
  },
  {
    id: 'panama_drought',
    title: 'Sequía y Restricción de Calado en Panamá',
    shortLabel: 'Sequía Panamá',
    impactSummary:
      'Reducción de tránsitos diarios en Lago Gatún; demoras de 5 días y recargo de agua dulce (+650 €) si cruzas Panamá.',
    affectedRegion: 'Pacífico ↔ Atlántico / Costa Este América',
  },
  {
    id: 'eu_border_strike',
    title: 'Colapso en Fronteras Viarias / Paso Pirineos-Alpes',
    shortLabel: 'Bloqueo Carretera UE',
    impactSummary:
      'Retenciones en autopistas transfronterizas (+28 h de espera en camión). Favorece autopista ferroviaria o Short Sea.',
    affectedRegion: 'Corredores terrestres UE',
  },
  {
    id: 'rhine_low_water',
    title: 'Estiaje (Bajo Caudal) en el Río Rin',
    shortLabel: 'Bajo caudal Rin',
    impactSummary:
      'Descenso del nivel navegable en el eje del Rin: las barcazas fluviales reducen carga y suman +36 h y +420 € de recargo.',
    affectedRegion: 'Eje Róterdam / Amberes – Duisburgo – Basilea',
  },
  {
    id: 'fuel_baf_spike',
    title: 'Alza Severa del Combustible (BAF +22%)',
    shortLabel: 'Subida BAF / Energía',
    impactSummary:
      'Incremento fuerte del recargo de combustible en carretera y carga aérea.',
    affectedRegion: 'Global',
  },
];

function isPacificAmericasHub(h: Ra2Hub): boolean {
  if (h.region !== 'América') return false;
  if (h.location.lng <= -98.5) return true;
  if (
    h.location.lng < -74 &&
    /panam|costa rica|ecuador|per[uú]|chile|tijuana|guadalajara/i.test(`${h.country} ${h.city}`)
  ) {
    return true;
  }
  return false;
}

function isRedSeaWestHub(h: Ra2Hub): boolean {
  if (h.region === 'UE') return true;
  return h.region === 'MENA' && h.location.lng >= -12 && h.location.lng <= 36 && h.location.lat >= 28;
}

function isRedSeaEastHub(h: Ra2Hub): boolean {
  if (h.region === 'Asia') return true;
  return h.region === 'MENA' && h.location.lng > 33 && h.location.lat < 32;
}

function isRhineCorridorCountry(country: string): boolean {
  return /alemania|germany|pa[ií]ses bajos|netherlands|b[eé]lgica|belgium|suiza|switzerland|luxemburgo|luxembourg|francia|france/i.test(
    country
  );
}

/**
 * Returns ONLY the disruptions that physically belong to the corridor between origin and destination.
 * Never shows e.g. Panama Drought on a Europe-only or Asia-Europe route, nor Suez on a Transatlantic route.
 */
export function getRelevantCrisesForCorridor(
  origin?: Ra2Hub,
  destination?: Ra2Hub
): Ra2CrisisScenario[] {
  if (!origin || !destination) return [];
  const relevantIds = new Set<Ra2CrisisScenario['id']>();

  // 1. Red Sea / Suez: Europe or Med MENA <-> Asia / Indian Ocean / East Africa / Gulf
  if (
    (isRedSeaWestHub(origin) && isRedSeaEastHub(destination)) ||
    (isRedSeaEastHub(origin) && isRedSeaWestHub(destination))
  ) {
    relevantIds.add('red_sea_crisis');
  }

  // 2. Panama Canal: Pacific Americas <-> Atlantic Americas/EU/MENA, or East Asia/Oceania <-> Atlantic Americas
  const origPacAm = isPacificAmericasHub(origin);
  const destPacAm = isPacificAmericasHub(destination);
  const origAtlAm = origin.region === 'América' && !origPacAm;
  const destAtlAm = destination.region === 'América' && !destPacAm;
  const origEastAsia = origin.region === 'Asia' && origin.location.lng >= 98;
  const destEastAsia = destination.region === 'Asia' && destination.location.lng >= 98;

  if (
    (origPacAm && (destAtlAm || destination.region === 'UE' || destination.region === 'MENA')) ||
    (destPacAm && (origAtlAm || origin.region === 'UE' || origin.region === 'MENA')) ||
    (origEastAsia && destAtlAm) ||
    (destEastAsia && origAtlAm)
  ) {
    relevantIds.add('panama_drought');
  }

  // 3. EU Cross-border road strike: both in UE, different countries, connected overland/Channel, >= 380 km
  const dist = haversineKm(origin.location, destination.location);
  if (
    origin.region === 'UE' &&
    destination.region === 'UE' &&
    origin.country !== destination.country &&
    dist >= 380
  ) {
    const landA = getRoadLandmass(origin);
    const landB = getRoadLandmass(destination);
    if (
      (landA === 'eurasia' && landB === 'eurasia') ||
      ((landA === 'great_britain' && landB === 'eurasia') ||
        (landB === 'great_britain' && landA === 'eurasia'))
    ) {
      relevantIds.add('eu_border_strike');
    }
  }

  // 4. Rhine low-water: at least one hub in Rhine countries (NL/BE/DE/CH/FR) & both in UE, >= 280 km
  if (
    origin.region === 'UE' &&
    destination.region === 'UE' &&
    dist >= 280 &&
    (isRhineCorridorCountry(origin.country) || isRhineCorridorCountry(destination.country)) &&
    (/pa[ií]ses bajos|netherlands|b[eé]lgica|belgium|alemania|germany|suiza|switzerland/i.test(
      `${origin.country} ${destination.country}`
    ))
  ) {
    relevantIds.add('rhine_low_water');
  }

  return RA2_CRISIS_SCENARIOS.filter((c) => relevantIds.has(c.id));
}

export interface Ra2LegInput {
  id: string;
  fromHubId: string;
  toHubId: string;
  mode: LabMode;
  carrierId: string;
  realDistanceKm?: number;
  realDurationHours?: number;
  frequencyLabel?: string;
  frequencyWaitHours?: number;
  serviceLabel?: string;
  pathCoordinates?: LatLng[];
}

export interface Ra2Mission {
  id: string;
  code: string;
  title: string;
  client: string;
  difficulty: 'Básico' | 'Intermedio' | 'Avanzado';
  originHubId: string;
  destinationHubId: string;
  cargoType: CargoType;
  cargoLabel: string;
  weightKg: number;
  volumeM3: number;
  maxBudgetEur: number;
  maxDays: number;
  briefing: string;
  keyChallenge: string;
  recommendedIncoterms: Array<Ra2IncotermOption['code']>;
  recommendedLoadUnits: LabLoadUnit[];
  recommendedOutsourcing: OutsourcingModel[];
  idealTemplates: Array<{
    label: string;
    description: string;
    legs: Array<{ fromHubId: string; toHubId: string; mode: LabMode; carrierId: string }>;
  }>;
  defaultCrisisIds?: Ra2CrisisScenario['id'][];
  isProcedural?: boolean;
}

export const RA2_MISSIONS: Ra2Mission[] = [
  {
    id: 'mission_eu_cold_chain',
    code: 'M-01 · UE REEFER',
    title: 'Cadena de Frío Hortofrutícola Valencia → Duisburgo',
    client: 'AgroLevante Export S.A.',
    difficulty: 'Básico',
    originHubId: 'valencia_port',
    destinationHubId: 'duisburg_duisport',
    cargoType: 'refrigerated',
    cargoLabel: '18.500 kg · 54 m³ — Cítricos y Aguacate Fresco (+4 °C)',
    weightKg: 18500,
    volumeM3: 54,
    maxBudgetEur: 5200,
    maxDays: 6,
    briefing:
      'Debes transportar 24 palés refrigerados (+4 °C) desde Valencia hasta la plataforma de distribución del Ruhr (Duisburgo) antes de 6 días sin romper la cadena térmica y ajustando el coste.',
    keyChallenge:
      'Evaluar si ir 100% en camión frigorífico FTL o combinar autopista ferroviaria/Short Sea hasta Róterdam + barcaza fluvial o tren hacia Duisburgo.',
    recommendedIncoterms: ['DAP', 'FCA', 'DDP'],
    recommendedLoadUnits: ['FTL', 'REEFER_40', 'FCL_40'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [
      {
        label: 'Plantilla A: Carretera Directa FTL ATP (Rápida)',
        description: 'Tráiler frigorífico directo Valencia → Lyon → Duisburgo con tiempos de descanso 561/2006.',
        legs: [
          { fromHubId: 'valencia_port', toHubId: 'lyon_venissieux', mode: 'road', carrierId: 'carrier_road_dsv' },
          { fromHubId: 'lyon_venissieux', toHubId: 'duisburg_duisport', mode: 'road', carrierId: 'carrier_road_dsv' },
        ],
      },
      {
        label: 'Plantilla B: Intermodal Rail + Fluvial por el Rin',
        description: 'Camión hasta Barcelona + Tren UIC a Lyon/Basilea + Barcaza fluvial por el Rin hasta Duisburgo.',
        legs: [
          { fromHubId: 'valencia_port', toHubId: 'barcelona_port', mode: 'road', carrierId: 'carrier_road_dsv' },
          { fromHubId: 'barcelona_port', toHubId: 'lyon_venissieux', mode: 'rail', carrierId: 'carrier_rail_captrain' },
          { fromHubId: 'lyon_venissieux', toHubId: 'basel_kleinhuningen', mode: 'rail', carrierId: 'carrier_rail_db' },
          { fromHubId: 'basel_kleinhuningen', toHubId: 'duisburg_duisport', mode: 'fluvial', carrierId: 'carrier_fluvial_contargo' },
        ],
      },
    ],
  },
  {
    id: 'mission_red_sea_asia_eu',
    code: 'M-02 · SUEZ / CABO',
    title: 'Electrónica de Consumo Shanghái → Róterdam bajo Crisis Mar Rojo',
    client: 'EuroTech Retail GmbH',
    difficulty: 'Avanzado',
    originHubId: 'shanghai_yangshan',
    destinationHubId: 'rotterdam_maasvlakte',
    cargoType: 'high_value',
    cargoLabel: '22.000 kg · 64 m³ — Componentes Electrónicos',
    weightKg: 22000,
    volumeM3: 64,
    maxBudgetEur: 7400,
    maxDays: 45,
    briefing:
      'Debes importar un contenedor completo desde Shanghái hasta Róterdam. Activa la crisis del Mar Rojo para comprobar el impacto real en tiempo, primas de seguro y recargos frente a la ruta por el Cabo de Buena Esperanza.',
    keyChallenge:
      'Decidir la ruta marítima segura (Singapur → Buena Esperanza → Tánger/Algeciras → Róterdam vs Canal de Suez), el Incoterm óptimo (FOB/FCA vs EXW) y los KPIs de fiabilidad.',
    recommendedIncoterms: ['FOB', 'FCA', 'CIF'],
    recommendedLoadUnits: ['FCL_40', 'FCL_20'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    defaultCrisisIds: ['red_sea_crisis'],
    idealTemplates: [
      {
        label: 'Plantilla A: Desvío Seguro Cabo de Buena Esperanza',
        description: 'Shanghái → Singapur → Ciudad del Cabo → Tánger-Med → Róterdam evitando zona de conflicto.',
        legs: [
          { fromHubId: 'shanghai_yangshan', toHubId: 'singapore_tuas', mode: 'sea', carrierId: 'carrier_sea_maersk' },
          { fromHubId: 'singapore_tuas', toHubId: 'cape_town', mode: 'sea', carrierId: 'carrier_sea_maersk' },
          { fromHubId: 'cape_town', toHubId: 'tanger_med', mode: 'sea', carrierId: 'carrier_sea_maersk' },
          { fromHubId: 'tanger_med', toHubId: 'rotterdam_maasvlakte', mode: 'sea', carrierId: 'carrier_sea_msc' },
        ],
      },
      {
        label: 'Plantilla B: Ruta Directa vía Canal de Suez (Riesgo Alto)',
        description: 'Menor distancia por Malaca y Suez, pero expuesta al bloqueo/recargos si la crisis del Mar Rojo está activa.',
        legs: [
          { fromHubId: 'shanghai_yangshan', toHubId: 'singapore_tuas', mode: 'sea', carrierId: 'carrier_sea_msc' },
          { fromHubId: 'singapore_tuas', toHubId: 'suez_port_said', mode: 'sea', carrierId: 'carrier_sea_msc' },
          { fromHubId: 'suez_port_said', toHubId: 'rotterdam_maasvlakte', mode: 'sea', carrierId: 'carrier_sea_msc' },
        ],
      },
    ],
  },
  {
    id: 'mission_pharma_air',
    code: 'M-03 · FARMA GDP',
    title: 'Biológicos Termosensibles Madrid → Miami (Urgencia 48h)',
    client: 'BioIberia Pharma Lab',
    difficulty: 'Intermedio',
    originHubId: 'mad_airport',
    destinationHubId: 'miami_hub',
    cargoType: 'refrigerated',
    cargoLabel: '1.450 kg · 6,5 m³ — Vacunas y Reactivos +2/+8 °C (Urgencia alta)',
    weightKg: 1450,
    volumeM3: 6.5,
    maxBudgetEur: 12500,
    maxDays: 3,
    briefing:
      'Lote farmacéutico crítico de alto valor que debe entregarse en Miami en menos de 72 horas con trazabilidad térmica continua (GDP / CEIV Pharma).',
    keyChallenge:
      'Justificar la elección del modo aéreo frente al marítimo por plazo y riesgo de caducidad, seleccionar carga ULD adecuada y elegir KPIs de siniestralidad térmica y OTIF.',
    recommendedIncoterms: ['FCA', 'DAP', 'DDP'],
    recommendedLoadUnits: ['AIR_ULD'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [
      {
        label: 'Plantilla A: Puente Aéreo Directo MAD → MIA (CEIV Pharma)',
        description: 'Vuelo directo de carga controlada Madrid-Barajas → Miami Cargo Hub (~10h vuelo + despacho GDP).',
        legs: [
          { fromHubId: 'mad_airport', toHubId: 'miami_hub', mode: 'air', carrierId: 'carrier_air_lufthansa' },
        ],
      },
      {
        label: 'Plantilla B: Hub Fráncfort Carguero + Transatlántico',
        description: 'Feeder aéreo/camión a Frankfurt CargoCity + carguero dedicado B777F a Miami.',
        legs: [
          { fromHubId: 'mad_airport', toHubId: 'frankfurt_cargo', mode: 'air', carrierId: 'carrier_air_lufthansa' },
          { fromHubId: 'frankfurt_cargo', toHubId: 'miami_hub', mode: 'air', carrierId: 'carrier_air_dhl_express' },
        ],
      },
    ],
  },
  {
    id: 'mission_ten_t_auto',
    code: 'M-04 · FERROCARRIL UE',
    title: 'Autopartes Industriales Zaragoza → Hamburgo (Corredor Rail)',
    client: 'IberAuto Componentes S.L.',
    difficulty: 'Intermedio',
    originHubId: 'zaragoza_plaza',
    destinationHubId: 'hamburg_port',
    cargoType: 'heavy_bulk',
    cargoLabel: '24.000 kg · 48 m³ — Troqueles y Bastidores Metálicos',
    weightKg: 24000,
    volumeM3: 48,
    maxBudgetEur: 4400,
    maxDays: 7,
    briefing:
      'La planta alemana exige cumplir entrega semanal en Hamburgo con presupuesto ajustado, superando el cambio de ancho ferroviario en la frontera.',
    keyChallenge:
      'Gestionar el cambio de ancho de vía (Irún o Barcelona) y comparar el ahorro en costes del tren frente al camión.',
    recommendedIncoterms: ['FCA', 'DAP'],
    recommendedLoadUnits: ['FCL_40', 'FCL_20'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [
      {
        label: 'Plantilla A: Corredor Ferroviario UIC vía Barcelona',
        description: 'Zaragoza → Puerto de Barcelona (UIC) → Lyon → Duisburgo → Hamburgo íntegramente intermodal.',
        legs: [
          { fromHubId: 'zaragoza_plaza', toHubId: 'barcelona_port', mode: 'rail', carrierId: 'carrier_rail_db' },
          { fromHubId: 'barcelona_port', toHubId: 'lyon_venissieux', mode: 'rail', carrierId: 'carrier_rail_captrain' },
          { fromHubId: 'lyon_venissieux', toHubId: 'duisburg_duisport', mode: 'rail', carrierId: 'carrier_rail_db' },
          { fromHubId: 'duisburg_duisport', toHubId: 'hamburg_port', mode: 'rail', carrierId: 'carrier_rail_db' },
        ],
      },
      {
        label: 'Plantilla B: Todo Carretera (Coste Elevado)',
        description: 'Camión completo directo vía Irún y Lyon; mayor coste operativo y tiempos de descanso en ruta.',
        legs: [
          { fromHubId: 'zaragoza_plaza', toHubId: 'irun_hendaye', mode: 'road', carrierId: 'carrier_road_dsv' },
          { fromHubId: 'irun_hendaye', toHubId: 'duisburg_duisport', mode: 'road', carrierId: 'carrier_road_dsv' },
          { fromHubId: 'duisburg_duisport', toHubId: 'hamburg_port', mode: 'road', carrierId: 'carrier_road_dsv' },
        ],
      },
    ],
  },
  {
    id: 'mission_adr_lithium',
    code: 'M-05 · ADR / IMDG',
    title: 'Baterías de Litio Clase 9 (ADR/IMDG) Hamburgo → Estambul',
    client: 'VoltGrid Mobility Europe',
    difficulty: 'Avanzado',
    originHubId: 'hamburg_port',
    destinationHubId: 'istanbul_ambarli',
    cargoType: 'hazmat',
    cargoLabel: '16.000 kg · 36 m³ — Baterías Li-Ion UN3480 (Mercancía Peligrosa Clase 9)',
    weightKg: 16000,
    volumeM3: 36,
    maxBudgetEur: 6200,
    maxDays: 14,
    briefing:
      'Operación de mercancía peligrosa (UN3480). Debes elegir un itinerario seguro y conforme a normativa ADR/IMDG/RID evitando restricciones aéreas severas de baterías de litio.',
    keyChallenge:
      'Detectar que el modo aéreo está fuertemente restringido para baterías UN3480 de gran tonelaje y optar por Short Sea Shipping / Multimodal ferrocarril + marítimo.',
    recommendedIncoterms: ['FCA', 'CIF', 'DAP'],
    recommendedLoadUnits: ['FCL_20', 'FCL_40'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [
      {
        label: 'Plantilla A: Rail hasta Génova + Short Sea al Bósforo',
        description: 'Hamburgo → Basilea → Génova en ferrocarril RID + buque IMDG hacia El Pireo/Estambul.',
        legs: [
          { fromHubId: 'hamburg_port', toHubId: 'basel_kleinhuningen', mode: 'rail', carrierId: 'carrier_rail_db' },
          { fromHubId: 'basel_kleinhuningen', toHubId: 'genoa_port', mode: 'rail', carrierId: 'carrier_rail_db' },
          { fromHubId: 'genoa_port', toHubId: 'istanbul_ambarli', mode: 'sea', carrierId: 'carrier_sea_msc' },
        ],
      },
      {
        label: 'Plantilla B: Marítimo Directo Atlántico-Mediterráneo',
        description: 'Hamburgo → Algeciras → Estambul en contenedor completo FCL bajo código IMDG.',
        legs: [
          { fromHubId: 'hamburg_port', toHubId: 'algeciras_port', mode: 'sea', carrierId: 'carrier_sea_maersk' },
          { fromHubId: 'algeciras_port', toHubId: 'istanbul_ambarli', mode: 'sea', carrierId: 'carrier_sea_msc' },
        ],
      },
    ],
  },
  {
    id: 'mission_transatlantic_rail',
    code: 'M-06 · INTERMODAL USA',
    title: 'Maquinaria Cerámica Valencia → Chicago (Marítimo + Rail Class I)',
    client: 'Castellón Ceramics Machinery',
    difficulty: 'Intermedio',
    originHubId: 'valencia_port',
    destinationHubId: 'chicago_intermodal',
    cargoType: 'heavy_bulk',
    cargoLabel: '21.000 kg · 58 m³ — Prensas y Hornos Industriales',
    weightKg: 21000,
    volumeM3: 58,
    maxBudgetEur: 6800,
    maxDays: 24,
    briefing:
      'Exportación trasatlántica hacia el interior industrial de EE. UU. (Chicago). Combina transporte marítimo desde el Mediterráneo con conexión ferroviaria interior desde la Costa Este.',
    keyChallenge:
      'Seleccionar puerto de entrada en EE. UU. (Newark/NY), coordinar el transbordo puerto-ferrocarril hasta Chicago sin recurrir a un acarreo por camión de 1.300 km mucho más caro.',
    recommendedIncoterms: ['DAP', 'DDP', 'CIF'],
    recommendedLoadUnits: ['FCL_40'],
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [
      {
        label: 'Plantilla A: Marítimo Transatlántico + Rail Newark–Chicago',
        description: 'Valencia → Algeciras → Newark (Marítimo) + Tren intermodal Class I hasta Chicago.',
        legs: [
          { fromHubId: 'valencia_port', toHubId: 'algeciras_port', mode: 'sea', carrierId: 'carrier_sea_msc' },
          { fromHubId: 'algeciras_port', toHubId: 'newark_ny_port', mode: 'sea', carrierId: 'carrier_sea_maersk' },
          { fromHubId: 'newark_ny_port', toHubId: 'chicago_intermodal', mode: 'rail', carrierId: 'carrier_rail_db' },
        ],
      },
    ],
  },
];

export function generateRandomRa2Mission(): Ra2Mission {
  const scenarios: Array<() => Ra2Mission> = [
    () => ({
      id: `exam_eu_${Date.now()}`,
      code: 'EXAMEN · ALEATORIO UE',
      title: 'Exportación Agroalimentaria Madrid → Róterdam',
      client: 'Ibérica Gourmet Distribution',
      difficulty: 'Intermedio',
      originHubId: 'madrid_coslada',
      destinationHubId: 'rotterdam_maasvlakte',
      cargoType: 'refrigerated',
      cargoLabel: '16.000 kg Aceite, Embutidos y Refrigerados',
      weightKg: 16000,
      volumeM3: 42,
      maxBudgetEur: 4600,
      maxDays: 6,
      briefing:
        'Caso de evaluación aleatoria: entrega en Róterdam cumpliendo normativa de tiempos de conducción UE y optimizando costes y plazos.',
      keyChallenge: 'Equilibrar plazo de entrega en carretera vs intermodal ferrocarril/marítimo.',
      recommendedIncoterms: ['DAP', 'FCA', 'DDP'],
      recommendedLoadUnits: ['FTL', 'REEFER_40', 'FCL_40'],
      recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
      idealTemplates: [
        {
          label: 'Plantilla Sugerida: Rail + Marítimo Short Sea o Carretera',
          description: 'Madrid → Valencia (Tren) + Valencia → Róterdam (Short Sea).',
          legs: [
            { fromHubId: 'madrid_coslada', toHubId: 'valencia_port', mode: 'rail', carrierId: 'carrier_rail_db' },
            { fromHubId: 'valencia_port', toHubId: 'rotterdam_maasvlakte', mode: 'sea', carrierId: 'carrier_sea_msc' },
          ],
        },
      ],
      isProcedural: true,
    }),
    () => ({
      id: `exam_river_${Date.now()}`,
      code: 'EXAMEN · FLUVIAL RIN',
      title: 'Suministro Químico Amberes → Basilea vía Rin',
      client: 'Helvetia Pharma Chemicals',
      difficulty: 'Avanzado',
      originHubId: 'antwerp_port',
      destinationHubId: 'basel_kleinhuningen',
      cargoType: 'hazmat',
      cargoLabel: '19.500 kg Precursores Químicos ADR/ADN',
      weightKg: 19500,
      volumeM3: 32,
      maxBudgetEur: 3200,
      maxDays: 7,
      briefing:
        'Caso de evaluación aleatoria: envío de carga química controlada desde el puerto de Amberes hasta Basilea aprovechando la red fluvial europea.',
      keyChallenge: 'Explotar la vía fluvial del Rin (Róterdam/Duisburgo → Basilea) o el ferrocarril alpino con bajo riesgo y coste contenido.',
      recommendedIncoterms: ['DAP', 'FCA', 'CIF'],
      recommendedLoadUnits: ['FCL_20', 'FCL_40'],
      recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
      idealTemplates: [
        {
          label: 'Plantilla Sugerida: Barcaza Fluvial Rin Integral',
          description: 'Amberes → Duisburgo → Basilea en barcaza portacontenedores.',
          legs: [
            { fromHubId: 'antwerp_port', toHubId: 'duisburg_duisport', mode: 'fluvial', carrierId: 'carrier_fluvial_contargo' },
            { fromHubId: 'duisburg_duisport', toHubId: 'basel_kleinhuningen', mode: 'fluvial', carrierId: 'carrier_fluvial_contargo' },
          ],
        },
      ],
      isProcedural: true,
    }),
    () => ({
      id: `exam_asia_${Date.now()}`,
      code: 'EXAMEN · EUROASIA',
      title: 'Equipamiento Médico Singapur → Fráncfort',
      client: 'MedTech Central Europe',
      difficulty: 'Avanzado',
      originHubId: 'singapore_tuas',
      destinationHubId: 'frankfurt_cargo',
      cargoType: 'high_value',
      cargoLabel: '2.200 kg Escáneres Diagnósticos Urgentes',
      weightKg: 2200,
      volumeM3: 11,
      maxBudgetEur: 16500,
      maxDays: 5,
      briefing:
        'Caso de evaluación aleatoria: equipo hospitalario de alto valor con penalización por retraso superior a 5 días.',
      keyChallenge: 'Seleccionar el puente aéreo adecuado, Incoterm compatible y KPI de puntualidad OTIF.',
      recommendedIncoterms: ['FCA', 'DAP', 'DDP'],
      recommendedLoadUnits: ['AIR_ULD'],
      recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
      idealTemplates: [
        {
          label: 'Plantilla Sugerida: Carga Aérea Directa Singapur → Fráncfort',
          description: 'Vuelo carguero directo SIN → FRA con prioridad ULD.',
          legs: [
            { fromHubId: 'singapore_tuas', toHubId: 'frankfurt_cargo', mode: 'air', carrierId: 'carrier_air_lufthansa' },
          ],
        },
      ],
      isProcedural: true,
    }),
  ];
  const pick = scenarios[Math.floor(Math.random() * scenarios.length)];
  return pick();
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(s1), Math.sqrt(1 - s1)));
}

export interface FluvialRiverSystem {
  id: string;
  name: string;
  frequencyLabel: string;
  waitHours: number;
  hubs: Ra2Hub[];
  matchRegex: RegExp;
  codes: string[];
}

export const FLUVIAL_RIVER_SYSTEMS: FluvialRiverSystem[] = [
  {
    id: 'rhine',
    name: 'Eje Fluvial del Rin – Mosa – Escalda',
    frequencyLabel: '~5–7 barcazas/sem',
    waitHours: 14,
    codes: ['NLRTM', 'BEANR', 'DEDUI', 'CHBSL', 'FRSXB', 'DEMHG', 'DECGN'],
    matchRegex: /rotterdam|róterdam|amberes|antwerp|duisburg|duisburgo|basel|basilea|estrasburgo|strasbourg|mannheim|colonia|cologne/i,
    hubs: [
      {
        id: 'strasbourg_fluvial',
        code: 'FRSXB',
        name: 'Puerto Fluvial de Estrasburgo (Rin)',
        city: 'Estrasburgo',
        country: 'Francia',
        region: 'UE',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Rin',
        location: { lat: 48.5672, lng: 7.7918 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Segundo puerto fluvial de Francia conectado al Rin y a la red ferroviaria centroeuropea.',
      },
    ],
  },
  {
    id: 'elbe',
    name: 'Eje Fluvial del Elba',
    frequencyLabel: '~3–5 barcazas/sem',
    waitHours: 18,
    codes: ['DEHAM', 'DEMAG'],
    matchRegex: /hamburg|hamburgo|magdeburg/i,
    hubs: [],
  },
  {
    id: 'danube',
    name: 'Eje Fluvial del Danubio',
    frequencyLabel: '~2–4 convoyes/sem',
    waitHours: 24,
    codes: ['ATVIE', 'HUBUD', 'ROCND', 'RSBEG', 'SKBTS'],
    matchRegex: /viena|vienna|budapest|constanta|constanța|bratislava|belgrad/i,
    hubs: [
      {
        id: 'vienna_fluvial',
        code: 'ATVIE',
        name: 'Puerto Fluvial de Viena (Freudenau / Danubio)',
        city: 'Viena',
        country: 'Austria',
        region: 'UE',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Danubio',
        location: { lat: 48.1838, lng: 16.4694 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Terminal multimodal fluvial del Danubio que enlaza Europa Central con el Mar Negro.',
      },
      {
        id: 'budapest_fluvial',
        code: 'HUBUD',
        name: 'Puerto Fluvial de Budapest (Csepel / Danubio)',
        city: 'Budapest',
        country: 'Hungría',
        region: 'UE',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Danubio',
        location: { lat: 47.4522, lng: 19.0642 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Principal hub trimodal del Danubio medio en Hungría.',
      },
      {
        id: 'constanta_fluvial',
        code: 'ROCND',
        name: 'Puerto Marítimo-Fluvial de Constanta (Danubio)',
        city: 'Constanta',
        country: 'Rumanía',
        region: 'UE',
        kind: 'port',
        kindLabel: 'Puerto Mar Negro & Canal Danubio',
        location: { lat: 44.1494, lng: 28.6597 },
        supportedModes: ['sea', 'fluvial', 'rail', 'road'],
        strategicRole: 'Desembocadura estratégica del Danubio en el Mar Negro.',
      },
    ],
  },
  {
    id: 'seine',
    name: 'Eje Fluvial del Sena',
    frequencyLabel: '~4–6 barcazas/sem',
    waitHours: 16,
    codes: ['FRLEH', 'FRURO', 'FRPAR'],
    matchRegex: /le havre|rouen|ruán|ruan|paris|parís|gennevilliers/i,
    hubs: [
      {
        id: 'paris_gennevilliers',
        code: 'FRPAR',
        name: 'Puerto Fluvial de París (Gennevilliers / Sena)',
        city: 'París',
        country: 'Francia',
        region: 'UE',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Sena',
        location: { lat: 48.9438, lng: 2.2882 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Mayor plataforma fluvial de Île-de-France conectada al Puerto de Le Havre por el Sena.',
      },
    ],
  },
  {
    id: 'guadalquivir',
    name: 'Estuario Navegable del Guadalquivir',
    frequencyLabel: '~2–3 barcazas/sem',
    waitHours: 24,
    codes: ['ESSVQ', 'ESCAD'],
    matchRegex: /sevilla|seville|cadiz|cádiz/i,
    hubs: [],
  },
  {
    id: 'yangtze',
    name: 'Eje Fluvial del Yangtsé',
    frequencyLabel: '~6–10 barcazas/sem',
    waitHours: 12,
    codes: ['CNSGH', 'CNSHA', 'CNNKG', 'CNWUH', 'CNCKG'],
    matchRegex: /shangh|nanjing|nankín|wuhan|chongqing/i,
    hubs: [
      {
        id: 'wuhan_fluvial',
        code: 'CNWUH',
        name: 'Puerto Fluvial de Wuhan (Yangluo / Yangtsé)',
        city: 'Wuhan',
        country: 'China',
        region: 'Asia',
        kind: 'fluvial_port',
        kindLabel: 'Megapuerto Fluvial Interior',
        location: { lat: 30.6928, lng: 114.5444 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Corazón de la navegación fluvial del Yangtsé hacia Shanghái.',
      },
      {
        id: 'chongqing_fluvial',
        code: 'CNCKG',
        name: 'Puerto Fluvial de Chongqing (Guoyuan / Yangtsé)',
        city: 'Chongqing',
        country: 'China',
        region: 'Asia',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Alto Yangtsé',
        location: { lat: 29.6695, lng: 106.798 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Nodo interior conectado por barcazas del Yangtsé hasta Shanghái.',
      },
    ],
  },
  {
    id: 'mississippi',
    name: 'Cuenca Fluvial del Mississippi – Illinois',
    frequencyLabel: '~4–6 convoyes/sem',
    waitHours: 16,
    codes: ['USMSY', 'USMEM', 'USSTL', 'USCHI'],
    matchRegex: /new orleans|nueva orleans|memphis|st\.?\s*louis|san luis|chicago/i,
    hubs: [
      {
        id: 'new_orleans_fluvial',
        code: 'USMSY',
        name: 'Puerto Fluvial-Marítimo de Nueva Orleans',
        city: 'Nueva Orleans',
        country: 'EE. UU.',
        region: 'América',
        kind: 'port',
        kindLabel: 'Puerta Fluvial Mississippi & Golfo',
        location: { lat: 29.9182, lng: -90.0888 },
        supportedModes: ['sea', 'fluvial', 'rail', 'road'],
        strategicRole: 'Enlace entre el Golfo de México y la red de convoyes de barcazas del río Mississippi.',
      },
      {
        id: 'memphis_fluvial',
        code: 'USMEM',
        name: 'Terminal Fluvial de Memphis (Mississippi)',
        city: 'Memphis',
        country: 'EE. UU.',
        region: 'América',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Mississippi',
        location: { lat: 35.0912, lng: -90.0955 },
        supportedModes: ['fluvial', 'rail', 'road'],
        strategicRole: 'Nodo central del Mississippi con enlaces ferroviarios y distribución interior.',
      },
    ],
  },
  {
    id: 'amazon',
    name: 'Eje Fluvial del Amazonas',
    frequencyLabel: '~2–3 convoyes/sem',
    waitHours: 24,
    codes: ['BRMAO', 'BRBEL'],
    matchRegex: /manaus|manaos|bel[eé]m/i,
    hubs: [
      {
        id: 'manaus_fluvial',
        code: 'BRMAO',
        name: 'Puerto Fluvial de Manaos (Amazonas)',
        city: 'Manaos',
        country: 'Brasil',
        region: 'América',
        kind: 'fluvial_port',
        kindLabel: 'Puerto Fluvial Amazónico',
        location: { lat: -3.1391, lng: -60.0217 },
        supportedModes: ['fluvial', 'air'],
        strategicRole: 'Principal puerto amazónico dependiente del transporte fluvial hacia el Atlántico.',
      },
      {
        id: 'belem_fluvial',
        code: 'BRBEL',
        name: 'Puerto de Belém / Vila do Conde (Desembocadura Amazonas)',
        city: 'Belém',
        country: 'Brasil',
        region: 'América',
        kind: 'port',
        kindLabel: 'Puerto Marítimo-Fluvial Atlántico',
        location: { lat: -1.4488, lng: -48.5042 },
        supportedModes: ['sea', 'fluvial', 'road'],
        strategicRole: 'Puerta oceánica que conecta los convoyes fluviales del Amazonas con rutas marítimas.',
      },
    ],
  },
  {
    id: 'parana',
    name: 'Hidrovía Paraná – Río de la Plata',
    frequencyLabel: '~3–5 barcazas/sem',
    waitHours: 20,
    codes: ['ARBUE', 'ARROS', 'UYMVD'],
    matchRegex: /buenos aires|rosario|montevideo/i,
    hubs: [],
  },
];

export function getFluvialBasinsForHub(hub: Pick<Ra2Hub, 'code' | 'name' | 'city'>): FluvialRiverSystem[] {
  const codeUp = (hub.code || '').toUpperCase().trim();
  const hay = `${hub.name} ${hub.city}`;
  return FLUVIAL_RIVER_SYSTEMS.filter(
    (sys) => (codeUp && sys.codes.includes(codeUp)) || sys.matchRegex.test(hay)
  );
}

export function getRoadLandmass(hub: Pick<Ra2Hub, 'location' | 'country' | 'city' | 'name'>): string {
  const { lat, lng } = hub.location;
  const text = `${hub.country} ${hub.city} ${hub.name}`.toLowerCase();

  // Islands & archipelagos requiring Sea/Air/Tunnel
  if (lat >= 27.4 && lat <= 29.5 && lng >= -18.5 && lng <= -13.1) return 'canarias';
  if (lat >= 38.5 && lat <= 40.2 && lng >= 1.1 && lng <= 4.5) return 'baleares';
  if (lat >= 36.8 && lat <= 39.8 && lng >= -31.5 && lng <= -24.8) return 'azores';
  if (lat >= 32.5 && lat <= 33.2 && lng >= -17.3 && lng <= -16.1) return 'madeira';
  if (lat >= 41.3 && lat <= 43.1 && lng >= 8.5 && lng <= 9.6) return 'corsica';
  if (lat >= 38.85 && lat <= 41.3 && lng >= 8.1 && lng <= 9.9) return 'sardinia';
  if (lat >= 35.75 && lat <= 36.1 && lng >= 14.1 && lng <= 14.6) return 'malta';
  if (lat >= 34.5 && lat <= 35.8 && lng >= 32.2 && lng <= 34.7) return 'cyprus';
  if (lat >= 63.0 && lat <= 66.8 && lng >= -24.8 && lng <= -13.0) return 'iceland';
  if (lat >= 51.3 && lat <= 55.5 && lng >= -10.8 && lng <= -5.4) return 'ireland';
  if (lat >= 49.8 && lat <= 59.5 && lng >= -8.0 && lng <= 1.9) return 'great_britain';
  if (lat >= 30.0 && lat <= 45.8 && lng >= 129.0 && lng <= 146.0) return 'japan';
  if (lat >= 21.8 && lat <= 25.4 && lng >= 119.8 && lng <= 122.2) return 'taiwan';
  if (lat >= 4.5 && lat <= 21.0 && lng >= 116.5 && lng <= 127.0) return 'philippines';
  if (lat >= -11.0 && lat <= 6.0 && lng >= 95.0 && lng <= 141.0 && !/singap|malay|kuala|penang|johor/i.test(text)) {
    return 'indonesia';
  }
  if (lat >= 5.8 && lat <= 9.9 && lng >= 79.5 && lng <= 82.0) return 'sri_lanka';
  if (lat >= -25.8 && lat <= -11.8 && lng >= 43.0 && lng <= 50.6) return 'madagascar';
  if (lat >= -44.5 && lat <= -10.0 && lng >= 112.0 && lng <= 154.5) return 'australia';
  if (lat >= -47.5 && lat <= -34.0 && lng >= 166.0 && lng <= 179.0) return 'new_zealand';
  if (lat >= 18.8 && lat <= 22.4 && lng >= -160.5 && lng <= -154.7) return 'hawaii';
  if (lat >= 17.8 && lat <= 18.6 && lng >= -67.4 && lng <= -65.2) return 'puerto_rico';
  if (lat >= 19.7 && lat <= 23.3 && lng >= -85.0 && lng <= -74.0) return 'cuba';
  if (lat >= 17.5 && lat <= 20.1 && lng >= -74.6 && lng <= -68.2) return 'hispaniola';
  if (lat >= 17.6 && lat <= 18.6 && lng >= -78.4 && lng <= -76.1) return 'jamaica';

  // Americas split at Darién Gap / Panama
  if (lng < -30) {
    return lat >= 8.4 ? 'north_central_america' : 'south_america';
  }

  // Africa mainland vs Eurasia (separated by Mediterranean Sea & Strait of Gibraltar)
  if (lat < 36.6 && lng >= -18.5 && lng <= 52.0) {
    if (lat >= 29.8 && lng >= 32.3 && lng <= 52.0) {
      return 'eurasia'; // Suez bridges into Sinai / Middle East / Eurasia
    }
    return 'africa';
  }

  return 'eurasia';
}

export function canReachByRoad(
  fromHub: Ra2Hub,
  toHub: Ra2Hub
): { allowed: boolean; reason?: string } {
  if (fromHub.id === toHub.id) return { allowed: false, reason: 'Mismo punto.' };
  const landA = getRoadLandmass(fromHub);
  const landB = getRoadLandmass(toHub);
  if (landA !== landB) {
    return {
      allowed: false,
      reason: `Existe una barrera marítima o geográfica (p. ej. estrecho, canal u océano) entre ${fromHub.city} y ${toHub.city}. Acerca la carga a un puerto o aeropuerto.`,
    };
  }
  const straightKm = haversineKm(fromHub.location, toHub.location);
  if (straightKm > 4600) {
    return {
      allowed: false,
      reason: `Distancia por carretera demasiado larga (${straightKm.toLocaleString('es-ES')} km) para un tramo de camión. Usa tren intermodal, barco o avión.`,
    };
  }
  return { allowed: true };
}

export function estimateFrequencyWait(
  mode: LabMode,
  frequencyLabel?: string,
  distanceKm?: number
): { waitHours: number; frequencyLabel: string } {
  const f = (frequencyLabel || '').toLowerCase();
  if (f) {
    if (/24\/7|continua/.test(f)) return { waitHours: 3, frequencyLabel: frequencyLabel! };
    if (/diaria|vuelos\/día|salidas diarias/.test(f)) return { waitHours: 8, frequencyLabel: frequencyLabel! };
    if (/tramp|bajo demanda/.test(f)) return { waitHours: 84, frequencyLabel: frequencyLabel! };
    if (/5–7|4–7|3–7|7–14|6–10|4–6/.test(f)) return { waitHours: 16, frequencyLabel: frequencyLabel! };
    if (/2–5|2–4|3–6|3–5/.test(f)) return { waitHours: 28, frequencyLabel: frequencyLabel! };
    if (/1–2|2–3/.test(f)) return { waitHours: 54, frequencyLabel: frequencyLabel! };
  }
  switch (mode) {
    case 'road':
      return { waitHours: 3, frequencyLabel: 'Salidas diarias bajo demanda' };
    case 'air':
      return { waitHours: 14, frequencyLabel: '~4–7 vuelos/sem' };
    case 'rail':
      return { waitHours: 24, frequencyLabel: '~3–5 trenes bloque/sem' };
    case 'fluvial':
      return { waitHours: 18, frequencyLabel: '~3–6 barcazas/sem' };
    case 'sea': {
      const isLong = (distanceKm ?? 0) > 4000;
      return {
        waitHours: isLong ? 34 : 24,
        frequencyLabel: isLong ? '~2–4 salidas/sem' : '~2–5 salidas/sem',
      };
    }
  }
}

export function structureToRa2Hub(s: LogisticsStructure): Ra2Hub {
  const country = (s.country || '').toLowerCase();
  const isEu =
    /españa|spain|francia|france|alemania|germany|italia|italy|países bajos|netherlands|bélgica|belgium|portugal|polonia|poland|austria|grecia|greece|suecia|sweden|dinamarca|denmark|irlanda|ireland|suiza|switzerland|uk|reino unido|ruman|romania|hungr|hungary|checa|czech/.test(
      country
    ) ||
    (s.location.lat >= 35 && s.location.lat <= 70 && s.location.lng >= -10 && s.location.lng <= 30);

  const region: Ra2Hub['region'] = isEu
    ? 'UE'
    : s.location.lng < -30
      ? 'América'
      : s.location.lng > 60
        ? 'Asia'
        : 'MENA';

  const hasFluvial =
    getFluvialBasinsForHub({
      code: s.code || '',
      name: s.name,
      city: s.city || s.name,
    }).length > 0;

  const baseModes: LabMode[] =
    s.kind === 'airport'
      ? ['air', 'road']
      : s.kind === 'port'
        ? hasFluvial
          ? ['sea', 'fluvial', 'rail', 'road']
          : ['sea', 'rail', 'road']
        : s.kind === 'rail_terminal'
          ? hasFluvial
            ? ['rail', 'fluvial', 'road']
            : ['rail', 'road']
          : hasFluvial
            ? ['road', 'rail', 'fluvial']
            : ['road', 'rail'];

  return {
    id: s.id,
    code: s.code || s.id.slice(0, 6).toUpperCase(),
    name: s.name,
    city: s.city || s.name,
    country: s.country || '',
    region,
    kind: s.kind === 'logistics_terminal' ? 'logistics_hub' : s.kind,
    kindLabel: s.kindLabel,
    location: s.location,
    supportedModes: baseModes,
    strategicRole: s.connectionsHint || s.address,
  };
}

function findHubById(
  hubId: string,
  customHubs?: Record<string, Ra2Hub>
): Ra2Hub | undefined {
  return customHubs?.[hubId] || RA2_HUBS.find((h) => h.id === hubId);
}

export function computeLabLegMetrics(
  leg: Ra2LegInput,
  mission: Ra2Mission,
  loadUnit: LabLoadUnit,
  activeCrises: Ra2CrisisScenario['id'][],
  customHubs?: Record<string, Ra2Hub>
): {
  distanceKm: number;
  durationHours: number;
  transitHours: number;
  frequencyWaitHours: number;
  frequencyLabel: string;
  baseFreightEur: number;
  co2Kg: number;
  warnings: string[];
  fromHub: Ra2Hub | undefined;
  toHub: Ra2Hub | undefined;
} {
  const fromHub = findHubById(leg.fromHubId, customHubs);
  const toHub = findHubById(leg.toHubId, customHubs);
  if (!fromHub || !toHub || leg.fromHubId === leg.toHubId) {
    return {
      distanceKm: 0,
      durationHours: 0,
      transitHours: 0,
      frequencyWaitHours: 0,
      frequencyLabel: '',
      baseFreightEur: 0,
      co2Kg: 0,
      warnings: ['Selecciona dos nodos distintos.'],
      fromHub,
      toHub,
    };
  }

  const straightKm = haversineKm(fromHub.location, toHub.location);
  const detourFactor =
    leg.mode === 'air'
      ? 1.04
      : leg.mode === 'sea'
        ? 1.28
        : leg.mode === 'fluvial'
          ? 1.32
          : leg.mode === 'rail'
            ? 1.2
            : 1.18;
  const distanceKm =
    typeof leg.realDistanceKm === 'number' && leg.realDistanceKm > 0
      ? Math.round(leg.realDistanceKm)
      : Math.max(25, Math.round(straightKm * detourFactor));
  const modeMeta = LAB_MODE_META[leg.mode];
  const carrier = RA2_CARRIERS.find((c) => c.id === leg.carrierId);

  const cargoSpec = {
    routeName: mission.title,
    departureDate: new Date().toISOString().slice(0, 10),
    cargoType: mission.cargoType,
    loadType: (loadUnit === 'AIR_ULD'
      ? 'AIR_EXPRESS'
      : loadUnit === 'FTL'
        ? 'FTL'
        : loadUnit === 'LTL'
          ? 'LTL'
          : loadUnit === 'LCL'
            ? 'LCL'
            : loadUnit === 'DRY_BULK'
              ? 'DRY_BULK'
              : loadUnit === 'LIQUID_BULK'
                ? 'LIQUID_BULK'
                : loadUnit === 'BREAKBULK'
                  ? 'BREAKBULK'
                  : loadUnit === 'RORO'
                    ? 'RORO'
                    : 'FCL') as import('../types/logistics').ShipmentLoadType,
    weightKg: mission.weightKg,
    volumeM3: mission.volumeM3,
    avoidTolls: false,
    avoidHighways: false,
    allowFerries: true,
    truckProfile: true,
  };

  const mappedMode = leg.mode === 'fluvial' ? 'sea' : leg.mode;
  const baseEst = estimateLegCostAndCo2(mappedMode, distanceKm, cargoSpec);

  // Explicit container / bulk / ro-ro / groupage pricing factor so unit type materially drives cost
  let unitCostMultiplier = 1.0;
  let unitFixedFeeEur = 0;

  if (loadUnit === 'FCL_20') {
    const unitsNeeded = Math.max(
      1,
      Math.ceil(mission.volumeM3 / 33),
      Math.ceil(mission.weightKg / 21800)
    );
    unitCostMultiplier = 0.92 * unitsNeeded;
    unitFixedFeeEur = leg.mode === 'sea' ? 110 * unitsNeeded : 65 * unitsNeeded;
  } else if (loadUnit === 'FCL_40') {
    const unitsNeeded = Math.max(
      1,
      Math.ceil(mission.volumeM3 / 67),
      Math.ceil(mission.weightKg / 26500)
    );
    const smallCargoPenalty = mission.weightKg < 8000 && mission.volumeM3 < 20 ? 1.18 : 1.0;
    unitCostMultiplier = 1.12 * unitsNeeded * smallCargoPenalty;
    unitFixedFeeEur = leg.mode === 'sea' ? 195 * unitsNeeded : 95 * unitsNeeded;
  } else if (loadUnit === 'REEFER_40') {
    const unitsNeeded = Math.max(
      1,
      Math.ceil(mission.volumeM3 / 59),
      Math.ceil(mission.weightKg / 25000)
    );
    unitCostMultiplier = 1.46 * unitsNeeded;
    unitFixedFeeEur = (leg.mode === 'sea' ? 320 : 185) * unitsNeeded;
  } else if (loadUnit === 'FTL') {
    const trucksNeeded = Math.max(
      1,
      Math.ceil(mission.volumeM3 / 82),
      Math.ceil(mission.weightKg / 24500)
    );
    unitCostMultiplier = (leg.mode === 'road' ? 1.04 : 1.16) * trucksNeeded;
    unitFixedFeeEur = (leg.mode === 'road' ? 40 : 140) * trucksNeeded;
  } else if (loadUnit === 'LCL') {
    const heavySurcharge = mission.weightKg > 12000 || mission.volumeM3 > 32 ? 1.24 : 1.0;
    unitCostMultiplier = 0.96 * heavySurcharge;
    unitFixedFeeEur = leg.mode === 'sea' ? 120 : 75;
  } else if (loadUnit === 'LTL') {
    const heavySurcharge = mission.weightKg > 12000 || mission.volumeM3 > 32 ? 1.22 : 1.0;
    unitCostMultiplier = 0.94 * heavySurcharge;
    unitFixedFeeEur = 60;
  } else if (loadUnit === 'DRY_BULK') {
    unitCostMultiplier = leg.mode === 'sea' || leg.mode === 'fluvial' ? 0.86 : 0.98;
    unitFixedFeeEur = leg.mode === 'sea' ? 210 : 95;
  } else if (loadUnit === 'LIQUID_BULK') {
    const tanksNeeded = Math.max(1, Math.ceil(mission.volumeM3 / 26), Math.ceil(mission.weightKg / 24000));
    unitCostMultiplier = 1.18 * tanksNeeded;
    unitFixedFeeEur = (leg.mode === 'sea' ? 245 : 130) * tanksNeeded;
  } else if (loadUnit === 'BREAKBULK') {
    unitCostMultiplier = 1.38;
    unitFixedFeeEur = leg.mode === 'sea' ? 360 : 190;
  } else if (loadUnit === 'RORO') {
    const unitsNeeded = Math.max(1, Math.ceil(mission.volumeM3 / 75), Math.ceil(mission.weightKg / 24000));
    unitCostMultiplier = (leg.mode === 'sea' ? 1.14 : 1.02) * unitsNeeded;
    unitFixedFeeEur = (leg.mode === 'sea' ? 140 : 75) * unitsNeeded;
  } else if (loadUnit === 'AIR_ULD') {
    const uldsNeeded = Math.max(
      1,
      Math.ceil(mission.volumeM3 / 11),
      Math.ceil(mission.weightKg / 4500)
    );
    unitCostMultiplier = (leg.mode === 'air' ? 1.08 : 1.14) * uldsNeeded;
    unitFixedFeeEur = (leg.mode === 'air' ? 145 : 70) * uldsNeeded;
  }

  const carrierMult = carrier?.costMultiplier ?? 1;
  const fluvialDiscount = leg.mode === 'fluvial' ? 0.88 : 1;
  const baseFreightEur = Math.round(
    baseEst.costEur * unitCostMultiplier * carrierMult * fluvialDiscount + unitFixedFeeEur
  );

  let co2Kg = baseEst.co2Kg;
  if (leg.mode === 'fluvial') {
    co2Kg = Math.round(((distanceKm * (mission.weightKg / 1000) * 19) / 1000) * 10) / 10;
  }

  // Transit + dwell + EU 561/2006 driving rest approximation
  let transitHours =
    typeof leg.realDurationHours === 'number' && leg.realDurationHours > 0
      ? leg.realDurationHours
      : distanceKm / modeMeta.speedKmh;

  if (typeof leg.realDurationHours !== 'number' || leg.realDurationHours <= 0) {
    if (leg.mode === 'road') {
      const restBlocks = Math.floor(transitHours / 9) * 11 + Math.floor(transitHours / 4.5) * 0.75;
      transitHours += restBlocks + 2;
    } else if (leg.mode === 'rail') {
      transitHours += 10;
    } else if (leg.mode === 'sea') {
      transitHours += 24;
    } else if (leg.mode === 'fluvial') {
      transitHours += 10;
    } else {
      transitHours += 8;
    }
  } else if (leg.mode === 'rail') {
    transitHours += 4;
  }

  const freqInfo = estimateFrequencyWait(leg.mode, leg.frequencyLabel, distanceKm);
  const frequencyWaitHours =
    typeof leg.frequencyWaitHours === 'number' && leg.frequencyWaitHours >= 0
      ? leg.frequencyWaitHours
      : freqInfo.waitHours;

  let durationHours = transitHours + frequencyWaitHours;

  const warnings: string[] = [];

  if (
    activeCrises.includes('red_sea_crisis') &&
    (leg.fromHubId === 'suez_port_said' ||
      leg.toHubId === 'suez_port_said' ||
      fromHub.code === 'EGPSD' ||
      toHub.code === 'EGPSD')
  ) {
    durationHours += 260;
    warnings.push('Paso por Suez bajo alerta del Mar Rojo (+11 días / riesgo aseguramiento).');
  }
  if (
    activeCrises.includes('panama_drought') &&
    (leg.fromHubId === 'panama_balboa' ||
      leg.toHubId === 'panama_balboa' ||
      fromHub.code === 'PABLB' ||
      toHub.code === 'PABLB')
  ) {
    durationHours += 120;
    warnings.push('Congestión por sequía en esclusas de Panamá (+5 días).');
  }
  if (activeCrises.includes('eu_border_strike') && leg.mode === 'road') {
    durationHours += 28;
    warnings.push('Retención en pasos viarios fronterizos UE (+28 h).');
  }
  const rhineSystem = FLUVIAL_RIVER_SYSTEMS.find((s) => s.id === 'rhine');
  const legUsesRhine =
    leg.mode === 'fluvial' &&
    Boolean(
      rhineSystem &&
        (rhineSystem.codes.includes((fromHub.code || '').toUpperCase()) ||
          rhineSystem.codes.includes((toHub.code || '').toUpperCase()) ||
          rhineSystem.matchRegex.test(`${fromHub.name} ${fromHub.city} ${toHub.name} ${toHub.city}`))
    );
  if (activeCrises.includes('rhine_low_water') && legUsesRhine) {
    durationHours += 36;
    warnings.push('Bajo caudal en el Rin: restricción de calado en barcaza (+36 h).');
  }

  return {
    distanceKm,
    durationHours: Math.round(durationHours * 10) / 10,
    transitHours: Math.round(transitHours * 10) / 10,
    frequencyWaitHours: Math.round(frequencyWaitHours * 10) / 10,
    frequencyLabel: freqInfo.frequencyLabel,
    baseFreightEur,
    co2Kg,
    warnings,
    fromHub,
    toHub,
  };
}

export interface Ra2EvaluationInput {
  mission: Ra2Mission;
  incoterm: Ra2IncotermOption['code'];
  loadUnit: LabLoadUnit;
  outsourcing: OutsourcingModel;
  legs: Ra2LegInput[];
  selectedKpiIds: string[];
  greenPolicyId: string;
  activeCrises: Ra2CrisisScenario['id'][];
  justificationGeography: string;
  justificationRisksCost: string;
  justificationEsgKpi: string;
  customHubs?: Record<string, Ra2Hub>;
}

export interface Ra2CriterionResult {
  criterion: Ra2CriterionMeta;
  status: 'passed' | 'partial' | 'pending';
  score: number; // 0 to 10
  feedback: string;
}

export interface Ra2CostBreakdown {
  baseFreightEur: number;
  bafEur: number;
  cafEur: number;
  thcCustomsEur: number;
  canalSurchargeEur: number;
  riskInsuranceEur: number;
  greenAdjustmentEur: number;
  totalEur: number;
}

export interface Ra2EvaluationReport {
  connectedToOrigin: boolean;
  connectedToDestination: boolean;
  chainContinuous: boolean;
  totalDistanceKm: number;
  totalDurationHours: number;
  totalDays: number;
  totalCo2Kg: number;
  roadBaselineCo2Kg: number;
  co2SavingsPctVsRoad: number;
  costBreakdown: Ra2CostBreakdown;
  compatibilityAlerts: string[];
  scoreOutOf10: number;
  passedCriteriaCount: number;
  criteriaResults: Ra2CriterionResult[];
  computedLegs: Array<
    Ra2LegInput & ReturnType<typeof computeLabLegMetrics>
  >;
}

export function evaluateRa2Mission(input: Ra2EvaluationInput): Ra2EvaluationReport {
  const {
    mission,
    legs,
    incoterm,
    loadUnit,
    outsourcing,
    selectedKpiIds,
    greenPolicyId,
    activeCrises,
    customHubs,
  } = input;

  const computedLegs = legs.map((leg) => ({
    ...leg,
    ...computeLabLegMetrics(leg, mission, loadUnit, activeCrises, customHubs),
  }));

  const validLegs = computedLegs.filter((l) => l.distanceKm > 0);
  const connectedToOrigin = validLegs.length > 0 && validLegs[0].fromHubId === mission.originHubId;
  const connectedToDestination =
    validLegs.length > 0 && validLegs[validLegs.length - 1].toHubId === mission.destinationHubId;

  let chainContinuous = validLegs.length > 0;
  for (let i = 1; i < validLegs.length; i++) {
    if (validLegs[i].fromHubId !== validLegs[i - 1].toHubId) {
      chainContinuous = false;
      break;
    }
  }

  const totalDistanceKm = validLegs.reduce((acc, l) => acc + l.distanceKm, 0);
  const totalDurationHours = Math.round(validLegs.reduce((acc, l) => acc + l.durationHours, 0) * 10) / 10;
  const totalDays = Math.round((totalDurationHours / 24) * 10) / 10;

  const baseFreightEur = validLegs.reduce((acc, l) => acc + l.baseFreightEur, 0);
  const bafRate = activeCrises.includes('fuel_baf_spike') ? 0.22 : 0.09;
  const bafEur = Math.round(baseFreightEur * bafRate);
  const usesNonEur = validLegs.some(
    (l) => l.fromHub?.region !== 'UE' || l.toHub?.region !== 'UE'
  );
  const cafEur = usesNonEur ? Math.round(baseFreightEur * 0.03) : 0;
  const transfersCount = Math.max(0, validLegs.length - 1);
  const unitThcEur =
    loadUnit === 'REEFER_40'
      ? 240
      : loadUnit === 'BREAKBULK'
        ? 280
        : loadUnit === 'LIQUID_BULK'
          ? 210
          : loadUnit === 'FCL_40'
            ? 165
            : loadUnit === 'DRY_BULK'
              ? 160
              : loadUnit === 'RORO'
                ? 130
                : loadUnit === 'FCL_20'
                  ? 125
                  : loadUnit === 'FTL'
                    ? 85
                    : loadUnit === 'AIR_ULD'
                      ? 155
                      : 105;
  const thcCustomsEur =
    validLegs.length > 0 ? unitThcEur + transfersCount * 145 + (usesNonEur ? 290 : 0) : 0;

  const touchesSuezOrPanama = validLegs.some(
    (l) =>
      l.fromHubId === 'suez_port_said' ||
      l.toHubId === 'suez_port_said' ||
      l.fromHubId === 'panama_balboa' ||
      l.toHubId === 'panama_balboa'
  );
  let canalSurchargeEur = touchesSuezOrPanama ? 420 : 0;
  if (
    activeCrises.includes('red_sea_crisis') &&
    validLegs.some((l) => l.fromHubId === 'suez_port_said' || l.toHubId === 'suez_port_said')
  ) {
    canalSurchargeEur += 1350;
  }
  if (
    activeCrises.includes('panama_drought') &&
    validLegs.some((l) => l.fromHubId === 'panama_balboa' || l.toHubId === 'panama_balboa')
  ) {
    canalSurchargeEur += 650;
  }
  const rhineSys = FLUVIAL_RIVER_SYSTEMS.find((s) => s.id === 'rhine');
  if (
    activeCrises.includes('rhine_low_water') &&
    validLegs.some(
      (l) =>
        l.mode === 'fluvial' &&
        rhineSys &&
        (rhineSys.codes.includes((l.fromHub?.code || '').toUpperCase()) ||
          rhineSys.codes.includes((l.toHub?.code || '').toUpperCase()) ||
          rhineSys.matchRegex.test(
            `${l.fromHub?.name || ''} ${l.fromHub?.city || ''} ${l.toHub?.name || ''} ${l.toHub?.city || ''}`
          ))
    )
  ) {
    canalSurchargeEur += 420;
  }

  const highRiskCargo =
    mission.cargoType === 'high_value' ||
    mission.cargoType === 'hazmat' ||
    mission.cargoType === 'pharma' ||
    mission.cargoType === 'oversized';
  const riskInsuranceEur = Math.round(baseFreightEur * (highRiskCargo ? 0.055 : 0.025));

  const greenPolicy =
    RA2_GREEN_POLICIES.find((g) => g.id === greenPolicyId) ?? RA2_GREEN_POLICIES[0];
  const greenAdjustmentEur = Math.round((baseFreightEur * greenPolicy.costPremiumPct) / 100);

  const totalCostEur =
    baseFreightEur +
    bafEur +
    cafEur +
    thcCustomsEur +
    canalSurchargeEur +
    riskInsuranceEur +
    greenAdjustmentEur;

  const rawCo2Kg = validLegs.reduce((acc, l) => acc + l.co2Kg, 0);
  const totalCo2Kg =
    Math.round(rawCo2Kg * (1 - greenPolicy.co2ReductionPct / 100) * 10) / 10;

  const origHub = customHubs?.[mission.originHubId] || RA2_HUBS.find((h) => h.id === mission.originHubId);
  const destHub = customHubs?.[mission.destinationHubId] || RA2_HUBS.find((h) => h.id === mission.destinationHubId);
  const directDistKm = origHub && destHub ? Math.round(haversineKm(origHub.location, destHub.location) * 1.18) : totalDistanceKm;
  const roadBaselineCo2Kg = Math.max(
    1,
    Math.round(((directDistKm * (mission.weightKg / 1000) * 76) / 1000) * 10) / 10
  );
  const co2SavingsPctVsRoad =
    totalCo2Kg > 0 ? Math.round(((roadBaselineCo2Kg - totalCo2Kg) / roadBaselineCo2Kg) * 100) : 0;

  // Compatibility / Pedagogical Warnings
  const compatibilityAlerts: string[] = [];
  const hasAir = validLegs.some((l) => l.mode === 'air');
  const hasSeaOrFluvial = validLegs.some((l) => l.mode === 'sea' || l.mode === 'fluvial');
  const hasRailOrFluvial = validLegs.some((l) => l.mode === 'rail' || l.mode === 'fluvial');
  const onlyRoad = validLegs.length > 0 && validLegs.every((l) => l.mode === 'road');

  if (mission.cargoType === 'hazmat' && hasAir) {
    compatibilityAlerts.push(
      'Restricción Aérea (Mercancía Peligrosa): No se permite transportar grandes cargas de baterías de litio o químicos por avión; usa barco o tren.'
    );
  }
  if (SEA_ONLY_INCOTERMS.includes(incoterm) && !hasSeaOrFluvial) {
    compatibilityAlerts.push(
      `Incoterm ${incoterm} incompatible: FAS, FOB, CFR y CIF solo se usan cuando hay barco o vía fluvial. Elige una regla multimodal (FCA, CPT, CIP, DAP, DPU o DDP).`
    );
  }
  if (incoterm === 'EXW' && usesNonEur) {
    compatibilityAlerts.push(
      'Cuidado con EXW fuera de la UE: complica los trámites aduaneros de exportación. Mejor usar FCA.'
    );
  }
  if (
    (mission.cargoType === 'refrigerated' || mission.cargoType === 'pharma' || mission.cargoType === 'perishable') &&
    (loadUnit === 'LCL' || loadUnit === 'LTL')
  ) {
    compatibilityAlerts.push(
      'Riesgo para mercancía sensible a temperatura: evita compartir carga en grupaje (LCL/LTL) para no romper la cadena térmica.'
    );
  }
  if (mission.cargoType === 'liquid_bulk' && loadUnit === 'DRY_BULK') {
    compatibilityAlerts.push(
      'Incompatibilidad física: un granel líquido requiere cisterna / ISO-Tank (Granel Líquido), nunca bodega de granel sólido.'
    );
  }
  if (
    activeCrises.includes('red_sea_crisis') &&
    validLegs.some((l) => l.fromHubId === 'suez_port_said' || l.toHubId === 'suez_port_said')
  ) {
    compatibilityAlerts.push(
      'Crisis en el Mar Rojo activa: cruzar por Suez añade +11 días y +1.350 € de recargo. Prueba desviar por el Cabo de Buena Esperanza.'
    );
  }
  if (!connectedToOrigin || !connectedToDestination || !chainContinuous) {
    compatibilityAlerts.push(
      'Cadena incompleta: Asegúrate de que los tramos conecten de forma continua desde el nodo de origen hasta el nodo de destino.'
    );
  }

  // Evaluate strict Freight Forwarder performance (harder grading)
  const isRouteConnected = connectedToOrigin && connectedToDestination && chainContinuous;
  const allCarriersMatched = validLegs.every((l) => {
    const c = RA2_CARRIERS.find((x) => x.id === l.carrierId);
    return c && c.mode === l.mode;
  });

  const critA: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[0],
    status: isRouteConnected ? 'passed' : validLegs.length > 0 ? 'partial' : 'pending',
    score: isRouteConnected ? 10 : validLegs.length > 0 ? 2 : 0,
    feedback: isRouteConnected
      ? 'Corredor geográfico conectado correctamente entre origen, nodos de tránsito y destino.'
      : 'La ruta no conecta de forma continua desde origen hasta destino.',
  };

  const excessiveRoad = onlyRoad && totalDistanceKm > 1500;
  const airForHeavyBulk =
    hasAir &&
    mission.weightKg > 5000 &&
    (mission.cargoType === 'heavy_bulk' ||
      mission.cargoType === 'liquid_bulk' ||
      mission.cargoType === 'oversized');
  const hazmatViolation = mission.cargoType === 'hazmat' && hasAir;
  const critB: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[1],
    status:
      validLegs.length > 0 && allCarriersMatched && !hazmatViolation && !airForHeavyBulk && !excessiveRoad
        ? 'passed'
        : validLegs.length > 0
          ? 'partial'
          : 'pending',
    score:
      validLegs.length === 0 || hazmatViolation || airForHeavyBulk
        ? 0
        : allCarriersMatched && !excessiveRoad
          ? 10
          : 4,
    feedback: hazmatViolation
      ? 'Infracción grave: mercancía peligrosa restringida enviada por vía aérea.'
      : airForHeavyBulk
        ? 'Ineficiencia grave: carga pesada, granel o sobredimensionada enviada por avión.'
        : excessiveRoad
          ? 'Ruta de más de 1.500 km realizada íntegramente en camión.'
          : allCarriersMatched && validLegs.length > 0
            ? 'Proveedores y modos asignados con coherencia operativa.'
            : 'Faltan tramos o coherencia modal.',
  };

  const redSeaPenalty =
    activeCrises.includes('red_sea_crisis') &&
    validLegs.some((l) => l.fromHubId === 'suez_port_said' || l.toHubId === 'suez_port_said');
  const panamaPenalty =
    activeCrises.includes('panama_drought') &&
    validLegs.some((l) => l.fromHubId === 'panama_balboa' || l.toHubId === 'panama_balboa');
  const detourPenalty = validLegs.length > 5 ? 3 : 0;
  const critC: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[2],
    status:
      isRouteConnected && !redSeaPenalty && !panamaPenalty && detourPenalty === 0
        ? 'passed'
        : validLegs.length > 0
          ? 'partial'
          : 'pending',
    score:
      !isRouteConnected
        ? 0
        : Math.max(0, 10 - (redSeaPenalty ? 6 : 0) - (panamaPenalty ? 4 : 0) - detourPenalty),
    feedback: redSeaPenalty
      ? 'El tramo pasa por Suez durante la crisis activa del Mar Rojo.'
      : panamaPenalty
        ? 'El tramo atraviesa el Canal de Panamá bajo restricciones severas.'
        : isRouteConnected
          ? 'Nodos e intercambios intermodales bien integrados.'
          : 'Ruta incompleta.',
  };

  const incotermSeaError = SEA_ONLY_INCOTERMS.includes(incoterm) && !hasSeaOrFluvial;
  const incotermExwRisk = incoterm === 'EXW' && usesNonEur;
  const multimodalSynonyms: Ra2IncotermCode[] = ['FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
  const seaSynonyms: Ra2IncotermCode[] = ['FAS', 'FOB', 'CFR', 'CIF'];
  const incotermDirectMatch = mission.recommendedIncoterms.includes(incoterm);
  const incotermFamilyMatch =
    !incotermSeaError &&
    !incotermExwRisk &&
    ((multimodalSynonyms.includes(incoterm) &&
      mission.recommendedIncoterms.some((r) => multimodalSynonyms.includes(r))) ||
      (hasSeaOrFluvial &&
        seaSynonyms.includes(incoterm) &&
        mission.recommendedIncoterms.some((r) => seaSynonyms.includes(r))));
  const incotermOk = incotermDirectMatch && !incotermSeaError && !incotermExwRisk;
  const critD: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[3],
    status:
      incotermOk && isRouteConnected
        ? 'passed'
        : incotermSeaError || incotermExwRisk
          ? 'pending'
          : 'partial',
    score: incotermSeaError || incotermExwRisk ? 1 : incotermOk ? 10 : incotermFamilyMatch ? 7 : 5,
    feedback: incotermSeaError
      ? `Incoterm ${incoterm} incompatible sin tramo marítimo o fluvial (FAS/FOB/CFR/CIF son solo acuáticos).`
      : incotermExwRisk
        ? 'EXW fuera de la unión aduanera UE traslada el despacho de exportación al comprador.'
        : incotermOk
          ? `Incoterm ${incoterm} coherente con la modalidad de ruta.`
          : `Válido, aunque para esta operación convenía más ${mission.recommendedIncoterms.join(', ')}.`,
  };

  const withinBudgetStrict = totalCostEur > 0 && totalCostEur <= mission.maxBudgetEur;
  const withinTimeStrict = totalDays > 0 && totalDays <= mission.maxDays;
  const withinBudget15 = totalCostEur > 0 && totalCostEur <= mission.maxBudgetEur * 1.15;
  const withinTime15 = totalDays > 0 && totalDays <= mission.maxDays * 1.15;
  const budgetTimeScore = !isRouteConnected
    ? 0
    : withinBudgetStrict && withinTimeStrict
      ? 10
      : (withinBudgetStrict && withinTime15) || (withinTimeStrict && withinBudget15)
        ? 6
        : withinBudget15 && withinTime15
          ? 4
          : withinBudgetStrict || withinTimeStrict
            ? 3
            : 0;
  const critE: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[4],
    status: isRouteConnected && withinBudgetStrict && withinTimeStrict ? 'passed' : isRouteConnected && budgetTimeScore >= 4 ? 'partial' : 'pending',
    score: budgetTimeScore,
    feedback: !isRouteConnected
      ? 'Ruta incompleta: no alcanza el destino.'
      : withinBudgetStrict && withinTimeStrict
        ? 'Presupuesto y plazo dentro del objetivo del cliente.'
        : `Supera el límite del cliente (máximo ${mission.maxBudgetEur.toLocaleString('es-ES')} € y ${mission.maxDays} días).`,
  };

  const loadUnitOk = mission.recommendedLoadUnits.includes(loadUnit);
  const coldGroupageError =
    (mission.cargoType === 'refrigerated' || mission.cargoType === 'pharma' || mission.cargoType === 'perishable') &&
    (loadUnit === 'LCL' || loadUnit === 'LTL');
  const impossibleLoadFit =
    ((loadUnit === 'LCL' || loadUnit === 'LTL') && (mission.weightKg > 8000 || mission.volumeM3 > 22)) ||
    (loadUnit === 'AIR_ULD' && mission.weightKg > 4500) ||
    (mission.cargoType === 'liquid_bulk' && loadUnit === 'DRY_BULK') ||
    (mission.cargoType === 'oversized' && (loadUnit === 'LCL' || loadUnit === 'LTL' || loadUnit === 'DRY_BULK'));
  const oversizedLoad =
    (loadUnit === 'FCL_40' || loadUnit === 'FTL' || loadUnit === 'REEFER_40') &&
    mission.weightKg <= 4000 &&
    mission.volumeM3 <= 12;

  const critF: Ra2CriterionResult = {
    criterion: RA2_CRITERIA[5],
    status:
      loadUnitOk && !hazmatViolation && !coldGroupageError && !impossibleLoadFit
        ? 'passed'
        : coldGroupageError || hazmatViolation || impossibleLoadFit
          ? 'pending'
          : 'partial',
    score:
      hazmatViolation || coldGroupageError || impossibleLoadFit
        ? 0
        : loadUnitOk
          ? 10
          : oversizedLoad
            ? 3
            : 4,
    feedback: hazmatViolation
      ? 'No se permite transporte aéreo para este tipo de mercancía peligrosa.'
      : coldGroupageError
        ? 'Mercancía térmica/perecedera incompatible con grupaje compartido (LCL/LTL).'
        : impossibleLoadFit
          ? `El formato ${loadUnit.replace('_', ' ')} es incompatible con esta naturaleza, peso (${mission.weightKg.toLocaleString('es-ES')} kg) o volumen (${mission.volumeM3} m³).`
          : loadUnitOk
            ? `Formato de carga ${loadUnit.replace('_', ' ')} adecuado para esta mercancía.`
            : `Para este peso, naturaleza y volumen encajaba mejor: ${mission.recommendedLoadUnits.join(', ').replaceAll('_', ' ')}.`,
  };

  const criteriaResults: Ra2CriterionResult[] = [
    critA,
    critB,
    critC,
    critD,
    critE,
    critF,
  ];

  // Weighted strict score out of 10 (rebalanced across 6 active criteria)
  const weightedRaw =
    critA.score * 0.22 +
    critB.score * 0.18 +
    critC.score * 0.1 +
    critD.score * 0.15 +
    critE.score * 0.23 +
    critF.score * 0.12;

  let cappedScore = weightedRaw;
  if (validLegs.length === 0) {
    cappedScore = 0;
  } else if (!isRouteConnected) {
    cappedScore = Math.min(3.0, cappedScore);
  }
  if (hazmatViolation) {
    cappedScore = Math.min(3.5, cappedScore);
  }

  const scoreOutOf10 = Math.max(0, Math.min(10, Math.round(cappedScore * 10) / 10));
  const passedCriteriaCount = criteriaResults.filter((r) => r.status === 'passed').length;

  return {
    connectedToOrigin,
    connectedToDestination,
    chainContinuous,
    totalDistanceKm,
    totalDurationHours,
    totalDays,
    totalCo2Kg,
    roadBaselineCo2Kg,
    co2SavingsPctVsRoad,
    costBreakdown: {
      baseFreightEur,
      bafEur,
      cafEur,
      thcCustomsEur,
      canalSurchargeEur,
      riskInsuranceEur,
      greenAdjustmentEur,
      totalEur: totalCostEur,
    },
    compatibilityAlerts,
    scoreOutOf10,
    passedCriteriaCount,
    criteriaResults,
    computedLegs,
  };
}
