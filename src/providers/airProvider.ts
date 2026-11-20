import type { CargoSpec, PlacePoint, RouteAlternative, RouteLeg } from '../types/logistics';
import { haversineKm, interpolateGreatCircle } from '../utils/geo';
import {
  calculateHgvTransitHours,
  computeChargeableWeightKg,
  estimateLegCostAndCo2,
  getLoadOperationalProfile,
  round1,
} from './costAndEmissions';
import { computeGoogleRoutes, discoverLogisticsHub, type ComputedGoogleRoute } from './mapsClient';

interface ApiAirportNode {
  iata: string;
  name: string;
  city: string;
  country: string;
  countryCode?: string;
  lat: number;
  lng: number;
}

interface AirPlanSegment {
  from: ApiAirportNode;
  to: ApiAirportNode;
  airlines: string[];
  distanceKm?: number;
  durationMinutes?: number;
}

interface AirPlanOption {
  connectionType: 'direct' | 'one_stop';
  originAirport: ApiAirportNode;
  stopoverAirport?: ApiAirportNode;
  destinationAirport: ApiAirportNode;
  segments: AirPlanSegment[];
}

interface AirRouteApiResponse {
  feasible: boolean;
  reason?: string;
  source?: 'AVIATIONSTACK_API' | 'UPDATED_AIRLINE_ROUTES' | 'OPENFLIGHTS_NETWORK';
  connectionType?: 'direct' | 'one_stop';
  originAirport?: ApiAirportNode;
  stopoverAirport?: ApiAirportNode;
  destinationAirport?: ApiAirportNode;
  segments?: AirPlanSegment[];
  alternatives?: AirPlanOption[];
}

function toAirportPlacePoint(a: ApiAirportNode, prefix: string): PlacePoint {
  return {
    id: `${prefix}-${a.iata}`,
    name: `${a.iata} · ${a.name}`,
    formattedAddress: [a.city, a.country].filter(Boolean).join(', '),
    location: { lat: a.lat, lng: a.lng },
    placeSource: 'GOOGLE_PLACES',
    hubKind: 'airport',
  };
}

export async function calculateAirAlternatives(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec
): Promise<RouteAlternative[]> {
  const directKm = haversineKm(origin.location, destination.location);

  if (directKm < 250) {
    return [
      {
        id: 'air-primary',
        mode: 'air',
        label: 'Aéreo (Air Cargo)',
        subtitle: 'Distancia insuficiente para carga aérea',
        providerId: 'air-modular-adapter',
        providerName: 'Red Aérea OpenFlights / Aviationstack',
        feasible: false,
        infeasibleReason:
          'Para trayectos inferiores a 250 km, los tiempos de inspección aeroportuaria superan al transporte directo por carretera.',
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
        chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'air'),
        primaryProvenance: 'REAL_API',
        provenanceSummary: 'Validación de distancia mínima aérea',
        disclaimer: 'Trayecto demasiado corto para flete aéreo.',
        legs: [],
      },
    ];
  }

  let apiPlan: AirRouteApiResponse | null = null;
  try {
    const res = await fetch('/api/providers/air-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: origin.location,
        destination: destination.location,
      }),
    });
    if (res.ok) {
      apiPlan = (await res.json()) as AirRouteApiResponse;
    }
  } catch {
    apiPlan = null;
  }

  if (apiPlan && !apiPlan.feasible) {
    return [
      {
        id: 'air-primary',
        mode: 'air',
        label: 'Aéreo (Air Cargo)',
        subtitle: 'Sin conexión aérea comercial verificada',
        providerId: 'air-modular-adapter',
        providerName: 'Red Aérea OpenFlights / Aviationstack',
        feasible: false,
        infeasibleReason:
          apiPlan.reason ||
          'No se encontraron rutas aéreas reales directas ni con 1 escala entre aeropuertos cercanos.',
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
        chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'air'),
        primaryProvenance: 'REAL_API',
        provenanceSummary: 'Verificado contra red de rutas aéreas reales',
        disclaimer: 'Sin ruta aérea comercial disponible en los aeropuertos próximos.',
        legs: [],
      },
    ];
  }

  const optionsToBuild: Array<{
    isVerified: boolean;
    sourceLabel: string;
    originAirport: PlacePoint;
    destAirport: PlacePoint;
    stopoverAirport: PlacePoint | null;
    segments: Array<{
      from: PlacePoint;
      to: PlacePoint;
      airlines: string[];
      distanceKm?: number;
      durationMinutes?: number;
    }>;
  }> = [];

  if (apiPlan?.feasible) {
    const rawOptions: AirPlanOption[] =
      Array.isArray(apiPlan.alternatives) && apiPlan.alternatives.length > 0
        ? apiPlan.alternatives
        : apiPlan.originAirport && apiPlan.destinationAirport && apiPlan.segments?.length
          ? [
              {
                connectionType: apiPlan.connectionType || 'direct',
                originAirport: apiPlan.originAirport,
                stopoverAirport: apiPlan.stopoverAirport,
                destinationAirport: apiPlan.destinationAirport,
                segments: apiPlan.segments,
              },
            ]
          : [];

    const sourceLabel =
      apiPlan.source === 'AVIATIONSTACK_API'
        ? 'Red Aérea en Vivo'
        : apiPlan.source === 'UPDATED_AIRLINE_ROUTES'
          ? 'Red Aérea Actualizada'
          : 'Red Aérea Comercial';

    for (const opt of rawOptions.slice(0, 3)) {
      optionsToBuild.push({
        isVerified: true,
        sourceLabel,
        originAirport: toAirportPlacePoint(opt.originAirport, 'air-orig'),
        destAirport: toAirportPlacePoint(opt.destinationAirport, 'air-dest'),
        stopoverAirport: opt.stopoverAirport ? toAirportPlacePoint(opt.stopoverAirport, 'air-hub') : null,
        segments: opt.segments.map((seg) => ({
          from: toAirportPlacePoint(seg.from, 'air-seg-from'),
          to: toAirportPlacePoint(seg.to, 'air-seg-to'),
          airlines: seg.airlines || [],
          distanceKm: seg.distanceKm,
          durationMinutes: seg.durationMinutes,
        })),
      });
    }
  }

  if (optionsToBuild.length === 0) {
    const [oHub, dHub] = await Promise.all([
      discoverLogisticsHub(origin, 'airport'),
      discoverLogisticsHub(destination, 'airport'),
    ]);
    optionsToBuild.push({
      isVerified: false,
      sourceLabel: 'Places API + Geodésico',
      originAirport: oHub,
      destAirport: dHub,
      stopoverAirport: null,
      segments: [{ from: oHub, to: dHub, airlines: [] }],
    });
  }

  // Deduplicate road drayage calls across shared origin/destination airports
  const drayageCache = new Map<string, ComputedGoogleRoute | undefined>();
  const getDrayage = async (from: PlacePoint['location'], to: PlacePoint['location']) => {
    const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
    if (drayageCache.has(key)) return drayageCache.get(key);
    const routes = await computeGoogleRoutes(from, to, {
      travelMode: 'DRIVE',
      avoidTolls: cargo.avoidTolls,
    }).catch(() => []);
    drayageCache.set(key, routes[0]);
    return routes[0];
  };

  const results: RouteAlternative[] = [];
  const loadProfile = getLoadOperationalProfile('air', cargo, directKm);
  const tonnes = Math.max(cargo.weightKg, 100) / 1000;

  for (let idx = 0; idx < optionsToBuild.length; idx++) {
    const opt = optionsToBuild[idx];
    if (
      opt.originAirport.id === opt.destAirport.id ||
      haversineKm(opt.originAirport.location, opt.destAirport.location) < 120
    ) {
      continue;
    }

    const [pre, post] = await Promise.all([
      getDrayage(origin.location, opt.originAirport.location),
      getDrayage(opt.destAirport.location, destination.location),
    ]);

    const preKm = pre
      ? round1(pre.distanceMeters / 1000)
      : round1(haversineKm(origin.location, opt.originAirport.location) * 1.25);
    const preRawHours = pre ? pre.durationSeconds / 3600 : preKm / 65;
    const preHgv = calculateHgvTransitHours(preRawHours, cargo.truckProfile, 1.0, preKm);
    const preHours = preHgv.totalHours;
    const preEst = estimateLegCostAndCo2('road', preKm, cargo, { isDrayage: preKm < 120 });

    const postKm = post
      ? round1(post.distanceMeters / 1000)
      : round1(haversineKm(opt.destAirport.location, destination.location) * 1.25);
    const postRawHours = post ? post.durationSeconds / 3600 : postKm / 65;
    const postHgv = calculateHgvTransitHours(postRawHours, cargo.truckProfile, 1.0, postKm);
    const postHours = postHgv.totalHours;
    const postEst = estimateLegCostAndCo2('road', postKm, cargo, { isDrayage: postKm < 120 });

    const altId = idx === 0 ? 'air-primary' : `air-alt-${idx}`;

    const legPre: RouteLeg = {
      id: `${altId}-leg-1`,
      order: 1,
      mode: 'road',
      title: `Acarreo terrestre hasta ${opt.originAirport.name}`,
      from: origin,
      to: opt.originAirport,
      distanceKm: preKm,
      durationHours: preHours,
      drivingHours: preHgv.drivingHours,
      restAndDwellHours: preHgv.restHours,
      costEur: preEst.costEur,
      co2Kg: preEst.co2Kg,
      encodedPolyline: pre?.encodedPolyline,
      pathCoordinates: pre?.pathCoordinates?.length
        ? pre.pathCoordinates
        : [origin.location, opt.originAirport.location],
      steps: pre?.steps,
      provenance: pre ? 'REAL_API' : 'ESTIMATED_MODEL',
      provenanceDetail: `Traslado terrestre al aeropuerto de salida (${preKm} km). ${preHgv.summaryText}.`,
    };

    const flightLegs: RouteLeg[] = opt.segments.map((seg, sIdx) => {
      const segKm =
        typeof seg.distanceKm === 'number' && seg.distanceKm > 0
          ? round1(seg.distanceKm)
          : round1(haversineKm(seg.from.location, seg.to.location) * 1.04);
      const flightHours =
        typeof seg.durationMinutes === 'number' && seg.durationMinutes > 0
          ? round1(seg.durationMinutes / 60)
          : round1(segKm / 820 + 0.5);
      const dwellHours = sIdx === 0 ? loadProfile.dwellHours : 4;
      const airEst = estimateLegCostAndCo2('air', segKm, cargo, {
        co2FactorOverride: loadProfile.co2Factor,
      });
      const airlinesText =
        seg.airlines.length > 0
          ? `Aerolíneas en ruta: ${seg.airlines.join(', ')}. `
          : '';

      return {
        id: `${altId}-flight-${sIdx + 1}`,
        order: sIdx + 2,
        mode: 'air',
        title: `Vuelo ${seg.from.name.split(' · ')[0]} → ${seg.to.name.split(' · ')[0]}`,
        from: seg.from,
        to: seg.to,
        distanceKm: segKm,
        durationHours: round1(flightHours + dwellHours),
        drivingHours: flightHours,
        restAndDwellHours: dwellHours,
        costEur: airEst.costEur,
        co2Kg: airEst.co2Kg,
        pathCoordinates: interpolateGreatCircle(seg.from.location, seg.to.location, 48),
        provenance: opt.isVerified ? 'ESTIMATED_MODEL' : 'SIMULATED_CORRIDOR',
        provenanceDetail: `${airlinesText}${loadProfile.operationalSummary}.`,
      };
    });

    const legPost: RouteLeg = {
      id: `${altId}-leg-${flightLegs.length + 2}`,
      order: flightLegs.length + 2,
      mode: 'road',
      title: `Entrega última milla desde ${opt.destAirport.name}`,
      from: opt.destAirport,
      to: destination,
      distanceKm: postKm,
      durationHours: postHours,
      drivingHours: postHgv.drivingHours,
      restAndDwellHours: postHgv.restHours,
      costEur: postEst.costEur,
      co2Kg: postEst.co2Kg,
      encodedPolyline: post?.encodedPolyline,
      pathCoordinates: post?.pathCoordinates?.length
        ? post.pathCoordinates
        : [opt.destAirport.location, destination.location],
      steps: post?.steps,
      provenance: post ? 'REAL_API' : 'ESTIMATED_MODEL',
      provenanceDetail: `Entrega final desde aeropuerto (${postKm} km). ${postHgv.summaryText}.`,
    };

    const allLegs = [legPre, ...flightLegs, legPost];
    const totalDistanceKm = round1(allLegs.reduce((s, l) => s + l.distanceKm, 0));
    const totalDurationHours = round1(allLegs.reduce((s, l) => s + l.durationHours, 0));
    const totalDwell = round1(allLegs.reduce((s, l) => s + (l.restAndDwellHours ?? 0), 0));
    const totalTransit = round1(Math.max(0, totalDurationHours - totalDwell));
    const totalCost = allLegs.reduce((s, l) => s + l.costEur, 0);
    const totalCo2 = round1(allLegs.reduce((s, l) => s + l.co2Kg, 0));

    const origIata = opt.originAirport.name.split(' · ')[0];
    const destIata = opt.destAirport.name.split(' · ')[0];
    const stopIata = opt.stopoverAirport ? opt.stopoverAirport.name.split(' · ')[0] : null;

    const variantLabel = stopIata
      ? `Con escala (${origIata} → ${stopIata} → ${destIata})`
      : idx === 0
        ? `Directo principal (${origIata} → ${destIata})`
        : `Hub alternativo (${origIata} → ${destIata})`;

    const subtitle = opt.stopoverAirport
      ? `${opt.originAirport.name} → ${opt.stopoverAirport.name} → ${opt.destAirport.name}`
      : `${opt.originAirport.name} → ${opt.destAirport.name}`;

    results.push({
      id: altId,
      mode: 'air',
      label: `Aéreo · ${variantLabel}`,
      subtitle,
      variantLabel,
      variantIndex: idx,
      effectiveLoadType: loadProfile.effectiveLoadType,
      providerId: 'air-modular-adapter',
      providerName: opt.sourceLabel,
      feasible: true,
      totalDistanceKm,
      totalDurationHours,
      transitDurationHours: totalTransit,
      handlingAndRestHours: totalDwell,
      transfersCount: allLegs.length - 1,
      estimatedCostEur: totalCost,
      costRangeEur: [Math.round(totalCost * 0.85), Math.round(totalCost * 1.28)],
      tollCostEur: 0,
      co2Kg: totalCo2,
      co2GramsPerTonneKm: totalDistanceKm > 0 ? Math.round((totalCo2 * 1000) / (totalDistanceKm * tonnes)) : 0,
      chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'air'),
      primaryProvenance: opt.isVerified ? 'ESTIMATED_MODEL' : 'SIMULATED_CORRIDOR',
      provenanceSummary: `${loadProfile.effectiveLoadType} · ${
        stopIata ? `Vía ${stopIata}` : `${origIata} → ${destIata}`
      }`,
      disclaimer: '',
      legs: allLegs,
      recommendedFor: 'Mercancía urgente, alto valor o perecedera intercontinental',
    });
  }

  return results;
}
