import {
  INCOTERM_BREAKDOWNS,
  RA2_INCOTERMS,
  SEA_ONLY_INCOTERMS,
  type IncotermParty,
  type LabMode,
  type Ra2Hub,
  type Ra2IncotermCode,
  type Ra2LegInput,
} from '../data/ra2Cases';
import type {
  PlacePoint,
  RouteAlternative,
  RouteLeg,
  ShipmentLoadType,
  TransportMode,
} from '../types/logistics';

export interface SimulatorIncotermEligibilityItem {
  code: Ra2IncotermCode;
  allowed: boolean;
  reason?: string;
  expertTip?: string;
}

export interface SimulatorIncotermEligibilitySummary {
  byCode: Record<Ra2IncotermCode, SimulatorIncotermEligibilityItem>;
  blockedItems: Array<{ code: Ra2IncotermCode; reason: string }>;
  activeTip: string | null;
  recommendedHint: string;
  isInternational: boolean;
  hasMaritimeSupport: boolean;
}

const EU_CUSTOMS_UNION_CODES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR',
  'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
  'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
]);

function inferCountryToken(point?: PlacePoint | null): string | null {
  if (!point) return null;
  if (point.countryCode && point.countryCode.trim().length >= 2) {
    return point.countryCode.trim().toUpperCase();
  }
  const addr = (point.formattedAddress || point.name || '').trim();
  if (!addr) return null;
  const parts = addr
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const last = parts[parts.length - 1]
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // EU-27 aliases
  if (/^(spain|espana|es)$/.test(last)) return 'ES';
  if (/^(netherlands|the netherlands|paises bajos|holanda|nl)$/.test(last)) return 'NL';
  if (/^(germany|alemania|de|deutschland)$/.test(last)) return 'DE';
  if (/^(france|francia|fr)$/.test(last)) return 'FR';
  if (/^(italy|italia|it)$/.test(last)) return 'IT';
  if (/^(portugal|pt)$/.test(last)) return 'PT';
  if (/^(belgium|belgica|belgie|belgique|be)$/.test(last)) return 'BE';
  if (/^(poland|polonia|polska|pl)$/.test(last)) return 'PL';
  if (/^(austria|at|osterreich)$/.test(last)) return 'AT';
  if (/^(czechia|czech republic|chequia|republica checa|cz)$/.test(last)) return 'CZ';
  if (/^(sweden|suecia|sverige|se)$/.test(last)) return 'SE';
  if (/^(denmark|dinamarca|danmark|dk)$/.test(last)) return 'DK';
  if (/^(finland|finlandia|suomi|fi)$/.test(last)) return 'FI';
  if (/^(ireland|irlanda|eire|ie)$/.test(last)) return 'IE';
  if (/^(greece|grecia|hellas|gr|el)$/.test(last)) return 'GR';
  if (/^(hungary|hungria|magyarorszag|hu)$/.test(last)) return 'HU';
  if (/^(romania|rumania|ro)$/.test(last)) return 'RO';
  if (/^(bulgaria|bg)$/.test(last)) return 'BG';
  if (/^(croatia|croacia|hrvatska|hr)$/.test(last)) return 'HR';
  if (/^(slovakia|eslovaquia|slovensko|sk)$/.test(last)) return 'SK';
  if (/^(slovenia|eslovenia|slovenija|si)$/.test(last)) return 'SI';
  if (/^(lithuania|lituania|lietuva|lt)$/.test(last)) return 'LT';
  if (/^(latvia|letonia|latvija|lv)$/.test(last)) return 'LV';
  if (/^(estonia|eesti|ee)$/.test(last)) return 'EE';
  if (/^(luxembourg|luxemburgo|lu)$/.test(last)) return 'LU';
  if (/^(malta|mt)$/.test(last)) return 'MT';
  if (/^(cyprus|chipre|cy)$/.test(last)) return 'CY';

  // Non-EU European & global key markets (require DUA customs clearance vs EU)
  if (/^(united kingdom|uk|reino unido|great britain|england|scotland|gb)$/.test(last)) return 'GB';
  if (/^(switzerland|suiza|schweiz|suisse|ch)$/.test(last)) return 'CH';
  if (/^(norway|noruega|norge|no)$/.test(last)) return 'NO';
  if (/^(morocco|marruecos|maroc|ma)$/.test(last)) return 'MA';
  if (/^(turkey|turquia|turkiye|tr)$/.test(last)) return 'TR';
  if (/^(united states|usa|ee\.?\s*uu\.?|estados unidos|us)$/.test(last)) return 'US';
  if (/^(canada|ca)$/.test(last)) return 'CA';
  if (/^(mexico|mejico|mx)$/.test(last)) return 'MX';
  if (/^(china|cn)$/.test(last)) return 'CN';
  if (/^(japan|japon|jp)$/.test(last)) return 'JP';
  if (/^(south korea|corea del sur|kr)$/.test(last)) return 'KR';
  if (/^(singapore|singapur|sg)$/.test(last)) return 'SG';
  if (/^(brazil|brasil|br)$/.test(last)) return 'BR';
  if (/^(argentina|ar)$/.test(last)) return 'AR';
  if (/^(chile|cl)$/.test(last)) return 'CL';
  if (/^(colombia|co)$/.test(last)) return 'CO';
  if (/^(india|in)$/.test(last)) return 'IN';
  if (/^(united arab emirates|emiratos arabes unidos|uae|ae)$/.test(last)) return 'AE';

  return last.toUpperCase();
}

function isSpecialCustomsExclave(point?: PlacePoint | null): boolean {
  if (!point) return false;
  const text = `${point.name || ''} ${point.formattedAddress || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /\b(canarias|canary islands|tenerife|gran canaria|las palmas|lanzarote|fuerteventura|la palma|ceuta|melilla|campione|livigno|helgoland)\b/.test(
    text
  );
}

function haversineStraightKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

const MAINLAND_EUROPE_CODES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IT', 'LV', 'LT', 'LU', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI',
  'ES', 'SE', 'CH', 'NO',
]);

export interface CorridorGeographySummary {
  origCountry: string | null;
  destCountry: string | null;
  hasBothEndpoints: boolean;
  directKm: number;
  origExclave: boolean;
  destExclave: boolean;
  isInternational: boolean;
  sameDomesticNoCustoms: boolean;
  isIntraEuCustomsUnion: boolean;
  crossesCustomsBorder: boolean;
  likelyNeedsSeaOrAir: boolean;
}

export function analyzeCorridorGeography(
  origin?: PlacePoint | null,
  destination?: PlacePoint | null,
  loadType: ShipmentLoadType = 'auto'
): CorridorGeographySummary {
  const origCountry = inferCountryToken(origin);
  const destCountry = inferCountryToken(destination);
  const hasBothEndpoints = Boolean(origin && destination);
  const directKm =
    origin && destination ? haversineStraightKm(origin.location, destination.location) : 0;

  const origExclave = isSpecialCustomsExclave(origin);
  const destExclave = isSpecialCustomsExclave(destination);

  const isInternational = hasBothEndpoints
    ? origCountry && destCountry
      ? origCountry !== destCountry
      : directKm > 1050
    : loadType === 'FCL' || loadType === 'LCL' || loadType === 'AIR_EXPRESS';

  const sameDomesticNoCustoms = Boolean(
    hasBothEndpoints &&
      origCountry &&
      destCountry &&
      origCountry === destCountry &&
      origExclave === destExclave
  );

  const isIntraEuCustomsUnion = Boolean(
    hasBothEndpoints &&
      origCountry &&
      destCountry &&
      origCountry !== destCountry &&
      EU_CUSTOMS_UNION_CODES.has(origCountry) &&
      EU_CUSTOMS_UNION_CODES.has(destCountry) &&
      !origExclave &&
      !destExclave
  );

  const crossesCustomsBorder = hasBothEndpoints
    ? origCountry && destCountry
      ? !sameDomesticNoCustoms && !isIntraEuCustomsUnion
      : directKm > 1400
    : loadType === 'FCL' || loadType === 'LCL' || loadType === 'AIR_EXPRESS';

  const bothMainlandEurope = Boolean(
    hasBothEndpoints &&
      origCountry &&
      destCountry &&
      MAINLAND_EUROPE_CODES.has(origCountry) &&
      MAINLAND_EUROPE_CODES.has(destCountry) &&
      !origExclave &&
      !destExclave
  );

  const likelyNeedsSeaOrAir = hasBothEndpoints
    ? origExclave !== destExclave ||
      !bothMainlandEurope ||
      directKm > 2350
    : loadType === 'FCL' || loadType === 'LCL' || loadType === 'AIR_EXPRESS';

  return {
    origCountry,
    destCountry,
    hasBothEndpoints,
    directKm,
    origExclave,
    destExclave,
    isInternational,
    sameDomesticNoCustoms,
    isIntraEuCustomsUnion,
    crossesCustomsBorder,
    likelyNeedsSeaOrAir,
  };
}

export function evaluateSimulatorIncotermEligibility(params: {
  origin?: PlacePoint | null;
  destination?: PlacePoint | null;
  loadType?: ShipmentLoadType;
  focusMode?: TransportMode | 'all';
  route?: RouteAlternative | null;
  routes?: RouteAlternative[];
  selectedIncoterm?: Ra2IncotermCode | null;
}): SimulatorIncotermEligibilitySummary {
  const {
    origin,
    destination,
    loadType = 'auto',
    focusMode = 'all',
    route,
    routes,
    selectedIncoterm,
  } = params;

  const geo = analyzeCorridorGeography(origin, destination, loadType);
  const {
    origCountry,
    destCountry,
    origExclave,
    destExclave,
    isInternational,
    sameDomesticNoCustoms,
    isIntraEuCustomsUnion,
    crossesCustomsBorder,
  } = geo;

  const isDomesticKnown = sameDomesticNoCustoms;

  const feasibleRoutes = (routes || []).filter((r) => r.feasible);
  const hasComputedRoutes = feasibleRoutes.length > 0;
  const anyMaritimeRouteAvailable = feasibleRoutes.some(
    (r) =>
      r.mode !== 'air' &&
      !r.legs.some((l) => l.mode === 'air') &&
      r.legs.some((l) => l.mode === 'sea')
  );
  const anyDirectRoadRouteAvailable = feasibleRoutes.some(
    (r) => r.mode === 'road' && r.legs.every((l) => l.mode === 'road')
  );

  const effectiveLoad = route?.effectiveLoadType || loadType;
  const routeHasSeaLeg = route
    ? route.mode !== 'air' &&
      !route.legs.some((l) => l.mode === 'air') &&
      route.legs.some((l) => l.mode === 'sea')
    : false;

  // Sea-only Incoterms (FAS, FOB, CFR, CIF) require maritime/waterway leg or compatible maritime setup
  let hasMaritimeSupport = true;
  if (loadType === 'FTL' || loadType === 'LTL' || loadType === 'AIR_EXPRESS') {
    hasMaritimeSupport = false;
  } else if (focusMode === 'road' || focusMode === 'rail' || focusMode === 'air') {
    hasMaritimeSupport = false;
  } else if (hasComputedRoutes) {
    hasMaritimeSupport = anyMaritimeRouteAvailable;
  } else if (route) {
    hasMaritimeSupport = routeHasSeaLeg;
  }

  const isContainerizedSea = effectiveLoad === 'FCL' || effectiveLoad === 'LCL';
  const isBulkOrBreakbulk =
    effectiveLoad === 'DRY_BULK' ||
    effectiveLoad === 'LIQUID_BULK' ||
    effectiveLoad === 'BREAKBULK';
  const isRoro = effectiveLoad === 'RORO';

  const byCode = {} as Record<Ra2IncotermCode, SimulatorIncotermEligibilityItem>;
  const blockedItems: Array<{ code: Ra2IncotermCode; reason: string }> = [];

  for (const inc of RA2_INCOTERMS) {
    const code = inc.code;
    let allowed = true;
    let reason: string | undefined;
    let expertTip: string | undefined;

    if (SEA_ONLY_INCOTERMS.includes(code)) {
      if (!hasMaritimeSupport) {
        allowed = false;
        if (route) {
          reason = `${code} es exclusivo de transporte marítimo/fluvial y esta ruta no incluye barco (usa FCA, CPT, CIP o DAP).`;
        } else if (loadType === 'AIR_EXPRESS') {
          reason = `${code} no es válido para carga aérea Express (usa FCA, CPT o CIP).`;
        } else if (loadType === 'FTL' || loadType === 'LTL') {
          reason = `${code} es solo marítimo y no aplica a camión FTL/LTL (usa FCA, CPT, CIP o DAP).`;
        } else {
          reason = `${code} requiere vía marítima o fluvial; incompatible con modo ${focusMode}.`;
        }
      } else if (code === 'FAS' && (isContainerizedSea || isRoro)) {
        allowed = false;
        reason = isRoro
          ? 'FAS no encaja en carga rodada Ro-Ro: el vehículo embarca directamente por rampa (usa FCA o FOB).'
          : 'FAS no procede para contenedores (FCL/LCL): el contenedor se entrega en terminal antes de embarcar (usa FCA o FOB).';
      } else if (isBulkOrBreakbulk) {
        expertTip = `${code} encaja plenamente en graneles o Breakbulk (mercancía no contenerizada entregada al costado o a bordo del buque).`;
      } else if (isContainerizedSea && (code === 'FOB' || code === 'CFR' || code === 'CIF')) {
        expertTip = `Criterio ICC 2020: Para contenedor (${effectiveLoad}) entregado en terminal portuaria, la Cámara de Comercio Internacional recomienda FCA, CPT o CIP en lugar de ${code}.`;
      }
    } else if (code === 'EXW') {
      if (crossesCustomsBorder) {
        allowed = false;
        if (origCountry === 'ES' && destCountry === 'ES' && origExclave !== destExclave) {
          reason =
            'EXW no procede entre Península/Baleares y Canarias, Ceuta o Melilla: existe frontera fiscal/aduanera (DUA de exportación). Usa FCA.';
        } else {
          reason =
            'EXW no tiene sentido fuera de la Unión Aduanera (ej. fuera de la UE-27, Reino Unido, Suiza, Noruega, Marruecos o intercontinental): obliga al comprador extranjero a tramitar el DUA de exportación en origen. Usa FCA.';
        }
      } else if (loadType === 'FCL' || loadType === 'LCL' || loadType === 'AIR_EXPRESS') {
        allowed = false;
        reason = `EXW no es operativo en carga ${
          loadType === 'AIR_EXPRESS' ? 'aérea' : 'contenerizada (' + loadType + ')'
        } entregada a terminal/transitario. Usa FCA.`;
      } else if (focusMode === 'sea' || focusMode === 'air' || focusMode === 'rail') {
        allowed = false;
        reason = `EXW no procede al priorizar transporte ${
          focusMode === 'sea' ? 'marítimo' : focusMode === 'air' ? 'aéreo' : 'ferroviario'
        }: usa FCA.`;
      } else if (hasComputedRoutes && !anyDirectRoadRouteAvailable) {
        allowed = false;
        reason =
          'EXW requiere recogida directa por carretera sin tramo marítimo/aéreo/ferroviario; este corredor no dispone de carretera directa viable (usa FCA).';
      } else if (!hasComputedRoutes && route && route.mode !== 'road') {
        allowed = false;
        reason =
          'EXW solo encaja en recogida directa por carretera en almacén dentro de la misma unión aduanera; en rutas marítimas, ferroviarias o aéreas usa FCA.';
      } else if (isIntraEuCustomsUnion) {
        expertTip =
          'EXW válido dentro de la Unión Aduanera UE-27 (libre circulación sin aduanas ni DUA de exportación). Precaución: la carga al camión en tu muelle corre a riesgo/coste del comprador; si cargas tú, conviene más FCA.';
      } else {
        expertTip =
          'EXW viable dentro del mismo territorio aduanero (sin aduana de exportación). El comprador asume riesgo y carga sobre vehículo en tu almacén.';
      }
    } else if (code === 'DDP') {
      if (isDomesticKnown || isIntraEuCustomsUnion) {
        expertTip = isIntraEuCustomsUnion
          ? 'En envíos intracomunitarios UE-27 (sin aranceles ni DUA), DDP equivale operativamente a DAP.'
          : 'En envío nacional (sin aduana de importación), DDP equivale operativamente a DAP.';
      } else if (crossesCustomsBorder) {
        expertTip =
          'DDP exige que el vendedor despache de importación y liquide aranceles/IVA en el país de destino.';
      }
    }

    byCode[code] = { code, allowed, reason, expertTip };
    if (!allowed && reason) {
      blockedItems.push({ code, reason });
    }
  }

  const activeTip =
    selectedIncoterm && byCode[selectedIncoterm]
      ? byCode[selectedIncoterm].reason || byCode[selectedIncoterm].expertTip || null
      : null;

  const recommendedHint = !hasMaritimeSupport
    ? loadType === 'AIR_EXPRESS' || focusMode === 'air'
      ? 'Recomendados en carga aérea: FCA, CPT o CIP.'
      : !crossesCustomsBorder
        ? isIntraEuCustomsUnion
          ? 'Unión Aduanera UE-27 (sin DUA): válidos FCA, CPT, CIP, DAP, DPU, DDP y EXW (en recogida directa en fábrica).'
          : 'Transporte nacional (sin frontera aduanera): válidos FCA, CPT, DAP, DPU y EXW.'
        : 'Exportación fuera de la Unión Aduanera (con DUA): recomendados FCA, CPT, CIP o DAP (EXW bloqueado).'
    : isBulkOrBreakbulk
      ? 'En graneles / Breakbulk marítimo: FAS, FOB, CFR y CIF son plenamente operativos junto con FCA/CPT/CIP.'
      : isContainerizedSea
        ? 'Recomendados ICC para contenedor (FCL/LCL): FCA, CPT, CIP o DAP (FOB/CFR/CIF disponibles, FAS bloqueado).'
        : 'En ruta marítima internacional: FCA, FOB, CFR, CIF, CPT, CIP o DAP.';

  return {
    byCode,
    blockedItems,
    activeTip,
    recommendedHint,
    isInternational,
    hasMaritimeSupport,
  };
}

export function isRouteCompatibleWithIncoterm(
  alt: RouteAlternative,
  incoterm: Ra2IncotermCode | null | undefined
): { compatible: boolean; reason?: string } {
  if (!incoterm) return { compatible: true };

  const hasSeaLeg = alt.legs.some((l) => l.mode === 'sea');
  const hasAirLeg = alt.mode === 'air' || alt.legs.some((l) => l.mode === 'air');
  const hasRailLeg = alt.mode === 'rail' || alt.legs.some((l) => l.mode === 'rail');

  if (SEA_ONLY_INCOTERMS.includes(incoterm)) {
    if (hasAirLeg) {
      return {
        compatible: false,
        reason: `Incoterm ${incoterm} es exclusivamente marítimo/fluvial: no permite envío aéreo ni vuelo como transporte principal (usa FCA, CPT o CIP).`,
      };
    }
    if (!hasSeaLeg) {
      if (hasRailLeg) {
        return {
          compatible: false,
          reason: `Incoterm ${incoterm} es exclusivo de barco/vía navegable y esta ruta ferroviaria no incluye tramo marítimo (usa FCA, CPT, CIP o DAP).`,
        };
      }
      return {
        compatible: false,
        reason: `Incoterm ${incoterm} requiere transporte marítimo en buque y no aplica a carretera directa sin barco (usa FCA, CPT, CIP, DAP o EXW).`,
      };
    }
    if (
      incoterm === 'FAS' &&
      (alt.effectiveLoadType === 'FCL' ||
        alt.effectiveLoadType === 'LCL' ||
        alt.effectiveLoadType === 'RORO')
    ) {
      return {
        compatible: false,
        reason:
          alt.effectiveLoadType === 'RORO'
            ? 'FAS no aplica en carga rodada Ro-Ro (usa FCA o FOB).'
            : `FAS no procede para contenedores (${alt.effectiveLoadType}) entregados en terminal: úsalo en graneles/Breakbulk o cambia a FCA/FOB.`,
      };
    }
    return { compatible: true };
  }

  if (incoterm === 'EXW') {
    const isDirectRoad = alt.mode === 'road' && alt.legs.every((l) => l.mode === 'road');
    if (!isDirectRoad) {
      return {
        compatible: false,
        reason:
          'Incoterm EXW solo es compatible con recogida directa por carretera en el almacén del vendedor dentro de la misma unión aduanera; para rutas marítimas, aéreas o ferroviarias usa FCA.',
      };
    }
    return { compatible: true };
  }

  return { compatible: true };
}

export function applyIncotermFilterToAlternatives(
  alternatives: RouteAlternative[],
  incoterm: Ra2IncotermCode | null | undefined
): RouteAlternative[] {
  if (!incoterm) return alternatives;
  return alternatives.map((alt) => {
    if (!alt.feasible) return alt;
    const check = isRouteCompatibleWithIncoterm(alt, incoterm);
    if (check.compatible) return alt;
    return {
      ...alt,
      feasible: false,
      infeasibleReason: check.reason,
    };
  });
}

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
