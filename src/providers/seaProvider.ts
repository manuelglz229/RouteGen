import type {
  CargoSpec,
  LatLng,
  PlacePoint,
  RouteAlternative,
  RouteLeg,
  VesselTeuBand,
} from '../types/logistics';
import { classifyPortProfile, evaluateMaritimePortPair } from '../data/maritimeNetwork';
import { computeMaritimePath, haversineKm } from '../utils/geo';
import {
  calculateHgvTransitHours,
  computeChargeableWeightKg,
  estimateLegCostAndCo2,
  getLoadOperationalProfile,
  round1,
} from './costAndEmissions';
import { computeGoogleRoutes, discoverLogisticsHubs, type ComputedGoogleRoute } from './mapsClient';

interface SeaVariantPayload {
  variant: string;
  distanceKm: number;
  durationHours: number;
  passages?: string[];
  pathCoordinates: LatLng[];
}

interface SeaRouteApiResponse {
  feasible: boolean;
  reason?: string;
  source?: 'SEAROUTES_API' | 'EUROSTAT_MARNET';
  distanceKm?: number;
  durationHours?: number;
  passages?: string[];
  pathCoordinates?: LatLng[];
  alternatives?: SeaVariantPayload[];
}

interface OptimizedPortNode {
  code: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
}

interface SeaSegmentPayload {
  fromPort: OptimizedPortNode;
  toPort: OptimizedPortNode;
  distanceKm: number;
  durationHours: number;
  transshipmentDwellHours: number;
  serviceLabel: string;
  vesselBand: VesselTeuBand;
  passages: string[];
  pathCoordinates: LatLng[];
}

interface SeaOptimizeCorridor {
  index: number;
  originPort: OptimizedPortNode;
  destPort: OptimizedPortNode;
  variant: string;
  transshipmentHubs?: string[];
  distanceKm: number;
  durationHours: number;
  passages: string[];
  pathCoordinates: LatLng[];
  seaLegs?: SeaSegmentPayload[];
}

interface SeaOptimizeResponse {
  feasible: boolean;
  reason?: string;
  evaluatedPairs?: number;
  corridors?: SeaOptimizeCorridor[];
}

const PASSAGE_LABELS: Record<string, string> = {
  gibraltar: 'Estrecho de Gibraltar',
  suez: 'Canal de Suez',
  panama: 'Canal de Panamá',
  malacca: 'Estrecho de Malaca',
  dover: 'Paso de Calais',
  babelmandeb: 'Bab el-Mandeb',
  kiel: 'Canal de Kiel',
  bosphorus: 'Bósforo',
  hormuz: 'Estrecho de Ormuz',
};

const VARIANT_LABELS: Record<string, string> = {
  baseline: 'Línea marítima directa',
  'no-suez': 'Vía Cabo de Buena Esperanza',
  'no-panama': 'Vía alternativa (sin Panamá)',
  'no-gibraltar': 'Vía Norte / Atlántico',
  'no-malacca': 'Vía Estrecho de Sunda/Lombok',
  'no-kiel': 'Vía Skagerrak / Dinamarca',
  'no-dover': 'Vía Mar del Norte',
};

function shortPortTitle(portName: string): string {
  return portName
    .replace(/^Puerto de\s+/i, '')
    .replace(/\s*\([A-Z0-9]{5}\)\s*$/i, '')
    .trim();
}

function toPortPlacePoint(
  node: OptimizedPortNode,
  prefix: string,
  stopMeta?: { stopKind: PlacePoint['stopKind']; stopBadge: string }
): PlacePoint {
  const cleanName = node.name.startsWith('Puerto') ? node.name : `Puerto de ${node.name}`;
  return {
    id: `${prefix}-${node.code}`,
    name: node.code ? `${cleanName} (${node.code})` : cleanName,
    formattedAddress: [node.country, node.code].filter(Boolean).join(' · '),
    location: { lat: node.lat, lng: node.lng },
    placeSource: 'HUB_REFERENCE',
    hubKind: 'port',
    stopKind: stopMeta?.stopKind,
    stopBadge: stopMeta?.stopBadge,
  };
}

function formatSeaVariantLabel(
  variant: string,
  originPortName: string,
  destPortName: string,
  transshipmentHubs: string[],
  idx: number
): string {
  if (transshipmentHubs.length > 0) {
    const hubsShort = transshipmentHubs.map(shortPortTitle).join(' → ');
    return idx === 0
      ? `Hub & Spoke vía ${hubsShort}`
      : `Transbordo vía ${hubsShort}`;
  }
  if (variant !== 'baseline' && VARIANT_LABELS[variant]) {
    return VARIANT_LABELS[variant];
  }
  const oShort = shortPortTitle(originPortName);
  const dShort = shortPortTitle(destPortName);
  if (idx === 0) return `Línea regular (${oShort} → ${dShort})`;
  return `${oShort} → ${dShort}`;
}

function resolveDominantVesselBand(segments: SeaSegmentPayload[], totalSeaKm: number): {
  band: VesselTeuBand;
  label: string;
} {
  const hasUlcv = segments.some((s) => s.vesselBand === 'ulcv');
  const hasPanamax = segments.some((s) => s.vesselBand === 'panamax');
  const hasFeeder = segments.some((s) => s.vesselBand === 'feeder');

  if (segments.length > 1) {
    if (hasUlcv && hasFeeder) {
      return { band: 'ulcv', label: 'Feeder + Buque Madre ULCV (Hub & Spoke)' };
    }
    if (hasPanamax && hasFeeder) {
      return { band: 'panamax', label: 'Feeder + Neo-Panamax (Hub & Spoke)' };
    }
    if (hasUlcv) {
      return { band: 'ulcv', label: 'Portacontenedores ULCV (con transbordo)' };
    }
    return { band: 'feeder', label: 'Feeder + Cabotaje Regular (con transbordo)' };
  }

  if (hasUlcv || totalSeaKm > 7500) {
    return { band: 'ulcv', label: '14.000–24.000 TEU (ULCV)' };
  }
  if (hasPanamax || totalSeaKm > 2600) {
    return { band: 'panamax', label: '5.000–14.000 TEU (Neo-Panamax)' };
  }
  return { band: 'feeder', label: '800–3.500 TEU (Feeder / Short-Sea)' };
}

function buildSeaAlternativeFromSegments(params: {
  id: string;
  variantIndex: number;
  variantLabel: string;
  origin: PlacePoint;
  destination: PlacePoint;
  segments: SeaSegmentPayload[];
  transshipmentHubs: string[];
  pre?: ComputedGoogleRoute;
  post?: ComputedGoogleRoute;
  useRealOceanGraph: boolean;
  cargo: CargoSpec;
}): RouteAlternative {
  const {
    id,
    variantIndex,
    variantLabel,
    origin,
    destination,
    segments,
    transshipmentHubs,
    pre,
    post,
    useRealOceanGraph,
    cargo,
  } = params;

  const firstSeg = segments[0];
  const lastSeg = segments[segments.length - 1];

  const preAirKm = haversineKm(origin.location, {
    lat: firstSeg.fromPort.lat,
    lng: firstSeg.fromPort.lng,
  });
  const postAirKm = haversineKm(
    { lat: lastSeg.toPort.lat, lng: lastSeg.toPort.lng },
    destination.location
  );

  const includePreRoad = preAirKm >= 2.5;
  const includePostRoad = postAirKm >= 2.5;

  const totalSeaKm = round1(segments.reduce((acc, s) => acc + s.distanceKm, 0));
  const loadProfile = getLoadOperationalProfile('sea', cargo, totalSeaKm);
  const basePortDwellHours = loadProfile.dwellHours;

  const legs: RouteLeg[] = [];
  let orderCounter = 1;

  const firstPortPlace = toPortPlacePoint(
    firstSeg.fromPort,
    `port-o-${variantIndex}`,
    includePreRoad
      ? {
          stopKind: 'transfer',
          stopBadge: 'Recepción y embarque en terminal portuaria de línea regular',
        }
      : undefined
  );

  if (includePreRoad) {
    const preKm = pre ? round1(pre.distanceMeters / 1000) : round1(preAirKm * 1.24);
    const preRawHours = pre ? pre.durationSeconds / 3600 : preKm / 65;
    const preHgv = calculateHgvTransitHours(preRawHours, cargo.truckProfile, 1.0, preKm);
    const preEst = estimateLegCostAndCo2('road', preKm, cargo, { isDrayage: preKm < 120 });

    legs.push({
      id: `${id}-leg-${orderCounter}`,
      order: orderCounter++,
      mode: 'road',
      title: `Pre-acarreo terrestre a ${shortPortTitle(firstPortPlace.name)}`,
      from: origin,
      to: firstPortPlace,
      distanceKm: preKm,
      durationHours: preHgv.totalHours,
      drivingHours: preHgv.drivingHours,
      restAndDwellHours: preHgv.restHours,
      costEur: preEst.costEur,
      co2Kg: preEst.co2Kg,
      encodedPolyline: pre?.encodedPolyline,
      pathCoordinates: pre?.pathCoordinates?.length
        ? pre.pathCoordinates
        : [origin.location, firstPortPlace.location],
      steps: pre?.steps,
      provenance: pre ? 'REAL_API' : 'ESTIMATED_MODEL',
      provenanceDetail: `Acarreo en camión portacontenedores hasta terminal de línea regular (${preKm} km). ${preHgv.summaryText}.`,
    });
  }

  // Build 1..N maritime segments (Feeder -> Transshipment Hub -> Mainline / Island Cabotage)
  segments.forEach((seg, sIdx) => {
    const isFirstSea = sIdx === 0;
    const isLastSea = sIdx === segments.length - 1;

    const fromPt = isFirstSea
      ? firstPortPlace
      : toPortPlacePoint(seg.fromPort, `port-h-in-${variantIndex}-${sIdx}`);

    const transDwell = !isLastSea ? seg.transshipmentDwellHours || 28 : 0;
    const toPt = !isLastSea
      ? toPortPlacePoint(seg.toPort, `port-hub-${variantIndex}-${sIdx}`, {
          stopKind: 'transfer',
          stopBadge: `Transbordo marítimo Hub & Spoke (+${transDwell} h escala terminal)`,
        })
      : toPortPlacePoint(
          seg.toPort,
          `port-d-${variantIndex}`,
          includePostRoad
            ? {
                stopKind: 'transfer',
                stopBadge: 'Descarga portuaria y despacho a transporte terrestre',
              }
            : undefined
        );

    const terminalAllocation =
      segments.length === 1
        ? basePortDwellHours
        : isFirstSea
          ? Math.round(basePortDwellHours * 0.5)
          : isLastSea
            ? basePortDwellHours - Math.round(basePortDwellHours * 0.5)
            : 0;

    const legDwellHours = round1(terminalAllocation + transDwell);
    const sailingHours = round1(seg.durationHours || seg.distanceKm / 31.5);
    const segKm = round1(seg.distanceKm);

    // Feeder ships have slightly higher gCO2/t-km than giant ULCVs
    const bandCo2Factor =
      seg.vesselBand === 'ulcv'
        ? loadProfile.co2Factor * 0.88
        : seg.vesselBand === 'feeder'
          ? loadProfile.co2Factor * 1.22
          : loadProfile.co2Factor;

    const segEst = estimateLegCostAndCo2('sea', segKm, cargo, {
      co2FactorOverride: bandCo2Factor,
    });

    const segPassages = (seg.passages || []).map((p) => PASSAGE_LABELS[p] || p);
    const serviceDesc = seg.serviceLabel || 'Travesía marítima regular';
    const segTitle =
      segments.length === 1
        ? `${serviceDesc}: ${shortPortTitle(fromPt.name)} → ${shortPortTitle(toPt.name)}`
        : !isLastSea
          ? `Tramo ${sIdx + 1} (${serviceDesc}): ${shortPortTitle(fromPt.name)} → ${shortPortTitle(toPt.name)}`
          : `Tramo final (${serviceDesc}): ${shortPortTitle(fromPt.name)} → ${shortPortTitle(toPt.name)}`;

    legs.push({
      id: `${id}-leg-${orderCounter}`,
      order: orderCounter++,
      mode: 'sea',
      title: segTitle,
      from: fromPt,
      to: toPt,
      distanceKm: segKm,
      durationHours: round1(sailingHours + legDwellHours),
      drivingHours: sailingHours,
      restAndDwellHours: legDwellHours,
      costEur: segEst.costEur + (!isLastSea ? 165 : 0),
      co2Kg: segEst.co2Kg,
      pathCoordinates:
        seg.pathCoordinates && seg.pathCoordinates.length >= 2
          ? seg.pathCoordinates
          : [fromPt.location, toPt.location],
      provenance: useRealOceanGraph ? 'REAL_API' : 'SIMULATED_CORRIDOR',
      provenanceDetail: `${
        segPassages.length > 0 ? `Paso por ${segPassages.join(', ')}. ` : ''
      }${serviceDesc}${
        !isLastSea
          ? ` · Incluye transbordo portuario en ${shortPortTitle(toPt.name)} (+${transDwell} h)`
          : ` · ${loadProfile.operationalSummary}`
      }.`,
    });
  });

  const lastPortPlace = legs[legs.length - 1].to;

  if (includePostRoad) {
    const postKm = post ? round1(post.distanceMeters / 1000) : round1(postAirKm * 1.24);
    const postRawHours = post ? post.durationSeconds / 3600 : postKm / 65;
    const postHgv = calculateHgvTransitHours(postRawHours, cargo.truckProfile, 1.0, postKm);
    const postEst = estimateLegCostAndCo2('road', postKm, cargo, { isDrayage: postKm < 120 });

    legs.push({
      id: `${id}-leg-${orderCounter}`,
      order: orderCounter++,
      mode: 'road',
      title: `Post-acarreo terrestre desde ${shortPortTitle(lastPortPlace.name)}`,
      from: lastPortPlace,
      to: destination,
      distanceKm: postKm,
      durationHours: postHgv.totalHours,
      drivingHours: postHgv.drivingHours,
      restAndDwellHours: postHgv.restHours,
      costEur: postEst.costEur,
      co2Kg: postEst.co2Kg,
      encodedPolyline: post?.encodedPolyline,
      pathCoordinates: post?.pathCoordinates?.length
        ? post.pathCoordinates
        : [lastPortPlace.location, destination.location],
      steps: post?.steps,
      provenance: post ? 'REAL_API' : 'ESTIMATED_MODEL',
      provenanceDetail: `Entrega terrestre final desde terminal portuaria (${postKm} km). ${postHgv.summaryText}.`,
    });
  }

  const totalDistanceKm = round1(legs.reduce((acc, l) => acc + l.distanceKm, 0));
  const totalDurationHours = round1(legs.reduce((acc, l) => acc + l.durationHours, 0));
  const transitDurationHours = round1(
    legs.reduce((acc, l) => acc + (l.drivingHours ?? l.durationHours), 0)
  );
  const handlingAndRestHours = round1(
    legs.reduce((acc, l) => acc + (l.restAndDwellHours ?? 0), 0)
  );
  const totalCost = Math.round(legs.reduce((acc, l) => acc + l.costEur, 0));
  const totalCo2 = round1(legs.reduce((acc, l) => acc + l.co2Kg, 0));
  const tonnes = Math.max(cargo.weightKg, 100) / 1000;

  const allPassages = Array.from(
    new Set(segments.flatMap((s) => (s.passages || []).map((p) => PASSAGE_LABELS[p] || p)))
  );
  const vesselInfo = resolveDominantVesselBand(segments, totalSeaKm);

  const chainPortsLabel = [
    shortPortTitle(firstPortPlace.name),
    ...transshipmentHubs.map(shortPortTitle),
    shortPortTitle(lastPortPlace.name),
  ].join(' → ');

  const subtitle =
    transshipmentHubs.length > 0
      ? `Cadena Hub & Spoke: ${chainPortsLabel}`
      : `${firstPortPlace.name} → ${lastPortPlace.name}`;

  return {
    id,
    mode: 'sea',
    label: `Marítimo · ${variantLabel}`,
    subtitle,
    variantLabel,
    variantIndex,
    effectiveLoadType: loadProfile.effectiveLoadType,
    providerId: 'sea-modular-adapter',
    providerName: 'Corredor Marítimo Regular',
    feasible: true,
    totalDistanceKm,
    totalDurationHours,
    transitDurationHours,
    handlingAndRestHours,
    transfersCount: Math.max(0, legs.length - 1) + loadProfile.extraTransfers,
    estimatedCostEur: totalCost,
    costRangeEur: [Math.round(totalCost * 0.78), Math.round(totalCost * 1.32)],
    tollCostEur: 0,
    co2Kg: totalCo2,
    co2GramsPerTonneKm:
      totalDistanceKm > 0 ? Math.round((totalCo2 * 1000) / (totalDistanceKm * tonnes)) : 0,
    chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'sea'),
    primaryProvenance: useRealOceanGraph ? 'REAL_API' : 'SIMULATED_CORRIDOR',
    provenanceSummary: `${loadProfile.effectiveLoadType} · ${
      allPassages.length > 0
        ? allPassages.join(' / ')
        : transshipmentHubs.length > 0
          ? `Transbordo en ${transshipmentHubs.map(shortPortTitle).join(', ')}`
          : 'Línea regular'
    }`,
    vesselTeuBand: vesselInfo.band,
    vesselTeuLabel: vesselInfo.label,
    disclaimer: '',
    legs,
    recommendedFor:
      transshipmentHubs.length > 0
        ? `Conexión marítima real mediante enlace feeder y transbordo en ${transshipmentHubs.map(shortPortTitle).join(' / ')}`
        : loadProfile.effectiveLoadType === 'FCL'
          ? 'Contenedor completo FCL en línea regular con mínima huella CO₂'
          : loadProfile.effectiveLoadType === 'DRY_BULK'
            ? 'Buque granelero Dry Bulk (bodega completa / fletamento por tonelada)'
            : loadProfile.effectiveLoadType === 'LIQUID_BULK'
              ? 'Buque tanque o ISO-Tank marítimo para granel líquido'
              : loadProfile.effectiveLoadType === 'BREAKBULK'
                ? 'Carga general Breakbulk / proyecto OOG manipulada en muelle'
                : loadProfile.effectiveLoadType === 'RORO'
                  ? 'Buque Ro-Ro / Autopista del Mar con embarque rápido por rampa'
                  : 'Grupaje LCL consolidado para volúmenes parciales',
  };
}

export async function calculateSeaAlternatives(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec
): Promise<RouteAlternative[]> {
  // 1. Call Hierarchical Hub & Spoke Maritime Optimizer (/api/providers/sea-optimize)
  const optRes = await fetch('/api/providers/sea-optimize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: origin.location,
      destination: destination.location,
      cargoLoadType: cargo.loadType,
    }),
  })
    .then((r) => (r.ok ? (r.json() as Promise<SeaOptimizeResponse>) : null))
    .catch(() => null);

  const drayageCache = new Map<string, ComputedGoogleRoute | undefined>();
  const getDrayage = async (from: LatLng, to: LatLng, allowNetworkCall: boolean) => {
    if (haversineKm(from, to) < 2.5) return undefined;
    const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
    if (drayageCache.has(key)) return drayageCache.get(key);
    if (!allowNetworkCall) return undefined;
    const routes = await computeGoogleRoutes(from, to, {
      travelMode: 'DRIVE',
      avoidTolls: cargo.avoidTolls,
    }).catch(() => []);
    drayageCache.set(key, routes[0]);
    return routes[0];
  };

  if (optRes?.feasible && Array.isArray(optRes.corridors) && optRes.corridors.length > 0) {
    const corridors = optRes.corridors.slice(0, 3);

    // Fetch exact Google road drayage only for the primary corridor upfront to conserve Maps API quota;
    // secondary corridors reuse cached drayage if sharing a port, or hydrate on-demand when clicked on the map.
    const primaryCorr = corridors[0];
    await Promise.all([
      getDrayage(
        origin.location,
        { lat: primaryCorr.originPort.lat, lng: primaryCorr.originPort.lng },
        true
      ),
      getDrayage(
        { lat: primaryCorr.destPort.lat, lng: primaryCorr.destPort.lng },
        destination.location,
        true
      ),
    ]);

    const built = await Promise.all(
      corridors.map(async (corr, idx) => {
        const segments: SeaSegmentPayload[] =
          corr.seaLegs && corr.seaLegs.length > 0
            ? corr.seaLegs
            : [
                {
                  fromPort: corr.originPort,
                  toPort: corr.destPort,
                  distanceKm: corr.distanceKm,
                  durationHours: corr.durationHours || corr.distanceKm / 31.5,
                  transshipmentDwellHours: 0,
                  serviceLabel: 'Línea Marítima Regular',
                  vesselBand: corr.distanceKm > 7000 ? 'ulcv' : corr.distanceKm > 2500 ? 'panamax' : 'feeder',
                  passages: corr.passages || [],
                  pathCoordinates: corr.pathCoordinates,
                },
              ];

        const [pre, post] = await Promise.all([
          getDrayage(
            origin.location,
            { lat: segments[0].fromPort.lat, lng: segments[0].fromPort.lng },
            idx === 0
          ),
          getDrayage(
            {
              lat: segments[segments.length - 1].toPort.lat,
              lng: segments[segments.length - 1].toPort.lng,
            },
            destination.location,
            idx === 0
          ),
        ]);

        const transHubs = corr.transshipmentHubs || [];
        const variantLabel = formatSeaVariantLabel(
          corr.variant,
          corr.originPort.name,
          corr.destPort.name,
          transHubs,
          idx
        );

        return buildSeaAlternativeFromSegments({
          id: idx === 0 ? 'sea-primary' : `sea-alt-${idx}`,
          variantIndex: idx,
          variantLabel,
          origin,
          destination,
          segments,
          transshipmentHubs: transHubs,
          pre,
          post,
          useRealOceanGraph: true,
          cargo,
        });
      })
    );

    built.sort((a, b) => a.totalDurationHours - b.totalDurationHours);
    const best = built[0];
    const filtered = built.filter((alt, idx) => {
      if (idx === 0) return true;
      const isDominated =
        alt.totalDurationHours > best.totalDurationHours * 1.5 &&
        alt.totalDistanceKm > best.totalDistanceKm * 1.35;
      return !isDominated;
    });

    return filtered.map((alt, idx) => ({
      ...alt,
      id: idx === 0 ? 'sea-primary' : `sea-alt-${idx}`,
      variantIndex: idx,
    }));
  }

  // If the optimizer explicitly determined the maritime pair is infeasible (e.g. too short / same port), respect it
  if (optRes && optRes.feasible === false) {
    return [
      {
        id: 'sea-primary',
        mode: 'sea',
        label: 'Marítimo Port-to-Port',
        subtitle: 'Sin corredor marítimo regular viable',
        providerId: 'sea-modular-adapter',
        providerName: 'Corredor Marítimo Regular',
        feasible: false,
        infeasibleReason:
          optRes.reason ||
          'No existe combinación de líneas marítimas regulares (directas ni con transbordo Hub & Spoke) para este trayecto.',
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
        chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'sea'),
        primaryProvenance: 'ESTIMATED_MODEL',
        provenanceSummary: 'Validación jerárquica portuaria',
        disclaimer: '',
        legs: [],
      },
    ];
  }

  // 2. Network-error fallback: filter out non-liner industrial ports and validate liner pair rules
  const [rawOriginPorts, rawDestPorts] = await Promise.all([
    discoverLogisticsHubs(origin, 'port', 4),
    discoverLogisticsHubs(destination, 'port', 4),
  ]);

  const originLinerPorts = rawOriginPorts.filter(
    (p) =>
      classifyPortProfile({
        name: p.name,
        lat: p.location.lat,
        lng: p.location.lng,
      }).linerCapable
  );
  const destLinerPorts = rawDestPorts.filter(
    (p) =>
      classifyPortProfile({
        name: p.name,
        lat: p.location.lat,
        lng: p.location.lng,
      }).linerCapable
  );

  const originPort = originLinerPorts[0];
  const destPort = destLinerPorts[0];

  if (
    !originPort ||
    !destPort ||
    originPort.id === destPort.id ||
    haversineKm(originPort.location, destPort.location) < 80
  ) {
    return [
      {
        id: 'sea-primary',
        mode: 'sea',
        label: 'Marítimo Port-to-Port',
        subtitle: 'Sin terminal de contenedores de línea regular cercana o distancia insuficiente',
        providerId: 'sea-modular-adapter',
        providerName: 'Corredor Marítimo Regular',
        feasible: false,
        infeasibleReason:
          'Origen y destino comparten área portuaria (< 80 km) o no disponen de terminal de contenedores de línea regular accesible.',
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
        chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'sea'),
        primaryProvenance: 'ESTIMATED_MODEL',
        provenanceSummary: 'Validación portuaria',
        disclaimer: '',
        legs: [],
      },
    ];
  }

  const fbDistKm = haversineKm(originPort.location, destPort.location) * 1.18;
  const pairCheck = evaluateMaritimePortPair({
    originProfile: classifyPortProfile({
      name: originPort.name,
      lat: originPort.location.lat,
      lng: originPort.location.lng,
    }),
    destProfile: classifyPortProfile({
      name: destPort.name,
      lat: destPort.location.lat,
      lng: destPort.location.lng,
    }),
    seaDistanceKm: fbDistKm,
    requireRegularContainerLiner: true,
  });

  if (!pairCheck.allowed) {
    return [
      {
        id: 'sea-primary',
        mode: 'sea',
        label: 'Marítimo Port-to-Port',
        subtitle: 'Requiere transbordo en hub oceánico o puerto de cabotaje autorizado',
        providerId: 'sea-modular-adapter',
        providerName: 'Corredor Marítimo Regular',
        feasible: false,
        infeasibleReason:
          'No existe línea regular directa entre estos puertos secundarios sin transbordo Hub & Spoke.',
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
        chargeableWeightKg: computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, 'sea'),
        primaryProvenance: 'ESTIMATED_MODEL',
        provenanceSummary: 'Validación Hub & Spoke',
        disclaimer: '',
        legs: [],
      },
    ];
  }

  const [preRoute, postRoute, seaApi] = await Promise.all([
    getDrayage(origin.location, originPort.location, true),
    getDrayage(destPort.location, destination.location, true),
    fetch('/api/providers/sea-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originPort: originPort.location,
        destPort: destPort.location,
      }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<SeaRouteApiResponse>) : null))
      .catch(() => null),
  ]);

  const fb = computeMaritimePath(originPort.location, destPort.location);
  const seaKm = round1(seaApi?.distanceKm || fb.distanceKm);
  const seaHours = round1(seaApi?.durationHours || seaKm / 31.5);
  const seaCoords =
    seaApi?.pathCoordinates && seaApi.pathCoordinates.length >= 2
      ? seaApi.pathCoordinates
      : fb.path;

  return [
    buildSeaAlternativeFromSegments({
      id: 'sea-primary',
      variantIndex: 0,
      variantLabel: formatSeaVariantLabel('baseline', originPort.name, destPort.name, [], 0),
      origin,
      destination,
      segments: [
        {
          fromPort: {
            code: '',
            name: originPort.name,
            country: originPort.countryCode || '',
            lat: originPort.location.lat,
            lng: originPort.location.lng,
          },
          toPort: {
            code: '',
            name: destPort.name,
            country: destPort.countryCode || '',
            lat: destPort.location.lat,
            lng: destPort.location.lng,
          },
          distanceKm: seaKm,
          durationHours: seaHours,
          transshipmentDwellHours: 0,
          serviceLabel: pairCheck.modeLabel || 'Línea Marítima Regular',
          vesselBand: seaKm > 7000 ? 'ulcv' : seaKm > 2500 ? 'panamax' : 'feeder',
          passages: seaApi?.passages || [],
          pathCoordinates: seaCoords,
        },
      ],
      transshipmentHubs: [],
      pre: preRoute,
      post: postRoute,
      useRealOceanGraph: Boolean(seaApi?.feasible),
      cargo,
    }),
  ];
}
