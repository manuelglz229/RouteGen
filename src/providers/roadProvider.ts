import { CURATED_RAIL_AND_LOGISTICS_HUBS } from '../data/railAndLogisticsHubs';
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

const CURATED_LOGISTICS_HUBS = CURATED_RAIL_AND_LOGISTICS_HUBS.filter(
  (h) => h.kind === 'logistics_terminal'
);

function formatHighwayVariantName(index: number, labels: string[], distanceKm: number): string {
  if (index === 0) return 'Ruta óptima principal';
  if (labels.includes('FUEL_EFFICIENT')) return 'Alternativa eficiente';
  if (labels.includes('SHORTER_DISTANCE')) return 'Alternativa más corta';
  return `Corredor vial alternativo ${index} (${Math.round(distanceKm).toLocaleString('es-ES')} km)`;
}

function ensureMinThreePoints(coords: LatLng[]): LatLng[] {
  if (coords.length >= 3) return coords;
  if (coords.length === 2) {
    return [
      coords[0],
      {
        lat: (coords[0].lat + coords[1].lat) / 2,
        lng: (coords[0].lng + coords[1].lng) / 2,
      },
      coords[1],
    ];
  }
  return coords;
}

interface PlannedRoadStop {
  polyIndex: number;
  fraction: number;
  point: PlacePoint;
  dwellHours: number;
  dwellReason: string;
  isCargoCrossDock: boolean;
}

/**
 * Slices a Google Routes highway polyline into realistic HGV operational stages
 * incorporating mandatory EU Reg. (EC) 561/2006 driver rest stops (45 min after 4.5 h,
 * 11 h daily rest every 9 h, 45 h weekly rest at 54-56 h) and nearby Logistics / ZAL Cross-Dock
 * hubs from Estructuras Logísticas — with ZERO additional Google Maps API calls.
 */
function buildSegmentedRoadLegs(params: {
  altId: string;
  route: ComputedGoogleRoute;
  origin: PlacePoint;
  destination: PlacePoint;
  distanceKm: number;
  baseDrivingHours: number;
  hgv: ReturnType<typeof calculateHgvTransitHours>;
  loadProfile: ReturnType<typeof getLoadOperationalProfile>;
  cargo: CargoSpec;
}): { legs: RouteLeg[]; cargoTransfersCount: number } {
  const {
    altId,
    route,
    origin,
    destination,
    distanceKm,
    baseDrivingHours,
    hgv,
    loadProfile,
    cargo,
  } = params;

  const effectiveLoad = loadProfile.effectiveLoadType;
  const isLtl = effectiveLoad === 'LTL';
  const coords =
    route.pathCoordinates.length >= 2
      ? route.pathCoordinates
      : [origin.location, destination.location];

  const n = coords.length;
  const cumKm = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cumKm[i] = cumKm[i - 1] + haversineKm(coords[i - 1], coords[i]);
  }
  const totalPolyKm = cumKm[n - 1] || Math.max(1, distanceKm);

  const findIndexAtFraction = (f: number): number => {
    const targetKm = Math.max(0, Math.min(1, f)) * totalPolyKm;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumKm[mid] < targetKm) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(1, Math.min(n - 2, lo));
  };

  // Determine target driving-hour checkpoints under Reg. (CE) 561/2006 + LTL consolidation
  interface RawCheckpoint {
    driveHourMark: number;
    kind: 'break_45m' | 'daily_11h' | 'weekly_45h' | 'ltl_hub';
  }

  const rawCheckpoints: RawCheckpoint[] = [];

  if (baseDrivingHours > 4.5 && baseDrivingHours <= 9.2) {
    rawCheckpoints.push({ driveHourMark: 4.5, kind: 'break_45m' });
  } else if (baseDrivingHours > 9.2 && baseDrivingHours <= 14.5) {
    rawCheckpoints.push({ driveHourMark: 4.5, kind: 'break_45m' });
    rawCheckpoints.push({ driveHourMark: 9.0, kind: 'daily_11h' });
  } else if (baseDrivingHours > 14.5) {
    // Multi-day international HGV corridor: place checkpoints at every 9 h driving shift (up to 7 stops max)
    const stepHours = baseDrivingHours > 63 ? baseDrivingHours / 7 : 9.0;
    for (let h = stepHours; h < baseDrivingHours - 2.2 && rawCheckpoints.length < 7; h += stepHours) {
      const isWeekly = h >= 53.5 && h < 53.5 + stepHours;
      rawCheckpoints.push({
        driveHourMark: h,
        kind: isWeekly ? 'weekly_45h' : 'daily_11h',
      });
    }
  } else if (isLtl && distanceKm >= 290) {
    // Medium regional LTL grupaje (< 4.5 h driving) still consolidates at a midway cross-dock hub
    rawCheckpoints.push({ driveHourMark: baseDrivingHours * 0.5, kind: 'ltl_hub' });
  }

  const fullRouteEst = estimateLegCostAndCo2('road', distanceKm, cargo, {
    tollEur: route.tollEur,
    co2FactorOverride: loadProfile.co2Factor,
  });

  // Single-leg short/regional FTL trip (< 4.5 h driving): no mandatory rest stops needed
  if (rawCheckpoints.length === 0 || n < 4) {
    const totalDwell = round1(hgv.restHours + loadProfile.dwellHours);
    return {
      cargoTransfersCount: 0,
      legs: [
        {
          id: `${altId}-leg-1`,
          order: 1,
          mode: 'road',
          title:
            effectiveLoad === 'FTL'
              ? 'Transporte directo FTL sin paradas reglamentarias (<4,5 h)'
              : 'Distribución regional LTL por carretera',
          from: origin,
          to: destination,
          distanceKm,
          durationHours: round1(baseDrivingHours + totalDwell),
          drivingHours: baseDrivingHours,
          restAndDwellHours: totalDwell,
          costEur: fullRouteEst.costEur,
          co2Kg: fullRouteEst.co2Kg,
          encodedPolyline: route.encodedPolyline,
          pathCoordinates: ensureMinThreePoints(coords),
          provenance: 'REAL_API',
          provenanceDetail: `Trayecto continuo inferior a 4,5 h de conducción (${baseDrivingHours} h volante · sin pausa obligatoria Reg. CE 561/2006).`,
          steps: route.steps,
          tollEur: route.tollEur,
          tollCurrency: route.tollCurrency,
          warnings: route.warnings,
        },
      ],
    };
  }

  const usedHubIds = new Set<string>();
  const plannedStops: PlannedRoadStop[] = [];

  rawCheckpoints.forEach((cp, idx) => {
    const frac = Math.max(0.08, Math.min(0.92, cp.driveHourMark / baseDrivingHours));
    const polyIdx = findIndexAtFraction(frac);
    const highwayPt = coords[polyIdx];
    const approxKmMark = Math.round(distanceKm * frac);

    // Check if an authoritative logistics_terminal / ZAL / cross-dock hub lies near this highway checkpoint
    const snapRadiusKm = isLtl ? 65 : 42;
    let bestHub: (typeof CURATED_LOGISTICS_HUBS)[number] | null = null;
    let bestHubDist = Infinity;

    for (const h of CURATED_LOGISTICS_HUBS) {
      if (usedHubIds.has(h.id)) continue;
      // Avoid snapping to origin or destination city hub itself
      if (
        haversineKm({ lat: h.lat, lng: h.lng }, origin.location) < 35 ||
        haversineKm({ lat: h.lat, lng: h.lng }, destination.location) < 35
      ) {
        continue;
      }
      const d = haversineKm(highwayPt, { lat: h.lat, lng: h.lng });
      if (d <= snapRadiusKm && d < bestHubDist) {
        bestHubDist = d;
        bestHub = h;
      }
    }

    if (bestHub) {
      usedHubIds.add(bestHub.id);
    }

    // For LTL, the first or midpoint matched logistics hub acts as an active Cross-Dock platform
    const isCrossDockStop =
      isLtl &&
      (cp.kind === 'ltl_hub' ||
        Boolean(bestHub) ||
        (idx === Math.floor(rawCheckpoints.length / 2) && distanceKm >= 380));

    let dwellHours = 0.75;
    let badge = 'Pausa tacógrafo 45 min';
    let dwellReason = 'Pausa reglamentaria de 45 min tras 4,5 h de conducción (Reg. CE 561/2006)';

    if (cp.kind === 'weekly_45h') {
      dwellHours = 46.5;
      badge = 'Descanso semanal 45 h · Reg. 561/2006';
      dwellReason =
        'Descanso semanal obligatorio de 45 h tras agotar el límite de conducción semanal (56 h · Reg. CE 561/2006)';
    } else if (cp.kind === 'daily_11h') {
      // Includes 11 h daily rest + 1.5 h (two 45-min breaks if multi-day shift didn't list 4.5h separately)
      const includesShiftBreaks = baseDrivingHours > 14.5;
      dwellHours = includesShiftBreaks ? 12.5 : 11.0;
      badge = 'Descanso diario 11 h · Reg. 561/2006';
      dwellReason = includesShiftBreaks
        ? `Jornada HGV ${idx + 1}: descanso diario obligatorio de 11 h + pausas de tacógrafo (1,5 h) según Reg. (CE) 561/2006`
        : 'Descanso diario obligatorio de 11 h tras 9 h acumuladas de conducción (Reg. CE 561/2006)';
    } else if (cp.kind === 'ltl_hub') {
      dwellHours = 6.0;
      badge = 'Cross-Dock Grupaje LTL';
      dwellReason = 'Descarga, clasificación de palés y reexpedición en plataforma cross-dock regional';
    }

    if (isCrossDockStop && cp.kind !== 'ltl_hub') {
      dwellHours = round1(dwellHours + 4.5);
      badge =
        cp.kind === 'daily_11h'
          ? 'Cross-Dock LTL + Descanso 11 h'
          : 'Cross-Dock LTL + Pausa 45 min';
      dwellReason = `${dwellReason} + consolidación de palés LTL en plataforma logística`;
    }

    const stopName = bestHub
      ? isCrossDockStop
        ? bestHub.name
        : `Área HGV · ${bestHub.city} (${bestHub.name})`
      : isCrossDockStop
        ? `Plataforma Cross-Dock Regional · PK ${approxKmMark}`
        : cp.kind === 'break_45m'
          ? `Área de Servicio HGV (Pausa 45 min · PK ${approxKmMark})`
          : cp.kind === 'weekly_45h'
            ? `Parking Seguro HGV (Descanso 45 h · PK ${approxKmMark})`
            : `Parking Seguro HGV · Jornada ${idx + 1} (PK ${approxKmMark})`;

    const stopAddress = bestHub
      ? `${bestHub.city}, ${bestHub.country} · ${badge}`
      : `Corredor vial km ${approxKmMark.toLocaleString('es-ES')} · ${badge}`;

    plannedStops.push({
      polyIndex: polyIdx,
      fraction: frac,
      dwellHours,
      dwellReason,
      isCargoCrossDock: isCrossDockStop,
      point: {
        id: bestHub ? bestHub.id : `${altId}-hgv-stop-${idx + 1}`,
        name: stopName,
        formattedAddress: stopAddress,
        // Keep FTL rest stops right on the highway coordinate so polylines remain 100% crisp;
        // snap LTL cross-dock stops to the hub if very close (< 25 km), otherwise highway access point
        location:
          bestHub && isCrossDockStop && bestHubDist <= 25
            ? { lat: bestHub.lat, lng: bestHub.lng }
            : highwayPt,
        countryCode: bestHub?.country,
        placeSource: 'HUB_REFERENCE',
        hubKind: isCrossDockStop || bestHub ? 'logistics_terminal' : undefined,
        stopKind: isCrossDockStop ? 'logistics_hub' : 'rest_stop',
        stopBadge: badge,
      },
    });
  });

  // Deduplicate any stops that resolved to the exact same polyline index
  const uniqueStops = plannedStops.filter(
    (s, i) => i === 0 || s.polyIndex > plannedStops[i - 1].polyIndex + 1
  );

  // Build sequential RouteLegs slicing `coords` at each stop's `polyIndex`
  const legs: RouteLeg[] = [];
  const boundaryIndices = [0, ...uniqueStops.map((s) => s.polyIndex), n - 1];
  const boundaryFractions = [0, ...uniqueStops.map((s) => s.fraction), 1];
  const boundaryPoints = [origin, ...uniqueStops.map((s) => s.point), destination];

  for (let segIdx = 0; segIdx < boundaryIndices.length - 1; segIdx++) {
    const startPoly = boundaryIndices[segIdx];
    const endPoly = boundaryIndices[segIdx + 1];
    const fracSpan = Math.max(0.02, boundaryFractions[segIdx + 1] - boundaryFractions[segIdx]);
    const arrivalStop = segIdx < uniqueStops.length ? uniqueStops[segIdx] : null;

    const segKm = round1(distanceKm * fracSpan);
    const segDriveHours = round1(baseDrivingHours * fracSpan);
    const finalLoadingBuffer =
      segIdx === boundaryIndices.length - 2
        ? round1(Math.max(0, isLtl ? 2.0 : 1.0))
        : 0;
    const segDwellHours = arrivalStop ? arrivalStop.dwellHours : finalLoadingBuffer;

    const rawSlice = coords.slice(startPoly, endPoly + 1);
    const segCoords = ensureMinThreePoints([
      boundaryPoints[segIdx].location,
      ...rawSlice.slice(1, Math.max(1, rawSlice.length - 1)),
      boundaryPoints[segIdx + 1].location,
    ]);

    const segToll = round1(route.tollEur * fracSpan);
    const crossDockFee = arrivalStop?.isCargoCrossDock ? 85 : 0;
    const segCostEur = Math.max(25, Math.round(fullRouteEst.costEur * fracSpan + crossDockFee));
    const segCo2Kg = round1(fullRouteEst.co2Kg * fracSpan);

    const legTitle = arrivalStop
      ? arrivalStop.isCargoCrossDock
        ? `Etapa ${segIdx + 1}: Conducción hacia Cross-Dock (${arrivalStop.point.stopBadge})`
        : `Etapa ${segIdx + 1}: Tramo HGV + ${arrivalStop.point.stopBadge}`
      : `Etapa final (${segIdx + 1}/${boundaryIndices.length - 1}): Llegada y descarga en destino`;

    const legDetail = arrivalStop
      ? `${arrivalStop.dwellReason}.`
      : `Tramo final por carretera (${segDriveHours} h conducción + ${finalLoadingBuffer} h recepción en muelle).`;

    legs.push({
      id: `${altId}-leg-${segIdx + 1}`,
      order: segIdx + 1,
      mode: 'road',
      title: legTitle,
      from: boundaryPoints[segIdx],
      to: boundaryPoints[segIdx + 1],
      distanceKm: segKm,
      durationHours: round1(segDriveHours + segDwellHours),
      drivingHours: segDriveHours,
      restAndDwellHours: segDwellHours,
      costEur: segCostEur,
      co2Kg: segCo2Kg,
      pathCoordinates: segCoords,
      provenance: 'REAL_API',
      provenanceDetail: legDetail,
      steps: segIdx === 0 ? route.steps : undefined,
      tollEur: segToll,
      tollCurrency: route.tollCurrency,
      warnings: segIdx === 0 ? route.warnings : undefined,
    });
  }

  const cargoTransfersCount = uniqueStops.filter((s) => s.isCargoCrossDock).length;
  return { legs, cargoTransfersCount };
}

/**
 * Road Freight Provider:
 * Queries Google Routes API v2 with computeAlternativeRoutes=true once and slices
 * each returned highway polyline into realistic HGV stages with mandatory EU Reg. 561/2006
 * driver rest stops and regional LTL / ZAL logistics terminals (zero extra API calls).
 */
export async function calculateRoadAlternatives(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec
): Promise<RouteAlternative[]> {
  try {
    const routes = await computeGoogleRoutes(origin.location, destination.location, {
      travelMode: 'DRIVE',
      computeAlternativeRoutes: true,
      avoidTolls: cargo.avoidTolls,
      avoidHighways: cargo.avoidHighways,
      avoidFerries: !cargo.allowFerries,
      emissionType: 'DIESEL',
      includeTolls: true,
    });

    const validRoutes = routes
      .filter((r) => r.distanceMeters > 0)
      .slice(0, 3);

    if (validRoutes.length === 0) {
      return [
        {
          id: 'road-primary',
          mode: 'road',
          label: 'Carretera HGV',
          subtitle: 'Sin conexión vial continua entre origen y destino',
          providerId: 'gmaps-routes-v2',
          providerName: 'Google Routes API v2',
          feasible: false,
          infeasibleReason:
            'No existe conexión directa por carretera o ferri vehicular entre estos dos puntos (separación oceánica o insular).',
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
          provenanceSummary: 'Google Routes API v2',
          disclaimer: '',
          legs: [],
        },
      ];
    }

    return validRoutes.map((route, idx) => {
      const distanceKm = round1(route.distanceMeters / 1000);
      const loadProfile = getLoadOperationalProfile('road', cargo, distanceKm);
      const effectiveLoad = loadProfile.effectiveLoadType;

      const rawGoogleDriveHours = route.durationSeconds / 3600;
      const hgv = calculateHgvTransitHours(
        rawGoogleDriveHours,
        cargo.truckProfile,
        loadProfile.transitSpeedMultiplier,
        distanceKm
      );
      const baseDrivingHours = hgv.drivingHours;
      const chargeableWeightKg = computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'road');
      const altId = idx === 0 ? 'road-primary' : `road-alt-${idx}`;

      const { legs, cargoTransfersCount } = buildSegmentedRoadLegs({
        altId,
        route,
        origin,
        destination,
        distanceKm,
        baseDrivingHours,
        hgv,
        loadProfile,
        cargo,
      });

      const totalDistanceKm = round1(legs.reduce((s, l) => s + l.distanceKm, 0));
      const totalDurationHours = round1(legs.reduce((s, l) => s + l.durationHours, 0));
      const handlingAndRestHours = round1(
        legs.reduce((s, l) => s + (l.restAndDwellHours ?? 0), 0)
      );
      const transitDurationHours = round1(Math.max(0, totalDurationHours - handlingAndRestHours));
      const estimatedCostEur = Math.round(legs.reduce((s, l) => s + l.costEur, 0));
      const co2Kg = round1(legs.reduce((s, l) => s + l.co2Kg, 0));
      const tonnes = Math.max(cargo.weightKg, 100) / 1000;

      const variantLabel = formatHighwayVariantName(idx, route.routeLabels, distanceKm);
      const stopsCount = Math.max(0, legs.length - 1);
      const stopNotes: string[] = [];
      if (stopsCount > 0) {
        stopNotes.push(
          cargoTransfersCount > 0
            ? `${stopsCount} parada(s) (${cargoTransfersCount} cross-dock + descansos HGV)`
            : `${stopsCount} parada(s) descanso Reg. 561/2006`
        );
      } else {
        stopNotes.push('Sin paradas obligatorias (<4,5 h)');
      }

      return {
        id: altId,
        mode: 'road',
        label: `Carretera · ${variantLabel}`,
        subtitle: `${
          effectiveLoad === 'FTL'
            ? 'Camión completo FTL'
            : effectiveLoad === 'DRY_BULK'
              ? 'Bañera / Volquete Granel Sólido'
              : effectiveLoad === 'LIQUID_BULK'
                ? 'Camión Cisterna / ISO-Tank'
                : effectiveLoad === 'BREAKBULK'
                  ? 'Góndola / Plataforma Breakbulk'
                  : effectiveLoad === 'RORO'
                    ? 'Portavehículos / Semirremolque Ro-Ro'
                    : 'Grupaje paletizado LTL'
        } · ${stopNotes.join(' · ')}`,
        variantLabel,
        variantIndex: idx,
        effectiveLoadType: effectiveLoad,
        providerId: 'gmaps-routes-v2',
        providerName: 'Google Routes API v2',
        feasible: true,
        totalDistanceKm,
        totalDurationHours,
        transitDurationHours,
        handlingAndRestHours,
        transfersCount: cargoTransfersCount,
        estimatedCostEur,
        costRangeEur: [Math.round(estimatedCostEur * 0.88), Math.round(estimatedCostEur * 1.15)],
        tollCostEur: route.tollEur,
        co2Kg,
        co2GramsPerTonneKm:
          totalDistanceKm > 0 ? Math.round((co2Kg * 1000) / (totalDistanceKm * tonnes)) : 0,
        chargeableWeightKg,
        primaryProvenance: 'REAL_API',
        provenanceSummary:
          stopsCount > 0
            ? `Google Routes + ${stopsCount} parada(s) HGV`
            : `Google Routes · ${effectiveLoad}`,
        disclaimer:
          'Trazado real por carretera (Google Routes API v2) con ubicación estimada de pausas de 45 min (cada 4,5 h), descansos diarios de 11 h (cada 9 h) y semanales (Reglamento CE 561/2006), vinculando plataformas logísticas/ZAL cercanas.',
        legs,
        recommendedFor:
          idx === 0
            ? effectiveLoad === 'FTL'
              ? 'Tráiler exclusivo puerta a puerta con descansos reglamentarios geolocalizados'
              : 'Envíos parciales paletizados con consolidación en hubs logísticos regionales'
            : 'Corredor alternativo para evitar incidencias, congestión o peajes',
        routeLabels: route.routeLabels,
      };
    });
  } catch (err) {
    return [generateFallbackRoadRoute(origin, destination, cargo)];
  }
}

function generateFallbackRoadRoute(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec
): RouteAlternative {
  const dist = haversineKm(origin.location, destination.location);
  const roadDist = Math.max(10, Math.round(dist * 1.22 * 10) / 10);
  const speedKmh = 75;
  const rawHours = roadDist / speedKmh;
  const hgv = calculateHgvTransitHours(rawHours, cargo.truckProfile, 1.0, roadDist);
  const loadProfile = getLoadOperationalProfile('road', cargo, roadDist);
  const altId = 'road-primary';

  const pathCoordinates: LatLng[] = [
    origin.location,
    {
      lat: (origin.location.lat * 2 + destination.location.lat) / 3,
      lng: (origin.location.lng * 2 + destination.location.lng) / 3,
    },
    {
      lat: (origin.location.lat + destination.location.lat * 2) / 3,
      lng: (origin.location.lng + destination.location.lng * 2) / 3,
    },
    destination.location,
  ];

  const fullRouteEst = estimateLegCostAndCo2('road', roadDist, cargo, {
    tollEur: Math.round(roadDist * 0.08),
    co2FactorOverride: loadProfile.co2Factor,
  });

  const totalDuration = round1(hgv.drivingHours + hgv.restHours + loadProfile.dwellHours);
  const chargeableWeight = computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'road');

  const leg: RouteLeg = {
    id: `${altId}-leg-1`,
    order: 1,
    mode: 'road',
    title: 'Ruta estimada por carretera (Respaldo HGV)',
    from: origin,
    to: destination,
    distanceKm: roadDist,
    durationHours: totalDuration,
    drivingHours: hgv.drivingHours,
    restAndDwellHours: round1(hgv.restHours + loadProfile.dwellHours),
    costEur: fullRouteEst.costEur,
    co2Kg: fullRouteEst.co2Kg,
    pathCoordinates,
    provenance: 'ESTIMATED_MODEL',
    provenanceDetail: 'Cálculo paramétrico de respaldo por carretera (geometría ortodrómica ajustada por factor vial).',
    tollEur: Math.round(roadDist * 0.08),
    tollCurrency: 'EUR',
  };

  return {
    id: altId,
    mode: 'road',
    label: 'Carretera HGV (Respaldo Automático)',
    subtitle: 'Corredor vial estimado por geometría y tiempos reglamentarios HGV',
    providerId: 'fallback-geometric-road',
    providerName: 'RouteCore Road Engine',
    feasible: true,
    totalDistanceKm: roadDist,
    totalDurationHours: totalDuration,
    transitDurationHours: round1(hgv.drivingHours),
    handlingAndRestHours: round1(hgv.restHours + loadProfile.dwellHours),
    transfersCount: 0,
    estimatedCostEur: fullRouteEst.costEur,
    costRangeEur: [Math.round(fullRouteEst.costEur * 0.88), Math.round(fullRouteEst.costEur * 1.15)],
    tollCostEur: Math.round(roadDist * 0.08),
    co2Kg: fullRouteEst.co2Kg,
    co2GramsPerTonneKm: Math.round((fullRouteEst.co2Kg * 1000) / (roadDist * Math.max(cargo.weightKg, 100) / 1000)),
    chargeableWeightKg: chargeableWeight,
    primaryProvenance: 'ESTIMATED_MODEL',
    provenanceSummary: 'Modelo geométrico HGV (Respaldo robusto)',
    disclaimer: 'Calculado mediante estimación paramétrica vial ante limitación temporal o cuota de Google Routes API.',
    legs: [leg],
    recommendedFor: 'Alternativa vial operativa de respaldo garantizado',
  };
}
