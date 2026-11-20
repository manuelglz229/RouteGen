import type { LatLng, PlacePoint, RouteAlternative, RouteRiskAlert, TransportMode } from '../types/logistics';

const WESTERN_BLOC_COUNTRIES = [
  'spain', 'españa', 'france', 'francia', 'germany', 'alemania', 'italy', 'italia',
  'portugal', 'netherlands', 'países bajos', 'holanda', 'belgium', 'bélgica', 'poland', 'polonia',
  'united kingdom', 'reino unido', 'uk', 'ireland', 'irlanda', 'sweden', 'suecia',
  'finland', 'finlandia', 'denmark', 'dinamarca', 'norway', 'noruega', 'switzerland', 'suiza',
  'austria', 'czech', 'chequia', 'slovakia', 'eslovaquia', 'hungary', 'hungría',
  'romania', 'rumania', 'bulgaria', 'greece', 'grecia', 'croatia', 'croacia',
  'estonia', 'latvia', 'letonia', 'lithuania', 'lituania', 'luxembourg', 'luxemburgo',
  'united states', 'estados unidos', 'usa', 'u.s.', 'canada', 'canadá', 'australia', 'japan', 'japón',
  'south korea', 'corea del sur',
];

const WESTERN_ISO = new Set([
  'ES', 'FR', 'DE', 'IT', 'PT', 'NL', 'BE', 'PL', 'GB', 'IE', 'SE', 'FI', 'DK', 'NO', 'CH',
  'AT', 'CZ', 'SK', 'HU', 'RO', 'BG', 'GR', 'HR', 'SI', 'EE', 'LV', 'LT', 'LU', 'MT', 'CY',
  'US', 'CA', 'AU', 'JP', 'KR',
]);

type GeoZone = 'WESTERN' | 'RU_BY' | 'UA' | 'IR' | 'SY_YE_SD_LY' | 'KP' | 'OTHER';

function detectCountryZone(text: string, countryCode?: string, loc?: LatLng): GeoZone {
  const cc = (countryCode || '').toUpperCase();
  if (cc === 'RU' || cc === 'BY') return 'RU_BY';
  if (cc === 'UA') return 'UA';
  if (cc === 'IR') return 'IR';
  if (cc === 'KP') return 'KP';
  if (['SY', 'YE', 'SD', 'LY'].includes(cc)) return 'SY_YE_SD_LY';
  if (WESTERN_ISO.has(cc)) return 'WESTERN';

  const t = text.toLowerCase();
  if (
    /\b(russia|rusia|moscow|moscú|moscu|st\.?\s*petersburg|san petersburgo|belarus|bielorrusia|minsk|novorossiysk|kaliningrad|vladivostok)\b/i.test(
      t
    )
  ) {
    return 'RU_BY';
  }
  if (/\b(ukraine|ucrania|kyiv|kiev|odesa|odessa|lviv)\b/i.test(t)) {
    return 'UA';
  }
  if (/\b(iran|irán|tehran|teherán|bandar abbas)\b/i.test(t)) {
    return 'IR';
  }
  if (/\b(north korea|corea del norte|pyongyang)\b/i.test(t)) {
    return 'KP';
  }
  if (/\b(syria|siria|yemen|sudan|sudán|libya|libia|hodeidah|aden)\b/i.test(t)) {
    return 'SY_YE_SD_LY';
  }
  if (WESTERN_BLOC_COUNTRIES.some((name) => t.includes(name))) {
    return 'WESTERN';
  }

  // Coarse coordinate fallback for Russia / Ukraine when address text lacks country
  if (loc) {
    if (loc.lat >= 51.5 && loc.lat <= 75 && loc.lng >= 27.5 && loc.lng <= 179) {
      return 'RU_BY';
    }
    if (loc.lat >= 45 && loc.lat <= 52 && loc.lng >= 22.5 && loc.lng <= 40) {
      return 'UA';
    }
  }
  return 'OTHER';
}

function pathTouchesBox(
  coords: LatLng[],
  box: { minLat: number; maxLat: number; minLng: number; maxLng: number }
): boolean {
  for (let i = 0; i < coords.length; i++) {
    const p = coords[i];
    if (
      p.lat >= box.minLat &&
      p.lat <= box.maxLat &&
      p.lng >= box.minLng &&
      p.lng <= box.maxLng
    ) {
      return true;
    }
  }
  return false;
}

export function evaluateCorridorRiskAlerts(params: {
  originName: string;
  originAddress?: string;
  originCountryCode?: string;
  originLocation?: LatLng;
  destName: string;
  destAddress?: string;
  destCountryCode?: string;
  destLocation?: LatLng;
  mode: TransportMode;
  pathCoordinates?: LatLng[];
  detailText?: string;
}): RouteRiskAlert[] {
  const alerts: RouteRiskAlert[] = [];
  const origZone = detectCountryZone(
    `${params.originName} ${params.originAddress || ''}`,
    params.originCountryCode,
    params.originLocation
  );
  const destZone = detectCountryZone(
    `${params.destName} ${params.destAddress || ''}`,
    params.destCountryCode,
    params.destLocation
  );

  const hasWestRuPair =
    (origZone === 'WESTERN' && destZone === 'RU_BY') ||
    (origZone === 'RU_BY' && destZone === 'WESTERN');
  const touchesRuBy = origZone === 'RU_BY' || destZone === 'RU_BY';
  const touchesUa = origZone === 'UA' || destZone === 'UA';
  const touchesIr = origZone === 'IR' || destZone === 'IR';
  const touchesHighConflict =
    origZone === 'SY_YE_SD_LY' || destZone === 'SY_YE_SD_LY' || origZone === 'KP' || destZone === 'KP';

  if (hasWestRuPair) {
    if (params.mode === 'air' || params.mode === 'multimodal') {
      alerts.push({
        id: 'sanctions-air-west-ru',
        severity: 'high',
        category: 'airspace',
        title: 'Espacio aéreo cerrado y sanciones UE/EE.UU. ↔ Rusia/Bielorrusia',
        description:
          'Los vuelos directos están prohibidos por cierre mutuo de espacio aéreo. Cualquier tránsito vía terceros países (p. ej. Estambul o Dubái) exige control estricto de sanciones, doble uso y embargos aduaneros.',
        affectedModes: ['air', 'multimodal'],
      });
    }
    if (params.mode === 'road' || params.mode === 'rail' || params.mode === 'multimodal') {
      alerts.push({
        id: 'sanctions-land-west-ru',
        severity: 'high',
        category: 'sanctions',
        title: 'Restricciones fronterizas y sanciones terrestres UE ↔ Rusia/Bielorrusia',
        description:
          'Prohibición de acceso a transportistas matriculados en RU/BY, cierre de pasos fronterizos (Polonia/Bálticos/Finlandia) y fuertes controles de exportación sancionada.',
        affectedModes: ['road', 'rail', 'multimodal'],
      });
    }
    if (params.mode === 'sea') {
      alerts.push({
        id: 'sanctions-sea-west-ru',
        severity: 'high',
        category: 'sanctions',
        title: 'Sanciones marítimas y restricción portuaria UE ↔ Rusia',
        description:
          'Prohibición de escala en puertos UE a buques de pabellón ruso y fuertes restricciones de seguros P&I, carga energética y bienes sancionados.',
        affectedModes: ['sea'],
      });
    }
  } else if (touchesRuBy) {
    alerts.push({
      id: 'sanctions-ru-general',
      severity: 'medium',
      category: 'sanctions',
      title: 'Corredor sujeto a sanciones internacionales (Rusia/Bielorrusia)',
      description:
        'Comprobar listas de bienes sancionados, restricciones financieras SWIFT y requisitos de seguro marítimo/aéreo antes de operar.',
      affectedModes: [params.mode],
    });
  }

  if (touchesUa) {
    alerts.push({
      id: 'conflict-ua',
      severity: 'high',
      category: 'conflict',
      title: 'Zona de conflicto activo (Ucrania)',
      description:
        'Espacio aéreo civil cerrado y puertos del Mar Negro sometidos a corredor humanitario/militar con primas de riesgo de guerra. Operativa terrestre sujeta a permisos y demoras fronterizas.',
      affectedModes: [params.mode],
    });
  }

  if (touchesIr) {
    alerts.push({
      id: 'sanctions-ir',
      severity: 'high',
      category: 'sanctions',
      title: 'Embargo internacional y restricciones comerciales (Irán)',
      description:
        'Sanciones internacionales severas sobre carga, divisas, navieras y seguros de transporte.',
      affectedModes: [params.mode],
    });
  }

  if (touchesHighConflict) {
    alerts.push({
      id: 'conflict-embargo-other',
      severity: 'high',
      category: 'conflict',
      title: 'País bajo conflicto o embargo internacional',
      description:
        'Rutas aéreas, marítimas o aduaneras restringidas por seguridad operacional y normativa internacional.',
      affectedModes: [params.mode],
    });
  }

  const coords = params.pathCoordinates || [];
  const detailLower = (params.detailText || '').toLowerCase();

  if (params.mode === 'sea' || params.mode === 'multimodal') {
    const hitsRedSea =
      detailLower.includes('suez') ||
      detailLower.includes('bab el-mandeb') ||
      pathTouchesBox(coords, { minLat: 11.8, maxLat: 29.8, minLng: 32.0, maxLng: 45.2 });
    if (hitsRedSea) {
      alerts.push({
        id: 'chokepoint-red-sea',
        severity: 'high',
        category: 'chokepoint',
        title: 'Alerta Mar Rojo / Bab el-Mandeb / Canal de Suez',
        description:
          'Zona de riesgo marítimo por ataques a buques mercantes. Muchas navieras desvían actualmente sus servicios por el Cabo de Buena Esperanza (+10 a 14 días y recargos de riesgo).',
        affectedModes: ['sea', 'multimodal'],
      });
    }

    const hitsBlackSea =
      detailLower.includes('bósforo') ||
      detailLower.includes('bosphorus') ||
      pathTouchesBox(coords, { minLat: 41.2, maxLat: 47.0, minLng: 27.5, maxLng: 41.8 });
    if (hitsBlackSea && !touchesUa) {
      alerts.push({
        id: 'chokepoint-black-sea',
        severity: 'medium',
        category: 'chokepoint',
        title: 'Zona de precaución en Mar Negro / Bósforo',
        description:
          'Riesgo de minas navales a la deriva, inspecciones en estrechos y recargos adicionales de seguro P&I.',
        affectedModes: ['sea', 'multimodal'],
      });
    }

    const hitsHormuz =
      detailLower.includes('ormuz') ||
      detailLower.includes('hormuz') ||
      pathTouchesBox(coords, { minLat: 24.5, maxLat: 27.2, minLng: 53.5, maxLng: 57.5 });
    if (hitsHormuz) {
      alerts.push({
        id: 'chokepoint-hormuz',
        severity: 'medium',
        category: 'chokepoint',
        title: 'Precaución geopolítica en Estrecho de Ormuz',
        description:
          'Corredor sensible sujeto a tensiones navales y posibles inspecciones o retrasos en tránsitos al Golfo Pérsico.',
        affectedModes: ['sea', 'multimodal'],
      });
    }

    const hitsPanama =
      detailLower.includes('panamá') ||
      detailLower.includes('panama') ||
      pathTouchesBox(coords, { minLat: 8.6, maxLat: 9.6, minLng: -80.2, maxLng: -79.2 });
    if (hitsPanama) {
      alerts.push({
        id: 'chokepoint-panama',
        severity: 'info',
        category: 'chokepoint',
        title: 'Paso por Canal de Panamá',
        description:
          'Sujeto a asignación de cupos diarios de tránsito (slots) y posibles límites estacionales de calado.',
        affectedModes: ['sea', 'multimodal'],
      });
    }
  }

  // Deduplicate by id
  const seen = new Set<string>();
  return alerts.filter((a) => {
    if (seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
}

export function attachGeopoliticalAlertsToAlternative(
  alt: RouteAlternative,
  origin: PlacePoint,
  destination: PlacePoint
): RouteAlternative {
  if (!alt.feasible) return alt;
  const allCoords = alt.legs.flatMap((l) => l.pathCoordinates || []);
  const detailText = [
    alt.label,
    alt.subtitle,
    ...alt.legs.map((l) => `${l.title} ${l.provenanceDetail}`),
  ].join(' ');

  const alerts = evaluateCorridorRiskAlerts({
    originName: origin.name,
    originAddress: origin.formattedAddress,
    originCountryCode: origin.countryCode,
    originLocation: origin.location,
    destName: destination.name,
    destAddress: destination.formattedAddress,
    destCountryCode: destination.countryCode,
    destLocation: destination.location,
    mode: alt.mode,
    pathCoordinates: allCoords,
    detailText,
  });

  if (alerts.length === 0) return alt;
  return {
    ...alt,
    riskAlerts: alerts,
  };
}
