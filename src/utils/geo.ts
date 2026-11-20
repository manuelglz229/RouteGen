import type { LatLng } from '../types/logistics';

const EARTH_RADIUS_KM = 6371;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Decode a Google Encoded Polyline string into LatLng coordinates.
 */
export function decodePolyline(encoded: string): LatLng[] {
  if (!encoded) return [];
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({
      lat: lat / 1e5,
      lng: lng / 1e5,
    });
  }

  return points;
}

/**
 * Spherical great-circle interpolation for realistic aviation & ocean segments.
 */
export function interpolateGreatCircle(a: LatLng, b: LatLng, steps = 40): LatLng[] {
  const lat1 = toRad(a.lat);
  const lng1 = toRad(a.lng);
  const lat2 = toRad(b.lat);
  const lng2 = toRad(b.lng);

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.pow(Math.sin((lat1 - lat2) / 2), 2) +
          Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lng1 - lng2) / 2), 2)
      )
    );

  if (d < 1e-6) return [a, b];

  const coords: LatLng[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    coords.push({
      lat: toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))),
      lng: toDeg(Math.atan2(y, x)),
    });
  }
  return coords;
}

/**
 * Simplified maritime sea-lane waypoint network so simulated sea corridors follow
 * real oceans/chokepoints instead of cutting straight across landmasses.
 */
interface SeaNode {
  id: string;
  lat: number;
  lng: number;
  neighbors: string[];
}

const SEA_NODES: SeaNode[] = [
  { id: 'north_sea', lat: 53.5, lng: 3.5, neighbors: ['dover', 'skagerrak'] },
  { id: 'skagerrak', lat: 57.6, lng: 9.8, neighbors: ['north_sea', 'baltic'] },
  { id: 'baltic', lat: 55.2, lng: 15.5, neighbors: ['skagerrak'] },
  { id: 'dover', lat: 50.9, lng: 1.4, neighbors: ['north_sea', 'ushant'] },
  { id: 'ushant', lat: 48.5, lng: -5.4, neighbors: ['dover', 'finisterre', 'north_atlantic_e'] },
  { id: 'finisterre', lat: 43.0, lng: -9.8, neighbors: ['ushant', 'st_vincent', 'north_atlantic_e'] },
  { id: 'st_vincent', lat: 36.8, lng: -9.2, neighbors: ['finisterre', 'gibraltar', 'canary'] },
  { id: 'gibraltar', lat: 35.95, lng: -5.5, neighbors: ['st_vincent', 'west_med'] },
  { id: 'west_med', lat: 38.2, lng: 3.8, neighbors: ['gibraltar', 'tyrrhenian', 'sicily'] },
  { id: 'tyrrhenian', lat: 41.5, lng: 10.5, neighbors: ['west_med', 'sicily'] },
  { id: 'sicily', lat: 36.8, lng: 12.6, neighbors: ['west_med', 'tyrrhenian', 'adriatic', 'east_med'] },
  { id: 'adriatic', lat: 41.5, lng: 17.5, neighbors: ['sicily'] },
  { id: 'east_med', lat: 33.8, lng: 25.5, neighbors: ['sicily', 'aegean', 'port_said'] },
  { id: 'aegean', lat: 38.2, lng: 25.2, neighbors: ['east_med', 'bosporus'] },
  { id: 'bosporus', lat: 41.2, lng: 29.1, neighbors: ['aegean'] },
  { id: 'port_said', lat: 31.4, lng: 32.3, neighbors: ['east_med', 'suez'] },
  { id: 'suez', lat: 29.8, lng: 32.55, neighbors: ['port_said', 'red_sea'] },
  { id: 'red_sea', lat: 20.0, lng: 38.8, neighbors: ['suez', 'bab_el_mandeb'] },
  { id: 'bab_el_mandeb', lat: 12.6, lng: 43.4, neighbors: ['red_sea', 'arabian_sea'] },
  { id: 'arabian_sea', lat: 13.5, lng: 56.0, neighbors: ['bab_el_mandeb', 'hormuz', 'india_west', 'cape_guardafui'] },
  { id: 'hormuz', lat: 26.3, lng: 56.5, neighbors: ['arabian_sea'] },
  { id: 'cape_guardafui', lat: 5.0, lng: 52.0, neighbors: ['arabian_sea', 'mozambique'] },
  { id: 'mozambique', lat: -18.0, lng: 41.0, neighbors: ['cape_guardafui', 'good_hope'] },
  { id: 'good_hope', lat: -35.2, lng: 19.5, neighbors: ['mozambique', 'south_atlantic_e', 'west_africa'] },
  { id: 'west_africa', lat: 2.0, lng: 4.0, neighbors: ['good_hope', 'canary'] },
  { id: 'canary', lat: 27.5, lng: -16.5, neighbors: ['st_vincent', 'west_africa', 'mid_atlantic_s'] },
  { id: 'north_atlantic_e', lat: 47.0, lng: -25.0, neighbors: ['ushant', 'finisterre', 'north_atlantic_w'] },
  { id: 'north_atlantic_w', lat: 41.5, lng: -55.0, neighbors: ['north_atlantic_e', 'us_east', 'caribbean_e'] },
  { id: 'us_east', lat: 35.0, lng: -73.5, neighbors: ['north_atlantic_w', 'florida_strait'] },
  { id: 'florida_strait', lat: 25.0, lng: -79.2, neighbors: ['us_east', 'gulf_mexico', 'caribbean_e'] },
  { id: 'gulf_mexico', lat: 24.5, lng: -89.0, neighbors: ['florida_strait'] },
  { id: 'caribbean_e', lat: 18.0, lng: -64.0, neighbors: ['north_atlantic_w', 'florida_strait', 'panama_atl', 'mid_atlantic_s'] },
  { id: 'mid_atlantic_s', lat: 14.0, lng: -38.0, neighbors: ['canary', 'caribbean_e', 'brazil_ne'] },
  { id: 'south_atlantic_e', lat: -22.0, lng: 0.0, neighbors: ['good_hope', 'brazil_se'] },
  { id: 'brazil_ne', lat: -5.0, lng: -32.0, neighbors: ['mid_atlantic_s', 'brazil_se'] },
  { id: 'brazil_se', lat: -26.0, lng: -43.0, neighbors: ['brazil_ne', 'south_atlantic_e', 'magellan'] },
  { id: 'magellan', lat: -54.0, lng: -68.0, neighbors: ['brazil_se', 'chile_s'] },
  { id: 'chile_s', lat: -36.0, lng: -75.0, neighbors: ['magellan', 'peru_offshore'] },
  { id: 'peru_offshore', lat: -12.0, lng: -79.0, neighbors: ['chile_s', 'panama_pac'] },
  { id: 'panama_atl', lat: 9.4, lng: -79.9, neighbors: ['caribbean_e', 'panama_pac'] },
  { id: 'panama_pac', lat: 8.8, lng: -79.5, neighbors: ['panama_atl', 'peru_offshore', 'mexico_pac', 'pacific_e'] },
  { id: 'mexico_pac', lat: 18.0, lng: -106.0, neighbors: ['panama_pac', 'us_west'] },
  { id: 'us_west', lat: 34.0, lng: -122.0, neighbors: ['mexico_pac', 'pacific_n_e'] },
  { id: 'pacific_e', lat: 10.0, lng: -125.0, neighbors: ['panama_pac', 'hawaii'] },
  { id: 'pacific_n_e', lat: 40.0, lng: -145.0, neighbors: ['us_west', 'hawaii', 'pacific_n_w'] },
  { id: 'hawaii', lat: 20.5, lng: -158.0, neighbors: ['pacific_e', 'pacific_n_e', 'pacific_w'] },
  { id: 'pacific_n_w', lat: 38.0, lng: 155.0, neighbors: ['pacific_n_e', 'japan_s'] },
  { id: 'pacific_w', lat: 18.0, lng: 140.0, neighbors: ['hawaii', 'east_china_sea', 'south_china_sea'] },
  { id: 'india_west', lat: 15.0, lng: 70.0, neighbors: ['arabian_sea', 'sri_lanka'] },
  { id: 'sri_lanka', lat: 5.5, lng: 80.5, neighbors: ['india_west', 'bay_bengal', 'malacca'] },
  { id: 'bay_bengal', lat: 14.0, lng: 86.0, neighbors: ['sri_lanka'] },
  { id: 'malacca', lat: 4.5, lng: 98.5, neighbors: ['sri_lanka', 'singapore'] },
  { id: 'singapore', lat: 1.2, lng: 103.9, neighbors: ['malacca', 'south_china_sea', 'java_sea'] },
  { id: 'java_sea', lat: -5.5, lng: 112.0, neighbors: ['singapore', 'australia_w'] },
  { id: 'australia_w', lat: -22.0, lng: 112.0, neighbors: ['java_sea'] },
  { id: 'south_china_sea', lat: 14.0, lng: 114.0, neighbors: ['singapore', 'taiwan_strait', 'pacific_w'] },
  { id: 'taiwan_strait', lat: 24.5, lng: 119.8, neighbors: ['south_china_sea', 'east_china_sea'] },
  { id: 'east_china_sea', lat: 30.5, lng: 124.5, neighbors: ['taiwan_strait', 'yellow_sea', 'japan_s', 'pacific_w'] },
  { id: 'yellow_sea', lat: 35.5, lng: 123.5, neighbors: ['east_china_sea'] },
  { id: 'japan_s', lat: 33.5, lng: 136.0, neighbors: ['east_china_sea', 'pacific_n_w'] },
];

const NODE_LOOKUP: Record<string, SeaNode> = {};
for (const n of SEA_NODES) {
  NODE_LOOKUP[n.id] = n;
}

export function computeMaritimePath(originPort: LatLng, destPort: LatLng): {
  path: LatLng[];
  distanceKm: number;
} {
  const directKm = haversineKm(originPort, destPort);

  // If very close (e.g. short coastal/strait hop < 400 km), direct ocean interpolation is cleaner
  if (directKm < 400) {
    const path = interpolateGreatCircle(originPort, destPort, 20);
    return { path, distanceKm: directKm * 1.08 };
  }

  // Find 2 nearest sea graph entry nodes for origin and destination
  const sortedStart = [...SEA_NODES]
    .map((n) => ({ node: n, d: haversineKm(originPort, n) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 2);

  const sortedEnd = [...SEA_NODES]
    .map((n) => ({ node: n, d: haversineKm(destPort, n) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 2);

  let bestTotal = Infinity;
  let bestChain: LatLng[] = [originPort, destPort];

  for (const s of sortedStart) {
    for (const e of sortedEnd) {
      const dist: Record<string, number> = {};
      const prev: Record<string, string | null> = {};
      const unvisited = new Set<string>(SEA_NODES.map((n) => n.id));

      for (const n of SEA_NODES) {
        dist[n.id] = Infinity;
        prev[n.id] = null;
      }
      dist[s.node.id] = s.d;

      while (unvisited.size > 0) {
        let u: string | null = null;
        let minD = Infinity;
        for (const id of unvisited) {
          if (dist[id] < minD) {
            minD = dist[id];
            u = id;
          }
        }
        if (!u || minD === Infinity || u === e.node.id) break;
        unvisited.delete(u);

        const nodeU = NODE_LOOKUP[u];
        for (const v of nodeU.neighbors) {
          if (!unvisited.has(v)) continue;
          const alt = dist[u] + haversineKm(nodeU, NODE_LOOKUP[v]);
          if (alt < dist[v]) {
            dist[v] = alt;
            prev[v] = u;
          }
        }
      }

      const total = dist[e.node.id] + e.d;
      if (total < bestTotal) {
        bestTotal = total;
        const seq: LatLng[] = [];
        let curr: string | null = e.node.id;
        while (curr) {
          const n = NODE_LOOKUP[curr];
          seq.unshift({ lat: n.lat, lng: n.lng });
          curr = prev[curr];
        }
        bestChain = [originPort, ...seq, destPort];
      }
    }
  }

  // Smoothly interpolate segments
  const smoothPath: LatLng[] = [];
  let totalDistKm = 0;
  for (let i = 0; i < bestChain.length - 1; i++) {
    const segDist = haversineKm(bestChain[i], bestChain[i + 1]);
    totalDistKm += segDist;
    const steps = Math.max(4, Math.min(20, Math.round(segDist / 250)));
    const pts = interpolateGreatCircle(bestChain[i], bestChain[i + 1], steps);
    if (i > 0) pts.shift();
    smoothPath.push(...pts);
  }

  return {
    path: smoothPath,
    distanceKm: Math.max(totalDistKm, directKm * 1.05),
  };
}
