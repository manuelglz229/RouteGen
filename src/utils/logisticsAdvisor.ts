import type { Ra2IncotermCode } from '../data/ra2Cases';
import type {
  CargoSpec,
  PlacePoint,
  ShipmentLoadType,
  TransportMode,
} from '../types/logistics';
import {
  analyzeCorridorGeography,
  evaluateSimulatorIncotermEligibility,
} from './incotermRouteOverlay';

export type RecommendedPackagingTier = Exclude<ShipmentLoadType, 'auto'>;

export interface SmartLogisticsRecommendation {
  recommendedLoadType: RecommendedPackagingTier;
  recommendedFocusMode: TransportMode | 'all';
  recommendedIncoterm: Ra2IncotermCode;
  alternativeIncoterms: Ra2IncotermCode[];
  packagingLabel: string;
  headline: string;
  rationale: string;
  densityKgPerM3: number;
  containerFillPct20: number;
  containerFillPct40: number;
  truckFillPct: number;
  airChargeableKg: number;
  estimatedKm: number;
  isSpecialtyLoad: boolean;
}

export function evaluateSmartLogisticsAdvisor(params: {
  origin?: PlacePoint | null;
  destination?: PlacePoint | null;
  cargo: CargoSpec;
}): SmartLogisticsRecommendation {
  const { origin, destination, cargo } = params;
  const weightKg = Math.max(1, cargo.weightKg || 1);
  const volumeM3 = Math.max(0.1, cargo.volumeM3 || 0.1);

  const densityKgPerM3 = Math.round(weightKg / volumeM3);
  const containerFillPct20 = Math.round(
    Math.max((volumeM3 / 33) * 100, (weightKg / 22000) * 100)
  );
  const containerFillPct40 = Math.round(
    Math.max((volumeM3 / 67) * 100, (weightKg / 26000) * 100)
  );
  const truckFillPct = Math.round(
    Math.max((volumeM3 / 82) * 100, (weightKg / 24500) * 100)
  );
  const airChargeableKg = Math.round(Math.max(weightKg, volumeM3 * 167));

  const geo = analyzeCorridorGeography(origin, destination, 'auto');
  const estimatedKm = Math.round(geo.directKm);
  const seaPreferred = geo.hasBothEndpoints ? geo.likelyNeedsSeaOrAir : false;
  const longHaulAirThresholdKm = 1350;

  let recommendedLoadType: RecommendedPackagingTier = 'FCL';
  let recommendedFocusMode: TransportMode | 'all' = 'all';
  let packagingLabel = "Contenedor completo FCL";
  let headline = '';
  let rationale = '';

  const fullContainerOrTruck = volumeM3 >= 16 || weightKg >= 11000;
  const smallParcel = weightKg <= 600 && volumeM3 <= 3.2;

  switch (cargo.cargoType) {
    case 'liquid_bulk': {
      recommendedLoadType = 'LIQUID_BULK';
      recommendedFocusMode = seaPreferred ? 'sea' : geo.hasBothEndpoints ? 'road' : 'all';
      packagingLabel = 'Granel líquido · Cisterna / ISO-Tank';
      headline = 'Cisterna o contenedor ISO-Tank dedicado';
      rationale = seaPreferred
        ? `Fluidificación en corredor marítimo (${estimatedKm.toLocaleString('es-ES')} km) con ${weightKg.toLocaleString('es-ES')} kg y ${volumeM3} m³: requiere ISO-Tank certificado o buque cisterna.`
        : `Mercancía líquida a granel (${volumeM3} m³ · ${densityKgPerM3} kg/m³): óptimo en camión cisterna dedicado o ISO-Tank ferroviario/intermodal.`;
      break;
    }

    case 'heavy_bulk': {
      if (weightKg >= 18000 || volumeM3 >= 20) {
        recommendedLoadType = 'DRY_BULK';
        recommendedFocusMode = seaPreferred ? 'sea' : geo.hasBothEndpoints ? 'rail' : 'all';
        packagingLabel = 'Granel sólido · Bodega / Tolva / Bañera';
        headline = 'Operativa a granel sólido sin envasar';
        rationale = `Alta densidad (${densityKgPerM3.toLocaleString('es-ES')} kg/m³) y ${(weightKg / 1000).toFixed(1)} t: la carga directa en bodega granera, vagón tolva o bañera reduce coste de embalaje y manipulación.`;
      } else {
        recommendedLoadType = seaPreferred ? 'FCL' : 'FTL';
        recommendedFocusMode = seaPreferred ? 'sea' : 'road';
        packagingLabel = seaPreferred ? "FCL · Contenedor Heavy-Duty 20'" : 'FTL · Camión completo';
        headline = seaPreferred ? "Contenedor 20' reforzado (peso denso)" : 'Camión completo FTL / volquete';
        rationale = `Peso moderado (${weightKg.toLocaleString('es-ES')} kg) con densidad elevada (${densityKgPerM3} kg/m³): conviene unidad cerrada completa (20' FCL o FTL) por límite de peso por eje antes que volumen.`;
      }
      break;
    }

    case 'oversized': {
      recommendedLoadType = 'BREAKBULK';
      recommendedFocusMode = seaPreferred ? 'sea' : 'road';
      packagingLabel = 'Breakbulk · Carga de proyecto / Flat-Rack';
      headline = 'Transporte especial Breakbulk / Góndola / Flat-Rack';
      rationale = `Mercancía fuera de gálibo o maquinaria pesada (${weightKg.toLocaleString('es-ES')} kg, ${volumeM3} m³): no cabe en furgón estándar y exige trincaje en muelle, grúa o transporte especial.`;
      break;
    }

    case 'automotive': {
      recommendedLoadType = 'RORO';
      recommendedFocusMode = seaPreferred ? 'sea' : 'road';
      packagingLabel = 'Ro-Ro · Carga rodada / Portavehículos';
      headline = 'Buque Ro-Ro (autopista del mar) o portavehículos';
      rationale = `Carga rodada automotriz (${volumeM3} m³ · ${weightKg.toLocaleString('es-ES')} kg): el embarque directo por rampa Ro-Ro o plataforma portavehículos minimiza manipulaciones y daños.`;
      break;
    }

    case 'refrigerated': {
      if (seaPreferred || !geo.hasBothEndpoints || geo.directKm > 2100) {
        recommendedLoadType = 'FCL';
        recommendedFocusMode = 'sea';
        packagingLabel =
          volumeM3 <= 28 && weightKg <= 21000
            ? "FCL · Contenedor Reefer 20'"
            : "FCL · Contenedor Reefer 40' High Cube";
        headline = 'Contenedor frigorífico exclusivo (FCL Reefer)';
        rationale = `La carga congelada/refrigerada nunca debe consolidarse en grupaje LCL/LTL para no romper la cadena de frío; con ${volumeM3} m³ y ${weightKg.toLocaleString('es-ES')} kg requiere equipo Reefer completo.`;
      } else {
        recommendedLoadType = 'FTL';
        recommendedFocusMode = 'road';
        packagingLabel = 'FTL · Semirremolque frigorífico ATP';
        headline = 'Tráiler frigorífico completo puerta a puerta (FTL)';
        rationale = `Corredor continental (${estimatedKm.toLocaleString('es-ES')} km): el camión frigorífico dedicado mantiene temperatura continua de muelle a muelle sin apertura en plataformas cross-dock.`;
      }
      break;
    }

    case 'pharma': {
      if (
        (weightKg <= 4500 && volumeM3 <= 18 && (seaPreferred || !geo.hasBothEndpoints || geo.directKm >= 1100)) ||
        smallParcel
      ) {
        recommendedLoadType = 'AIR_EXPRESS';
        recommendedFocusMode = 'air';
        packagingLabel = 'Air Express · Envío aéreo GDP prioritario';
        headline = 'Aéreo Express con control térmico GDP';
        rationale = `Farma/Biotech de ${weightKg.toLocaleString('es-ES')} kg (tasable aéreo ${airChargeableKg.toLocaleString('es-ES')} kg): prima minimizar tránsito y excursiones térmicas frente a escalas largas.`;
      } else {
        recommendedLoadType = seaPreferred ? 'FCL' : 'FTL';
        recommendedFocusMode = seaPreferred ? 'sea' : 'road';
        packagingLabel = seaPreferred ? "FCL · Reefer GDP exclusivo" : 'FTL · Frigorífico GDP dedicado';
        headline = 'Unidad completa exclusiva con trazabilidad GDP';
        rationale = `Volumen relevante (${volumeM3} m³, ${weightKg.toLocaleString('es-ES')} kg) para farma: unidad completa precintada para evitar manipulaciones intermedias.`;
      }
      break;
    }

    case 'high_value': {
      if (
        (weightKg <= 5000 && volumeM3 <= 20 && (seaPreferred || !geo.hasBothEndpoints || geo.directKm > 1000)) ||
        smallParcel
      ) {
        recommendedLoadType = 'AIR_EXPRESS';
        recommendedFocusMode = 'air';
        packagingLabel = 'Air Express · ULD prioritario de alta seguridad';
        headline = 'Aéreo Express prioritario (menor exposición en tránsito)';
        rationale = `Alto valor con ${weightKg.toLocaleString('es-ES')} kg (peso tasable ${airChargeableKg.toLocaleString('es-ES')} kg): el aéreo reduce drásticamente el lead time y las paradas intermedias.`;
      } else {
        recommendedLoadType = seaPreferred ? 'FCL' : 'FTL';
        recommendedFocusMode = seaPreferred ? 'sea' : 'road';
        packagingLabel = seaPreferred ? "FCL · Contenedor precintado" : 'FTL · Camión dedicado precintado';
        headline = 'Unidad completa exclusiva precintada';
        rationale = `Lote de ${volumeM3} m³ y ${weightKg.toLocaleString('es-ES')} kg: el envío dedicado (sin grupaje) protege la integridad y el seguro de la carga.`;
      }
      break;
    }

    case 'perishable': {
      if (seaPreferred && weightKg <= 12000 && volumeM3 <= 32) {
        recommendedLoadType = 'AIR_EXPRESS';
        recommendedFocusMode = 'air';
        packagingLabel = 'Air Express · Perecedero prioritario';
        headline = 'Aéreo Express para preservar vida útil comercial';
        rationale = `Corredor largo/ultramar (${estimatedKm.toLocaleString('es-ES')} km) con ${weightKg.toLocaleString('es-ES')} kg de producto fresco: el tránsito marítimo comprometería la frescura del lote.`;
      } else if (seaPreferred) {
        recommendedLoadType = 'FCL';
        recommendedFocusMode = 'sea';
        packagingLabel = "FCL · Contenedor Reefer atmósfera controlada";
        headline = 'Contenedor frigorífico FCL completo';
        rationale = `Volumen industrial (${volumeM3} m³ / ${weightKg.toLocaleString('es-ES')} kg) en ruta marítima: el contenedor Reefer exclusivo equilibra frescura y coste por tonelada.`;
      } else {
        recommendedLoadType = fullContainerOrTruck ? 'FTL' : 'LTL';
        recommendedFocusMode = 'road';
        packagingLabel = fullContainerOrTruck ? 'FTL · Tráiler refrigerado directo' : 'LTL · Paletería fresca rápida';
        headline = fullContainerOrTruck ? 'Camión directo refrigerado (FTL)' : 'Grupaje terrestre rápido en frío';
        rationale = `Corredor terrestre (${estimatedKm.toLocaleString('es-ES')} km): la carretera directa minimiza esperas en terminal y preserva la vida útil del producto.`;
      }
      break;
    }

    case 'hazmat': {
      if (seaPreferred) {
        recommendedLoadType = fullContainerOrTruck ? 'FCL' : 'LCL';
        recommendedFocusMode = 'sea';
        packagingLabel = fullContainerOrTruck ? "FCL · Contenedor IMDG exclusivo" : 'LCL · Consolidado IMDG compatible';
        headline = fullContainerOrTruck ? 'Contenedor FCL exclusivo bajo norma IMDG' : 'Consolidado IMDG controlado (LCL)';
        rationale = `Mercancía peligrosa (ADR/IMDG): restringida en transporte aéreo estándar; la vía marítima (${estimatedKm.toLocaleString('es-ES')} km) garantiza cumplimiento normativo seguro.`;
      } else {
        recommendedLoadType = fullContainerOrTruck || volumeM3 >= 10 ? 'FTL' : 'LTL';
        recommendedFocusMode = 'road';
        packagingLabel = recommendedLoadType === 'FTL' ? 'FTL · Camión ADR dedicado' : 'LTL · Paletería ADR homologada';
        headline = recommendedLoadType === 'FTL' ? 'Transporte directo ADR en camión completo' : 'Distribución terrestre ADR';
        rationale = `Carga peligrosa ADR de ${weightKg.toLocaleString('es-ES')} kg / ${volumeM3} m³: el transporte dedicado evita incompatibilidades de segregación con otras cargas.`;
      }
      break;
    }

    case 'general':
    default: {
      if (smallParcel && (!geo.hasBothEndpoints || geo.directKm >= longHaulAirThresholdKm || seaPreferred)) {
        recommendedLoadType = 'AIR_EXPRESS';
        recommendedFocusMode = 'air';
        packagingLabel = 'Air Express · Paquetería / ULD aéreo';
        headline = 'Aéreo Express (lote compacto de larga distancia)';
        rationale = `Envío ligero/compacto (${weightKg.toLocaleString('es-ES')} kg, ${volumeM3} m³, tasable ${airChargeableKg.toLocaleString('es-ES')} kg): en distancias largas compensa frente a gastos fijos portuarios LCL.`;
      } else if (seaPreferred) {
        if (fullContainerOrTruck) {
          recommendedLoadType = 'FCL';
          recommendedFocusMode = 'sea';
          const units =
            volumeM3 <= 33 && weightKg <= 22000
              ? "1 × 20'"
              : volumeM3 <= 67 && weightKg <= 26000
                ? "1 × 40'"
                : `${Math.max(Math.ceil(volumeM3 / 67), Math.ceil(weightKg / 26000))} × 40'`;
          packagingLabel = `FCL · Contenedor completo (${units})`;
          headline = `Contenedor marítimo exclusivo FCL (${units})`;
          rationale = `Ocupación estimada ${Math.min(100, containerFillPct20)}% de 20' (${volumeM3} m³ · ${weightKg.toLocaleString('es-ES')} kg) en corredor marítimo (${estimatedKm.toLocaleString('es-ES')} km): FCL optimiza coste unitario y evita desconsolidación CFS.`;
        } else {
          recommendedLoadType = 'LCL';
          recommendedFocusMode = 'sea';
          packagingLabel = 'LCL · Grupaje marítimo consolidado';
          headline = 'Grupaje marítimo LCL (carga parcial)';
          rationale = `Volumen parcial (${volumeM3} m³, ${weightKg.toLocaleString('es-ES')} kg; ocupación 20' ${containerFillPct20}%): consolidar en contenedor compartido LCL evita pagar un contenedor vacío.`;
        }
      } else {
        if (fullContainerOrTruck) {
          recommendedLoadType = 'FTL';
          recommendedFocusMode = 'road';
          packagingLabel = 'FTL · Camión tráiler completo';
          headline = 'Tráiler completo puerta a puerta (FTL)';
          rationale = `Ocupación de tráiler ${Math.min(100, truckFillPct)}% (${volumeM3} m³ · ${weightKg.toLocaleString('es-ES')} kg) en corredor continental (${estimatedKm.toLocaleString('es-ES')} km): FTL ofrece entrega directa sin transbordos.`;
        } else {
          recommendedLoadType = 'LTL';
          recommendedFocusMode = 'road';
          packagingLabel = 'LTL · Grupaje terrestre en palés';
          headline = 'Grupaje terrestre paletizado (LTL)';
          rationale = `Envío parcial (${volumeM3} m³, ${weightKg.toLocaleString('es-ES')} kg · ocupación camión ${truckFillPct}%): el grupaje LTL optimiza tarifa pagando solo por metros lineales/palés ocupados.`;
        }
      }
      break;
    }
  }

  // Determine optimal Incoterm 2020 consistent with recommendedLoadType, focusMode, and corridor customs border
  const eligibility = evaluateSimulatorIncotermEligibility({
    origin,
    destination,
    loadType: recommendedLoadType,
    focusMode: recommendedFocusMode,
  });

  const candidateOrder: Ra2IncotermCode[] =
    recommendedLoadType === 'AIR_EXPRESS'
      ? ['CIP', 'CPT', 'FCA', 'DAP']
      : recommendedLoadType === 'DRY_BULK' ||
          recommendedLoadType === 'LIQUID_BULK' ||
          recommendedLoadType === 'BREAKBULK'
        ? seaPreferred
          ? ['FOB', 'CIF', 'CFR', 'FCA', 'DAP']
          : ['FCA', 'CPT', 'DAP', 'EXW']
        : recommendedLoadType === 'FCL' || recommendedLoadType === 'LCL' || recommendedLoadType === 'RORO'
          ? ['FCA', 'CIP', 'FOB', 'CIF', 'DAP']
          : geo.crossesCustomsBorder
            ? ['FCA', 'DAP', 'CPT', 'CIP']
            : ['DAP', 'FCA', 'CPT', 'EXW'];

  const validIncoterms = candidateOrder.filter((c) => eligibility.byCode[c]?.allowed);
  const recommendedIncoterm: Ra2IncotermCode = validIncoterms[0] || 'FCA';
  const alternativeIncoterms = validIncoterms.slice(1, 3);

  const isSpecialtyLoad =
    recommendedLoadType === 'DRY_BULK' ||
    recommendedLoadType === 'LIQUID_BULK' ||
    recommendedLoadType === 'BREAKBULK' ||
    recommendedLoadType === 'RORO';

  return {
    recommendedLoadType,
    recommendedFocusMode,
    recommendedIncoterm,
    alternativeIncoterms,
    packagingLabel,
    headline,
    rationale,
    densityKgPerM3,
    containerFillPct20,
    containerFillPct40,
    truckFillPct,
    airChargeableKg,
    estimatedKm,
    isSpecialtyLoad,
  };
}
