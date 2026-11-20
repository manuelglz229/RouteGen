import type { LatLng, PlacePoint, RouteStepSummary } from '../types/logistics';
import { decodePolyline, haversineKm } from '../utils/geo';

export interface ComputedGoogleRoute {
  distanceMeters: number;
  durationSeconds: number;
  staticDurationSeconds: number;
  encodedPolyline: string;
  pathCoordinates: LatLng[];
  routeLabels: string[];
  tollEur: number;
  tollCurrency: string;
  warnings: string[];
  steps: RouteStepSummary[];
}

function triggerQuotaWarningIfExhausted(status: number, body: any) {
  if (status === 429 || body?.error?.status === 'RESOURCE_EXHAUSTED') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

function parseDurationSeconds(durationStr?: string): number {
  if (!durationStr) return 0;
  const match = /^([0-9.]+)s$/.exec(durationStr.trim());
  return match ? Number(match[1]) : 0;
}

function parseTollInfo(tollInfo?: {
  estimatedPrice?: Array<{ currencyCode?: string; units?: string | number; nanos?: number }>;
}): {
  amount: number;
  currency: string;
} {
  const price = tollInfo?.estimatedPrice?.[0];
  if (!price) return { amount: 0, currency: 'EUR' };
  const units = Number(price.units || 0);
  const nanos = Number(price.nanos || 0) / 1e9;
  const raw = units + nanos;
  const currency = price.currencyCode || 'EUR';
  const fxToEur: Record<string, number> = {
    EUR: 1,
    USD: 0.92,
    GBP: 1.17,
    CHF: 1.05,
    JPY: 0.006,
    CNY: 0.13,
  };
  const rate = fxToEur[currency] ?? 1;
  return {
    amount: Math.round(raw * rate * 100) / 100,
    currency,
  };
}

export async function computeGoogleRoutes(
  origin: LatLng,
  destination: LatLng,
  options: {
    travelMode?: 'DRIVE' | 'TRANSIT';
    computeAlternativeRoutes?: boolean;
    avoidTolls?: boolean;
    avoidHighways?: boolean;
    avoidFerries?: boolean;
    emissionType?: 'DIESEL' | 'GASOLINE' | 'ELECTRIC' | 'HYBRID';
    includeTolls?: boolean;
  } = {}
): Promise<ComputedGoogleRoute[]> {
  const response = await fetch('/api/maps/routes-compute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin,
      destination,
      travelMode: options.travelMode ?? 'DRIVE',
      routingPreference: options.travelMode === 'DRIVE' ? 'TRAFFIC_AWARE' : undefined,
      computeAlternativeRoutes: options.computeAlternativeRoutes ?? false,
      routeModifiers: {
        avoidTolls: Boolean(options.avoidTolls),
        avoidHighways: Boolean(options.avoidHighways),
        avoidFerries: Boolean(options.avoidFerries),
        ...(options.emissionType ? { vehicleInfo: { emissionType: options.emissionType } } : {}),
      },
      extraComputations: options.includeTolls ? ['TOLLS'] : [],
      languageCode: 'es',
      units: 'METRIC',
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    triggerQuotaWarningIfExhausted(response.status, data);
    const msg = data?.error?.message || `Routes API error (${response.status})`;
    throw new Error(msg);
  }

  const routes = Array.isArray(data?.routes) ? data.routes : [];
  return routes.map((r: any) => {
    const encodedPolyline = r?.polyline?.encodedPolyline || '';
    const toll = parseTollInfo(r?.travelAdvisory?.tollInfo);
    const firstLegSteps = Array.isArray(r?.legs?.[0]?.steps) ? r.legs[0].steps : [];
    const steps: RouteStepSummary[] = firstLegSteps
      .filter((s: any) => s?.navigationInstruction?.instructions || s?.transitDetails)
      .slice(0, 80)
      .map((s: any) => {
        const td = s?.transitDetails;
        const lineName =
          td?.transitLine?.nameShort || td?.transitLine?.name || undefined;
        const agency = td?.transitLine?.agencies?.[0]?.name || undefined;
        const depStop = td?.stopDetails?.departureStop?.name || undefined;
        const arrStop = td?.stopDetails?.arrivalStop?.name || undefined;
        const instruction =
          s?.navigationInstruction?.instructions ||
          (lineName
            ? `${lineName}${depStop && arrStop ? `: ${depStop} → ${arrStop}` : ''}`
            : 'Tramo de tránsito');

        return {
          instruction: String(instruction),
          distanceMeters: Number(s.distanceMeters || 0),
          durationSeconds: parseDurationSeconds(s.staticDuration),
          transitLineName: lineName,
          transitAgency: agency,
          departureStop: depStop,
          arrivalStop: arrStop,
        };
      });

    return {
      distanceMeters: Number(r?.distanceMeters || 0),
      durationSeconds: parseDurationSeconds(r?.duration) || parseDurationSeconds(r?.staticDuration),
      staticDurationSeconds:
        parseDurationSeconds(r?.staticDuration) || parseDurationSeconds(r?.duration),
      encodedPolyline,
      pathCoordinates: decodePolyline(encodedPolyline),
      routeLabels: Array.isArray(r?.routeLabels) ? r.routeLabels : [],
      tollEur: toll.amount,
      tollCurrency: toll.currency,
      warnings: Array.isArray(r?.warnings) ? r.warnings : [],
      steps,
    };
  });
}

async function queryPlacesHubs(params: {
  textQuery: string;
  lat: number;
  lng: number;
  radiusMeters?: number;
  useLocationBias?: boolean;
  includedType?: string;
}): Promise<any[]> {
  const res = await fetch('/api/maps/places-hubs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      pageSize: 8,
      languageCode: 'es',
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    triggerQuotaWarningIfExhausted(res.status, data);
    throw new Error(data?.error?.message || `Places API error (${res.status})`);
  }
  return Array.isArray(data?.places) ? data.places : [];
}

export async function resolveAddressText(
  textQuery: string,
  hubKind: 'origin' | 'destination'
): Promise<PlacePoint | null> {
  const res = await fetch('/api/maps/places-resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ textQuery, languageCode: 'es' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    triggerQuotaWarningIfExhausted(res.status, data);
    throw new Error(data?.error?.message || `No se pudo resolver "${textQuery}" (${res.status})`);
  }
  const p = data?.places?.[0];
  if (!p?.location) return null;
  return {
    id: p.id || `${hubKind}-${Date.now()}`,
    name: p.displayName?.text || textQuery,
    formattedAddress: p.formattedAddress || textQuery,
    location: {
      lat: Number(p.location.latitude),
      lng: Number(p.location.longitude),
    },
    placeSource: 'GOOGLE_PLACES',
    googleMapsUri: p.googleMapsUri,
    hubKind,
  };
}

function isLikelyCommercialSeaport(place: any): boolean {
  const name = String(place?.displayName?.text || '').toLowerCase();
  const addr = String(place?.formattedAddress || '').toLowerCase();
  const types: string[] = Array.isArray(place?.types) ? place.types : [];

  const excludedTypes = ['shopping_mall', 'store', 'restaurant', 'lodging', 'real_estate_agency'];
  if (types.some((t) => excludedTypes.includes(t))) return false;
  if (name.includes('shopping') || name.includes('marina') || name.includes('hotel')) return false;

  const portKeywords = [
    'port',
    'puerto',
    'porto',
    'hafen',
    'haven',
    'terminal',
    'container',
    'contenedores',
    'maritim',
    'marítim',
    'harbor',
    'harbour',
    'apm',
    'psa',
    'cosco',
    'dp world',
  ];
  return portKeywords.some((kw) => name.includes(kw) || addr.includes(kw));
}

/**
 * Discovers up to `maxCount` distinct real logistics hubs (seaports, rail terminals, or airports)
 * exclusively via Google Places API (New) Text Search.
 */
export async function discoverLogisticsHubs(
  point: PlacePoint,
  hubKind: 'port' | 'rail_terminal' | 'airport',
  maxCount = 2
): Promise<PlacePoint[]> {
  const near = point.location;
  const addressParts = point.formattedAddress
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const countryHint = addressParts[addressParts.length - 1] || point.name;
  const regionHint = addressParts.slice(-2).join(', ') || point.name;

  const queryPlans: Array<{
    textQuery: string;
    includedType?: string;
    radiusMeters: number;
    useLocationBias: boolean;
  }> =
    hubKind === 'port'
      ? [
          {
            textQuery: `container terminal seaport ${point.name}`,
            radiusMeters: 50000,
            useLocationBias: true,
          },
          {
            textQuery: `puerto de mercancías terminal de contenedores ${countryHint}`,
            radiusMeters: 50000,
            useLocationBias: false,
          },
          {
            textQuery: `major container seaport ${countryHint}`,
            radiusMeters: 50000,
            useLocationBias: false,
          },
        ]
      : hubKind === 'rail_terminal'
        ? [
            {
              textQuery: `rail freight intermodal terminal ${point.name}`,
              radiusMeters: 50000,
              useLocationBias: true,
            },
            {
              textQuery: `estación ferroviaria mercancías ${regionHint}`,
              radiusMeters: 50000,
              useLocationBias: true,
            },
            {
              textQuery: `terminal ferroviaria intermodal ${countryHint}`,
              radiusMeters: 50000,
              useLocationBias: false,
            },
          ]
        : [
            {
              textQuery: `international airport ${point.name}`,
              includedType: 'airport',
              radiusMeters: 50000,
              useLocationBias: true,
            },
            {
              textQuery: `aeropuerto internacional ${regionHint}`,
              includedType: 'airport',
              radiusMeters: 50000,
              useLocationBias: false,
            },
          ];

  const collected: Array<{ point: PlacePoint; dist: number }> = [];

  for (const plan of queryPlans) {
    if (collected.length >= maxCount) break;
    try {
      const places = await queryPlacesHubs({
        textQuery: plan.textQuery,
        lat: near.lat,
        lng: near.lng,
        radiusMeters: plan.radiusMeters,
        useLocationBias: plan.useLocationBias,
        includedType: plan.includedType,
      });

      const filtered = places.filter(
        (p: any) =>
          p?.location?.latitude != null &&
          p?.location?.longitude != null &&
          (hubKind !== 'port' || isLikelyCommercialSeaport(p))
      );

      const valid = filtered
        .map((p: any) => {
          const loc = { lat: p.location.latitude, lng: p.location.longitude };
          return {
            place: p,
            loc,
            dist: haversineKm(near, loc),
          };
        })
        .filter((item) => {
          if (hubKind === 'port' && plan.useLocationBias) {
            const name = String(item.place?.displayName?.text || '').toLowerCase();
            return (
              name.includes('terminal') ||
              name.includes('puerto') ||
              name.includes('port of') ||
              name.includes('port de') ||
              name.includes('porto ') ||
              name.includes('hafen') ||
              name.includes('haven')
            );
          }
          return true;
        })
        .sort((a, b) => a.dist - b.dist);

      for (const item of valid) {
        const minSeparationKm = hubKind === 'port' ? 65 : 25;
        const tooCloseToExisting = collected.some(
          (c) =>
            c.point.id === item.place.id ||
            haversineKm(c.point.location, item.loc) < minSeparationKm
        );
        if (tooCloseToExisting) continue;

        collected.push({
          dist: item.dist,
          point: {
            id: item.place.id || `${hubKind}-${Date.now()}-${collected.length}`,
            name:
              item.place.displayName?.text ||
              (hubKind === 'port'
                ? 'Puerto comercial'
                : hubKind === 'rail_terminal'
                  ? 'Terminal ferroviaria'
                  : 'Aeropuerto internacional'),
            formattedAddress:
              item.place.formattedAddress ||
              `${item.loc.lat.toFixed(3)}, ${item.loc.lng.toFixed(3)}`,
            location: item.loc,
            placeSource: 'GOOGLE_PLACES',
            googleMapsUri: item.place.googleMapsUri,
            hubKind,
          },
        });
        if (collected.length >= maxCount) break;
      }
    } catch {
      // Try next query plan
    }
  }

  if (collected.length > 0) {
    return collected.sort((a, b) => a.dist - b.dist).map((c) => c.point);
  }

  // Last-resort proxy anchored on the origin/destination city point itself if Places returned empty
  return [
    {
      id: `hub-proxy-${hubKind}-${point.id}`,
      name:
        hubKind === 'port'
          ? `Nodo portuario ref. (${point.name})`
          : hubKind === 'rail_terminal'
            ? `Terminal ferroviaria ref. (${point.name})`
            : `Aeropuerto ref. (${point.name})`,
      formattedAddress: point.formattedAddress,
      location: point.location,
      placeSource: 'HUB_REFERENCE',
      hubKind,
    },
  ];
}

export async function discoverLogisticsHub(
  point: PlacePoint,
  hubKind: 'port' | 'rail_terminal' | 'airport'
): Promise<PlacePoint> {
  const hubs = await discoverLogisticsHubs(point, hubKind, 1);
  return hubs[0];
}
