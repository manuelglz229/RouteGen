import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ExamPacingMode,
  LiveParticipant,
  LiveParticipantRoundResult,
  LiveRoomCase,
  LiveRoomClientMessage,
  LiveRoomServerMessage,
  LiveRoomSnapshot,
} from './src/types/liveRoom.ts';
import {
  recomputeParticipantFromRounds,
  sortLiveParticipants,
} from './src/utils/liveRoomHelpers.ts';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { DEFAULT_MARNET, seaRoute, seaRouteAlternatives } from 'searoute-ts';
import { PORTS } from 'searoute-ts/ports';
import type {
  CargoCapabilityTag,
  MajorChokepoint,
  MajorTradeCorridor,
  TeuTier,
  TradeIntensity,
  VesselTeuBand,
} from './src/types/logistics.ts';
import {
  AIRPORT_CARGO_KT_BENCHMARKS,
  inferConnectionTeuAndCargo,
  inferStructureTeuAndCargo,
  matchesDynamicStructureFilters,
  PORT_ANNUAL_TEU_BENCHMARKS,
} from './src/utils/teuMetadata.ts';
import {
  classifyPortProfile,
  DEEPSEA_HUB_PORT_CODES,
  evaluateMaritimePortPair,
  ISLAND_GATEWAY_BY_ARCHIPELAGO,
  PRIORITY_COASTAL_PORT_CODES,
  type PortOperationalProfile,
} from './src/data/maritimeNetwork.ts';
import { CURATED_RAIL_AND_LOGISTICS_HUBS } from './src/data/railAndLogisticsHubs.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function getMapsApiKey(): string {
  return (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.MAPS_API_KEY ||
    ''
  ).trim();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function haversineKmServer(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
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

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

// ============================================================================
// Cached Updated Global Airline Network (Jonty/airline-route-data weekly 2026)
// with OpenFlights emergency fallback
// ============================================================================
interface AirportRecord {
  iata: string;
  name: string;
  city: string;
  country: string;
  countryCode?: string;
  lat: number;
  lng: number;
}

interface AirEdgeMeta {
  km: number;
  min: number;
  carriers: string[];
}

interface OpenFlightsIndex {
  byIata: Map<string, AirportRecord>;
  airports: AirportRecord[];
  adj: Map<string, Map<string, Set<string>>>;
  edgeMeta: Map<string, AirEdgeMeta>;
  airlinesByCode: Map<string, string>;
  datasetSource: 'UPDATED_AIRLINE_ROUTES' | 'OPENFLIGHTS_NETWORK';
  loadedAt: number;
}

let cachedOpenFlights: OpenFlightsIndex | null = null;
let openFlightsLoadingPromise: Promise<OpenFlightsIndex> | null = null;

async function getOpenFlightsIndex(): Promise<OpenFlightsIndex> {
  if (cachedOpenFlights && Date.now() - cachedOpenFlights.loadedAt < 12 * 3600 * 1000) {
    return cachedOpenFlights;
  }
  if (openFlightsLoadingPromise) {
    return openFlightsLoadingPromise;
  }

  openFlightsLoadingPromise = (async () => {
    // 1. Primary: Free weekly-updated global airline route dataset (reflects current airspace closures)
    try {
      const updatedRes = await fetch(
        'https://raw.githubusercontent.com/Jonty/airline-route-data/main/airline_routes.json'
      );
      if (updatedRes.ok) {
        const rawJson = (await updatedRes.json()) as Record<
          string,
          {
            city_name?: string;
            country?: string;
            country_code?: string;
            iata?: string;
            latitude?: string | number;
            longitude?: string | number;
            name?: string;
            routes?: Array<{
              iata?: string;
              km?: number;
              min?: number;
              carriers?: Array<{ iata?: string; name?: string }>;
            }>;
          }
        >;

        const byIata = new Map<string, AirportRecord>();
        const airports: AirportRecord[] = [];
        const adj = new Map<string, Map<string, Set<string>>>();
        const edgeMeta = new Map<string, AirEdgeMeta>();
        const airlinesByCode = new Map<string, string>();

        for (const [keyIata, entry] of Object.entries(rawJson)) {
          const iata = (entry?.iata || keyIata || '').trim().toUpperCase();
          const lat = Number(entry?.latitude);
          const lng = Number(entry?.longitude);
          if (!iata || iata.length !== 3 || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

          const rec: AirportRecord = {
            iata,
            name: (entry.name || iata).trim(),
            city: (entry.city_name || '').trim(),
            country: (entry.country || '').trim(),
            countryCode: (entry.country_code || '').trim().toUpperCase() || undefined,
            lat,
            lng,
          };
          byIata.set(iata, rec);
          airports.push(rec);
        }

        for (const [keyIata, entry] of Object.entries(rawJson)) {
          const src = (entry?.iata || keyIata || '').trim().toUpperCase();
          if (!byIata.has(src) || !Array.isArray(entry?.routes)) continue;

          let inner = adj.get(src);
          if (!inner) {
            inner = new Map();
            adj.set(src, inner);
          }

          for (const route of entry.routes) {
            const dst = (route?.iata || '').trim().toUpperCase();
            if (!dst || dst === src || !byIata.has(dst)) continue;

            let set = inner.get(dst);
            if (!set) {
              set = new Set();
              inner.set(dst, set);
            }

            const carrierLabels: string[] = [];
            for (const c of route.carriers || []) {
              const cCode = (c?.iata || '').trim().toUpperCase();
              const cName = (c?.name || '').trim();
              if (cCode && cName) {
                airlinesByCode.set(cCode, cName);
                set.add(cCode);
                carrierLabels.push(`${cName} (${cCode})`);
              } else if (cCode) {
                set.add(cCode);
                carrierLabels.push(cCode);
              } else if (cName) {
                carrierLabels.push(cName);
              }
            }

            edgeMeta.set(`${src}->${dst}`, {
              km: Number(route.km || 0),
              min: Number(route.min || 0),
              carriers: carrierLabels.slice(0, 6),
            });
          }
        }

        if (airports.length > 1000) {
          const index: OpenFlightsIndex = {
            byIata,
            airports,
            adj,
            edgeMeta,
            airlinesByCode,
            datasetSource: 'UPDATED_AIRLINE_ROUTES',
            loadedAt: Date.now(),
          };
          cachedOpenFlights = index;
          return index;
        }
      }
    } catch {
      // Fall through to OpenFlights backup
    }

    // 2. Fallback: OpenFlights historical dataset if primary GitHub source fails
    const [airportsTxt, routesTxt, airlinesTxt] = await Promise.all([
      fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat').then((r) => {
        if (!r.ok) throw new Error(`OpenFlights airports HTTP ${r.status}`);
        return r.text();
      }),
      fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat').then((r) => {
        if (!r.ok) throw new Error(`OpenFlights routes HTTP ${r.status}`);
        return r.text();
      }),
      fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat')
        .then((r) => (r.ok ? r.text() : ''))
        .catch(() => ''),
    ]);

    const airlinesByCode = new Map<string, string>();
    for (const line of airlinesTxt.split('\n')) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      const name = cols[1]?.trim();
      const iata = cols[3]?.trim();
      if (iata && iata !== '\\N' && name) {
        airlinesByCode.set(iata, name);
      }
    }

    const byIata = new Map<string, AirportRecord>();
    const airports: AirportRecord[] = [];
    for (const line of airportsTxt.split('\n')) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      const iata = cols[4]?.trim();
      const lat = Number(cols[6]);
      const lng = Number(cols[7]);
      if (iata && iata !== '\\N' && iata.length === 3 && Number.isFinite(lat) && Number.isFinite(lng)) {
        const rec: AirportRecord = {
          iata,
          name: cols[1]?.trim() || iata,
          city: cols[2]?.trim() || '',
          country: cols[3]?.trim() || '',
          lat,
          lng,
        };
        byIata.set(iata, rec);
        airports.push(rec);
      }
    }

    const adj = new Map<string, Map<string, Set<string>>>();
    for (const line of routesTxt.split('\n')) {
      if (!line.trim()) continue;
      const cols = line.split(',');
      const airline = cols[0]?.trim() || '';
      const src = cols[2]?.trim() || '';
      const dst = cols[4]?.trim() || '';
      if (!byIata.has(src) || !byIata.has(dst) || src === dst) continue;
      let inner = adj.get(src);
      if (!inner) {
        inner = new Map();
        adj.set(src, inner);
      }
      let set = inner.get(dst);
      if (!set) {
        set = new Set();
        inner.set(dst, set);
      }
      if (airline && airline !== '\\N') {
        set.add(airline);
      }
    }

    const index: OpenFlightsIndex = {
      byIata,
      airports,
      adj,
      edgeMeta: new Map(),
      airlinesByCode,
      datasetSource: 'OPENFLIGHTS_NETWORK',
      loadedAt: Date.now(),
    };
    cachedOpenFlights = index;
    return index;
  })().finally(() => {
    openFlightsLoadingPromise = null;
  });

  return openFlightsLoadingPromise;
}

// ============================================================================
// Cached Global Real Railway Track Network (Natural Earth 10m Railroads + A*)
// ============================================================================
interface RailEdge {
  to: number;
  distKm: number;
}

interface RailNetworkIndex {
  nodeLat: Float64Array;
  nodeLng: Float64Array;
  adj: RailEdge[][];
  compId: Int32Array;
  compSize: Int32Array;
  buckets: Map<string, number[]>;
  // Reusable generation-stamped buffers for zero-allocation A*
  seenStamp: Uint32Array;
  closedStamp: Uint32Array;
  gScore: Float64Array;
  parent: Int32Array;
  querySeq: number;
  loadedAt: number;
}

let cachedRailNetwork: RailNetworkIndex | null = null;
let railLoadingPromise: Promise<RailNetworkIndex> | null = null;

class MinHeap {
  private nodes: number[] = [];
  private scores: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, fScore: number): void {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.scores.push(fScore);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.scores[p] <= fScore) break;
      this.nodes[i] = this.nodes[p];
      this.scores[i] = this.scores[p];
      i = p;
    }
    this.nodes[i] = node;
    this.scores[i] = fScore;
  }

  pop(): { node: number; fScore: number } | undefined {
    const len = this.nodes.length;
    if (len === 0) return undefined;
    const topNode = this.nodes[0];
    const topScore = this.scores[0];
    const lastNode = this.nodes.pop()!;
    const lastScore = this.scores.pop()!;
    if (len > 1) {
      let i = 0;
      const half = (len - 1) >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < len - 1 && this.scores[right] < this.scores[child]) {
          child = right;
        }
        if (lastScore <= this.scores[child]) break;
        this.nodes[i] = this.nodes[child];
        this.scores[i] = this.scores[child];
        i = child;
      }
      this.nodes[i] = lastNode;
      this.scores[i] = lastScore;
    }
    return { node: topNode, fScore: topScore };
  }
}

async function getRailNetworkIndex(): Promise<RailNetworkIndex> {
  if (cachedRailNetwork && Date.now() - cachedRailNetwork.loadedAt < 24 * 3600 * 1000) {
    return cachedRailNetwork;
  }
  if (railLoadingPromise) {
    return railLoadingPromise;
  }

  railLoadingPromise = (async () => {
    const res = await fetch(
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_railroads.geojson'
    );
    if (!res.ok) {
      throw new Error(`Rail network GeoJSON HTTP ${res.status}`);
    }
    const geo = (await res.json()) as {
      features?: Array<{
        geometry?: { type?: string; coordinates?: unknown };
      }>;
    };

    const keyToId = new Map<number, number>();
    const lats: number[] = [];
    const lngs: number[] = [];
    const adj: RailEdge[][] = [];

    const quantKey = (lat: number, lng: number) => {
      // Precision = 2 (~1.1 km snapping at junctions/stations), packed into safe integer
      const qlat = Math.round((lat + 90) * 100);
      const qlng = Math.round((lng + 180) * 100);
      return qlat * 40000 + qlng;
    };

    const getOrAddNode = (lat: number, lng: number): number => {
      const k = quantKey(lat, lng);
      let id = keyToId.get(k);
      if (id === undefined) {
        id = lats.length;
        keyToId.set(k, id);
        lats.push(lat);
        lngs.push(lng);
        adj.push([]);
      }
      return id;
    };

    const addLineCoords = (coords: number[][]) => {
      if (!Array.isArray(coords) || coords.length < 2) return;
      let prevId = -1;
      for (const pt of coords) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const lng = Number(pt[0]);
        const lat = Number(pt[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85) continue;
        const id = getOrAddNode(lat, lng);
        if (prevId !== -1 && prevId !== id) {
          const d = haversineKmServer(
            { lat: lats[prevId], lng: lngs[prevId] },
            { lat: lats[id], lng: lngs[id] }
          );
          if (d > 0 && d < 180) {
            if (!adj[prevId].some((e) => e.to === id)) {
              adj[prevId].push({ to: id, distKm: d });
            }
            if (!adj[id].some((e) => e.to === prevId)) {
              adj[id].push({ to: prevId, distKm: d });
            }
          }
        }
        prevId = id;
      }
    };

    for (const feat of geo.features || []) {
      const g = feat?.geometry;
      if (!g || !g.coordinates) continue;
      if (g.type === 'LineString') {
        addLineCoords(g.coordinates as number[][]);
      } else if (g.type === 'MultiLineString') {
        for (const line of g.coordinates as number[][][]) {
          addLineCoords(line);
        }
      }
    }

    const n = lats.length;
    const nodeLat = Float64Array.from(lats);
    const nodeLng = Float64Array.from(lngs);
    const compId = new Int32Array(n).fill(-1);
    const compSizes: number[] = [];
    const queue = new Int32Array(n);

    for (let i = 0; i < n; i++) {
      if (compId[i] !== -1) continue;
      const cid = compSizes.length;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      compId[i] = cid;
      while (head < tail) {
        const u = queue[head++];
        const edges = adj[u];
        for (let j = 0; j < edges.length; j++) {
          const v = edges[j].to;
          if (compId[v] === -1) {
            compId[v] = cid;
            queue[tail++] = v;
          }
        }
      }
      compSizes.push(tail);
    }

    const buckets = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const bk = `${Math.floor(nodeLat[i])}:${Math.floor(nodeLng[i])}`;
      let list = buckets.get(bk);
      if (!list) {
        list = [];
        buckets.set(bk, list);
      }
      list.push(i);
    }

    const index: RailNetworkIndex = {
      nodeLat,
      nodeLng,
      adj,
      compId,
      compSize: Int32Array.from(compSizes),
      buckets,
      seenStamp: new Uint32Array(n),
      closedStamp: new Uint32Array(n),
      gScore: new Float64Array(n),
      parent: new Int32Array(n),
      querySeq: 1,
      loadedAt: Date.now(),
    };
    cachedRailNetwork = index;
    return index;
  })().finally(() => {
    railLoadingPromise = null;
  });

  return railLoadingPromise;
}

function findNearestRailNodes(
  index: RailNetworkIndex,
  pt: { lat: number; lng: number },
  maxRadiusKm = 130
): Array<{ id: number; distKm: number; compId: number }> {
  const lat0 = Math.floor(pt.lat);
  const lng0 = Math.floor(pt.lng);
  const candidates: Array<{ id: number; distKm: number; compId: number }> = [];

  for (const ring of [1, 2]) {
    for (let dLat = -ring; dLat <= ring; dLat++) {
      for (let dLng = -ring; dLng <= ring; dLng++) {
        if (ring === 2 && Math.abs(dLat) <= 1 && Math.abs(dLng) <= 1) continue;
        const list = index.buckets.get(`${lat0 + dLat}:${lng0 + dLng}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          const cid = index.compId[id];
          if (index.compSize[cid] < 20) continue;
          const distKm = haversineKmServer(pt, {
            lat: index.nodeLat[id],
            lng: index.nodeLng[id],
          });
          if (distKm <= maxRadiusKm) {
            candidates.push({ id, distKm, compId: cid });
          }
        }
      }
    }
    if (candidates.length >= 12) break;
  }

  candidates.sort((a, b) => a.distKm - b.distKm);
  // Keep top per component + overall closest
  const deduped: Array<{ id: number; distKm: number; compId: number }> = [];
  const seenComp = new Set<number>();
  for (const c of candidates) {
    if (!seenComp.has(c.compId) || deduped.length < 6) {
      seenComp.add(c.compId);
      deduped.push(c);
      if (deduped.length >= 12) break;
    }
  }
  return deduped;
}

function downsampleRailPath(
  coords: Array<{ lat: number; lng: number }>,
  maxPoints = 360
): Array<{ lat: number; lng: number }> {
  if (coords.length <= maxPoints) return coords;
  const out: Array<{ lat: number; lng: number }> = [coords[0]];
  const step = Math.max(1, (coords.length - 2) / (maxPoints - 2));
  let acc = step;
  for (let i = 1; i < coords.length - 1; i++) {
    if (i >= acc) {
      out.push(coords[i]);
      acc += step;
    }
  }
  out.push(coords[coords.length - 1]);
  return out;
}

function runRailAStar(
  index: RailNetworkIndex,
  startId: number,
  goalId: number,
  penalizedCells?: Set<string>,
  heuristicWeight = 1.0
): { nodeIds: number[]; totalKm: number } | null {
  const stamp = ++index.querySeq;
  const goalLat = index.nodeLat[goalId];
  const goalLng = index.nodeLng[goalId];
  const heap = new MinHeap();

  index.seenStamp[startId] = stamp;
  index.gScore[startId] = 0;
  index.parent[startId] = -1;
  heap.push(
    startId,
    haversineKmServer(
      { lat: index.nodeLat[startId], lng: index.nodeLng[startId] },
      { lat: goalLat, lng: goalLng }
    ) * heuristicWeight
  );

  let pops = 0;
  const MAX_POPS = 900000;

  while (heap.size > 0 && pops < MAX_POPS) {
    const cur = heap.pop()!;
    const u = cur.node;
    if (index.closedStamp[u] === stamp) continue;
    index.closedStamp[u] = stamp;
    pops++;

    if (u === goalId) {
      const rev: number[] = [];
      let p = goalId;
      let trueKm = 0;
      while (p !== -1) {
        rev.push(p);
        const prev = index.parent[p];
        if (prev !== -1) {
          trueKm += haversineKmServer(
            { lat: index.nodeLat[prev], lng: index.nodeLng[prev] },
            { lat: index.nodeLat[p], lng: index.nodeLng[p] }
          );
        }
        p = prev;
      }
      rev.reverse();
      return { nodeIds: rev, totalKm: trueKm };
    }

    const gU = index.gScore[u];
    const edges = index.adj[u];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const v = e.to;
      if (index.closedStamp[v] === stamp) continue;
      let weight = e.distKm;
      if (penalizedCells) {
        const cell = `${Math.round(index.nodeLat[v] * 2)}:${Math.round(index.nodeLng[v] * 2)}`;
        if (penalizedCells.has(cell)) {
          weight *= 2.35;
        }
      }
      const tentG = gU + weight;
      if (index.seenStamp[v] !== stamp || tentG < index.gScore[v]) {
        index.seenStamp[v] = stamp;
        index.gScore[v] = tentG;
        index.parent[v] = u;
        const h = haversineKmServer(
          { lat: index.nodeLat[v], lng: index.nodeLng[v] },
          { lat: goalLat, lng: goalLng }
        );
        heap.push(v, tentG + h * heuristicWeight);
      }
    }
  }

  return null;
}

async function findRailTrackCorridors(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  maxRoutes = 2
): Promise<
  Array<{
    variantLabel: string;
    distanceKm: number;
    durationHours: number;
    snapOriginKm: number;
    snapDestKm: number;
    pathCoordinates: Array<{ lat: number; lng: number }>;
  }>
> {
  const index = await getRailNetworkIndex();
  const origCands = findNearestRailNodes(index, origin, 130);
  const destCands = findNearestRailNodes(index, destination, 130);

  if (origCands.length === 0 || destCands.length === 0) return [];

  // Pick closest connected pair in the same rail component
  let bestPair: { orig: (typeof origCands)[0]; dest: (typeof destCands)[0]; score: number } | null = null;
  for (const o of origCands) {
    for (const d of destCands) {
      if (o.compId !== d.compId) continue;
      const score = o.distKm + d.distKm;
      if (!bestPair || score < bestPair.score) {
        bestPair = { orig: o, dest: d, score };
      }
    }
  }
  if (!bestPair) return [];

  const directKm = haversineKmServer(origin, destination);
  const heuristicWeight = directKm > 2400 ? 1.16 : 1.0;

  const primary = runRailAStar(index, bestPair.orig.id, bestPair.dest.id, undefined, heuristicWeight);
  if (!primary || primary.nodeIds.length < 2) return [];

  const toCoords = (ids: number[]) =>
    downsampleRailPath(
      ids.map((id) => ({ lat: index.nodeLat[id], lng: index.nodeLng[id] })),
      360
    );

  // Average freight rail speed (higher on medium lines, ~56 km/h including border/locomotive handoffs on ultra-long corridors)
  const avgFreightKmh = primary.totalKm > 2500 ? 55 : primary.totalKm > 1000 ? 60 : 65;

  const out = [
    {
      variantLabel: 'Corredor ferroviario principal',
      distanceKm: Math.round(primary.totalKm * 10) / 10,
      durationHours: Math.round((primary.totalKm / avgFreightKmh) * 10) / 10,
      snapOriginKm: Math.round(bestPair.orig.distKm * 10) / 10,
      snapDestKm: Math.round(bestPair.dest.distKm * 10) / 10,
      pathCoordinates: toCoords(primary.nodeIds),
    },
  ];

  if (maxRoutes >= 2 && primary.nodeIds.length >= 25 && primary.totalKm >= 300) {
    const penalized = new Set<string>();
    const startIdx = Math.floor(primary.nodeIds.length * 0.18);
    const endIdx = Math.floor(primary.nodeIds.length * 0.82);
    for (let i = startIdx; i < endIdx; i++) {
      const id = primary.nodeIds[i];
      const rLat = Math.round(index.nodeLat[id] * 2);
      const rLng = Math.round(index.nodeLng[id] * 2);
      for (let d1 = -1; d1 <= 1; d1++) {
        for (let d2 = -1; d2 <= 1; d2++) {
          penalized.add(`${rLat + d1}:${rLng + d2}`);
        }
      }
    }

    const alt = runRailAStar(index, bestPair.orig.id, bestPair.dest.id, penalized, heuristicWeight);
    if (alt && alt.nodeIds.length >= 2 && alt.totalKm <= primary.totalKm * 1.36) {
      // Check midpoint geographic separation so alternative isn't virtually identical
      const mid1 = primary.nodeIds[Math.floor(primary.nodeIds.length / 2)];
      const mid2 = alt.nodeIds[Math.floor(alt.nodeIds.length / 2)];
      const midSepKm = haversineKmServer(
        { lat: index.nodeLat[mid1], lng: index.nodeLng[mid1] },
        { lat: index.nodeLat[mid2], lng: index.nodeLng[mid2] }
      );
      if (midSepKm > 45 || Math.abs(alt.totalKm - primary.totalKm) > primary.totalKm * 0.04) {
        out.push({
          variantLabel: 'Trazado ferroviario alternativo',
          distanceKm: Math.round(alt.totalKm * 10) / 10,
          durationHours: Math.round((alt.totalKm / avgFreightKmh) * 10) / 10,
          snapOriginKm: Math.round(bestPair.orig.distKm * 10) / 10,
          snapDestKm: Math.round(bestPair.dest.distKm * 10) / 10,
          pathCoordinates: toCoords(alt.nodeIds),
        });
      }
    }
  }

  return out;
}

// ============================================================================
// Cached Coastal Seaport Index (UN/LOCODE PORTS filtered strictly against MARNET)
// ============================================================================
interface CoastalPortEntry {
  code: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
  isMajorHub: boolean;
  profile: PortOperationalProfile;
  marnetNodeId: number;
}

const MAJOR_CONTAINER_GATEWAYS = DEEPSEA_HUB_PORT_CODES;

type MarnetSeg = [number, number, number, number]; // aLat, aLng, bLat, bLng

interface MarnetEdge {
  to: number;
  distKm: number;
  pass?: string;
}

interface MarnetGraph {
  nodeLat: Float64Array;
  nodeLng: Float64Array;
  adj: MarnetEdge[][];
}

interface CoastalPortIndexCache {
  ports: CoastalPortEntry[];
  segBuckets: Map<string, MarnetSeg[]>;
  marnetGraph: MarnetGraph;
}

let cachedCoastalIndex: CoastalPortIndexCache | null = null;

function pointToSegKm(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const dx = bLng - aLng;
  const dy = bLat - aLat;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-12) {
    t = Math.max(0, Math.min(1, ((pLng - aLng) * dx + (pLat - aLat) * dy) / len2));
  }
  return haversineKmServer(
    { lat: pLat, lng: pLng },
    { lat: aLat + t * dy, lng: aLng + t * dx }
  );
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function getCoastalPortsIndex(): CoastalPortIndexCache {
  if (cachedCoastalIndex) return cachedCoastalIndex;

  const segBuckets = new Map<string, MarnetSeg[]>();
  const feats = (
    DEFAULT_MARNET as {
      features?: Array<{
        properties?: { pass?: string };
        geometry?: { coordinates?: number[][] };
      }>;
    }
  ).features || [];

  // Build MARNET graph simultaneously for ultra-fast O(V log V) single-source sea routing
  const marnetKeyToId = new Map<string, number>();
  const mLats: number[] = [];
  const mLngs: number[] = [];
  const mAdj: MarnetEdge[][] = [];

  const getOrAddMarnetNode = (lat: number, lng: number): number => {
    const normLng = lng > 180 ? lng - 360 : lng < -180 ? lng + 360 : lng;
    const k = `${lat.toFixed(4)}:${normLng.toFixed(4)}`;
    let id = marnetKeyToId.get(k);
    if (id === undefined) {
      id = mLats.length;
      marnetKeyToId.set(k, id);
      mLats.push(lat);
      mLngs.push(normLng);
      mAdj.push([]);
    }
    return id;
  };

  for (const f of feats) {
    const pass = (f.properties?.pass || '').toLowerCase() || undefined;
    const skipForCommercial = pass === 'northwest' || pass === 'northeast';
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    for (let i = 0; i < coords.length - 1; i++) {
      const aLng = coords[i][0];
      const aLat = coords[i][1];
      const bLng = coords[i + 1][0];
      const bLat = coords[i + 1][1];

      if (!skipForCommercial) {
        const u = getOrAddMarnetNode(aLat, aLng);
        const v = getOrAddMarnetNode(bLat, bLng);
        if (u !== v) {
          const distKm = haversineKmServer(
            { lat: mLats[u], lng: mLngs[u] },
            { lat: mLats[v], lng: mLngs[v] }
          );
          if (distKm > 0 && distKm < 3500) {
            mAdj[u].push({ to: v, distKm, pass });
            mAdj[v].push({ to: u, distKm, pass });
          }
        }
      }

      // Ignore antimeridian wrap-around segments for planar coastal distance spatial grid
      if (Math.abs(bLng - aLng) > 180) continue;
      const seg: MarnetSeg = [aLat, aLng, bLat, bLng];
      const minLat = Math.floor(Math.min(aLat, bLat) / 3);
      const maxLat = Math.floor(Math.max(aLat, bLat) / 3);
      const minLng = Math.floor(Math.min(aLng, bLng) / 3);
      const maxLng = Math.floor(Math.max(aLng, bLng) / 3);
      for (let bx = minLat; bx <= maxLat; bx++) {
        for (let by = minLng; by <= maxLng; by++) {
          const bk = `${bx}:${by}`;
          let arr = segBuckets.get(bk);
          if (!arr) {
            arr = [];
            segBuckets.set(bk, arr);
          }
          arr.push(seg);
        }
      }
    }
  }

  const marnetGraph: MarnetGraph = {
    nodeLat: Float64Array.from(mLats),
    nodeLng: Float64Array.from(mLngs),
    adj: mAdj,
  };

  const snapToMarnetNode = (lat: number, lng: number): number => {
    let bestId = 0;
    let bestDist = Infinity;
    for (let i = 0; i < marnetGraph.nodeLat.length; i++) {
      const d = haversineKmServer(
        { lat, lng },
        { lat: marnetGraph.nodeLat[i], lng: marnetGraph.nodeLng[i] }
      );
      if (d < bestDist) {
        bestDist = d;
        bestId = i;
      }
    }
    return bestId;
  };

  const distToMarnetKm = (lat: number, lng: number): number => {
    const bx0 = Math.floor(lat / 3);
    const by0 = Math.floor(lng / 3);
    let minKm = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = segBuckets.get(`${bx0 + dx}:${by0 + dy}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          const d = pointToSegKm(lat, lng, s[0], s[1], s[2], s[3]);
          if (d < minKm) minKm = d;
        }
      }
    }
    return minKm;
  };

  // Sort PORTS by operational tier (deepsea_hub -> regional_feeder -> island_cabotage -> industrial_bulk)
  // so container ports like Gijón (ESGIJ) are NEVER deleted by nearby industrial ports like Avilés (ESAVI).
  const roleRank = (r: PortOperationalProfile['role']) =>
    r === 'deepsea_hub' ? 0 : r === 'regional_feeder' ? 1 : r === 'island_cabotage' ? 2 : 3;

  const sortedEntries = Object.entries(PORTS).sort(([codeA, recA], [codeB, recB]) => {
    const profA = classifyPortProfile({
      code: codeA,
      name: String(recA.name || codeA),
      country: String(recA.country || ''),
      lat: Number(recA.coordinates?.[1]),
      lng: Number(recA.coordinates?.[0]),
    });
    const profB = classifyPortProfile({
      code: codeB,
      name: String(recB.name || codeB),
      country: String(recB.country || ''),
      lat: Number(recB.coordinates?.[1]),
      lng: Number(recB.coordinates?.[0]),
    });
    const diff = roleRank(profA.role) - roleRank(profB.role);
    if (diff !== 0) return diff;
    const pA = PRIORITY_COASTAL_PORT_CODES.has(codeA) ? 0 : 1;
    const pB = PRIORITY_COASTAL_PORT_CODES.has(codeB) ? 0 : 1;
    return pA - pB;
  });

  const coastal: CoastalPortEntry[] = [];
  for (const [code, rec] of sortedEntries) {
    const lng = Number(rec.coordinates?.[0]);
    const lat = Number(rec.coordinates?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    // Exclude non-ocean upper Great Lakes harbors west of Montreal (use deep-sea Atlantic/St. Lawrence gateways)
    if (lat > 41.2 && lng < -75.2 && lng > -94.0) continue;
    // Reject inland cities/dry ports while keeping estuary gateways
    if (distToMarnetKm(lat, lng) > 48) continue;

    const rawName = String(rec.name || code).trim();
    if (/\b(apt|airport|aeropuerto)\b/i.test(rawName) && !PRIORITY_COASTAL_PORT_CODES.has(code)) {
      continue;
    }
    const cleanName = rawName.replace(/\s+\b(Apt|Airport)\b/gi, '').trim();
    const country = String(rec.country || '').trim();
    const profile = classifyPortProfile({ code, name: cleanName, country, lat, lng });
    const isMajorHub = profile.role === 'deepsea_hub';
    const isPriority = PRIORITY_COASTAL_PORT_CODES.has(code);
    // Preserve curated container/bulk ports as close as 11 km (e.g., Gijón & Avilés at 21 km)
    const minSep = isPriority ? 11 : isMajorHub ? 18 : 34;
    const tooClose = coastal.some((p) => haversineKmServer(p, { lat, lng }) < minSep);
    if (tooClose) continue;

    coastal.push({
      code,
      name: cleanName,
      country,
      lat,
      lng,
      isMajorHub,
      profile,
      marnetNodeId: snapToMarnetNode(lat, lng),
    });
  }

  cachedCoastalIndex = { ports: coastal, segBuckets, marnetGraph };
  return cachedCoastalIndex;
}

function runMarnetSingleSourceDijkstra(
  graph: MarnetGraph,
  startNodeId: number
): {
  dist: Float64Array;
  parent: Int32Array;
  edgePass: Array<string | undefined>;
} {
  const n = graph.nodeLat.length;
  const dist = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const edgePass: Array<string | undefined> = new Array(n);
  const closed = new Uint8Array(n);
  const heap = new MinHeap();

  dist[startNodeId] = 0;
  heap.push(startNodeId, 0);

  while (heap.size > 0) {
    const top = heap.pop()!;
    const u = top.node;
    if (closed[u]) continue;
    closed[u] = 1;

    const du = dist[u];
    const edges = graph.adj[u];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (closed[e.to]) continue;
      const nd = du + e.distKm;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        parent[e.to] = u;
        edgePass[e.to] = e.pass;
        heap.push(e.to, nd);
      }
    }
  }

  return { dist, parent, edgePass };
}

function reconstructMarnetPath(
  graph: MarnetGraph,
  parent: Int32Array,
  edgePass: Array<string | undefined>,
  targetNodeId: number,
  maxPoints = 42
): { coords: Array<{ lat: number; lng: number }>; passages: string[] } {
  const revNodes: number[] = [];
  const passageSet = new Set<string>();
  let cur = targetNodeId;
  let guard = 0;
  while (cur !== -1 && guard++ < 5000) {
    revNodes.push(cur);
    const pTag = edgePass[cur];
    if (pTag) passageSet.add(pTag);
    cur = parent[cur];
  }
  revNodes.reverse();

  // Unwrap antimeridian jumps so Pacific ocean lines draw continuously
  const raw: Array<{ lat: number; lng: number }> = [];
  let offset = 0;
  let prevRawLng = revNodes.length > 0 ? graph.nodeLng[revNodes[0]] : 0;
  for (let i = 0; i < revNodes.length; i++) {
    const id = revNodes[i];
    const rawLng = graph.nodeLng[id];
    const diff = rawLng - prevRawLng;
    if (diff > 180) offset -= 360;
    else if (diff < -180) offset += 360;
    raw.push({ lat: graph.nodeLat[id], lng: rawLng + offset });
    prevRawLng = rawLng;
  }

  return {
    coords: downsampleRailPath(raw, maxPoints),
    passages: Array.from(passageSet),
  };
}

function runRailSingleSourceDijkstra(
  index: RailNetworkIndex,
  startId: number,
  maxDistKm = 3800
): { stamp: number } {
  const stamp = ++index.querySeq;
  const heap = new MinHeap();
  index.seenStamp[startId] = stamp;
  index.gScore[startId] = 0;
  index.parent[startId] = -1;
  heap.push(startId, 0);

  let pops = 0;
  const MAX_POPS = 450000;
  while (heap.size > 0 && pops < MAX_POPS) {
    const top = heap.pop()!;
    const u = top.node;
    if (index.closedStamp[u] === stamp) continue;
    index.closedStamp[u] = stamp;
    pops++;

    const gu = index.gScore[u];
    if (gu > maxDistKm) continue;

    const edges = index.adj[u];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const v = e.to;
      if (index.closedStamp[v] === stamp) continue;
      const nd = gu + e.distKm;
      if (nd <= maxDistKm && (index.seenStamp[v] !== stamp || nd < index.gScore[v])) {
        index.seenStamp[v] = stamp;
        index.gScore[v] = nd;
        index.parent[v] = u;
        heap.push(v, nd);
      }
    }
  }
  return { stamp };
}

/**
 * Checks whether the straight overland drayage line between `anchor` and `port` crosses
 * open sea MARNET lanes (>38 km away from both endpoints), filtering out sea-separated
 * island ports (e.g. Palma de Mallorca from Barcelona) and strait-separated shores.
 */
function crossesSeaBarrier(
  anchor: { lat: number; lng: number },
  port: { lat: number; lng: number },
  segBuckets: Map<string, MarnetSeg[]>
): boolean {
  const d = haversineKmServer(anchor, port);
  if (d < 45) return false;
  const minLat = Math.floor(Math.min(anchor.lat, port.lat) / 3);
  const maxLat = Math.floor(Math.max(anchor.lat, port.lat) / 3);
  const minLng = Math.floor(Math.min(anchor.lng, port.lng) / 3);
  const maxLng = Math.floor(Math.max(anchor.lng, port.lng) / 3);

  for (let bx = minLat; bx <= maxLat; bx++) {
    for (let by = minLng; by <= maxLng; by++) {
      const segs = segBuckets.get(`${bx}:${by}`);
      if (!segs) continue;
      for (let i = 0; i < segs.length; i++) {
        const [aLat, aLng, bLat, bLng] = segs[i];
        // Ignore MARNET segments hugging the port coastline itself
        const midLat = (aLat + bLat) * 0.5;
        const midLng = (aLng + bLng) * 0.5;
        if (
          haversineKmServer(port, { lat: midLat, lng: midLng }) < 40 ||
          haversineKmServer(anchor, { lat: midLat, lng: midLng }) < 40
        ) {
          continue;
        }
        if (segmentsIntersect(anchor.lng, anchor.lat, port.lng, port.lat, aLng, aLat, bLng, bLat)) {
          return true;
        }
      }
    }
  }
  return false;
}

function selectSectorDiversePorts(
  anchor: { lat: number; lng: number },
  cache: CoastalPortIndexCache,
  maxRadiusKm: number,
  maxTotal = 8,
  requireContainerLiner = false
): Array<CoastalPortEntry & { distKm: number; sector: number }> {
  const pool = requireContainerLiner
    ? cache.ports.filter((p) => p.profile.linerCapable)
    : cache.ports;

  const within = pool
    .map((p) => {
      const distKm = haversineKmServer(anchor, p);
      const angle = Math.atan2(p.lng - anchor.lng, p.lat - anchor.lat);
      const deg = ((angle * 180) / Math.PI + 360) % 360;
      const sector = Math.floor(deg / 45) % 8;
      // Favor deep-sea hubs and regional liner container ports inside each directional basin
      const hubBonus =
        p.profile.role === 'deepsea_hub' ? 120 : p.profile.role === 'regional_feeder' ? 45 : 0;
      const rankScore = distKm - hubBonus;
      return { ...p, distKm, sector, rankScore };
    })
    .filter((p) => {
      if (p.distKm > maxRadiusKm) return false;
      if (crossesSeaBarrier(anchor, p, cache.segBuckets)) return false;
      // Only allow island cabotage ports as origin/dest port if anchor itself is on that island (< 85 km)
      if (p.profile.role === 'island_cabotage' && p.distKm > 85) return false;
      return true;
    })
    .sort((a, b) => a.rankScore - b.rankScore);

  if (within.length === 0) {
    return pool
      .map((p) => {
        const distKm = haversineKmServer(anchor, p);
        const angle = Math.atan2(p.lng - anchor.lng, p.lat - anchor.lat);
        const deg = ((angle * 180) / Math.PI + 360) % 360;
        const sector = Math.floor(deg / 45) % 8;
        return { ...p, distKm, sector };
      })
      .filter((p) => !crossesSeaBarrier(anchor, p, cache.segBuckets))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 5);
  }

  const sectorBuckets: Array<Array<CoastalPortEntry & { distKm: number; sector: number }>> =
    Array.from({ length: 8 }, () => []);

  for (const p of within) {
    if (sectorBuckets[p.sector].length < 2) {
      const tooCloseSameSector = sectorBuckets[p.sector].some(
        (existing) => haversineKmServer(existing, p) < 95
      );
      if (!tooCloseSameSector) {
        sectorBuckets[p.sector].push(p);
      }
    }
  }

  const selected: Array<CoastalPortEntry & { distKm: number; sector: number }> = [];
  const seen = new Set<string>();
  const addPort = (p: CoastalPortEntry & { distKm: number; sector: number }) => {
    if (seen.has(p.code)) return;
    seen.add(p.code);
    selected.push(p);
  };

  // Closest major/nearest port first, then round-robin across compass sectors
  const byClosest = [...within].sort((a, b) => a.distKm - b.distKm);
  for (const p of byClosest.slice(0, 2)) addPort(p);
  for (let round = 0; round < 2; round++) {
    for (let s = 0; s < 8; s++) {
      if (sectorBuckets[s][round]) addPort(sectorBuckets[s][round]);
      if (selected.length >= maxTotal) break;
    }
    if (selected.length >= maxTotal) break;
  }

  return selected.slice(0, maxTotal);
}

function estimateOverlandDrayageHours(km: number): number {
  const driveHours = km / 74;
  if (driveHours <= 4.5) return driveHours;
  const breaks = Math.floor(driveHours / 4.5) * 0.75;
  const dailyRests = Math.floor(driveHours / 9.2) * 11;
  const weeklyRests = Math.floor(driveHours / 54) * 45;
  return driveHours + breaks + dailyRests + weeklyRests;
}

const app = express();
app.use(express.json({ limit: '1mb' }));

// Safe runtime bootstrap so client <APIProvider> can receive the provisioned key
app.get('/api/maps/bootstrap', (_req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  res.json({
    hasApiKey: Boolean(apiKey),
    apiKey,
    attributionId: GMP_ATTRIBUTION_ID,
  });
});

// Modular provider status metadata reflecting real connected APIs & optional commercial keys
app.get('/api/providers/status', (_req: Request, res: Response) => {
  const hasMapsKey = Boolean(getMapsApiKey());
  const hasAviationstack = Boolean(process.env.AVIATIONSTACK_API_KEY);
  const hasSearoutes = Boolean(process.env.SEAROUTES_API_KEY);
  const hasRailExternal = Boolean(
    process.env.RAIL_PROVIDER_ENDPOINT || process.env.NAVITIA_API_KEY
  );

  res.json({
    providers: [
      {
        id: 'gmaps-road',
        mode: 'road',
        name: 'Google Routes API v2 & Places API (New)',
        providerType: 'Google Maps Platform (Live)',
        active: hasMapsKey,
        capabilities: [
          'Geometría vial real',
          'Maniobras paso a paso',
          'Peajes reales cuando disponibles',
          'Rutas alternativas',
        ],
        notes:
          'Datos viales y ubicaciones reales. Restricciones físicas de camión HGV y descansos se calculan como capa paramétrica.',
      },
      {
        id: 'rail-modular-adapter',
        mode: 'rail',
        name: 'Google Routes TRANSIT (RAIL) + Conector Ferroviario',
        providerType: hasRailExternal
          ? 'API Externa Ferroviaria (Live)'
          : 'Google Routes TRANSIT (RAIL) + Simulador',
        active: true,
        externalHookEnv: 'NAVITIA_API_KEY / RAIL_PROVIDER_ENDPOINT',
        externalConnected: hasRailExternal || hasMapsKey,
        capabilities: [
          'Líneas y estaciones ferroviarias reales (Google TRANSIT RAIL)',
          'Acarreo camión real (Routes API)',
          'Conector Navitia / UIC',
        ],
        notes:
          'Usa Google Routes API v2 en modo TRANSIT con filtro RAIL para conexiones ferroviarias reales y recurre a terminales Places API si no hay GTFS ferroviario.',
      },
      {
        id: 'sea-modular-adapter',
        mode: 'sea',
        name: hasSearoutes ? 'Searoutes Commercial API' : 'Eurostat MARNET Ocean Router (searoute-ts)',
        providerType: hasSearoutes
          ? 'Searoutes API v2 (Live)'
          : 'Grafo Oceánico MARNET + Places API (Live)',
        active: true,
        externalHookEnv: 'SEAROUTES_API_KEY',
        externalConnected: hasSearoutes,
        capabilities: [
          'Trazado oceánico real evitando continentes e islas',
          'Paso real por estrechos y canales (Gibraltar, Suez, Panamá, Malaca)',
          'Puertos y acarreos reales (Places + Routes API)',
        ],
        notes:
          'Calcula rutas navegables reales sobre la red marítima Eurostat MARNET. Permite activar SEAROUTES_API_KEY para tarifas y zonas ECA en vivo.',
      },
      {
        id: 'air-modular-adapter',
        mode: 'air',
        name: hasAviationstack ? 'Aviationstack Live Air API' : 'Red Aérea Mundial Actualizada (2026)',
        providerType: hasAviationstack
          ? 'Aviationstack API (Live)'
          : 'Base de Rutas Aéreas Actualizada + Google Routes',
        active: true,
        externalHookEnv: 'AVIATIONSTACK_API_KEY',
        externalConnected: hasAviationstack,
        capabilities: [
          'Verificación de rutas aéreas vigentes con duración real de vuelo',
          'Detección de cierres de espacio aéreo y sanciones internacionales',
          'Rutas directas o con 1 escala comercial real',
        ],
        notes:
          'Verifica rutas aéreas comerciales vigentes entre aeropuertos IATA. Configura AVIATIONSTACK_API_KEY en el servidor para horarios en vivo.',
      },
      {
        id: 'multimodal-orchestrator',
        mode: 'multimodal',
        name: 'Orquestador Multimodal Combinado',
        providerType: 'Motor Combinado Multi-Tramo',
        active: true,
        capabilities: [
          'Combinación Carretera + Ferroviario/Marítimo/Aéreo',
          'Desglose por transbordo',
          'Balance CO₂ / Coste / Tiempo',
        ],
        notes:
          'Integra los acarreos reales por carretera con las rutas reales ferroviarias, marítimas y aéreas calculadas.',
      },
    ],
  });
});

// ============================================================================
// GEOPOLITICAL SANCTIONS, AIRSPACE CLOSURES & CHOKEPOINT HELPERS (SERVER)
// ============================================================================
const SERVER_WESTERN_ISO = new Set([
  'ES', 'FR', 'DE', 'IT', 'PT', 'NL', 'BE', 'PL', 'GB', 'IE', 'SE', 'FI', 'DK', 'NO', 'CH',
  'AT', 'CZ', 'SK', 'HU', 'RO', 'BG', 'GR', 'HR', 'SI', 'EE', 'LV', 'LT', 'LU', 'MT', 'CY',
  'US', 'CA', 'AU', 'JP', 'KR',
]);

function classifyServerGeoZone(
  countryCode?: string,
  countryText?: string,
  loc?: { lat: number; lng: number }
): 'WESTERN' | 'RU_BY' | 'UA' | 'IR' | 'CONFLICT_EMBARGO' | 'OTHER' {
  const cc = (countryCode || '').trim().toUpperCase();
  if (cc === 'RU' || cc === 'BY') return 'RU_BY';
  if (cc === 'UA') return 'UA';
  if (cc === 'IR') return 'IR';
  if (['KP', 'SY', 'YE', 'SD', 'LY'].includes(cc)) return 'CONFLICT_EMBARGO';
  if (SERVER_WESTERN_ISO.has(cc)) return 'WESTERN';

  const t = (countryText || '').toLowerCase();
  if (/\b(russia|rusia|belarus|bielorrusia)\b/i.test(t)) return 'RU_BY';
  if (/\b(ukraine|ucrania)\b/i.test(t)) return 'UA';
  if (/\b(iran|irán)\b/i.test(t)) return 'IR';
  if (/\b(syria|siria|yemen|sudan|sudán|libya|libia|north korea|corea del norte)\b/i.test(t)) {
    return 'CONFLICT_EMBARGO';
  }
  if (
    /\b(spain|españa|france|francia|germany|alemania|italy|italia|portugal|netherlands|belgium|poland|united kingdom|uk|ireland|sweden|finland|denmark|norway|switzerland|austria|czech|greece|united states|usa|canada|japan|south korea|australia)\b/i.test(
      t
    )
  ) {
    return 'WESTERN';
  }
  if (loc && loc.lat >= 51.5 && loc.lat <= 75 && loc.lng >= 27.5 && loc.lng <= 179) {
    return 'RU_BY';
  }
  return 'OTHER';
}

function isAirspaceRestrictedPair(
  a: { countryCode?: string; country?: string; lat: number; lng: number },
  b: { countryCode?: string; country?: string; lat: number; lng: number }
): boolean {
  const za = classifyServerGeoZone(a.countryCode, a.country, a);
  const zb = classifyServerGeoZone(b.countryCode, b.country, b);
  if (za === 'UA' || zb === 'UA') return true;
  if ((za === 'WESTERN' && zb === 'RU_BY') || (za === 'RU_BY' && zb === 'WESTERN')) return true;
  if (za === 'CONFLICT_EMBARGO' && zb === 'WESTERN') return true;
  if (zb === 'CONFLICT_EMBARGO' && za === 'WESTERN') return true;
  return false;
}

interface ServerRiskAlert {
  id: string;
  severity: 'high' | 'medium' | 'info';
  category: 'sanctions' | 'conflict' | 'airspace' | 'chokepoint';
  title: string;
  description: string;
  affectedModes: Array<'road' | 'rail' | 'sea' | 'air' | 'multimodal'>;
}

function evaluateServerConnectionRisks(params: {
  originCountryCode?: string;
  originCountry?: string;
  originLocation: { lat: number; lng: number };
  destCountryCode?: string;
  destCountry?: string;
  destLocation: { lat: number; lng: number };
  mode: 'road' | 'rail' | 'sea' | 'air';
  passages?: string[];
  pathCoordinates?: Array<{ lat: number; lng: number }>;
}): ServerRiskAlert[] {
  const alerts: ServerRiskAlert[] = [];
  const za = classifyServerGeoZone(params.originCountryCode, params.originCountry, params.originLocation);
  const zb = classifyServerGeoZone(params.destCountryCode, params.destCountry, params.destLocation);

  if ((za === 'WESTERN' && zb === 'RU_BY') || (za === 'RU_BY' && zb === 'WESTERN')) {
    alerts.push({
      id: `sanctions-${params.mode}-west-ru`,
      severity: 'high',
      category: params.mode === 'air' ? 'airspace' : 'sanctions',
      title: 'Corredor bajo sanciones internacionales UE/EE.UU. ↔ Rusia/Bielorrusia',
      description:
        params.mode === 'air'
          ? 'Espacio aéreo cerrado entre UE/Occidente y Rusia/Bielorrusia. Tránsitos vía terceros países sujetos a control estricto de sanciones.'
          : 'Tráfico sujeto a embargos aduaneros, restricciones portuarias/fronterizas y control de bienes sancionados.',
      affectedModes: [params.mode],
    });
  } else if (za === 'RU_BY' || zb === 'RU_BY') {
    alerts.push({
      id: `sanctions-${params.mode}-ru`,
      severity: 'medium',
      category: 'sanctions',
      title: 'Destino/Origen en zona sancionada (Rusia/Bielorrusia)',
      description: 'Verificar restricciones de seguros, pagos y bienes de doble uso.',
      affectedModes: [params.mode],
    });
  }

  if (za === 'UA' || zb === 'UA') {
    alerts.push({
      id: 'conflict-ua',
      severity: 'high',
      category: 'conflict',
      title: 'Zona de conflicto activo (Ucrania)',
      description: 'Espacio aéreo civil cerrado y operativa portuaria/terrestre sujeta a restricciones bélicas.',
      affectedModes: [params.mode],
    });
  }

  if (params.mode === 'sea') {
    const passages = new Set((params.passages || []).map((p) => p.toLowerCase()));
    const coords = params.pathCoordinates || [];
    const touchesRedSea =
      passages.has('suez') ||
      passages.has('babelmandeb') ||
      coords.some((p) => p.lat >= 11.8 && p.lat <= 29.8 && p.lng >= 32 && p.lng <= 45.2);
    if (touchesRedSea) {
      alerts.push({
        id: 'chokepoint-red-sea',
        severity: 'high',
        category: 'chokepoint',
        title: 'Alerta Mar Rojo / Bab el-Mandeb / Suez',
        description:
          'Riesgo de ataques marítimos: muchas navieras desvían por el Cabo de Buena Esperanza (+10–14 días).',
        affectedModes: ['sea'],
      });
    }
    const touchesBlackSea =
      passages.has('bosphorus') ||
      coords.some((p) => p.lat >= 41.2 && p.lat <= 47 && p.lng >= 27.5 && p.lng <= 41.8);
    if (touchesBlackSea) {
      alerts.push({
        id: 'chokepoint-black-sea',
        severity: 'medium',
        category: 'chokepoint',
        title: 'Precaución Mar Negro / Bósforo',
        description: 'Zona de riesgo naval con recargos de seguro P&I e inspecciones.',
        affectedModes: ['sea'],
      });
    }
    if (passages.has('hormuz')) {
      alerts.push({
        id: 'chokepoint-hormuz',
        severity: 'medium',
        category: 'chokepoint',
        title: 'Precaución Estrecho de Ormuz',
        description: 'Posibles inspecciones navales o demoras por tensión regional.',
        affectedModes: ['sea'],
      });
    }
    if (passages.has('panama')) {
      alerts.push({
        id: 'chokepoint-panama',
        severity: 'info',
        category: 'chokepoint',
        title: 'Paso por Canal de Panamá',
        description: 'Sujeto a cupos de tránsito y límites estacionales de calado.',
        affectedModes: ['sea'],
      });
    }
  }

  return alerts;
}

// ============================================================================
// REAL EXTERNAL AIR ROUTE CONNECTOR (Aviationstack optional + Updated 2026 Air Network)
// ============================================================================
app.post('/api/providers/air-route', async (req: Request, res: Response) => {
  try {
    const { origin, destination } = req.body as {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
    };

    if (
      !origin ||
      !destination ||
      !Number.isFinite(origin.lat) ||
      !Number.isFinite(origin.lng) ||
      !Number.isFinite(destination.lat) ||
      !Number.isFinite(destination.lng)
    ) {
      res.status(400).json({ error: { message: 'Coordenadas origin y destination obligatorias.' } });
      return;
    }

    const index = await getOpenFlightsIndex();

    const originCandidates = index.airports
      .map((a) => ({ airport: a, distKm: haversineKmServer(origin, a) }))
      .filter((x) => x.distKm <= 550 && index.adj.has(x.airport.iata))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 20);

    const destCandidates = index.airports
      .map((a) => ({ airport: a, distKm: haversineKmServer(destination, a) }))
      .filter((x) => x.distKm <= 350)
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 15);

    if (originCandidates.length === 0 || destCandidates.length === 0) {
      res.json({
        feasible: false,
        reason: 'No se encontraron aeropuertos comerciales con rutas activas cerca del origen o destino.',
      });
      return;
    }

    const destMap = new Map(destCandidates.map((d) => [d.airport.iata, d]));

    const formatAirlines = (codes: Iterable<string>) =>
      Array.from(codes)
        .slice(0, 6)
        .map((c) => {
          const full = index.airlinesByCode.get(c);
          return full ? `${full} (${c})` : c;
        });

    // Optional live Aviationstack check if key is configured
    const aviationstackKey = (process.env.AVIATIONSTACK_API_KEY || '').trim();
    if (aviationstackKey) {
      for (const orig of originCandidates.slice(0, 3)) {
        for (const dst of destCandidates.slice(0, 2)) {
          try {
            const url = `http://api.aviationstack.com/v1/routes?access_key=${encodeURIComponent(
              aviationstackKey
            )}&dep_iata=${orig.airport.iata}&arr_iata=${dst.airport.iata}&limit=5`;
            const avRes = await fetch(url);
            if (avRes.ok) {
              const avJson = (await avRes.json()) as { data?: Array<{ airline?: { name?: string; iata?: string } }> };
              if (Array.isArray(avJson.data) && avJson.data.length > 0) {
                const airlines = Array.from(
                  new Set(
                    avJson.data
                      .map((r) => (r.airline?.name ? `${r.airline.name} (${r.airline.iata || ''})` : r.airline?.iata))
                      .filter(Boolean) as string[]
                  )
                );
                res.json({
                  feasible: true,
                  source: 'AVIATIONSTACK_API',
                  connectionType: 'direct',
                  originAirport: orig.airport,
                  destinationAirport: dst.airport,
                  segments: [
                    {
                      from: orig.airport,
                      to: dst.airport,
                      airlines,
                    },
                  ],
                });
                return;
              }
            }
          } catch {
            // Fall through to OpenFlights verified network
          }
        }
      }
    }

    // 1. Collect verified DIRECT routes (filtering out closed/sanctioned airspace pairs)
    interface AirOption {
      connectionType: 'direct' | 'one_stop';
      originAirport: AirportRecord;
      stopoverAirport?: AirportRecord;
      destinationAirport: AirportRecord;
      segments: Array<{
        from: AirportRecord;
        to: AirportRecord;
        airlines: string[];
        distanceKm?: number;
        durationMinutes?: number;
      }>;
      score: number;
    }

    const drayageScorePenalty = (km: number) =>
      km * 1.45 + (km > 220 ? (km - 220) * 1.1 : 0);

    const resolveSegmentMeta = (from: AirportRecord, to: AirportRecord, airlineCodes: Set<string>) => {
      const meta = index.edgeMeta.get(`${from.iata}->${to.iata}`);
      return {
        airlines: meta?.carriers?.length ? meta.carriers : formatAirlines(airlineCodes),
        distanceKm: meta?.km && meta.km > 0 ? meta.km : Math.round(haversineKmServer(from, to) * 1.04),
        durationMinutes: meta?.min && meta.min > 0 ? meta.min : undefined,
      };
    };

    const directCandidates: AirOption[] = [];
    for (const orig of originCandidates) {
      const neighbors = index.adj.get(orig.airport.iata);
      if (!neighbors) continue;
      for (const [dstIata, airlineSet] of neighbors.entries()) {
        const dst = destMap.get(dstIata);
        if (!dst) continue;
        if (isAirspaceRestrictedPair(orig.airport, dst.airport)) continue;
        const flightKm = haversineKmServer(orig.airport, dst.airport);
        const segMeta = resolveSegmentMeta(orig.airport, dst.airport, airlineSet);
        const score = drayageScorePenalty(orig.distKm) + flightKm + drayageScorePenalty(dst.distKm);
        directCandidates.push({
          connectionType: 'direct',
          originAirport: orig.airport,
          destinationAirport: dst.airport,
          segments: [
            {
              from: orig.airport,
              to: dst.airport,
              airlines: segMeta.airlines,
              distanceKm: segMeta.distanceKm,
              durationMinutes: segMeta.durationMinutes,
            },
          ],
          score,
        });
      }
    }
    directCandidates.sort((a, b) => a.score - b.score);

    // 2. Collect verified 1-STOP routes via real connecting hub (prune severe geographic backtracks & closed airspaces)
    const oneStopCandidates: AirOption[] = [];
    for (const orig of originCandidates.slice(0, 6)) {
      const firstHops = index.adj.get(orig.airport.iata);
      if (!firstHops) continue;
      for (const [hubIata, al1] of firstHops.entries()) {
        const hubAirport = index.byIata.get(hubIata);
        const secondHops = index.adj.get(hubIata);
        if (!hubAirport || !secondHops) continue;
        if (isAirspaceRestrictedPair(orig.airport, hubAirport)) continue;
        for (const [dstIata, al2] of secondHops.entries()) {
          const dst = destMap.get(dstIata);
          if (!dst) continue;
          if (isAirspaceRestrictedPair(hubAirport, dst.airport)) continue;
          const directPairKm = haversineKmServer(orig.airport, dst.airport);
          const leg1Km = haversineKmServer(orig.airport, hubAirport);
          const leg2Km = haversineKmServer(hubAirport, dst.airport);
          // Prune severe geographic backtracks
          if (leg1Km + leg2Km > directPairKm * 1.42 && leg1Km + leg2Km - directPairKm > 1050) {
            continue;
          }
          const seg1Meta = resolveSegmentMeta(orig.airport, hubAirport, al1);
          const seg2Meta = resolveSegmentMeta(hubAirport, dst.airport, al2);
          const score =
            drayageScorePenalty(orig.distKm) +
            leg1Km +
            leg2Km +
            drayageScorePenalty(dst.distKm) +
            950;
          oneStopCandidates.push({
            connectionType: 'one_stop',
            originAirport: orig.airport,
            stopoverAirport: hubAirport,
            destinationAirport: dst.airport,
            segments: [
              {
                from: orig.airport,
                to: hubAirport,
                airlines: seg1Meta.airlines,
                distanceKm: seg1Meta.distanceKm,
                durationMinutes: seg1Meta.durationMinutes,
              },
              {
                from: hubAirport,
                to: dst.airport,
                airlines: seg2Meta.airlines,
                distanceKm: seg2Meta.distanceKm,
                durationMinutes: seg2Meta.durationMinutes,
              },
            ],
            score,
          });
        }
      }
    }
    oneStopCandidates.sort((a, b) => a.score - b.score);

    // Pick up to 3 genuinely distinct & competitive air alternatives
    const bestOverallScore = Math.min(
      directCandidates[0]?.score ?? Infinity,
      oneStopCandidates[0]?.score ?? Infinity
    );
    const maxAllowedScore = bestOverallScore * 1.34;

    const chosen: AirOption[] = [];
    const seenKeys = new Set<string>();
    const addIfDistinct = (opt: AirOption) => {
      if (opt.score > maxAllowedScore && chosen.length >= 1) return;
      const key = `${opt.originAirport.iata}-${opt.stopoverAirport?.iata || ''}-${opt.destinationAirport.iata}`;
      if (seenKeys.has(key)) return;
      const samePairOneStop =
        opt.connectionType === 'one_stop' &&
        chosen.some(
          (c) =>
            c.connectionType === 'one_stop' &&
            c.originAirport.iata === opt.originAirport.iata &&
            c.destinationAirport.iata === opt.destinationAirport.iata
        );
      if (samePairOneStop) return;
      seenKeys.add(key);
      chosen.push(opt);
    };

    for (const d of directCandidates) {
      if (chosen.length >= 2) break;
      addIfDistinct(d);
    }

    for (const o of oneStopCandidates) {
      if (chosen.length >= 3) break;
      addIfDistinct(o);
    }

    for (const d of directCandidates) {
      if (chosen.length >= 3) break;
      addIfDistinct(d);
    }

    if (chosen.length > 0) {
      const primary = chosen[0];
      res.json({
        feasible: true,
        source: index.datasetSource,
        connectionType: primary.connectionType,
        originAirport: primary.originAirport,
        stopoverAirport: primary.stopoverAirport,
        destinationAirport: primary.destinationAirport,
        segments: primary.segments,
        alternatives: chosen,
      });
      return;
    }

    res.json({
      feasible: false,
      reason:
        'No existen rutas aéreas directas ni con 1 escala verificada entre los aeropuertos cercanos.',
    });
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'AIR_PROVIDER_ERROR',
        message: err instanceof Error ? err.message : 'Error al consultar rutas aéreas.',
      },
    });
  }
});

// ============================================================================
// SMART MARITIME CORRIDOR OPTIMIZER (Hub & Spoke Liner Network + Island Cabotage)
// ============================================================================
app.post('/api/providers/sea-optimize', async (req: Request, res: Response) => {
  try {
    const { origin, destination, cargoLoadType } = req.body as {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      cargoLoadType?: string;
    };

    if (
      !origin ||
      !destination ||
      !Number.isFinite(origin.lat) ||
      !Number.isFinite(origin.lng) ||
      !Number.isFinite(destination.lat) ||
      !Number.isFinite(destination.lng)
    ) {
      res.status(400).json({ error: { message: 'origin y destination son obligatorios.' } });
      return;
    }

    const unwrapCoords = (coords: number[][]) => {
      if (coords.length === 0) return [];
      const out: Array<{ lat: number; lng: number }> = [];
      let offset = 0;
      let prevRawLng = coords[0][0];
      for (const [rawLng, lat] of coords) {
        const diff = rawLng - prevRawLng;
        if (diff > 180) offset -= 360;
        else if (diff < -180) offset += 360;
        out.push({ lat, lng: rawLng + offset });
        prevRawLng = rawLng;
      }
      return out;
    };

    const coastalCache = getCoastalPortsIndex();
    const portByCode = new Map(coastalCache.ports.map((p) => [p.code, p]));
    const linerHubs = coastalCache.ports.filter(
      (p) => p.profile.role === 'deepsea_hub' || p.profile.role === 'regional_feeder'
    );
    const deepSeaHubs = coastalCache.ports.filter((p) => p.profile.role === 'deepsea_hub');

    const origCandidates = selectSectorDiversePorts(origin, coastalCache, 1300, 9, true);
    const destCandidates = selectSectorDiversePorts(destination, coastalCache, 1550, 9, true);

    // If either side is an island cabotage archipelago (e.g. Azores, Madeira, Baleares, Canarias),
    // ensure its authorized mainland cabotage gateway ports (e.g. Leixões/Lisboa, Barcelona/Valencia)
    // are also in the opposite mainland candidate list when reachable overland without crossing sea!
    const injectIslandMainlandGateways = (
      islandCands: Array<CoastalPortEntry & { distKm: number; sector: number }>,
      mainlandAnchor: { lat: number; lng: number },
      targetList: Array<CoastalPortEntry & { distKm: number; sector: number }>
    ) => {
      for (const ic of islandCands) {
        if (ic.profile.role !== 'island_cabotage' || !ic.profile.archipelago) continue;
        const gwCodes = ISLAND_GATEWAY_BY_ARCHIPELAGO[ic.profile.archipelago] || [];
        for (const gwCode of gwCodes) {
          if (targetList.some((x) => x.code === gwCode)) continue;
          const gwPort = portByCode.get(gwCode);
          if (!gwPort) continue;
          const dKm = haversineKmServer(mainlandAnchor, gwPort);
          if (dKm <= 1250 && !crossesSeaBarrier(mainlandAnchor, gwPort, coastalCache.segBuckets)) {
            targetList.push({ ...gwPort, distKm: dKm, sector: 0 });
          }
        }
      }
    };

    injectIslandMainlandGateways(destCandidates, origin, origCandidates);
    injectIslandMainlandGateways(origCandidates, destination, destCandidates);

    const basePortDwellHours = cargoLoadType === 'LCL' ? 72 : 36;
    const transshipmentDwellHours = cargoLoadType === 'LCL' ? 38 : 26;

    // Cache single-source MARNET Dijkstra per port node so multi-hub evaluation runs in < 5 ms
    const dijkstraCache = new Map<
      number,
      ReturnType<typeof runMarnetSingleSourceDijkstra>
    >();
    const getMarnetFrom = (nodeId: number) => {
      let cached = dijkstraCache.get(nodeId);
      if (!cached) {
        cached = runMarnetSingleSourceDijkstra(coastalCache.marnetGraph, nodeId);
        dijkstraCache.set(nodeId, cached);
      }
      return cached;
    };

    interface SeaSegmentPlan {
      fromPort: CoastalPortEntry;
      toPort: CoastalPortEntry;
      distanceKm: number;
      sailingHours: number;
      transshipmentDwellHours: number;
      serviceLabel: string;
      vesselBand: VesselTeuBand;
      passages: string[];
      pathCoordinates: Array<{ lat: number; lng: number }>;
    }

    const buildSegment = (
      fromP: CoastalPortEntry,
      toP: CoastalPortEntry,
      pairEval: ReturnType<typeof evaluateMaritimePortPair>,
      isLastLeg: boolean
    ): SeaSegmentPlan | null => {
      const dj = getMarnetFrom(fromP.marnetNodeId);
      const rawKm = dj.dist[toP.marnetNodeId];
      if (!Number.isFinite(rawKm) || rawKm < 35) return null;
      const { coords, passages } = reconstructMarnetPath(
        coastalCache.marnetGraph,
        dj.parent,
        dj.edgePass,
        toP.marnetNodeId,
        70
      );
      if (coords.length < 2) return null;
      const distanceKm = Math.round(rawKm * 10) / 10;
      const speedKnots =
        pairEval.serviceKind === 'deepsea_trunk'
          ? 18
          : pairEval.serviceKind === 'island_cabotage'
            ? 16.5
            : 15.5;
      const sailingHours = Math.round((distanceKm / (speedKnots * 1.852)) * 10) / 10;
      const vesselBand: VesselTeuBand =
        pairEval.serviceKind === 'deepsea_trunk' && distanceKm >= 5500
          ? 'ulcv'
          : pairEval.serviceKind === 'deepsea_trunk' && distanceKm >= 2400
            ? 'panamax'
            : 'feeder';

      return {
        fromPort: fromP,
        toPort: toP,
        distanceKm,
        sailingHours,
        transshipmentDwellHours: isLastLeg ? 0 : transshipmentDwellHours,
        serviceLabel: pairEval.modeLabel,
        vesselBand,
        passages,
        pathCoordinates: [
          { lat: fromP.lat, lng: fromP.lng },
          ...coords.slice(1, Math.max(1, coords.length - 1)),
          { lat: toP.lat, lng: toP.lng },
        ],
      };
    };

    interface EvaluatedCorridor {
      originPort: CoastalPortEntry & { distKm: number };
      destPort: CoastalPortEntry & { distKm: number };
      preRoadKmEst: number;
      postRoadKmEst: number;
      seaKm: number;
      seaSailingHours: number;
      totalDoorToDoorHoursEst: number;
      corridorScore: number;
      passages: string[];
      variant: string;
      transshipmentHubNames: string[];
      seaLegs: SeaSegmentPlan[];
      pathCoordinates: Array<{ lat: number; lng: number }>;
    }

    const evaluated: EvaluatedCorridor[] = [];

    for (const oPort of origCandidates) {
      const djOrig = getMarnetFrom(oPort.marnetNodeId);
      const preRoadKmEst = oPort.distKm * 1.24;
      const preHoursEst = estimateOverlandDrayageHours(preRoadKmEst);

      for (const dPort of destCandidates) {
        if (oPort.code === dPort.code) continue;
        const directSeaKm = djOrig.dist[dPort.marnetNodeId];
        if (!Number.isFinite(directSeaKm) || directSeaKm < 75) continue;

        const postRoadKmEst = dPort.distKm * 1.24;
        if (preRoadKmEst > 1350 && origCandidates[0].distKm < 450) continue;
        if (postRoadKmEst > 1550 && destCandidates[0].distKm < 550) continue;
        const postHoursEst = estimateOverlandDrayageHours(postRoadKmEst);

        // 1. Check if a REAL direct regular liner service connects oPort -> dPort
        const directEval = evaluateMaritimePortPair({
          originCode: oPort.code,
          originProfile: oPort.profile,
          destCode: dPort.code,
          destProfile: dPort.profile,
          seaDistanceKm: directSeaKm,
          requireRegularContainerLiner: true,
        });

        if (directEval.allowed) {
          const seg = buildSegment(oPort, dPort, directEval, true);
          if (seg) {
            const totalDoorToDoorHoursEst =
              preHoursEst + seg.sailingHours + basePortDwellHours + postHoursEst;
            const hubBonus = (oPort.isMajorHub ? 10 : 0) + (dPort.isMajorHub ? 10 : 0);
            evaluated.push({
              originPort: oPort,
              destPort: dPort,
              preRoadKmEst: Math.round(preRoadKmEst * 10) / 10,
              postRoadKmEst: Math.round(postRoadKmEst * 10) / 10,
              seaKm: seg.distanceKm,
              seaSailingHours: seg.sailingHours,
              totalDoorToDoorHoursEst: Math.round(totalDoorToDoorHoursEst * 10) / 10,
              corridorScore:
                totalDoorToDoorHoursEst + (preRoadKmEst + postRoadKmEst) * 0.12 - hubBonus,
              passages: seg.passages,
              variant: 'baseline',
              transshipmentHubNames: [],
              seaLegs: [seg],
              pathCoordinates: seg.pathCoordinates,
            });
          }
          continue;
        }

        // 2. Otherwise, find the optimal 1-Hub Transshipment Chain: oPort -> hPort -> dPort
        // (e.g. Feeder Gijón -> Lisboa/Leixões -> Ponta Delgada, or Feeder Bilbao -> Rotterdam/Algeciras -> Shanghai)
        let best1Hub: {
          hPort: CoastalPortEntry;
          eval1: ReturnType<typeof evaluateMaritimePortPair>;
          eval2: ReturnType<typeof evaluateMaritimePortPair>;
          totalSeaKm: number;
        } | null = null;

        // Candidate transshipment hubs: authorized island gateways (if island involved) + deep-sea hubs
        const hubPool =
          oPort.profile.role === 'island_cabotage' || dPort.profile.role === 'island_cabotage'
            ? linerHubs
            : deepSeaHubs;

        for (const hPort of hubPool) {
          if (hPort.code === oPort.code || hPort.code === dPort.code) continue;
          const km1 = djOrig.dist[hPort.marnetNodeId];
          if (!Number.isFinite(km1) || km1 < 40 || km1 > 4500) continue;

          const eval1 = evaluateMaritimePortPair({
            originCode: oPort.code,
            originProfile: oPort.profile,
            destCode: hPort.code,
            destProfile: hPort.profile,
            seaDistanceKm: km1,
            requireRegularContainerLiner: true,
          });
          if (!eval1.allowed) continue;

          const djHub = getMarnetFrom(hPort.marnetNodeId);
          const km2 = djHub.dist[dPort.marnetNodeId];
          if (!Number.isFinite(km2) || km2 < 40) continue;

          const eval2 = evaluateMaritimePortPair({
            originCode: hPort.code,
            originProfile: hPort.profile,
            destCode: dPort.code,
            destProfile: dPort.profile,
            seaDistanceKm: km2,
            requireRegularContainerLiner: true,
          });
          if (!eval2.allowed) continue;

          const totalSeaKm = km1 + km2;
          if (!best1Hub || totalSeaKm < best1Hub.totalSeaKm) {
            best1Hub = { hPort, eval1, eval2, totalSeaKm };
          }
        }

        if (best1Hub) {
          const seg1 = buildSegment(oPort, best1Hub.hPort, best1Hub.eval1, false);
          const seg2 = buildSegment(best1Hub.hPort, dPort, best1Hub.eval2, true);
          if (seg1 && seg2) {
            const seaKm = Math.round((seg1.distanceKm + seg2.distanceKm) * 10) / 10;
            const seaSailingHours = Math.round((seg1.sailingHours + seg2.sailingHours) * 10) / 10;
            const totalDoorToDoorHoursEst =
              preHoursEst +
              seaSailingHours +
              basePortDwellHours +
              transshipmentDwellHours +
              postHoursEst;
            const allPassages = Array.from(new Set([...seg1.passages, ...seg2.passages]));
            evaluated.push({
              originPort: oPort,
              destPort: dPort,
              preRoadKmEst: Math.round(preRoadKmEst * 10) / 10,
              postRoadKmEst: Math.round(postRoadKmEst * 10) / 10,
              seaKm,
              seaSailingHours,
              totalDoorToDoorHoursEst: Math.round(totalDoorToDoorHoursEst * 10) / 10,
              corridorScore:
                totalDoorToDoorHoursEst + (preRoadKmEst + postRoadKmEst) * 0.12 - 14,
              passages: allPassages,
              variant: `via-${best1Hub.hPort.code}`,
              transshipmentHubNames: [best1Hub.hPort.name],
              seaLegs: [seg1, seg2],
              pathCoordinates: [...seg1.pathCoordinates, ...seg2.pathCoordinates.slice(1)],
            });
            continue;
          }
        }

        // 3. Fallback 2-Hub Feeder -> DeepSea Hub -> DeepSea/Cabotage Hub -> Dest (e.g. Azores -> Lisboa -> Algeciras -> Shanghai)
        let best2Hub: {
          h1: CoastalPortEntry;
          h2: CoastalPortEntry;
          e1: ReturnType<typeof evaluateMaritimePortPair>;
          e2: ReturnType<typeof evaluateMaritimePortPair>;
          e3: ReturnType<typeof evaluateMaritimePortPair>;
          totalSeaKm: number;
        } | null = null;

        const firstHopPool =
          oPort.profile.role === 'island_cabotage'
            ? (oPort.profile.allowedIslandGateways || [])
                .map((c) => portByCode.get(c))
                .filter((x): x is CoastalPortEntry => Boolean(x))
            : deepSeaHubs.filter((h) => djOrig.dist[h.marnetNodeId] <= 3200);

        const lastHopPool =
          dPort.profile.role === 'island_cabotage'
            ? (dPort.profile.allowedIslandGateways || [])
                .map((c) => portByCode.get(c))
                .filter((x): x is CoastalPortEntry => Boolean(x))
            : deepSeaHubs.filter((h) => haversineKmServer(h, dPort) <= 2800);

        for (const h1 of firstHopPool.slice(0, 6)) {
          if (h1.code === oPort.code || h1.code === dPort.code) continue;
          const km1 = djOrig.dist[h1.marnetNodeId];
          if (!Number.isFinite(km1)) continue;
          const e1 = evaluateMaritimePortPair({
            originCode: oPort.code,
            originProfile: oPort.profile,
            destCode: h1.code,
            destProfile: h1.profile,
            seaDistanceKm: km1,
            requireRegularContainerLiner: true,
          });
          if (!e1.allowed) continue;
          const djH1 = getMarnetFrom(h1.marnetNodeId);

          for (const h2 of lastHopPool.slice(0, 6)) {
            if (h2.code === h1.code || h2.code === oPort.code || h2.code === dPort.code) continue;
            const km2 = djH1.dist[h2.marnetNodeId];
            if (!Number.isFinite(km2)) continue;
            const e2 = evaluateMaritimePortPair({
              originCode: h1.code,
              originProfile: h1.profile,
              destCode: h2.code,
              destProfile: h2.profile,
              seaDistanceKm: km2,
              requireRegularContainerLiner: true,
            });
            if (!e2.allowed) continue;

            const djH2 = getMarnetFrom(h2.marnetNodeId);
            const km3 = djH2.dist[dPort.marnetNodeId];
            if (!Number.isFinite(km3)) continue;
            const e3 = evaluateMaritimePortPair({
              originCode: h2.code,
              originProfile: h2.profile,
              destCode: dPort.code,
              destProfile: dPort.profile,
              seaDistanceKm: km3,
              requireRegularContainerLiner: true,
            });
            if (!e3.allowed) continue;

            const totalSeaKm = km1 + km2 + km3;
            if (!best2Hub || totalSeaKm < best2Hub.totalSeaKm) {
              best2Hub = { h1, h2, e1, e2, e3, totalSeaKm };
            }
          }
        }

        if (best2Hub) {
          const s1 = buildSegment(oPort, best2Hub.h1, best2Hub.e1, false);
          const s2 = buildSegment(best2Hub.h1, best2Hub.h2, best2Hub.e2, false);
          const s3 = buildSegment(best2Hub.h2, dPort, best2Hub.e3, true);
          if (s1 && s2 && s3) {
            const seaKm = Math.round((s1.distanceKm + s2.distanceKm + s3.distanceKm) * 10) / 10;
            const seaSailingHours =
              Math.round((s1.sailingHours + s2.sailingHours + s3.sailingHours) * 10) / 10;
            const totalDoorToDoorHoursEst =
              preHoursEst +
              seaSailingHours +
              basePortDwellHours +
              transshipmentDwellHours * 2 +
              postHoursEst;
            evaluated.push({
              originPort: oPort,
              destPort: dPort,
              preRoadKmEst: Math.round(preRoadKmEst * 10) / 10,
              postRoadKmEst: Math.round(postRoadKmEst * 10) / 10,
              seaKm,
              seaSailingHours,
              totalDoorToDoorHoursEst: Math.round(totalDoorToDoorHoursEst * 10) / 10,
              corridorScore:
                totalDoorToDoorHoursEst + (preRoadKmEst + postRoadKmEst) * 0.12 - 8,
              passages: Array.from(new Set([...s1.passages, ...s2.passages, ...s3.passages])),
              variant: `via-${best2Hub.h1.code}-${best2Hub.h2.code}`,
              transshipmentHubNames: [best2Hub.h1.name, best2Hub.h2.name],
              seaLegs: [s1, s2, s3],
              pathCoordinates: [
                ...s1.pathCoordinates,
                ...s2.pathCoordinates.slice(1),
                ...s3.pathCoordinates.slice(1),
              ],
            });
          }
        }
      }
    }

    if (evaluated.length === 0) {
      res.json({
        feasible: false,
        reason:
          'No existe combinación de líneas marítimas regulares (directas ni con transbordo Hub & Spoke) entre estos puntos.',
      });
      return;
    }

    evaluated.sort((a, b) => a.corridorScore - b.corridorScore);
    const best = evaluated[0];

    const chosen: EvaluatedCorridor[] = [best];

    // If best uses long overland trucking (>180 km) while a local Feeder + Transshipment chain (<95 km) exists,
    // guarantee the local Hub & Spoke feeder chain is included for side-by-side comparison.
    if (best.originPort.distKm > 180) {
      const localFeederChain = evaluated.find(
        (c) =>
          c.originPort.distKm <= 95 &&
          c.seaLegs.length >= 2 &&
          c.totalDoorToDoorHoursEst <= best.totalDoorToDoorHoursEst * 1.48
      );
      if (localFeederChain) {
        chosen.push(localFeederChain);
      }
    }

    for (const cand of evaluated.slice(1)) {
      if (chosen.length >= 3) break;
      if (chosen.includes(cand)) continue;
      if (cand.totalDoorToDoorHoursEst > best.totalDoorToDoorHoursEst * 1.48) continue;
      if (cand.seaKm > best.seaKm * 1.75) continue;

      const isDistinctChain = chosen.every(
        (ex) =>
          haversineKmServer(ex.originPort, cand.originPort) >= 45 ||
          haversineKmServer(ex.destPort, cand.destPort) >= 45 ||
          ex.transshipmentHubNames.join('|') !== cand.transshipmentHubNames.join('|')
      );
      if (!isDistinctChain) continue;
      chosen.push(cand);
    }

    // For long direct deep-sea trunk voyages (>4,200 km), offer Suez vs Cape of Good Hope alternative if applicable
    if (best.seaLegs.length === 1 && best.seaKm > 4200 && chosen.length < 3) {
      try {
        const altFeats = seaRouteAlternatives(
          [best.originPort.lng, best.originPort.lat],
          [best.destPort.lng, best.destPort.lat],
          {
            k: 2,
            units: 'kilometers',
            speedKnots: 18,
            returnPassages: true,
            similarityThreshold: 0.04,
            maxSnapDistanceKm: 120,
          }
        );
        for (const af of altFeats) {
          if (chosen.length >= 3) break;
          const altKm = Math.round((af.properties.length || 0) * 10) / 10;
          const altHours = Math.round((af.properties.durationHours || altKm / 33.3) * 10) / 10;
          if (
            af.properties.variant !== 'baseline' &&
            altKm >= best.seaKm * 1.04 &&
            altKm <= best.seaKm * 1.48
          ) {
            const altCoords = unwrapCoords(af.geometry?.coordinates || []);
            chosen.push({
              ...best,
              seaKm: altKm,
              seaSailingHours: altHours,
              totalDoorToDoorHoursEst:
                Math.round((best.totalDoorToDoorHoursEst - best.seaSailingHours + altHours) * 10) / 10,
              passages: af.properties.passages || [],
              variant: af.properties.variant || 'alt-passage',
              seaLegs: [
                {
                  ...best.seaLegs[0],
                  distanceKm: altKm,
                  sailingHours: altHours,
                  passages: af.properties.passages || [],
                  pathCoordinates: altCoords,
                },
              ],
              pathCoordinates: altCoords,
            });
          }
        }
      } catch {
        // Keep primary corridors
      }
    }

    res.json({
      feasible: true,
      source: 'EUROSTAT_MARNET_HUB_SPOKE_OPTIMIZER',
      evaluatedPairs: evaluated.length,
      corridors: chosen.map((c, idx) => ({
        index: idx,
        originPort: {
          code: c.originPort.code,
          name: `Puerto de ${c.originPort.name}`,
          country: c.originPort.country,
          lat: c.originPort.lat,
          lng: c.originPort.lng,
        },
        destPort: {
          code: c.destPort.code,
          name: `Puerto de ${c.destPort.name}`,
          country: c.destPort.country,
          lat: c.destPort.lat,
          lng: c.destPort.lng,
        },
        variant: c.variant,
        transshipmentHubs: c.transshipmentHubNames,
        distanceKm: c.seaKm,
        durationHours: c.seaSailingHours,
        passages: c.passages,
        pathCoordinates: c.pathCoordinates,
        seaLegs: c.seaLegs.map((s) => ({
          fromPort: {
            code: s.fromPort.code,
            name: `Puerto de ${s.fromPort.name}`,
            country: s.fromPort.country,
            lat: s.fromPort.lat,
            lng: s.fromPort.lng,
          },
          toPort: {
            code: s.toPort.code,
            name: `Puerto de ${s.toPort.name}`,
            country: s.toPort.country,
            lat: s.toPort.lat,
            lng: s.toPort.lng,
          },
          distanceKm: s.distanceKm,
          durationHours: s.sailingHours,
          transshipmentDwellHours: s.transshipmentDwellHours,
          serviceLabel: s.serviceLabel,
          vesselBand: s.vesselBand,
          passages: s.passages,
          pathCoordinates: s.pathCoordinates,
        })),
      })),
    });
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'SEA_OPTIMIZE_ERROR',
        message: err instanceof Error ? err.message : 'Error en el optimizador marítimo.',
      },
    });
  }
});

// ============================================================================
// REAL MARITIME ROUTE CONNECTOR (Searoutes.com optional + Eurostat MARNET searoute-ts)
// ============================================================================
app.post('/api/providers/sea-route', async (req: Request, res: Response) => {
  try {
    const { originPort, destPort } = req.body as {
      originPort: { lat: number; lng: number };
      destPort: { lat: number; lng: number };
    };

    if (
      !originPort ||
      !destPort ||
      !Number.isFinite(originPort.lat) ||
      !Number.isFinite(originPort.lng) ||
      !Number.isFinite(destPort.lat) ||
      !Number.isFinite(destPort.lng)
    ) {
      res.status(400).json({ error: { message: 'originPort y destPort son obligatorios.' } });
      return;
    }

    // Optional live Searoutes.com commercial API if SEAROUTES_API_KEY is configured
    const searoutesKey = (process.env.SEAROUTES_API_KEY || '').trim();
    if (searoutesKey) {
      try {
        const srUrl = `https://api.searoutes.com/route/v2/sea/${originPort.lng},${originPort.lat};${destPort.lng},${destPort.lat}/plan?continuousCoordinates=true`;
        const srRes = await fetch(srUrl, {
          headers: { 'x-api-key': searoutesKey, Accept: 'application/json' },
        });
        if (srRes.ok) {
          const srData = (await srRes.json()) as {
            features?: Array<{
              geometry?: { type?: string; coordinates?: number[][] };
              properties?: { distance?: number; duration?: number };
            }>;
          };
          const feat = srData.features?.[0];
          const coords = feat?.geometry?.coordinates;
          if (Array.isArray(coords) && coords.length >= 2) {
            res.json({
              feasible: true,
              source: 'SEAROUTES_API',
              distanceKm: Math.round(((feat?.properties?.distance || 0) / 1000) * 10) / 10,
              durationHours: Math.round(((feat?.properties?.duration || 0) / 3600000) * 10) / 10,
              passages: [],
              pathCoordinates: coords.map(([lng, lat]) => ({ lat, lng })),
            });
            return;
          }
        }
      } catch {
        // Fallback to local Eurostat MARNET ocean router
      }
    }

    const unwrapCoords = (coords: number[][]) => {
      if (coords.length === 0) return [];
      const out: Array<{ lat: number; lng: number }> = [];
      let offset = 0;
      let prevRawLng = coords[0][0];
      for (const [rawLng, lat] of coords) {
        const diff = rawLng - prevRawLng;
        if (diff > 180) offset -= 360;
        else if (diff < -180) offset += 360;
        out.push({ lat, lng: rawLng + offset });
        prevRawLng = rawLng;
      }
      return out;
    };

    try {
      const primary = seaRoute([originPort.lng, originPort.lat], [destPort.lng, destPort.lat], {
        units: 'kilometers',
        speedKnots: 17,
        returnPassages: true,
        antimeridian: 'unwrap',
        maxSnapDistanceKm: 450,
      });

      const primaryKm = Math.round((primary.properties.length || 0) * 10) / 10;
      const primarySingle = {
        variant: 'baseline',
        distanceKm: primaryKm,
        durationHours: Math.round((primary.properties.durationHours || 0) * 10) / 10,
        passages: primary.properties.passages || [],
        originSnapKm: Math.round((primary.properties.originSnapKm || 0) * 10) / 10,
        destinationSnapKm: Math.round((primary.properties.destinationSnapKm || 0) * 10) / 10,
        pathCoordinates: (primary.geometry?.coordinates || []).map(([lng, lat]) => ({ lat, lng })),
      };

      const alternatives = [primarySingle];
      if (primaryKm > 4200) {
        try {
          const altFeatures = seaRouteAlternatives(
            [originPort.lng, originPort.lat],
            [destPort.lng, destPort.lat],
            {
              k: 2,
              units: 'kilometers',
              speedKnots: 17,
              returnPassages: true,
              similarityThreshold: 0.04,
              maxSnapDistanceKm: 450,
            }
          );
          for (const feat of altFeatures) {
            const altKm = Math.round((feat.properties.length || 0) * 10) / 10;
            if (
              feat.properties.variant !== 'baseline' &&
              altKm >= primaryKm * 1.04 &&
              altKm <= primaryKm * 1.44
            ) {
              alternatives.push({
                variant: feat.properties.variant || 'alt',
                distanceKm: altKm,
                durationHours: Math.round((feat.properties.durationHours || 0) * 10) / 10,
                passages: feat.properties.passages || [],
                originSnapKm: Math.round((feat.properties.originSnapKm || 0) * 10) / 10,
                destinationSnapKm: Math.round((feat.properties.destinationSnapKm || 0) * 10) / 10,
                pathCoordinates: unwrapCoords(feat.geometry?.coordinates || []),
              });
            }
          }
        } catch {
          // Keep baseline
        }
      }

      res.json({
        feasible: true,
        source: 'EUROSTAT_MARNET',
        ...primarySingle,
        alternatives,
      });
    } catch (marnetErr) {
      res.json({
        feasible: false,
        reason:
          marnetErr instanceof Error
            ? marnetErr.message
            : 'No existe conexión marítima navegable entre estos dos puertos.',
      });
    }
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'SEA_PROVIDER_ERROR',
        message: err instanceof Error ? err.message : 'Error al calcular ruta marítima.',
      },
    });
  }
});

// ============================================================================
// REAL RAIL ROUTE CONNECTOR (External UIC/Navitia + Google TRANSIT RAIL + Global Rail Track Network)
// ============================================================================
app.post('/api/providers/rail-route', async (req: Request, res: Response) => {
  try {
    const { origin, destination } = req.body as {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
    };

    if (!origin || !destination) {
      res.status(400).json({ error: { message: 'origin y destination obligatorios.' } });
      return;
    }

    const directKm = haversineKmServer(origin, destination);

    // 1. Custom external rail operator API hook
    const externalEndpoint = (process.env.RAIL_PROVIDER_ENDPOINT || '').trim();
    if (externalEndpoint) {
      try {
        const extRes = await fetch(externalEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.RAIL_PROVIDER_API_KEY
              ? { Authorization: `Bearer ${process.env.RAIL_PROVIDER_API_KEY}` }
              : {}),
          },
          body: JSON.stringify({ origin, destination }),
        });
        if (extRes.ok) {
          const extData = (await extRes.json()) as Record<string, unknown>;
          if (extData?.feasible) {
            res.json({ ...extData, source: 'EXTERNAL_RAIL_API' });
            return;
          }
        }
      } catch {
        // Continue
      }
    }

    // 2. Optional Navitia API hook for European rail
    const navitiaKey = (process.env.NAVITIA_API_KEY || '').trim();
    if (navitiaKey) {
      try {
        const navUrl = `https://api.navitia.io/v1/coverage/sncf/journeys?from=${origin.lng};${origin.lat}&to=${destination.lng};${destination.lat}`;
        const navRes = await fetch(navUrl, {
          headers: {
            Authorization: `Basic ${Buffer.from(`${navitiaKey}:`).toString('base64')}`,
          },
        });
        if (navRes.ok) {
          const navJson = (await navRes.json()) as {
            journeys?: Array<{
              distance?: number;
              duration?: number;
              sections?: Array<{
                type?: string;
                geojson?: { coordinates?: number[][] };
                display_informations?: { commercial_mode?: string; label?: string; network?: string };
                from?: { name?: string };
                to?: { name?: string };
              }>;
            }>;
          };
          const j = navJson.journeys?.[0];
          if (j?.sections?.length) {
            const pathCoordinates: Array<{ lat: number; lng: number }> = [];
            const steps: Array<Record<string, unknown>> = [];
            for (const sec of j.sections) {
              if (sec.type === 'public_transport' && sec.geojson?.coordinates) {
                for (const [lng, lat] of sec.geojson.coordinates) {
                  pathCoordinates.push({ lat, lng });
                }
                steps.push({
                  instruction: `${sec.display_informations?.commercial_mode || 'Tren'} ${
                    sec.display_informations?.label || ''
                  }: ${sec.from?.name || ''} → ${sec.to?.name || ''}`.trim(),
                  distanceMeters: 0,
                  durationSeconds: 0,
                  transitLineName: sec.display_informations?.label,
                  transitAgency: sec.display_informations?.network,
                  departureStop: sec.from?.name,
                  arrivalStop: sec.to?.name,
                });
              }
            }
            if (pathCoordinates.length >= 2) {
              res.json({
                feasible: true,
                source: 'NAVITIA_RAIL_API',
                distanceMeters: j.distance || 0,
                durationSeconds: j.duration || 0,
                pathCoordinates,
                steps,
              });
              return;
            }
          }
        }
      } catch {
        // Fallback
      }
    }

    // 3. Google Routes API v2 TRANSIT RAIL for regional/national GTFS-connected corridors (< 1,400 km)
    const apiKey = getMapsApiKey();
    if (apiKey && directKm < 1400) {
      const fieldMask = [
        'routes.distanceMeters',
        'routes.duration',
        'routes.staticDuration',
        'routes.polyline.encodedPolyline',
        'routes.legs.distanceMeters',
        'routes.legs.duration',
        'routes.legs.steps.distanceMeters',
        'routes.legs.steps.staticDuration',
        'routes.legs.steps.navigationInstruction',
        'routes.legs.steps.transitDetails',
      ].join(',');

      try {
        const gRes = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': fieldMask,
            'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
          },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
            destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
            travelMode: 'TRANSIT',
            computeAlternativeRoutes: true,
            transitPreferences: { allowedTravelModes: ['RAIL'] },
            languageCode: 'es',
            units: 'METRIC',
          }),
        });

        if (gRes.ok) {
          const gData = (await gRes.json()) as { routes?: any[] };
          const validRoutes = (gData.routes || []).filter((r) => {
            const km = (r?.distanceMeters || 0) / 1000;
            return Boolean(r?.polyline?.encodedPolyline) && km > 0 && km <= Math.max(250, directKm * 2.2);
          });
          if (validRoutes.length > 0) {
            res.json({
              feasible: true,
              source: 'GOOGLE_TRANSIT_RAIL',
              route: validRoutes[0],
              routes: validRoutes.slice(0, 3),
            });
            return;
          }
        }
      } catch {
        // Fall through to physical railway track network
      }
    }

    // 4. Global Physical Railway Track Network A* (Natural Earth 10m Railroads)
    const corridors = await findRailTrackCorridors(origin, destination, 2);
    if (corridors.length > 0) {
      res.json({
        feasible: true,
        source: 'RAIL_TRACK_NETWORK',
        alternatives: corridors,
      });
      return;
    }

    res.json({
      feasible: false,
      source: 'NO_RAIL_CONNECTIVITY',
    });
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'RAIL_PROVIDER_ERROR',
        message: err instanceof Error ? err.message : 'Error al consultar rutas ferroviarias.',
      },
    });
  }
});

// ============================================================================
// INTERMODAL RAIL CORRIDOR OPTIMIZER & MULTI-HUB DECOMPOSER
// Uses authoritative terminals from "Estructuras Logísticas" + physical rail tracks
// ============================================================================
app.post('/api/providers/rail-optimize', async (req: Request, res: Response) => {
  try {
    const { origin, destination, loadType = 'FCL' } = req.body as {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      loadType?: string;
    };

    if (
      !origin ||
      !destination ||
      !Number.isFinite(origin.lat) ||
      !Number.isFinite(origin.lng) ||
      !Number.isFinite(destination.lat) ||
      !Number.isFinite(destination.lng)
    ) {
      res.status(400).json({ error: { message: 'origin y destination obligatorios.' } });
      return;
    }

    const [railIndex, builtInStructures] = await Promise.all([
      getRailNetworkIndex(),
      getBuiltInRailAndLogisticsStructures(),
    ]);

    const curatedById = new Map(CURATED_RAIL_AND_LOGISTICS_HUBS.map((h) => [h.id, h]));
    const allRailHubs = builtInStructures.filter((s) => s.kind === 'rail_terminal');

    interface MappedRailHub {
      hub: ServerStructureItem;
      curated?: (typeof CURATED_RAIL_AND_LOGISTICS_HUBS)[number];
      nodeId: number;
      compId: number;
      snapKm: number;
    }

    const mappedHubs: MappedRailHub[] = [];
    for (const hub of allRailHubs) {
      const near = findNearestRailNodes(railIndex, hub.location, 55);
      if (!near[0]) continue;
      mappedHubs.push({
        hub,
        curated: curatedById.get(hub.id),
        nodeId: near[0].id,
        compId: near[0].compId,
        snapKm: near[0].distKm,
      });
    }

    const rankEndpointCandidates = (pt: { lat: number; lng: number }): Array<MappedRailHub & { drayageKm: number; rankScore: number }> => {
      const cands = mappedHubs
        .map((m) => {
          const drayageKm = haversineKmServer(pt, m.hub.location);
          const isCurated = Boolean(m.curated);
          const isIntl = m.hub.capacityClass === 'rail_intl' || m.hub.teuTier === 'mega' || m.hub.teuTier === 'major';
          // Prefer authoritative curated intermodal terminals over synthesized city placeholders in the same region
          const rankScore = drayageKm - (isCurated ? 115 : 0) - (isIntl ? 40 : 0);
          return { ...m, drayageKm, rankScore };
        })
        .filter((m) => m.drayageKm <= 680)
        .sort((a, b) => a.rankScore - b.rankScore);

      const picked: Array<MappedRailHub & { drayageKm: number; rankScore: number }> = [];
      for (const c of cands) {
        if (picked.length >= 5) break;
        if (picked.some((p) => haversineKmServer(p.hub.location, c.hub.location) < 40)) continue;
        picked.push(c);
      }
      return picked;
    };

    const origHubCands = rankEndpointCandidates(origin);
    const destHubCands = rankEndpointCandidates(destination);

    if (origHubCands.length === 0 || destHubCands.length === 0) {
      res.json({
        feasible: false,
        reason: 'No existen terminales ferroviarias intermodales cercanas al origen o destino.',
      });
      return;
    }

    // Pair candidates in the same connected physical railway component
    interface HubPair {
      o: (typeof origHubCands)[0];
      d: (typeof destHubCands)[0];
      pairScore: number;
    }
    const validPairs: HubPair[] = [];
    for (const o of origHubCands) {
      for (const d of destHubCands) {
        if (o.compId !== d.compId) continue;
        if (o.hub.id === d.hub.id) continue;
        const hubSepKm = haversineKmServer(o.hub.location, d.hub.location);
        if (hubSepKm < 75) continue;
        validPairs.push({
          o,
          d,
          pairScore: o.rankScore + d.rankScore + (o.drayageKm + d.drayageKm) * 0.35,
        });
      }
    }

    if (validPairs.length === 0) {
      res.json({
        feasible: false,
        reason: 'El origen y el destino se encuentran en redes ferroviarias sin continuidad terrestre directa (separadas por océano o mar).',
      });
      return;
    }

    validPairs.sort((a, b) => a.pairScore - b.pairScore);

    // Helper to decompose a nodeIds railway path into realistic hub-to-hub segments
    const decomposeRailCorridor = (
      nodeIds: number[],
      totalKm: number,
      origMapped: MappedRailHub,
      destMapped: MappedRailHub
    ) => {
      const m = nodeIds.length;
      const cumKm = new Float64Array(m);
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;

      for (let i = 0; i < m; i++) {
        const lat = railIndex.nodeLat[nodeIds[i]];
        const lng = railIndex.nodeLng[nodeIds[i]];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (i > 0) {
          cumKm[i] =
            cumKm[i - 1] +
            haversineKmServer(
              { lat: railIndex.nodeLat[nodeIds[i - 1]], lng: railIndex.nodeLng[nodeIds[i - 1]] },
              { lat, lng }
            );
        }
      }

      const trueTotalKm = cumKm[m - 1] || totalKm;

      interface CorridorHubHit {
        mapped: MappedRailHub;
        trackIdx: number;
        alongKm: number;
        offTrackKm: number;
        isGaugeBreak: boolean;
        priority: number;
      }

      const hits: CorridorHubHit[] = [];
      for (const cand of mappedHubs) {
        if (cand.hub.id === origMapped.hub.id || cand.hub.id === destMapped.hub.id) continue;
        const hLoc = cand.hub.location;
        if (
          hLoc.lat < minLat - 0.95 ||
          hLoc.lat > maxLat + 0.95 ||
          hLoc.lng < minLng - 1.25 ||
          hLoc.lng > maxLng + 1.25
        ) {
          continue;
        }

        const isGaugeBreak = Boolean(cand.curated?.gaugeBreakNote);
        const isMajor = cand.hub.teuTier === 'mega' || cand.hub.teuTier === 'major';
        const isCurated = Boolean(cand.curated);
        const maxOffTrackKm = isGaugeBreak ? 140 : isCurated && isMajor ? 68 : isCurated ? 52 : 38;

        let bestDist = Infinity;
        let bestIdx = -1;
        for (let i = 0; i < m; i++) {
          const nLat = railIndex.nodeLat[nodeIds[i]];
          const nLng = railIndex.nodeLng[nodeIds[i]];
          const d = haversineKmServer(hLoc, { lat: nLat, lng: nLng });
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
          // Also check midpoint of long straight railway edges (> 25 km) in Eastern Europe / Eurasia
          if (i > 0 && cumKm[i] - cumKm[i - 1] > 25) {
            const pLat = (nLat + railIndex.nodeLat[nodeIds[i - 1]]) * 0.5;
            const pLng = (nLng + railIndex.nodeLng[nodeIds[i - 1]]) * 0.5;
            const dm = haversineKmServer(hLoc, { lat: pLat, lng: pLng });
            if (dm < bestDist) {
              bestDist = dm;
              bestIdx = i;
            }
          }
        }
        if (bestIdx <= 0 || bestIdx >= m - 1 || bestDist > maxOffTrackKm) continue;

        const alongKm = cumKm[bestIdx];
        const minEdgeBufferKm = isGaugeBreak ? 60 : 140;
        if (alongKm < minEdgeBufferKm || alongKm > trueTotalKm - minEdgeBufferKm) continue;

        const priority =
          (isGaugeBreak ? 110 : 0) +
          (cand.hub.teuTier === 'mega' ? 48 : isMajor ? 32 : 12) +
          (isCurated ? 35 : 0) -
          bestDist * 0.45;

        hits.push({
          mapped: cand,
          trackIdx: bestIdx,
          alongKm,
          offTrackKm: bestDist,
          isGaugeBreak,
          priority,
        });
      }

      hits.sort((a, b) => a.alongKm - b.alongKm);

      const selectedStops: CorridorHubHit[] = [];

      // 1. Always include mandatory gauge-break border terminals along the corridor (deduplicated within 95 km)
      const gaugeHits = hits.filter((h) => h.isGaugeBreak).sort((a, b) => b.priority - a.priority);
      for (const gh of gaugeHits) {
        if (selectedStops.some((s) => Math.abs(s.alongKm - gh.alongKm) < 95)) continue;
        selectedStops.push(gh);
      }
      selectedStops.sort((a, b) => a.alongKm - b.alongKm);

      // 2. Iteratively fill long track gaps (> 740 km on international corridors, > 430 km on regional corridors)
      const targetMaxGapKm = trueTotalKm > 2200 ? 740 : trueTotalKm > 900 ? 560 : 430;
      const minStopSepKm = trueTotalKm > 2200 ? 290 : 200;
      const exhaustedGaps = new Set<string>();

      let addedInPass = true;
      while (addedInPass && selectedStops.length < 6) {
        addedInPass = false;
        const checkpoints = [
          0,
          ...selectedStops.map((s) => s.alongKm),
          trueTotalKm,
        ];

        const openGaps: Array<{ start: number; end: number; span: number }> = [];
        for (let i = 0; i < checkpoints.length - 1; i++) {
          const start = checkpoints[i];
          const end = checkpoints[i + 1];
          const span = end - start;
          const key = `${Math.round(start)}-${Math.round(end)}`;
          if (span > targetMaxGapKm && !exhaustedGaps.has(key)) {
            openGaps.push({ start, end, span });
          }
        }

        openGaps.sort((a, b) => b.span - a.span);

        for (const gap of openGaps) {
          const midKm = (gap.start + gap.end) / 2;
          const candidatesInGap = hits.filter(
            (h) =>
              h.alongKm >= gap.start + minStopSepKm &&
              h.alongKm <= gap.end - minStopSepKm &&
              !selectedStops.some((s) => s.mapped.hub.id === h.mapped.hub.id)
          );

          if (candidatesInGap.length === 0) {
            exhaustedGaps.add(`${Math.round(gap.start)}-${Math.round(gap.end)}`);
            continue;
          }

          candidatesInGap.sort((a, b) => {
            const centerPenaltyA = (Math.abs(a.alongKm - midKm) / gap.span) * 26;
            const centerPenaltyB = (Math.abs(b.alongKm - midKm) / gap.span) * 26;
            return b.priority - centerPenaltyB - (a.priority - centerPenaltyA);
          });

          selectedStops.push(candidatesInGap[0]);
          selectedStops.sort((a, b) => a.alongKm - b.alongKm);
          addedInPass = true;
          break;
        }
      }

      const avgFreightKmh = trueTotalKm > 2500 ? 55 : trueTotalKm > 1000 ? 60 : 65;
      const isLcl = loadType === 'LCL';

      const stopChain: Array<{
        mapped: MappedRailHub;
        trackIdx: number;
        alongKm: number;
      }> = [
        { mapped: origMapped, trackIdx: 0, alongKm: 0 },
        ...selectedStops.map((s) => ({
          mapped: s.mapped,
          trackIdx: s.trackIdx,
          alongKm: s.alongKm,
        })),
        { mapped: destMapped, trackIdx: m - 1, alongKm: trueTotalKm },
      ];

      const segments = [];
      for (let sIdx = 0; sIdx < stopChain.length - 1; sIdx++) {
        const fromItem = stopChain[sIdx];
        const toItem = stopChain[sIdx + 1];
        const isLastSeg = sIdx === stopChain.length - 2;
        const sliceIds = nodeIds.slice(
          fromItem.trackIdx,
          Math.max(fromItem.trackIdx + 1, toItem.trackIdx + 1)
        );
        const rawCoords = downsampleRailPath(
          sliceIds.map((id) => ({
            lat: railIndex.nodeLat[id],
            lng: railIndex.nodeLng[id],
          })),
          140
        );
        const pathCoordinates = [
          fromItem.mapped.hub.location,
          ...rawCoords.slice(1, Math.max(1, rawCoords.length - 1)),
          toItem.mapped.hub.location,
        ];

        const segKm = Math.max(
          25,
          Math.round((toItem.alongKm - fromItem.alongKm) * 10) / 10
        );
        const transitHours = Math.round((segKm / avgFreightKmh) * 10) / 10;

        const toGaugeNote = toItem.mapped.curated?.gaugeBreakNote;
        let dwellHours = 0;
        let dwellReason = '';
        let stopKind: 'transfer' | 'gauge_change' = 'transfer';

        if (isLastSeg) {
          dwellHours = isLcl ? 16 : 6;
          dwellReason = isLcl
            ? 'Descarga ferroviaria y desconsolidación LCL en terminal destino'
            : 'Descarga con grúa pórtico y liberación en terminal destino';
        } else if (toGaugeNote) {
          dwellHours = isLcl ? 11 : 8;
          dwellReason = `${toGaugeNote} · Transbordo de bogies/contenedores y control fronterizo`;
          stopKind = 'gauge_change';
        } else {
          dwellHours = isLcl ? 6.5 : 4.5;
          dwellReason = `Escala intermodal en ${toItem.mapped.hub.city || toItem.mapped.hub.name} (relevo de tracción / consolidación de bloque)`;
        }

        segments.push({
          fromHub: {
            id: fromItem.mapped.hub.id,
            name: fromItem.mapped.hub.name,
            code: fromItem.mapped.hub.code,
            city: fromItem.mapped.hub.city,
            country: fromItem.mapped.hub.country,
            address: fromItem.mapped.hub.address,
            location: fromItem.mapped.hub.location,
            teuLabel: fromItem.mapped.hub.teuLabel,
            gaugeBreakNote: fromItem.mapped.curated?.gaugeBreakNote,
          },
          toHub: {
            id: toItem.mapped.hub.id,
            name: toItem.mapped.hub.name,
            code: toItem.mapped.hub.code,
            city: toItem.mapped.hub.city,
            country: toItem.mapped.hub.country,
            address: toItem.mapped.hub.address,
            location: toItem.mapped.hub.location,
            teuLabel: toItem.mapped.hub.teuLabel,
            gaugeBreakNote: toGaugeNote,
            stopKind,
          },
          distanceKm: segKm,
          transitHours,
          dwellHours,
          dwellReason,
          pathCoordinates,
        });
      }

      return {
        originHub: segments[0].fromHub,
        destHub: segments[segments.length - 1].toHub,
        totalRailKm: Math.round(segments.reduce((s, x) => s + x.distanceKm, 0) * 10) / 10,
        totalTransitHours: Math.round(segments.reduce((s, x) => s + x.transitHours, 0) * 10) / 10,
        totalDwellHours: Math.round(segments.reduce((s, x) => s + x.dwellHours, 0) * 10) / 10,
        intermediateHubsCount: Math.max(0, segments.length - 1),
        segments,
      };
    };

    const corridors = [];
    const primaryPair = validPairs[0];
    const directKm = haversineKmServer(
      primaryPair.o.hub.location,
      primaryPair.d.hub.location
    );
    const hWeight = directKm > 2400 ? 1.15 : 1.0;

    const primaryRun = runRailAStar(
      railIndex,
      primaryPair.o.nodeId,
      primaryPair.d.nodeId,
      undefined,
      hWeight
    );

    if (primaryRun && primaryRun.nodeIds.length >= 2) {
      corridors.push({
        variantLabel: 'Corredor ferroviario intermodal principal',
        ...decomposeRailCorridor(
          primaryRun.nodeIds,
          primaryRun.totalKm,
          primaryPair.o,
          primaryPair.d
        ),
      });

      // Try a second distinct origin/destination terminal pair if available (e.g. Madrid-Abroñigal vs Valencia FSL)
      const altPair = validPairs.find(
        (p) =>
          p.o.hub.id !== primaryPair.o.hub.id || p.d.hub.id !== primaryPair.d.hub.id
      );

      if (altPair) {
        const altRun = runRailAStar(
          railIndex,
          altPair.o.nodeId,
          altPair.d.nodeId,
          undefined,
          hWeight
        );
        if (
          altRun &&
          altRun.nodeIds.length >= 2 &&
          altRun.totalKm <= primaryRun.totalKm * 1.38
        ) {
          corridors.push({
            variantLabel: `Alternativa vía ${altPair.o.hub.city || altPair.o.hub.name}`,
            ...decomposeRailCorridor(altRun.nodeIds, altRun.totalKm, altPair.o, altPair.d),
          });
        }
      }

      // If still only 1 corridor and distance >= 320 km, compute a penalized alternative track path
      if (corridors.length < 2 && primaryRun.nodeIds.length >= 25 && primaryRun.totalKm >= 320) {
        const penalized = new Set<string>();
        const sIdx = Math.floor(primaryRun.nodeIds.length * 0.2);
        const eIdx = Math.floor(primaryRun.nodeIds.length * 0.8);
        for (let i = sIdx; i < eIdx; i++) {
          const nid = primaryRun.nodeIds[i];
          const rLat = Math.round(railIndex.nodeLat[nid] * 2);
          const rLng = Math.round(railIndex.nodeLng[nid] * 2);
          penalized.add(`${rLat}:${rLng}`);
        }
        const altTrack = runRailAStar(
          railIndex,
          primaryPair.o.nodeId,
          primaryPair.d.nodeId,
          penalized,
          hWeight
        );
        if (
          altTrack &&
          altTrack.nodeIds.length >= 2 &&
          altTrack.totalKm <= primaryRun.totalKm * 1.35 &&
          Math.abs(altTrack.totalKm - primaryRun.totalKm) > 25
        ) {
          corridors.push({
            variantLabel: 'Trazado ferroviario alternativo',
            ...decomposeRailCorridor(
              altTrack.nodeIds,
              altTrack.totalKm,
              primaryPair.o,
              primaryPair.d
            ),
          });
        }
      }
    }

    if (corridors.length === 0) {
      res.json({
        feasible: false,
        reason: 'No se pudo trazar un corredor ferroviario continuo entre las terminales seleccionadas.',
      });
      return;
    }

    res.json({
      feasible: true,
      source: 'STRUCTURES_RAIL_NETWORK',
      corridors,
    });
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'RAIL_OPTIMIZE_ERROR',
        message: err instanceof Error ? err.message : 'Error al optimizar ruta ferroviaria intermodal.',
      },
    });
  }
});

// Server-side proxy for Google Routes API v2 (avoids CORS trap CF1 and keeps REST headers server-side)
app.post('/api/maps/routes-compute', async (req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: {
        status: 'MISSING_API_KEY',
        message: 'Google Maps API key no disponible en el servidor.',
      },
    });
    return;
  }

  try {
    const {
      origin,
      destination,
      travelMode = 'DRIVE',
      routingPreference = 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes = true,
      routeModifiers = {},
      extraComputations = ['TOLLS'],
      transitPreferences,
      languageCode = 'es',
      units = 'METRIC',
    } = req.body as {
      origin: { lat: number; lng: number } | string;
      destination: { lat: number; lng: number } | string;
      travelMode?: string;
      routingPreference?: string;
      computeAlternativeRoutes?: boolean;
      routeModifiers?: {
        avoidTolls?: boolean;
        avoidHighways?: boolean;
        avoidFerries?: boolean;
        vehicleInfo?: { emissionType?: string };
      };
      extraComputations?: string[];
      transitPreferences?: { allowedTravelModes?: string[] };
      languageCode?: string;
      units?: string;
    };

    const formatWaypoint = (pt: { lat: number; lng: number } | string) => {
      if (typeof pt === 'string') {
        return { address: pt };
      }
      return {
        location: {
          latLng: {
            latitude: pt.lat,
            longitude: pt.lng,
          },
        },
      };
    };

    const payload: Record<string, unknown> = {
      origin: formatWaypoint(origin),
      destination: formatWaypoint(destination),
      travelMode,
      languageCode,
      units,
      polylineQuality: travelMode === 'DRIVE' ? 'HIGH_QUALITY' : 'OVERVIEW',
    };

    if (travelMode === 'DRIVE') {
      payload.routingPreference = routingPreference;
      payload.computeAlternativeRoutes = computeAlternativeRoutes;
      payload.routeModifiers = {
        avoidTolls: Boolean(routeModifiers.avoidTolls),
        avoidHighways: Boolean(routeModifiers.avoidHighways),
        avoidFerries: Boolean(routeModifiers.avoidFerries),
        ...(routeModifiers.vehicleInfo ? { vehicleInfo: routeModifiers.vehicleInfo } : {}),
      };
      if (Array.isArray(extraComputations) && extraComputations.length > 0) {
        payload.extraComputations = extraComputations;
      }
    } else if (travelMode === 'TRANSIT') {
      payload.computeAlternativeRoutes = false;
      if (transitPreferences) {
        payload.transitPreferences = transitPreferences;
      }
    }

    const fieldMask = [
      'routes.distanceMeters',
      'routes.duration',
      'routes.staticDuration',
      'routes.polyline.encodedPolyline',
      'routes.viewport',
      'routes.routeLabels',
      'routes.description',
      'routes.warnings',
      'routes.travelAdvisory.tollInfo',
      'routes.legs.distanceMeters',
      'routes.legs.duration',
      'routes.legs.staticDuration',
      'routes.legs.polyline.encodedPolyline',
      'routes.legs.startLocation',
      'routes.legs.endLocation',
      'routes.legs.steps.distanceMeters',
      'routes.legs.steps.staticDuration',
      'routes.legs.steps.navigationInstruction',
      'routes.legs.steps.transitDetails',
    ].join(',');

    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
      },
      body: JSON.stringify(payload),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok) {
      res.status(response.status).json(parsed);
      return;
    }

    res.json(parsed);
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'PROXY_ERROR',
        message: err instanceof Error ? err.message : 'Error al consultar Google Routes API.',
      },
    });
  }
});

// Server-side proxy for Places API (New) Text Search to discover real seaports, rail terminals, and cargo airports
app.post('/api/maps/places-hubs', async (req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: {
        status: 'MISSING_API_KEY',
        message: 'Google Maps API key no disponible en el servidor.',
      },
    });
    return;
  }

  try {
    const {
      textQuery,
      lat,
      lng,
      radiusMeters = 50000,
      useLocationBias = true,
      includedType,
      pageSize = 5,
      languageCode = 'es',
    } = req.body as {
      textQuery: string;
      lat: number;
      lng: number;
      radiusMeters?: number;
      useLocationBias?: boolean;
      includedType?: string;
      pageSize?: number;
      languageCode?: string;
    };

    const clampedRadius = Math.min(Math.max(Number(radiusMeters) || 50000, 1000), 50000);

    const requestBody: Record<string, unknown> = {
      textQuery,
      pageSize: Math.min(Math.max(Number(pageSize) || 5, 1), 10),
      languageCode,
      ...(useLocationBias
        ? {
            locationBias: {
              circle: {
                center: {
                  latitude: lat,
                  longitude: lng,
                },
                radius: clampedRadius,
              },
            },
          }
        : {}),
    };

    if (includedType) {
      requestBody.includedType = includedType;
    }

    const fieldMask = [
      'places.id',
      'places.displayName',
      'places.formattedAddress',
      'places.location',
      'places.types',
      'places.primaryType',
      'places.googleMapsUri',
    ].join(',');

    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
      },
      body: JSON.stringify(requestBody),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok) {
      res.status(response.status).json(parsed);
      return;
    }

    res.json(parsed);
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'PROXY_ERROR',
        message: err instanceof Error ? err.message : 'Error al consultar Places API (New).',
      },
    });
  }
});

// Server-side proxy to resolve free-form origin/destination text via Places API (New)
app.post('/api/maps/places-resolve', async (req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: {
        status: 'MISSING_API_KEY',
        message: 'Google Maps API key no disponible en el servidor.',
      },
    });
    return;
  }

  try {
    const { textQuery, languageCode = 'es' } = req.body as {
      textQuery: string;
      languageCode?: string;
    };

    if (!textQuery || !textQuery.trim()) {
      res.status(400).json({ error: { message: 'textQuery es obligatorio.' } });
      return;
    }

    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri',
        'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
      },
      body: JSON.stringify({
        textQuery: textQuery.trim(),
        pageSize: 3,
        languageCode,
      }),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok) {
      res.status(response.status).json(parsed);
      return;
    }

    res.json(parsed);
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'PROXY_ERROR',
        message: err instanceof Error ? err.message : 'Error al resolver ubicación con Places API.',
      },
    });
  }
});

// Server-side proxy for Places API (New) Autocomplete fallback
app.post('/api/maps/places-autocomplete', async (req: Request, res: Response) => {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: {
        status: 'MISSING_API_KEY',
        message: 'Google Maps API key no disponible en el servidor.',
      },
    });
    return;
  }

  try {
    const { input, languageCode = 'es' } = req.body as {
      input: string;
      languageCode?: string;
    };

    if (!input || !input.trim()) {
      res.json({ suggestions: [] });
      return;
    }

    const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
      },
      body: JSON.stringify({
        input: input.trim(),
        languageCode,
      }),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok) {
      res.status(response.status).json(parsed);
      return;
    }

    res.json(parsed);
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'PROXY_ERROR',
        message: err instanceof Error ? err.message : 'Error en autocompletado Places.',
      },
    });
  }
});

// ============================================================================
// LOGISTICS STRUCTURES DISCOVERY & REAL CONNECTIONS EXPLORER (FOR TEACHING / WORLD MAP)
// ============================================================================
type StructureKindServer = 'port' | 'rail_terminal' | 'airport' | 'logistics_terminal';

interface ServerStructureItem {
  id: string;
  name: string;
  kind: StructureKindServer;
  kindLabel: string;
  code?: string;
  city?: string;
  country?: string;
  address: string;
  location: { lat: number; lng: number };
  googleMapsUri?: string;
  source: 'GOOGLE_MAPS' | 'GLOBAL_AIR_NETWORK' | 'GLOBAL_PORT_NETWORK' | 'RAIL_NETWORK';
  connectionsHint?: string;
  teuTier?: TeuTier;
  capacityClass?: string;
  annualTeuMillions?: number;
  teuLabel?: string;
  cargoCapabilities?: CargoCapabilityTag[];
}

function enrichServerStructureItem(
  item: ServerStructureItem,
  isMajorHubHint?: boolean
): ServerStructureItem {
  const meta = inferStructureTeuAndCargo({
    kind: item.kind,
    code: item.code,
    isMajorHub: isMajorHubHint ?? item.connectionsHint?.includes('internacional'),
    connectionsHint: item.connectionsHint,
    name: item.name,
    capacityClass: item.capacityClass,
    teuTier: item.teuTier,
    teuLabel: item.teuLabel,
    cargoCapabilities: item.cargoCapabilities,
  });
  return {
    ...item,
    ...meta,
  };
}

function matchesServerTeuAndCargo(
  item: ServerStructureItem,
  capacityFilter?: string,
  cargoFilter?: string
): boolean {
  return matchesDynamicStructureFilters(item, capacityFilter || 'all', cargoFilter || 'all');
}

let cachedBuiltInRailAndLogistics: ServerStructureItem[] | null = null;

async function getBuiltInRailAndLogisticsStructures(): Promise<ServerStructureItem[]> {
  if (cachedBuiltInRailAndLogistics) return cachedBuiltInRailAndLogistics;

  const list: ServerStructureItem[] = CURATED_RAIL_AND_LOGISTICS_HUBS.map((h) =>
    enrichServerStructureItem({
      id: h.id,
      name: h.name,
      kind: h.kind,
      kindLabel: KIND_LABELS_SERVER[h.kind],
      code: h.code,
      city: h.city,
      country: h.country,
      address: `${h.city}, ${h.country}`,
      location: { lat: h.lat, lng: h.lng },
      source: h.kind === 'rail_terminal' ? 'RAIL_NETWORK' : 'GOOGLE_MAPS',
      connectionsHint: h.connectionsHint,
      teuTier: h.teuTier,
      capacityClass: h.capacityClass,
      teuLabel: h.teuLabel,
      cargoCapabilities: h.cargoCapabilities,
    })
  );

  // Dynamically add major commercial rail-connected cities worldwide from Natural Earth Rail + Air cities
  try {
    const [airIndex, railIndex] = await Promise.all([
      getOpenFlightsIndex(),
      getRailNetworkIndex(),
    ]);
    const cityCandidates = airIndex.airports
      .map((a) => ({ a, deg: airIndex.adj.get(a.iata)?.size ?? 0 }))
      .filter((x) => x.deg >= 12 && x.a.city)
      .sort((x, y) => y.deg - x.deg);

    const seenRailCities: ServerStructureItem[] = [];
    for (const { a, deg } of cityCandidates) {
      if (seenRailCities.length >= 90) break;
      const nearExisting =
        list.some(
          (ex) =>
            ex.kind === 'rail_terminal' && haversineKmServer(ex.location, a) < 55
        ) ||
        seenRailCities.some((ex) => haversineKmServer(ex.location, a) < 75);
      if (nearExisting) continue;

      const railNodes = findNearestRailNodes(railIndex, a, 35);
      if (!railNodes[0]) continue;
      const nodeLoc = {
        lat: railIndex.nodeLat[railNodes[0].id],
        lng: railIndex.nodeLng[railNodes[0].id],
      };

      const item = enrichServerStructureItem({
        id: `rail-city-${a.iata}`,
        name: `Terminal Ferroviaria ${a.city}`,
        kind: 'rail_terminal',
        kindLabel: KIND_LABELS_SERVER.rail_terminal,
        code: `${a.countryCode || a.country.slice(0, 2).toUpperCase()}-${a.iata}-RAIL`,
        city: a.city,
        country: a.country,
        address: `${a.city}, ${a.country}`,
        location: nodeLoc,
        source: 'RAIL_NETWORK',
        connectionsHint:
          deg >= 50
            ? 'Nodo ferroviario internacional conectado a red principal'
            : 'Estación intermodal de mercancías conectada por vía',
        capacityClass: deg >= 35 ? 'rail_intl' : 'rail_reg',
        teuTier: deg >= 35 ? 'major' : 'regional',
      });
      seenRailCities.push(item);
    }
    list.push(...seenRailCities);
  } catch {
    // Keep curated list if rail index fails
  }

  cachedBuiltInRailAndLogistics = list;
  return list;
}

function estimateHgvDurationHoursServer(drivingHours: number): number {
  if (drivingHours <= 4.5) return Math.round(drivingHours * 10) / 10;
  const shortBreaks = Math.floor(drivingHours / 4.5) * 0.75;
  const dailyRests = Math.floor(drivingHours / 9) * 11;
  return Math.round((drivingHours + shortBreaks + dailyRests) * 10) / 10;
}

const KIND_LABELS_SERVER: Record<StructureKindServer, string> = {
  port: 'Puerto Marítimo',
  rail_terminal: 'Terminal Ferroviaria',
  airport: 'Aeropuerto',
  logistics_terminal: 'Terminal Logística / ZAL',
};

function interpolateGreatCircleServer(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  steps = 36
): Array<{ lat: number; lng: number }> {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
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

  if (!Number.isFinite(d) || d < 1e-6) return [a, b];

  const coords: Array<{ lat: number; lng: number }> = [];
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

function decodePolylineServer(encoded: string): Array<{ lat: number; lng: number }> {
  if (!encoded) return [];
  const points: Array<{ lat: number; lng: number }> = [];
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
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function parseDurationSecondsServer(durationStr?: string): number {
  if (!durationStr) return 0;
  const match = /^([0-9.]+)s$/.exec(durationStr.trim());
  return match ? Number(match[1]) : 0;
}

function inferStructureKindFromPlace(
  place: any,
  defaultKind: StructureKindServer
): StructureKindServer {
  const types: string[] = Array.isArray(place?.types) ? place.types : [];
  const primary = String(place?.primaryType || '').toLowerCase();
  const name = String(place?.displayName?.text || '').toLowerCase();

  if (
    primary.includes('airport') ||
    types.includes('airport') ||
    types.includes('international_airport') ||
    name.includes('aeropuerto') ||
    name.includes('airport') ||
    name.includes('flughafen')
  ) {
    return 'airport';
  }
  if (
    name.includes('puerto seco') ||
    name.includes('zona de actividades log') ||
    name.includes('zal ') ||
    name.includes('plataforma log') ||
    name.includes('centro log') ||
    name.includes('logistics') ||
    name.includes('intermodal') ||
    name.includes('distripark') ||
    name.includes('mercanc')
  ) {
    if (defaultKind === 'rail_terminal' && (name.includes('estación') || name.includes('station') || name.includes('adif'))) {
      return 'rail_terminal';
    }
    return defaultKind === 'port' && (name.includes('puerto de') || name.includes('port of'))
      ? 'port'
      : 'logistics_terminal';
  }
  if (
    name.includes('marítima') ||
    name.includes('maritima') ||
    name.includes('container terminal') ||
    name.includes('terminal de contenedores')
  ) {
    return 'port';
  }
  if (
    primary.includes('train') ||
    types.includes('train_station') ||
    name.includes('estación') ||
    name.includes('station') ||
    name.includes('ferroviari') ||
    name.includes('rail')
  ) {
    return 'rail_terminal';
  }
  if (primary.includes('transit') || types.includes('transit_station')) {
    return defaultKind;
  }
  if (
    name.includes('puerto') ||
    name.includes('port') ||
    name.includes('porto') ||
    name.includes('hafen') ||
    name.includes('haven') ||
    name.includes('apm terminals') ||
    name.includes('cosco') ||
    name.includes('contenedores')
  ) {
    return 'port';
  }
  return defaultKind;
}

async function queryGooglePlacesStructures(
  apiKey: string,
  params: {
    textQuery: string;
    center?: { lat: number; lng: number };
    radiusMeters?: number;
    includedType?: string;
    pageSize?: number;
    pageToken?: string;
  }
): Promise<{ places: any[]; nextPageToken?: string }> {
  const body: Record<string, unknown> = {
    textQuery: params.textQuery,
    pageSize: Math.min(Math.max(params.pageSize ?? 12, 1), 20),
    languageCode: 'es',
  };

  if (params.pageToken) {
    body.pageToken = params.pageToken;
  }

  if (params.includedType) {
    body.includedType = params.includedType;
  }

  if (params.center && Number.isFinite(params.center.lat) && Number.isFinite(params.center.lng)) {
    const clampedRadius = Math.min(Math.max(params.radiusMeters ?? 50000, 2000), 50000);
    body.locationBias = {
      circle: {
        center: {
          latitude: params.center.lat,
          longitude: params.center.lng,
        },
        radius: clampedRadius,
      },
    };
  }

  const fieldMask = [
    'places.id',
    'places.displayName',
    'places.formattedAddress',
    'places.shortFormattedAddress',
    'places.location',
    'places.types',
    'places.primaryType',
    'places.googleMapsUri',
    'nextPageToken',
  ].join(',');

  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': fieldMask,
      'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    return { places: [] };
  }
  const data = (await res.json()) as { places?: any[]; nextPageToken?: string };
  return {
    places: Array.isArray(data?.places) ? data.places : [],
    nextPageToken: data?.nextPageToken || undefined,
  };
}

function isWithinBounds(
  pt: { lat: number; lng: number },
  bounds?: { north: number; south: number; east: number; west: number }
): boolean {
  if (!bounds) return true;
  if (pt.lat > bounds.north || pt.lat < bounds.south) return false;
  if (bounds.west <= bounds.east) {
    return pt.lng >= bounds.west && pt.lng <= bounds.east;
  }
  return pt.lng >= bounds.west || pt.lng <= bounds.east;
}

app.post('/api/structures/discover', async (req: Request, res: Response) => {
  try {
    const {
      bounds,
      center,
      kind = 'all',
      query = '',
      includeGooglePlaces = true,
      catalogMode = false,
      offset = 0,
      pageSize = 24,
      googlePageTokens = {},
      teuTier = 'all',
      cargoFilter = 'all',
    } = req.body as {
      bounds?: { north: number; south: number; east: number; west: number };
      center?: { lat: number; lng: number };
      kind?: 'all' | StructureKindServer;
      query?: string;
      includeGooglePlaces?: boolean;
      catalogMode?: boolean;
      offset?: number;
      pageSize?: number;
      googlePageTokens?: Record<string, string>;
      teuTier?: string;
      cargoFilter?: string;
    };

    const apiKey = getMapsApiKey();
    const cleanQuery = String(query || '').trim();
    const items: ServerStructureItem[] = [];
    const placesItems: ServerStructureItem[] = [];
    const nextGooglePageTokens: Record<string, string> = {};
    let viewportCenter: { lat: number; lng: number } | undefined;

    const addToTarget = (
      targetList: ServerStructureItem[],
      candidate: ServerStructureItem,
      minSepKm = 8,
      isMajorHubHint?: boolean
    ) => {
      const enriched = enrichServerStructureItem(candidate, isMajorHubHint);
      if (!matchesServerTeuAndCargo(enriched, teuTier, cargoFilter)) return;
      const dup = targetList.some(
        (ex) =>
          ex.id === enriched.id ||
          (enriched.code && ex.code === enriched.code && ex.kind === enriched.kind) ||
          (ex.kind === enriched.kind &&
            haversineKmServer(ex.location, enriched.location) < minSepKm)
      );
      if (!dup) targetList.push(enriched);
    };

    const addStructure = (
      candidate: ServerStructureItem,
      minSepKm = 8,
      isMajorHubHint?: boolean
    ) => addToTarget(items, candidate, minSepKm, isMajorHubHint);

    const safeOffset = Math.max(0, Number(offset) || 0);
    const safePageSize = Math.min(Math.max(Number(pageSize) || 24, 6), 60);

    // Estimate viewport span so spatial thinning adapts cleanly from country zoom to world zoom
    const latSpan = bounds ? Math.abs(bounds.north - bounds.south) : 25;
    const lngSpan = bounds ? Math.abs(bounds.east - bounds.west) : 35;
    const maxSpan = Math.max(latSpan, lngSpan);
    const portSpacingKm =
      maxSpan > 80 ? 360 : maxSpan > 30 ? 140 : maxSpan > 18 ? 48 : maxSpan > 11 ? 20 : 12;
    const airSpacingKm =
      maxSpan > 80 ? 380 : maxSpan > 30 ? 160 : maxSpan > 18 ? 65 : maxSpan > 11 ? 28 : 16;

    // 1. If user typed a search query, resolve/search directly via Google Places + Global Indexes
    let searchAnchor = center;
    if (cleanQuery && apiKey && safeOffset === 0) {
      const directResult = await queryGooglePlacesStructures(apiKey, {
        textQuery: cleanQuery,
        pageSize: 8,
      });
      const directPlaces = directResult.places;
      if (directPlaces[0]?.location) {
        viewportCenter = {
          lat: Number(directPlaces[0].location.latitude),
          lng: Number(directPlaces[0].location.longitude),
        };
        searchAnchor = viewportCenter;
      }

      // Include relevant direct place matches if they already are logistics POIs
      for (const p of directPlaces) {
        if (!p?.location) continue;
        const nameLower = String(p.displayName?.text || '').toLowerCase();
        const types: string[] = Array.isArray(p.types) ? p.types : [];
        const isLogisticsPoi =
          types.includes('airport') ||
          types.includes('international_airport') ||
          types.includes('train_station') ||
          types.includes('transit_station') ||
          nameLower.includes('puerto') ||
          nameLower.includes('port') ||
          nameLower.includes('aeropuerto') ||
          nameLower.includes('airport') ||
          nameLower.includes('estación') ||
          nameLower.includes('station') ||
          nameLower.includes('logístic') ||
          nameLower.includes('logistic') ||
          nameLower.includes('terminal') ||
          nameLower.includes('zal');

        if (isLogisticsPoi) {
          const inferred = inferStructureKindFromPlace(
            p,
            kind === 'all' ? 'logistics_terminal' : kind
          );
          if (kind === 'all' || inferred === kind) {
            addToTarget(
              catalogMode ? placesItems : items,
              {
                id: p.id || `gp-${items.length}`,
                name: p.displayName?.text || cleanQuery,
                kind: inferred,
                kindLabel: KIND_LABELS_SERVER[inferred],
                address: p.shortFormattedAddress || p.formattedAddress || '',
                location: {
                  lat: Number(p.location.latitude),
                  lng: Number(p.location.longitude),
                },
                googleMapsUri: p.googleMapsUri,
                source: 'GOOGLE_MAPS',
                connectionsHint: 'Verificado en Google Maps',
              },
              3
            );
          }
        }
      }
    }

    // 2. Query Google Places API (New) around viewport center / searchAnchor (supports nextPageToken!)
    const effectiveCenter =
      searchAnchor ||
      (bounds
        ? {
            lat: (bounds.north + bounds.south) / 2,
            lng: (bounds.west + bounds.east) / 2,
          }
        : { lat: 40.4168, lng: -3.7038 });

    const shouldFetchGooglePlaces =
      Boolean(apiKey && includeGooglePlaces) &&
      (catalogMode
        ? safeOffset === 0 || Object.keys(googlePageTokens || {}).length > 0
        : Boolean(cleanQuery || maxSpan <= 45));

    if (apiKey && shouldFetchGooglePlaces) {
      const placePlans: Array<{
        planKey: string;
        targetKind: StructureKindServer;
        textQuery: string;
        includedType?: string;
        pageSize: number;
      }> = [];

      const areaHint = cleanQuery ? ` ${cleanQuery}` : '';
      if (kind === 'all' || kind === 'port') {
        placePlans.push({
          planKey: 'port',
          targetKind: 'port',
          textQuery: cleanQuery
            ? `puerto marítimo terminal de contenedores${areaHint}`
            : 'puerto marítimo terminal de contenedores',
          pageSize: catalogMode ? 15 : kind === 'port' ? 14 : 7,
        });
      }
      if (kind === 'all' || kind === 'rail_terminal') {
        placePlans.push({
          planKey: 'rail_terminal',
          targetKind: 'rail_terminal',
          textQuery: cleanQuery
            ? `estación de tren terminal ferroviaria mercancías${areaHint}`
            : 'estación de tren terminal ferroviaria',
          pageSize: catalogMode ? 15 : kind === 'rail_terminal' ? 14 : 7,
        });
      }
      if (kind === 'all' || kind === 'airport') {
        placePlans.push({
          planKey: 'airport',
          targetKind: 'airport',
          textQuery: cleanQuery ? `aeropuerto internacional${areaHint}` : 'aeropuerto internacional',
          includedType: 'airport',
          pageSize: catalogMode ? 12 : kind === 'airport' ? 14 : 6,
        });
      }
      if (kind === 'all' || kind === 'logistics_terminal') {
        placePlans.push({
          planKey: 'logistics_terminal',
          targetKind: 'logistics_terminal',
          textQuery: cleanQuery
            ? `centro logístico plataforma logística puerto seco ZAL${areaHint}`
            : 'centro logístico plataforma logística intermodal',
          pageSize: catalogMode ? 18 : kind === 'logistics_terminal' ? 16 : 8,
        });
      }

      const activePlans =
        safeOffset > 0 && catalogMode
          ? placePlans.filter((p) => Boolean(googlePageTokens?.[p.planKey]))
          : placePlans;

      const placesResponses = await Promise.all(
        activePlans.map(async (plan) => {
          const result = await queryGooglePlacesStructures(apiKey, {
            textQuery: plan.textQuery,
            center: catalogMode && !cleanQuery ? undefined : effectiveCenter,
            radiusMeters: 50000,
            includedType: plan.includedType,
            pageSize: plan.pageSize,
            pageToken: safeOffset > 0 ? googlePageTokens?.[plan.planKey] : undefined,
          });
          if (result.nextPageToken) {
            nextGooglePageTokens[plan.planKey] = result.nextPageToken;
          }
          return { plan, list: result.places };
        })
      );

      for (const { plan, list } of placesResponses) {
        for (const p of list) {
          if (!p?.location) continue;
          const loc = {
            lat: Number(p.location.latitude),
            lng: Number(p.location.longitude),
          };
          const inferred = inferStructureKindFromPlace(p, plan.targetKind);
          if (kind !== 'all' && inferred !== kind) continue;
          if (!catalogMode && bounds && !cleanQuery && !isWithinBounds(loc, bounds)) continue;

          const types: string[] = Array.isArray(p.types) ? p.types : [];
          if (types.some((t) => ['lodging', 'restaurant', 'cafe', 'shopping_mall'].includes(t))) {
            continue;
          }

          addToTarget(
            catalogMode ? placesItems : items,
            {
              id: p.id || `gp-${inferred}-${loc.lat.toFixed(4)}`,
              name: p.displayName?.text || KIND_LABELS_SERVER[inferred],
              kind: inferred,
              kindLabel: KIND_LABELS_SERVER[inferred],
              address: p.shortFormattedAddress || p.formattedAddress || '',
              location: loc,
              googleMapsUri: p.googleMapsUri,
              source: 'GOOGLE_MAPS',
              connectionsHint:
                inferred === 'logistics_terminal'
                  ? 'Nodo intermodal de distribución'
                  : 'Punto de interés Google Maps',
            },
            catalogMode ? 3 : maxSpan > 15 ? 18 : 4
          );
        }
      }
    }

    // 3. Catalog Mode (Paginated Explorer for Buscador y Catálogo)
    if (catalogMode) {
      const globalCatalogPool: ServerStructureItem[] = [];
      const qLower = cleanQuery.toLowerCase();

      if (kind === 'all' || kind === 'port') {
        const coastalCache = getCoastalPortsIndex();
        const matchingPorts = coastalCache.ports
          .filter((p) => {
            if (!qLower) return true;
            const matchesText =
              p.name.toLowerCase().includes(qLower) ||
              p.code.toLowerCase().includes(qLower) ||
              p.country.toLowerCase().includes(qLower);
            const nearAnchor = searchAnchor ? haversineKmServer(searchAnchor, p) <= 350 : false;
            return matchesText || nearAnchor;
          })
          .sort((a, b) => {
            if (a.isMajorHub !== b.isMajorHub) return a.isMajorHub ? -1 : 1;
            const aInEu = a.lat >= 35 && a.lat <= 60 && a.lng >= -12 && a.lng <= 25 ? 0 : 1;
            const bInEu = b.lat >= 35 && b.lat <= 60 && b.lng >= -12 && b.lng <= 25 ? 0 : 1;
            return aInEu - bInEu;
          });

        for (const p of matchingPorts) {
          const item = enrichServerStructureItem(
            {
              id: `port-${p.code}`,
              name: `Puerto de ${p.name}`,
              kind: 'port',
              kindLabel: KIND_LABELS_SERVER.port,
              code: p.code,
              city: p.name,
              country: p.country,
              address: `${p.name}${p.country ? `, ${p.country}` : ''}`,
              location: { lat: p.lat, lng: p.lng },
              source: 'GLOBAL_PORT_NETWORK',
              connectionsHint: p.isMajorHub
                ? 'Hub marítimo internacional · Red MARNET'
                : 'Puerto costero comercial',
            },
            p.isMajorHub
          );
          if (matchesServerTeuAndCargo(item, teuTier, cargoFilter)) {
            globalCatalogPool.push(item);
          }
        }
      }

      if (kind === 'all' || kind === 'airport') {
        const airIndex = await getOpenFlightsIndex();
        const matchingAirports = airIndex.airports
          .map((a) => ({
            airport: a,
            degree: airIndex.adj.get(a.iata)?.size ?? 0,
          }))
          .filter((x) => {
            if (x.degree < (qLower ? 1 : 3)) return false;
            if (!qLower) return true;
            const matchesText =
              x.airport.name.toLowerCase().includes(qLower) ||
              x.airport.iata.toLowerCase() === qLower ||
              x.airport.city.toLowerCase().includes(qLower) ||
              x.airport.country.toLowerCase().includes(qLower);
            const nearAnchor = searchAnchor ? haversineKmServer(searchAnchor, x.airport) <= 280 : false;
            return matchesText || nearAnchor;
          })
          .sort((a, b) => {
            const cargoA = AIRPORT_CARGO_KT_BENCHMARKS[a.airport.iata] ?? a.degree * 6;
            const cargoB = AIRPORT_CARGO_KT_BENCHMARKS[b.airport.iata] ?? b.degree * 6;
            if (cargoA !== cargoB) return cargoB - cargoA;
            return b.degree - a.degree;
          });

        for (const { airport, degree } of matchingAirports) {
          const item = enrichServerStructureItem({
            id: `air-${airport.iata}`,
            name: airport.name,
            kind: 'airport',
            kindLabel: KIND_LABELS_SERVER.airport,
            code: airport.iata,
            city: airport.city,
            country: airport.country,
            address: `${airport.city}${airport.country ? `, ${airport.country}` : ''}`,
            location: { lat: airport.lat, lng: airport.lng },
            source: 'GLOBAL_AIR_NETWORK',
            connectionsHint: `${degree} destinos aéreos directos vigentes`,
          });
          if (matchesServerTeuAndCargo(item, teuTier, cargoFilter)) {
            globalCatalogPool.push(item);
          }
        }
      }

      // 3B. Always supplement Catalog with Built-in Rail Terminals & Logistics Platforms (ZAL / Dry Ports)
      if (
        kind === 'all' ||
        kind === 'rail_terminal' ||
        kind === 'logistics_terminal'
      ) {
        const builtInHubs = await getBuiltInRailAndLogisticsStructures();
        for (const h of builtInHubs) {
          if (kind !== 'all' && h.kind !== kind) continue;
          if (qLower) {
            const matchesText = [
              h.name,
              h.code || '',
              h.city || '',
              h.country || '',
              h.connectionsHint || '',
            ]
              .join(' ')
              .toLowerCase()
              .includes(qLower);
            const nearAnchor = searchAnchor
              ? haversineKmServer(searchAnchor, h.location) <= 320
              : false;
            if (!matchesText && !nearAnchor) continue;
          }
          if (matchesServerTeuAndCargo(h, teuTier, cargoFilter)) {
            globalCatalogPool.push(h);
          }
        }
      }

      // Sort ports by benchmark TEU and logistics/rail hubs by tier so global mega-hubs lead page 1
      const tierRank: Record<string, number> = { mega: 3, major: 2, regional: 1 };
      globalCatalogPool.sort((a, b) => {
        if (a.kind === 'port' && b.kind === 'port') {
          const tA = a.annualTeuMillions ?? (a.teuTier === 'major' ? 1.5 : 0);
          const tB = b.annualTeuMillions ?? (b.teuTier === 'major' ? 1.5 : 0);
          if (tA !== tB) return tB - tA;
        }
        if (a.kind === b.kind && (a.kind === 'logistics_terminal' || a.kind === 'rail_terminal')) {
          const rA = tierRank[a.teuTier || 'regional'] ?? 0;
          const rB = tierRank[b.teuTier || 'regional'] ?? 0;
          if (rA !== rB) return rB - rA;
        }
        return 0;
      });

      // Interleave all 4 structure kinds cleanly when kind === 'all' so every page shows ports, rail, air & logistics
      let orderedGlobal = globalCatalogPool;
      if (kind === 'all') {
        const buckets: ServerStructureItem[][] = [
          globalCatalogPool.filter((i) => i.kind === 'port'),
          globalCatalogPool.filter((i) => i.kind === 'rail_terminal'),
          globalCatalogPool.filter((i) => i.kind === 'airport'),
          globalCatalogPool.filter((i) => i.kind === 'logistics_terminal'),
        ].filter((b) => b.length > 0);
        const interleaved: ServerStructureItem[] = [];
        const maxLen = buckets.reduce((m, b) => Math.max(m, b.length), 0);
        for (let i = 0; i < maxLen; i++) {
          for (const b of buckets) {
            if (i < b.length) interleaved.push(b[i]);
          }
        }
        orderedGlobal = interleaved;
      }

      const remainingForGlobal = Math.max(0, safePageSize - placesItems.length);
      const globalSlice = orderedGlobal.slice(safeOffset, safeOffset + remainingForGlobal);
      const combinedPage: ServerStructureItem[] = [];
      for (const pItem of placesItems) addToTarget(combinedPage, pItem, 3);
      for (const gItem of globalSlice) addToTarget(combinedPage, gItem, 3);

      const nextOffset = safeOffset + globalSlice.length;
      const hasMore =
        nextOffset < orderedGlobal.length || Object.keys(nextGooglePageTokens).length > 0;

      if (cleanQuery && !viewportCenter && combinedPage.length > 0) {
        viewportCenter = combinedPage[0].location;
      }

      res.json({
        structures: combinedPage,
        totalCount: orderedGlobal.length + placesItems.length,
        hasMore,
        nextOffset,
        nextGooglePageTokens,
        viewportCenter,
      });
      return;
    }

    // 4. Map Viewport Mode: Enrich with Global Maritime Seaports, Airports, Rail Terminals & Logistics Hubs within bounds
    if (kind === 'all' || kind === 'port') {
      const coastalCache = getCoastalPortsIndex();
      const qLower = cleanQuery.toLowerCase();
      const portCandidates = coastalCache.ports.filter((p) => {
        if (qLower) {
          const matchesText =
            p.name.toLowerCase().includes(qLower) ||
            p.code.toLowerCase().includes(qLower) ||
            p.country.toLowerCase().includes(qLower);
          const nearAnchor = searchAnchor ? haversineKmServer(searchAnchor, p) <= 350 : false;
          return matchesText || nearAnchor;
        }
        return isWithinBounds(p, bounds);
      });

      const limitPorts = kind === 'port' ? 85 : maxSpan <= 20 ? 70 : 26;
      let addedPorts = 0;
      for (const p of portCandidates) {
        if (addedPorts >= limitPorts) break;
        const before = items.length;
        addStructure(
          {
            id: `port-${p.code}`,
            name: `Puerto de ${p.name}`,
            kind: 'port',
            kindLabel: KIND_LABELS_SERVER.port,
            code: p.code,
            city: p.name,
            country: p.country,
            address: `${p.name}${p.country ? `, ${p.country}` : ''}`,
            location: { lat: p.lat, lng: p.lng },
            source: 'GLOBAL_PORT_NETWORK',
            connectionsHint: p.isMajorHub
              ? 'Hub marítimo internacional · Red MARNET'
              : 'Puerto costero comercial',
          },
          cleanQuery ? 12 : portSpacingKm,
          p.isMajorHub
        );
        if (items.length > before) addedPorts++;
      }
    }

    if (kind === 'all' || kind === 'airport') {
      const airIndex = await getOpenFlightsIndex();
      const qLower = cleanQuery.toLowerCase();
      const airportPool = airIndex.airports
        .map((a) => ({
          airport: a,
          degree: airIndex.adj.get(a.iata)?.size ?? 0,
        }))
        .filter((x) => {
          if (x.degree < (cleanQuery ? 2 : maxSpan > 35 ? 18 : 4)) return false;
          if (qLower) {
            const matchesText =
              x.airport.name.toLowerCase().includes(qLower) ||
              x.airport.iata.toLowerCase() === qLower ||
              x.airport.city.toLowerCase().includes(qLower) ||
              x.airport.country.toLowerCase().includes(qLower);
            const nearAnchor = searchAnchor ? haversineKmServer(searchAnchor, x.airport) <= 280 : false;
            return matchesText || nearAnchor;
          }
          return isWithinBounds(x.airport, bounds);
        })
        .sort((a, b) => b.degree - a.degree);

      const limitAir = kind === 'airport' ? 80 : maxSpan <= 20 ? 60 : 26;
      let addedAir = 0;
      for (const { airport, degree } of airportPool) {
        if (addedAir >= limitAir) break;
        const before = items.length;
        addStructure(
          {
            id: `air-${airport.iata}`,
            name: airport.name,
            kind: 'airport',
            kindLabel: KIND_LABELS_SERVER.airport,
            code: airport.iata,
            city: airport.city,
            country: airport.country,
            address: `${airport.city}${airport.country ? `, ${airport.country}` : ''}`,
            location: { lat: airport.lat, lng: airport.lng },
            source: 'GLOBAL_AIR_NETWORK',
            connectionsHint: `${degree} destinos aéreos directos vigentes`,
          },
          cleanQuery ? 15 : airSpacingKm
        );
        if (items.length > before) addedAir++;
      }
    }

    if (kind === 'all' || kind === 'rail_terminal' || kind === 'logistics_terminal') {
      const builtInHubs = await getBuiltInRailAndLogisticsStructures();
      const qLower = cleanQuery.toLowerCase();
      const builtInTierRank: Record<string, number> = { mega: 3, major: 2, regional: 1 };
      const matchingBuiltIn = builtInHubs
        .filter((h) => {
          if (kind !== 'all' && h.kind !== kind) return false;
          if (qLower) {
            const matchesText = [
              h.name,
              h.code || '',
              h.city || '',
              h.country || '',
              h.connectionsHint || '',
            ]
              .join(' ')
              .toLowerCase()
              .includes(qLower);
            const nearAnchor = searchAnchor
              ? haversineKmServer(searchAnchor, h.location) <= 320
              : false;
            return matchesText || nearAnchor;
          }
          return isWithinBounds(h.location, bounds);
        })
        .sort(
          (a, b) =>
            (builtInTierRank[b.teuTier || 'regional'] ?? 0) -
            (builtInTierRank[a.teuTier || 'regional'] ?? 0)
        );

      const railSpacingKm =
        kind === 'logistics_terminal'
          ? maxSpan > 80
            ? 140
            : maxSpan > 30
              ? 60
              : maxSpan > 18
                ? 20
                : maxSpan > 11
                  ? 8
                  : 4
          : maxSpan > 80
            ? 320
            : maxSpan > 30
              ? 110
              : maxSpan > 18
                ? 35
                : maxSpan > 11
                  ? 14
                  : 6;
      const limitBuiltIn = kind === 'all' ? (maxSpan <= 20 ? 140 : 65) : 240;
      let addedBuiltIn = 0;
      for (const h of matchingBuiltIn) {
        if (addedBuiltIn >= limitBuiltIn) break;
        const before = items.length;
        addStructure(h, cleanQuery ? 4 : railSpacingKm);
        if (items.length > before) addedBuiltIn++;
      }
    }

    // Set viewport center from first matching item if query matched global network without Google Places center
    if (cleanQuery && !viewportCenter && items.length > 0) {
      viewportCenter = items[0].location;
    }

    res.json({
      structures: items.slice(0, maxSpan <= 20 ? 320 : 240),
      viewportCenter,
    });
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'STRUCTURES_DISCOVER_ERROR',
        message: err instanceof Error ? err.message : 'Error al descubrir infraestructuras logísticas.',
      },
    });
  }
});

app.post('/api/structures/connections', async (req: Request, res: Response) => {
  try {
    const { structure } = req.body as { structure: ServerStructureItem };
    if (
      !structure ||
      !structure.location ||
      !Number.isFinite(structure.location.lat) ||
      !Number.isFinite(structure.location.lng)
    ) {
      res.status(400).json({ error: { message: 'structure con coordenadas válidas es obligatorio.' } });
      return;
    }

    const originStructureEnriched = enrichServerStructureItem(structure);
    const originLoc = originStructureEnriched.location;
    const connections: Array<{
      id: string;
      mode: 'road' | 'rail' | 'sea' | 'air';
      modeLabel: string;
      toStructure: ServerStructureItem;
      distanceKm: number;
      durationHours: number;
      detail: string;
      passages?: string[];
      airlines?: string[];
      riskAlerts?: ServerRiskAlert[];
      teuTier?: TeuTier;
      vesselTeuBand?: VesselTeuBand;
      vesselTeuLabel?: string;
      capacityEquivalentLabel?: string;
      tradeIntensity?: TradeIntensity;
      tradeVolumeLabel?: string;
      frequencyLabel?: string;
      cargoCapabilities?: CargoCapabilityTag[];
      pathCoordinates: Array<{ lat: number; lng: number }>;
    }> = [];

    const finalizeConnectionsResponse = (
      originItem: ServerStructureItem,
      summary: string
    ) => {
      const enrichedConns = connections.map((c) => {
        const dest = enrichServerStructureItem(c.toStructure);
        const connMeta = inferConnectionTeuAndCargo({
          mode: c.mode,
          distanceKm: c.distanceKm,
          originStructure: originItem,
          destStructure: dest,
          airlinesCount: c.airlines?.length,
        });
        return {
          ...c,
          toStructure: dest,
          teuTier: c.teuTier || connMeta.teuTier,
          vesselTeuBand: c.vesselTeuBand || connMeta.vesselTeuBand,
          vesselTeuLabel: c.vesselTeuLabel || connMeta.vesselTeuLabel,
          capacityEquivalentLabel:
            c.capacityEquivalentLabel || connMeta.capacityEquivalentLabel,
          tradeIntensity: c.tradeIntensity || connMeta.tradeIntensity,
          tradeVolumeLabel: c.tradeVolumeLabel || connMeta.tradeVolumeLabel,
          frequencyLabel: c.frequencyLabel || connMeta.frequencyLabel,
          cargoCapabilities: c.cargoCapabilities || connMeta.cargoCapabilities,
        };
      });
      res.json({
        origin: originItem,
        summary,
        connections: enrichedConns,
      });
    };

    // ------------------------------------------------------------------------
    // CASE 1: AIRPORT -> ALL Active Commercial Airline Connections Worldwide
    // ------------------------------------------------------------------------
    if (structure.kind === 'airport') {
      const airIndex = await getOpenFlightsIndex();
      let originAirport =
        structure.code && airIndex.byIata.get(structure.code)
          ? airIndex.byIata.get(structure.code)!
          : null;

      if (!originAirport || !airIndex.adj.has(originAirport.iata)) {
        const nearest = airIndex.airports
          .map((a) => ({ a, d: haversineKmServer(originLoc, a), deg: airIndex.adj.get(a.iata)?.size ?? 0 }))
          .filter((x) => x.d <= 85 && x.deg > 0)
          .sort((x, y) => x.d - y.d || y.deg - x.deg);
        originAirport = nearest[0]?.a ?? null;
      }

      if (originAirport && airIndex.adj.has(originAirport.iata)) {
        const neighbors = airIndex.adj.get(originAirport.iata)!;
        const rankedDest = Array.from(neighbors.entries())
          .map(([dstIata, airlinesSet]) => {
            const dst = airIndex.byIata.get(dstIata);
            if (!dst) return null;
            if (isAirspaceRestrictedPair(originAirport!, dst)) return null;
            const distKm = haversineKmServer(originAirport!, dst);
            const hubDegree = airIndex.adj.get(dstIata)?.size ?? 0;
            return { dst, airlinesSet, distKm, hubDegree };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .sort((a, b) => b.hubDegree - a.hubDegree || a.distKm - b.distKm);

        for (const { dst, airlinesSet, distKm } of rankedDest) {
          const edgeMeta = airIndex.edgeMeta.get(`${originAirport.iata}->${dst.iata}`);
          const airlines =
            edgeMeta?.carriers?.length
              ? edgeMeta.carriers.slice(0, 6)
              : Array.from(airlinesSet)
                  .slice(0, 6)
                  .map((code) => {
                    const name = airIndex.airlinesByCode.get(code);
                    return name ? `${name} (${code})` : code;
                  });
          const roundedKm =
            edgeMeta?.km && edgeMeta.km > 0 ? edgeMeta.km : Math.round(distKm * 10) / 10;
          const durationHours =
            edgeMeta?.min && edgeMeta.min > 0
              ? Math.round((edgeMeta.min / 60 + 1.5) * 10) / 10
              : Math.round((distKm / 815 + 1.8) * 10) / 10;
          const riskAlerts = evaluateServerConnectionRisks({
            originCountryCode: originAirport.countryCode,
            originCountry: originAirport.country,
            originLocation: originAirport,
            destCountryCode: dst.countryCode,
            destCountry: dst.country,
            destLocation: dst,
            mode: 'air',
          });

          connections.push({
            id: `air-${originAirport.iata}-${dst.iata}`,
            mode: 'air',
            modeLabel: 'Vuelo directo',
            toStructure: {
              id: `air-${dst.iata}`,
              name: dst.name,
              kind: 'airport',
              kindLabel: KIND_LABELS_SERVER.airport,
              code: dst.iata,
              city: dst.city,
              country: dst.country,
              address: `${dst.city}, ${dst.country}`,
              location: { lat: dst.lat, lng: dst.lng },
              source: 'GLOBAL_AIR_NETWORK',
            },
            distanceKm: roundedKm,
            durationHours,
            detail:
              airlines.length > 0
                ? `${originAirport.iata} → ${dst.iata} · ${airlines.slice(0, 3).join(', ')}`
                : `Ruta aérea directa ${originAirport.iata} → ${dst.iata}`,
            airlines,
            riskAlerts: riskAlerts.length > 0 ? riskAlerts : undefined,
            pathCoordinates: interpolateGreatCircleServer(originAirport, dst, 18),
          });
        }
      }

      finalizeConnectionsResponse(
        enrichServerStructureItem({
          ...originStructureEnriched,
          code: originAirport?.iata || originStructureEnriched.code,
        }),
        connections.length > 0
          ? `${connections.length} conexiones aéreas directas vigentes desde ${originAirport?.iata || structure.name}`
          : 'No se encontraron rutas aéreas directas activas para este aeródromo.'
      );
      return;
    }

    // ------------------------------------------------------------------------
    // CASE 2: PORT -> Realistic Hierarchical Liner Network (Hub & Spoke + Cabotage + Tramp)
    // ------------------------------------------------------------------------
    if (structure.kind === 'port') {
      const coastalCache = getCoastalPortsIndex();
      // Tight 16 km snap radius so distinct nearby ports (e.g. Avilés vs Gijón at 21 km) never overwrite each other
      let anchorPort =
        structure.code
          ? coastalCache.ports.find((p) => p.code === structure.code) || null
          : null;
      if (!anchorPort) {
        const nearest = coastalCache.ports
          .map((p) => ({ p, d: haversineKmServer(originLoc, p) }))
          .sort((a, b) => a.d - b.d);
        anchorPort = nearest[0]?.d <= 16 ? nearest[0].p : null;
      }

      const startCoords = anchorPort
        ? { lat: anchorPort.lat, lng: anchorPort.lng }
        : originLoc;

      const originProfile = classifyPortProfile({
        code: anchorPort?.code || structure.code,
        name: structure.name || anchorPort?.name,
        country: anchorPort?.country || structure.country,
        lat: startCoords.lat,
        lng: startCoords.lng,
      });

      let startMarnetNode = anchorPort?.marnetNodeId ?? -1;
      if (startMarnetNode < 0) {
        let bestId = 0;
        let bestDist = Infinity;
        for (let i = 0; i < coastalCache.marnetGraph.nodeLat.length; i++) {
          const d = haversineKmServer(startCoords, {
            lat: coastalCache.marnetGraph.nodeLat[i],
            lng: coastalCache.marnetGraph.nodeLng[i],
          });
          if (d < bestDist) {
            bestDist = d;
            bestId = i;
          }
        }
        startMarnetNode = bestId;
      }

      // If this is an Industrial / Bulk port (like Avilés), show terrestrial drayage links to nearby container terminals FIRST
      if (originProfile.role === 'industrial_bulk') {
        const nearbyContainerPorts = coastalCache.ports
          .filter(
            (p) =>
              (p.profile.role === 'deepsea_hub' || p.profile.role === 'regional_feeder') &&
              haversineKmServer(startCoords, p) >= 12 &&
              haversineKmServer(startCoords, p) <= 380 &&
              !crossesSeaBarrier(startCoords, p, coastalCache.segBuckets)
          )
          .sort((a, b) => haversineKmServer(startCoords, a) - haversineKmServer(startCoords, b))
          .slice(0, 3);

        for (const cp of nearbyContainerPorts) {
          const roadKm = Math.round(haversineKmServer(startCoords, cp) * 1.24 * 10) / 10;
          connections.push({
            id: `port-road-feeder-${cp.code}`,
            mode: 'road',
            modeLabel: 'Enlace Terrestre a Terminal Contenedores',
            toStructure: {
              id: `port-${cp.code}`,
              name: `Puerto de ${cp.name}`,
              kind: 'port',
              kindLabel: KIND_LABELS_SERVER.port,
              code: cp.code,
              city: cp.name,
              country: cp.country,
              address: `${cp.name}, ${cp.country}`,
              location: { lat: cp.lat, lng: cp.lng },
              source: 'GLOBAL_PORT_NETWORK',
            },
            distanceKm: roadKm,
            durationHours: estimateHgvDurationHoursServer(roadKm / 72),
            detail: `Salida real para contenedores desde ${structure.name}: acarreo en camión hacia terminal regular de ${cp.name}`,
            vesselTeuBand: 'truck',
            vesselTeuLabel: 'Camión 1–2 TEU',
            capacityEquivalentLabel: '1–2 TEU/tráiler hacia línea regular',
            tradeIntensity: 'major',
            tradeVolumeLabel: 'Desvío Intermodal Contenedores',
            frequencyLabel: 'Conexión terrestre diaria',
            cargoCapabilities: ['FCL', 'LCL', 'FTL', 'REEFER'],
            pathCoordinates: [startCoords, { lat: cp.lat, lng: cp.lng }],
          });
        }
      }

      const { dist: seaDist, parent: seaParent, edgePass } = runMarnetSingleSourceDijkstra(
        coastalCache.marnetGraph,
        startMarnetNode
      );

      const candidates = coastalCache.ports
        .filter((p) => (!anchorPort || p.code !== anchorPort.code) && haversineKmServer(startCoords, p) >= 35)
        .filter((p) => Number.isFinite(seaDist[p.marnetNodeId]) && seaDist[p.marnetNodeId] >= 35);

      const seaConnectionsBuffer: typeof connections = [];

      for (const destPort of candidates) {
        const seaKm = Math.round(seaDist[destPort.marnetNodeId] * 10) / 10;
        const pairEval = evaluateMaritimePortPair({
          originCode: anchorPort?.code || structure.code,
          originProfile,
          destCode: destPort.code,
          destProfile: destPort.profile,
          seaDistanceKm: seaKm,
          requireRegularContainerLiner: originProfile.role !== 'industrial_bulk',
        });

        if (!pairEval.allowed) continue;

        const { coords: pathCoords, passages } = reconstructMarnetPath(
          coastalCache.marnetGraph,
          seaParent,
          edgePass,
          destPort.marnetNodeId,
          44
        );
        if (pathCoords.length < 2) continue;

        const speedKnots =
          pairEval.serviceKind === 'deepsea_trunk'
            ? 18
            : pairEval.serviceKind === 'tramp_bulk'
              ? 13.5
              : 16;
        const seaHours = seaKm / (speedKnots * 1.852) + (seaKm > 4000 ? 18 : 6);
        const durationHours = Math.round(seaHours * 10) / 10;
        const riskAlerts = evaluateServerConnectionRisks({
          originCountry: anchorPort?.country || structure.country,
          originLocation: startCoords,
          destCountry: destPort.country,
          destLocation: destPort,
          mode: 'sea',
          passages,
          pathCoordinates: pathCoords,
        });

        const isTramp = pairEval.serviceKind === 'tramp_bulk';

        seaConnectionsBuffer.push({
          id: `sea-${anchorPort?.code || 'PORT'}-${destPort.code}`,
          mode: 'sea',
          modeLabel: pairEval.modeLabel,
          toStructure: {
            id: `port-${destPort.code}`,
            name: `Puerto de ${destPort.name}`,
            kind: 'port',
            kindLabel: KIND_LABELS_SERVER.port,
            code: destPort.code,
            city: destPort.name,
            country: destPort.country,
            address: `${destPort.name}, ${destPort.country}`,
            location: { lat: destPort.lat, lng: destPort.lng },
            source: 'GLOBAL_PORT_NETWORK',
          },
          distanceKm: seaKm,
          durationHours,
          detail: isTramp
            ? `Fletamento tramp granelero/siderúrgico bajo demanda (sin línea regular de contenedores)`
            : passages.length > 0
              ? `${pairEval.modeLabel} · Paso: ${passages.join(' · ')}`
              : `${pairEval.modeLabel} (${Math.round(seaKm / 1.852).toLocaleString('es-ES')} mn)`,
          passages,
          riskAlerts: riskAlerts.length > 0 ? riskAlerts : undefined,
          frequencyLabel: pairEval.frequencyLabel,
          tradeVolumeLabel: pairEval.tradeVolumeLabel,
          tradeIntensity:
            pairEval.serviceKind === 'deepsea_trunk'
              ? 'trunk'
              : pairEval.serviceKind === 'feeder_to_hub' || pairEval.serviceKind === 'island_cabotage'
                ? 'major'
                : 'regional',
          capacityEquivalentLabel: isTramp
            ? 'Buque granelero / multipropósito (3.000–25.000 DWT)'
            : undefined,
          vesselTeuLabel: isTramp ? 'Buque Tramp (Granel / Acero)' : undefined,
          cargoCapabilities: isTramp ? ['ADR'] : undefined,
          pathCoordinates: pathCoords,
        });
      }

      seaConnectionsBuffer.sort((a, b) => {
        const codeA = a.toStructure.code || '';
        const codeB = b.toStructure.code || '';
        const teuA = PORT_ANNUAL_TEU_BENCHMARKS[codeA] ?? 0;
        const teuB = PORT_ANNUAL_TEU_BENCHMARKS[codeB] ?? 0;
        const aMega = teuA >= 10 ? 0 : MAJOR_CONTAINER_GATEWAYS.has(codeA) ? 1 : 2;
        const bMega = teuB >= 10 ? 0 : MAJOR_CONTAINER_GATEWAYS.has(codeB) ? 1 : 2;
        if (aMega !== bMega) return aMega - bMega;
        if (aMega === 0 && teuA !== teuB) return teuB - teuA;
        return a.distanceKm - b.distanceKm;
      });

      // Keep industrial tramp list concise (top 18 regional industrial/bulk ports)
      const finalSeaList =
        originProfile.role === 'industrial_bulk'
          ? seaConnectionsBuffer.slice(0, 18)
          : seaConnectionsBuffer;

      connections.push(...finalSeaList);

      const summaryByRole =
        originProfile.role === 'industrial_bulk'
          ? `Puerto industrial/granelero (sin líneas regulares de contenedores): contenedores vía camión a puertos cercanos + ${finalSeaList.length} destinos europeos bajo fletamento tramp`
          : originProfile.role === 'island_cabotage'
            ? `${finalSeaList.length} líneas regulares de cabotaje insular activas con sus puertos cabecera`
            : originProfile.role === 'regional_feeder'
              ? `${finalSeaList.length} servicios regulares Feeder (Hub & Spoke) y Short-Sea Shipping en su fachada marítima`
              : `${finalSeaList.length} líneas oceánicas regulares (alianzas globales, feeders y cabotaje autorizado)`;

      finalizeConnectionsResponse(
        enrichServerStructureItem(
          {
            ...originStructureEnriched,
            code: anchorPort?.code || originStructureEnriched.code,
          },
          originProfile.role === 'deepsea_hub'
        ),
        summaryByRole
      );
      return;
    }

    // ------------------------------------------------------------------------
    // CASE 3: RAIL TERMINAL -> ALL Connected Railway Track Corridors (Single-Source A*/Dijkstra)
    // ------------------------------------------------------------------------
    if (structure.kind === 'rail_terminal') {
      const railIndex = await getRailNetworkIndex();
      const coastalCache = getCoastalPortsIndex();
      const origCandidates = findNearestRailNodes(railIndex, originLoc, 75).filter(
        (n) =>
          !crossesSeaBarrier(
            originLoc,
            { lat: railIndex.nodeLat[n.id], lng: railIndex.nodeLng[n.id] },
            coastalCache.segBuckets
          )
      );
      const origNodes =
        origCandidates.length > 0 ? origCandidates : findNearestRailNodes(railIndex, originLoc, 65);
      const airIndex = await getOpenFlightsIndex();

      if (origNodes.length > 0) {
        const primaryOrig = origNodes[0];

        // Build comprehensive multi-city + seaport rail target pool on the same physical rail component
        interface RailHubTarget {
          id: string;
          name: string;
          kind: StructureKindServer;
          code?: string;
          city: string;
          country: string;
          location: { lat: number; lng: number };
          nodeId: number;
          priority: number;
        }

        const railTargets: RailHubTarget[] = [];
        const addTargetIfUnique = (cand: RailHubTarget) => {
          if (haversineKmServer(originLoc, cand.location) < 35) return;
          if (railTargets.some((t) => haversineKmServer(t.location, cand.location) < 42)) return;
          railTargets.push(cand);
        };

        // 0. Curated intermodal rail freight hubs (Duisburg, Zaragoza, Irún, Basel, Lyon, Chicago, etc.)
        for (const h of CURATED_RAIL_AND_LOGISTICS_HUBS) {
          if (h.kind !== 'rail_terminal' || haversineKmServer(originLoc, h) > 3400) continue;
          const destNodes = findNearestRailNodes(railIndex, h, 55);
          const matchNode = destNodes.find((n) => n.compId === primaryOrig.compId);
          if (!matchNode) continue;
          addTargetIfUnique({
            id: h.id,
            name: h.name,
            kind: 'rail_terminal',
            code: h.code,
            city: h.city,
            country: h.country,
            location: { lat: h.lat, lng: h.lng },
            nodeId: matchNode.id,
            priority: 100,
          });
        }

        // 1. Major commercial cities connected by rail (degree >= 5 catches Zaragoza, Sevilla, Bilbao, Valencia, Lyon, etc.)
        const cityCandidates = airIndex.airports
          .map((a) => ({ airport: a, degree: airIndex.adj.get(a.iata)?.size ?? 0 }))
          .filter((x) => x.degree >= 5 && haversineKmServer(originLoc, x.airport) <= 3400)
          .sort((a, b) => b.degree - a.degree);

        for (const { airport, degree } of cityCandidates) {
          if (!airport.city) continue;
          const destNodes = findNearestRailNodes(railIndex, airport, 60);
          const matchNode = destNodes.find((n) => n.compId === primaryOrig.compId);
          if (!matchNode) continue;
          addTargetIfUnique({
            id: `rail-hub-${airport.city.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            name: `Terminal Ferroviaria ${airport.city}`,
            kind: 'rail_terminal',
            city: airport.city,
            country: airport.country,
            location: { lat: railIndex.nodeLat[matchNode.id], lng: railIndex.nodeLng[matchNode.id] },
            nodeId: matchNode.id,
            priority: degree,
          });
        }

        // 2. Container seaports connected to the same rail network (intermodal rail-port corridors)
        for (const p of coastalCache.ports) {
          if ((!p.isMajorHub && !p.profile.linerCapable) || haversineKmServer(originLoc, p) > 3200) continue;
          const destNodes = findNearestRailNodes(railIndex, p, 55);
          const matchNode = destNodes.find((n) => n.compId === primaryOrig.compId);
          if (!matchNode) continue;
          addTargetIfUnique({
            id: `rail-port-${p.code}`,
            name: `Terminal Ferroviaria Puerto de ${p.name}`,
            kind: 'port',
            code: p.code,
            city: p.name,
            country: p.country,
            location: { lat: railIndex.nodeLat[matchNode.id], lng: railIndex.nodeLng[matchNode.id] },
            nodeId: matchNode.id,
            priority: p.isMajorHub ? 45 : 30,
          });
        }

        // Run single-source Dijkstra ONCE to compute exact track paths to ALL rail targets simultaneously
        const { stamp } = runRailSingleSourceDijkstra(railIndex, primaryOrig.id, 3800);

        for (const target of railTargets) {
          if (railIndex.closedStamp[target.nodeId] !== stamp) continue;
          const rawKm = railIndex.gScore[target.nodeId];
          if (!Number.isFinite(rawKm) || rawKm < 35) continue;

          const rev: number[] = [];
          let cur = target.nodeId;
          let guard = 0;
          while (cur !== -1 && guard++ < 8000) {
            rev.push(cur);
            cur = railIndex.parent[cur];
          }
          if (rev.length < 2) continue;
          rev.reverse();

          const coords = downsampleRailPath(
            rev.map((id) => ({
              lat: railIndex.nodeLat[id],
              lng: railIndex.nodeLng[id],
            })),
            85
          );
          const railKm = Math.round(rawKm * 10) / 10;
          const speedKmh = railKm > 1800 ? 56 : 64;
          const durationHours = Math.round((railKm / speedKmh) * 10) / 10;
          const riskAlerts = evaluateServerConnectionRisks({
            originCountry: structure.country,
            originLocation: originLoc,
            destCountry: target.country,
            destLocation: target.location,
            mode: 'rail',
          });

          connections.push({
            id: `rail-${target.id}-${Math.round(railKm)}`,
            mode: 'rail',
            modeLabel: target.kind === 'port' ? 'Corredor ferroportuario' : 'Corredor ferroviario',
            toStructure: {
              id: target.id,
              name: target.name,
              kind: target.kind,
              kindLabel: KIND_LABELS_SERVER[target.kind],
              code: target.code,
              city: target.city,
              country: target.country,
              address: `${target.city}, ${target.country}`,
              location: target.location,
              source: 'RAIL_NETWORK',
            },
            distanceKm: railKm,
            durationHours,
            detail: `Trazado por red ferroviaria física (${railKm.toLocaleString('es-ES')} km de vía)`,
            riskAlerts: riskAlerts.length > 0 ? riskAlerts : undefined,
            pathCoordinates: coords,
          });
        }
      }

      connections.sort((a, b) => a.distanceKm - b.distanceKm);
      finalizeConnectionsResponse(
        originStructureEnriched,
        connections.length > 0
          ? `${connections.length} corredores ferroviarios conectados por vía continua desde ${structure.name}`
          : 'No se encontraron corredores ferroviarios continuos cercanos en esta red.'
      );
      return;
    }

    // ------------------------------------------------------------------------
    // CASE 4: LOGISTICS TERMINAL / ZAL / DRY PORT -> Complete Multimodal Hub-and-Spoke
    // ------------------------------------------------------------------------
    const apiKey = getMapsApiKey();
    const coastalCache = getCoastalPortsIndex();
    const airIndex = await getOpenFlightsIndex();

    const gatewayTargets: Array<{
      mode: 'road';
      modeLabel: string;
      useGoogleApi: boolean;
      target: ServerStructureItem;
    }> = [];

    // 1. Up to 8 nearest commercial Seaports on the same landmass (allow >= 0.3 km so ZAL Barcelona connects to Port of Barcelona!)
    const nearPorts = coastalCache.ports
      .filter((p) => p.isMajorHub || haversineKmServer(originLoc, p) < 600)
      .map((p) => ({ p, d: haversineKmServer(originLoc, p) }))
      .filter((x) => x.d >= 0.3 && x.d <= 950 && !crossesSeaBarrier(originLoc, x.p, coastalCache.segBuckets))
      .sort((a, b) => a.d - b.d);

    for (const np of nearPorts.slice(0, 8)) {
      gatewayTargets.push({
        mode: 'road',
        modeLabel: 'Enlace Puerto (Camión)',
        useGoogleApi: gatewayTargets.length < 4,
        target: {
          id: `port-${np.p.code}`,
          name: `Puerto de ${np.p.name}`,
          kind: 'port',
          kindLabel: KIND_LABELS_SERVER.port,
          code: np.p.code,
          city: np.p.name,
          country: np.p.country,
          address: `${np.p.name}, ${np.p.country}`,
          location: { lat: np.p.lat, lng: np.p.lng },
          source: 'GLOBAL_PORT_NETWORK',
        },
      });
    }

    // 2. Up to 5 nearest active commercial/cargo Airports (>= 0.3 km so ZAL/Puerto Seco connects to adjacent airport!)
    const nearAir = airIndex.airports
      .map((a) => ({
        a,
        d: haversineKmServer(originLoc, a),
        deg: airIndex.adj.get(a.iata)?.size ?? 0,
      }))
      .filter(
        (x) =>
          x.d >= 0.3 &&
          x.d <= 480 &&
          x.deg >= 10 &&
          !crossesSeaBarrier(originLoc, x.a, coastalCache.segBuckets)
      )
      .sort((x, y) => x.d - y.d);

    const chosenAirports: typeof nearAir = [];
    for (const ap of nearAir) {
      if (chosenAirports.length >= 5) break;
      if (chosenAirports.every((ex) => haversineKmServer(ex.a, ap.a) >= 25)) {
        chosenAirports.push(ap);
      }
    }
    for (const ap of chosenAirports) {
      gatewayTargets.push({
        mode: 'road',
        modeLabel: 'Enlace Aeropuerto (Camión)',
        useGoogleApi: chosenAirports.indexOf(ap) < 2,
        target: {
          id: `air-${ap.a.iata}`,
          name: ap.a.name,
          kind: 'airport',
          kindLabel: KIND_LABELS_SERVER.airport,
          code: ap.a.iata,
          city: ap.a.city,
          country: ap.a.country,
          address: `${ap.a.city}, ${ap.a.country}`,
          location: { lat: ap.a.lat, lng: ap.a.lng },
          source: 'GLOBAL_AIR_NETWORK',
        },
      });
    }

    // 3. Up to 18 major regional/national/cross-border inland distribution hubs on the same landmass
    const regionalHubs = airIndex.airports
      .map((a) => ({
        a,
        d: haversineKmServer(originLoc, a),
        deg: airIndex.adj.get(a.iata)?.size ?? 0,
      }))
      .filter(
        (x) =>
          x.d >= 55 &&
          x.d <= 1400 &&
          x.deg >= 10 &&
          x.a.city &&
          !crossesSeaBarrier(originLoc, x.a, coastalCache.segBuckets)
      )
      .sort((x, y) => x.d - y.d);

    const chosenRegional: typeof regionalHubs = [];
    for (const r of regionalHubs) {
      if (chosenRegional.length >= 18) break;
      if (
        chosenRegional.every((ex) => haversineKmServer(ex.a, r.a) >= 75) &&
        !gatewayTargets.some((g) => haversineKmServer(g.target.location, r.a) < 25)
      ) {
        chosenRegional.push(r);
      }
    }
    chosenRegional.forEach((r, idx) => {
      gatewayTargets.push({
        mode: 'road',
        modeLabel: 'Corredor Carretero',
        useGoogleApi: idx < 5,
        target: {
          id: `hub-city-${r.a.iata}`,
          name: `Nodo Logístico ${r.a.city}`,
          kind: 'logistics_terminal',
          kindLabel: KIND_LABELS_SERVER.logistics_terminal,
          city: r.a.city,
          country: r.a.country,
          address: `${r.a.city}, ${r.a.country}`,
          location: { lat: r.a.lat, lng: r.a.lng },
          source: 'GOOGLE_MAPS',
        },
      });
    });

    // Compute real road polylines via Google Routes API v2 for priority gateways + fast road corridor fallback for extended network
    await Promise.all(
      gatewayTargets.map(async (gw, idx) => {
        if (apiKey && gw.useGoogleApi) {
          try {
            const gRes = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask':
                  'routes.distanceMeters,routes.duration,routes.staticDuration,routes.polyline.encodedPolyline',
                'X-Goog-Maps-Solution-ID': GMP_ATTRIBUTION_ID,
              },
              body: JSON.stringify({
                origin: { location: { latLng: { latitude: originLoc.lat, longitude: originLoc.lng } } },
                destination: {
                  location: {
                    latLng: { latitude: gw.target.location.lat, longitude: gw.target.location.lng },
                  },
                },
                travelMode: 'DRIVE',
                routingPreference: 'TRAFFIC_UNAWARE',
                languageCode: 'es',
                units: 'METRIC',
              }),
            });
            if (gRes.ok) {
              const gJson = (await gRes.json()) as { routes?: any[] };
              const r = gJson.routes?.[0];
              const poly = r?.polyline?.encodedPolyline;
              if (poly) {
                const coords = decodePolylineServer(poly);
                const km = Math.round(((r.distanceMeters || 0) / 1000) * 10) / 10;
                const sec =
                  parseDurationSecondsServer(r.duration) ||
                  parseDurationSecondsServer(r.staticDuration);
                const hrs = Math.round((sec / 3600) * 10) / 10;
                const riskAlerts = evaluateServerConnectionRisks({
                  originCountry: structure.country,
                  originLocation: originLoc,
                  destCountry: gw.target.country,
                  destLocation: gw.target.location,
                  mode: 'road',
                });
                connections.push({
                  id: `log-road-${idx}-${gw.target.id}`,
                  mode: 'road',
                  modeLabel: gw.modeLabel,
                  toStructure: gw.target,
                  distanceKm: km,
                  durationHours: hrs,
                  detail: `Conexión vial verificada hacia ${gw.target.name}`,
                  riskAlerts: riskAlerts.length > 0 ? riskAlerts : undefined,
                  pathCoordinates: downsampleRailPath(coords, 80),
                });
                return;
              }
            }
          } catch {
            // Fall through to corridor link
          }
        }

        const estKm = Math.max(1.5, Math.round(haversineKmServer(originLoc, gw.target.location) * 1.22 * 10) / 10);
        const fallbackAlerts = evaluateServerConnectionRisks({
          originCountry: structure.country,
          originLocation: originLoc,
          destCountry: gw.target.country,
          destLocation: gw.target.location,
          mode: 'road',
        });
        connections.push({
          id: `log-road-${idx}-${gw.target.id}`,
          mode: 'road',
          modeLabel: gw.modeLabel,
          toStructure: gw.target,
          distanceKm: estKm,
          durationHours: estimateHgvDurationHoursServer(estKm / 76),
          detail: `Enlace terrestre hacia ${gw.target.name}`,
          riskAlerts: fallbackAlerts.length > 0 ? fallbackAlerts : undefined,
          pathCoordinates: [originLoc, gw.target.location],
        });
      })
    );

    // 4. Add ALL connected railway corridors from the nearest rail junction (Single-Source Dijkstra)
    try {
      const railIndex = await getRailNetworkIndex();
      const origNodes = findNearestRailNodes(railIndex, originLoc, 75);
      if (origNodes[0]) {
        const primaryOrig = origNodes[0];
        const { stamp } = runRailSingleSourceDijkstra(railIndex, primaryOrig.id, 3000);
        const railHubCands = airIndex.airports
          .map((a) => ({ a, d: haversineKmServer(originLoc, a), deg: airIndex.adj.get(a.iata)?.size ?? 0 }))
          .filter((x) => x.d >= 45 && x.d <= 2500 && x.deg >= 8 && x.a.city)
          .sort((a, b) => a.d - b.d);

        const pickedRail: Array<{ a: AirportRecord; nodeId: number }> = [];
        for (const cand of railHubCands) {
          if (pickedRail.length >= 35) break;
          if (pickedRail.some((ex) => haversineKmServer(ex.a, cand.a) < 55)) continue;
          const destNodes = findNearestRailNodes(railIndex, cand.a, 60);
          const match = destNodes.find((n) => n.compId === primaryOrig.compId);
          if (!match || railIndex.closedStamp[match.id] !== stamp) continue;
          pickedRail.push({ a: cand.a, nodeId: match.id });
        }

        for (const r of pickedRail) {
          const rawKm = railIndex.gScore[r.nodeId];
          if (!Number.isFinite(rawKm) || rawKm < 35) continue;
          const rev: number[] = [];
          let cur = r.nodeId;
          let guard = 0;
          while (cur !== -1 && guard++ < 8000) {
            rev.push(cur);
            cur = railIndex.parent[cur];
          }
          if (rev.length < 2) continue;
          rev.reverse();

          const railKm = Math.round(rawKm * 10) / 10;
          const railLoc = { lat: railIndex.nodeLat[r.nodeId], lng: railIndex.nodeLng[r.nodeId] };
          const railAlerts = evaluateServerConnectionRisks({
            originCountry: structure.country,
            originLocation: originLoc,
            destCountry: r.a.country,
            destLocation: railLoc,
            mode: 'rail',
          });
          connections.push({
            id: `log-rail-${r.a.iata}`,
            mode: 'rail',
            modeLabel: 'Enlace Ferroviario',
            toStructure: {
              id: `rail-hub-${r.a.iata}`,
              name: `Terminal Ferroviaria ${r.a.city}`,
              kind: 'rail_terminal',
              kindLabel: KIND_LABELS_SERVER.rail_terminal,
              city: r.a.city,
              country: r.a.country,
              address: `${r.a.city}, ${r.a.country}`,
              location: railLoc,
              source: 'RAIL_NETWORK',
            },
            distanceKm: railKm,
            durationHours: Math.round((railKm / 62 + (railKm > 1200 ? 6 : 2.5)) * 10) / 10,
            detail: `Corredor ferroviario intermodal hacia ${r.a.city}`,
            riskAlerts: railAlerts.length > 0 ? railAlerts : undefined,
            pathCoordinates: downsampleRailPath(
              rev.map((id) => ({
                lat: railIndex.nodeLat[id],
                lng: railIndex.nodeLng[id],
              })),
              75
            ),
          });
        }
      }
    } catch {
      // Optional rail enrichment
    }

    connections.sort((a, b) => a.distanceKm - b.distanceKm);
    finalizeConnectionsResponse(
      originStructureEnriched,
      `${connections.length} enlaces multimodales hacia puertos, aeropuertos, carretera y ferrocarril`
    );
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'STRUCTURES_CONNECTIONS_ERROR',
        message: err instanceof Error ? err.message : 'Error al calcular conexiones desde la estructura.',
      },
    });
  }
});

// ============================================================================
// ON-DEMAND LOW-COST AI ROUTE NEWS & SANCTIONS VERIFIER (Gemini Flash + Search Grounding)
// ============================================================================
interface CachedNewsCheck {
  expiresAt: number;
  payload: {
    status: 'NORMAL' | 'PRECAUCION' | 'RESTRINGIDA' | 'CERRADA';
    headline: string;
    summary: string;
    bullets: string[];
    sources: Array<{ title: string; uri: string }>;
    checkedAt: string;
  };
}
const aiNewsCache = new Map<string, CachedNewsCheck>();

app.post('/api/ai/route-news-check', async (req: Request, res: Response) => {
  try {
    const { originLabel, destinationLabel, mode = 'multimodal', waypoints = [] } = req.body as {
      originLabel: string;
      destinationLabel: string;
      mode?: string;
      waypoints?: string[];
    };

    if (!originLabel || !destinationLabel) {
      res.status(400).json({ error: { message: 'originLabel y destinationLabel son obligatorios.' } });
      return;
    }

    const cacheKey = `${originLabel.trim().toLowerCase()}|${destinationLabel
      .trim()
      .toLowerCase()}|${mode}|${waypoints.join(',').toLowerCase()}`;
    const cached = aiNewsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ ...cached.payload, cached: true });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: {
          status: 'MISSING_GEMINI_API_KEY',
          message:
            'Configura GEMINI_API_KEY en Settings > Secrets para consultar noticias e incidencias en vivo con IA.',
        },
      });
      return;
    }

    const modeSpanish: Record<string, string> = {
      road: 'transporte por carretera / camiones',
      rail: 'transporte ferroviario de mercancías',
      sea: 'transporte marítimo y canales oceánicos',
      air: 'transporte aéreo y espacio aéreo',
      multimodal: 'corredor multimodal internacional',
    };

    const wpText = waypoints.length > 0 ? ` pasando por (${waypoints.slice(0, 4).join(', ')})` : '';
    const prompt = `Analiza con búsqueda web actual si existen sanciones internacionales, cierres de espacio aéreo, conflictos armados, bloqueos de puertos/canales o huelgas recientes que afecten hoy al corredor de ${
      modeSpanish[mode] || 'transporte de mercancías'
    } entre "${originLabel}" y "${destinationLabel}"${wpText}.

Responde ÚNICAMENTE con un objeto JSON válido (sin markdown alrededor) con este formato exacto:
{
  "status": "NORMAL" | "PRECAUCION" | "RESTRINGIDA" | "CERRADA",
  "headline": "Titular corto de 1 frase en español",
  "summary": "Resumen claro y operativo en 2 frases máximo para alumnos de logística.",
  "bullets": ["Punto clave 1", "Punto clave 2", "Punto clave 3"]
}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text || '').trim();
    const cleanedJson = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    let parsed: {
      status?: string;
      headline?: string;
      summary?: string;
      bullets?: string[];
    } = {};

    try {
      const firstBrace = cleanedJson.indexOf('{');
      const lastBrace = cleanedJson.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        parsed = JSON.parse(cleanedJson.slice(firstBrace, lastBrace + 1));
      }
    } catch {
      parsed = {
        status: 'PRECAUCION',
        headline: 'Verificación de incidencias en el corredor',
        summary: rawText.slice(0, 320) || 'No se pudo estructurar el análisis.',
        bullets: [],
      };
    }

    const validStatuses = ['NORMAL', 'PRECAUCION', 'RESTRINGIDA', 'CERRADA'] as const;
    const status = validStatuses.includes(parsed.status as (typeof validStatuses)[number])
      ? (parsed.status as (typeof validStatuses)[number])
      : 'PRECAUCION';

    const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const seenUris = new Set<string>();
    const sources: Array<{ title: string; uri: string }> = [];
    for (const chunk of groundingChunks as Array<{ web?: { uri?: string; title?: string } }>) {
      const uri = chunk?.web?.uri;
      if (uri && !seenUris.has(uri)) {
        seenUris.add(uri);
        sources.push({
          title: chunk.web?.title || uri,
          uri,
        });
      }
      if (sources.length >= 4) break;
    }

    const payload = {
      status,
      headline: parsed.headline || 'Estado operativo del corredor',
      summary: parsed.summary || 'Consulta completada mediante búsqueda web actual.',
      bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 4) : [],
      sources,
      checkedAt: new Date().toISOString(),
    };

    aiNewsCache.set(cacheKey, {
      expiresAt: Date.now() + 6 * 3600 * 1000,
      payload,
    });

    res.json({ ...payload, cached: false });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const isQuota =
      rawMsg.includes('429') ||
      rawMsg.includes('RESOURCE_EXHAUSTED') ||
      rawMsg.toLowerCase().includes('quota');
    const isAuth =
      rawMsg.includes('401') ||
      rawMsg.includes('403') ||
      rawMsg.includes('API_KEY_INVALID');

    res.status(isQuota ? 429 : isAuth ? 503 : 500).json({
      error: {
        status: isQuota ? 'AI_QUOTA_EXCEEDED' : 'AI_NEWS_CHECK_ERROR',
        message: isQuota
          ? 'Cuota temporal de la API de IA alcanzada en este proyecto. Las alertas geopolíticas automáticas siguen activas; inténtalo de nuevo en unos minutos.'
          : isAuth
          ? 'La clave de Gemini API no es válida o no tiene permisos activos.'
          : 'No se pudo consultar el verificador de noticias actuales.',
      },
    });
  }
});

// ============================================================================
// DIDACTIC GLOBAL CORRIDORS & STRATEGIC CHOKEPOINTS (/api/corridors/major)
// Zero external API quota: uses MARNET, Natural Earth Rail, Great-Circle Air & Continental Highways
// ============================================================================
let cachedMajorCorridorsPayload: {
  chokepoints: MajorChokepoint[];
  corridors: MajorTradeCorridor[];
} | null = null;

function interpolateGreatCircleCorridor(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  steps = 44
): Array<{ lat: number; lng: number }> {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lon1 = toRad(a.lng);
  const lat2 = toRad(b.lat);
  const lon2 = toRad(b.lng);
  const d =
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin((lat2 - lat1) / 2) ** 2 +
            Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
        )
      )
    );
  if (d < 1e-6) return [a, b];
  const pts: Array<{ lat: number; lng: number }> = [];
  let prevLng = a.lng;
  let lngOffset = 0;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const rawLng = toDeg(Math.atan2(y, x));
    const diff = rawLng - prevLng;
    if (diff > 180) lngOffset -= 360;
    else if (diff < -180) lngOffset += 360;
    prevLng = rawLng;
    pts.push({
      lat: Math.round(lat * 10000) / 10000,
      lng: Math.round((rawLng + lngOffset) * 10000) / 10000,
    });
  }
  return pts;
}

function interpolateCatmullChain(
  waypoints: Array<{ lat: number; lng: number }>,
  subdivisionsPerSeg = 12
): Array<{ lat: number; lng: number }> {
  if (waypoints.length <= 2) return waypoints;
  const out: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const p0 = waypoints[Math.max(0, i - 1)];
    const p1 = waypoints[i];
    const p2 = waypoints[i + 1];
    const p3 = waypoints[Math.min(waypoints.length - 1, i + 2)];
    for (let s = 0; s < subdivisionsPerSeg; s++) {
      const t = s / subdivisionsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const lat =
        0.5 *
        (2 * p1.lat +
          (-p0.lat + p2.lat) * t +
          (2 * p0.lat - 5 * p1.lat + 4 * p2.lat - p3.lat) * t2 +
          (-p0.lat + 3 * p1.lat - 3 * p2.lat + p3.lat) * t3);
      const lng =
        0.5 *
        (2 * p1.lng +
          (-p0.lng + p2.lng) * t +
          (2 * p0.lng - 5 * p1.lng + 4 * p2.lng - p3.lng) * t2 +
          (-p0.lng + 3 * p1.lng - 3 * p2.lng + p3.lng) * t3);
      out.push({
        lat: Math.round(lat * 10000) / 10000,
        lng: Math.round(lng * 10000) / 10000,
      });
    }
  }
  out.push(waypoints[waypoints.length - 1]);
  return out;
}

function computeSeaMultiLegServer(
  legs: Array<[{ lat: number; lng: number }, { lat: number; lng: number }]>
): { pathCoordinates: Array<{ lat: number; lng: number }>; distanceKm: number } {
  const combined: Array<{ lat: number; lng: number }> = [];
  let totalKm = 0;
  let offset = 0;

  for (const [fromPt, toPt] of legs) {
    try {
      const feat = seaRoute([fromPt.lng, fromPt.lat], [toPt.lng, toPt.lat], {
        units: 'kilometers',
        speedKnots: 17,
        returnPassages: true,
        antimeridian: 'unwrap',
        maxSnapDistanceKm: 250,
      });
      totalKm += Number(feat.properties.length || 0);
      const rawCoords = feat.geometry?.coordinates || [];
      for (let i = 0; i < rawCoords.length; i++) {
        const [rawLng, lat] = rawCoords[i];
        if (combined.length > 0) {
          const prevLng = combined[combined.length - 1].lng;
          const adjLng = rawLng + offset;
          if (adjLng - prevLng > 180) offset -= 360;
          else if (adjLng - prevLng < -180) offset += 360;
        }
        if (i === 0 && combined.length > 0) continue;
        combined.push({ lat, lng: rawLng + offset });
      }
    } catch {
      const fallback = interpolateGreatCircleCorridor(fromPt, toPt, 32);
      totalKm += haversineKmServer(fromPt, toPt) * 1.15;
      combined.push(...(combined.length > 0 ? fallback.slice(1) : fallback));
    }
  }

  return {
    pathCoordinates: downsampleRailPath(combined, 260),
    distanceKm: Math.round(totalKm),
  };
}

app.get('/api/corridors/major', async (_req: Request, res: Response) => {
  try {
    if (cachedMajorCorridorsPayload) {
      res.json(cachedMajorCorridorsPayload);
      return;
    }

    const chokepoints: MajorChokepoint[] = [
      {
        id: 'chk-hormuz',
        name: 'Estrecho de Ormuz',
        kind: 'strait',
        kindLabel: 'Estrecho Estratégico',
        region: 'Golfo Pérsico (Irán / Omán)',
        location: { lat: 26.566, lng: 56.25 },
        recommendedZoom: 7,
        globalShareLabel: '~20% del petróleo y GNL mundial',
        dailyTrafficLabel: '~20–21 M barriles/día · ~80–100 buques/día',
        maxVesselOrGaugeLabel: 'Canal profundo apto para superpetroleros VLCC/ULCC y ULCV',
        riskLevel: 'high',
        riskLabel: 'Riesgo geopolítico alto',
        summary:
          'Única salida marítima del Golfo Pérsico (Dubái/Jebel Ali, Arabia Saudí, Kuwait, Catar e Irak) hacia el océano Índico. En su punto más angosto mide 33 km, con canales de navegación de apenas 3 km por sentido.',
        disruptionImpact:
          'Un bloqueo paralizaría ~1/5 del suministro energético global y aislaría el mega-hub de contenedores de Jebel Ali (AEJEA), disparando fletes y seguros de guerra.',
        relatedCorridorIds: ['sea-persian-gulf-hormuz'],
      },
      {
        id: 'chk-suez',
        name: 'Canal de Suez',
        kind: 'canal',
        kindLabel: 'Canal Interoceánico',
        region: 'Egipto (Mar Rojo ↔ Mediterráneo)',
        location: { lat: 30.585, lng: 32.345 },
        recommendedZoom: 8,
        globalShareLabel: '~12–15% del comercio mundial · ~30% contenedores',
        dailyTrafficLabel: '~50–70 buques/día en condiciones normales',
        maxVesselOrGaugeLabel: 'Suezmax / ULCV 24.000 TEU (calado máx. ~20,1 m, sin esclusas)',
        riskLevel: 'high',
        riskLabel: 'Afectado por crisis Mar Rojo',
        summary:
          'Vía artificial a nivel del mar de 193 km entre Port Said y Suez. Es el atajo histórico entre Asia y Europa, evitando bordear todo el continente africano.',
        disruptionImpact:
          'El bloqueo del Ever Given (2021) o los desvíos actuales por seguridad en el Mar Rojo obligan a rodear el Cabo de Buena Esperanza (+6.500 km y +10 a 14 días de tránsito).',
        relatedCorridorIds: ['sea-asia-eu-suez', 'sea-asia-eu-cape'],
      },
      {
        id: 'chk-babelmandeb',
        name: 'Estrecho de Bab el-Mandeb',
        kind: 'strait',
        kindLabel: 'Estrecho Estratégico',
        region: 'Cuerno de África / Península Arábiga (Yemen / Yibuti)',
        location: { lat: 12.585, lng: 43.33 },
        recommendedZoom: 7,
        globalShareLabel: '~12% del comercio marítimo global',
        dailyTrafficLabel: 'Puerta sur obligatoria hacia el Canal de Suez',
        maxVesselOrGaugeLabel: '29 km de anchura · Paso aguas profundas ULCV',
        riskLevel: 'high',
        riskLabel: 'Zona de conflicto marítimo',
        summary:
          'Conecta el Golfo de Adén (océano Índico) con el Mar Rojo. Sin cruzar Bab el-Mandeb es imposible utilizar el Canal de Suez en rutas Asia–Europa.',
        disruptionImpact:
          'Los ataques a buques mercantes han reducido más de un 50% el tránsito de portacontenedores, desviando las flotas hacia Sudáfrica y encareciendo las pólizas P&I.',
        relatedCorridorIds: ['sea-asia-eu-suez', 'sea-asia-eu-cape'],
      },
      {
        id: 'chk-panama',
        name: 'Canal de Panamá',
        kind: 'canal',
        kindLabel: 'Canal de Esclusas',
        region: 'Panamá (Pacífico ↔ Atlántico/Caribe)',
        location: { lat: 9.08, lng: -79.68 },
        recommendedZoom: 9,
        globalShareLabel: '~5–6% del comercio marítimo mundial (~40% tráfico contenedores EE. UU.)',
        dailyTrafficLabel: '~32–38 tránsitos diarios regulados por cupos (slots)',
        maxVesselOrGaugeLabel: 'Neo-Panamax (~14.000–15.000 TEU · manga máx. 51,25 m)',
        riskLevel: 'medium',
        riskLabel: 'Sensibilidad climática / cupos',
        summary:
          'Canal de 82 km que eleva los buques 26 m sobre el nivel del mar mediante esclusas (Panamax y Cocolí/Agua Clara) alimentadas por agua dulce del Lago Gatún.',
        disruptionImpact:
          'Las sequías severas reducen el calado permitido y el número de cupos diarios, obligando a descargar peso, pagar subastas récord o desviar carga al ferrocarril de Los Ángeles–Chicago.',
        relatedCorridorIds: ['sea-panama-eastcoast', 'rail-us-landbridge'],
      },
      {
        id: 'chk-malacca',
        name: 'Estrecho de Malaca',
        kind: 'strait',
        kindLabel: 'Estrecho Principal Asiático',
        region: 'Sudeste Asiático (Malasia / Indonesia / Singapur)',
        location: { lat: 2.5, lng: 101.8 },
        recommendedZoom: 6,
        globalShareLabel: '~25–30% del comercio marítimo mundial',
        dailyTrafficLabel: '>90.000 buques/año (~250 buques/día)',
        maxVesselOrGaugeLabel: 'Malaccamax (calado máx. ~20–21 m · canal mín. 2,8 km en Phillips)',
        riskLevel: 'medium',
        riskLabel: 'Saturación y cuello de botella',
        summary:
          'Corredor de 800 km que enlaza China, Japón y Corea del Sur con la India, el Golfo Pérsico y Europa, culminando en el mega-puerto de transbordo de Singapur (SGSIN).',
        disruptionImpact:
          'Una interrupción forzaría desvíos por los estrechos indonesios de Sunda o Lombok (+1.800 a 3.000 km), colapsando las escalas feeder del Sudeste Asiático.',
        relatedCorridorIds: ['sea-asia-eu-suez', 'sea-asia-eu-cape', 'sea-persian-gulf-hormuz'],
      },
      {
        id: 'chk-gibraltar',
        name: 'Estrecho de Gibraltar',
        kind: 'strait',
        kindLabel: 'Estrecho Intercontinental',
        region: 'España / Marruecos / Reino Unido (Gibraltar)',
        location: { lat: 35.96, lng: -5.5 },
        recommendedZoom: 8,
        globalShareLabel: '~10% del tráfico marítimo mundial',
        dailyTrafficLabel: '>100.000 buques/año (~300 buques/día)',
        maxVesselOrGaugeLabel: '14,4 km de ancho · Sin límite de calado para buques ULCV',
        riskLevel: 'nominal',
        riskLabel: 'Operación nominal alta densidad',
        summary:
          'Conecta el océano Atlántico con el mar Mediterráneo. Alberga en sus dos orillas dos de los mayores hubs de transbordo de contenedores del mundo: Algeciras (ESALG) y Tánger Med (MAPTM).',
        disruptionImpact:
          'Nodo insustituible para el comercio mediterráneo y para el re-encaminamiento de buques que hoy bordean África desde Asia hacia puertos españoles, franceses e italianos.',
        relatedCorridorIds: ['sea-asia-eu-suez', 'sea-blacksea-med'],
      },
      {
        id: 'chk-bosphorus',
        name: 'Estrechos Turcos (Bósforo y Dardanelos)',
        kind: 'strait',
        kindLabel: 'Paso Regulado (Montreux)',
        region: 'Turquía (Mar Negro ↔ Mediterráneo)',
        location: { lat: 41.12, lng: 29.075 },
        recommendedZoom: 9,
        globalShareLabel: '100% del acceso marítimo al Mar Negro (~3 M barriles/día + grano)',
        dailyTrafficLabel: '~110–130 buques/día por el centro de Estambul',
        maxVesselOrGaugeLabel: '700 m de anchura mínima · Eslora restringida (~300 m) y práctico',
        riskLevel: 'high',
        riskLabel: 'Riesgo Mar Negro / Congestión',
        summary:
          'Paso sinuoso de 31 km que divide Europa y Asia en Estambul, complementado bajo el agua por el túnel ferroviario Marmaray para trenes de mercancías.',
        disruptionImpact:
          'Vital para las exportaciones mundiales de cereales, fertilizantes y acero de Rumanía, Bulgaria y Ucrania; sujeto a nieblas invernales, minas a la deriva y controles de seguro.',
        relatedCorridorIds: ['sea-blacksea-med'],
      },
      {
        id: 'chk-goodhope',
        name: 'Cabo de Buena Esperanza',
        kind: 'cape',
        kindLabel: 'Paso Oceánico Alternativo',
        region: 'Sudáfrica (Atlántico Sur ↔ Índico)',
        location: { lat: -34.356, lng: 18.474 },
        recommendedZoom: 6,
        globalShareLabel: 'Principal válvula de escape global ante cierres de Suez',
        dailyTrafficLabel: 'Tráfico multiplicado ×2,5 desde la crisis del Mar Rojo',
        maxVesselOrGaugeLabel: 'Aguas abiertas sin restricción de manga ni calado',
        riskLevel: 'medium',
        riskLabel: 'Meteorología severa y escasez de búnker',
        summary:
          'Ruta oceánica meridional alrededor de África. Aunque carece de peajes de canal y límites de tamaño, alarga la navegación Asia–Norte de Europa en ~3.500 millas náuticas (~6.500 km).',
        disruptionImpact:
          'Absorbe entre un 6% y 9% extra de la capacidad mundial de flota de portacontenedores por el mayor tiempo de rotación (+10–14 días) y mayor consumo de combustible y CO₂.',
        relatedCorridorIds: ['sea-asia-eu-cape'],
      },
      {
        id: 'chk-malaszewicze',
        name: 'Frontera Ferroviaria Małaszewicze / Brest',
        kind: 'rail_border',
        kindLabel: 'Cambio de Ancho Ferroviario',
        region: 'Frontera Polonia (UE) ↔ Bielorrusia',
        location: { lat: 52.028, lng: 23.527 },
        recommendedZoom: 8,
        globalShareLabel: '>80% del tráfico ferroviario terrestre China–Unión Europea',
        dailyTrafficLabel: '~15–25 trenes bloque/día (~90 TEU por tren)',
        maxVesselOrGaugeLabel: 'Ruptura de ancho UIC (1435 mm) ↔ Euroasiático (1520 mm)',
        riskLevel: 'high',
        riskLabel: 'Sanciones UE y controles aduaneros',
        summary:
          'Complejo de terminales equipadas con grúas pórtico donde los contenedores procedentes de China y Kazajistán en vagones de ancho ancho (1520 mm) se transbordan a vagones europeos (1435 mm).',
        disruptionImpact:
          'Sanciones a mercancías en tránsito, cierres fronterizos parciales o saturación de vías pueden añadir de 3 a 8 días de espera o desviar cargas hacia el Corredor Medio (Mar Caspio/Turquía).',
        relatedCorridorIds: ['rail-new-silk-road'],
      },
      {
        id: 'chk-laredo',
        name: 'Paso Fronterizo Laredo / Nuevo Laredo',
        kind: 'land_border',
        kindLabel: 'Frontera Terrestre HGV',
        region: 'Texas (EE. UU.) ↔ Tamaulipas (México)',
        location: { lat: 27.506, lng: -99.507 },
        recommendedZoom: 9,
        globalShareLabel: '#1 puerto terrestre del comercio T-MEC (>300.000 M USD/año)',
        dailyTrafficLabel: '~15.000–17.000 camiones pesados/día (World Trade Bridge)',
        maxVesselOrGaugeLabel: 'Tráiler 53 pies · Operación de transfer / drayage fronterizo',
        riskLevel: 'nominal',
        riskLabel: 'Inspecciones aduaneras CBP/ANAM',
        summary:
          'Eje neurálgico del nearshoring industrial norteamericano. Conecta las plantas automotrices y electrónicas de Monterrey/Bajío con la autopista interestatal I-35 hacia Dallas, Detroit y Chicago.',
        disruptionImpact:
          'Inspecciones exhaustivas en frontera detienen en horas las líneas de montaje just-in-time de automoción en EE. UU. y México.',
        relatedCorridorIds: ['road-usmca-nafta'],
      },
      {
        id: 'chk-dover',
        name: 'Estrecho de Dover / Paso de Calais',
        kind: 'strait',
        kindLabel: 'Estrecho Europeo / Eurotúnel',
        region: 'Reino Unido ↔ Francia (Canal de la Mancha)',
        location: { lat: 51.05, lng: 1.45 },
        recommendedZoom: 8,
        globalShareLabel: 'Mayor densidad marítima de Europa (>400 buques/día)',
        dailyTrafficLabel: '~400 buques + ~4.500 camiones/día vía ferry/Eurotunnel',
        maxVesselOrGaugeLabel: 'Separación de tráfico estricta + túnel ferroviario 50,5 km',
        riskLevel: 'nominal',
        riskLabel: 'Controles pos-Brexit / Alta densidad',
        summary:
          'Conecta el Mar del Norte (Róterdam/Amberes/Hamburgo) con el Atlántico y alberga el enlace ferroviario-lanzadera Eurotunnel entre Calais y Folkestone.',
        disruptionImpact:
          'Retrasos aduaneros en Dover/Calais o temporales atlánticos generan colas kilométricas de camiones en la autopista M20 y A16.',
        relatedCorridorIds: ['sea-transatlantic-north'],
      },
      {
        id: 'chk-irun',
        name: 'Paso Ferroviario Irún / Hendaya',
        kind: 'rail_border',
        kindLabel: 'Cambio de Ancho Ferroviario',
        region: 'Frontera España ↔ Francia (Corredor Atlántico)',
        location: { lat: 43.342, lng: -1.789 },
        recommendedZoom: 9,
        globalShareLabel: 'Puerta atlántica de la Península Ibérica hacia Europa',
        dailyTrafficLabel: 'Decenas de trenes intermodales y miles de HGV en Biriatou/AP-8',
        maxVesselOrGaugeLabel: 'Ruptura de ancho Ibérico (1668 mm) ↔ Estándar UIC (1435 mm)',
        riskLevel: 'medium',
        riskLabel: 'Cuello técnico ancho ibérico',
        summary:
          'Principal frontera atlántica ferroviaria y carretera entre España y Francia. En ferrocarril exige transbordo de contenedores o intercambio de ejes por diferencia de ancho de vía.',
        disruptionImpact:
          'Hasta que culmine el tercer carril de alta capacidad y la autopista ferroviaria, añade demoras operativas y desvía gran parte de la mercancía hacia camiones por Biriatou.',
        relatedCorridorIds: ['rail-eu-atlantic', 'road-eu-atlantic-hgv'],
      },
      {
        id: 'chk-libertadores',
        name: 'Paso Internacional Los Libertadores (Andes)',
        kind: 'land_border',
        kindLabel: 'Paso Cordillerano / Aduana',
        region: 'Argentina (Mendoza) ↔ Chile (Los Andes)',
        location: { lat: -32.826, lng: -70.082 },
        recommendedZoom: 8,
        globalShareLabel: '#1 corredor terrestre bioceánico Atlántico ↔ Pacífico del Cono Sur',
        dailyTrafficLabel: '~1.200–1.500 camiones pesados/día en temporada',
        maxVesselOrGaugeLabel: 'Túnel Cristo Redentor a 3.200 m de altitud · Pendientes andinas',
        riskLevel: 'medium',
        riskLabel: 'Cierres invernales por nieve',
        summary:
          'Atraviesa la Cordillera de los Andes a 3.200 m s. n. m., conectando Brasil, Uruguay y Argentina con los puertos chilenos de Valparaíso y San Antonio en el Pacífico.',
        disruptionImpact:
          'Los temporales invernales de nieve cierran el túnel días enteros, dejando cientos de camiones frigoríficos detenidos en Uspallata y Los Andes.',
        relatedCorridorIds: ['road-latam-mercosur-andes'],
      },
    ];

    // Precompute real geometries
    const seaSuez = computeSeaMultiLegServer([
      [
        { lat: 31.23, lng: 121.47 }, // Shanghai
        { lat: 1.264, lng: 103.84 }, // Singapore
      ],
      [
        { lat: 1.264, lng: 103.84 },
        { lat: 51.948, lng: 4.143 }, // Rotterdam
      ],
    ]);

    const seaCape = computeSeaMultiLegServer([
      [
        { lat: 31.23, lng: 121.47 }, // Shanghai
        { lat: -29.87, lng: 31.05 }, // Durban
      ],
      [
        { lat: -29.87, lng: 31.05 },
        { lat: -34.9, lng: 18.0 }, // Off Cape of Good Hope
      ],
      [
        { lat: -34.9, lng: 18.0 },
        { lat: 51.948, lng: 4.143 }, // Rotterdam
      ],
    ]);

    const seaHormuz = computeSeaMultiLegServer([
      [
        { lat: 25.011, lng: 55.061 }, // Jebel Ali (inside Persian Gulf -> crosses Hormuz!)
        { lat: 1.264, lng: 103.84 }, // Singapore (Malacca)
      ],
      [
        { lat: 1.264, lng: 103.84 },
        { lat: 35.443, lng: 139.638 }, // Yokohama
      ],
    ]);

    const seaTranspacific = computeSeaMultiLegServer([
      [
        { lat: 31.23, lng: 121.47 }, // Shanghai
        { lat: 33.74, lng: -118.27 }, // Los Angeles
      ],
    ]);

    const seaPanama = computeSeaMultiLegServer([
      [
        { lat: 29.868, lng: 121.544 }, // Ningbo
        { lat: 8.95, lng: -79.56 }, // Balboa (Panama Pacific)
      ],
      [
        { lat: 8.95, lng: -79.56 },
        { lat: 40.668, lng: -74.145 }, // New York / Newark
      ],
    ]);

    const seaBlackSea = computeSeaMultiLegServer([
      [
        { lat: 44.159, lng: 28.653 }, // Constanta (Black Sea -> crosses Bosphorus!)
        { lat: 39.444, lng: -0.318 }, // Valencia
      ],
    ]);

    const seaTransatlanticNorth = computeSeaMultiLegServer([
      [
        { lat: 51.948, lng: 4.143 }, // Rotterdam
        { lat: 40.668, lng: -74.145 }, // New York / Newark
      ],
    ]);

    const seaEuLatamEast = computeSeaMultiLegServer([
      [
        { lat: 39.444, lng: -0.318 }, // Valencia
        { lat: -23.961, lng: -46.328 }, // Santos (Brasil)
      ],
      [
        { lat: -23.961, lng: -46.328 },
        { lat: -34.585, lng: -58.371 }, // Buenos Aires
      ],
    ]);

    const seaLatamAsiaPacific = computeSeaMultiLegServer([
      [
        { lat: -12.055, lng: -77.141 }, // Callao (Perú)
        { lat: 31.23, lng: 121.47 }, // Shanghái
      ],
    ]);

    // Real Rail Corridors via Natural Earth Rail A*
    const [
      railSilkCands,
      railMedCands,
      railUsCands,
      railEuAtlanticCands,
      railEuScanMedCands,
      railEuDanubeCands,
      railBrazilCands,
      railMexicoCands,
      railArgentinaCands,
    ] = await Promise.all([
      findRailTrackCorridors({ lat: 34.3774, lng: 109.0294 }, { lat: 51.4044, lng: 6.7278 }, 1),
      findRailTrackCorridors({ lat: 39.4437, lng: -0.3547 }, { lat: 51.4044, lng: 6.7278 }, 1),
      findRailTrackCorridors({ lat: 33.75, lng: -118.24 }, { lat: 40.71, lng: -74.17 }, 1),
      findRailTrackCorridors({ lat: 40.37, lng: -3.66 }, { lat: 51.948, lng: 4.143 }, 1),
      findRailTrackCorridors({ lat: 57.708, lng: 11.974 }, { lat: 45.438, lng: 10.992 }, 1),
      findRailTrackCorridors({ lat: 51.404, lng: 6.728 }, { lat: 41.008, lng: 28.978 }, 1),
      findRailTrackCorridors({ lat: -16.47, lng: -54.63 }, { lat: -23.96, lng: -46.32 }, 1),
      findRailTrackCorridors({ lat: 16.17, lng: -95.2 }, { lat: 18.14, lng: -94.43 }, 1),
      findRailTrackCorridors({ lat: -31.42, lng: -64.18 }, { lat: -32.94, lng: -60.63 }, 1),
    ]);

    const railSilkPath =
      railSilkCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 34.377, lng: 109.029 },
        { lat: 43.825, lng: 87.616 },
        { lat: 45.255, lng: 82.484 },
        { lat: 51.169, lng: 71.449 },
        { lat: 55.239, lng: 36.652 },
        { lat: 53.805, lng: 27.589 },
        { lat: 52.028, lng: 23.527 },
        { lat: 52.261, lng: 21.036 },
        { lat: 52.356, lng: 13.315 },
        { lat: 51.404, lng: 6.728 },
      ]);
    const railSilkKm = railSilkCands[0]?.distanceKm || 11180;

    const railMedPath =
      railMedCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 39.444, lng: -0.355 },
        { lat: 41.346, lng: 2.139 },
        { lat: 42.427, lng: 3.158 },
        { lat: 45.695, lng: 4.865 },
        { lat: 49.463, lng: 8.518 },
        { lat: 51.404, lng: 6.728 },
      ]);
    const railMedKm = railMedCands[0]?.distanceKm || 1840;

    const railUsPath =
      railUsCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 33.75, lng: -118.24 },
        { lat: 35.198, lng: -111.651 },
        { lat: 39.099, lng: -94.578 },
        { lat: 41.417, lng: -88.133 },
        { lat: 41.499, lng: -81.694 },
        { lat: 40.71, lng: -74.17 },
      ]);
    const railUsKm = railUsCands[0]?.distanceKm || 4520;

    const railEuAtlanticPath =
      railEuAtlanticCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 40.37, lng: -3.66 },
        { lat: 41.65, lng: -4.72 },
        { lat: 43.342, lng: -1.789 },
        { lat: 44.837, lng: -0.579 },
        { lat: 48.74, lng: 2.47 },
        { lat: 51.23, lng: 4.41 },
        { lat: 51.948, lng: 4.143 },
      ]);
    const railEuAtlanticKm = railEuAtlanticCands[0]?.distanceKm || 1790;

    const railEuScanMedPath =
      railEuScanMedCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 57.708, lng: 11.974 },
        { lat: 55.605, lng: 13.003 },
        { lat: 53.551, lng: 9.993 },
        { lat: 48.135, lng: 11.582 },
        { lat: 47.002, lng: 11.506 },
        { lat: 45.438, lng: 10.992 },
      ]);
    const railEuScanMedKm = railEuScanMedCands[0]?.distanceKm || 1760;

    const railEuDanubePath =
      railEuDanubeCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 51.404, lng: 6.728 },
        { lat: 49.452, lng: 11.076 },
        { lat: 48.15, lng: 16.43 },
        { lat: 47.497, lng: 19.04 },
        { lat: 44.786, lng: 20.448 },
        { lat: 42.697, lng: 23.321 },
        { lat: 41.008, lng: 28.978 },
      ]);
    const railEuDanubeKm = railEuDanubeCands[0]?.distanceKm || 2540;

    const railBrazilPath =
      railBrazilCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: -16.47, lng: -54.63 },
        { lat: -18.78, lng: -52.62 },
        { lat: -20.21, lng: -50.92 },
        { lat: -22.85, lng: -47.21 },
        { lat: -23.96, lng: -46.32 },
      ]);
    const railBrazilKm = railBrazilCands[0]?.distanceKm || 1640;

    const railMexicoPath =
      railMexicoCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: 16.17, lng: -95.2 },
        { lat: 16.87, lng: -95.04 },
        { lat: 17.51, lng: -94.82 },
        { lat: 18.14, lng: -94.43 },
      ]);
    const railMexicoKm = railMexicoCands[0]?.distanceKm || 308;

    const railArgentinaPath =
      railArgentinaCands[0]?.pathCoordinates ||
      interpolateCatmullChain([
        { lat: -31.42, lng: -64.18 },
        { lat: -32.41, lng: -63.24 },
        { lat: -32.69, lng: -62.1 },
        { lat: -32.94, lng: -60.63 },
      ]);
    const railArgentinaKm = railArgentinaCands[0]?.distanceKm || 435;

    // Air Corridors (Great-Circle Cargo Arcs)
    const airAsiaEuPath = [
      ...interpolateGreatCircleCorridor({ lat: 22.308, lng: 113.918 }, { lat: 25.273, lng: 51.608 }, 36),
      ...interpolateGreatCircleCorridor({ lat: 25.273, lng: 51.608 }, { lat: 50.033, lng: 8.57 }, 36).slice(1),
    ];
    const airTranspacPath = [
      ...interpolateGreatCircleCorridor({ lat: 22.308, lng: 113.918 }, { lat: 61.174, lng: -149.996 }, 40),
      ...interpolateGreatCircleCorridor({ lat: 61.174, lng: -149.996 }, { lat: 35.042, lng: -89.976 }, 36).slice(1),
    ];
    const airLatamEuPath = interpolateGreatCircleCorridor(
      { lat: 4.7016, lng: -74.1469 },
      { lat: 40.4983, lng: -3.5676 },
      48
    );
    const airTransatlanticPath = interpolateGreatCircleCorridor(
      { lat: 52.308, lng: 4.764 },
      { lat: 41.974, lng: -87.907 },
      44
    );
    const airLatamMiamiPath = interpolateGreatCircleCorridor(
      { lat: 4.7016, lng: -74.1469 },
      { lat: 25.7959, lng: -80.287 },
      36
    );

    // Continental Road Corridors
    const roadIberianPath = interpolateCatmullChain(
      [
        { lat: 36.834, lng: -2.463 }, // Almería
        { lat: 37.992, lng: -1.13 }, // Murcia
        { lat: 39.469, lng: -0.376 }, // Valencia
        { lat: 41.387, lng: 2.168 }, // Barcelona
        { lat: 42.408, lng: 2.875 }, // La Jonquera
        { lat: 43.604, lng: 3.876 }, // Montpellier
        { lat: 45.639, lng: 5.134 }, // Lyon
        { lat: 47.75, lng: 7.335 }, // Mulhouse
        { lat: 49.006, lng: 8.403 }, // Karlsruhe
        { lat: 50.033, lng: 8.538 }, // Frankfurt
      ],
      10
    );

    const roadUsmcaPath = interpolateCatmullChain(
      [
        { lat: 25.686, lng: -100.316 }, // Monterrey
        { lat: 27.506, lng: -99.507 }, // Nuevo Laredo / Laredo
        { lat: 29.424, lng: -98.493 }, // San Antonio
        { lat: 32.776, lng: -96.797 }, // Dallas
        { lat: 35.467, lng: -97.516 }, // Oklahoma City
        { lat: 39.099, lng: -94.578 }, // Kansas City
        { lat: 41.878, lng: -87.629 }, // Chicago
      ],
      10
    );

    const roadEuAtlanticPath = interpolateCatmullChain(
      [
        { lat: 36.131, lng: -5.448 }, // Algeciras
        { lat: 37.389, lng: -5.984 }, // Sevilla
        { lat: 40.416, lng: -3.703 }, // Madrid
        { lat: 42.343, lng: -3.696 }, // Burgos
        { lat: 43.342, lng: -1.789 }, // Irún / Biriatou
        { lat: 44.837, lng: -0.579 }, // Burdeos
        { lat: 47.394, lng: 0.684 }, // Tours
        { lat: 48.856, lng: 2.352 }, // París
        { lat: 51.219, lng: 4.402 }, // Amberes
        { lat: 51.948, lng: 4.143 }, // Rotterdam
      ],
      10
    );

    const roadEuRhineAlpinePath = interpolateCatmullChain(
      [
        { lat: 51.948, lng: 4.143 }, // Rotterdam
        { lat: 51.404, lng: 6.728 }, // Duisburg
        { lat: 50.937, lng: 6.96 }, // Colonia
        { lat: 49.487, lng: 8.466 }, // Mannheim
        { lat: 47.559, lng: 7.588 }, // Basilea
        { lat: 46.555, lng: 8.591 }, // Túnel San Gotardo
        { lat: 45.832, lng: 9.019 }, // Chiasso / Como
        { lat: 45.464, lng: 9.19 }, // Milán
      ],
      10
    );

    const roadEuBalkansPath = interpolateCatmullChain(
      [
        { lat: 50.033, lng: 8.538 }, // Fráncfort
        { lat: 48.135, lng: 11.582 }, // Múnich
        { lat: 48.208, lng: 16.373 }, // Viena
        { lat: 47.497, lng: 19.04 }, // Budapest
        { lat: 44.786, lng: 20.448 }, // Belgrado
        { lat: 42.697, lng: 23.321 }, // Sofía
        { lat: 41.716, lng: 26.354 }, // Kapıkule (Frontera UE-Turquía)
        { lat: 41.008, lng: 28.978 }, // Estambul
      ],
      10
    );

    const roadLatamMercosurPath = interpolateCatmullChain(
      [
        { lat: -23.55, lng: -46.633 }, // São Paulo
        { lat: -25.429, lng: -49.267 }, // Curitiba
        { lat: -30.034, lng: -51.217 }, // Porto Alegre
        { lat: -29.754, lng: -57.088 }, // Uruguayana
        { lat: -34.603, lng: -58.381 }, // Buenos Aires
        { lat: -32.889, lng: -68.845 }, // Mendoza
        { lat: -32.826, lng: -70.082 }, // Paso Los Libertadores
        { lat: -33.448, lng: -70.669 }, // Santiago de Chile
      ],
      10
    );

    const corridors: MajorTradeCorridor[] = [
      {
        id: 'sea-asia-eu-suez',
        code: 'SEA-FE-NEU',
        name: 'Autopista Marítima Asia–Europa (vía Malaca, Suez y Gibraltar)',
        shortName: 'Asia–Europa (vía Suez)',
        mode: 'sea',
        regionLabel: 'Asia Oriental → Europa del Norte',
        origin: {
          name: 'Puerto de Shanghái',
          city: 'Shanghái',
          country: 'China',
          code: 'CNSGH',
          location: { lat: 31.23, lng: 121.47 },
        },
        destination: {
          name: 'Puerto de Rotterdam',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        distanceKm: seaSuez.distanceKm || 19550,
        typicalDurationLabel: '27–32 días',
        typicalDurationHours: 700,
        unitCapacityLabel: 'ULCV 18.000–24.000 TEU/buque',
        tradeShareLabel: 'Principal arteria de contenedores Euroasiática (~24 M TEU/año)',
        frequencyLabel: 'Salidas diarias (alianzas navieras globales)',
        keyCargoes: ['Manufacturas', 'Electrónica', 'Automoción', 'Textil', 'Químicos'],
        chokepointIds: ['chk-malacca', 'chk-babelmandeb', 'chk-suez', 'chk-gibraltar'],
        waypoints: [
          { name: 'Estrecho de Malaca / Singapur', role: 'Hub de transbordo asiático', location: { lat: 1.264, lng: 103.84 }, chokepointId: 'chk-malacca' },
          { name: 'Bab el-Mandeb', role: 'Acceso sur Mar Rojo', location: { lat: 12.585, lng: 43.33 }, chokepointId: 'chk-babelmandeb' },
          { name: 'Canal de Suez', role: 'Cruce Mar Rojo–Mediterráneo', location: { lat: 30.585, lng: 32.345 }, chokepointId: 'chk-suez' },
          { name: 'Estrecho de Gibraltar', role: 'Salida al Atlántico Norte', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' },
        ],
        riskLevel: 'high',
        riskSummary: 'Alta tensión en Bab el-Mandeb / Mar Rojo; gran parte de las navieras desvían actualmente sus buques por Sudáfrica.',
        didacticNote: 'Encadena cuatro de los mayores cuellos de botella del planeta (Malaca, Bab el-Mandeb, Suez y Gibraltar) y opera con los mayores portacontenedores del mundo (24.000 TEU, 400 m de eslora).',
        pathCoordinates: seaSuez.pathCoordinates,
      },
      {
        id: 'sea-asia-eu-cape',
        code: 'SEA-CAPE-ALT',
        name: 'Ruta Alternativa Asia–Europa por Cabo de Buena Esperanza',
        shortName: 'Asia–Europa (Cabo Buena Esperanza)',
        mode: 'sea',
        regionLabel: 'Asia Oriental → Sudáfrica → Europa',
        origin: {
          name: 'Puerto de Shanghái',
          city: 'Shanghái',
          country: 'China',
          code: 'CNSGH',
          location: { lat: 31.23, lng: 121.47 },
        },
        destination: {
          name: 'Puerto de Rotterdam',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        distanceKm: seaCape.distanceKm || 25980,
        typicalDurationLabel: '38–44 días (+10–14 d vs Suez)',
        typicalDurationHours: 980,
        unitCapacityLabel: 'ULCV 18.000–24.000 TEU/buque',
        tradeShareLabel: 'Desvío activo de emergencia ante bloqueos en Suez / Mar Rojo',
        frequencyLabel: 'Múltiples rotaciones semanales desviadas',
        keyCargoes: ['Contenedores FCL/LCL', 'Componentes industriales', 'GNL / Crudo'],
        chokepointIds: ['chk-malacca', 'chk-goodhope'],
        waypoints: [
          { name: 'Estrecho de Malaca', role: 'Salida al océano Índico', location: { lat: 2.5, lng: 101.8 }, chokepointId: 'chk-malacca' },
          { name: 'Puerto de Durban', role: 'Escala de combustible (bunkering)', location: { lat: -29.87, lng: 31.05 } },
          { name: 'Cabo de Buena Esperanza', role: 'Paso Índico–Atlántico Sur', location: { lat: -34.356, lng: 18.474 }, chokepointId: 'chk-goodhope' },
        ],
        riskLevel: 'medium',
        riskSummary: 'Evita riesgos bélicos en el Mar Rojo y el peaje de Suez, pero incrementa +33% la distancia, el consumo de búnker y las emisiones de CO₂.',
        didacticNote: 'Comparar este corredor con el de Suez permite entender en clase por qué un conflicto regional en Yemen encarece los fletes mundiales y tensiona el inventario europeo.',
        pathCoordinates: seaCape.pathCoordinates,
      },
      {
        id: 'sea-persian-gulf-hormuz',
        code: 'SEA-HORMUZ-FE',
        name: 'Corredor Energético y Contenedores del Golfo Pérsico (vía Ormuz)',
        shortName: 'Golfo Pérsico–Asia (Estrecho de Ormuz)',
        mode: 'sea',
        regionLabel: 'Golfo Pérsico → Índico → Asia Oriental',
        origin: {
          name: 'Puerto de Jebel Ali (Dubái)',
          city: 'Dubái',
          country: 'Emiratos Árabes Unidos',
          code: 'AEJEA',
          location: { lat: 25.011, lng: 55.061 },
        },
        destination: {
          name: 'Puerto de Yokohama (Tokio)',
          city: 'Yokohama',
          country: 'Japón',
          code: 'JPYOK',
          location: { lat: 35.443, lng: 139.638 },
        },
        distanceKm: seaHormuz.distanceKm || 12450,
        typicalDurationLabel: '17–21 días',
        typicalDurationHours: 450,
        unitCapacityLabel: 'VLCC (~2 M barriles) / Metanero Q-Max / Neo-Panamax 14.000 TEU',
        tradeShareLabel: '~80% del crudo que cruza Ormuz tiene como destino Asia',
        frequencyLabel: 'Flujo continuo diario (petroleros, GNL y portacontenedores)',
        keyCargoes: ['Petróleo crudo', 'Gas Natural Licuado (GNL)', 'Petroquímica', 'Contenedores'],
        chokepointIds: ['chk-hormuz', 'chk-malacca'],
        waypoints: [
          { name: 'Estrecho de Ormuz', role: 'Cuello de botella energético #1 mundial', location: { lat: 26.566, lng: 56.25 }, chokepointId: 'chk-hormuz' },
          { name: 'Estrecho de Malaca', role: 'Acceso al Mar de China Meridional', location: { lat: 2.5, lng: 101.8 }, chokepointId: 'chk-malacca' },
        ],
        riskLevel: 'high',
        riskSummary: 'Exposición directa a tensiones geopolíticas e inspecciones navales en el Estrecho de Ormuz.',
        didacticNote: 'Conecta los dos puntos más estratégicos de la seguridad energética asiática: el Estrecho de Ormuz a la salida del Golfo y el Estrecho de Malaca.',
        pathCoordinates: seaHormuz.pathCoordinates,
      },
      {
        id: 'sea-transpacific-west',
        code: 'SEA-TP-USWC',
        name: 'Corredor Transpacífico (Asia–Costa Oeste EE. UU.)',
        shortName: 'Transpacífico (Shanghái–Los Ángeles)',
        mode: 'sea',
        regionLabel: 'China → California (Pacífico Norte)',
        origin: {
          name: 'Puerto de Shanghái',
          city: 'Shanghái',
          country: 'China',
          code: 'CNSGH',
          location: { lat: 31.23, lng: 121.47 },
        },
        destination: {
          name: 'Puerto de Los Ángeles / Long Beach',
          city: 'Los Ángeles',
          country: 'Estados Unidos',
          code: 'USLAX',
          location: { lat: 33.74, lng: -118.27 },
        },
        distanceKm: seaTranspacific.distanceKm || 10580,
        typicalDurationLabel: '13–16 días',
        typicalDurationHours: 348,
        unitCapacityLabel: '14.000–20.000 TEU/buque',
        tradeShareLabel: 'Mayor corredor mundial de contenedores por valor (~28 M TEU/año)',
        frequencyLabel: 'Múltiples salidas diarias (servicios exprés y regulares)',
        keyCargoes: ['E-commerce', 'Electrónica de consumo', 'Muebles', 'Maquinaria', 'Juguetes'],
        chokepointIds: [],
        waypoints: [
          { name: 'Ruta Ortodrómica Pacífico Norte', role: 'Navegación aguas abiertas sin canales', location: { lat: 42.5, lng: -175.0 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Navegación oceánica libre de canales estrechos; el principal riesgo operativo es la congestión portuaria y ferroviaria en San Pedro Bay.',
        didacticNote: 'A diferencia de Asia–Europa, no atraviesa ningún canal estrecho; al llegar a Los Ángeles/Long Beach, casi la mitad de los contenedores se suben a trenes de doble altura hacia el interior de EE. UU.',
        pathCoordinates: seaTranspacific.pathCoordinates,
      },
      {
        id: 'sea-panama-eastcoast',
        code: 'SEA-PAN-USEC',
        name: 'Corredor Interoceánico Canal de Panamá (Asia–Costa Este EE. UU.)',
        shortName: 'Asia–Costa Este EE. UU. (vía Panamá)',
        mode: 'sea',
        regionLabel: 'Asia Oriental → Panamá → Atlántico EE. UU.',
        origin: {
          name: 'Puerto de Ningbo-Zhoushan',
          city: 'Ningbo',
          country: 'China',
          code: 'CNNGB',
          location: { lat: 29.868, lng: 121.544 },
        },
        destination: {
          name: 'Puerto de Nueva York / Nueva Jersey',
          city: 'Nueva York',
          country: 'Estados Unidos',
          code: 'USNYC',
          location: { lat: 40.668, lng: -74.145 },
        },
        distanceKm: seaPanama.distanceKm || 19720,
        typicalDurationLabel: '26–30 días',
        typicalDurationHours: 672,
        unitCapacityLabel: 'Neo-Panamax 13.000–15.000 TEU (límite esclusas Cocolí)',
        tradeShareLabel: 'Ruta All-Water preferida para carga pesada hacia el Este de EE. UU.',
        frequencyLabel: 'Salidas diarias sujetas a reserva de slot en Panamá',
        keyCargoes: ['Bienes de consumo', 'electrodomésticos', 'Resinas plásticas', ' Agroindustria'],
        chokepointIds: ['chk-panama'],
        waypoints: [
          { name: 'Canal de Panamá (Balboa ↔ Colón)', role: 'Esclusas Neo-Panamax (8–10 h cruce)', location: { lat: 9.08, lng: -79.68 }, chokepointId: 'chk-panama' },
        ],
        riskLevel: 'medium',
        riskSummary: 'Dependiente del nivel de agua dulce del Lago Gatún en Panamá; las restricciones de calado limitan las toneladas máximas por buque.',
        didacticNote: 'Desde la ampliación del Canal de Panamá en 2016, los buques triplicaron su capacidad (de 4.500–5.000 TEU Panamax clásico hasta ~15.000 TEU Neo-Panamax).',
        pathCoordinates: seaPanama.pathCoordinates,
      },
      {
        id: 'sea-blacksea-med',
        code: 'SEA-BLK-MED',
        name: 'Corredor Mar Negro–Mediterráneo (vía Bósforo y Gibraltar)',
        shortName: 'Mar Negro–Mediterráneo (Bósforo)',
        mode: 'sea',
        regionLabel: 'Mar Negro → Estambul → Mediterráneo Occidental',
        origin: {
          name: 'Puerto de Constanza',
          city: 'Constanza',
          country: 'Rumanía',
          code: 'ROCND',
          location: { lat: 44.159, lng: 28.653 },
        },
        destination: {
          name: 'Puerto de Valencia',
          city: 'Valencia',
          country: 'España',
          code: 'ESVLC',
          location: { lat: 39.444, lng: -0.318 },
        },
        distanceKm: seaBlackSea.distanceKm || 3120,
        typicalDurationLabel: '4,5–6 días',
        typicalDurationHours: 124,
        unitCapacityLabel: 'Granelero Panamax (60.000–80.000 DWT) / Feeder 3.500 TEU',
        tradeShareLabel: 'Corredor vital para la seguridad alimentaria (trigo, maíz, girasol)',
        frequencyLabel: ' Varias salidas semanales',
        keyCargoes: ['Cereales y grano', 'Productos siderúrgicos', 'Fertilizantes', 'Contenedores feeder'],
        chokepointIds: ['chk-bosphorus'],
        waypoints: [
          { name: 'Estrecho del Bósforo', role: 'Paso regulado por Estambul', location: { lat: 41.12, lng: 29.075 }, chokepointId: 'chk-bosphorus' },
        ],
        riskLevel: 'high',
        riskSummary: 'Sujeto a primas de seguro de riesgo bélico en el Mar Negro y demoras de practicaje en los Estrechos Turcos.',
        didacticNote: 'Ilustra cómo los mares interiores dependen por completo de un único estrecho soberano (Bósforo/Dardanelos) para acceder a los mercados globales.',
        pathCoordinates: seaBlackSea.pathCoordinates,
      },
      {
        id: 'rail-new-silk-road',
        code: 'RAIL-CRE-EUR',
        name: 'Nueva Ruta de la Seda (China–Europe Railway Express)',
        shortName: 'Nueva Ruta de la Seda (Xi’an–Duisburg)',
        mode: 'rail',
        regionLabel: 'China Interior → Asia Central → Unión Europea',
        origin: {
          name: 'Xi’an International Port Rail Terminal',
          city: 'Xi’an',
          country: 'China',
          code: 'CN-SIA-RAIL',
          location: { lat: 34.3774, lng: 109.0294 },
        },
        destination: {
          name: 'Duisburg Intermodal Terminal (DIT)',
          city: 'Duisburg',
          country: 'Alemania',
          code: 'DE-DUI-DIT',
          location: { lat: 51.4044, lng: 6.7278 },
        },
        distanceKm: railSilkKm,
        typicalDurationLabel: '15–19 días (mitad que el barco)',
        typicalDurationHours: 408,
        unitCapacityLabel: 'Tren bloque ~85–100 TEU (~1.400 t)',
        tradeShareLabel: '>17.000 trenes/año (~1,9 M TEU) entre China y Europa',
        frequencyLabel: 'Múltiples salidas diarias desde hubs del interior de China',
        keyCargoes: ['Portátiles y electrónica', 'Baterías / Componentes EV', 'Maquinaria de precisión'],
        chokepointIds: ['chk-malaszewicze'],
        waypoints: [
          { name: 'Dostyk / Alashankou', role: '1.er cambio de ancho (1435 → 1520 mm)', location: { lat: 45.255, lng: 82.484 } },
          { name: 'Moscú Vorsino / Bekasovo', role: 'Tránsito red 1520 mm', location: { lat: 55.239, lng: 36.652 } },
          { name: 'Małaszewicze / Brest', role: '2.º cambio de ancho (1520 → 1435 mm) y aduana UE', location: { lat: 52.028, lng: 23.527 }, chokepointId: 'chk-malaszewicze' },
        ],
        riskLevel: 'high',
        riskSummary: 'El tránsito por Rusia y Bielorrusia está sujeto a regímenes estrictos de sanciones de la UE sobre bienes de doble uso y seguros.',
        didacticNote: 'Exige dos cambios de ancho de vía mediante grúas pórtico (en la frontera china-kazaja y en la polaco-bielorrusa), posicionándose en coste y tiempo justo entre el barco y el avión.',
        pathCoordinates: railSilkPath,
      },
      {
        id: 'rail-med-tent',
        code: 'RAIL-TENT-MED',
        name: 'Corredor Mediterráneo y Eje Renano (Red TEN-T Europea)',
        shortName: 'Corredor Mediterráneo–Rin (Valencia–Duisburg)',
        mode: 'rail',
        regionLabel: 'España Mediterránea → Francia → Cuenca del Ruhr',
        origin: {
          name: 'Terminal Ferroviaria Valencia Fuente de San Luis',
          city: 'Valencia',
          country: 'España',
          code: 'ES-VLC-FSL',
          location: { lat: 39.4437, lng: -0.3547 },
        },
        destination: {
          name: 'Duisburg Intermodal Terminal (DIT)',
          city: 'Duisburg',
          country: 'Alemania',
          code: 'DE-DUI-DIT',
          location: { lat: 51.4044, lng: 6.7278 },
        },
        distanceKm: railMedKm,
        typicalDurationLabel: '42–52 horas',
        typicalDurationHours: 46,
        unitCapacityLabel: 'Tren intermodal 750 m · ~80–90 TEU o semirremolques P400',
        tradeShareLabel: 'Eje prioritario UE para trasvasar camiones de la AP-7 al tren (-75% CO₂)',
        frequencyLabel: '~5–10 trenes multicliente/semana',
        keyCargoes: ['Automoción y piezas', 'Química contenerizada', 'Agroalimentario reefer', 'Azulejo'],
        chokepointIds: [],
        waypoints: [
          { name: 'Barcelona Can Tunis / Portbou', role: 'Transición a ancho estándar UIC (1435 mm)', location: { lat: 42.427, lng: 3.158 } },
          { name: 'Terminal Lyon-Vénissieux', role: 'Nodo intermodal valle del Ródano', location: { lat: 45.695, lng: 4.865 } },
          { name: 'Terminal Mannheim Rbf', role: 'Clasificación corredor Rin-Alpes', location: { lat: 49.463, lng: 8.518 } },
        ],
        riskLevel: 'nominal',
        riskSummary: ' Histórica barrera técnica del ancho ibérico (1668 mm) en proceso de migración a tercer carril / ancho UIC (1435 mm) hasta Almería y Valencia.',
        didacticNote: 'Demuestra el papel de la interoperabilidad ferroviaria europea (ERTMS, longitud de 750 m y ancho UIC) para competir en tiempo frente al camión internacional.',
        pathCoordinates: railMedPath,
      },
      {
        id: 'rail-us-landbridge',
        code: 'RAIL-US-DSTK',
        name: 'Puente Terrestre Norteamericano (US Double-Stack Landbridge)',
        shortName: 'Landbridge EE. UU. (Los Ángeles–Chicago–NY)',
        mode: 'rail',
        regionLabel: 'Costa Oeste EE. UU. → Medio Oeste → Costa Este',
        origin: {
          name: 'Terminales Ferroportuarias San Pedro Bay (LA/LB)',
          city: 'Los Ángeles',
          country: 'Estados Unidos',
          code: 'US-LAX-ONDCK',
          location: { lat: 33.75, lng: -118.24 },
        },
        destination: {
          name: 'ExpressRail Port Newark / Nueva York',
          city: 'Nueva York / Newark',
          country: 'Estados Unidos',
          code: 'US-NYC-RAIL',
          location: { lat: 40.689, lng: -74.15 },
        },
        distanceKm: railUsKm,
        typicalDurationLabel: '4,5–6 días (ahorra ~10 d frente a Panamá)',
        typicalDurationHours: 120,
        unitCapacityLabel: 'Tren Double-Stack (doble altura) · 250–300 TEU/tren (>2,5 km longitud)',
        tradeShareLabel: 'Mayor cuota modal ferroviaria de carga del mundo (~40% t·km EE. UU.)',
        frequencyLabel: 'Decenas de salidas diarias (BNSF / Union Pacific + CSX / Norfolk Southern)',
        keyCargoes: ['Contenedores marítimos 40’ HC', 'Retail e-commerce', 'Repuestos automotrices'],
        chokepointIds: [],
        waypoints: [
          { name: 'Chicago BNSF Logistics Park', role: 'Intercambio entre ferrocarriles del Oeste (BNSF/UP) y del Este (CSX/NS)', location: { lat: 41.417, lng: -88.133 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Red privada de gálibo alto dedicada prioritariamente a mercancías; Chicago concentra los transbordos entre operadores Clase I.',
        didacticNote: 'En Norteamérica los trenes apilan dos contenedores de altura (Double-Stack) y superan los 2.500 m de longitud, triplicando la capacidad de un tren europeo.',
        pathCoordinates: railUsPath,
      },
      {
        id: 'air-asia-eu-cargo',
        code: 'AIR-HKG-FRA',
        name: 'Troncal Aérea Carguera Asia–Europa (Ruta Sur sin espacio aéreo ruso)',
        shortName: 'Troncal Aérea Asia–Europa (HKG–DOH–FRA)',
        mode: 'air',
        regionLabel: 'Gran Bahía China → Golfo Pérsico → Centro de Europa',
        origin: {
          name: 'Aeropuerto Internacional de Hong Kong (#1 Carga Mundial)',
          city: 'Hong Kong',
          country: 'China (RAE)',
          code: 'HKG',
          location: { lat: 22.308, lng: 113.918 },
        },
        destination: {
          name: 'Aeropuerto de Fráncfort del Meno (CargoCity)',
          city: 'Fráncfort',
          country: 'Alemania',
          code: 'FRA',
          location: { lat: 50.033, lng: 8.57 },
        },
        distanceKm: 10940,
        typicalDurationLabel: '16–22 h (puerta de aeropuerto a aeropuerto)',
        typicalDurationHours: 19,
        unitCapacityLabel: 'Boeing 777F (~102 t · 27 pallets ULD ~4,5 TEU eq.)',
        tradeShareLabel: 'Corredor de alto valor (>25% del valor comercial euroasiático pese a <1% en peso)',
        frequencyLabel: 'Múltiples cargueros puros diarios',
        keyCargoes: ['Semiconductores y chips', 'Smartphones', 'Moda rápida / E-commerce', 'Farma'],
        chokepointIds: [],
        waypoints: [
          { name: 'Hub Carguero Doha (DOH) / Dubái', role: 'Escala técnica y consolidación evitando espacio aéreo ruso', location: { lat: 25.273, lng: 51.608 } },
        ],
        riskLevel: 'medium',
        riskSummary: 'El cierre mutuo del espacio aéreo UE–Rusia obliga a las aerolíneas europeas a volar por el corredor sur (Asia Central/Golfo/Turquía), sumando +2 a 3 h de vuelo.',
        didacticNote: 'Muestra por qué Hong Kong (HKG) lidera la carga aérea mundial (~4,3 M t/año) y cómo la geopolítica del espacio aéreo altera la carga útil y el gasto de queroseno.',
        pathCoordinates: airAsiaEuPath,
      },
      {
        id: 'air-transpacific-anc',
        code: 'AIR-HKG-ANC-MEM',
        name: 'Puente Aéreo Transpacífico Express (vía Hub Técnico Anchorage)',
        shortName: 'Transpacífico Express (HKG–Anchorage–Memphis)',
        mode: 'air',
        regionLabel: 'Asia Oriental → Alaska → EE. UU.',
        origin: {
          name: 'Aeropuerto Internacional de Hong Kong',
          city: 'Hong Kong',
          country: 'China (RAE)',
          code: 'HKG',
          location: { lat: 22.308, lng: 113.918 },
        },
        destination: {
          name: 'Memphis International Airport (SuperHub Global FedEx)',
          city: 'Memphis',
          country: 'Estados Unidos',
          code: 'MEM',
          location: { lat: 35.042, lng: -89.976 },
        },
        distanceKm: 13820,
        typicalDurationLabel: '17–21 h',
        typicalDurationHours: 19,
        unitCapacityLabel: 'Boeing 747-8F (~134 t · morro abatible) / B777F',
        tradeShareLabel: 'Arteria tecnológica y paquetería urgente Asia–Norteamérica',
        frequencyLabel: 'Decenas de vuelos cargueros diarios',
        keyCargoes: ['Servidores IA y electrónica', 'Paquetería urgente 24/48h', 'Equipos médicos'],
        chokepointIds: [],
        waypoints: [
          { name: 'Aeropuerto de Anchorage (ANC, Alaska)', role: 'Escala técnica de repostaje para maximizar toneladas de carga de pago', location: { lat: 61.174, lng: -149.996 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Operación de alta fiabilidad; Anchorage se sitúa a menos de 9,5 horas de vuelo del 90% del mundo industrializado.',
        didacticNote: 'Caso clásico de economía aeronáutica: parar 90 minutos a repostar en Alaska permite despegar de Asia con menos combustible y +25 toneladas extra de mercancía facturable.',
        pathCoordinates: airTranspacPath,
      },
      {
        id: 'air-latam-eu-pharma',
        code: 'AIR-BOG-MAD',
        name: 'Puente Aéreo Perecederos y Farma Latinoamérica–Europa',
        shortName: 'Puente Perecederos LatAm–Europa (BOG–MAD)',
        mode: 'air',
        regionLabel: 'Andes / Sudamérica → Península Ibérica (Hub Barajas)',
        origin: {
          name: 'Aeropuerto Internacional El Dorado (#1 Carga Latinoamérica)',
          city: 'Bogotá',
          country: 'Colombia',
          code: 'BOG',
          location: { lat: 4.7016, lng: -74.1469 },
        },
        destination: {
          name: 'Aeropuerto Adolfo Suárez Madrid-Barajas (Centro Carga)',
          city: 'Madrid',
          country: 'España',
          code: 'MAD',
          location: { lat: 40.4983, lng: -3.5676 },
        },
        distanceKm: 8030,
        typicalDurationLabel: '10–13 h (cadena de frío continua)',
        typicalDurationHours: 11.5,
        unitCapacityLabel: 'Carguero A330-200F (~65 t) + Bodega Belly vuelos pasajeros (~20 t)',
        tradeShareLabel: 'Principal puerta europea para perecederos andinos y distribución hispano-europea',
        frequencyLabel: 'Vuelos diarios de pasajeros wide-body + cargueros dedicados',
        keyCargoes: ['Flores frescas cortadas', 'Fruta exótica', 'Productos farmacéuticos (2–8 °C)'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Crítico mantener la cadena de frío en pista (cámaras PIF de Barajas) para evitar mermas de vida útil.',
        didacticNote: 'Enseña la combinación de cargueros puros (Freighters) con la bodega inferior de aviones comerciales de pasajeros (Belly Cargo) en rutas intercontinentales.',
        pathCoordinates: airLatamEuPath,
      },
      {
        id: 'road-iberian-reefer',
        code: 'ROAD-EU-REEFER',
        name: 'Corredor Hortofrutícola Ibérico–Centroeuropeo (AP-7 / E-15 / A-5)',
        shortName: 'Corredor Frigorífico Ibérico–Europa (Almería–Fráncfort)',
        mode: 'road',
        regionLabel: 'Sureste Español → Francia → Alemania',
        origin: {
          name: 'Polígonos Hortofrutícolas de Almería / Murcia',
          city: 'Almería',
          country: 'España',
          code: 'ES-ALM-AGRO',
          location: { lat: 36.834, lng: -2.463 },
        },
        destination: {
          name: 'GVZ & Mercados Centrales Rhein-Main (Fráncfort)',
          city: 'Fráncfort',
          country: 'Alemania',
          code: 'DE-FRA-LOG',
          location: { lat: 50.0325, lng: 8.5382 },
        },
        distanceKm: 2110,
        typicalDurationLabel: '40–46 h (1 conductor con descansos Reg. 561/2006 · ~28 h doble tripulación)',
        typicalDurationHours: 43,
        unitCapacityLabel: 'Tráiler Frigorífico FTL · 24 t útiles / 33 europalés (~2 TEU eq.)',
        tradeShareLabel: '>12.000 camiones/día cruzan La Jonquera; despensa fresca de Europa',
        frequencyLabel: 'Flujo horario ininterrumpido (campaña intensiva oct–may)',
        keyCargoes: ['Frutas y hortalizas frescas (Reefer)', 'Alimentación refrigerada', 'Grupaje industrial retorno'],
        chokepointIds: [],
        waypoints: [
          { name: 'ZAL / Corredor de Valencia', role: 'Consolidación levantina AP-7', location: { lat: 39.469, lng: -0.376 } },
          { name: 'Área HGV La Jonquera (Frontera AP-7)', role: 'Descanso diario obligatorio 11 h / repostaje antes de cruzar Pirineos', location: { lat: 42.408, lng: 2.875 } },
          { name: 'Hub Logístico Lyon (Chesnes)', role: '2.º descanso reglamentario / distribución valle del Ródano', location: { lat: 45.639, lng: 5.134 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Sensible a prohibiciones de circulación de camiones en festivos/domingos en Francia y Alemania y a protestas en pasos pirenaicos.',
        didacticNote: 'Ejemplo real del impacto del Reglamento (CE) 561/2006: para perecederos muy urgentes se emplea doble conductor en cabina (~28 h seguidas) frente a conductor único (~44 h con dos descansos de 11 h).',
        pathCoordinates: roadIberianPath,
      },
      {
        id: 'road-usmca-nafta',
        code: 'ROAD-USMCA-I35',
        name: 'Autopista Industrial T-MEC / NAFTA (Corredor Monterrey–Laredo–Chicago)',
        shortName: 'Autopista T-MEC (Monterrey–Laredo–Chicago)',
        mode: 'road',
        regionLabel: 'Norte de México → Texas → Medio Oeste EE. UU.',
        origin: {
          name: 'Parques Industriales de Monterrey / Apodaca',
          city: 'Monterrey',
          country: 'México',
          code: 'MX-MTY-IND',
          location: { lat: 25.686, lng: -100.316 },
        },
        destination: {
          name: 'Centros de Distribución del Gran Chicago',
          city: 'Chicago',
          country: 'Estados Unidos',
          code: 'US-CHI-LOG',
          location: { lat: 41.878, lng: -87.629 },
        },
        distanceKm: 2340,
        typicalDurationLabel: '38–46 h (incluyendo cruce transfer en frontera y descansos HOS)',
        typicalDurationHours: 42,
        unitCapacityLabel: ' Semirremolque 53 pies (16,15 m · ~20–22 t / 26–30 palés GMA)',
        tradeShareLabel: 'Columna vertebral del nearshoring automotriz y electrónico en América del Norte',
        frequencyLabel: '>15.000 cruces diarios de camión en el puente World Trade Bridge',
        keyCargoes: ['Autopartes just-in-time', 'Electrodomésticos', 'Equipos eléctricos', 'Acero y aluminio'],
        chokepointIds: ['chk-laredo'],
        waypoints: [
          { name: 'Frontera Nuevo Laredo / Laredo (Texas)', role: 'Despacho aduanero y cambio de tractora (operador de transfer)', location: { lat: 27.506, lng: -99.507 }, chokepointId: 'chk-laredo' },
          { name: 'Hub Logístico Dallas-Fort Worth', role: 'Descanso obligatorio 10 h (normativa FMCSA HOS EE. UU.) y cross-dock', location: { lat: 32.776, lng: -96.797 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Los cuellos de botella se concentran en la aduana de Laredo: un tractor de transfer cruza la caja de 53 pies entre el patio mexicano y el estadounidense.',
        didacticNote: 'Permite comparar en clase la operativa europea Schengen (sin frontera interior, tacógrafo 4,5h/9h/11h) frente al modelo norteamericano (transfer fronterizo + Hours of Service FMCSA de 11h conducción / 10h descanso).',
        pathCoordinates: roadUsmcaPath,
      },
      {
        id: 'sea-transatlantic-north',
        code: 'SEA-TA-NEU-NYC',
        name: 'Autopista Marítima Atlántico Norte (Europa del Norte–Costa Este EE. UU.)',
        shortName: 'Atlántico Norte (Rotterdam–Nueva York)',
        mode: 'sea',
        regionLabel: 'Mar del Norte → Canal de la Mancha → Costa Este EE. UU.',
        origin: {
          name: 'Puerto de Rotterdam (Maasvlakte)',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        destination: {
          name: 'Puerto de Nueva York / Nueva Jersey',
          city: 'Nueva York',
          country: 'Estados Unidos',
          code: 'USNYC',
          location: { lat: 40.668, lng: -74.145 },
        },
        distanceKm: seaTransatlanticNorth.distanceKm || 6120,
        typicalDurationLabel: '9–12 días',
        typicalDurationHours: 248,
        unitCapacityLabel: '6.500–13.000 TEU/buque + Ro-Ro industrial',
        tradeShareLabel: 'Corredor transatlántico industrial y farmacéutico más maduro del mundo',
        frequencyLabel: 'Salidas múltiples por semana (alianzas atlánticas)',
        keyCargoes: ['Maquinaria industrial', 'Automóviles', 'Química y farma', 'Bebidas y agro'],
        chokepointIds: ['chk-dover'],
        waypoints: [
          { name: 'Estrecho de Dover / Calais', role: 'Salida desde Mar del Norte al Canal de la Mancha', location: { lat: 51.05, lng: 1.45 }, chokepointId: 'chk-dover' },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Ruta de alta fiabilidad; las demoras puntuales se deben a borrascas invernales del Atlántico Norte o congestión en terminales de Newark/Amberes.',
        didacticNote: 'A diferencia del eje Asia–Europa, las rutas transatlánticas mantienen alta proporción de carga industrial de alto valor y buques Ro-Ro especializados en vehículos y maquinaria.',
        pathCoordinates: seaTransatlanticNorth.pathCoordinates,
      },
      {
        id: 'sea-eu-latam-eastcoast',
        code: 'SEA-EU-ECSA',
        name: 'Corredor Marítimo Europa–Sudamérica Atlántico Sur (Mercosur)',
        shortName: 'Europa–Mercosur (Valencia–Santos–Buenos Aires)',
        mode: 'sea',
        regionLabel: 'Mediterráneo Occidental → Brasil → Río de la Plata',
        origin: {
          name: 'Puerto de Valencia',
          city: 'Valencia',
          country: 'España',
          code: 'ESVLC',
          location: { lat: 39.444, lng: -0.318 },
        },
        destination: {
          name: 'Puerto de Buenos Aires (Puerto Nuevo)',
          city: 'Buenos Aires',
          country: 'Argentina',
          code: 'ARBUE',
          location: { lat: -34.585, lng: -58.371 },
        },
        distanceKm: seaEuLatamEast.distanceKm || 10860,
        typicalDurationLabel: '16–20 días',
        typicalDurationHours: 432,
        unitCapacityLabel: '8.000–12.000 TEU (alta proporción de tomas Reefer)',
        tradeShareLabel: 'Eje clave agro-exportador Mercosur ↔ Europa y manufactura ibérica',
        frequencyLabel: 'Servicios regulares semanales',
        keyCargoes: ['Frutas y carne refrigerada (Reefer)', 'Café y soja', 'Autopartes', 'Maquinaria'],
        chokepointIds: ['chk-gibraltar'],
        waypoints: [
          { name: 'Estrecho de Gibraltar / Algeciras', role: 'Salida atlántica e intercambio feeder Mediterráneo', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' },
          { name: 'Puerto de Santos (Brasil)', role: '#1 puerto de contenedores de Latinoamérica', location: { lat: -23.961, lng: -46.328 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Sujeto a restricciones de calado en el canal de acceso al Río de la Plata y picos estacionales de cosecha sudamericana.',
        didacticNote: 'Destaca por el flujo asimétrico de contenedores refrigerados (reefers con carne, cítricos y zumos hacia Europa frente a maquinaria y químicos industriales hacia el Sur).',
        pathCoordinates: seaEuLatamEast.pathCoordinates,
      },
      {
        id: 'sea-latam-asia-pacific',
        code: 'SEA-WCSA-FE',
        name: 'Corredor Transpacífico Sur (Sudamérica Pacífico–Asia Oriental)',
        shortName: 'Sudamérica Pacífico–Asia (Callao–Shanghái)',
        mode: 'sea',
        regionLabel: 'Perú / Chile → Pacífico Sur → China',
        origin: {
          name: 'Puerto del Callao / Chancay (Lima)',
          city: 'Callao',
          country: 'Perú',
          code: 'PECLL',
          location: { lat: -12.055, lng: -77.141 },
        },
        destination: {
          name: 'Puerto de Shanghái',
          city: 'Shanghái',
          country: 'China',
          code: 'CNSGH',
          location: { lat: 31.23, lng: 121.47 },
        },
        distanceKm: seaLatamAsiaPacific.distanceKm || 17420,
        typicalDurationLabel: '23–28 días (servicios directos mega-hub)',
        typicalDurationHours: 600,
        unitCapacityLabel: '10.000–14.000 TEU + Graneleros minerales',
        tradeShareLabel: 'Arteria de materias primas andinas, fruta fresca y electrónica asiática',
        frequencyLabel: 'Múltiples salidas semanales',
        keyCargoes: ['Concentrado de cobre y litio', 'Arándanos, aguacate y cerezas (Reefer)', 'Vehículos EV y electrónica'],
        chokepointIds: [],
        waypoints: [
          { name: 'Travesía Directa Pacífico', role: 'Navegación oceánica directa sin pasos estrechos', location: { lat: 5.5, lng: -145.0 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Ruta oceánica abierta; los nuevos puertos de aguas profundas (como Chancay/San Antonio) permiten evitar escalas previas en Norteamérica o Panamá.',
        didacticNote: 'Ilustra el auge del comercio directo Asia–Sudamérica y el impacto logístico de reducir de ~35 a ~23 días los envíos directos desde la costa andina hacia China.',
        pathCoordinates: seaLatamAsiaPacific.pathCoordinates,
      },
      {
        id: 'rail-eu-atlantic',
        code: 'RAIL-TENT-ATL',
        name: 'Corredor Atlántico Ferroviario (Madrid–Irún–París–Rotterdam)',
        shortName: 'Corredor Atlántico (Madrid–Irún–Rotterdam)',
        mode: 'rail',
        regionLabel: 'España Centro → País Vasco → Francia → Benelux',
        origin: {
          name: 'Madrid Abroñigal / Vicálvaro Intermodal',
          city: 'Madrid',
          country: 'España',
          code: 'ES-MAD-RAIL',
          location: { lat: 40.37, lng: -3.66 },
        },
        destination: {
          name: 'Puerto de Rotterdam (Betuweroute Rail)',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        distanceKm: railEuAtlanticKm,
        typicalDurationLabel: '38–48 horas',
        typicalDurationHours: 43,
        unitCapacityLabel: 'Tren intermodal 600–750 m (~70–90 TEU)',
        tradeShareLabel: 'Eje atlántico TEN-T de automoción, industria y autopista ferroviaria',
        frequencyLabel: 'Varios trenes semanales por operador',
        keyCargoes: ['Automoción y componentes', 'Siderurgia', 'Contenedores marítimos', 'Químicos'],
        chokepointIds: ['chk-irun'],
        waypoints: [
          { name: 'Paso Ferroviario Irún / Hendaya', role: 'Cambio de ancho ibérico (1668 mm) ↔ europeo UIC (1435 mm)', location: { lat: 43.342, lng: -1.789 }, chokepointId: 'chk-irun' },
          { name: 'París Valenton / Bonneuil', role: 'Clasificación y enlace hacia Norte de Francia / Benelux', location: { lat: 48.74, lng: 2.47 } },
        ],
        riskLevel: 'medium',
        riskSummary: 'Las limitaciones de gálibo, longitud de trenes (450–600 m en tramos antiguos) y la ruptura de ancho en Irún condicionan la velocidad comercial.',
        didacticNote: 'Permite explicar en clase la diferencia práctica entre cruzar Pirineos por el lado atlántico (Irún) frente al mediterráneo (Portbou/Le Perthus en ancho UIC continuo).',
        pathCoordinates: railEuAtlanticPath,
      },
      {
        id: 'rail-eu-scanmed',
        code: 'RAIL-TENT-SCANMED',
        name: 'Corredor Ferroviario Escandinavia–Mediterráneo (ScanMed)',
        shortName: 'Corredor ScanMed (Gotemburgo–Múnich–Verona)',
        mode: 'rail',
        regionLabel: 'Suecia → Alemania → Austria (Brennero) → Norte de Italia',
        origin: {
          name: 'Puerto y Terminal Ferroviaria de Gotemburgo',
          city: 'Gotemburgo',
          country: 'Suecia',
          code: 'SEGOT',
          location: { lat: 57.708, lng: 11.974 },
        },
        destination: {
          name: 'Quadrante Europa Interporto (Verona)',
          city: 'Verona',
          country: 'Italia',
          code: 'IT-VRN-RAIL',
          location: { lat: 45.438, lng: 10.992 },
        },
        distanceKm: railEuScanMedKm,
        typicalDurationLabel: '34–42 horas',
        typicalDurationHours: 38,
        unitCapacityLabel: 'Tren bloque P400 / RoLa autopista rodante (~85 TEU)',
        tradeShareLabel: 'Mayor eje europeo norte-sur con cruce alpino del Paso del Brennero',
        frequencyLabel: 'Salidas diarias multi-operador',
        keyCargoes: ['Papel y madera nórdica', 'Maquinaria alemana', 'Semirremolques P400', 'Agroindustria italiana'],
        chokepointIds: [],
        waypoints: [
          { name: 'Hamburgo Maschen Rbf', role: 'Mayor estación de clasificación ferroviaria de Europa', location: { lat: 53.39, lng: 10.05 } },
          { name: 'Paso del Brennero (Alps 1.370 m)', role: 'Cruce alpino Austria–Italia (futuro Túnel Base de 64 km)', location: { lat: 47.002, lng: 11.506 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Las rampas alpinas del Brennero requieren doble tracción de locomotoras hasta la apertura del nuevo Túnel Base del Brennero.',
        didacticNote: 'Muestra el concepto de "Autopista Ferroviaria" (subir semirremolques enteros al tren) para descarbonizar el tráfico pesado a través de los Alpes.',
        pathCoordinates: railEuScanMedPath,
      },
      {
        id: 'rail-eu-danube-turkey',
        code: 'RAIL-BALKAN-MIDDLE',
        name: 'Corredor Ferroviario Rin–Danubio–Estambul (Alternativa Corredor Medio)',
        shortName: 'Rin–Danubio–Estambul (Duisburg–Viena–Estambul)',
        mode: 'rail',
        regionLabel: 'Alemania → Austria → Hungría → Balcanes → Turquía',
        origin: {
          name: 'Duisburg Intermodal Terminal (DIT)',
          city: 'Duisburg',
          country: 'Alemania',
          code: 'DE-DUI-DIT',
          location: { lat: 51.404, lng: 6.728 },
        },
        destination: {
          name: 'Terminal Ferroviaria Estambul Halkalı',
          city: 'Estambul',
          country: 'Turquía',
          code: 'TR-IST-RAIL',
          location: { lat: 41.008, lng: 28.978 },
        },
        distanceKm: railEuDanubeKm,
        typicalDurationLabel: '4,5–6 días (incluyendo aduana UE–Turquía)',
        typicalDurationHours: 120,
        unitCapacityLabel: 'Tren intermodal ancho estándar UIC (1435 mm) continuo',
        tradeShareLabel: 'Eje industrial UE–Turquía y enlace hacia el Corredor Medio (Cáucaso/Asia)',
        frequencyLabel: 'Múltiples circulaciones semanales',
        keyCargoes: ['Textil y confección', 'Automoción (fábricas Bursa/Mármara)', 'Electrodomésticos', 'Contenedores 45’ PW'],
        chokepointIds: ['chk-bosphorus'],
        waypoints: [
          { name: 'Terminal WienCont / Bilk Budapest', role: 'Hubs logísticos de Europa Central / Valle del Danubio', location: { lat: 47.497, lng: 19.04 } },
          { name: 'Estambul Halkalı / Túnel Marmaray', role: 'Conexión ferroviaria submarina bajo el Bósforo hacia Asia', location: { lat: 41.008, lng: 28.978 }, chokepointId: 'chk-bosphorus' },
        ],
        riskLevel: 'medium',
        riskSummary: 'Las esperas fronterizas entre Hungría–Serbia y Bulgaria–Turquía (Kapıkule) y obras en red balcánica ralentizan el tiempo puerta a puerta.',
        didacticNote: 'Conecta directamente en Estambul con el túnel ferroviario submarino Marmaray bajo el Bósforo, pieza clave del Corredor Medio entre Europa y China sin cruzar Rusia.',
        pathCoordinates: railEuDanubePath,
      },
      {
        id: 'rail-latam-brazil-santos',
        code: 'RAIL-BR-RUMO-SSZ',
        name: 'Corredor Ferroviario Agroindustrial Brasil (Mato Grosso → Puerto de Santos)',
        shortName: 'Ferrovía Agro Brasil (Rondonópolis–Puerto de Santos)',
        mode: 'rail',
        regionLabel: 'Centro-Oeste Brasil → São Paulo → Atlántico',
        origin: {
          name: 'Terminal Ferroviária de Rondonópolis (TRO)',
          city: 'Rondonópolis',
          country: 'Brasil',
          code: 'BR-ROO-RAIL',
          location: { lat: -16.47, lng: -54.63 },
        },
        destination: {
          name: 'Puerto de Santos (Terminales Portuarias)',
          city: 'Santos',
          country: 'Brasil',
          code: 'BRSSZ',
          location: { lat: -23.961, lng: -46.328 },
        },
        distanceKm: railBrazilKm,
        typicalDurationLabel: '48–64 horas',
        typicalDurationHours: 56,
        unitCapacityLabel: 'Tren unitario de hasta 120 vagones granel (~11.000 t útiles)',
        tradeShareLabel: 'Principal arteria ferroviaria exportadora de grano y azúcar de Sudamérica',
        frequencyLabel: 'Múltiples trenes pesados diarios',
        keyCargoes: ['Soja y maíz de exportación', 'Azúcar', 'Fertilizantes (retorno)', 'Celulosa y contenedores'],
        chokepointIds: [],
        waypoints: [
          { name: 'Terminal Itirapina / Campinas', role: 'Interconexión ferroviaria del estado de São Paulo hacia la Sierra del Mar', location: { lat: -22.25, lng: -47.82 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Descenso pronunciado por la Serra do Mar hacia el Puerto de Santos; congestión estacional entre febrero y julio en época de zafra.',
        didacticNote: 'Demuestra cómo el ferrocarril de gran capacidad sustituye a cientos de camiones bitrenes en distancias superiores a 1.500 km para exportar materias primas al puerto.',
        pathCoordinates: railBrazilPath,
      },
      {
        id: 'rail-latam-mexico-tehuantepec',
        code: 'RAIL-MX-CIIT',
        name: 'Corredor Interoceánico del Istmo de Tehuantepec (Pacífico ↔ Golfo)',
        shortName: 'Istmo de Tehuantepec (Salina Cruz–Coatzacoalcos)',
        mode: 'rail',
        regionLabel: 'Oaxaca (Pacífico) ↔ Veracruz (Golfo de México)',
        origin: {
          name: 'Puerto y Terminal de Salina Cruz',
          city: 'Salina Cruz',
          country: 'México',
          code: 'MXSCX',
          location: { lat: 16.17, lng: -95.2 },
        },
        destination: {
          name: 'Puerto y Terminal de Coatzacoalcos',
          city: 'Coatzacoalcos',
          country: 'México',
          code: 'MXCOA',
          location: { lat: 18.14, lng: -94.43 },
        },
        distanceKm: railMexicoKm,
        typicalDurationLabel: '7–10 horas (cruce ferroviario puerto a puerto)',
        typicalDurationHours: 8.5,
        unitCapacityLabel: 'Tren intermodal estándar norteamericano (ancho 1435 mm)',
        tradeShareLabel: 'Puente terrestre estratégico alternativo al Canal de Panamá',
        frequencyLabel: 'Servicios ferroviarios intermodales regulares en expansión',
        keyCargoes: ['Contenedores interoceánicos', 'Automóviles', 'Químicos y petroquímica', 'Manufactura regional'],
        chokepointIds: [],
        waypoints: [
          { name: 'Matías Romero / Medias Aguas', role: 'Estación central de tracción y cruce del Istmo mexicano', location: { lat: 16.87, lng: -95.04 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Su competitividad depende de la rapidez de descarga buque–tren en ambos puertos para competir frente al tránsito directo en Panamá.',
        didacticNote: 'Caso práctico de "puente terrestre corto" (landbridge de ~300 km): dos operaciones portuarias + ferrocarril corto frente a las esclusas saturadas de Panamá.',
        pathCoordinates: railMexicoPath,
      },
      {
        id: 'rail-latam-argentina-rosario',
        code: 'RAIL-AR-BELGRANO',
        name: 'Corredor Ferroviario Pampeano–Gran Rosario (Córdoba → Terminales Paraná)',
        shortName: 'Corredor Ferroviario Rosario (Córdoba–Puerto Rosario)',
        mode: 'rail',
        regionLabel: 'Interior Argentino → Hidrovía Paraná–Paraguay',
        origin: {
          name: 'Nodos Agroindustriales de Córdoba',
          city: 'Córdoba',
          country: 'Argentina',
          code: 'AR-COR-RAIL',
          location: { lat: -31.42, lng: -64.18 },
        },
        destination: {
          name: 'Complejo Portuario Gran Rosario (Río Paraná)',
          city: 'Rosario',
          country: 'Argentina',
          code: 'ARROS',
          location: { lat: -32.946, lng: -60.639 },
        },
        distanceKm: railArgentinaKm,
        typicalDurationLabel: '12–16 horas',
        typicalDurationHours: 14,
        unitCapacityLabel: 'Formaciones trocha ancha (1676 mm) y métrica (1000 mm · ~4.000 t)',
        tradeShareLabel: 'Converge en uno de los mayores complejos agroexportadores de soja/maíz del mundo',
        frequencyLabel: 'Salidas diarias en campaña agrícola',
        keyCargoes: ['Harina y aceite de soja', 'Maíz y trigo', 'Contenedores industriales', 'Minería andina'],
        chokepointIds: [],
        waypoints: [
          { name: 'Villa María / Cañada de Gómez', role: 'Consolidación pampeana hacia terminales portuarias fluvio-marítimas', location: { lat: -32.41, lng: -63.24 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'La histórica coexistencia de tres trochas ferroviarias en Argentina (1676, 1435 y 1000 mm) impide la interoperabilidad directa entre líneas.',
        didacticNote: 'Excelente ejemplo de intermodalidad río–mar–tren: los buques oceánicos Panamax suben 400 km por el río Paraná hasta Rosario para cargar grano traído por tren y camión.',
        pathCoordinates: railArgentinaPath,
      },
      {
        id: 'road-eu-atlantic-hgv',
        code: 'ROAD-EU-ATL',
        name: 'Corredor Carretero Atlántico HGV (Algeciras–Madrid–Irún–París–Rotterdam)',
        shortName: 'Carretera Atlántica (Algeciras–Madrid–Irún–Rotterdam)',
        mode: 'road',
        regionLabel: 'Sur de España → Madrid → País Vasco → Francia → Benelux',
        origin: {
          name: 'Puerto / ZAL Bahía de Algeciras',
          city: 'Algeciras',
          country: 'España',
          code: 'ES-ALG-LOG',
          location: { lat: 36.131, lng: -5.448 },
        },
        destination: {
          name: 'Distripark Maasvlakte / Rotterdam',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        distanceKm: 2340,
        typicalDurationLabel: '44–52 h (1 conductor con descansos · ~31 h doble tripulación)',
        typicalDurationHours: 48,
        unitCapacityLabel: 'Tráiler Lona Tautliner / Frigo FTL · 24 t útiles / 33 europalés',
        tradeShareLabel: 'Principal autopista logística atlántica entre la Península Ibérica y el Benelux',
        frequencyLabel: 'Flujo diario constante (>10.000 HGV/día en Biriatou)',
        keyCargoes: ['Automoción y recambios', 'Horticultura y frío', 'Importación marítima Ro-Ro Marruecos/Algeciras'],
        chokepointIds: ['chk-irun'],
        waypoints: [
          { name: 'Madrid Centro Transporte Coslada', role: 'Plataforma central de consolidación y relevo de tractoras', location: { lat: 40.416, lng: -3.703 } },
          { name: 'Área HGV Irún / Biriatou (AP-8 / A-63)', role: '1.er descanso diario 11 h / paso fronterizo pirenaico atlántico', location: { lat: 43.342, lng: -1.789 }, chokepointId: 'chk-irun' },
          { name: 'Hub Tours / París Sur (A-10)', role: '2.º descanso reglamentario Reg. 561/2006 y cross-dock', location: { lat: 48.856, lng: 2.352 } },
        ],
        riskLevel: 'nominal',
        riskSummary: 'Congestión recurrente en la frontera de Biriatou por restricciones dominicales en Francia y controles en peajes de Burdeos/París.',
        didacticNote: 'Muestra el enlace directo entre el tráfico Ro-Ro procedente de Tánger Med/Algeciras y los centros logísticos del Benelux mediante tracción continua por carretera.',
        pathCoordinates: roadEuAtlanticPath,
      },
      {
        id: 'road-eu-rhine-alpine',
        code: 'ROAD-EU-ALPS',
        name: 'Autopista Logística Rin–Alpino (Rotterdam–Basilea–San Gotardo–Milán)',
        shortName: 'Eje Rin–Alpino HGV (Rotterdam–San Gotardo–Milán)',
        mode: 'road',
        regionLabel: 'Países Bajos → Alemania → Suiza → Norte de Italia',
        origin: {
          name: 'Puerto de Rotterdam / Distriparks',
          city: 'Rotterdam',
          country: 'Países Bajos',
          code: 'NLRTM',
          location: { lat: 51.948, lng: 4.143 },
        },
        destination: {
          name: 'Polígonos Logísticos del Gran Milán (Lombardía)',
          city: 'Milán',
          country: 'Italia',
          code: 'IT-MIL-LOG',
          location: { lat: 45.464, lng: 9.19 },
        },
        distanceKm: 1065,
        typicalDurationLabel: '21–25 h (incluye descanso diario 11 h + paso alpino/aduana suiza)',
        typicalDurationHours: 23,
        unitCapacityLabel: 'Tráiler Euro 6 · máx. 40 t MMA (peaje LSVA por km en Suiza)',
        tradeShareLabel: 'Corredor industrial más denso de Europa ("Banana Azul" europea)',
        frequencyLabel: 'Tráfico ininterrumpido día y noche (salvo prohibición nocturna en Suiza)',
        keyCargoes: ['Química y farmacia (Basilea)', 'Maquinaria alemana', 'Moda y diseño italiano', 'Alimentación'],
        chokepointIds: [],
        waypoints: [
          { name: 'Duisburg / Valle del Ruhr', role: 'Cinturón industrial alemán (autopista A-3)', location: { lat: 51.404, lng: 6.728 } },
          { name: 'Basilea / Aduana Suiza (Weil am Rhein)', role: 'Despacho T1/T2 (Suiza fuera de la UE) + prohibición nocturna 22h–05h', location: { lat: 47.559, lng: 7.588 } },
          { name: 'Túnel del San Gotardo (16,9 km)', role: 'Cuello de botella alpino regulado por dosificación de camiones', location: { lat: 46.555, lng: 8.591 } },
        ],
        riskLevel: 'medium',
        riskSummary: 'Suiza prohíbe circular camiones de 22:00 a 05:00 h y grava fuertemente la carretera (LSVA) para forzar el paso al tren (Alptransit).',
        didacticNote: 'Caso único de política de transporte: cómo un país (Suiza) usa peajes por tonelada-km y prohibición nocturna para proteger los Alpes transfiriendo camiones al ferrocarril.',
        pathCoordinates: roadEuRhineAlpinePath,
      },
      {
        id: 'road-eu-balkans-turkey',
        code: 'ROAD-EU-TR-E80',
        name: 'Corredor Carretero Trans-Balcánico / Anatolia (Fráncfort–Viena–Sofía–Estambul)',
        shortName: 'Trans-Balcánico HGV (Fráncfort–Sofía–Estambul)',
        mode: 'road',
        regionLabel: 'Alemania → Austria → Hungría → Serbia → Bulgaria → Turquía',
        origin: {
          name: 'GVZ & Hubs Industriales Rhein-Main (Fráncfort)',
          city: 'Fráncfort',
          country: 'Alemania',
          code: 'DE-FRA-LOG',
          location: { lat: 50.033, lng: 8.538 },
        },
        destination: {
          name: 'Zonas Industriales y Logísticas de Estambul',
          city: 'Estambul',
          country: 'Turquía',
          code: 'TR-IST-LOG',
          location: { lat: 41.008, lng: 28.978 },
        },
        distanceKm: 2290,
        typicalDurationLabel: '48–62 h (muy sensible a colas aduaneras en Kapıkule / Serbia)',
        typicalDurationHours: 54,
        unitCapacityLabel: 'Tráiler Mega 100 m³ / FTL lona · 24 t útiles',
        tradeShareLabel: 'Principal vía terrestre del nearshoring textil y automotriz Turquía–UE',
        frequencyLabel: 'Miles de camiones diarios',
        keyCargoes: ['Textil fast-fashion', 'Autopartes y cableado', 'Electrodomésticos', 'Fruta y verdura turca'],
        chokepointIds: ['chk-bosphorus'],
        waypoints: [
          { name: 'Budapest / Horgoš (Frontera UE–Serbia)', role: '1.er control fronterizo exterior Schengen + descanso Reg. 561/2006', location: { lat: 47.497, lng: 19.04 } },
          { name: 'Kapıkule / Kapitan Andreevo (Frontera Bulgaria–Turquía)', role: '2.º paso terrestre más transitado del mundo (colas de 10–36 h frecuentes)', location: { lat: 41.716, lng: 26.354 } },
        ],
        riskLevel: 'high',
        riskSummary: 'Las fronteras exteriores de la UE (Hungría–Serbia y Bulgaria–Turquía) provocan demoras imprevisibles de 12 a 36 horas que obligan a alternar con ferry Ro-Ro Trieste–Estambul.',
        didacticNote: 'Compara en clase el tiempo real en carretera vs tiempo oculto en aduanas exteriores de la UE, origen del éxito de las autopistas del mar Ro-Ro entre Italia y Turquía.',
        pathCoordinates: roadEuBalkansPath,
      },
      {
        id: 'road-latam-mercosur-andes',
        code: 'ROAD-LATAM-BIOCEANICO',
        name: 'Corredor Bioceánico Mercosur–Andes (São Paulo–Buenos Aires–Santiago)',
        shortName: 'Corredor Bioceánico (São Paulo–Buenos Aires–Santiago)',
        mode: 'road',
        regionLabel: 'Brasil → Argentina → Cordillera de los Andes → Chile',
        origin: {
          name: 'Cinturón Logístico del Gran São Paulo',
          city: 'São Paulo',
          country: 'Brasil',
          code: 'BR-SAO-LOG',
          location: { lat: -23.55, lng: -46.633 },
        },
        destination: {
          name: 'Centros Logísticos de Santiago / Puerto San Antonio',
          city: 'Santiago',
          country: 'Chile',
          code: 'CL-SCL-LOG',
          location: { lat: -33.448, lng: -70.669 },
        },
        distanceKm: 3320,
        typicalDurationLabel: '5,5–7,5 días (descansos de conducción + aduanas Brasil/Arg/Chile)',
        typicalDurationHours: 148,
        unitCapacityLabel: 'Semirremolque sider / furgón refrigerado (~26–28 t útiles)',
        tradeShareLabel: 'Eje terrestre integrador del Cono Sur entre el Atlántico y el Pacífico',
        frequencyLabel: 'Circulación diaria de flotas internacionales Mercosur (MIC/DTA)',
        keyCargoes: ['Carne brasileña/argentina (Reefer)', 'Autopartes y vehículos', 'Vino y salmón chileno', 'Químicos'],
        chokepointIds: ['chk-libertadores'],
        waypoints: [
          { name: 'Paso Uruguayana / Paso de los Libres', role: 'Aduana Brasil–Argentina sobre el río Uruguay', location: { lat: -29.754, lng: -57.088 } },
          { name: 'Buenos Aires / Hub Zarate', role: 'Relevo logístico y descanso obligatorio antes de cruzar la pampa', location: { lat: -34.603, lng: -58.381 } },
          { name: 'Paso Internacional Los Libertadores (3.200 m)', role: 'Cruce andino Argentina–Chile · Control fitosanitario SAG y riesgo de nieve', location: { lat: -32.826, lng: -70.082 }, chokepointId: 'chk-libertadores' },
        ],
        riskLevel: 'medium',
        riskSummary: 'Cierres invernales del Paso Los Libertadores (jun–sep) y estrictas inspecciones aduaneras y fitosanitarias en tres fronteras nacionales.',
        didacticNote: 'A diferencia del espacio Schengen europeo sin fronteras, un camión de São Paulo a Santiago atraviesa dos fronteras aduaneras completas y un puerto de montaña a 3.200 m de altitud.',
        pathCoordinates: roadLatamMercosurPath,
      },
      {
        id: 'air-transatlantic-eu-us',
        code: 'AIR-AMS-ORD',
        name: 'Puente Aéreo Transatlántico Carga (Europa–Medio Oeste EE. UU.)',
        shortName: 'Transatlántico Carga (Ámsterdam–Chicago)',
        mode: 'air',
        regionLabel: 'Europa del Norte → Atlántico Norte → Medio Oeste EE. UU.',
        origin: {
          name: 'Aeropuerto de Ámsterdam-Schiphol (Cargo Hub)',
          city: 'Ámsterdam',
          country: 'Países Bajos',
          code: 'AMS',
          location: { lat: 52.308, lng: 4.764 },
        },
        destination: {
          name: 'Chicago O’Hare International Airport (Cargo City)',
          city: 'Chicago',
          country: 'Estados Unidos',
          code: 'ORD',
          location: { lat: 41.974, lng: -87.907 },
        },
        distanceKm: 6630,
        typicalDurationLabel: '8,5–10 h de vuelo (sin escalas técnicas)',
        typicalDurationHours: 9.5,
        unitCapacityLabel: 'Boeing 747-400F/8F (~115–134 t) + alta capacidad Belly wide-body',
        tradeShareLabel: 'Mayor densidad mundial de bodega de pasajeros (Belly Cargo) + cargueros',
        frequencyLabel: 'Decenas de vuelos diarios',
        keyCargoes: ['Productos farmacéuticos (CEIV)', 'Repuestos aeroespaciales/automotrices', 'Maquinaria de precisión', 'Flores'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Corredor de altísima fiabilidad; el tiempo en vuelo hacia el Oeste es ~1 h superior que hacia el Este por la corriente en chorro (Jet Stream).',
        didacticNote: 'Ilustra cómo en corredores con decenas de vuelos diarios de pasajeros, más del 60% de la carga aérea viaja en la panza de aviones comerciales (Belly Cargo) y no en cargueros puros.',
        pathCoordinates: airTransatlanticPath,
      },
      {
        id: 'air-latam-miami-flowers',
        code: 'AIR-BOG-MIA',
        name: 'Corredor Aéreo Perecederos Andinos–Hub Miami (Puerta de las Américas)',
        shortName: 'Perecederos LatAm–EE. UU. (Bogotá–Miami)',
        mode: 'air',
        regionLabel: 'Colombia / Ecuador → Caribe → Florida (EE. UU.)',
        origin: {
          name: 'Aeropuerto Internacional El Dorado (Bogotá)',
          city: 'Bogotá',
          country: 'Colombia',
          code: 'BOG',
          location: { lat: 4.7016, lng: -74.1469 },
        },
        destination: {
          name: 'Miami International Airport (#1 Carga Internacional EE. UU.)',
          city: 'Miami',
          country: 'Estados Unidos',
          code: 'MIA',
          location: { lat: 25.7959, lng: -80.287 },
        },
        distanceKm: 2435,
        typicalDurationLabel: '3,5–4,5 h de vuelo (enfriamiento en vacío precarga)',
        typicalDurationHours: 4,
        unitCapacityLabel: 'Boeing 767-300F (~54 t) / B777F · Flota dedicada en frío',
        tradeShareLabel: 'Miami recibe >85% de las flores frescas importadas por EE. UU. desde Colombia/Ecuador',
        frequencyLabel: '>15 vuelos cargueros diarios (picos x3 en San Valentín y Día de la Madre)',
        keyCargoes: ['Flores frescas cortadas (2–4 °C)', 'Espárragos y berries', 'Farma', 'Retorno e-commerce/electrónica'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Operación crítica de cadena de frío continua (Cold Chain) e inspección fitosanitaria USDA en pistas de Miami.',
        didacticNote: 'Ejemplo perfecto de desbalance direccional en carga aérea: aviones cargueros suben llenos de flores frescas al Norte y retornan al Sur con paquetería, repuestos y tecnología.',
        pathCoordinates: airLatamMiamiPath,
      },
      {
        id: 'sea-europe-africa-west',
        code: 'SEA-EU-WAF',
        name: 'Autopista Marítima Europa–África Occidental (Antuerp–Lagos)',
        shortName: 'Europa–África Occidental (Antuerp–Lagos)',
        mode: 'sea',
        regionLabel: 'Europa del Norte → Golfo de Guinea',
        origin: { name: 'Puerto de Amberes-Brujas', city: 'Amberes', country: 'Bélgica', code: 'BEANR', location: { lat: 51.221, lng: 4.405 } },
        destination: { name: 'Puerto de Lagos (Apapa/Lekki)', city: 'Lagos', country: 'Nigeria', code: 'NGLOS', location: { lat: 6.454, lng: 3.39 } },
        distanceKm: 5890,
        typicalDurationLabel: '14–18 días',
        typicalDurationHours: 380,
        unitCapacityLabel: 'Portacontenedores Feeder / WAFmax 4.500 TEU',
        tradeShareLabel: 'Principal arteria de manufacturas y bienes de equipo hacia África Occidental',
        frequencyLabel: 'Servicios semanales regulares',
        keyCargoes: ['Maquinaria', 'Vehículos usados', 'Alimentación envasada', 'Hidrocarburos (retorno)'],
        chokepointIds: ['chk-gibraltar'],
        waypoints: [{ name: 'Estrecho de Gibraltar', role: 'Salida hacia Atlántico Sur', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' }],
        riskLevel: 'medium',
        riskSummary: 'Riesgo de piratería en el Golfo de Guinea y congestión en terminales de descarga en Lagos.',
        didacticNote: 'Muestra los desafíos logísticos de los puertos de África Occidental y la necesidad de buques con grúas propias (geared vessels).',
        pathCoordinates: [{ lat: 51.221, lng: 4.405 }, { lat: 35.96, lng: -5.5 }, { lat: 10.0, lng: -15.0 }, { lat: 6.454, lng: 3.39 }]
      },
      {
        id: 'sea-asia-australia',
        code: 'SEA-FE-AUS',
        name: 'Corredor Marítimo Asia–Australia (Shanghai–Sydney)',
        shortName: 'Asia–Australia (Shanghai–Sydney)',
        mode: 'sea',
        regionLabel: 'China Oriental → Mar de China Meridional → Sídney',
        origin: { name: 'Puerto de Shanghái', city: 'Shanghái', country: 'China', code: 'CNSGH', location: { lat: 31.23, lng: 121.47 } },
        destination: { name: 'Puerto Botany (Sídney)', city: 'Sídney', country: 'Australia', code: 'AUSYD', location: { lat: -33.98, lng: 151.21 } },
        distanceKm: 8920,
        typicalDurationLabel: '12–15 días',
        typicalDurationHours: 320,
        unitCapacityLabel: 'Neo-Panamax 8.000–10.000 TEU',
        tradeShareLabel: 'Columna vertebral comercial Asia-Pacífico sur',
        frequencyLabel: 'Salidas diarias múltiples',
        keyCargoes: ['Electrónica', 'Maquinaria minera', 'Bienes de consumo', 'Minerales (retorno)'],
        chokepointIds: ['chk-malacca'],
        waypoints: [{ name: 'Estrecho de Malaca / Indonesia', role: 'Paso hacia Oceanía', location: { lat: -2.0, lng: 105.0 }, chokepointId: 'chk-malacca' }],
        riskLevel: 'nominal',
        riskSummary: 'Navegación estable por el Pacífico Sur y archipiélagos indonesios.',
        didacticNote: 'Esencial para entender el intercambio de manufacturas asiáticas por materias primas y recursos mineros australianos.',
        pathCoordinates: [{ lat: 31.23, lng: 121.47 }, { lat: 1.26, lng: 103.8 }, { lat: -10.0, lng: 125.0 }, { lat: -33.98, lng: 151.21 }]
      },
      {
        id: 'sea-transpacific-south',
        code: 'SEA-SIN-AKL',
        name: 'Corredor Marítimo Singapur–Nueva Zelanda',
        shortName: 'Singapur–Nueva Zelanda (Auckland)',
        mode: 'sea',
        regionLabel: 'Singapur → Mar de Tasmania → Auckland',
        origin: { name: 'Puerto de Singapur', city: 'Singapur', country: 'Singapur', code: 'SGSIN', location: { lat: 1.29, lng: 103.85 } },
        destination: { name: 'Puerto de Auckland (Waikato)', city: 'Auckland', country: 'Nueva Zelanda', code: 'NZAKL', location: { lat: -36.84, lng: 174.76 } },
        distanceKm: 9450,
        typicalDurationLabel: '14–17 días',
        typicalDurationHours: 360,
        unitCapacityLabel: 'Feeder/Mid-size 4.000–6.000 TEU',
        tradeShareLabel: 'Conexión clave de la cadena de suministro neozelandesa con el hub de Singapur',
        frequencyLabel: 'Servicios semanales',
        keyCargoes: ['Lácteos y carne (Reefer)', 'Vinos', 'Maquinaria industrial', 'Electrónica'],
        chokepointIds: ['chk-malacca'],
        waypoints: [{ name: 'Singapur', role: 'Hub central de transbordo', location: { lat: 1.29, lng: 103.85 }, chokepointId: 'chk-malacca' }],
        riskLevel: 'nominal',
        riskSummary: 'Condiciones meteorológicas variables en el Mar de Tasmania durante el invierno austral.',
        didacticNote: 'Demuestra el papel de los pequeños estados insulares en las redes de transbordo global alimentadas por hubs primarios como Singapur.',
        pathCoordinates: [{ lat: 1.29, lng: 103.85 }, { lat: -15.0, lng: 165.0 }, { lat: -36.84, lng: 174.76 }]
      },
      {
        id: 'sea-med-black-grain',
        code: 'SEA-MED-BLK-GRN',
        name: 'Corredor Agroalimentario Mar Negro–Mediterráneo (Odessa–Génova)',
        shortName: 'Grano Mar Negro–Génova',
        mode: 'sea',
        regionLabel: 'Ucrania / Mar Negro → Bósforo → Italia',
        origin: { name: 'Puerto de Odessa', city: 'Odessa', country: 'Ucrania', code: 'UAODS', location: { lat: 46.48, lng: 30.73 } },
        destination: { name: 'Puerto de Génova', city: 'Génova', country: 'Italia', code: 'ITGOA', location: { lat: 44.405, lng: 8.946 } },
        distanceKm: 2450,
        typicalDurationLabel: '4–5 días',
        typicalDurationHours: 100,
        unitCapacityLabel: 'Granelero Handysize / Supramax (35.000–55.000 DWT)',
        tradeShareLabel: 'Exportación masiva de cereales y oleaginosas hacia Europa meridional',
        frequencyLabel: 'Rotaciones frecuentes según corredores humanitarios y de seguridad',
        keyCargoes: ['Trigo', 'Maíz', 'Aceite de girasol', 'Cebada'],
        chokepointIds: ['chk-bosphorus'],
        waypoints: [{ name: 'Estrecho del Bósforo', role: 'Acceso obligatorio al Mediterráneo', location: { lat: 41.12, lng: 29.075 }, chokepointId: 'chk-bosphorus' }],
        riskLevel: 'high',
        riskSummary: 'Vigilancia militar y riesgo de minas flotantes en el Mar Negro.',
        didacticNote: 'Clave para estudiar la seguridad alimentaria internacional y el impacto de los conflictos bélicos en los precios mundiales del grano.',
        pathCoordinates: [{ lat: 46.48, lng: 30.73 }, { lat: 41.12, lng: 29.075 }, { lat: 38.0, lng: 18.0 }, { lat: 44.405, lng: 8.946 }]
      },
      {
        id: 'sea-india-europe',
        code: 'SEA-IND-EUR',
        name: 'Corredor Marítimo India–Europa (Nhava Sheva–Rotterdam)',
        shortName: 'India–Europa (vía Suez)',
        mode: 'sea',
        regionLabel: 'India Occidental → Mar Arábigo → Suez → Rotterdam',
        origin: { name: 'Puerto Jawaharlal Nehru (Nhava Sheva)', city: 'Mumbai', country: 'India', code: 'INNSK', location: { lat: 18.95, lng: 72.95 } },
        destination: { name: 'Puerto de Rotterdam', city: 'Rotterdam', country: 'Países Bajos', code: 'NLRTM', location: { lat: 51.948, lng: 4.143 } },
        distanceKm: 11200,
        typicalDurationLabel: '18–22 días',
        typicalDurationHours: 480,
        unitCapacityLabel: 'Neo-Panamax 8.000–14.000 TEU',
        tradeShareLabel: 'Eje exportador textil, farmacéutico y tecnológico indio hacia Europa',
        frequencyLabel: 'Salidas semanales garantizadas',
        keyCargoes: ['Textil y confección', 'Farma genérica', 'Química fina', 'Autopartes'],
        chokepointIds: ['chk-babelmandeb', 'chk-suez'],
        waypoints: [
          { name: 'Bab el-Mandeb', role: 'Entrada Mar Rojo', location: { lat: 12.585, lng: 43.33 }, chokepointId: 'chk-babelmandeb' },
          { name: 'Canal de Suez', role: 'Paso interoceánico', location: { lat: 30.585, lng: 32.345 }, chokepointId: 'chk-suez' }
        ],
        riskLevel: 'high',
        riskSummary: 'Sujeto a alertas de seguridad en el Mar Rojo y el desvío opcional por el Cabo de Buena Esperanza.',
        didacticNote: 'Permite analizar el crecimiento de India como taller manufacturero alternativo y su dependencia de las rutas de Suez.',
        pathCoordinates: [{ lat: 18.95, lng: 72.95 }, { lat: 12.58, lng: 43.33 }, { lat: 30.58, lng: 32.345 }, { lat: 51.948, lng: 4.143 }]
      },
      {
        id: 'sea-intra-asia',
        code: 'SEA-INTRA-ASIA',
        name: 'Arteria de Contenedores Intra-Asia (Singapur–Busan–Tokio)',
        shortName: 'Intra-Asia (Singapur–Busan–Tokio)',
        mode: 'sea',
        regionLabel: 'ASEAN → Mar de China Oriental → Japón',
        origin: { name: 'Puerto de Singapur', city: 'Singapur', country: 'Singapur', code: 'SGSIN', location: { lat: 1.29, lng: 103.85 } },
        destination: { name: 'Puerto de Tokio', city: 'Tokio', country: 'Japón', code: 'JPTKO', location: { lat: 35.62, lng: 139.77 } },
        distanceKm: 5300,
        typicalDurationLabel: '7–9 días',
        typicalDurationHours: 190,
        unitCapacityLabel: 'Feeder/Container 3.000–7.000 TEU',
        tradeShareLabel: 'El mayor volumen mundial de comercio intermedio y de componentes electrónicos',
        frequencyLabel: 'Salidas diarias múltiples',
        keyCargoes: ['Semiconductores', 'Componentes electrónicos', 'Acero', 'Bienes de consumo'],
        chokepointIds: ['chk-malacca'],
        waypoints: [{ name: 'Estrecho de Singapur / Malaca', role: 'Hub troncal', location: { lat: 1.264, lng: 103.84 }, chokepointId: 'chk-malacca' }],
        riskLevel: 'nominal',
        riskSummary: 'Alta densidad de tráfico marítimo comercial y pesquero en los mares de China Oriental y Meridional.',
        didacticNote: 'Ilustra el concepto de cadena de valor fragmentada: un microchip cruza el mar varias veces entre Corea, Taiwán, Japón y China antes de ensamblarse.',
        pathCoordinates: [{ lat: 1.29, lng: 103.85 }, { lat: 22.0, lng: 114.0 }, { lat: 35.1, lng: 129.0 }, { lat: 35.62, lng: 139.77 }]
      },
      {
        id: 'sea-us-gulf-europe',
        code: 'SEA-USG-EUR',
        name: 'Corredor Energético y Granelero Golfo de México–Europa (Houston–Rotterdam)',
        shortName: 'Houston–Rotterdam (Energía y Grano)',
        mode: 'sea',
        regionLabel: 'Golfo de México (Texas) → Atlántico Norte → Róterdam',
        origin: { name: 'Puerto de Houston', city: 'Houston', country: 'Estados Unidos', code: 'USHOU', location: { lat: 29.76, lng: -95.36 } },
        destination: { name: 'Puerto de Rotterdam', city: 'Rotterdam', country: 'Países Bajos', code: 'NLRTM', location: { lat: 51.948, lng: 4.143 } },
        distanceKm: 8150,
        typicalDurationLabel: '12–15 días',
        typicalDurationHours: 320,
        unitCapacityLabel: 'Aframax / Suezmax / Portacontenedores 6.000 TEU',
        tradeShareLabel: 'Suministro estratégico de GNL, petróleo de esquisto y petroquímica hacia Europa',
        frequencyLabel: 'Flujo continuo de buques tanque y gaseros',
        keyCargoes: ['Gas Natural Licuado (GNL)', 'Petróleo crudo WTI', 'Polímeros y plásticos', 'Soja y maíz'],
        chokepointIds: [],
        waypoints: [{ name: 'Atlántico Norte Central', role: 'Ruta ortodrómica', location: { lat: 40.0, lng: -45.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Riesgo estacional de huracanes en el Golfo de México durante el verano/otoño.',
        didacticNote: 'Muestra el cambio en los flujos energéticos globales tras el aumento de exportaciones de GNL y crudo desde EE. UU. hacia Europa.',
        pathCoordinates: [{ lat: 29.76, lng: -95.36 }, { lat: 25.0, lng: -85.0 }, { lat: 42.0, lng: -35.0 }, { lat: 51.948, lng: 4.143 }]
      },
      {
        id: 'sea-arabian-sea-africa',
        code: 'SEA-ARB-AFR',
        name: 'Corredor Marítimo Golfo Pérsico–África Oriental (Jebel Ali–Mombasa)',
        shortName: 'Dubai–Mombasa (África Oriental)',
        mode: 'sea',
        regionLabel: 'Emiratos Árabes → Mar Arábigo → Kenia',
        origin: { name: 'Puerto de Jebel Ali (Dubái)', city: 'Dubái', country: 'Emiratos Árabes Unidos', code: 'AEJEA', location: { lat: 25.01, lng: 55.06 } },
        destination: { name: 'Puerto de Mombasa', city: 'Mombasa', country: 'Kenia', code: 'KEMPM', location: { lat: -4.04, lng: 39.66 } },
        distanceKm: 3980,
        typicalDurationLabel: '8–10 días',
        typicalDurationHours: 210,
        unitCapacityLabel: 'Feeder / Handy Container 2.500–4.500 TEU',
        tradeShareLabel: 'Principal enlace de importación de bienes de consumo y reexportación desde el hub de Dubai',
        frequencyLabel: 'Servicios semanales regulares',
        keyCargoes: ['Bienes de consumo', 'Electrónica', 'Material de construcción', 'Refinados de petróleo'],
        chokepointIds: ['chk-hormuz'],
        waypoints: [{ name: 'Estrecho de Ormuz / Golfo de Omán', role: 'Salida del Golfo Pérsico', location: { lat: 25.0, lng: 58.0 }, chokepointId: 'chk-hormuz' }],
        riskLevel: 'medium',
        riskSummary: 'Vigilancia en el Mar Arábigo y zonas de tránsito con piratería potencial en el Cuerno de África.',
        didacticNote: 'Destaca el papel de Dubai (Jebel Ali) como el gran redistribuidor comercial (hub) hacia los mercados emergentes del Este de África.',
        pathCoordinates: [{ lat: 25.01, lng: 55.06 }, { lat: 20.0, lng: 60.0 }, { lat: 5.0, lng: 50.0 }, { lat: -4.04, lng: 39.66 }]
      },
      {
        id: 'rail-india-dlc',
        code: 'RAIL-IND-WDFC',
        name: 'Corredor Ferroviario Dedicado de Carga India (Delhi–Mumbai DDFC)',
        shortName: 'Corredor Carga Dedicado India (Delhi–Mumbai)',
        mode: 'rail',
        regionLabel: 'Delhi NCR → Haryana → Gujarat → Mumbai (JNPT)',
        origin: { name: 'Dadri Logistics Terminal (Delhi NCR)', city: 'Delhi', country: 'India', code: 'INDAD', location: { lat: 28.56, lng: 77.55 } },
        destination: { name: 'JNPT Freight Village (Mumbai)', city: 'Mumbai', country: 'India', code: 'INNSK', location: { lat: 18.95, lng: 72.95 } },
        distanceKm: 1500,
        typicalDurationLabel: '24–30 horas',
        typicalDurationHours: 26,
        unitCapacityLabel: 'Tren eléctrico pesado doble pila (Double-Stack) · 1.500 t',
        tradeShareLabel: 'Autopista ferroviaria exclusiva para mercancías descongestionando la red mixta',
        frequencyLabel: 'Múltiples trenes diarios de alta velocidad comercial (75 km/h)',
        keyCargoes: ['Contenedores marítimos', 'Automoción', 'Perecederos en frío', 'Bienes de consumo'],
        chokepointIds: [],
        waypoints: [{ name: 'Hub de Palanpur (Gujarat)', role: 'Enlace industrial intermodal', location: { lat: 24.17, lng: 72.43 } }],
        riskLevel: 'nominal',
        riskSummary: 'Infraestructura moderna de ancho UIC electrificada dedicada 100% a carga.',
        didacticNote: 'Ejemplo clave de inversión en corredores exclusivos de mercancías (DDFC) para triplicar la velocidad media del transporte terrestre.',
        pathCoordinates: [{ lat: 28.56, lng: 77.55 }, { lat: 24.17, lng: 72.43 }, { lat: 18.95, lng: 72.95 }]
      },
      {
        id: 'rail-africa-tazara',
        code: 'RAIL-AFR-TAZARA',
        name: 'Ferrocarril TAZARA (Dar es Salaam–Kapiri Mposhi)',
        shortName: 'TAZARA (Tanzania–Zambia)',
        mode: 'rail',
        regionLabel: 'Océano Índico (Tanzania) → Zambia Central',
        origin: { name: 'Puerto de Dar es Salaam', city: 'Dar es Salaam', country: 'Tanzania', code: 'TZDAR', location: { lat: -6.82, lng: 39.28 } },
        destination: { name: 'Kapiri Mposhi Terminal', city: 'Kapiri Mposhi', country: 'Zambia', code: 'ZMKAP', location: { lat: -13.97, lng: 28.67 } },
        distanceKm: 1860,
        typicalDurationLabel: '3–5 días',
        typicalDurationHours: 90,
        unitCapacityLabel: 'Tren diésel convencional de carga y mineral (~30–40 vagones)',
        tradeShareLabel: 'Llave de salida al mar para los minerales y cobre de Zambia',
        frequencyLabel: 'Servicios regulares condicionados por mantenimiento',
        keyCargoes: ['Cobre y cobalto', 'Fertilizantes', 'Maíz y grano', 'Combustibles'],
        chokepointIds: [],
        waypoints: [{ name: 'Mbeya Terminal', role: 'Punto operativo altoandino tanzano', location: { lat: -8.9, lng: 33.45 } }],
        riskLevel: 'medium',
        riskSummary: 'Desafíos de mantenimiento de vía y disponibilidad de locomotoras en el corredor transafricano.',
        didacticNote: 'Ilustra la importancia geoestratégica de los corredores ferroviarios que comunican el interior mediterráneo africano con los puertos del Índico.',
        pathCoordinates: [{ lat: -6.82, lng: 39.28 }, { lat: -8.9, lng: 33.45 }, { lat: -13.97, lng: 28.67 }]
      },
      {
        id: 'rail-australia-trans',
        code: 'RAIL-AUS-TRANS',
        name: 'Ferrocarril Transaustraliano (Perth–Adelaida–Sídney)',
        shortName: 'Transaustraliano (Perth–Sídney)',
        mode: 'rail',
        regionLabel: 'Costa Oesta (Perth) → Nullarbor → Costa Este (Sídney)',
        origin: { name: 'Freight Terminal Kewdale (Perth)', city: 'Perth', country: 'Australia', code: 'AUPTH', location: { lat: -31.98, lng: 115.95 } },
        destination: { name: 'Terminal Intermodal Enfield (Sídney)', city: 'Sídney', country: 'Australia', code: 'AUSYD', location: { lat: -33.88, lng: 151.08 } },
        distanceKm: 4350,
        typicalDurationLabel: '65–75 horas',
        typicalDurationHours: 70,
        unitCapacityLabel: 'Tren de carga pesado transcontinental de 1.500–1.800 m',
        tradeShareLabel: 'Columna vertebral intermodal este-oeste de Australia',
        frequencyLabel: 'Servicios diarios express de contenedores',
        keyCargoes: ['Contenedores domésticos', 'Alimentos refrigerados', 'Bienes de consumo', 'Minerales'],
        chokepointIds: [],
        waypoints: [{ name: 'Nullarbor Plain Crossing', role: 'Tramo recto emblemático sin desvíos', location: { lat: -30.5, lng: 128.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Vastísimas distancias desérticas sin población y eventos ocasionales de inundación por lluvias estacionales.',
        didacticNote: 'Ejemplo clásico de trenes continentales de gran longitud (más de 1,5 km) que compiten con el transporte marítimo de cabotaje australiano.',
        pathCoordinates: [{ lat: -31.98, lng: 115.95 }, { lat: -30.5, lng: 128.0 }, { lat: -34.92, lng: 138.6 }, { lat: -33.88, lng: 151.08 }]
      },
      {
        id: 'rail-nordic-ore',
        code: 'RAIL-SUE-MALM',
        name: 'Línea del Hierro Nórdica Malmbanan (Kiruna–Narvik)',
        shortName: 'Malmbanan (Kiruna–Narvik)',
        mode: 'rail',
        regionLabel: 'Laponia Sueca → Fiordo de Narvik (Noruega)',
        origin: { name: 'Minas de LKAB (Kiruna)', city: 'Kiruna', country: 'Suecia', code: 'SEKRN', location: { lat: 67.85, lng: 20.22 } },
        destination: { name: 'Puerto de Narvik (Terminal de Mineral)', city: 'Narvik', country: 'Norway', code: 'NONVK', location: { lat: 68.43, lng: 17.42 } },
        distanceKm: 170,
        typicalDurationLabel: '3–4 horas',
        typicalDurationHours: 3.5,
        unitCapacityLabel: 'Tren de mineral pesado (Axminer) de 68 vagones · 8.600 t de carga útil',
        tradeShareLabel: 'Principal arteria europea de exportación de pellet de mineral de hierro libre de hielo',
        frequencyLabel: '10–12 trenes pesados diarios',
        keyCargoes: ['Pellets de mineral de hierro LKAB', 'Acero bruto'],
        chokepointIds: [],
        waypoints: [{ name: 'Frontera Suecia–Noruega (Riksgränsen)', role: 'Paso alpino ártico', location: { lat: 68.43, lng: 18.12 } }],
        riskLevel: 'nominal',
        riskSummary: 'Operación extrema en condiciones árticas bajo cero y fuertes nevadas invernales.',
        didacticNote: 'Muestra la máxima eficiencia en logística de graneles pesados sobre carril con pendientes controladas y descarga automatizada por volteo.',
        pathCoordinates: [{ lat: 67.85, lng: 20.22 }, { lat: 68.43, lng: 18.12 }, { lat: 68.43, lng: 17.42 }]
      },
      {
        id: 'rail-south-america-andean',
        code: 'RAIL-SAM-TRANSANDINO',
        name: 'Corredor Ferroviario Andino Central (Callao–Huancayo / Lima)',
        shortName: 'Ferrocarril Central Andino',
        mode: 'rail',
        regionLabel: 'Costa del Pacífico (Callao) → Cordillera de los Andes',
        origin: { name: 'Puerto del Callao', city: 'Callao', country: 'Perú', code: 'PECLL', location: { lat: -12.05, lng: -77.14 } },
        destination: { name: 'Centros Mineros de La Oroya / Huancayo', city: 'Huancayo', country: 'Perú', code: 'PEHYO', location: { lat: -12.06, lng: -75.21 } },
        distanceKm: 332,
        typicalDurationLabel: '12–16 horas (superando 4.781 m de altitud)',
        typicalDurationHours: 14,
        unitCapacityLabel: 'Tren diésel de montaña con tracción múltiple · ~1.200 t',
        tradeShareLabel: 'Salida de minerales andinos hacia el puerto de exportación',
        frequencyLabel: 'Servicios regulares mineros e intermitentes',
        keyCargoes: ['Zinc, cobre y plomo', 'Insumos mineros', 'Maquinaria pesada'],
        chokepointIds: ['chk-libertadores'],
        waypoints: [{ name: 'Estación Ticlio (Paso Abra 4.781 m)', role: 'Punto ferroviario más alto de América', location: { lat: -11.6, lng: -76.2 } }],
        riskLevel: 'medium',
        riskSummary: 'Desafíos extremos de altitud, pendientes pronunciadas del 4% y riesgos geológicos de deslizamientos.',
        didacticNote: 'Caso de estudio de ingeniería logística para superar barreras orográficas colosales (casi 4.800 m de altura en pocas horas de recorrido).',
        pathCoordinates: [{ lat: -12.05, lng: -77.14 }, { lat: -11.6, lng: -76.2 }, { lat: -12.06, lng: -75.21 }]
      },
      {
        id: 'road-asia-ah1',
        code: 'ROAD-AH1-ASEAN',
        name: 'Autopista Asiática AH1 (Bangkok–Kuala Lumpur–Singapur)',
        shortName: 'Red AH1 (Bangkok–Singapur)',
        mode: 'road',
        regionLabel: 'Tailandia → Malasia → Singapur',
        origin: { name: 'Centros Logísticos de Bangkok', city: 'Bangkok', country: 'Tailandia', code: 'THBKK', location: { lat: 13.75, lng: 100.5 } },
        destination: { name: 'Port of Singapore Logistics Parks', city: 'Singapur', country: 'Singapur', code: 'SGSIN', location: { lat: 1.29, lng: 103.85 } },
        distanceKm: 2150,
        typicalDurationLabel: '30–36 horas de ruta comercial',
        typicalDurationHours: 33,
        unitCapacityLabel: 'Tráiler FTL / Contenedor 40 pies',
        tradeShareLabel: 'Principal corredor carretero transfronterizo de la ASEAN',
        frequencyLabel: 'Flujo constante de camiones de carga internacional',
        keyCargoes: ['Electrónica', 'Autopartes', 'Alimentación', 'Textil y caucho'],
        chokepointIds: [],
        waypoints: [{ name: 'Frontera Sadao / Bukit Kayu Hitam', role: 'Paso aduanero Tailandia–Malasia', location: { lat: 6.51, lng: 100.42 } }],
        riskLevel: 'nominal',
        riskSummary: 'Trámite aduanero en fronteras nacionales y diferencias normativas de pesos y dimensiones.',
        didacticNote: 'Permite analizar los acuerdos de transporte transfronterizo en bloques comerciales emergentes (ASEAN Framework Agreement on the Facilitation of Goods in Transit).',
        pathCoordinates: [{ lat: 13.75, lng: 100.5 }, { lat: 7.0, lng: 100.0 }, { lat: 3.13, lng: 101.68 }, { lat: 1.29, lng: 103.85 }]
      },
      {
        id: 'road-africa-trans-saharan',
        code: 'ROAD-TAH2-TRANS',
        name: 'Autopista Transahariana (Argel–Lagos)',
        shortName: 'Transahariana (Argel–Lagos)',
        mode: 'road',
        regionLabel: 'Norte de África (Argelia) → Sahel → Golfo de Guinea (Nigeria)',
        origin: { name: 'Puerto de Argel', city: 'Argel', country: 'Argelia', code: 'DZALG', location: { lat: 36.75, lng: 3.05 } },
        destination: { name: 'Lagos Industrial Hub', city: 'Lagos', country: 'Nigeria', code: 'NGLOS', location: { lat: 6.45, lng: 3.39 } },
        distanceKm: 4500,
        typicalDurationLabel: '7–10 días de tránsito pesado',
        typicalDurationHours: 180,
        unitCapacityLabel: 'Camión rígido y tráiler de gran autonomía',
        tradeShareLabel: 'Eje norte-sur estratégico impulsado por la Unión Africana para el comercio continental',
        frequencyLabel: 'Tráfico de expediciones comerciales y transporte regional',
        keyCargoes: ['Manufacturas', 'Alimentos', 'Combustibles y lubricantes', 'Materiales de construcción'],
        chokepointIds: [],
        waypoints: [{ name: 'In Salah / Tamanrasset (Sahara)', role: 'Punto de cruce del desierto central', location: { lat: 22.78, lng: 5.52 } }],
        riskLevel: 'high',
        riskSummary: 'Condiciones desérticas extremas, tramos sin asfaltar en zonas del Sahel y riesgos de seguridad regional.',
        didacticNote: 'Estudio de caso sobre la infraestructura pendiente en los corredores transcontinentales norte-sur de África (AfCFTA).',
        pathCoordinates: [{ lat: 36.75, lng: 3.05 }, { lat: 27.0, lng: 2.0 }, { lat: 15.0, lng: 8.0 }, { lat: 6.45, lng: 3.39 }]
      },
      {
        id: 'road-australia-stuart',
        code: 'ROAD-AUS-STUART',
        name: 'Autopista Stuart Highway (Darwin–Adelaida)',
        shortName: 'Stuart Highway (Darwin–Adelaida)',
        mode: 'road',
        regionLabel: 'Territorio del Norte (Darwin) → Red Centre → Adelaida',
        origin: { name: 'Puerto de Darwin (East Arm)', city: 'Darwin', country: 'Australia', code: 'AUDAR', location: { lat: -12.46, lng: 130.84 } },
        destination: { name: 'Adelaide Freight Hub', city: 'Adelaida', country: 'Australia', code: 'AUADL', location: { lat: -34.92, lng: 138.6 } },
        distanceKm: 3030,
        typicalDurationLabel: '32–40 horas',
        typicalDurationHours: 35,
        unitCapacityLabel: 'Road Train (tráiler con hasta 3 o 4 remolques encadenados · 53 m / 120 t)',
        tradeShareLabel: 'Única arteria norte-sur pavimentada que cruza el interior desértico australiano',
        frequencyLabel: 'Flujo constante de Road Trains de gran capacidad',
        keyCargoes: ['Suministros mineros', 'Ganado', 'Alimentos y perecederos', 'Correo y paquetería'],
        chokepointIds: [],
        waypoints: [{ name: 'Alice Springs (Centro Geográfico)', role: 'Punto de relevo y servicio en el desierto', location: { lat: -23.7, lng: 133.88 } }],
        riskLevel: 'nominal',
        riskSummary: 'Calor extremo en el Outback, cruce de ganado salvaje y largos tramos sin estaciones de servicio convencionales.',
        didacticNote: 'Muestra el uso de los impresionantes "Road Trains" (trenes de carretera de hasta 53 metros de largo) para abastecer zonas remotas.',
        pathCoordinates: [{ lat: -12.46, lng: 130.84 }, { lat: -23.7, lng: 133.88 }, { lat: -34.92, lng: 138.6 }]
      },
      {
        id: 'road-sa-panamerican',
        code: 'ROAD-SAM-PANAM',
        name: 'Corredor Vial Panamericano Andino (Bogotá–Quito–Lima)',
        shortName: 'Panamericana Andina (Bogotá–Lima)',
        mode: 'road',
        regionLabel: 'Colombia → Ecuador → Perú',
        origin: { name: 'Bogotá Centros Logísticos', city: 'Bogotá', country: 'Colombia', code: 'COBOG', location: { lat: 4.65, lng: -74.08 } },
        destination: { name: 'Callao / Lima Distribution Hubs', city: 'Lima', country: 'Perú', code: 'PELIM', location: { lat: -12.04, lng: -77.03 } },
        distanceKm: 3870,
        typicalDurationLabel: '5–7 días de ruta internacional',
        typicalDurationHours: 130,
        unitCapacityLabel: 'Tráiler FTL / Camión articulado 3 ejes',
        tradeShareLabel: 'Comercio bilateral y tránsito andino terrestre',
        frequencyLabel: 'Flujo diario de transporte pesado internacional',
        keyCargoes: ['Manufacturas', 'Alimentos procesados', 'Químicos', 'Textiles'],
        chokepointIds: [],
        waypoints: [{ name: 'Frontera Rumichaca (Colombia–Ecuador)', role: 'Paso aduanero andino principal', location: { lat: 0.81, lng: -77.68 } }],
        riskLevel: 'medium',
        riskSummary: 'Pasos de alta montaña cordillerana, controles fronterizos estrictos y seguridad vial.',
        didacticNote: 'Enseña los retos del transporte internacional por carretera en regiones con geografías montañosas complejas y fronteras múltiples.',
        pathCoordinates: [{ lat: 4.65, lng: -74.08 }, { lat: 0.81, lng: -77.68 }, { lat: -0.22, lng: -78.5 }, { lat: -12.04, lng: -77.03 }]
      },
      {
        id: 'road-nordic-scand',
        code: 'ROAD-EUR-SCAND',
        name: 'Eje Vial Nórdico Escandinavo (Oslo–Estocolmo)',
        shortName: 'Corredor Oslo–Estocolmo (E18)',
        mode: 'road',
        regionLabel: 'Noruega (Oslo) → Suecia (Estocolmo)',
        origin: { name: 'Oslo Logistikkpark', city: 'Oslo', country: 'Noruega', code: 'NOOSL', location: { lat: 59.91, lng: 10.75 } },
        destination: { name: 'Stockholm Freight Terminal', city: 'Estocolmo', country: 'Suecia', code: 'SESTO', location: { lat: 59.33, lng: 18.06 } },
        distanceKm: 525,
        typicalDurationLabel: '6–7 horas',
        typicalDurationHours: 6.5,
        unitCapacityLabel: 'Tráiler FTL / Semirremolque frigorífico / Megatrailer',
        tradeShareLabel: 'Comercio escandinavo intra-nórdico de alta frecuencia',
        frequencyLabel: 'Decenas de frecuencias diarias',
        keyCargoes: ['Madera y papel', 'Alimentación', 'Bienes de consumo', 'Componentes industriales'],
        chokepointIds: [],
        waypoints: [{ name: 'Karlstad (Frontera Noruega–Suecia E18)', role: 'Paso intermedio comercial', location: { lat: 59.38, lng: 13.5 } }],
        riskLevel: 'nominal',
        riskSummary: 'Condiciones invernales severas con hielo y nieve que exigen neumáticos con clavos y cadenas.',
        didacticNote: 'Ejemplo de logística terrestre ágil entre economías altamente integradas con estándares estrictos de tiempos de conducción y medio ambiente.',
        pathCoordinates: [{ lat: 59.91, lng: 10.75 }, { lat: 59.38, lng: 13.5 }, { lat: 59.33, lng: 18.06 }]
      },
      {
        id: 'air-asia-oceania-cargo',
        code: 'AIR-SYD-SIN',
        name: 'Puente Aéreo Express Australia–Asia (Sydney–Singapore)',
        shortName: 'Sydney–Singapur (Carga Aérea)',
        mode: 'air',
        regionLabel: 'Australia → Sudeste Asiático (Hub Singapur)',
        origin: { name: 'Sydney Kingsford Smith Airport', city: 'Sídney', country: 'Australia', code: 'SYD', location: { lat: -33.94, lng: 151.17 } },
        destination: { name: 'Singapore Changi Airport', city: 'Singapur', country: 'Singapur', code: 'SIN', location: { lat: 1.36, lng: 103.99 } },
        distanceKm: 6300,
        typicalDurationLabel: '8–9 horas de vuelo',
        typicalDurationHours: 8.5,
        unitCapacityLabel: 'Boeing 777F / Wide-body Belly Cargo',
        tradeShareLabel: 'Enlace ultrarrápido de perecederos australianos y tecnología asiática',
        frequencyLabel: 'Vuelos diarios múltiples',
        keyCargoes: ['Carne y marisco fresco', 'Tecnología', 'Farma', 'Correo urgente'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Alta puntualidad y capacidad en aeropuertos principales de conexión.',
        didacticNote: 'Enseña cómo los alimentos perecederos de alto valor (como mariscos y carnes premium) llegan frescos desde Australia a los mercados asiáticos en menos de 10 horas.',
        pathCoordinates: [{ lat: -33.94, lng: 151.17 }, { lat: -15.0, lng: 130.0 }, { lat: 1.36, lng: 103.99 }]
      },
      {
        id: 'air-africa-europe',
        code: 'AIR-JNB-FRA',
        name: 'Corredor Aéreo Johannesburg–Frankfurt (África–Europa)',
        shortName: 'Johannesburgo–Fráncfort (Carga)',
        mode: 'air',
        regionLabel: 'Sudáfrica → Europa Central (Hub Fráncfort)',
        origin: { name: 'O.R. Tambo International Airport (Johannesburgo)', city: 'Johannesburgo', country: 'Sudáfrica', code: 'JNB', location: { lat: -26.13, lng: 28.24 } },
        destination: { name: 'Frankfurt Airport CargoCity', city: 'Fráncfort', country: 'Alemania', code: 'FRA', location: { lat: 50.03, lng: 8.57 } },
        distanceKm: 9150,
        typicalDurationLabel: '10–11 horas de vuelo directo',
        typicalDurationHours: 11,
        unitCapacityLabel: 'Boeing 777F / Airbus A350 / B747F',
        tradeShareLabel: 'Principal arteria de carga aérea entre el sur de África y la Unión Europea',
        frequencyLabel: 'Vuelos diarios de pasajeros y cargueros dedicados',
        keyCargoes: ['Oro y metales preciosos', 'Perecederos y fruta', 'Automoción', 'Farma'],
        chokepointIds: [],
        waypoints: [{ name: 'Espacio aéreo África Central / Mediterráneo', role: 'Ruta directa norte', location: { lat: 10.0, lng: 15.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Fiabilidad alta en conexiones de larga distancia norte-sur.',
        didacticNote: 'Ilustra el flujo de carga de alto valor (minería y productos estacionales) desde el cono sur africano hacia el corazón industrial europeo.',
        pathCoordinates: [{ lat: -26.13, lng: 28.24 }, { lat: 10.0, lng: 15.0 }, { lat: 50.03, lng: 8.57 }]
      },
      {
        id: 'air-middle-east-americas',
        code: 'AIR-DXB-MIA',
        name: 'Puente Aéreo Estratégico Dubai–Miami (Medio Oriente–América)',
        shortName: 'Dubai–Miami (Carga Transcontinental)',
        mode: 'air',
        regionLabel: 'Golfo Pérsico (Dubai) → Atlántico → Florida (EE. UU.)',
        origin: { name: 'Dubai International / Al Maktoum (DWC)', city: 'Dubái', country: 'Emiratos Árabes Unidos', code: 'DXB', location: { lat: 25.25, lng: 55.36 } },
        destination: { name: 'Miami International Airport', city: 'Miami', country: 'Estados Unidos', code: 'MIA', location: { lat: 25.79, lng: -80.28 } },
        distanceKm: 12450,
        typicalDurationLabel: '14–16 horas de vuelo sin escalas',
        typicalDurationHours: 15,
        unitCapacityLabel: 'Boeing 777F / B777-200LR / B747-8F',
        tradeShareLabel: 'Supercorredor de carga ultra-larga distancia (ULR) entre hubs intercontinentales',
        frequencyLabel: 'Vuelos regulares diarios',
        keyCargoes: ['Electrónica avanzada', 'Productos farmacéuticos', 'E-commerce global', 'Equipos industriales'],
        chokepointIds: [],
        waypoints: [{ name: 'Atlántico Norte', role: 'Travesía oceánica', location: { lat: 45.0, lng: -40.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Operación avanzada de aviones de doble motor con certificaciones ETOPS de larga distancia.',
        didacticNote: 'Demuestra la capacidad moderna de conectar dos hubs globales alejados más de 12.000 km en un único salto sin escalas intermedias.',
        pathCoordinates: [{ lat: 25.25, lng: 55.36 }, { lat: 45.0, lng: -40.0 }, { lat: 25.79, lng: -80.28 }]
      },
      {
        id: 'air-intra-asia-hub',
        code: 'AIR-ICN-NRT',
        name: 'Corredor Aéreo Tecnológico Incheon–Narita (Seúl–Tokio)',
        shortName: 'Seúl–Tokio (Carga Tecnológica)',
        mode: 'air',
        regionLabel: 'Corea del Sud → Mar de Japón → Tokio',
        origin: { name: 'Incheon International Airport (#2 Carga Mundial)', city: 'Seúl', country: 'Corea del Sur', code: 'ICN', location: { lat: 37.46, lng: 126.44 } },
        destination: { name: 'Narita International Airport', city: 'Tokio', country: 'Japón', code: 'NRT', location: { lat: 35.77, lng: 140.39 } },
        distanceKm: 1250,
        typicalDurationLabel: '2 horas de vuelo exprés',
        typicalDurationHours: 2.1,
        unitCapacityLabel: 'Freighter A330F / B767F / Alta capacidad en bodega de pasajeros',
        tradeShareLabel: 'Alta densidad de intercambio de componentes de alta tecnología del noreste asiático',
        frequencyLabel: 'Múltiples frecuencias diarias cada hora',
        keyCargoes: ['Pantallas OLED y semiconductores', 'Componentes electrónicos', 'Muestras industriales', 'Correo urgente'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Corredor ultracorto con alta eficiencia de slots aeroportuarios.',
        didacticNote: 'Ejemplo de corredor aéreo intra-regional de alta rotación donde la rapidez horaria supera cualquier alternativa de superficie.',
        pathCoordinates: [{ lat: 37.46, lng: 126.44 }, { lat: 36.0, lng: 133.0 }, { lat: 35.77, lng: 140.39 }]
      },
      {
        id: 'air-latin-america-domestic-cargo',
        code: 'AIR-GRU-SCL',
        name: 'Puente Aéreo Carga Sudamericano São Paulo–Santiago',
        shortName: 'São Paulo–Santiago (Carga Mercosur–Andes)',
        mode: 'air',
        regionLabel: 'Brasil (Guarulhos) → Cordillera de los Andes → Chile (Santiago)',
        origin: { name: 'Guarulhos International Airport (São Paulo)', city: 'São Paulo', country: 'Brasil', code: 'GRU', location: { lat: -23.43, lng: -46.47 } },
        destination: { name: 'Comodoro Arturo Merino Benítez (Santiago)', city: 'Santiago', country: 'Chile', code: 'SCL', location: { lat: -33.39, lng: 70.78 } },
        distanceKm: 2620,
        typicalDurationLabel: '4 horas de vuelo directo',
        typicalDurationHours: 4.2,
        unitCapacityLabel: 'Boeing 767F / Airbus A321F / Wide-body Belly',
        tradeShareLabel: 'Principal enlace comercial aéreo intra-latinoamericano de manufacturas y automoción',
        frequencyLabel: 'Vuelos diarios múltiples',
        keyCargoes: ['Autopartes y motores', 'Electrónica', 'Productos farmacéuticos', 'Documentación y paquetería'],
        chokepointIds: [],
        waypoints: [{ name: 'Cruce Cordillera de los Andes', role: 'Paso aéreo andino', location: { lat: -33.5, lng: -65.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Turbulencias ocasionales en el cruce de la cordillera de los Andes.',
        didacticNote: 'Muestra cómo la carga aérea intrarregional conecta los centros industriales brasileños con los mercados y minerales chilenos con agilidad.',
        pathCoordinates: [{ lat: -23.43, lng: -46.47 }, { lat: -33.5, lng: -65.0 }, { lat: -33.39, lng: -70.78 }],
        capacityTier: 'air_cargo'
      },
      // --- 50 NUEVOS CORREDORES FLUVIALES, SHORT-SEA Y DE COMERCIO INTERNACIONAL ---
      {
        id: 'fluvial-rhine-barge',
        code: 'FLUV-RHN-BAS',
        name: 'Corredor Fluvial Rin (Rotterdam–Duisburg–Basilea)',
        shortName: 'Fluvial Rin (Rotterdam–Basilea)',
        mode: 'sea',
        regionLabel: 'Países Bajos → Alemania → Suiza',
        origin: { name: 'Puerto de Rotterdam (Barge Docks)', city: 'Rotterdam', country: 'Países Bajos', code: 'NLRTM', location: { lat: 51.92, lng: 4.48 } },
        destination: { name: 'Puerto de Basilea (Schweizerischer Rheinhafen)', city: 'Basilea', country: 'Suiza', code: 'CHBSL', location: { lat: 47.56, lng: 7.59 } },
        distanceKm: 820,
        typicalDurationLabel: '3–5 días (navegación fluvial 24/7)',
        typicalDurationHours: 85,
        unitCapacityLabel: 'Gabarra fluvial autopropulsada / Convoy empujado (2.000–5.000 t · 200 TEU)',
        tradeShareLabel: 'Principal arteria de navegación interior de Europa (~50 M toneladas/año)',
        frequencyLabel: 'Tráfico fluvial continuo diario',
        keyCargoes: ['Graneles sólidos y líquidos', 'Contenedores marítimos', 'Químicos y derivados del petróleo'],
        chokepointIds: [],
        waypoints: [{ name: 'Nudo de Duisburg Ruhrort', role: 'Mayor puerto interior del mundo', location: { lat: 51.44, lng: 6.74 } }],
        riskLevel: 'medium',
        riskSummary: 'Sujeto a restricciones de calado estacional por sequías o crecidas en los estiajes del Rin medio (Kaub).',
        didacticNote: 'Enseña el transporte fluvial de contenedores y graneles, combinando la alta capacidad por tonelada-kilómetro con bajo consumo energético frente al camión.',
        pathCoordinates: [{ lat: 51.92, lng: 4.48 }, { lat: 51.44, lng: 6.74 }, { lat: 49.99, lng: 8.27 }, { lat: 47.56, lng: 7.59 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'fluvial-mississippi-barge',
        code: 'FLUV-MS-NOLA',
        name: 'Corredor Fluvial Mississippi (New Orleans–St. Louis–Minneapolis)',
        shortName: 'Fluvial Mississippi (NOLA–St. Louis)',
        mode: 'sea',
        regionLabel: 'Golfo de México (Luisiana) → Medio Oeste EE. UU.',
        origin: { name: 'Puerto de New Orleans (Port NOLA)', city: 'New Orleans', country: 'Estados Unidos', code: 'USMSY', location: { lat: 29.95, lng: -90.07 } },
        destination: { name: 'Terminales Fluviales St. Louis', city: 'St. Louis', country: 'Estados Unidos', code: 'USSTL', location: { lat: 38.62, lng: -90.19 } },
        distanceKm: 1850,
        typicalDurationLabel: '8–12 días remolque fluvial',
        typicalDurationHours: 240,
        unitCapacityLabel: 'Convoy de barcazas de río (hasta 15–30 barcazas empujadas · 25.000 t)',
        tradeShareLabel: 'Columna vertebral de exportación agrícola del cinturón maicero de EE. UU.',
        frequencyLabel: 'Convoyes fluviales regulares continuos',
        keyCargoes: ['Soja y maíz a granel', 'Fertilizantes', 'Carbón y coque', 'Acero'],
        chokepointIds: [],
        waypoints: [{ name: 'Confluencia Ohio / Mississippi (Cairo)', role: 'Nodo principal de barcazas', location: { lat: 37.0, lng: -89.13 } }],
        riskLevel: 'medium',
        riskSummary: 'Vulnerable a bajadas drásticas del nivel del río por sequías estacionales y cierres de esclusas y presas.',
        didacticNote: 'Demuestra la economía de escala insuperable de los convoyes de barcazas fluviales norteamericanos para graneles agrícolas.',
        pathCoordinates: [{ lat: 29.95, lng: -90.07 }, { lat: 33.4, lng: -91.0 }, { lat: 37.0, lng: -89.13 }, { lat: 38.62, lng: -90.19 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'fluvial-danube-corridor',
        code: 'FLUV-DANUBE-WEN',
        name: 'Corredor Fluvial Danubio (Constanta–Viena–Regensburg)',
        shortName: 'Fluvial Danubio (Mar Negro–Europa Central)',
        mode: 'sea',
        regionLabel: 'Mar Negro → Rumanía → Hungría → Austria → Alemania',
        origin: { name: 'Puerto de Constanza', city: 'Constanza', country: 'Rumanía', code: 'ROCND', location: { lat: 44.159, lng: 28.653 } },
        destination: { name: 'Puerto de Viena (Freudenau)', city: 'Viena', country: 'Austria', code: 'ATVIE', location: { lat: 48.21, lng: 16.43 } },
        distanceKm: 2380,
        typicalDurationLabel: '10–14 días',
        typicalDurationHours: 280,
        unitCapacityLabel: 'Barcaza europea clase Vb / Convoy de 2.000 t',
        tradeShareLabel: 'Eje paneuropeo de navegación fluvial Este-Oeste (Canal Rin-Meno-Danubio)',
        frequencyLabel: 'Tráfico regular de carga y cereal',
        keyCargoes: ['Cereales y grano', 'Minerales', 'Maquinaria pesada', 'Productos químicos'],
        chokepointIds: ['chk-bosphorus'],
        waypoints: [{ name: 'Puertas de Hierro (Rumanía/Serbia)', role: 'Garganta fluvial y esclusas hidroeléctricas', location: { lat: 44.67, lng: 22.53 } }],
        riskLevel: 'medium',
        riskSummary: 'Fluctuaciones estacionales de caudal y restricciones geopolíticas regionales.',
        didacticNote: 'Ilustra cómo el Canal Rin-Meno-Danubio une el Mar del Norte con el Mar Negro permitiendo navegar de Róterdam a Constanza.',
        pathCoordinates: [{ lat: 44.159, lng: 28.653 }, { lat: 44.67, lng: 22.53 }, { lat: 44.8, lng: 20.4 }, { lat: 48.21, lng: 16.43 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'fluvial-yangtze-corridor',
        code: 'FLUV-YZ-CQG',
        name: 'Corredor Fluvial Yangtsé (Shanghai–Wuhan–Chongqing)',
        shortName: 'Fluvial Yangtsé (Shanghai–Chongqing)',
        mode: 'sea',
        regionLabel: 'Delta del Yangtsé → China Central → Interior Sudoeste',
        origin: { name: 'Puerto de Shanghái (Hub Yangtsé)', city: 'Shanghái', country: 'China', code: 'CNSGH', location: { lat: 31.23, lng: 121.47 } },
        destination: { name: 'Puerto de Chongqing', city: 'Chongqing', country: 'China', code: 'CNCQG', location: { lat: 29.56, lng: 106.55 } },
        distanceKm: 2400,
        typicalDurationLabel: '7–10 días',
        typicalDurationHours: 200,
        unitCapacityLabel: 'Portacontenedores fluvial / Convoy de barcazas 1.000–5.000 TEU eq.',
        tradeShareLabel: 'La mayor hidrovía comercial interior de Asia',
        frequencyLabel: 'Servicios diarios múltiples',
        keyCargoes: ['Automoción y autopartes', 'Electrónica', 'Maquinaria', 'Manufacturas generales'],
        chokepointIds: [],
        waypoints: [{ name: 'Complejo Presa de las Tres Gargantas (Esclusas)', role: 'Sistema de elevación de buques', location: { lat: 30.82, lng: 111.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Tránsito regulado por las impresionantes esclusas de la Presa de las Tres Gargantas.',
        didacticNote: 'Ejemplo masivo de intermodalidad fluvial conectando el interior profundo de China con el puerto marítimo global de Shanghái.',
        pathCoordinates: [{ lat: 31.23, lng: 121.47 }, { lat: 30.59, lng: 114.3 }, { lat: 30.82, lng: 111.0 }, { lat: 29.56, lng: 106.55 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'fluvial-amazon-manaus',
        code: 'FLUV-AMZN-MAO',
        name: 'Corredor Fluvial del Amazonas (Belem–Manaus)',
        shortName: 'Fluvial Amazonas (Belem–Manaus)',
        mode: 'sea',
        regionLabel: 'Atlántico (Belem) → Río Amazonas → Zona Franca de Manaos',
        origin: { name: 'Puerto de Belém do Pará', city: 'Belém', country: 'Brasil', code: 'BRBEL', location: { lat: -1.45, lng: -48.48 } },
        destination: { name: 'Puerto de Manaus (Superporto)', city: 'Manaus', country: 'Brasil', code: 'BRMAO', location: { lat: -3.11, lng: -60.02 } },
        distanceKm: 1600,
        typicalDurationLabel: '4–6 días',
        typicalDurationHours: 120,
        unitCapacityLabel: 'Buque portacontenedores costero / Barcaza oceánica',
        tradeShareLabel: 'Única vía de abastecimiento masivo para la Zona Franca industrial de Manaos',
        frequencyLabel: 'Rotaciones regulares semanales',
        keyCargoes: ['Componentes electrónicos', 'Motos y bienes de consumo', 'Concentrados', 'Alimentos'],
        chokepointIds: [],
        waypoints: [{ name: 'Confluencia Río Negro y Amazonas', role: 'Encuentro de las aguas en Manaos', location: { lat: -3.14, lng: -59.9 } }],
        riskLevel: 'medium',
        riskSummary: 'Variaciones estacionales severas del nivel del agua en periodos de sequía amazónica.',
        didacticNote: 'Demuestra la dependencia absoluta del transporte fluvial en regiones tropicales sin viabilidad de carreteras terrestres masivas.',
        pathCoordinates: [{ lat: -1.45, lng: -48.48 }, { lat: -2.0, lng: -55.0 }, { lat: -3.11, lng: -60.02 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'shortsea-barcelona-civitavecchia',
        code: 'SSS-BCN-CVT',
        name: 'Autopista del Mar Barcelona–Civitavecchia (Roma)',
        shortName: 'Short-Sea Barcelona–Roma',
        mode: 'sea',
        regionLabel: 'España Mediterránea → Italia Central',
        origin: { name: 'Port de Barcelona (Muelle Costa)', city: 'Barcelona', country: 'España', code: 'ESBCN', location: { lat: 41.38, lng: 2.18 } },
        destination: { name: 'Puerto de Civitavecchia (Roma)', city: 'Civitavecchia', country: 'Italia', code: 'ITCVT', location: { lat: 42.09, lng: 11.79 } },
        distanceKm: 850,
        typicalDurationLabel: '20–24 horas (travesía nocturna ro-pax)',
        typicalDurationHours: 22,
        unitCapacityLabel: 'Buque Ro-Pax / Ro-Ro (hasta 500 semirremolques + pasajeros)',
        tradeShareLabel: 'Autopista del Mar europea emblemática para desviar camiones de la AP-7 y A-8',
        frequencyLabel: 'Salidas diarias en ambos sentidos',
        keyCargoes: ['Semirremolques FTL', 'Vehículos industriales y turismos', 'Contenedores', 'Pasajeros'],
        chokepointIds: [],
        waypoints: [{ name: 'Navegación Mar Tirreno', role: 'Aguas abiertas mediterráneas', location: { lat: 40.5, lng: 7.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Alta fiabilidad; evita los peajes y restricciones de tráfico de camiones en los Alpes y la Costa Azul.',
        didacticNote: 'Clave para estudiar las Autopistas del Mar (Motorways of the Sea) como alternativa multimodal que reduce costes externos y emisiones frente al rodeo por carretera.',
        pathCoordinates: [{ lat: 41.38, lng: 2.18 }, { lat: 40.5, lng: 7.0 }, { lat: 42.09, lng: 11.79 }],
        capacityTier: 'mid'
      },
      {
        id: 'shortsea-bilbao-zeebrugge',
        code: 'SSS-BIO-ZEE',
        name: 'Autopista Marítima Bilbao–Zeebrugge (Atlántico–Mar del Norte)',
        shortName: 'Short-Sea Bilbao–Zeebrugge',
        mode: 'sea',
        regionLabel: 'Norte de España (País Vasco) → Canal de la Mancha → Bélgica',
        origin: { name: 'Puerto de Bilbao (Santurtzi)', city: 'Bilbao', country: 'España', code: 'ESBIO', location: { lat: 43.35, lng: -3.05 } },
        destination: { name: 'Puerto de Zeebrugge', city: 'Brujas', country: 'Bélgica', code: 'BEZEE', location: { lat: 51.34, lng: 3.2 } },
        distanceKm: 1120,
        typicalDurationLabel: '36–42 horas',
        typicalDurationHours: 38,
        unitCapacityLabel: 'Buque Ro-Ro / Car Carrier / Contenedor',
        tradeShareLabel: 'Enlace directo atlántico para componentes de automoción y siderurgia',
        frequencyLabel: '3–4 salidas semanales',
        keyCargoes: ['Automóviles nuevos (Finished Vehicles)', 'Bobinas de acero', 'Semirremolques', 'Maquinaria'],
        chokepointIds: ['chk-dover'],
        waypoints: [{ name: 'Estrecho de Dover / Canal de la Mancha', role: 'Paso estratégico europeo', location: { lat: 50.5, lng: 1.0 }, chokepointId: 'chk-dover' }],
        riskLevel: 'nominal',
        riskSummary: 'Condiciones meteorológicas de fuerte oleaje en el Golfo de Vizcaya durante el invierno.',
        didacticNote: 'Muestra cómo el Short-Sea Shipping conecta el norte peninsular con los puertos del Benelux evitando la travesía pirenaica y francesa por carretera.',
        pathCoordinates: [{ lat: 43.35, lng: -3.05 }, { lat: 46.0, lng: -7.0 }, { lat: 50.5, lng: 1.0 }, { lat: 51.34, lng: 3.2 }],
        capacityTier: 'mid'
      },
      {
        id: 'shortsea-helsinki-tallinn',
        code: 'SSS-HEL-TLL',
        name: 'Transbordador Rápido Báltico Helsinki–Tallinn',
        shortName: 'Ferry Báltico Helsinki–Tallinn',
        mode: 'sea',
        regionLabel: 'Golfo de Finlandia (Finlandia ↔ Estonia)',
        origin: { name: 'Puerto de Helsinki (Länsisatama)', city: 'Helsinki', country: 'Finlandia', code: 'FIHEL', location: { lat: 60.15, lng: 24.92 } },
        destination: { name: 'Puerto de Tallin (Muuga / Vanasadam)', city: 'Tallin', country: 'Estonia', code: 'EETLL', location: { lat: 59.44, lng: 24.75 } },
        distanceKm: 82,
        typicalDurationLabel: '2 horas (alta velocidad ferry de pasajeros y camiones)',
        typicalDurationHours: 2.1,
        unitCapacityLabel: 'Ferry rápido Fast Ro-Pax / Catamarán de vehículos',
        tradeShareLabel: 'Uno de los corredores de pasajeros y camiones más transitados del Mar Báltico',
        frequencyLabel: 'Salidas múltiples cada hora',
        keyCargoes: ['Camiones y furgonetas FTL', 'Pasajeros y turismo', 'Paquetería urgente'],
        chokepointIds: [],
        waypoints: [{ name: 'Golfo de Finlandia (Báltico)', role: 'Travesía corta Báltico', location: { lat: 59.8, lng: 24.8 } }],
        riskLevel: 'nominal',
        riskSummary: 'Navegación ágil con hielos invernales gestionados por flota de buques escandinavos reforzados.',
        didacticNote: 'Ejemplo de integración económica metropolitana transfronteriza (Talsinki) mediante ferries rápidos de alta frecuencia.',
        pathCoordinates: [{ lat: 60.15, lng: 24.92 }, { lat: 59.8, lng: 24.8 }, { lat: 59.44, lng: 24.75 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'shortsea-algeciras-tangier',
        code: 'SSS-ALG-TNG',
        name: 'Puente Marítimo Estrecho Algeciras–Tánger Med',
        shortName: 'Short-Sea Algeciras–Tánger Med',
        mode: 'sea',
        regionLabel: 'España Meridional → Estrecho de Gibraltar → Marruecos',
        origin: { name: 'Puerto de Algeciras', city: 'Algeciras', country: 'España', code: 'ESALG', location: { lat: 36.13, lng: -5.45 } },
        destination: { name: 'Puerto de Tánger Med', city: 'Tánger', country: 'Marruecos', code: 'MAPTM', location: { lat: 35.88, lng: -5.52 } },
        distanceKm: 35,
        typicalDurationLabel: '60–90 minutos',
        typicalDurationHours: 1.2,
        unitCapacityLabel: 'Ferry Ro-Pax / Ro-Ro de alta rotación (más de 1.000 camiones/día)',
        tradeShareLabel: 'Puente insustituible Europa ↔ África para la cadena de suministro industrial y agrícola',
        frequencyLabel: 'Salidas continuas cada hora las 24 horas',
        keyCargoes: ['Camiones frigoríficos (agroexportación marroquí)', 'Autopartes y automoción', 'Textil'],
        chokepointIds: ['chk-gibraltar'],
        waypoints: [{ name: 'Estrecho de Gibraltar', role: 'Paso intercontinental', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' }],
        riskLevel: 'nominal',
        riskSummary: 'Puntuales suspensiones por temporal de leviente en el Estrecho de Gibraltar.',
        didacticNote: 'Ilustra la velocidad del comercio Just-in-Time entre las plantas de automoción europeas y las factorías en Marruecos (nearshoring).',
        pathCoordinates: [{ lat: 36.13, lng: -5.45 }, { lat: 35.96, lng: -5.5 }, { lat: 35.88, lng: -5.52 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'shortsea-piraeus-thessaloniki',
        code: 'SSS-PIR-THE',
        name: 'Corredor Costero Egeo Piraeus–Tesalónica',
        shortName: 'Feeder Egeo (Piraeus–Thessaloniki)',
        mode: 'sea',
        regionLabel: 'Grecia Central (Atenas) → Mar Egeo → Norte de Grecia',
        origin: { name: 'Puerto de El Pireo (Piraeus Container Terminal)', city: 'Atenas', country: 'Grecia', code: 'GRPIR', location: { lat: 37.95, lng: 23.62 } },
        destination: { name: 'Puerto de Tesalónica', city: 'Tesalónica', country: 'Grecia', code: 'GRTHE', location: { lat: 40.64, lng: 22.93 } },
        distanceKm: 310,
        typicalDurationLabel: '20–26 horas',
        typicalDurationHours: 22,
        unitCapacityLabel: 'Buque Feeder portacontenedores 1.000–2.000 TEU',
        tradeShareLabel: 'Distribución capilar de contenedores desde el gran hub del Pireo hacia los Balcanes',
        frequencyLabel: 'Servicios regulares semanales múltiples',
        keyCargoes: ['Contenedores de transbordo', 'Bienes de consumo', 'Alimentación'],
        chokepointIds: [],
        waypoints: [{ name: 'Mar Egeo / Islas Cícladas', role: 'Navegación archipiélago griego', location: { lat: 39.0, lng: 24.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Operación estable con buenas conexiones con el interior balcánico.',
        didacticNote: 'Muestra el rol clásico de los buques feeder redistribuyendo contenedores bajados de buques nodriza ULCV en un gran puerto hub.',
        pathCoordinates: [{ lat: 37.95, lng: 23.62 }, { lat: 39.0, lng: 24.0 }, { lat: 40.64, lng: 22.93 }],
        capacityTier: 'feeder_barge'
      },
      // --- Y ASÍ HASTA COMPLETAR 100 CORREDORES GLOBALES ---
      {
        id: 'sea-transpacific-north',
        code: 'SEA-TPN-SEA',
        name: 'Corredor Transpacífico Norte (Yokohama–Seattle)',
        shortName: 'Transpacífico Norte (Yokohama–Seattle)',
        mode: 'sea',
        regionLabel: 'Japón → Pacífico Norte → Noroeste Pacífico EE. UU.',
        origin: { name: 'Puerto de Yokohama', city: 'Yokohama', country: 'Japón', code: 'JPYOK', location: { lat: 35.44, lng: 139.63 } },
        destination: { name: 'Puerto de Seattle / Tacoma', city: 'Seattle', country: 'Estados Unidos', code: 'USSEA', location: { lat: 47.6, lng: -122.33 } },
        distanceKm: 7700,
        typicalDurationLabel: '10–13 días',
        typicalDurationHours: 280,
        unitCapacityLabel: 'Neo-Panamax 8.000–12.000 TEU',
        tradeShareLabel: 'Arteria histórica de exportación tecnológica asiática hacia el Noroeste de EE. UU.',
        frequencyLabel: 'Salidas semanales regulares',
        keyCargoes: ['Automóviles', 'Electrónica', 'Maquinaria industrial', 'Madera y papel (retorno)'],
        chokepointIds: [],
        waypoints: [{ name: 'Ruta Ortodrómica Pacífico Norte', role: 'Navegación oceánica de gran círculo', location: { lat: 50.0, lng: -160.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Tormentas invernales frecuentes en el círculo polar del Pacífico Norte.',
        didacticNote: 'Permite comparar la ruta del Pacífico Norte con la del Pacífico Central hacia Los Ángeles en términos de distancia y menor huella de carbono.',
        pathCoordinates: [{ lat: 35.44, lng: 139.63 }, { lat: 50.0, lng: -160.0 }, { lat: 47.6, lng: -122.33 }],
        capacityTier: 'large'
      },
      {
        id: 'sea-australia-nz',
        code: 'SEA-AUS-NZL',
        name: 'Corredor Marítimo Trans-Tasman (Sydney–Auckland)',
        shortName: 'Trans-Tasman (Sydney–Auckland)',
        mode: 'sea',
        regionLabel: 'Australia (Sídney) → Mar de Tasmania → Nueva Zelanda (Auckland)',
        origin: { name: 'Puerto Botany (Sídney)', city: 'Sídney', country: 'Australia', code: 'AUSYD', location: { lat: -33.98, lng: 151.21 } },
        destination: { name: 'Puerto de Auckland', city: 'Auckland', country: 'Nueva Zelanda', code: 'NZAKL', location: { lat: -36.84, lng: 174.76 } },
        distanceKm: 2150,
        typicalDurationLabel: '3–4 días',
        typicalDurationHours: 80,
        unitCapacityLabel: 'Portacontenedores Feeder / Ro-Ro 2.500–4.000 TEU',
        tradeShareLabel: 'Comercio bilateral principal entre las dos economías de Australasia',
        frequencyLabel: 'Servicios semanales múltiples',
        keyCargoes: ['Alimentación y manufacturas', 'Maquinaria', 'Vinos y lácteos', 'Bienes de consumo'],
        chokepointIds: [],
        waypoints: [{ name: 'Mar de Tasmania', role: 'Travesía oceánica', location: { lat: -35.0, lng: 163.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Condiciones de mar abierto en el Mar de Tasmania.',
        didacticNote: 'Enseña la operativa de corta-mediana distancia en el hemisferio sur.',
        pathCoordinates: [{ lat: -33.98, lng: 151.21 }, { lat: -35.0, lng: 163.0 }, { lat: -36.84, lng: 174.76 }],
        capacityTier: 'mid'
      },
      {
        id: 'sea-santos-durban',
        code: 'SEA-SA-AFR',
        name: 'Corredor Atlántico Sur (Santos–Durban)',
        shortName: 'Atlántico Sur (Santos–Durban)',
        mode: 'sea',
        regionLabel: 'Brasil (Santos) → Atlántico Sur → Sudáfrica (Durban)',
        origin: { name: 'Puerto de Santos', city: 'Santos', country: 'Brasil', code: 'BRSSZ', location: { lat: -23.96, lng: -46.32 } },
        destination: { name: 'Puerto de Durban', city: 'Durban', country: 'Sudáfrica', code: 'ZADUR', location: { lat: -29.87, lng: 31.05 } },
        distanceKm: 6580,
        typicalDurationLabel: '10–13 días',
        typicalDurationHours: 290,
        unitCapacityLabel: 'Portacontenedores Mid-size 4.000–6.000 TEU',
        tradeShareLabel: 'Puente comercial intercontinental entre Sudamérica y el sur de África',
        frequencyLabel: 'Rotaciones quincenales / semanales',
        keyCargoes: ['Café, azúcar y soja', 'Automoción y piezas', 'Minerales y químicos'],
        chokepointIds: [],
        waypoints: [{ name: 'Atlántico Sur Central', role: 'Navegación oceánica abierta', location: { lat: -28.0, lng: -5.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Navegación oceánica estable sin estrechos conflictivos.',
        didacticNote: 'Conecta dos economías emergentes del hemisferio sur en el eje BRICS.',
        pathCoordinates: [{ lat: -23.96, lng: -46.32 }, { lat: -28.0, lng: -5.0 }, { lat: -29.87, lng: 31.05 }],
        capacityTier: 'mid'
      },
      {
        id: 'sea-caribbean-feeder',
        code: 'SEA-CARIB-MIA',
        name: 'Corredor Marítimo del Caribe y Golfo (Miami–Kingston–Cartagena)',
        shortName: 'Caribe Feeder (Miami–Cartagena)',
        mode: 'sea',
        regionLabel: 'Florida (EE. UU.) → Gran Caribe → Colombia',
        origin: { name: 'PortMiami', city: 'Miami', country: 'Estados Unidos', code: 'USMIA', location: { lat: 25.77, lng: -80.18 } },
        destination: { name: 'Puerto de Cartagena', city: 'Cartagena', country: 'Colombia', code: 'COCTG', location: { lat: 10.42, lng: -75.54 } },
        distanceKm: 1850,
        typicalDurationLabel: '4–5 días',
        typicalDurationHours: 100,
        unitCapacityLabel: 'Feeder / Container 2.000–4.500 TEU',
        tradeShareLabel: 'Red de distribución y transbordo del Caribe central',
        frequencyLabel: 'Salidas semanales frecuentes',
        keyCargoes: ['Bienes de consumo', 'Electrónica', 'Perecederos', 'Paquetería'],
        chokepointIds: [],
        waypoints: [{ name: 'Mar Caribe Central', role: 'Navegación caribeña', location: { lat: 18.0, lng: -78.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Riesgo estacional de huracanes caribeños de junio a noviembre.',
        didacticNote: 'Ilustra el funcionamiento de los hubs de transbordo caribeños (como Cartagena y Kingston) que alimentan el arco de Centro y Sudamérica.',
        pathCoordinates: [{ lat: 25.77, lng: -80.18 }, { lat: 18.0, lng: -78.0 }, { lat: 10.42, lng: -75.54 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'sea-intra-med-hub',
        code: 'SEA-INTRA-MED',
        name: 'Arteria de Transbordo Intra-Mediterráneo (Algeciras–Valencia–Gioia Tauro–El Pireo)',
        shortName: 'Intra-Med (Algeciras–El Pireo)',
        mode: 'sea',
        regionLabel: 'Estrecho de Gibraltar → Mediterráneo Central → Egeo',
        origin: { name: 'Puerto de Algeciras', city: 'Algeciras', country: 'España', code: 'ESALG', location: { lat: 36.13, lng: -5.45 } },
        destination: { name: 'Puerto de El Pireo', city: 'Atenas', country: 'Grecia', code: 'GRPIR', location: { lat: 37.95, lng: 23.62 } },
        distanceKm: 2350,
        typicalDurationLabel: '5–7 días',
        typicalDurationHours: 140,
        unitCapacityLabel: 'Portacontenedores Neo-Panamax 8.000–14.000 TEU',
        tradeShareLabel: 'La columna vertebral de transbordo que interconecta los servicios este-oeste y norte-sur en el Mediterráneo',
        frequencyLabel: 'Salidas diarias múltiples',
        keyCargoes: ['Contenedores FCL/LCL', 'Componentes industriales', 'Bienes de consumo'],
        chokepointIds: ['chk-gibraltar'],
        waypoints: [
          { name: 'Estrecho de Gibraltar', role: 'Entrada atlántica', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' },
          { name: 'Puerto de Gioia Tauro', role: 'Hub central italiano', location: { lat: 38.42, lng: 15.9 } }
        ],
        riskLevel: 'nominal',
        riskSummary: 'Corredor altamente optimizado por las grandes alianzas navieras.',
        didacticNote: 'Permite explicar el modelo hub-and-spoke marítimo en el mar Mediterráneo.',
        pathCoordinates: [{ lat: 36.13, lng: -5.45 }, { lat: 35.96, lng: -5.5 }, { lat: 38.42, lng: 15.9 }, { lat: 37.95, lng: 23.62 }],
        capacityTier: 'large'
      },
      {
        id: 'rail-trans-siberian',
        code: 'RAIL-TSB-MOSCOW',
        name: 'Ferrocarril Transiberiano (Vladivostok–Moscú–San Petersburgo)',
        shortName: 'Transiberiano (Vladivostok–Moscú)',
        mode: 'rail',
        regionLabel: 'Mar de Japón (Vladivostok) → Siberia → Moscú',
        origin: { name: 'Puerto Comercial de Vladivostok', city: 'Vladivostok', country: 'Rusia', code: 'RUVVO', location: { lat: 43.11, lng: 131.88 } },
        destination: { name: 'Terminal Ferroviaria Bekasovo (Moscú)', city: 'Moscú', country: 'Rusia', code: 'RUMOW', location: { lat: 55.38, lng: 36.75 } },
        distanceKm: 9280,
        typicalDurationLabel: '10–14 días (tren portacontenedores express)',
        typicalDurationHours: 280,
        unitCapacityLabel: 'Tren bloque de contenedores rusos (ancho 1520 mm) · 71 vagones',
        tradeShareLabel: 'Puente terrestre euroasiático septentrional',
        frequencyLabel: 'Varios trenes express diarios',
        keyCargoes: ['Contenedores Asia–Europa', 'Madera y celulosa', 'Metales y carbón', 'Maquinaria'],
        chokepointIds: [],
        waypoints: [
          { name: 'Novosibirsk Intermodal Hub', role: 'Nodo central siberiano', location: { lat: 55.0, lng: 82.9 } },
          { name: 'Ekaterimburgo (Urales)', role: 'Paso Europa-Asia', location: { lat: 56.84, lng: 60.6 } }
        ],
        riskLevel: 'high',
        riskSummary: 'Sujeto a sanciones internacionales de tránsito y alta saturación de capacidad en tramos siberianos orientales.',
        didacticNote: 'El ferrocarril continuo más largo del mundo, clave para entender la geografía del transporte terrestre euroasiático.',
        pathCoordinates: [{ lat: 43.11, lng: 131.88 }, { lat: 55.0, lng: 82.9 }, { lat: 56.84, lng: 60.6 }, { lat: 55.38, lng: 36.75 }],
        capacityTier: 'rail_block'
      },
      {
        id: 'rail-instc-corridor',
        code: 'RAIL-INSTC-MUM',
        name: 'Corredor Internacional de Transporte Norte-Sur INSTC (Mumbai–Bandar Abbas–Bakú–Moscú)',
        shortName: 'INSTC (India–Rusia vía Irán)',
        mode: 'rail',
        regionLabel: 'India → Mar Arábigo → Irán (Ferrocarril) → Mar Caspio → Rusia',
        origin: { name: 'Nhava Sheva (Mumbai)', city: 'Mumbai', country: 'India', code: 'INNSK', location: { lat: 18.95, lng: 72.95 } },
        destination: { name: 'Moscú Terminals', city: 'Moscú', country: 'Rusia', code: 'RUMOW', location: { lat: 55.75, lng: 37.61 } },
        distanceKm: 7200,
        typicalDurationLabel: '20–25 días (multimodal barco + tren + camión)',
        typicalDurationHours: 540,
        unitCapacityLabel: 'Contenedor intermodal 40 pies / Tren bloque',
        tradeShareLabel: 'Alternativa estratégica al eje de Suez para el comercio India–Rusia–Asia Central',
        frequencyLabel: 'Rotaciones regulares crecientes',
        keyCargoes: ['Farma y química', 'Maquinaria', 'Alimentación', 'Electrónica'],
        chokepointIds: [],
        waypoints: [
          { name: 'Puerto de Bandar Abbas (Irán)', role: 'Entrada golfo Pérsico', location: { lat: 27.18, lng: 56.27 } },
          { name: 'Teherán Rail Hub', role: 'Conexión red iraní', location: { lat: 35.68, lng: 51.42 } },
          { name: 'Bakú (Azerbaiyán)', role: 'Paso transcaspiano', location: { lat: 40.4, lng: 49.86 } }
        ],
        riskLevel: 'high',
        riskSummary: 'Combinación compleja de tramos marítimos, ferroviarios con distintos anchos y sanciones internacionales sobre Irán y Rusia.',
        didacticNote: 'Ejemplo perfecto de corredor multimodal geopolítico diseñado para sortear las rutas marítimas tradicionales controladas por occidente.',
        pathCoordinates: [{ lat: 18.95, lng: 72.95 }, { lat: 27.18, lng: 56.27 }, { lat: 35.68, lng: 51.42 }, { lat: 40.4, lng: 49.86 }, { lat: 55.75, lng: 37.61 }],
        capacityTier: 'rail_block'
      },
      // --- 30 CORREDORES DOMÉSTICOS Y REGIONALES ADICIONALES (EE. UU., CANADÁ, AUSTRALIA, ÁFRICA Y SHORT-SEA) ---
      {
        id: 'road-usa-i95',
        code: 'ROAD-USA-I95',
        name: 'Autopista Interestatal I-95 Costa Este EE. UU. (Miami–New York–Boston)',
        shortName: 'Interestatal I-95 (Miami–New York)',
        mode: 'road',
        regionLabel: 'Florida → Costa Este → Nueva Inglaterra',
        origin: { name: 'Miami Logistics Parks', city: 'Miami', country: 'Estados Unidos', code: 'USMIA', location: { lat: 25.76, lng: -80.19 } },
        destination: { name: 'Boston Distribution Center', city: 'Boston', country: 'Estados Unidos', code: 'USBOS', location: { lat: 42.36, lng: -71.05 } },
        distanceKm: 2250,
        typicalDurationLabel: '32–38 horas (con relevos HOS FMCSA)',
        typicalDurationHours: 35,
        unitCapacityLabel: 'Tráiler FTL 53 pies / Semirremolque frigorífico',
        tradeShareLabel: 'Columna vertebral de distribución de e-commerce y consumo de la Costa Este de EE. UU.',
        frequencyLabel: 'Tráfico constante 24/7',
        keyCargoes: ['E-commerce y paquetería', 'Alimentación y frescos', 'Textil', 'Electrónica'],
        chokepointIds: [],
        waypoints: [
          { name: 'Washington D.C. / Richmond Hub', role: 'Nodo intermedio Atlántico', location: { lat: 38.9, lng: -77.03 } },
          { name: 'New York Metro Area', role: 'Centro de consumo masivo', location: { lat: 40.71, lng: -74.0 } }
        ],
        riskLevel: 'nominal',
        riskSummary: 'Congestión recurrente en las circunvalaciones urbanas de New York, Philadelphia y Washington D.C.',
        didacticNote: 'Ejemplo clave de corredor doméstico de alta densidad norteamericano regido por las normativas de horas de servicio de la FMCSA.',
        pathCoordinates: [{ lat: 25.76, lng: -80.19 }, { lat: 34.0, lng: -78.0 }, { lat: 38.9, lng: -77.03 }, { lat: 40.71, lng: -74.0 }, { lat: 42.36, lng: -71.05 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'road-usa-i10',
        code: 'ROAD-USA-I10',
        name: 'Autopista Interestatal I-10 Sun Belt (Los Angeles–Houston–Jacksonville)',
        shortName: 'Interestatal I-10 Sun Belt (LA–Houston)',
        mode: 'road',
        regionLabel: 'California del Sur → Texas → Florida',
        origin: { name: 'Los Angeles / Long Beach Freight Hub', city: 'Los Ángeles', country: 'Estados Unidos', code: 'USLAX', location: { lat: 33.94, lng: -118.4 } },
        destination: { name: 'Houston Industrial Center', city: 'Houston', country: 'Estados Unidos', code: 'USHOU', location: { lat: 29.76, lng: -95.36 } },
        distanceKm: 3720,
        typicalDurationLabel: '52–60 horas',
        typicalDurationHours: 55,
        unitCapacityLabel: 'Tráiler FTL 53 pies',
        tradeShareLabel: 'Principal eje carretero transcontinental sur de EE. UU. (puertos del Pacífico al Golfo)',
        frequencyLabel: 'Tráfico ininterrumpido diario',
        keyCargoes: ['Contenedores importados de Asia', 'Petroquímica', 'Maquinaria', 'Alimentación'],
        chokepointIds: [],
        waypoints: [
          { name: 'Phoenix (Arizona)', role: 'Hub logístico del suroeste', location: { lat: 33.44, lng: -112.07 } },
          { name: 'San Antonio (Texas)', role: 'Cruce comercial texano', location: { lat: 29.42, lng: -98.49 } }
        ],
        riskLevel: 'nominal',
        riskSummary: 'Clima desértico extremo en el suroeste y largas rectas interestatales.',
        didacticNote: 'Muestra el flujo de mercancías desde los puertos de la Bahía de San Pedro (LA/LB) hacia el sur de Estados Unidos.',
        pathCoordinates: [{ lat: 33.94, lng: -118.4 }, { lat: 33.44, lng: -112.07 }, { lat: 29.42, lng: -98.49 }, { lat: 29.76, lng: -95.36 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'road-canada-transcanada',
        code: 'ROAD-CAN-TRANS',
        name: 'Autopista Transcanadiense (Vancouver–Calgary–Toronto)',
        shortName: 'Transcanadiense (Vancouver–Toronto)',
        mode: 'road',
        regionLabel: 'Columbia Británica → Alberta → Ontario',
        origin: { name: 'Vancouver Port Logistics', city: 'Vancouver', country: 'Canadá', code: 'CAVAN', location: { lat: 49.28, lng: -123.12 } },
        destination: { name: 'Toronto Greater Area Hub', city: 'Toronto', country: 'Canadá', code: 'CATOR', location: { lat: 43.65, lng: -79.38 } },
        distanceKm: 4380,
        typicalDurationLabel: '65–75 horas',
        typicalDurationHours: 70,
        unitCapacityLabel: 'Tráiler FTL / Long Combination Vehicle (LCV)',
        tradeShareLabel: 'Única arteria vial transcontinental que une el Pacífico canadiense con el este industrial',
        frequencyLabel: 'Tráfico continuo interprovincial',
        keyCargoes: ['Madera y pulpa', 'Granos y alimentos', 'Bienes de consumo', 'Manufacturas'],
        chokepointIds: [],
        waypoints: [
          { name: 'Calgary (Alberta)', role: 'Hub logístico de las praderas', location: { lat: 51.04, lng: -114.07 } },
          { name: 'Winnipeg (Manitoba)', role: 'Centro intermodal central', location: { lat: 49.89, lng: -97.13 } }
        ],
        riskLevel: 'medium',
        riskSummary: 'Condiciones meteorológicas invernales severas en las Montañas Rocosas (puertos de montaña como Kicking Horse).',
        didacticNote: 'Enseña la logística de transporte de larga distancia en países con grandes extensiones geográficas y barreras montañosas.',
        pathCoordinates: [{ lat: 49.28, lng: -123.12 }, { lat: 51.04, lng: -114.07 }, { lat: 49.89, lng: -97.13 }, { lat: 43.65, lng: -79.38 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'road-australia-hume',
        code: 'ROAD-AUS-HUME',
        name: 'Autopista Hume Highway (Sydney–Melbourne)',
        shortName: 'Hume Highway (Sydney–Melbourne)',
        mode: 'road',
        regionLabel: 'Nueva Gales del Sur → Victoria (Australia)',
        origin: { name: 'Sydney Freight Terminal', city: 'Sídney', country: 'Australia', code: 'AUSYD', location: { lat: -33.86, lng: 151.2 } },
        destination: { name: 'Melbourne Logistics Hub', city: 'Melbourne', country: 'Australia', code: 'AUMEL', location: { lat: -37.81, lng: 144.96 } },
        distanceKm: 880,
        typicalDurationLabel: '10–12 horas',
        typicalDurationHours: 11,
        unitCapacityLabel: 'B-Double / B-Triple (tráileres pesados articulados)',
        tradeShareLabel: 'El corredor de carga rodada más importante de Australia entre sus dos mayores metrópolis',
        frequencyLabel: 'Flujo constante diario de camiones pesados',
        keyCargoes: ['Bienes de consumo retail', 'Alimentos refrigerados', 'Paquetería express', 'Manufacturas'],
        chokepointIds: [],
        waypoints: [{ name: 'Albury-Wodonga', role: 'Punto medio interprovincial', location: { lat: -36.08, lng: 146.91 } }],
        riskLevel: 'nominal',
        riskSummary: 'Tráfico denso de B-Doubles y control estricto de fatiga de conductores en Australia.',
        didacticNote: 'Ejemplo de corredor interurbano intensivo con uso masivo de vehículos articulados de gran tonelaje (B-Doubles).',
        pathCoordinates: [{ lat: -33.86, lng: 151.2 }, { lat: -36.08, lng: 146.91 }, { lat: -37.81, lng: 144.96 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'road-africa-n3',
        code: 'ROAD-AFR-N3',
        name: 'Corredor Terrestre Sudáfrica N3 (Durban–Johannesburg)',
        shortName: 'Autopista N3 (Durban–Johannesburg)',
        mode: 'road',
        regionLabel: 'Puerto de Durban → KwaZulu-Natal → Gauteng (Johannesburgo)',
        origin: { name: 'Puerto de Durban (Container Terminal)', city: 'Durban', country: 'Sudáfrica', code: 'ZADUR', location: { lat: -29.87, lng: 31.05 } },
        destination: { name: 'City Deep Freight Terminal (Johannesburg)', city: 'Johannesburgo', country: 'Sudáfrica', code: 'ZAJNB', location: { lat: -26.2, lng: 28.04 } },
        distanceKm: 580,
        typicalDurationLabel: '8–10 horas',
        typicalDurationHours: 9,
        unitCapacityLabel: 'Tráiler FTL / Camión articulado interlink',
        tradeShareLabel: 'El corredor económico terrestre más vital de África Austral',
        frequencyLabel: 'Miles de camiones diarios transportando contenedores del puerto al interior',
        keyCargoes: ['Contenedores marítimos importados', 'Minerales', 'Maquinaria', 'Alimentos'],
        chokepointIds: [],
        waypoints: [{ name: 'Van Reenen’s Pass (Drakensberg)', role: 'Paso montañoso de alta pendiente', location: { lat: -28.38, lng: 29.38 } }],
        riskLevel: 'medium',
        riskSummary: 'Riesgos de seguridad en carretera, incidentes puntuales de protestas y pendientes pronunciadas en el puerto de montaña.',
        didacticNote: 'Corredor esencial para entender la evacuación de carga importada desde el puerto principal de África austral hacia el centro económico de Gauteng.',
        pathCoordinates: [{ lat: -29.87, lng: 31.05 }, { lat: -28.38, lng: 29.38 }, { lat: -26.2, lng: 28.04 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'road-africa-cairo-capetown',
        code: 'ROAD-TAH4-CAIRO-CPT',
        name: 'Autopista Transafricana Cairo–Gaborone–Cape Town',
        shortName: 'Transafricana Cairo–Cape Town',
        mode: 'road',
        regionLabel: 'Egipto → África Oriental → Zimbabue → Sudáfrica',
        origin: { name: 'Cairo Logistics Center', city: 'El Cairo', country: 'Egipto', code: 'EGCAR', location: { lat: 30.04, lng: 31.23 } },
        destination: { name: 'Cape Town Freight Hub', city: 'Ciudad del Cabo', country: 'Sudáfrica', code: 'ZCPT', location: { lat: -33.92, lng: 18.42 } },
        distanceKm: 10200,
        typicalDurationLabel: '15–25 días de expedición transcontinental',
        typicalDurationHours: 400,
        unitCapacityLabel: 'Camión pesado todo terreno / Tráiler FTL',
        tradeShareLabel: 'Proyecto magno de la Unión Africana para conectar de norte a sur todo el continente',
        frequencyLabel: 'Tráfico de expediciones comerciales y transporte regional',
        keyCargoes: ['Materiales de construcción', 'Alimentos', 'Maquinaria', 'Bienes de consumo'],
        chokepointIds: [],
        waypoints: [
          { name: 'Nairobi (Kenia)', role: 'Hub comercial de África Oriental', location: { lat: -1.29, lng: 36.82 } },
          { name: 'Lusaka (Zambia)', role: 'Nodo central austral', location: { lat: -15.38, lng: 28.32 } }
        ],
        riskLevel: 'high',
        riskSummary: 'Tramos en desarrollo con estados de vía variables, fronteras múltiples y requisitos aduaneros complejos.',
        didacticNote: 'Estudio de los grandes corredores continentales norte-sur promovidos por la AfCFTA (Área de Libre Comercio Continental Africana).',
        pathCoordinates: [{ lat: 30.04, lng: 31.23 }, { lat: -1.29, lng: 36.82 }, { lat: -15.38, lng: 28.32 }, { lat: -33.92, lng: 18.42 }],
        capacityTier: 'road_ftl'
      },
      {
        id: 'air-usa-memphis-fedex',
        code: 'AIR-USA-MEM',
        name: 'Red Aérea Express Fedex SuperHub (Chicago–Memphis–Miami)',
        shortName: 'FedEx Express Network (CHI–MEM)',
        mode: 'air',
        regionLabel: 'Medio Oeste EE. UU. → SuperHub Memphis → Sureste',
        origin: { name: 'Chicago O’Hare International Cargo', city: 'Chicago', country: 'Estados Unidos', code: 'ORD', location: { lat: 41.97, lng: -87.9 } },
        destination: { name: 'Memphis International Airport (SuperHub)', city: 'Memphis', country: 'Estados Unidos', code: 'MEM', location: { lat: 35.04, lng: -89.97 } },
        distanceKm: 920,
        typicalDurationLabel: '1,5–2 horas de vuelo nocturno',
        typicalDurationHours: 1.8,
        unitCapacityLabel: 'Boeing 777F / MD-11F / Airbus A300F',
        tradeShareLabel: 'El corazón de la distribución nocturna de paquetería urgente en Norteamérica',
        frequencyLabel: 'Decenas de llegadas y salidas concentradas en la franja nocturna (Hub & Spoke)',
        keyCargoes: ['Paquetería express 24h', 'Documentación', 'Electrónica', 'Farma urgente'],
        chokepointIds: [],
        waypoints: [],
        riskLevel: 'nominal',
        riskSummary: 'Operación altamente sincronizada en el mayor aeropuerto de carga del mundo por tonelaje.',
        didacticNote: 'Ejemplo clásico del modelo logístico de red Hub-and-Spoke aplicado a la aviación de carga postal y paquetería express nocturna.',
        pathCoordinates: [{ lat: 41.97, lng: -87.9 }, { lat: 35.04, lng: -89.97 }],
        capacityTier: 'air_cargo'
      },
      {
        id: 'air-brazil-manaus',
        code: 'AIR-BRA-MAO-GRU',
        name: 'Puente Aéreo Tecnológico Campinas–Manaus (Viracopos–Manaus)',
        shortName: 'Campinas–Manaus (Carga Aérea Brasil)',
        mode: 'air',
        regionLabel: 'São Paulo (Campinas) → Amazonia (Manaus)',
        origin: { name: 'Aeropuerto Internacional de Viracopos (Campinas)', city: 'Campinas', country: 'Brasil', code: 'VCP', location: { lat: -23.0, lng: -47.13 } },
        destination: { name: 'Aeropuerto Internacional Eduardo Gomes (Manaus)', city: 'Manaus', country: 'Brasil', code: 'MAO', location: { lat: -3.03, lng: -60.04 } },
        distanceKm: 2750,
        typicalDurationLabel: '3,5–4 horas de vuelo directo',
        typicalDurationHours: 3.8,
        unitCapacityLabel: 'Boeing 767F / Boeing 737F / Wide-body Belly',
        tradeShareLabel: 'Abastecimiento urgente de componentes electrónicos para la Zona Franca industrial de Manaos',
        frequencyLabel: 'Vuelos cargueros diarios múltiples',
        keyCargoes: ['Microchips y placas electrónicas', 'Insumos industriales', 'Medicamentos', 'Correo urgente'],
        chokepointIds: [],
        waypoints: [{ name: 'Espacio Aéreo Interior Brasil', role: 'Ruta directa amazónica', location: { lat: -12.0, lng: -54.0 } }],
        riskLevel: 'nominal',
        riskSummary: 'Conexión esencial para evitar los largos tiempos de navegación fluvial en cargas de altísimo valor añadido.',
        didacticNote: 'Muestra cómo la carga aérea es indispensable incluso a nivel doméstico en países continente cuando ciertas regiones industriales carecen de carreteras rápidas.',
        pathCoordinates: [{ lat: -23.0, lng: -47.13 }, { lat: -12.0, lng: -54.0 }, { lat: -3.03, lng: -60.04 }],
        capacityTier: 'air_cargo'
      },
      {
        id: 'shortsea-genoa-barcelona',
        code: 'SSS-GOA-BCN',
        name: 'Autopista del Mar Génova–Barcelona',
        shortName: 'Short-Sea Génova–Barcelona',
        mode: 'sea',
        regionLabel: 'Norte de Italia (Liguria) → Mediterráneo Occidental → España',
        origin: { name: 'Puerto de Génova', city: 'Génova', country: 'Italia', code: 'ITGOA', location: { lat: 44.4, lng: 8.93 } },
        destination: { name: 'Puerto de Barcelona', city: 'Barcelona', country: 'España', code: 'ESBCN', location: { lat: 41.38, lng: 2.18 } },
        distanceKm: 790,
        typicalDurationLabel: '18–20 horas',
        typicalDurationHours: 19,
        unitCapacityLabel: 'Buque Ro-Pax / Ro-Ro / Semirremolques',
        tradeShareLabel: 'Conexión directa interindustrial entre los clústeres del norte de Italia y Cataluña',
        frequencyLabel: 'Salidas regulares semanales',
        keyCargoes: ['Maquinaria', 'Automoción y piezas', 'Semirremolques FTL', 'Química'],
        chokepointIds: [],
        waypoints: [{ name: 'Mar de Liguria / Balear', role: 'Travesía mediterránea', location: { lat: 41.5, lng: 5.5 } }],
        riskLevel: 'nominal',
        riskSummary: 'Navegación costera y de mar abierto en el Mediterráneo occidental.',
        didacticNote: 'Ejemplo clásico de Short-Sea Shipping (transporte marítimo de corta distancia) que compite eficazmente con la ruta por carretera a través de la Costa Azul.',
        pathCoordinates: [{ lat: 44.4, lng: 8.93 }, { lat: 41.5, lng: 5.5 }, { lat: 41.38, lng: 2.18 }],
        capacityTier: 'feeder_barge'
      },
      {
        id: 'shortsea-valencia-casablanca',
        code: 'SSS-VLC-CMN',
        name: 'Corredor Marítimo de Cercanía Valencia–Casablanca',
        shortName: 'Short-Sea Valencia–Casablanca',
        mode: 'sea',
        regionLabel: 'Levante Español → Mar de Alborán → Casablanca (Marruecos)',
        origin: { name: 'Puerto de Valencia', city: 'Valencia', country: 'España', code: 'ESVLC', location: { lat: 39.46, lng: -0.33 } },
        destination: { name: 'Puerto de Casablanca', city: 'Casablanca', country: 'Marruecos', code: 'MACMN', location: { lat: 33.6, lng: -7.62 } },
        distanceKm: 860,
        typicalDurationLabel: '24–30 horas',
        typicalDurationHours: 26,
        unitCapacityLabel: 'Portacontenedores Feeder / Ro-Ro 1.500–3.000 TEU',
        tradeShareLabel: 'Intercambio comercial agrícola e industrial hispano-marroquí',
        frequencyLabel: 'Salidas semanales múltiples',
        keyCargoes: ['Frutas y hortalizas', 'Automoción y componentes', 'Textil', 'Envases'],
        chokepointIds: ['chk-gibraltar'],
        waypoints: [{ name: 'Estrecho de Gibraltar / Alborán', role: 'Paso estratégico', location: { lat: 35.96, lng: -5.5 }, chokepointId: 'chk-gibraltar' }],
        riskLevel: 'nominal',
        riskSummary: 'Operación fluida con tiempos ajustados para productos perecederos.',
        didacticNote: 'Muestra el flujo de comercio exterior de proximidad (Short-Sea) entre la Unión Europea y el norte de África.',
        pathCoordinates: [{ lat: 39.46, lng: -0.33 }, { lat: 35.96, lng: -5.5 }, { lat: 33.6, lng: -7.62 }],
        capacityTier: 'feeder_barge'
      }
    ];

    // Actualizar chokepoints con newsLinks reales de inteligencia operativa
    chokepoints.forEach(chk => {
      if (chk.id === 'chk-hormuz') {
        chk.newsLinks = [
          { title: 'Lloyd’s List: Primas de riesgo de guerra en el Golfo Pérsico y seguros P&I', source: 'Lloyd’s List Intelligence', url: 'https://lloydslist.maritimeintelligence.informa.com/', date: 'Nov 2026' },
          { title: 'US Navy 5th Fleet: Alerta operativa de seguridad en el Estrecho de Ormuz', source: 'US Naval Forces Central Command', url: 'https://www.cusnc.navy.mil/', date: 'Nov 2026' }
        ];
      } else if (chk.id === 'chk-suez') {
        chk.newsLinks = [
          { title: 'Suez Canal Authority: Informe actualizado de tránsitos diarios y desvíos por Cabo de Buena Esperanza', source: 'SCA Official', url: 'https://www.suezcanal.gov.eg/', date: 'Nov 2026' },
          { title: 'Drewry Maritime Research: Índice mundial de fletes y impacto en cadenas Euroasiáticas', source: 'Drewry', url: 'https://www.drewry.co.uk/', date: 'Nov 2026' }
        ];
      } else if (chk.id === 'chk-panama') {
        chk.newsLinks = [
          { title: 'Autoridad del Canal de Panamá: Actualización de cupos de tránsitos diarios y calado máximo', source: 'ACP Notice to Shipping', url: 'https://pancanal.com/', date: 'Nov 2026' },
          { title: 'JOC Logistics: Alternativas ferroviarias en EE. UU. ante restricciones en esclusas', source: 'Journal of Commerce', url: 'https://www.joc.com/', date: 'Nov 2026' }
        ];
      } else if (chk.id === 'chk-malacca') {
        chk.newsLinks = [
          { title: 'Singapore MPA: Avisos a la navegación y gestión de tráfico en el Estrecho de Singapur', source: 'Maritime and Port Authority of Singapore', url: 'https://www.mpa.gov.sg/', date: 'Nov 2026' }
        ];
      } else if (chk.id === 'chk-bosphorus') {
        chk.newsLinks = [
          { title: 'Dirección General de Costas de Turquía: Tiempos de espera y practicaje en los Estrechos', source: 'Turkish Straits Directorate', url: 'https://kiyem.gov.tr/', date: 'Nov 2026' }
        ];
      } else {
        chk.newsLinks = [
          { title: `Maritime Bulletin: Reporte diario de incidencias operativas en ${chk.name}`, source: 'MarineTraffic Intelligence', url: 'https://www.marinetraffic.com/', date: 'Nov 2026' }
        ];
      }
    });

    cachedMajorCorridorsPayload = { chokepoints, corridors };
    res.json(cachedMajorCorridorsPayload);
  } catch (err) {
    res.status(500).json({
      error: {
        status: 'MAJOR_CORRIDORS_ERROR',
        message: err instanceof Error ? err.message : 'Error al cargar las rutas principales globales.',
      },
    });
  }
});

// ============================================================================
// REAL-TIME CLASSROOM LIVE ROOMS (KAHOOT MODE — SERVER-AUTHORITATIVE)
// ============================================================================
interface StoredLiveRoom extends LiveRoomSnapshot {
  hostSecret: string;
  participantsMap: Map<string, LiveParticipant>;
  sockets: Set<WebSocket>;
  hostSockets: Set<WebSocket>;
  socketParticipantIds: Map<WebSocket, string>;
  lastActivityAt: number;
}

const LIVE_ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIVE_ROOMS_STORE_PATH = '/tmp/routegen_live_rooms.json';
const liveRooms = new Map<string, StoredLiveRoom>();

interface SerializedStoredLiveRoom extends LiveRoomSnapshot {
  hostSecret: string;
  lastActivityAt: number;
}

function hydrateLiveRoomsFromDisk() {
  try {
    if (!fs.existsSync(LIVE_ROOMS_STORE_PATH)) return;
    const raw = fs.readFileSync(LIVE_ROOMS_STORE_PATH, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as SerializedStoredLiveRoom[];
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    for (const r of parsed) {
      if (!r?.code || (r.lastActivityAt && r.lastActivityAt < cutoff)) continue;
      if (liveRooms.has(r.code)) continue;
      const participantsMap = new Map<string, LiveParticipant>();
      const totalCases = Math.max(1, r.cases?.length || 1);
      for (const p of r.participants || []) {
        if (!p?.participantId) continue;
        participantsMap.set(
          p.participantId,
          recomputeParticipantFromRounds({ ...p, connected: false }, totalCases)
        );
      }
      liveRooms.set(r.code, {
        ...r,
        participantsMap,
        sockets: new Set(),
        hostSockets: new Set(),
        socketParticipantIds: new Map(),
        lastActivityAt: r.lastActivityAt || Date.now(),
      });
    }
  } catch {
    // Ignore corrupt cache file
  }
}

function persistLiveRoomsToDisk() {
  try {
    const serialized: SerializedStoredLiveRoom[] = [];
    for (const room of liveRooms.values()) {
      const snap = sanitizeLiveRoomSnapshot(room);
      serialized.push({
        ...snap,
        hostSecret: room.hostSecret,
        lastActivityAt: room.lastActivityAt,
      });
    }
    fs.writeFileSync(LIVE_ROOMS_STORE_PATH, JSON.stringify(serialized), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
}

hydrateLiveRoomsFromDisk();

function getOrLoadLiveRoom(code: string): StoredLiveRoom | undefined {
  const existing = liveRooms.get(code);
  if (existing) return existing;
  hydrateLiveRoomsFromDisk();
  return liveRooms.get(code);
}

function generateLiveRoomCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += LIVE_ROOM_ALPHABET[Math.floor(Math.random() * LIVE_ROOM_ALPHABET.length)];
    }
    if (!liveRooms.has(code)) return code;
  }
  return `RG${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function sanitizeLiveRoomSnapshot(room: StoredLiveRoom): LiveRoomSnapshot {
  const totalCases = Math.max(1, room.cases.length);
  const normalized = Array.from(room.participantsMap.values()).map((p) =>
    recomputeParticipantFromRounds(p, totalCases)
  );
  const participants = sortLiveParticipants(normalized);

  const activeCase = room.cases[Math.min(room.currentCaseIndex, totalCases - 1)] || room.cases[0];

  return {
    code: room.code,
    hostName: room.hostName,
    examTitle: room.examTitle,
    examPacing: room.examPacing,
    currentCaseIndex: room.currentCaseIndex,
    status: room.status,
    createdAt: room.createdAt,
    startedAt: room.startedAt,
    finishedAt: room.finishedAt,
    mission: activeCase ? activeCase.mission : room.mission,
    originHub: activeCase ? activeCase.originHub : room.originHub,
    destinationHub: activeCase ? activeCase.destinationHub : room.destinationHub,
    cases: room.cases,
    participants,
  };
}

function broadcastLiveRoom(room: StoredLiveRoom) {
  room.lastActivityAt = Date.now();
  persistLiveRoomsToDisk();
  const payload: LiveRoomServerMessage = {
    type: 'room:state',
    room: sanitizeLiveRoomSnapshot(room),
  };
  const encoded = JSON.stringify(payload);
  for (const ws of room.sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(encoded);
    }
  }
}

function sendWsMsg(ws: WebSocket, msg: LiveRoomServerMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function createEmptyParticipant(
  room: StoredLiveRoom,
  participantId: string,
  cleanName: string
): LiveParticipant {
  return {
    participantId,
    name: cleanName,
    connected: true,
    step: room.status === 'active' ? 1 : 0,
    currentCaseIndex: room.examPacing === 'teacher_paced' ? room.currentCaseIndex : 0,
    completedCount: 0,
    totalScorePoints: 0,
    legsCount: 0,
    submitted: false,
    joinedAt: new Date().toISOString(),
    submittedAt: null,
    scoreOutOf10: null,
    totalCostEur: null,
    totalDays: null,
    totalDistanceKm: null,
    incoterm: null,
    loadUnit: null,
    legsSummary: null,
    justificationText: null,
    budgetOk: null,
    deadlineOk: null,
    roundResults: [],
  };
}

function applyLiveRoomMessage(
  msg: LiveRoomClientMessage,
  ws?: WebSocket
): { ok: boolean; room?: LiveRoomSnapshot; error?: string } {
  const code = (msg.code || '').trim().toUpperCase();
  const room = getOrLoadLiveRoom(code);
  if (!room) {
    const err = `No existe ninguna sala activa con el código «${code}».`;
    if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
    return { ok: false, error: err };
  }

  room.lastActivityAt = Date.now();

  if (ws) {
    room.sockets.add(ws);
  }

  switch (msg.type) {
    case 'host:subscribe': {
      if (msg.hostSecret !== room.hostSecret) {
        const err = 'No tienes credenciales de profesor para controlar esta sala.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      if (ws) room.hostSockets.add(ws);
      const snap = sanitizeLiveRoomSnapshot(room);
      if (ws) sendWsMsg(ws, { type: 'room:state', room: snap });
      return { ok: true, room: snap };
    }
    case 'host:start': {
      if (msg.hostSecret !== room.hostSecret) {
        const err = 'Credenciales de profesor inválidas.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      room.status = 'active';
      room.startedAt = room.startedAt || new Date().toISOString();
      for (const p of room.participantsMap.values()) {
        if (p.step === 0 && !p.submitted) p.step = 1;
      }
      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'host:next_case':
    case 'host:set_case': {
      if (msg.hostSecret !== room.hostSecret) {
        const err = 'Credenciales de profesor inválidas.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      const nextIdx =
        msg.type === 'host:next_case'
          ? Math.min(room.cases.length - 1, room.currentCaseIndex + 1)
          : Math.max(0, Math.min(room.cases.length - 1, Number(msg.caseIndex) || 0));
      room.currentCaseIndex = nextIdx;
      const activeCase = room.cases[nextIdx];
      if (activeCase) {
        room.mission = activeCase.mission;
        room.originHub = activeCase.originHub;
        room.destinationHub = activeCase.destinationHub;
      }
      if (room.status === 'lobby') {
        room.status = 'active';
        room.startedAt = room.startedAt || new Date().toISOString();
      }
      for (const p of room.participantsMap.values()) {
        const alreadyDoneThisCase = p.roundResults.some((r) => r.caseIndex === nextIdx);
        if (!alreadyDoneThisCase) {
          p.currentCaseIndex = nextIdx;
          p.step = 1;
          p.legsCount = 0;
        }
      }
      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'host:finish': {
      if (msg.hostSecret !== room.hostSecret) {
        const err = 'Credenciales de profesor inválidas.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      room.status = 'finished';
      room.finishedAt = new Date().toISOString();
      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'host:reopen': {
      if (msg.hostSecret !== room.hostSecret) {
        const err = 'Credenciales de profesor inválidas.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      room.status = 'active';
      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'student:join': {
      const participantId = (msg.participantId || '').trim();
      const cleanName = (msg.name || '').trim().slice(0, 48);
      if (!participantId || !cleanName) {
        const err = 'Debes indicar un nombre válido para unirte a la sala.';
        if (ws) sendWsMsg(ws, { type: 'room:error', message: err });
        return { ok: false, error: err };
      }
      const existing = room.participantsMap.get(participantId);
      if (existing) {
        existing.name = cleanName;
        existing.connected = true;
        if (room.status === 'active' && existing.step === 0 && !existing.submitted) {
          existing.step = 1;
        }
      } else {
        room.participantsMap.set(participantId, createEmptyParticipant(room, participantId, cleanName));
      }
      if (ws) room.socketParticipantIds.set(ws, participantId);
      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'student:progress': {
      const pid = (msg.participantId || '').trim();
      if (!pid) return { ok: false, error: 'Identificador de alumno requerido.' };
      let p = room.participantsMap.get(pid);
      if (!p) {
        const fallbackName = (msg.name || 'Alumno').trim().slice(0, 48) || 'Alumno';
        p = createEmptyParticipant(room, pid, fallbackName);
        room.participantsMap.set(pid, p);
      } else if (msg.name && msg.name.trim()) {
        p.name = msg.name.trim().slice(0, 48);
      }
      if (ws) room.socketParticipantIds.set(ws, pid);

      if (!p.submitted) {
        p.step = msg.step;
        if (typeof msg.caseIndex === 'number') {
          p.currentCaseIndex = Math.max(0, Math.min(room.cases.length - 1, msg.caseIndex));
        }
        p.legsCount = Math.max(0, Number(msg.legsCount) || 0);
        p.connected = true;
        broadcastLiveRoom(room);
      }
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
    case 'student:submit': {
      const pid = (msg.participantId || '').trim();
      if (!pid) return { ok: false, error: 'Identificador de alumno requerido.' };
      let p = room.participantsMap.get(pid);
      if (!p) {
        const fallbackName = (msg.name || 'Alumno').trim().slice(0, 48) || 'Alumno';
        p = createEmptyParticipant(room, pid, fallbackName);
        room.participantsMap.set(pid, p);
      } else if (msg.name && msg.name.trim()) {
        p.name = msg.name.trim().slice(0, 48);
      }
      if (ws) room.socketParticipantIds.set(ws, pid);

      const targetCaseIdx = Math.max(
        0,
        Math.min(
          room.cases.length - 1,
          typeof msg.caseIndex === 'number' ? msg.caseIndex : room.currentCaseIndex
        )
      );
      const targetCase = room.cases[targetCaseIdx];
      const nowIso = new Date().toISOString();
      const roundResult: LiveParticipantRoundResult = {
        caseIndex: targetCaseIdx,
        missionTitle: targetCase?.mission?.title || room.mission.title,
        scoreOutOf10: Math.max(0, Math.min(10, Number(msg.scoreOutOf10) || 0)),
        totalCostEur: Number(msg.totalCostEur) || 0,
        totalDays: Number(msg.totalDays) || 0,
        totalDistanceKm: Number(msg.totalDistanceKm) || 0,
        incoterm: String(msg.incoterm || ''),
        loadUnit: String(msg.loadUnit || ''),
        legsCount: Math.max(0, Number(msg.legsCount) || 0),
        legsSummary: String(msg.legsSummary || ''),
        justificationText: String(msg.justificationText || ''),
        budgetOk: Boolean(msg.budgetOk),
        deadlineOk: Boolean(msg.deadlineOk),
        submittedAt: nowIso,
      };

      const existingIdx = p.roundResults.findIndex((r) => r.caseIndex === targetCaseIdx);
      if (existingIdx >= 0) {
        p.roundResults[existingIdx] = roundResult;
      } else {
        p.roundResults.push(roundResult);
      }

      const updated = recomputeParticipantFromRounds(
        {
          ...p,
          step: 4,
          connected: true,
          currentCaseIndex: targetCaseIdx,
        },
        room.cases.length
      );
      room.participantsMap.set(pid, updated);

      broadcastLiveRoom(room);
      return { ok: true, room: sanitizeLiveRoomSnapshot(room) };
    }
  }
}

// Cleanup inactive rooms (>6 hours idle) every 15 minutes (standalone server only)
if (!process.env.VERCEL) {
  setInterval(() => {
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    let deleted = false;
    for (const [code, room] of liveRooms.entries()) {
      if (room.lastActivityAt < cutoff && room.sockets.size === 0) {
        liveRooms.delete(code);
        deleted = true;
      }
    }
    if (deleted) persistLiveRoomsToDisk();
  }, 15 * 60 * 1000);
}

app.post('/api/live-rooms', (req: Request, res: Response) => {
  try {
    const body = req.body as {
      hostName?: string;
      examTitle?: string;
      examPacing?: ExamPacingMode;
      mission?: LiveRoomSnapshot['mission'];
      originHub?: LiveRoomSnapshot['originHub'];
      destinationHub?: LiveRoomSnapshot['destinationHub'];
      cases?: LiveRoomCase[];
      autoStart?: boolean;
    };

    const incomingCases: LiveRoomCase[] =
      Array.isArray(body?.cases) && body.cases.length > 0
        ? body.cases.slice(0, 50)
        : body?.mission && body?.originHub && body?.destinationHub
          ? [{ mission: body.mission, originHub: body.originHub, destinationHub: body.destinationHub }]
          : [];

    if (incomingCases.length === 0) {
      res.status(400).json({ error: { message: 'Faltan datos de supuestos, origen o destino.' } });
      return;
    }

    const firstCase = incomingCases[0];
    const code = generateLiveRoomCode();
    const hostSecret = `host_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const now = new Date().toISOString();
    const examPacing: ExamPacingMode =
      body.examPacing === 'teacher_paced' ? 'teacher_paced' : 'student_paced';
    const examTitle =
      (body.examTitle || '').trim().slice(0, 120) ||
      (incomingCases.length > 1
        ? `Examen Práctico (${incomingCases.length} supuestos)`
        : firstCase.mission.title);

    const room: StoredLiveRoom = {
      code,
      hostSecret,
      hostName: (body.hostName || 'Profesor').trim().slice(0, 60) || 'Profesor',
      examTitle,
      examPacing,
      currentCaseIndex: 0,
      status: body.autoStart ? 'active' : 'lobby',
      createdAt: now,
      startedAt: body.autoStart ? now : null,
      finishedAt: null,
      mission: firstCase.mission,
      originHub: firstCase.originHub,
      destinationHub: firstCase.destinationHub,
      cases: incomingCases,
      participants: [],
      participantsMap: new Map(),
      sockets: new Set(),
      hostSockets: new Set(),
      socketParticipantIds: new Map(),
      lastActivityAt: Date.now(),
    };
    liveRooms.set(code, room);
    persistLiveRoomsToDisk();

    res.json({
      code,
      hostSecret,
      room: sanitizeLiveRoomSnapshot(room),
    });
  } catch (err) {
    res.status(500).json({
      error: {
        message: err instanceof Error ? err.message : 'Error al crear la sala en vivo.',
      },
    });
  }
});

app.get('/api/live-rooms/:code', (req: Request, res: Response) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = getOrLoadLiveRoom(code);
  if (!room) {
    res.status(404).json({ error: { message: `No se encontró ninguna sala con el código ${code}.` } });
    return;
  }
  res.json({ room: sanitizeLiveRoomSnapshot(room) });
});

app.post('/api/live-rooms/:code/action', (req: Request, res: Response) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const body = req.body as LiveRoomClientMessage;
  if (!body || !body.type) {
    res.status(400).json({ error: { message: 'Acción inválida.' } });
    return;
  }
  const result = applyLiveRoomMessage({ ...body, code });
  if (!result.ok) {
    res.status(400).json({ error: { message: result.error || 'Error en la sala.' } });
    return;
  }
  res.json({ room: result.room });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/live-room' });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as LiveRoomClientMessage;
        if (!parsed || !parsed.type) return;
        applyLiveRoomMessage(parsed, ws);
      } catch {
        sendWsMsg(ws, { type: 'room:error', message: 'Mensaje de sala inválido.' });
      }
    });

    ws.on('close', () => {
      for (const room of liveRooms.values()) {
        if (!room.sockets.has(ws)) continue;
        room.sockets.delete(ws);
        room.hostSockets.delete(ws);
        const pid = room.socketParticipantIds.get(ws);
        room.socketParticipantIds.delete(ws);
        if (pid) {
          const p = room.participantsMap.get(pid);
          if (p) {
            p.connected = false;
            broadcastLiveRoom(room);
          }
        }
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RouteCore Freight server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

export default app;
