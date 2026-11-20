import {
  INCOTERM_BREAKDOWNS,
  SEA_ONLY_INCOTERMS,
  type IncotermParty,
  type LabMode,
  type Ra2Hub,
  type Ra2IncotermCode,
  type Ra2LegInput,
} from '../data/ra2Cases';
import type { PlacePoint, RouteAlternative, RouteLeg } from '../types/logistics';

export interface RouteIncotermNodeStatus {
  nodeIndex: number;
  point: PlacePoint;
  riskTransfersHere: boolean;
  costTransfersHere: boolean;
  riskBefore: IncotermParty;
  riskAfter: IncotermParty;
  costBefore: IncotermParty;
  costAfter: IncotermParty;
  badgeLabel: string | null;
  headline: string;
  explanation: string;
}

export interface RouteIncotermLegStatus {
  legId: string;
  legIndex: number;
  costBy: IncotermParty;
  riskBy: IncotermParty;
  isCostRiskSplit: boolean;
  handoffBeforeText: string | null;
}

export interface RouteIncotermAnalysis {
  incoterm: Ra2IncotermCode;
  fullName: string;
  isSeaOnly: boolean;
  isModeCompatible: boolean;
  compatibilityWarning: string | null;
  hasCostRiskSplit: boolean;
  riskTransferNodeIndex: number;
  costTransferNodeIndex: number;
  riskTransferNodeName: string;
  costTransferNodeName: string;
  insuranceRule: string;
  keyNote: string;
  nodes: RouteIncotermNodeStatus[];
  legs: RouteIncotermLegStatus[];
}

function getMainTrunkLegIndex(modes: Array<LabMode | RouteLeg['mode']>): number {
  const seaIdx = modes.findIndex((m) => m === 'sea' || m === 'fluvial');
  if (seaIdx >= 0) return seaIdx;
  const airIdx = modes.findIndex((m) => m === 'air');
  if (airIdx >= 0) return airIdx;
  const railIdx = modes.findIndex((m) => m === 'rail');
  if (railIdx >= 0) return railIdx;
  return 0;
}

function computeHandoffNodeIndices(
  incoterm: Ra2IncotermCode,
  modes: Array<LabMode | RouteLeg['mode']>
): {
  riskNodeIndex: number;
  costNodeIndex: number;
  isModeCompatible: boolean;
  compatibilityWarning: string | null;
} {
  const n = modes.length;
  const mainIdx = getMainTrunkLegIndex(modes);
  const seaIdx = modes.findIndex((m) => m === 'sea' || m === 'fluvial');
  const isSeaOnly = SEA_ONLY_INCOTERMS.includes(incoterm);
  const isModeCompatible = !isSeaOnly || seaIdx >= 0;

  const compatibilityWarning = !isModeCompatible
    ? `${incoterm} es exclusivo de transporte marítimo o fluvial. Esta ruta no incluye barco ni puerto; en operativa real deberías usar ${
        incoterm === 'FAS' || incoterm === 'FOB' ? 'FCA' : 'CPT o CIP'
      }.`
    : null;

  if (n === 0) {
    return { riskNodeIndex: 0, costNodeIndex: 0, isModeCompatible, compatibilityWarning };
  }

  switch (incoterm) {
    case 'EXW':
      return { riskNodeIndex: 0, costNodeIndex: 0, isModeCompatible, compatibilityWarning };

    case 'FCA': {
      // If there is pre-carriage to a main terminal (port/airport/rail), handover is at mainIdx; otherwise at origin.
      const idx = n > 1 && mainIdx > 0 ? mainIdx : 0;
      return { riskNodeIndex: idx, costNodeIndex: idx, isModeCompatible, compatibilityWarning };
    }

    case 'FAS':
    case 'FOB': {
      const idx = seaIdx >= 0 ? seaIdx : n > 1 && mainIdx > 0 ? mainIdx : 0;
      return { riskNodeIndex: idx, costNodeIndex: idx, isModeCompatible, compatibilityWarning };
    }

    case 'CPT':
    case 'CIP': {
      const riskIdx = n > 1 && mainIdx > 0 ? mainIdx : 0;
      const costIdx = mainIdx + 1 <= n ? Math.max(riskIdx + 1, mainIdx + 1) : n;
      return {
        riskNodeIndex: Math.min(riskIdx, n),
        costNodeIndex: Math.min(costIdx, n),
        isModeCompatible,
        compatibilityWarning,
      };
    }

    case 'CFR':
    case 'CIF': {
      const riskIdx = seaIdx >= 0 ? seaIdx : n > 1 && mainIdx > 0 ? mainIdx : 0;
      const seaEndIdx = seaIdx >= 0 ? seaIdx + 1 : n;
      return {
        riskNodeIndex: Math.min(riskIdx, n),
        costNodeIndex: Math.min(Math.max(riskIdx + 1, seaEndIdx), n),
        isModeCompatible,
        compatibilityWarning,
      };
    }

    case 'DAP':
    case 'DPU':
    case 'DDP':
      return { riskNodeIndex: n, costNodeIndex: n, isModeCompatible, compatibilityWarning };
  }
}

function partyLabel(p: IncotermParty): string {
  return p === 'seller' ? 'Vendedor' : 'Comprador';
}

function buildNodeExplanation(
  incoterm: Ra2IncotermCode,
  nodeIdx: number,
  totalNodes: number,
  riskTransfersHere: boolean,
  costTransfersHere: boolean,
  riskAfter: IncotermParty,
  costAfter: IncotermParty
): { headline: string; explanation: string; badgeLabel: string | null } {
  const breakdown = INCOTERM_BREAKDOWNS[incoterm];
  const isOrigin = nodeIdx === 0;
  const isDest = nodeIdx === totalNodes - 1;

  if (riskTransfersHere && costTransfersHere) {
    const specificNote =
      incoterm === 'EXW'
        ? 'En fábrica/almacén de origen: el comprador asume coste y riesgo desde la carga inicial.'
        : incoterm === 'FCA'
          ? 'Al entregar la carga al porteador principal designado: coste y riesgo pasan al comprador.'
          : incoterm === 'FAS'
            ? 'Al depositar la mercancía al costado del buque en el muelle: el comprador asume estiba, flete y riesgo.'
            : incoterm === 'FOB'
              ? 'Cuando la mercancía queda a bordo del buque en este puerto: coste y riesgo pasan al comprador.'
              : incoterm === 'DAP'
                ? 'En destino acordado, lista para descargar: el comprador asume la descarga y el despacho de importación.'
                : incoterm === 'DPU'
                  ? 'En destino acordado, una vez descargada del transporte: el vendedor asume incluso la descarga.'
                  : 'En destino final ya despachada de importación (derechos pagados): entrega completa del vendedor.';

    return {
      badgeLabel: 'Coste + Riesgo → Comprador',
      headline: `Traspaso completo (${incoterm}) en este punto`,
      explanation: specificNote,
    };
  }

  if (riskTransfersHere) {
    return {
      badgeLabel: 'Riesgo → Comprador',
      headline: `⚡ Aquí pasa el RIESGO al Comprador (${incoterm})`,
      explanation: `${breakdown.riskTransferPoint} El Vendedor sigue pagando el flete principal hasta destino, pero cualquier siniestro en tránsito corre por cuenta del Comprador.`,
    };
  }

  if (costTransfersHere) {
    return {
      badgeLabel: 'Coste → Comprador',
      headline: `💶 Aquí termina el COSTE del Vendedor (${incoterm})`,
      explanation: `${breakdown.costTransferPoint} A partir de aquí, descarga, despacho de importación y transporte interior final los paga el Comprador.`,
    };
  }

  if (isOrigin) {
    return {
      badgeLabel: null,
      headline: `Salida en origen (${incoterm})`,
      explanation: `Tramo cubierto por: Coste ${partyLabel(costAfter)} · Riesgo ${partyLabel(riskAfter)}.`,
    };
  }

  if (isDest) {
    return {
      badgeLabel: null,
      headline: `Llegada a destino (${incoterm})`,
      explanation: `En este último tramo: Coste ${partyLabel(costAfter)} · Riesgo ${partyLabel(riskAfter)}.`,
    };
  }

  return {
    badgeLabel: null,
    headline: `Punto de tránsito (${incoterm})`,
    explanation: `Al continuar desde aquí: Coste a cargo del ${partyLabel(costAfter)} · Riesgo a cargo del ${partyLabel(riskAfter)}.`,
  };
}

export function analyzeRouteIncoterm(
  route: RouteAlternative | undefined | null,
  incoterm: Ra2IncotermCode | null | undefined,
  origin?: PlacePoint | null,
  destination?: PlacePoint | null
): RouteIncotermAnalysis | null {
  if (!route || !incoterm || route.legs.length === 0) return null;

  const breakdown = INCOTERM_BREAKDOWNS[incoterm];
  const modes = route.legs.map((l) => l.mode);
  const { riskNodeIndex, costNodeIndex, isModeCompatible, compatibilityWarning } =
    computeHandoffNodeIndices(incoterm, modes);

  // Build ordered node points N_0 .. N_n
  const nodePoints: PlacePoint[] = [route.legs[0].from || origin!].filter(Boolean);
  for (const leg of route.legs) {
    nodePoints.push(leg.to || destination!);
  }
  const totalNodes = nodePoints.length;

  const nodes: RouteIncotermNodeStatus[] = nodePoints.map((pt, idx) => {
    const riskTransfersHere = idx === riskNodeIndex;
    const costTransfersHere = idx === costNodeIndex;
    const riskBefore: IncotermParty = idx <= riskNodeIndex ? 'seller' : 'buyer';
    const riskAfter: IncotermParty = idx < riskNodeIndex ? 'seller' : 'buyer';
    const costBefore: IncotermParty = idx <= costNodeIndex ? 'seller' : 'buyer';
    const costAfter: IncotermParty = idx < costNodeIndex ? 'seller' : 'buyer';

    const copy = buildNodeExplanation(
      incoterm,
      idx,
      totalNodes,
      riskTransfersHere,
      costTransfersHere,
      riskAfter,
      costAfter
    );

    return {
      nodeIndex: idx,
      point: pt,
      riskTransfersHere,
      costTransfersHere,
      riskBefore,
      riskAfter,
      costBefore,
      costAfter,
      ...copy,
    };
  });

  const legs: RouteIncotermLegStatus[] = route.legs.map((leg, idx) => {
    const costBy: IncotermParty = idx < costNodeIndex ? 'seller' : 'buyer';
    const riskBy: IncotermParty = idx < riskNodeIndex ? 'seller' : 'buyer';
    const nodeBefore = nodes[idx];
    const handoffBeforeText = nodeBefore?.badgeLabel
      ? `${nodeBefore.point.name}: ${nodeBefore.headline}`
      : null;
    return {
      legId: leg.id,
      legIndex: idx,
      costBy,
      riskBy,
      isCostRiskSplit: costBy !== riskBy,
      handoffBeforeText,
    };
  });

  return {
    incoterm,
    fullName: breakdown.fullName,
    isSeaOnly: SEA_ONLY_INCOTERMS.includes(incoterm),
    isModeCompatible,
    compatibilityWarning,
    hasCostRiskSplit: riskNodeIndex !== costNodeIndex,
    riskTransferNodeIndex: riskNodeIndex,
    costTransferNodeIndex: costNodeIndex,
    riskTransferNodeName: nodePoints[riskNodeIndex]?.name || 'Origen',
    costTransferNodeName: nodePoints[costNodeIndex]?.name || 'Destino',
    insuranceRule: breakdown.insuranceRule,
    keyNote: breakdown.keyNote,
    nodes,
    legs,
  };
}

export function analyzeLabLegsIncoterm(
  legsInput: Array<Ra2LegInput & { fromHub?: Ra2Hub; toHub?: Ra2Hub }>,
  incoterm: Ra2IncotermCode,
  originHub?: Ra2Hub,
  destinationHub?: Ra2Hub
): RouteIncotermAnalysis | null {
  if (!legsInput || legsInput.length === 0) return null;
  const toPlace = (h: Ra2Hub | undefined, fallbackName: string): PlacePoint => ({
    id: h?.id || fallbackName,
    name: h ? `${h.name} (${h.city})` : fallbackName,
    formattedAddress: h ? `${h.city}, ${h.country}` : fallbackName,
    location: h?.location || { lat: 0, lng: 0 },
    placeSource: 'HUB_REFERENCE',
  });

  const pseudoRoute: RouteAlternative = {
    id: 'lab-route',
    mode: 'multimodal',
    label: 'Ruta diseñada',
    subtitle: '',
    providerId: 'lab',
    providerName: 'RouteGen',
    feasible: true,
    totalDistanceKm: 0,
    totalDurationHours: 0,
    transitDurationHours: 0,
    handlingAndRestHours: 0,
    transfersCount: Math.max(0, legsInput.length - 1),
    estimatedCostEur: 0,
    costRangeEur: [0, 0],
    tollCostEur: 0,
    co2Kg: 0,
    co2GramsPerTonneKm: 0,
    chargeableWeightKg: 0,
    primaryProvenance: 'SIMULATED_CORRIDOR',
    provenanceSummary: '',
    disclaimer: '',
    legs: legsInput.map((l, idx) => ({
      id: l.id,
      order: idx + 1,
      mode: l.mode === 'fluvial' ? 'sea' : l.mode,
      title: `Tramo ${idx + 1}`,
      from: toPlace(l.fromHub || (idx === 0 ? originHub : undefined), l.fromHubId),
      to: toPlace(
        l.toHub || (idx === legsInput.length - 1 ? destinationHub : undefined),
        l.toHubId
      ),
      distanceKm: 0,
      durationHours: 0,
      costEur: 0,
      co2Kg: 0,
      pathCoordinates: [],
      provenance: 'SIMULATED_CORRIDOR',
      provenanceDetail: '',
    })),
  };

  // Preserve exact fluvial mode check via original legsInput
  const analysis = analyzeRouteIncoterm(
    pseudoRoute,
    incoterm,
    originHub ? toPlace(originHub, originHub.name) : null,
    destinationHub ? toPlace(destinationHub, destinationHub.name) : null
  );
  return analysis;
}
