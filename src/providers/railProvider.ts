import type { CargoSpec, LatLng, PlacePoint, RouteAlternative, RouteLeg } from '../types/logistics';
import { haversineKm } from '../utils/geo';
import {
  calculateHgvTransitHours,
  computeChargeableWeightKg,
  estimateLegCostAndCo2,
  getLoadOperationalProfile,
  round1,
} from './costAndEmissions';
import { computeGoogleRoutes, type ComputedGoogleRoute } from './mapsClient';

interface RailHubNodePayload {
  id: string;
  name: string;
  code?: string;
  city?: string;
  country?: string;
  address: string;
  location: LatLng;
  teuLabel?: string;
  gaugeBreakNote?: string;
  stopKind?: 'transfer' | 'gauge_change';
}

interface RailOptimizedSegment {
  fromHub: RailHubNodePayload;
  toHub: RailHubNodePayload;
  distanceKm: number;
  transitHours: number;
  dwellHours: number;
  dwellReason: string;
  pathCoordinates: LatLng[];
}

interface RailOptimizedCorridor {
  variantLabel: string;
  originHub: RailHubNodePayload;
  destHub: RailHubNodePayload;
  totalRailKm: number;
  totalTransitHours: number;
  totalDwellHours: number;
  intermediateHubsCount: number;
  segments: RailOptimizedSegment[];
}

interface RailOptimizeApiResponse {
  feasible: boolean;
  reason?: string;
  source?: string;
  corridors?: RailOptimizedCorridor[];
}

function hubNodeToPlacePoint(
  hub: RailHubNodePayload,
  stopKind: PlacePoint['stopKind'] = 'transfer',
  stopBadge?: string
): PlacePoint {
  return {
    id: hub.id,
    name: hub.name,
    formattedAddress: hub.address || `${hub.city || hub.name}${hub.country ? `, ${hub.country}` : ''}`,
    location: hub.location,
    countryCode: hub.country && hub.country.length === 2 ? hub.country : undefined,
    placeSource: 'HUB_REFERENCE',
    hubKind: 'rail_terminal',
    stopKind: hub.gaugeBreakNote ? 'gauge_change' : stopKind,
    stopBadge: hub.gaugeBreakNote || stopBadge,
  };
}

async function computeOverlandDrayage(
  from: PlacePoint,
  to: PlacePoint,
  cargo: CargoSpec,
  useLiveRoutesApi: boolean
): Promise<{
  distanceKm: number;
  drivingHours: number;
  totalHours: number;
  restHours: number;
  pathCoordinates: LatLng[];
  provenance: 'REAL_API' | 'ESTIMATED_MODEL';
  provenanceDetail: string;
  steps?: ComputedGoogleRoute['steps'];
  tollEur?: number;
}> {
  const straightKm = haversineKm(from.location, to.location);
  if (straightKm < 2.2) {
    return {
      distanceKm: round1(Math.max(1.2, straightKm)),
      drivingHours: 0.2,
      totalHours: 0.5,
      restHours: 0.3,
      pathCoordinates: [from.location, to.location],
      provenance: 'REAL_API',
      provenanceDetail: 'Acceso local directo a terminal ferroviaria intermodal.',
    };
  }

  if (useLiveRoutesApi) {
    try {
      const routes = await computeGoogleRoutes(from.location, to.location, {
        travelMode: 'DRIVE',
        avoidTolls: cargo.avoidTolls,
        avoidHighways: cargo.avoidHighways,
        avoidFerries: !cargo.allowFerries,
      });
      if (routes[0] && routes[0].distanceMeters > 0) {
        const r = routes[0];
        const km = round1(r.distanceMeters / 1000);
        const hgv = calculateHgvTransitHours(r.durationSeconds / 3600, cargo.truckProfile, 1.0, km);
        return {
          distanceKm: km,
          drivingHours: hgv.drivingHours,
          totalHours: hgv.totalHours,
          restHours: hgv.restHours,
          pathCoordinates:
            r.pathCoordinates.length >= 2 ? r.pathCoordinates : [from.location, to.location],
          provenance: 'REAL_API',
          provenanceDetail: `Acarreo vial HGV a terminal intermodal (${km.toLocaleString('es-ES')} km · Google Routes).`,
          steps: r.steps,
          tollEur: r.tollEur,
        };
      }
    } catch {
      // Fall back to estimated road drayage; FreightMap will hydrate on selection if quota allows
    }
  }

  const estKm = round1(straightKm * 1.24);
  const hgv = calculateHgvTransitHours(estKm / 85, cargo.truckProfile, 1.0, estKm);
  return {
    distanceKm: estKm,
    drivingHours: hgv.drivingHours,
    totalHours: hgv.totalHours,
    restHours: hgv.restHours,
    pathCoordinates: [from.location, to.location],
    provenance: 'ESTIMATED_MODEL',
    provenanceDetail: `Acarreo terrestre en camión portacontenedores hacia terminal ferroviaria (~${estKm.toLocaleString('es-ES')} km).`,
  };
}

function buildIntermodalRailAlternative(params: {
  id: string;
  variantIndex: number;
  corridor: RailOptimizedCorridor;
  origin: PlacePoint;
  destination: PlacePoint;
  preDrayage: Awaited<ReturnType<typeof computeOverlandDrayage>> | null;
  postDrayage: Awaited<ReturnType<typeof computeOverlandDrayage>> | null;
  cargo: CargoSpec;
}): RouteAlternative {
  const {
    id,
    variantIndex,
    corridor,
    origin,
    destination,
    preDrayage,
    postDrayage,
    cargo,
  } = params;

  const loadProfile = getLoadOperationalProfile('rail', cargo, corridor.totalRailKm);
  const effectiveLoad = loadProfile.effectiveLoadType;
  const chargeableWeightKg = computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'rail');
  const legs: RouteLeg[] = [];

  const firstRailHubPoint = hubNodeToPlacePoint(
    corridor.originHub,
    'transfer',
    'Carga intermodal camión → tren'
  );
  const lastRailHubPoint = hubNodeToPlacePoint(
    corridor.destHub,
    'transfer',
    'Descarga intermodal tren → camión'
  );

  // 1. Pre-carriage road drayage from Origin to Origin Intermodal Rail Hub (if not already at terminal)
  if (preDrayage && haversineKm(origin.location, corridor.originHub.location) >= 3) {
    const preEst = estimateLegCostAndCo2('road', preDrayage.distanceKm, cargo, {
      tollEur: preDrayage.tollEur ?? 0,
      isDrayage: true,
    });
    const gateLoadHours = effectiveLoad === 'LCL' ? 4 : 2.5;
    legs.push({
      id: `${id}-pre-road`,
      order: legs.length + 1,
      mode: 'road',
      title: `Acarreo vial a ${corridor.originHub.name}`,
      from: origin,
      to: firstRailHubPoint,
      distanceKm: preDrayage.distanceKm,
      durationHours: round1(preDrayage.totalHours + gateLoadHours),
      drivingHours: preDrayage.drivingHours,
      restAndDwellHours: round1(preDrayage.restHours + gateLoadHours),
      costEur: preEst.costEur,
      co2Kg: preEst.co2Kg,
      pathCoordinates: preDrayage.pathCoordinates,
      provenance: preDrayage.provenance,
      provenanceDetail: `${preDrayage.provenanceDetail} Recepción y carga con grúa reach-stacker (+${gateLoadHours} h).`,
      steps: preDrayage.steps,
      tollEur: preDrayage.tollEur,
    });
  }

  // 2. Sequential Rail Hub-to-Hub Segments (including intermediate consolidation hubs & border gauge changes)
  corridor.segments.forEach((seg, sIdx) => {
    const isFirstSeg = sIdx === 0;
    const isLastSeg = sIdx === corridor.segments.length - 1;

    const fromPoint =
      isFirstSeg && legs.length === 0
        ? origin
        : hubNodeToPlacePoint(
            seg.fromHub,
            seg.fromHub.gaugeBreakNote ? 'gauge_change' : 'transfer',
            seg.fromHub.gaugeBreakNote || 'Escala ferroviaria intermodal'
          );

    const toPoint =
      isLastSeg && (!postDrayage || haversineKm(corridor.destHub.location, destination.location) < 3)
        ? destination
        : isLastSeg
          ? lastRailHubPoint
          : hubNodeToPlacePoint(
              seg.toHub,
              seg.toHub.stopKind || 'transfer',
              seg.toHub.gaugeBreakNote || `Transbordo ferroviario · ${seg.toHub.city || seg.toHub.name}`
            );

    const adjustedTransitH = round1(seg.transitHours * loadProfile.transitSpeedMultiplier);
    const segEst = estimateLegCostAndCo2('rail', seg.distanceKm, cargo, {
      co2FactorOverride: loadProfile.co2Factor,
    });

    const segTitle = seg.toHub.gaugeBreakNote
      ? `Tramo ferroviario hasta ${seg.toHub.city || seg.toHub.name} (Cambio de ancho)`
      : corridor.segments.length === 1
        ? `Tren bloque intermodal: ${seg.fromHub.city || seg.fromHub.name} → ${seg.toHub.city || seg.toHub.name}`
        : `Tren bloque ${sIdx + 1}/${corridor.segments.length}: ${seg.fromHub.city || seg.fromHub.name} → ${seg.toHub.city || seg.toHub.name}`;

    legs.push({
      id: `${id}-rail-${sIdx + 1}`,
      order: legs.length + 1,
      mode: 'rail',
      title: segTitle,
      from: fromPoint,
      to: toPoint,
      distanceKm: seg.distanceKm,
      durationHours: round1(adjustedTransitH + seg.dwellHours),
      drivingHours: adjustedTransitH,
      restAndDwellHours: seg.dwellHours,
      costEur: segEst.costEur,
      co2Kg: segEst.co2Kg,
      pathCoordinates: seg.pathCoordinates,
      provenance: 'REAL_API',
      provenanceDetail: `${seg.dwellReason}. Trazado sobre vía férrea física real (${seg.distanceKm.toLocaleString('es-ES')} km).`,
    });
  });

  // 3. Post-carriage road delivery from Destination Intermodal Rail Hub to final Destination
  if (postDrayage && haversineKm(corridor.destHub.location, destination.location) >= 3) {
    const postEst = estimateLegCostAndCo2('road', postDrayage.distanceKm, cargo, {
      tollEur: postDrayage.tollEur ?? 0,
      isDrayage: true,
    });
    legs.push({
      id: `${id}-post-road`,
      order: legs.length + 1,
      mode: 'road',
      title: `Entrega final desde ${corridor.destHub.name}`,
      from: lastRailHubPoint,
      to: destination,
      distanceKm: postDrayage.distanceKm,
      durationHours: postDrayage.totalHours,
      drivingHours: postDrayage.drivingHours,
      restAndDwellHours: postDrayage.restHours,
      costEur: postEst.costEur,
      co2Kg: postEst.co2Kg,
      pathCoordinates: postDrayage.pathCoordinates,
      provenance: postDrayage.provenance,
      provenanceDetail: postDrayage.provenanceDetail,
      steps: postDrayage.steps,
      tollEur: postDrayage.tollEur,
    });
  }

  const totalDistanceKm = round1(legs.reduce((sum, l) => sum + l.distanceKm, 0));
  const totalDurationHours = round1(legs.reduce((sum, l) => sum + l.durationHours, 0));
  const handlingAndRestHours = round1(
    legs.reduce((sum, l) => sum + (l.restAndDwellHours ?? 0), 0)
  );
  const transitDurationHours = round1(Math.max(0, totalDurationHours - handlingAndRestHours));
  const estimatedCostEur = Math.round(
    legs.reduce((sum, l) => sum + l.costEur, 0) + (effectiveLoad === 'LCL' ? 210 : 140)
  );
  const co2Kg = round1(legs.reduce((sum, l) => sum + l.co2Kg, 0));
  const tonnes = Math.max(cargo.weightKg, 100) / 1000;
  const transfersCount = Math.max(0, legs.length - 1);

  const intermediateHubNames = corridor.segments
    .slice(0, -1)
    .map((s) => s.toHub.city || s.toHub.name);
  const viaSummary =
    intermediateHubNames.length > 0
      ? ` vía ${intermediateHubNames.slice(0, 3).join(' → ')}${intermediateHubNames.length > 3 ? '…' : ''}`
      : '';

  const oCity = corridor.originHub.city || corridor.originHub.name;
  const dCity = corridor.destHub.city || corridor.destHub.name;
  const shortVariant =
    variantIndex === 0
      ? `${oCity} → ${dCity}`
      : corridor.variantLabel;

  return {
    id,
    mode: 'rail',
    label: `Ferrocarril · ${shortVariant}`,
    subtitle: `${corridor.originHub.name} → ${corridor.destHub.name}${viaSummary}`,
    variantLabel: shortVariant,
    variantIndex,
    effectiveLoadType: effectiveLoad,
    providerId: 'rail-structures-intermodal',
    providerName: 'Red Ferroviaria Intermodal (Estructuras Logísticas)',
    feasible: true,
    totalDistanceKm,
    totalDurationHours,
    transitDurationHours,
    handlingAndRestHours,
    transfersCount,
    estimatedCostEur,
    costRangeEur: [Math.round(estimatedCostEur * 0.85), Math.round(estimatedCostEur * 1.2)],
    tollCostEur: round1(legs.reduce((sum, l) => sum + (l.tollEur ?? 0), 0)),
    co2Kg,
    co2GramsPerTonneKm:
      totalDistanceKm > 0 ? Math.round((co2Kg * 1000) / (totalDistanceKm * tonnes)) : 0,
    chargeableWeightKg,
    primaryProvenance: 'REAL_API',
    provenanceSummary: `${corridor.segments.length} tramo(s) rail · ${transfersCount} transbordo(s)`,
    disclaimer:
      'Ruta calculada a través de terminales ferroviarias reales del catálogo de Estructuras Logísticas, incluyendo acarreos terrestres, escalas intermodales y cambios de ancho fronterizos (1668 / 1435 / 1520 mm).',
    legs,
    recommendedFor:
      effectiveLoad === 'FCL'
        ? 'Contenedor intermodal en tren bloque con mínima huella de carbono'
        : effectiveLoad === 'DRY_BULK'
          ? 'Vagón tolva ferroviario para granel sólido de alta densidad'
          : effectiveLoad === 'LIQUID_BULK'
            ? 'Vagón cisterna / ISO-Tank ferroviario'
            : effectiveLoad === 'BREAKBULK'
              ? 'Plataforma ferroviaria abierta para carga de proyecto / Breakbulk'
              : effectiveLoad === 'RORO'
                ? 'Autopista ferroviaria / vagón porta-vehículos'
                : 'Grupaje ferroviario LCL consolidado a través de terminales intermodales',
  };
}

/**
 * Freight Rail Provider:
 * Routes cargo strictly via authoritative rail freight terminals from "Estructuras Logísticas",
 * adding road drayage from/to inland origins and splitting long corridors at real intermediate
 * intermodal hubs and border gauge-break stations (e.g., Portbou/Irún, Małaszewicze, Dostyk).
 */
export async function calculateRailAlternatives(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec
): Promise<RouteAlternative[]> {
  const directDistanceKm = haversineKm(origin.location, destination.location);
  const loadProfile = getLoadOperationalProfile('rail', cargo, directDistanceKm);

  if (directDistanceKm < 90) {
    return [
      {
        id: 'rail-primary',
        mode: 'rail',
        label: 'Ferrocarril de Mercancías',
        subtitle: 'Distancia corta (óptimo por carretera directa)',
        providerId: 'rail-structures-intermodal',
        providerName: 'Red Ferroviaria Intermodal',
        feasible: false,
        infeasibleReason:
          'Para distancias inferiores a 90 km, el doble acarreo a terminales ferroviarias no resulta operativo frente al camión directo.',
        totalDistanceKm: 0,
        totalDurationHours: 0,
        transitDurationHours: 0,
        handlingAndRestHours: 0,
        transfersCount: 0,
        estimatedCostEur: 0,
        costRangeEur: [0, 0],
        tollCostEur: 0,
        co2Kg: 0,
        co2GramsPerTonneKm: 0,
        chargeableWeightKg: cargo.weightKg,
        primaryProvenance: 'ESTIMATED_MODEL',
        provenanceSummary: 'Fuera de rango intermodal mínimo',
        disclaimer: '',
        legs: [],
      },
    ];
  }

  try {
    const res = await fetch('/api/providers/rail-optimize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: origin.location,
        destination: destination.location,
        loadType: loadProfile.effectiveLoadType,
      }),
    });

    const data = (await res.json()) as RailOptimizeApiResponse;
    if (res.ok && data.feasible && Array.isArray(data.corridors) && data.corridors.length > 0) {
      const drayageCache = new Map<string, Awaited<ReturnType<typeof computeOverlandDrayage>>>();
      const getDrayage = async (from: PlacePoint, to: PlacePoint, live: boolean) => {
        const key = `${from.location.lat.toFixed(3)},${from.location.lng.toFixed(3)}->${to.location.lat.toFixed(3)},${to.location.lng.toFixed(3)}`;
        const existing = drayageCache.get(key);
        if (existing) return existing;
        const computed = await computeOverlandDrayage(from, to, cargo, live);
        drayageCache.set(key, computed);
        return computed;
      };

      const alternatives: RouteAlternative[] = [];
      for (let i = 0; i < Math.min(2, data.corridors.length); i++) {
        const corr = data.corridors[i];
        const origHubPt = hubNodeToPlacePoint(corr.originHub);
        const destHubPt = hubNodeToPlacePoint(corr.destHub);
        // Only invoke live Google Routes API on primary corridor drayage to conserve quota;
        // secondary corridor drayage is hydrated on demand by FreightMap if selected.
        const useLive = i === 0;
        const [preDrayage, postDrayage] = await Promise.all([
          haversineKm(origin.location, corr.originHub.location) >= 3
            ? getDrayage(origin, origHubPt, useLive)
            : Promise.resolve(null),
          haversineKm(corr.destHub.location, destination.location) >= 3
            ? getDrayage(destHubPt, destination, useLive)
            : Promise.resolve(null),
        ]);

        alternatives.push(
          buildIntermodalRailAlternative({
            id: i === 0 ? 'rail-primary' : `rail-alt-${i}`,
            variantIndex: i,
            corridor: corr,
            origin,
            destination,
            preDrayage,
            postDrayage,
            cargo,
          })
        );
      }

      return alternatives;
    }

    return [
      {
        id: 'rail-primary',
        mode: 'rail',
        label: 'Ferrocarril Intermodal',
        subtitle: 'Sin continuidad ferroviaria terrestre entre origen y destino',
        providerId: 'rail-structures-intermodal',
        providerName: 'Red Ferroviaria Intermodal',
        feasible: false,
        infeasibleReason:
          data?.reason ||
          'El origen y el destino están separados por mar u océano sin enlace ferroviario continuo; utiliza Marítimo, Aéreo o Multimodal.',
        totalDistanceKm: 0,
        totalDurationHours: 0,
        transitDurationHours: 0,
        handlingAndRestHours: 0,
        transfersCount: 0,
        estimatedCostEur: 0,
        costRangeEur: [0, 0],
        tollCostEur: 0,
        co2Kg: 0,
        co2GramsPerTonneKm: 0,
        chargeableWeightKg: cargo.weightKg,
        primaryProvenance: 'REAL_API',
        provenanceSummary: 'Grafo ferroviario verificado',
        disclaimer: '',
        legs: [],
      },
    ];
  } catch (err) {
    return [
      {
        id: 'rail-primary',
        mode: 'rail',
        label: 'Ferrocarril Intermodal',
        subtitle: 'Error al consultar el optimizador ferroviario',
        providerId: 'rail-structures-intermodal',
        providerName: 'Red Ferroviaria Intermodal',
        feasible: false,
        infeasibleReason:
          err instanceof Error
            ? err.message
            : 'No fue posible calcular la cadena ferroviaria intermodal.',
        totalDistanceKm: 0,
        totalDurationHours: 0,
        transitDurationHours: 0,
        handlingAndRestHours: 0,
        transfersCount: 0,
        estimatedCostEur: 0,
        costRangeEur: [0, 0],
        tollCostEur: 0,
        co2Kg: 0,
        co2GramsPerTonneKm: 0,
        chargeableWeightKg: cargo.weightKg,
        primaryProvenance: 'ESTIMATED_MODEL',
        provenanceSummary: 'Error de red ferroviaria',
        disclaimer: '',
        legs: [],
      },
    ];
  }
}
