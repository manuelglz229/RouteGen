import type { CargoSpec, LatLng, RouteAlternative, RouteLeg } from '../types/logistics';
import {
  estimateLegCostAndCo2,
  getLoadOperationalProfile,
  resolveEffectiveLoadType,
  round1,
} from './costAndEmissions';

interface RailCorridorApiResp {
  feasible: boolean;
  source?: string;
  alternatives?: Array<{
    distanceKm: number;
    durationHours: number;
    snapOriginKm: number;
    snapDestKm: number;
    pathCoordinates: LatLng[];
  }>;
}

function summarizeSeaPortChain(seaRoute: RouteAlternative): string {
  const seaLegs = seaRoute.legs.filter((l) => l.mode === 'sea');
  if (seaLegs.length === 0) return seaRoute.subtitle;
  if (seaLegs.length === 1) {
    return `${seaLegs[0].from.name} → ${seaLegs[0].to.name}`;
  }
  const ports = [seaLegs[0].from.name, ...seaLegs.map((l) => l.to.name)];
  return ports.join(' → ');
}

function buildMultimodalEntry(params: {
  id: string;
  variantIndex: number;
  variantLabel: string;
  subtitle: string;
  chosenLegs: RouteLeg[];
  chargeableWeightKg: number;
  recommendedFor: string;
  cargo: CargoSpec;
  effectiveLoadType: RouteAlternative['effectiveLoadType'];
  extraTransfers?: number;
}): RouteAlternative {
  const {
    id,
    variantIndex,
    variantLabel,
    subtitle,
    chosenLegs,
    chargeableWeightKg,
    recommendedFor,
    cargo,
    effectiveLoadType,
    extraTransfers = 0,
  } = params;

  const totalDistanceKm = round1(chosenLegs.reduce((acc, l) => acc + l.distanceKm, 0));
  const totalDurationHours = round1(chosenLegs.reduce((acc, l) => acc + l.durationHours, 0));
  const handlingAndRestHours = round1(
    chosenLegs.reduce((acc, l) => acc + (l.restAndDwellHours ?? 0), 0)
  );
  const transitDurationHours = round1(Math.max(0, totalDurationHours - handlingAndRestHours));
  const estimatedCostEur = Math.round(chosenLegs.reduce((acc, l) => acc + l.costEur, 0));
  const co2Kg = round1(chosenLegs.reduce((acc, l) => acc + l.co2Kg, 0));
  const tonnes = Math.max(cargo.weightKg, 100) / 1000;

  return {
    id,
    mode: 'multimodal',
    label: `Multimodal · ${variantLabel}`,
    subtitle,
    variantLabel,
    variantIndex,
    effectiveLoadType,
    providerId: 'multimodal-orchestrator',
    providerName: 'Orquestador Multimodal',
    feasible: true,
    totalDistanceKm,
    totalDurationHours,
    transitDurationHours,
    handlingAndRestHours,
    transfersCount: Math.max(0, chosenLegs.length - 1) + extraTransfers,
    estimatedCostEur,
    costRangeEur: [Math.round(estimatedCostEur * 0.84), Math.round(estimatedCostEur * 1.22)],
    tollCostEur: 0,
    co2Kg,
    co2GramsPerTonneKm:
      totalDistanceKm > 0 ? Math.round((co2Kg * 1000) / (totalDistanceKm * tonnes)) : 0,
    chargeableWeightKg,
    primaryProvenance: 'REAL_API',
    provenanceSummary: `Cadena combinada · ${effectiveLoadType || 'Mixto'}`,
    disclaimer: '',
    legs: chosenLegs,
    recommendedFor,
  };
}

/**
 * Try upgrading a long overland sea leg (> 380 km) to physical railway tracks so the
 * multimodal orchestrator can compose genuine Road + Sea (with optional Hub & Spoke transshipment) + Rail chains.
 */
async function tryUpgradeLongSeaDrayageToRail(
  seaRoute: RouteAlternative,
  cargo: CargoSpec
): Promise<RouteLeg[] | null> {
  if (seaRoute.legs.length < 2) return null;

  const firstLeg = seaRoute.legs[0];
  const lastLeg = seaRoute.legs[seaRoute.legs.length - 1];
  const hasRoadPre = firstLeg.mode === 'road';
  const hasRoadPost = lastLeg.mode === 'road' && seaRoute.legs.length >= 2;
  const middleSeaLegs = seaRoute.legs.slice(
    hasRoadPre ? 1 : 0,
    hasRoadPost ? seaRoute.legs.length - 1 : seaRoute.legs.length
  );
  if (middleSeaLegs.length === 0) return null;

  const upgradePost = hasRoadPost && lastLeg.distanceKm >= 380;
  const upgradePre = !upgradePost && hasRoadPre && firstLeg.distanceKm >= 420;
  if (!upgradePost && !upgradePre) return null;

  const targetLeg = upgradePost ? lastLeg : firstLeg;
  try {
    const res = await fetch('/api/providers/rail-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: targetLeg.from.location,
        destination: targetLeg.to.location,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as RailCorridorApiResp;
    const track = data?.alternatives?.[0];
    if (!data?.feasible || !track || !track.pathCoordinates?.length) return null;

    const railKm = round1(track.distanceKm + track.snapOriginKm + track.snapDestKm);
    const loadProfile = getLoadOperationalProfile('rail', cargo, railKm);
    const transitH = round1(track.durationHours * loadProfile.transitSpeedMultiplier);
    const railEst = estimateLegCostAndCo2('rail', railKm, cargo, {
      co2FactorOverride: loadProfile.co2Factor,
    });

    const upgradedRailLeg: RouteLeg = {
      id: `mm-ferroport-${upgradePost ? 'post' : 'pre'}`,
      order: 1,
      mode: 'rail',
      title: upgradePost
        ? `Conexión ferroviaria desde ${targetLeg.from.name}`
        : `Conexión ferroviaria hacia ${targetLeg.to.name}`,
      from: targetLeg.from,
      to: targetLeg.to,
      distanceKm: railKm,
      durationHours: round1(transitH + 8),
      drivingHours: transitH,
      restAndDwellHours: 8,
      costEur: railEst.costEur,
      co2Kg: railEst.co2Kg,
      pathCoordinates: [targetLeg.from.location, ...track.pathCoordinates, targetLeg.to.location],
      provenance: 'REAL_API',
      provenanceDetail: `Enlace ferroviario directo ferro-portuario (${railKm} km) · ${loadProfile.operationalSummary}.`,
    };

    const rawChain = upgradePost
      ? [...(hasRoadPre ? [firstLeg] : []), ...middleSeaLegs, upgradedRailLeg]
      : [upgradedRailLeg, ...middleSeaLegs, ...(hasRoadPost ? [lastLeg] : [])];

    return rawChain.map((leg, i) => ({
      ...leg,
      id: `mm-fp-${i + 1}`,
      order: i + 1,
    }));
  } catch {
    return null;
  }
}

/**
 * Multimodal Orchestrator:
 * Evaluates feasible routes across Road, Rail, Sea, and Air and composes 1-2 genuinely
 * optimized intermodal chains tailored to distance, basin, and load modality.
 */
export async function composeMultimodalAlternatives(
  roadResults: RouteAlternative[],
  railResults: RouteAlternative[],
  seaResults: RouteAlternative[],
  airResults: RouteAlternative[],
  cargo: CargoSpec
): Promise<RouteAlternative[]> {
  const road = roadResults.find((r) => r.feasible);
  const rail = railResults.find((r) => r.feasible);
  const sea = seaResults.find((r) => r.feasible);
  const air = airResults.find((r) => r.feasible);

  const out: RouteAlternative[] = [];
  const loadPref = cargo.loadType;
  const isFclFocused = loadPref === 'FCL' || loadPref === 'FTL';
  const isAirFocused =
    loadPref === 'AIR_EXPRESS' || (cargo.cargoType === 'high_value' && cargo.weightKg <= 4000);

  // Strategy 1: Intermodal Sea + Rail (Ferro-Portuario) when maritime port has long inland leg > 380 km
  if (sea?.feasible && !isAirFocused) {
    const ferroPortLegs = await tryUpgradeLongSeaDrayageToRail(sea, cargo);
    if (ferroPortLegs) {
      out.push(
        buildMultimodalEntry({
          id: 'multimodal-primary',
          variantIndex: 0,
          variantLabel: 'Marítimo + Ferrocarril',
          subtitle: `${summarizeSeaPortChain(sea)} (enlace rail)`,
          chosenLegs: ferroPortLegs,
          chargeableWeightKg: sea.chargeableWeightKg,
          recommendedFor:
            'Combinación ferro-portuaria de larga distancia para reducir acarreo en camión y CO₂',
          cargo,
          effectiveLoadType: resolveEffectiveLoadType(cargo, 'sea'),
          extraTransfers: 1,
        })
      );
    }
  }

  // Strategy 2: Continental Intermodal Road + Rail
  if (
    rail?.feasible &&
    rail.legs.length >= 2 &&
    (!road?.feasible || road.totalDistanceKm >= 380)
  ) {
    const legs = rail.legs.map((leg, i) => ({
      ...leg,
      id: `mm-rail-${i + 1}`,
      order: i + 1,
    }));
    const railOnlyLegs = rail.legs.filter((l) => l.mode === 'rail');
    const firstRailFrom = railOnlyLegs[0]?.from.name || rail.legs[0]?.from.name;
    const lastRailTo =
      railOnlyLegs[railOnlyLegs.length - 1]?.to.name || rail.legs[rail.legs.length - 1]?.to.name;
    const idx = out.length;
    out.push(
      buildMultimodalEntry({
        id: idx === 0 ? 'multimodal-primary' : `multimodal-alt-${idx}`,
        variantIndex: idx,
        variantLabel: 'Camión + Ferrocarril',
        subtitle: `${firstRailFrom} → ${lastRailTo}`,
        chosenLegs: legs,
        chargeableWeightKg: rail.chargeableWeightKg,
        recommendedFor: isFclFocused
          ? 'Contenedor/UTI completo intermodal con mínima huella CO₂'
          : 'Cadena terrestre combinada para grupaje continental',
        cargo,
        effectiveLoadType: resolveEffectiveLoadType(cargo, 'rail'),
        extraTransfers: Math.max(0, rail.transfersCount - (rail.legs.length - 1)),
      })
    );
  }

  // Strategy 3: Priority Road + Air chain when intercontinental or Air Express / Urgent
  if (air?.feasible && air.legs.length >= 2 && (out.length === 0 || isAirFocused || out.length < 2)) {
    const legs = air.legs.map((leg, i) => ({
      ...leg,
      id: `mm-air-${i + 1}`,
      order: i + 1,
    }));
    const idx = out.length;
    out.push(
      buildMultimodalEntry({
        id: idx === 0 ? 'multimodal-primary' : `multimodal-alt-${idx}`,
        variantIndex: idx,
        variantLabel: 'Carretera + Aéreo Express',
        subtitle: air.subtitle,
        chosenLegs: legs,
        chargeableWeightKg: air.chargeableWeightKg,
        recommendedFor: 'Tránsito rápido puerta a puerta con hub aéreo conectado',
        cargo,
        effectiveLoadType: resolveEffectiveLoadType(cargo, 'air'),
        extraTransfers: Math.max(0, air.transfersCount - (air.legs.length - 1)),
      })
    );
  }

  // Strategy 4: Standard Sea + Road (including multi-leg Hub & Spoke maritime chains) if still needed
  if (sea?.feasible && sea.legs.length >= 2 && out.length < 2) {
    const alreadyHasSea = out.some((o) => o.legs.some((l) => l.mode === 'sea'));
    if (!alreadyHasSea) {
      const legs = sea.legs.map((leg, i) => ({
        ...leg,
        id: `mm-sea-${i + 1}`,
        order: i + 1,
      }));
      const idx = out.length;
      out.push(
        buildMultimodalEntry({
          id: idx === 0 ? 'multimodal-primary' : `multimodal-alt-${idx}`,
          variantIndex: idx,
          variantLabel: 'Carretera + Marítimo',
          subtitle: summarizeSeaPortChain(sea),
          chosenLegs: legs,
          chargeableWeightKg: sea.chargeableWeightKg,
          recommendedFor: (() => {
            const resolvedSeaLoad = resolveEffectiveLoadType(cargo, 'sea');
            if (resolvedSeaLoad === 'FCL') return 'Cadena FCL puerta a puerta vía terminal marítima regular';
            if (resolvedSeaLoad === 'DRY_BULK') return 'Cadena intermodal de granel sólido (tolva/bañera + bodega)';
            if (resolvedSeaLoad === 'LIQUID_BULK') return 'Cadena multimodal en cisterna / ISO-Tank';
            if (resolvedSeaLoad === 'BREAKBULK') return 'Cadena especial Breakbulk / carga de proyecto en muelle';
            if (resolvedSeaLoad === 'RORO') return 'Cadena Ro-Ro rodada puerta a puerto';
            return 'Consolidado LCL con acarreos terrestres y transbordos integrados';
          })(),
          cargo,
          effectiveLoadType: resolveEffectiveLoadType(cargo, 'sea'),
          extraTransfers: Math.max(0, sea.transfersCount - (sea.legs.length - 1)),
        })
      );
    }
  }

  if (out.length === 0 && road?.feasible) {
    const legs = road.legs.map((leg, i) => ({
      ...leg,
      id: `mm-roadfb-${i + 1}`,
      order: i + 1,
    }));
    out.push(
      buildMultimodalEntry({
        id: 'multimodal-primary',
        variantIndex: 0,
        variantLabel: 'Distribución directa',
        subtitle: 'Corredor regional puerta a puerta',
        chosenLegs: legs,
        chargeableWeightKg: road.chargeableWeightKg,
        recommendedFor: 'Distancia corta optimizada por carretera directa',
        cargo,
        effectiveLoadType: resolveEffectiveLoadType(cargo, 'road'),
      })
    );
  }

  if (out.length === 0) {
    return [
      {
        id: 'multimodal-primary',
        mode: 'multimodal',
        label: 'Multimodal Combinado',
        subtitle: 'No hay combinación multimodal viable',
        providerId: 'multimodal-orchestrator',
        providerName: 'Orquestador Multimodal',
        feasible: false,
        infeasibleReason: 'No se pudieron combinar tramos viables para el par origen-destino.',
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
        provenanceSummary: 'Orquestador Multimodal',
        disclaimer: '',
        legs: [],
      },
    ];
  }

  return out.slice(0, 3);
}
