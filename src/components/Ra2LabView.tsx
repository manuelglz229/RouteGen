import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  ColorScheme,
  Map as GoogleMap,
  RenderingType,
  useApiIsLoaded,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Compass,
  Download,
  FileText,
  Flame,
  History,
  Lightbulb,
  Loader2,
  LocateFixed,
  Minus,
  Package,
  Plane,
  Play,
  Plus,
  Printer,
  Radio,
  RotateCcw,
  Route as RouteIcon,
  Save,
  Scale,
  Search,
  Ship,
  TrainFront,
  Trash2,
  Truck,
  Undo2,
  Users,
  Warehouse,
  Waves,
  X,
  XCircle,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import {
  FLUVIAL_RIVER_SYSTEMS,
  INCOTERM_BREAKDOWNS,
  LAB_MODE_META,
  RA2_CARRIERS,
  RA2_HUBS,
  RA2_INCOTERMS,
  RA2_MISSIONS,
  SEA_ONLY_INCOTERMS,
  canReachByRoad,
  estimateFrequencyWait,
  evaluateRa2Mission,
  getFluvialBasinsForHub,
  getRelevantCrisesForCorridor,
  haversineKm,
  structureToRa2Hub,
  type LabLoadUnit,
  type LabMode,
  type Ra2CrisisScenario,
  type Ra2EvaluationReport,
  type Ra2Hub,
  type Ra2IncotermOption,
  type Ra2LegInput,
  type Ra2Mission,
} from '../data/ra2Cases';
import {
  WORLD_LOCATIONS_COUNT,
  getRandomSpawnTicker,
  spawnProceduralGameMission,
} from '../data/worldGamePool';
import type {
  LatLng,
  LogisticsStructure,
  StructureConnection,
  StructureKind,
} from '../types/logistics';
import {
  auth,
  fetchLiveRoomFromFirestore,
  fetchRa2Submissions,
  saveLiveRoomSnapshotToFirestore,
  saveRa2Submission,
  saveStudentLiveSubmissionToFirestore,
  subscribeToLiveRoomDoc,
  subscribeToLiveRoomSubmissions,
  type Ra2SubmissionRecord,
  type RouteGenUser,
} from '../utils/firebase';
import { useMapAppearance } from '../utils/mapStyleConfig';
import type {
  LiveParticipant,
  LiveParticipantRoundResult,
  LiveParticipantStep,
  LiveRoomClientMessage,
  LiveRoomServerMessage,
  LiveRoomSnapshot,
} from '../types/liveRoom';
import {
  deduplicateRoundResults,
  mergeLiveRoomSnapshots,
  recomputeParticipantFromRounds,
  sortLiveParticipants,
} from '../utils/liveRoomHelpers';
import {
  LiveClassLeaderboardCard,
  StudentJoinRoomModal,
  StudentLobbyScreen,
  TeacherCreateRoomPanel,
  TeacherLiveDashboard,
} from './LiveClassroomPanels';
import { analyzeLabLegsIncoterm } from '../utils/incotermRouteOverlay';
import { EvaluatedIncotermRouteMap } from './EvaluatedIncotermRouteMap';

interface Ra2LabViewProps {
  currentUser: RouteGenUser;
  pendingLiveJoin?: { code: string; name: string } | null;
  onConsumePendingLiveJoin?: () => void;
  pendingTeacherRoom?: { code: string; hostSecret: string; room: LiveRoomSnapshot } | null;
  onConsumePendingTeacherRoom?: () => void;
}

type PracticeStep = 1 | 2 | 3;
type GamePhase =
  | 'welcome'
  | 'spawning'
  | 'playing'
  | 'evaluated'
  | 'teacher_create'
  | 'teacher_live'
  | 'student_lobby';

interface PracticeSessionRound {
  missionId: string;
  missionTitle: string;
  scoreOutOf10: number;
  incoterm: string;
  totalCostEur: number;
  totalDays: number;
  completedAt: string;
}

interface DecisionAuditItem {
  id: string;
  title: string;
  status: 'correct' | 'partial' | 'wrong';
  chosen: string;
  feedback: string;
}

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function getLabModeIcon(mode: LabMode) {
  switch (mode) {
    case 'road':
      return Truck;
    case 'rail':
      return TrainFront;
    case 'sea':
      return Ship;
    case 'fluvial':
      return Waves;
    case 'air':
      return Plane;
  }
}

function getHubPinVisual(kind: Ra2Hub['kind']) {
  switch (kind) {
    case 'airport':
      return { Icon: Plane, bg: '#7C3AED', label: 'Aeropuerto' };
    case 'port':
      return { Icon: Ship, bg: '#0284C7', label: 'Puerto' };
    case 'rail_terminal':
      return { Icon: TrainFront, bg: '#0D9488', label: 'Terminal Rail' };
    case 'fluvial_port':
      return { Icon: Waves, bg: '#0EA5E9', label: 'Puerto Fluvial' };
    case 'logistics_hub':
      return { Icon: Warehouse, bg: '#EA580C', label: 'Centro Logístico' };
  }
}

const MODE_SHORT_LABEL: Record<LabMode, string> = {
  road: 'Camión',
  rail: 'Tren',
  sea: 'Barco',
  fluvial: 'Río',
  air: 'Avión',
};

const MODE_GUIDANCE: Record<LabMode, { targetKindLabel: string; apiKind: 'all' | StructureKind }> = {
  road: {
    targetKindLabel: 'todos los nodos (puertos, tren, aeropuertos y centros ZAL)',
    apiKind: 'all',
  },
  rail: {
    targetKindLabel: 'terminales ferroviarias y puertos secos',
    apiKind: 'rail_terminal',
  },
  sea: {
    targetKindLabel: 'puertos marítimos',
    apiKind: 'port',
  },
  fluvial: {
    targetKindLabel: 'puertos fluviales y ríos navegables',
    apiKind: 'all',
  },
  air: {
    targetKindLabel: 'aeropuertos de carga',
    apiKind: 'airport',
  },
};

const LOAD_UNIT_OPTIONS: Array<{
  id: LabLoadUnit;
  label: string;
  desc: string;
}> = [
  { id: 'FCL_40', label: "Contenedor 40' (FCL)", desc: 'Uso exclusivo · hasta 67 m³ / 26,5 t' },
  { id: 'FCL_20', label: "Contenedor 20' (FCL)", desc: 'Uso exclusivo · hasta 33 m³ / 21,8 t' },
  { id: 'REEFER_40', label: "Contenedor Frío 40' (Reefer)", desc: 'Temperatura controlada · hasta 59 m³' },
  { id: 'FTL', label: 'Camión Completo (FTL)', desc: 'Tráiler dedicado · hasta 82 m³ / 24,5 t' },
  { id: 'LCL', label: 'Grupaje Barco/Tren (LCL)', desc: 'Tarifa por peso/volumen (W/M)' },
  { id: 'LTL', label: 'Grupaje Palés Carretera (LTL)', desc: 'Carga parcial consolidada por peso/vol.' },
  { id: 'DRY_BULK', label: 'Granel Sólido (Bodega / Tolva / Bañera)', desc: 'Cereal, mineral o áridos sin envasar · permite FAS' },
  { id: 'LIQUID_BULK', label: 'Granel Líquido (Cisterna / ISO-Tank)', desc: 'Aceites o líquidos en tanque o buque cisterna · permite FAS' },
  { id: 'BREAKBULK', label: 'Carga General Breakbulk / Proyecto OOG', desc: 'Maquinaria pesada o piezas con grúa en muelle · permite FAS' },
  { id: 'RORO', label: 'Carga Rodada (Buque Ro-Ro / Portavehículos)', desc: 'Vehículos y semirremolques por rampa portuaria' },
  { id: 'AIR_ULD', label: 'Contenedor Aéreo (ULD)', desc: 'Carga rápida · equivalencia 1 m³ = 167 kg' },
];

function ra2HubToStructure(hub: Ra2Hub, kindOverride?: StructureKind): LogisticsStructure {
  const mappedKind: StructureKind =
    kindOverride ??
    (hub.kind === 'logistics_hub' || hub.kind === 'fluvial_port'
      ? 'logistics_terminal'
      : hub.kind);

  return {
    id: hub.id,
    name: hub.name,
    kind: mappedKind,
    kindLabel: hub.kindLabel,
    code: hub.code,
    city: hub.city,
    country: hub.country,
    address: `${hub.city}, ${hub.country}`,
    location: hub.location,
    source:
      mappedKind === 'airport'
        ? 'GLOBAL_AIR_NETWORK'
        : mappedKind === 'port'
          ? 'GLOBAL_PORT_NETWORK'
          : mappedKind === 'rail_terminal'
            ? 'RAIL_NETWORK'
            : 'GOOGLE_MAPS',
  };
}

function structConnMatchesHub(conn: StructureConnection, hub: Ra2Hub): boolean {
  if (conn.toStructure.id === hub.id) return true;
  const connCode = (conn.toStructure.code || '').toUpperCase().trim();
  const hubCode = (hub.code || '').toUpperCase().trim();
  if (connCode.length >= 3 && hubCode.length >= 3 && connCode === hubCode) return true;

  const dist = haversineKm(conn.toStructure.location, hub.location);
  if (conn.mode === 'sea' && hub.kind === 'port' && dist <= 22) return true;
  if (conn.mode === 'air' && hub.kind === 'airport' && dist <= 22) return true;
  if (
    conn.mode === 'rail' &&
    (hub.kind === 'rail_terminal' || hub.kind === 'port' || hub.kind === 'logistics_hub') &&
    dist <= 22
  ) {
    return true;
  }
  if (conn.mode === 'road' && dist <= 18) return true;
  return false;
}

interface ConnectableNodeMeta {
  mode: LabMode;
  serviceLabel: string;
  frequencyLabel: string;
  waitHours: number;
  distanceKm?: number;
  durationHours?: number;
  pathCoordinates?: LatLng[];
}

function getDepartureRestrictionMsg(hub: Ra2Hub | undefined, mode: LabMode): string | null {
  if (!hub || mode === 'road') return null;
  if (mode === 'air' && hub.kind !== 'airport') {
    return `${hub.city} no tiene aeropuerto. Usa Camión primero para llevar la carga hasta un aeropuerto.`;
  }
  if (mode === 'sea' && hub.kind !== 'port') {
    return `${hub.city} no tiene puerto marítimo. Lleva primero la carga en Camión o Tren hasta un puerto.`;
  }
  if (mode === 'rail' && !hub.supportedModes.includes('rail') && hub.kind !== 'rail_terminal') {
    return `Este punto en ${hub.city} no tiene estación ferroviaria. Lleva la carga en Camión hasta una terminal de tren o puerto.`;
  }
  if (
    mode === 'fluvial' &&
    !hub.supportedModes.includes('fluvial') &&
    hub.kind !== 'fluvial_port' &&
    getFluvialBasinsForHub(hub).length === 0
  ) {
    return `Este punto en ${hub.city} no tiene embarcadero fluvial navegable. Usa Camión o Tren hasta un puerto de río (Rin, Danubio, Yangtsé, Mississippi...).`;
  }
  return null;
}

const LabMapController: React.FC<{
  containerRef: React.RefObject<HTMLDivElement | null>;
  report: Ra2EvaluationReport;
  mission: Ra2Mission;
  hubDictionary: Record<string, Ra2Hub>;
  drawMode: LabMode;
  searchQuery: string;
  searchTriggerNonce: number;
  onNodesLoaded: (hubs: Ra2Hub[], loading: boolean) => void;
}> = ({
  containerRef,
  report,
  mission,
  hubDictionary,
  drawMode,
  searchQuery,
  searchTriggerNonce,
  onNodesLoaded,
}) => {
  const map = useMap();
  const linesRef = useRef<google.maps.Polyline[]>([]);
  const lastMissionRef = useRef<string>('');
  const fetchSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!map || !containerRef.current || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => {
      google.maps.event.trigger(map, 'resize');
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, [map, containerRef]);

  // Draw route polylines & auto-fit to spawned origin/destination
  useEffect(() => {
    if (!map) return;
    linesRef.current.forEach((p) => p.setMap(null));
    linesRef.current = [];

    const created: google.maps.Polyline[] = [];

    for (const leg of report.computedLegs) {
      if (!leg.fromHub || !leg.toHub) continue;
      const path =
        leg.pathCoordinates && leg.pathCoordinates.length >= 2
          ? leg.pathCoordinates
          : [leg.fromHub.location, leg.toHub.location];
      const color = LAB_MODE_META[leg.mode].color;
      const isDashed = leg.mode === 'rail' || leg.mode === 'air' || leg.mode === 'fluvial';

      const casing = new google.maps.Polyline({
        path,
        geodesic: leg.mode === 'air',
        strokeColor: '#FFFFFF',
        strokeOpacity: 0.92,
        strokeWeight: 7,
        zIndex: 12,
        clickable: false,
        map,
      });
      created.push(casing);

      const dashIcon: google.maps.IconSequence | undefined = isDashed
        ? {
            icon: {
              path: 'M 0,-1 0,1',
              strokeColor: color,
              strokeOpacity: 0.96,
              scale: 3.2,
            },
            offset: '0',
            repeat: leg.mode === 'air' ? '14px' : '10px',
          }
        : undefined;

      const line = new google.maps.Polyline({
        path,
        geodesic: leg.mode === 'air',
        strokeColor: color,
        strokeOpacity: dashIcon ? 0 : 0.95,
        strokeWeight: 4.5,
        icons: dashIcon ? [dashIcon] : undefined,
        zIndex: 18,
        clickable: false,
        map,
      });
      created.push(line);
    }

    linesRef.current = created;

    if (lastMissionRef.current !== mission.id) {
      lastMissionRef.current = mission.id;
      const bounds = new google.maps.LatLngBounds();
      let hasCoords = false;
      const orig =
        hubDictionary[mission.originHubId] ||
        RA2_HUBS.find((h) => h.id === mission.originHubId);
      const dest =
        hubDictionary[mission.destinationHubId] ||
        RA2_HUBS.find((h) => h.id === mission.destinationHubId);
      if (orig) {
        bounds.extend(orig.location);
        hasCoords = true;
      }
      if (dest) {
        bounds.extend(dest.location);
        hasCoords = true;
      }
      report.computedLegs.forEach((l) => {
        if (l.fromHub) bounds.extend(l.fromHub.location);
        if (l.toHub) bounds.extend(l.toHub.location);
      });
      if (hasCoords) {
        map.fitBounds(bounds, { top: 85, right: 60, bottom: 70, left: 60 });
      }
    }

    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, report.computedLegs, mission, hubDictionary]);

  // Discover real global structures matching drawMode and current viewport
  const discoverForViewport = useCallback(
    async (explicitQuery?: string) => {
      if (!map) return;
      const b = map.getBounds();
      const center = map.getCenter();
      if (!b && !explicitQuery) return;

      const boundsPayload = b
        ? {
            north: b.getNorthEast().lat(),
            south: b.getSouthWest().lat(),
            east: b.getNorthEast().lng(),
            west: b.getSouthWest().lng(),
          }
        : { north: 65, south: -45, east: 145, west: -125 };

      const seq = ++fetchSeqRef.current;
      onNodesLoaded([], true);

      try {
        const apiKind = MODE_GUIDANCE[drawMode].apiKind;
        const res = await fetch('/api/structures/discover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bounds: boundsPayload,
            center: center ? { lat: center.lat(), lng: center.lng() } : undefined,
            kind: apiKind,
            query: explicitQuery || undefined,
            includeGooglePlaces: false,
            catalogMode: false,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (seq !== fetchSeqRef.current) return;

        const list = Array.isArray(data?.structures)
          ? (data.structures as LogisticsStructure[])
          : [];
        let converted = list.map(structureToRa2Hub);

        if (drawMode === 'fluvial') {
          const fluvialKnown = RA2_HUBS.filter((h) => h.supportedModes.includes('fluvial'));
          const riverKeywords =
            /rin|rhine|duisburg|basel|basilea|rotterdam|amberes|antwerp|danub|constanta|seine|sena|elba|hamburg|manaus|manaos|wuhan|nanjing|chongqing|fluvial|barcaza|inland|interior|sevilla|estrasburgo|viena|budapest|montreal|orleans|rosario/i;
          const matchingRiver = converted.filter(
            (h) =>
              h.kind === 'logistics_hub' ||
              riverKeywords.test(`${h.name} ${h.city} ${h.strategicRole}`)
          );
          const mergedMap = new Map<string, Ra2Hub>();
          fluvialKnown.forEach((h) => mergedMap.set(h.id, h));
          matchingRiver.forEach((h) => mergedMap.set(h.id, h));
          converted = Array.from(mergedMap.values());
        } else {
          const matchingBuiltIn = RA2_HUBS.filter((h) => h.supportedModes.includes(drawMode));
          const mergedMap = new Map<string, Ra2Hub>();
          matchingBuiltIn.forEach((h) => mergedMap.set(h.id, h));
          converted.forEach((h) => mergedMap.set(h.id, h));
          converted = Array.from(mergedMap.values());
        }

        if (explicitQuery && data?.viewportCenter) {
          map.panTo(data.viewportCenter);
          if ((map.getZoom() ?? 4) < 5) map.setZoom(5);
        }

        onNodesLoaded(converted, false);
      } catch {
        if (seq === fetchSeqRef.current) {
          const fallback = RA2_HUBS.filter((h) => h.supportedModes.includes(drawMode));
          onNodesLoaded(fallback, false);
        }
      }
    },
    [map, drawMode, onNodesLoaded]
  );

  useEffect(() => {
    if (!map) return;
    let timer: number | undefined;
    const listener = map.addListener('idle', () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void discoverForViewport(searchQuery.trim() || undefined);
      }, 220);
    });
    void discoverForViewport(searchQuery.trim() || undefined);

    return () => {
      if (timer) window.clearTimeout(timer);
      google.maps.event.removeListener(listener);
    };
  }, [map, drawMode, discoverForViewport]);

  useEffect(() => {
    if (searchTriggerNonce > 0) {
      void discoverForViewport(searchQuery.trim() || undefined);
    }
  }, [searchTriggerNonce, discoverForViewport, searchQuery]);

  return null;
};

const MapZoomButtons: React.FC<{
  fitPoints: LatLng[];
}> = ({ fitPoints }) => {
  const map = useMap();
  const changeZoom = (delta: number) => {
    if (!map) return;
    const z = map.getZoom() ?? 4;
    map.setZoom(Math.max(2, Math.min(16, z + delta)));
  };
  const handleFitCorridor = () => {
    if (!map || fitPoints.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    fitPoints.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, { top: 80, right: 60, bottom: 75, left: 60 });
  };
  return (
    <div className="absolute right-3 bottom-12 z-20 flex flex-col gap-2">
      <button
        type="button"
        onClick={handleFitCorridor}
        title="Encuadrar corredor completo"
        aria-label="Encuadrar corredor completo"
        className="w-8 h-8 rounded-xl bg-white/95 border border-slate-200/90 shadow-sm flex items-center justify-center text-slate-700 hover:text-[#1A4CE0] hover:bg-slate-50 cursor-pointer"
      >
        <LocateFixed className="w-4 h-4" />
      </button>
      <div className="bg-white/95 rounded-xl border border-slate-200/90 shadow-sm flex flex-col overflow-hidden">
        <button
          type="button"
          onClick={() => changeZoom(1)}
          aria-label="Acercar"
          className="w-8 h-8 flex items-center justify-center text-slate-700 hover:bg-slate-100 border-b border-slate-100 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => changeZoom(-1)}
          aria-label="Alejar"
          className="w-8 h-8 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const Ra2LabView: React.FC<Ra2LabViewProps> = ({
  currentUser,
  pendingLiveJoin,
  onConsumePendingLiveJoin,
  pendingTeacherRoom,
  onConsumePendingTeacherRoom,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const isApiLoaded = useApiIsLoaded();
  const { preset } = useMapAppearance();

  const [gamePhase, setGamePhase] = useState<GamePhase>('welcome');
  const [spawnTicker, setSpawnTicker] = useState<{
    originText: string;
    destText: string;
    cargoText: string;
  }>(() => getRandomSpawnTicker());
  const [unconnectedWarnArmed, setUnconnectedWarnArmed] = useState<boolean>(false);

  const [missionsList, setMissionsList] = useState<Ra2Mission[]>(RA2_MISSIONS);
  const [selectedMissionId, setSelectedMissionId] = useState<string>(RA2_MISSIONS[0].id);
  const activeMission = useMemo(
    () => missionsList.find((m) => m.id === selectedMissionId) || missionsList[0],
    [missionsList, selectedMissionId]
  );

  const [step, setStep] = useState<PracticeStep>(1);
  const [drawMode, setDrawMode] = useState<LabMode>('road');
  const [incoterm, setIncoterm] = useState<Ra2IncotermOption['code'] | null>(null);
  const [loadUnit, setLoadUnit] = useState<LabLoadUnit | null>(null);
  const [step1Error, setStep1Error] = useState<string | null>(null);
  const [legs, setLegs] = useState<Ra2LegInput[]>([]);
  const [activeCrises, setActiveCrises] = useState<Ra2CrisisScenario['id'][]>([]);
  const [crisisMenuOpen, setCrisisMenuOpen] = useState<boolean>(false);
  const [studentNote, setStudentNote] = useState<string>('');
  const [mapFeedback, setMapFeedback] = useState<string | null>(null);

  // Global structures state synced with /api/structures/discover
  const [discoveredNodes, setDiscoveredNodes] = useState<Ra2Hub[]>([]);
  const [loadingNodes, setLoadingNodes] = useState<boolean>(false);
  const [activeConnections, setActiveConnections] = useState<StructureConnection[]>([]);
  const [loadingConnections, setLoadingConnections] = useState<boolean>(false);
  const connectionsCacheRef = useRef<Record<string, StructureConnection[]>>({});
  const [hubDictionary, setHubDictionary] = useState<Record<string, Ra2Hub>>(() => {
    const initial: Record<string, Ra2Hub> = {};
    RA2_HUBS.forEach((h) => {
      initial[h.id] = h;
    });
    FLUVIAL_RIVER_SYSTEMS.forEach((sys) =>
      sys.hubs.forEach((h) => {
        initial[h.id] = h;
      })
    );
    return initial;
  });
  const [mapSearchQuery, setMapSearchQuery] = useState<string>('');
  const [searchTriggerNonce, setSearchTriggerNonce] = useState<number>(0);

  const [saving, setSaving] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [submissions, setSubmissions] = useState<Ra2SubmissionRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [dossierOpen, setDossierOpen] = useState<boolean>(false);
  const [postEvalMenuOpen, setPostEvalMenuOpen] = useState<boolean>(false);
  const postEvalMenuRef = useRef<HTMLDivElement>(null);

  const spawnTimerRef = useRef<number | null>(null);
  const spawnIntervalRef = useRef<number | null>(null);

  // Live Classroom (Kahoot-style) state
  const [liveRole, setLiveRole] = useState<'none' | 'teacher' | 'student'>('none');
  const [liveRoom, setLiveRoom] = useState<LiveRoomSnapshot | null>(null);
  const [hostSecret, setHostSecret] = useState<string | null>(null);
  const [studentLiveName, setStudentLiveName] = useState<string>(
    currentUser.displayName && currentUser.displayName !== 'Invitado Temporal'
      ? currentUser.displayName
      : ''
  );
  const [joinModalOpen, setJoinModalOpen] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [liveAlert, setLiveAlert] = useState<string | null>(null);
  const [activeLiveCaseIndex, setActiveLiveCaseIndex] = useState<number>(0);
  const activeLiveCaseIndexRef = useRef<number>(0);
  const [localRoomRounds, setLocalRoomRounds] = useState<LiveParticipantRoundResult[]>([]);
  const [roomSyncStatus, setRoomSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [roomSyncError, setRoomSyncError] = useState<string | null>(null);
  const lastSubmittedLivePayloadRef = useRef<Extract<LiveRoomClientMessage, { type: 'student:submit' }> | null>(null);
  const firestoreSubsRef = useRef<LiveParticipant[]>([]);
  const [firestoreSubsVersion, setFirestoreSubsVersion] = useState<number>(0);

  // Individual practice accumulated session score (persisted per user in localStorage)
  const practiceStorageKey = `routgen_practice_rounds_v1_${currentUser.uid || 'guest'}`;
  const [practiceRounds, setPracticeRounds] = useState<PracticeSessionRound[]>(() => {
    try {
      const raw = window.localStorage.getItem(`routgen_practice_rounds_v1_${currentUser.uid || 'guest'}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as PracticeSessionRound[]) : [];
    } catch {
      return [];
    }
  });
  const autoSavedMissionsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(practiceStorageKey);
      if (!raw) {
        setPracticeRounds([]);
        return;
      }
      const parsed = JSON.parse(raw);
      setPracticeRounds(Array.isArray(parsed) ? (parsed as PracticeSessionRound[]) : []);
    } catch {
      setPracticeRounds([]);
    }
  }, [practiceStorageKey]);

  const [participantId] = useState<string>(() => {
    try {
      const existing = window.sessionStorage.getItem('routegen_live_pid');
      if (existing && /^[a-zA-Z0-9_\-]+$/.test(existing)) return existing;
      const created = `pid_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem('routegen_live_pid', created);
      return created;
    } catch {
      return `pid_${Date.now()}`;
    }
  });
  const wsRef = useRef<WebSocket | null>(null);
  const liveRoomMissionRef = useRef<string | null>(null);

  const clearSpawnTimers = useCallback(() => {
    if (spawnTimerRef.current !== null) {
      window.clearTimeout(spawnTimerRef.current);
      spawnTimerRef.current = null;
    }
    if (spawnIntervalRef.current !== null) {
      window.clearInterval(spawnIntervalRef.current);
      spawnIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearSpawnTimers();
  }, [clearSpawnTimers]);

  const applyMergedLiveRoom = useCallback(
    (incoming: LiveRoomSnapshot) => {
      setLiveRoom((prev) => {
        const merged = mergeLiveRoomSnapshots(
          incoming,
          prev && prev.code === incoming.code ? prev : null,
          firestoreSubsRef.current
        );
        return merged || incoming;
      });
    },
    []
  );

  const sendLiveAction = useCallback(
    async (msg: LiveRoomClientMessage): Promise<{ ok: boolean; room?: LiveRoomSnapshot; error?: string }> => {
      const ws = wsRef.current;
      const wsOpen = Boolean(ws && ws.readyState === WebSocket.OPEN);

      if (msg.type === 'host:subscribe') {
        if (wsOpen && ws) ws.send(JSON.stringify(msg));
        return { ok: true };
      }

      // Lightweight non-critical telemetry can use WS if open, else HTTP
      if (msg.type === 'student:progress' && wsOpen && ws) {
        ws.send(JSON.stringify(msg));
        return { ok: true };
      }

      // Authoritative mutations (student:join, student:submit, host:*) always go via HTTP
      // so the caller gets deterministic confirmation & server broadcasts WS to everyone else.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(`/api/live-rooms/${encodeURIComponent(msg.code)}/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(msg),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.room) {
            applyMergedLiveRoom(data.room as LiveRoomSnapshot);
            return { ok: true, room: data.room as LiveRoomSnapshot };
          }
          if (res.status >= 400 && res.status < 500) {
            return { ok: false, error: data?.error?.message || 'Error en la sala.' };
          }
        } catch {
          if (attempt === 0) {
            await new Promise((r) => window.setTimeout(r, 450));
            continue;
          }
        }
      }

      if (wsOpen && ws) {
        ws.send(JSON.stringify(msg));
        return { ok: true };
      }
      return { ok: false, error: 'Sin conexión con el servidor de la sala.' };
    },
    [applyMergedLiveRoom]
  );

  const registerAllRoomHubs = useCallback((room: LiveRoomSnapshot) => {
    const casesList =
      room.cases && room.cases.length > 0
        ? room.cases
        : [
            {
              mission: room.mission,
              originHub: room.originHub,
              destinationHub: room.destinationHub,
            },
          ];
    setHubDictionary((prev) => {
      const candidates: Ra2Hub[] = [room.originHub, room.destinationHub];
      for (const c of casesList) {
        if (c.originHub) candidates.push(c.originHub);
        if (c.destinationHub) candidates.push(c.destinationHub);
      }
      const hasNewHub = candidates.some((h) => h && !prev[h.id]);
      if (!hasNewHub) return prev;
      const next = { ...prev };
      for (const h of candidates) {
        if (h) next[h.id] = h;
      }
      return next;
    });
    const roomMissions = casesList.map((c) => c.mission);
    const roomMissionIds = new Set(roomMissions.map((m) => m.id));
    setMissionsList((prev) => {
      const existingIds = new Set(prev.map((m) => m.id));
      const allAlreadyRegistered =
        roomMissions.every((m) => existingIds.has(m.id)) &&
        prev.length >= roomMissions.length;
      if (allAlreadyRegistered) return prev;
      return [
        ...roomMissions,
        ...prev.filter((m) => !roomMissionIds.has(m.id) && !m.isProcedural),
      ];
    });
  }, []);

  const loadLiveCaseByIndex = useCallback(
    (room: LiveRoomSnapshot, idx: number) => {
      registerAllRoomHubs(room);
      const casesList =
        room.cases && room.cases.length > 0
          ? room.cases
          : [
              {
                mission: room.mission,
                originHub: room.originHub,
                destinationHub: room.destinationHub,
              },
            ];
      const safeIdx = Math.max(0, Math.min(casesList.length - 1, idx));
      const targetCase = casesList[safeIdx];
      setActiveLiveCaseIndex(safeIdx);
      activeLiveCaseIndexRef.current = safeIdx;
      setSelectedMissionId(targetCase.mission.id);
      liveRoomMissionRef.current = targetCase.mission.id;
      setStep(1);
      setGamePhase('playing');
    },
    [registerAllRoomHubs]
  );

  const enterStudentLiveRoom = useCallback(
    (payload: { code: string; name: string; room: LiveRoomSnapshot }) => {
      setLiveAlert(null);
      setJoinModalOpen(false);
      setLiveRole('student');
      setHostSecret(null);
      setStudentLiveName(payload.name);
      setRoomSyncStatus('idle');
      setRoomSyncError(null);

      let storedLocalRounds: LiveParticipantRoundResult[] = [];
      try {
        const raw = window.localStorage.getItem(`routgen_live_rounds_${payload.code}_${participantId}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) storedLocalRounds = deduplicateRoundResults(parsed);
        }
      } catch {}

      const existingServerParticipant = payload.room.participants?.find(
        (p) => p.participantId === participantId
      );
      const mergedRounds = deduplicateRoundResults([
        ...(existingServerParticipant?.roundResults || []),
        ...storedLocalRounds,
      ]);
      setLocalRoomRounds(mergedRounds);

      const totalCases = Math.max(1, payload.room.cases?.length || 1);
      const initialRoom =
        mergedRounds.length > 0
          ? {
              ...payload.room,
              participants: sortLiveParticipants([
                ...(payload.room.participants || []).filter((p) => p.participantId !== participantId),
                recomputeParticipantFromRounds(
                  {
                    participantId,
                    name: payload.name,
                    connected: true,
                    step: mergedRounds.length >= totalCases ? 4 : 1,
                    currentCaseIndex: Math.min(totalCases - 1, mergedRounds.length),
                    completedCount: mergedRounds.length,
                    totalScorePoints: 0,
                    legsCount: 0,
                    submitted: mergedRounds.length >= totalCases,
                    joinedAt: existingServerParticipant?.joinedAt || new Date().toISOString(),
                    submittedAt: existingServerParticipant?.submittedAt || null,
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
                    roundResults: mergedRounds,
                  },
                  totalCases
                ),
              ]),
            }
          : payload.room;

      setLiveRoom(initialRoom);
      registerAllRoomHubs(initialRoom);

      const doneSet = new Set(mergedRounds.map((r) => r.caseIndex));
      let nextUnfinishedIdx = 0;
      for (let i = 0; i < totalCases; i++) {
        if (!doneSet.has(i)) {
          nextUnfinishedIdx = i;
          break;
        }
        nextUnfinishedIdx = totalCases - 1;
      }

      const startIdx =
        initialRoom.examPacing === 'teacher_paced'
          ? initialRoom.currentCaseIndex || 0
          : nextUnfinishedIdx;

      if (initialRoom.status === 'lobby') {
        setActiveLiveCaseIndex(startIdx);
        activeLiveCaseIndexRef.current = startIdx;
        liveRoomMissionRef.current = null;
        setGamePhase('student_lobby');
      } else {
        loadLiveCaseByIndex(initialRoom, startIdx);
      }

      void sendLiveAction({
        type: 'student:join',
        code: payload.code,
        participantId,
        name: payload.name,
      });
    },
    [loadLiveCaseByIndex, participantId, registerAllRoomHubs, sendLiveAction]
  );

  const handleExitLiveRoom = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
    firestoreSubsRef.current = [];
    setWsConnected(false);
    setLiveRole('none');
    setLiveRoom(null);
    setHostSecret(null);
    setLiveAlert(null);
    setLocalRoomRounds([]);
    setRoomSyncStatus('idle');
    setRoomSyncError(null);
    setActiveLiveCaseIndex(0);
    activeLiveCaseIndexRef.current = 0;
    liveRoomMissionRef.current = null;
    setGamePhase('welcome');
  }, []);

  // Consume live exam room launched from Admin Panel
  useEffect(() => {
    if (!pendingTeacherRoom) return;
    setHostSecret(pendingTeacherRoom.hostSecret);
    setLiveRole('teacher');
    setLiveRoom(pendingTeacherRoom.room);
    setLiveAlert(null);
    registerAllRoomHubs(pendingTeacherRoom.room);
    setGamePhase('teacher_live');
    void saveLiveRoomSnapshotToFirestore(pendingTeacherRoom.room);
    onConsumePendingTeacherRoom?.();
  }, [pendingTeacherRoom, onConsumePendingTeacherRoom, registerAllRoomHubs]);

  // Consume deep-link / Login-gate pending room join
  useEffect(() => {
    if (!pendingLiveJoin) return;
    let cancelled = false;
    (async () => {
      const cleanCode = pendingLiveJoin.code.trim().toUpperCase();
      try {
        const res = await fetch(`/api/live-rooms/${encodeURIComponent(cleanCode)}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data?.room) {
          enterStudentLiveRoom({
            code: cleanCode,
            name: pendingLiveJoin.name,
            room: data.room as LiveRoomSnapshot,
          });
          return;
        }
        const fsRoom = await fetchLiveRoomFromFirestore(cleanCode);
        if (cancelled) return;
        if (fsRoom) {
          enterStudentLiveRoom({
            code: cleanCode,
            name: pendingLiveJoin.name,
            room: fsRoom,
          });
        } else {
          setLiveAlert(
            data?.error?.message ||
              `No se encontró ninguna sala activa con el código ${pendingLiveJoin.code}.`
          );
          setJoinModalOpen(true);
        }
      } catch {
        const fsRoom = await fetchLiveRoomFromFirestore(cleanCode).catch(() => null);
        if (!cancelled) {
          if (fsRoom) {
            enterStudentLiveRoom({
              code: cleanCode,
              name: pendingLiveJoin.name,
              room: fsRoom,
            });
          } else {
            setLiveAlert('No se pudo conectar con el servidor para unirse a la sala.');
            setJoinModalOpen(true);
          }
        }
      } finally {
        onConsumePendingLiveJoin?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingLiveJoin, enterStudentLiveRoom, onConsumePendingLiveJoin]);

  // Real-time WebSocket connection for teacher/student live classroom
  useEffect(() => {
    if (liveRole === 'none' || !liveRoom?.code) return;
    const roomCode = liveRoom.code;
    let closedByUser = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (closedByUser) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live-room`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        if (liveRole === 'teacher' && hostSecret) {
          ws.send(JSON.stringify({ type: 'host:subscribe', code: roomCode, hostSecret }));
        } else if (liveRole === 'student' && studentLiveName) {
          ws.send(
            JSON.stringify({
              type: 'student:join',
              code: roomCode,
              participantId,
              name: studentLiveName,
            })
          );
        }
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as LiveRoomServerMessage;
          if (parsed.type === 'room:state') {
            const incoming = parsed.room;
            applyMergedLiveRoom(incoming);
            if (liveRole === 'student') {
              registerAllRoomHubs(incoming);
              if (incoming.status === 'active') {
                const targetIdx =
                  incoming.examPacing === 'teacher_paced'
                    ? incoming.currentCaseIndex || 0
                    : activeLiveCaseIndexRef.current;
                if (liveRoomMissionRef.current === null) {
                  loadLiveCaseByIndex(incoming, targetIdx);
                } else if (
                  incoming.examPacing === 'teacher_paced' &&
                  (incoming.currentCaseIndex || 0) !== activeLiveCaseIndexRef.current
                ) {
                  loadLiveCaseByIndex(incoming, incoming.currentCaseIndex || 0);
                }
              }
            }
          } else if (parsed.type === 'room:error') {
            setLiveAlert(parsed.message);
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUser) {
          reconnectTimer = window.setTimeout(connect, 3500);
        }
      };

      ws.onerror = () => {
        setWsConnected(false);
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
        wsRef.current = null;
      }
      setWsConnected(false);
    };
  }, [
    liveRole,
    liveRoom?.code,
    hostSecret,
    studentLiveName,
    participantId,
    applyMergedLiveRoom,
    loadLiveCaseByIndex,
    registerAllRoomHubs,
  ]);

  // Firestore real-time bridge (essential for Vercel serverless & persistence across reloads)
  useEffect(() => {
    if (liveRole === 'none' || !liveRoom?.code || !auth.currentUser) return;
    const roomCode = liveRoom.code;

    if (liveRole === 'teacher') {
      const unsub = subscribeToLiveRoomSubmissions(roomCode, (subs) => {
        firestoreSubsRef.current = subs;
        setFirestoreSubsVersion((v) => v + 1);
        setLiveRoom((prev) => {
          if (!prev || prev.code !== roomCode) return prev;
          return mergeLiveRoomSnapshots(prev, null, subs) || prev;
        });
      });
      return () => unsub();
    }

    if (liveRole === 'student') {
      const unsub = subscribeToLiveRoomDoc(roomCode, (fsRoom) => {
        applyMergedLiveRoom(fsRoom);
        registerAllRoomHubs(fsRoom);
        if (fsRoom.status === 'active') {
          if (liveRoomMissionRef.current === null) {
            const targetIdx =
              fsRoom.examPacing === 'teacher_paced'
                ? fsRoom.currentCaseIndex || 0
                : activeLiveCaseIndexRef.current;
            loadLiveCaseByIndex(fsRoom, targetIdx);
          } else if (
            fsRoom.examPacing === 'teacher_paced' &&
            (fsRoom.currentCaseIndex || 0) !== activeLiveCaseIndexRef.current
          ) {
            loadLiveCaseByIndex(fsRoom, fsRoom.currentCaseIndex || 0);
          }
        }
      });
      return () => unsub();
    }
  }, [
    liveRole,
    liveRoom?.code,
    applyMergedLiveRoom,
    loadLiveCaseByIndex,
    registerAllRoomHubs,
  ]);

  // Persist teacher's live room snapshot to Firestore whenever participants/status update
  useEffect(() => {
    if (liveRole !== 'teacher' || !liveRoom?.code) return;
    const timer = window.setTimeout(() => {
      void saveLiveRoomSnapshotToFirestore(liveRoom);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [liveRole, liveRoom, firestoreSubsVersion]);

  // Lightweight HTTP polling fallback when WS is temporarily disconnected
  useEffect(() => {
    if (liveRole === 'none' || !liveRoom?.code || wsConnected) return;
    const roomCode = liveRoom.code;
    const id = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/live-rooms/${encodeURIComponent(roomCode)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.room) {
          const incoming = data.room as LiveRoomSnapshot;
          applyMergedLiveRoom(incoming);
          if (liveRole === 'student' && incoming.status === 'active') {
            registerAllRoomHubs(incoming);
            const targetIdx =
              incoming.examPacing === 'teacher_paced'
                ? incoming.currentCaseIndex || 0
                : activeLiveCaseIndexRef.current;
            if (liveRoomMissionRef.current === null) {
              loadLiveCaseByIndex(incoming, targetIdx);
            } else if (
              incoming.examPacing === 'teacher_paced' &&
              (incoming.currentCaseIndex || 0) !== activeLiveCaseIndexRef.current
            ) {
              loadLiveCaseByIndex(incoming, incoming.currentCaseIndex || 0);
            }
          }
        }
      } catch {
        // Ignore polling blip
      }
    }, 3500);
    return () => window.clearInterval(id);
  }, [liveRole, liveRoom?.code, wsConnected, applyMergedLiveRoom, loadLiveCaseByIndex, registerAllRoomHubs]);

  const handleNodesLoaded = useCallback((hubs: Ra2Hub[], isLoading: boolean) => {
    setLoadingNodes(isLoading);
    if (!isLoading && hubs.length > 0) {
      setDiscoveredNodes(hubs);
      setHubDictionary((prev) => {
        const next = { ...prev };
        for (const h of hubs) {
          next[h.id] = h;
        }
        return next;
      });
    } else if (!isLoading) {
      setDiscoveredNodes([]);
    }
  }, []);

  useEffect(() => {
    if (!postEvalMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (postEvalMenuRef.current && !postEvalMenuRef.current.contains(e.target as Node)) {
        setPostEvalMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPostEvalMenuOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [postEvalMenuOpen]);

  const lastResetKeyRef = useRef<string | null>(null);
  const activeMissionResetKey = `${activeMission.id}::${liveRole}::${activeLiveCaseIndex}`;

  // Reset decisions neutrally ONLY when mission / live case actually changes (do NOT reset on room:state heartbeats)
  useEffect(() => {
    if (lastResetKeyRef.current === activeMissionResetKey) return;
    lastResetKeyRef.current = activeMissionResetKey;

    setIncoterm(null);
    setLoadUnit(null);
    setStep1Error(null);
    const originHub =
      hubDictionary[activeMission.originHubId] ||
      RA2_HUBS.find((h) => h.id === activeMission.originHubId);
    const destHub =
      hubDictionary[activeMission.destinationHubId] ||
      RA2_HUBS.find((h) => h.id === activeMission.destinationHubId);
    const allowedIds = new Set(getRelevantCrisesForCorridor(originHub, destHub).map((c) => c.id));
    setActiveCrises((activeMission.defaultCrisisIds || []).filter((id) => allowedIds.has(id)));
    setLegs([]);
    setDrawMode('road');
    setCrisisMenuOpen(false);
    setPostEvalMenuOpen(false);
    setStudentNote('');
    setUnconnectedWarnArmed(false);
    setSaveMessage(null);
    setMapFeedback(
      originHub?.supportedModes.length === 1 && originHub.supportedModes[0] === 'road'
        ? `Sales de ${originHub.name}. Usa Camión primero para acercar la carga a un puerto, aeropuerto o terminal ferroviaria.`
        : `Elige un transporte arriba y haz clic en un nodo del mapa para salir desde ${
            originHub?.city || 'Origen'
          }.`
    );
  }, [activeMissionResetKey, activeMission, hubDictionary]);

  const handleStartRandomGame = () => {
    clearSpawnTimers();
    setPostEvalMenuOpen(false);
    setGamePhase('spawning');
    setSpawnTicker(getRandomSpawnTicker());

    spawnIntervalRef.current = window.setInterval(() => {
      setSpawnTicker(getRandomSpawnTicker());
    }, 95);

    spawnTimerRef.current = window.setTimeout(() => {
      clearSpawnTimers();
      const spawned = spawnProceduralGameMission();
      setHubDictionary((prev) => ({
        ...prev,
        [spawned.originHub.id]: spawned.originHub,
        [spawned.destinationHub.id]: spawned.destinationHub,
      }));
      setMissionsList((prev) => [spawned.mission, ...prev.filter((m) => !m.isProcedural)]);
      setSelectedMissionId(spawned.mission.id);
      setStep(1);
      setGamePhase('playing');
    }, 1650);
  };

  // Report student step & legs count progress in real time
  useEffect(() => {
    if (liveRole !== 'student' || !liveRoom?.code || gamePhase !== 'playing') return;
    void sendLiveAction({
      type: 'student:progress',
      code: liveRoom.code,
      participantId,
      name: studentLiveName || currentUser.displayName || 'Alumno',
      step: step as LiveParticipantStep,
      legsCount: legs.length,
      caseIndex: activeLiveCaseIndex,
    });
  }, [
    liveRole,
    liveRoom?.code,
    gamePhase,
    step,
    legs.length,
    activeLiveCaseIndex,
    participantId,
    studentLiveName,
    currentUser.displayName,
    sendLiveAction,
  ]);

  const effectiveIncoterm: Ra2IncotermOption['code'] = incoterm ?? 'FCA';
  const effectiveLoadUnit: LabLoadUnit = loadUnit ?? 'FCL_40';
  const step1Complete = incoterm !== null && loadUnit !== null;

  const report = useMemo(
    () =>
      evaluateRa2Mission({
        mission: activeMission,
        incoterm: effectiveIncoterm,
        loadUnit: effectiveLoadUnit,
        outsourcing: '3pl_forwarder',
        legs,
        selectedKpiIds: [],
        greenPolicyId: 'standard',
        activeCrises,
        justificationGeography: studentNote,
        justificationRisksCost: studentNote,
        justificationEsgKpi: studentNote,
        customHubs: hubDictionary,
      }),
    [
      activeMission,
      effectiveIncoterm,
      effectiveLoadUnit,
      legs,
      activeCrises,
      studentNote,
      hubDictionary,
    ]
  );

  const relevantCrises = useMemo(() => {
    const orig =
      hubDictionary[activeMission.originHubId] ||
      RA2_HUBS.find((h) => h.id === activeMission.originHubId);
    const dest =
      hubDictionary[activeMission.destinationHubId] ||
      RA2_HUBS.find((h) => h.id === activeMission.destinationHubId);
    return getRelevantCrisesForCorridor(orig, dest);
  }, [activeMission.originHubId, activeMission.destinationHubId, hubDictionary]);

  const currentChainTailHubId = useMemo(() => {
    if (legs.length === 0) return activeMission.originHubId;
    return legs[legs.length - 1].toHubId;
  }, [legs, activeMission.originHubId]);

  const currentChainTailHub = hubDictionary[currentChainTailHubId];

  // Fetch exact Structures-page connections for sea / air / rail only while on Step 2 (when map is active)
  useEffect(() => {
    if (gamePhase !== 'playing' || step !== 2 || !currentChainTailHub) {
      setActiveConnections([]);
      setLoadingConnections(false);
      return;
    }
    if (currentChainTailHubId === activeMission.destinationHubId && legs.length > 0) {
      setActiveConnections([]);
      setLoadingConnections(false);
      return;
    }
    if (drawMode === 'road' || drawMode === 'fluvial') {
      setActiveConnections([]);
      setLoadingConnections(false);
      return;
    }
    if (getDepartureRestrictionMsg(currentChainTailHub, drawMode)) {
      setActiveConnections([]);
      setLoadingConnections(false);
      return;
    }

    const queryKind: StructureKind =
      drawMode === 'sea' ? 'port' : drawMode === 'air' ? 'airport' : 'rail_terminal';
    const cacheKey = `${currentChainTailHub.id}::${queryKind}`;
    const cached = connectionsCacheRef.current[cacheKey];
    if (cached) {
      setActiveConnections(cached);
      setLoadingConnections(false);
      return;
    }

    let cancelled = false;
    setLoadingConnections(true);

    (async () => {
      try {
        const res = await fetch('/api/structures/connections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            structure: ra2HubToStructure(currentChainTailHub, queryKind),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        const conns = Array.isArray(data?.connections)
          ? (data.connections as StructureConnection[])
          : [];
        connectionsCacheRef.current[cacheKey] = conns;
        setActiveConnections(conns);
      } catch {
        if (!cancelled) setActiveConnections([]);
      } finally {
        if (!cancelled) setLoadingConnections(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    gamePhase,
    step,
    currentChainTailHub,
    currentChainTailHubId,
    drawMode,
    activeMission.destinationHubId,
    legs.length,
  ]);

  // Compute illuminated connectable hubs & exact metadata matching the Structures page
  const { connectableMap, connectedHubsToShow } = useMemo(() => {
    const map = new Map<string, ConnectableNodeMeta>();
    const extraHubs: Ra2Hub[] = [];

    if (
      gamePhase !== 'playing' ||
      !currentChainTailHub ||
      (currentChainTailHubId === activeMission.destinationHubId && legs.length > 0) ||
      getDepartureRestrictionMsg(currentChainTailHub, drawMode) !== null
    ) {
      return { connectableMap: map, connectedHubsToShow: extraHubs };
    }

    const canonicalPool: Ra2Hub[] = [];
    const seenCanonical = new Set<string>();
    const addCanonical = (h: Ra2Hub | undefined) => {
      if (!h || seenCanonical.has(h.id)) return;
      seenCanonical.add(h.id);
      canonicalPool.push(h);
    };
    addCanonical(hubDictionary[activeMission.originHubId]);
    addCanonical(hubDictionary[activeMission.destinationHubId]);
    RA2_HUBS.forEach(addCanonical);
    FLUVIAL_RIVER_SYSTEMS.forEach((sys) => sys.hubs.forEach(addCanonical));
    discoveredNodes.forEach(addCanonical);

    if (drawMode === 'sea' || drawMode === 'air' || drawMode === 'rail') {
      const modeConns = activeConnections.filter((c) => c.mode === drawMode);
      const cleanQuery = mapSearchQuery.trim().toLowerCase();

      const scored = modeConns.map((c) => {
        const matchedExisting = canonicalPool.find(
          (h) => h.id !== currentChainTailHubId && structConnMatchesHub(c, h)
        );
        const targetHub = matchedExisting || structureToRa2Hub(c.toStructure);
        const isDestMatch = targetHub.id === activeMission.destinationHubId;
        const matchesSearch =
          cleanQuery.length >= 2 &&
          `${targetHub.name} ${targetHub.city} ${targetHub.country} ${targetHub.code}`
            .toLowerCase()
            .includes(cleanQuery);
        const priority =
          (isDestMatch ? 1000 : 0) +
          (matchesSearch ? 500 : 0) +
          (matchedExisting ? 200 : 0) +
          (c.tradeIntensity === 'trunk' ? 80 : c.tradeIntensity === 'major' ? 40 : 10);
        return { conn: c, targetHub, priority };
      });

      scored.sort((a, b) => b.priority - a.priority || a.conn.distanceKm - b.conn.distanceKm);

      for (const item of scored.slice(0, 110)) {
        const { conn, targetHub } = item;
        if (targetHub.id === currentChainTailHubId) continue;
        if (map.has(targetHub.id)) continue;

        const waitInfo = estimateFrequencyWait(drawMode, conn.frequencyLabel, conn.distanceKm);
        map.set(targetHub.id, {
          mode: drawMode,
          serviceLabel: conn.modeLabel || MODE_SHORT_LABEL[drawMode],
          frequencyLabel: waitInfo.frequencyLabel,
          waitHours: waitInfo.waitHours,
          distanceKm: conn.distanceKm,
          durationHours: conn.durationHours,
          pathCoordinates: conn.pathCoordinates,
        });
        extraHubs.push(targetHub);
      }
      return { connectableMap: map, connectedHubsToShow: extraHubs };
    }

    if (drawMode === 'fluvial') {
      const tailBasins = getFluvialBasinsForHub(currentChainTailHub);
      for (const cand of canonicalPool) {
        if (cand.id === currentChainTailHubId) continue;
        const candBasins = getFluvialBasinsForHub(cand);
        const sharedBasin = tailBasins.find((b) => candBasins.some((cb) => cb.id === b.id));
        if (!sharedBasin) continue;
        map.set(cand.id, {
          mode: 'fluvial',
          serviceLabel: sharedBasin.name,
          frequencyLabel: sharedBasin.frequencyLabel,
          waitHours: sharedBasin.waitHours,
        });
        extraHubs.push(cand);
      }
      return { connectableMap: map, connectedHubsToShow: extraHubs };
    }

    // drawMode === 'road': any hub on the same landmass within practical road range
    const roadFreq = estimateFrequencyWait('road');
    for (const cand of canonicalPool) {
      if (cand.id === currentChainTailHubId) continue;
      if (canReachByRoad(currentChainTailHub, cand).allowed) {
        map.set(cand.id, {
          mode: 'road',
          serviceLabel: 'Transporte por Carretera',
          frequencyLabel: roadFreq.frequencyLabel,
          waitHours: roadFreq.waitHours,
        });
      }
    }
    return { connectableMap: map, connectedHubsToShow: extraHubs };
  }, [
    gamePhase,
    currentChainTailHub,
    currentChainTailHubId,
    activeMission.originHubId,
    activeMission.destinationHubId,
    legs.length,
    drawMode,
    hubDictionary,
    discoveredNodes,
    activeConnections,
    mapSearchQuery,
  ]);

  const handleHubPinClick = (hub: Ra2Hub) => {
    if (gamePhase === 'evaluated') {
      setMapFeedback(
        'Partida ya evaluada. Pulsa «Jugar Otro Reto» para empezar una nueva operación.'
      );
      return;
    }
    if (hub.id === currentChainTailHubId) {
      setMapFeedback(`Ya estás en ${hub.city}. Haz clic en otro nodo iluminado para avanzar.`);
      return;
    }
    if (currentChainTailHubId === activeMission.destinationHubId && legs.length > 0) {
      setMapFeedback(
        `Ya llegaste al destino (${currentChainTailHub?.city}). Pulsa «Deshacer» o «Vaciar» si quieres probar otra ruta.`
      );
      return;
    }

    const departureErr = getDepartureRestrictionMsg(currentChainTailHub, drawMode);
    if (departureErr) {
      setMapFeedback(departureErr);
      return;
    }

    if (loadingConnections && (drawMode === 'sea' || drawMode === 'air' || drawMode === 'rail')) {
      setMapFeedback(`Consultando conexiones reales de ${MODE_SHORT_LABEL[drawMode]} desde ${currentChainTailHub?.city}...`);
      return;
    }

    const connMeta = connectableMap.get(hub.id);
    if (!connMeta) {
      if (drawMode === 'road' && currentChainTailHub) {
        const roadCheck = canReachByRoad(currentChainTailHub, hub);
        setMapFeedback(
          roadCheck.reason || `No es posible ir en camión desde ${currentChainTailHub.city} hasta ${hub.city}.`
        );
      } else if (drawMode === 'sea') {
        setMapFeedback(
          `Sin línea marítima directa desde ${currentChainTailHub?.city} hacia ${hub.city}. Elige uno de los puertos iluminados (hub conectado, Ro-Ro o Feeder).`
        );
      } else if (drawMode === 'air') {
        setMapFeedback(
          `No hay vuelo comercial directo desde ${currentChainTailHub?.city} hacia ${hub.city}. Selecciona uno de los aeropuertos iluminados para hacer escala.`
        );
      } else if (drawMode === 'rail') {
        setMapFeedback(
          `Sin corredor ferroviario conectado desde ${currentChainTailHub?.city} hacia ${hub.city}. Elige una terminal iluminada o cambia de modo.`
        );
      } else if (drawMode === 'fluvial') {
        setMapFeedback(
          `El río de ${currentChainTailHub?.city} no conecta por barcaza con ${hub.city}. Elige un puerto del mismo eje fluvial.`
        );
      }
      return;
    }

    setHubDictionary((prev) => ({ ...prev, [hub.id]: hub }));

    const compatCarrier =
      RA2_CARRIERS.find((c) => c.mode === drawMode) || RA2_CARRIERS[0];

    setLegs((prev) => [
      ...prev,
      {
        id: `leg_click_${Date.now()}`,
        fromHubId: currentChainTailHubId,
        toHubId: hub.id,
        mode: drawMode,
        carrierId: compatCarrier.id,
        realDistanceKm: connMeta.distanceKm,
        realDurationHours: connMeta.durationHours,
        frequencyLabel: connMeta.frequencyLabel,
        frequencyWaitHours: connMeta.waitHours,
        serviceLabel: connMeta.serviceLabel,
        pathCoordinates: connMeta.pathCoordinates,
      },
    ]);
    setUnconnectedWarnArmed(false);
    setStep(2);
    const waitDays = Math.round((connMeta.waitHours / 24) * 10) / 10;
    setMapFeedback(
      `Conectado: ${currentChainTailHub?.city || ''} → ${hub.city} (${connMeta.serviceLabel} · ${connMeta.frequencyLabel}, ~${waitDays} d espera).`
    );
  };

  const handleUndoLeg = () => {
    setLegs((prev) => prev.slice(0, -1));
    setUnconnectedWarnArmed(false);
    setMapFeedback(null);
  };

  const handleClearRoute = () => {
    setLegs([]);
    setUnconnectedWarnArmed(false);
    setMapFeedback('Ruta vaciada. Elige un medio arriba y clica en el siguiente nodo del mapa.');
  };

  const toggleCrisis = (id: Ra2CrisisScenario['id']) => {
    setActiveCrises((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  };

  const applyTemplate = (templateIdx: number) => {
    const tpl = activeMission.idealTemplates[templateIdx];
    if (!tpl) return;
    setLegs(
      tpl.legs.map((l, idx) => ({
        id: `leg_tpl_${Date.now()}_${idx}`,
        ...l,
      }))
    );
    setUnconnectedWarnArmed(false);
    setMapFeedback(`Cargada: ${tpl.label}`);
  };

  const handleUpdateLeg = (idx: number, patch: Partial<Ra2LegInput>) => {
    setLegs((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.mode && patch.mode !== l.mode) {
          const compatCarrier = RA2_CARRIERS.find((c) => c.mode === patch.mode);
          if (compatCarrier) next.carrierId = compatCarrier.id;
        }
        return next;
      })
    );
  };

  const handleRemoveLeg = (idx: number) => {
    setLegs((prev) => prev.filter((_, i) => i !== idx));
  };

  const syncStudentSubmission = useCallback(
    async (
      payload: Extract<LiveRoomClientMessage, { type: 'student:submit' }>,
      mergedParticipant: LiveParticipant
    ) => {
      setRoomSyncStatus('syncing');
      setRoomSyncError(null);
      const [serverRes] = await Promise.all([
        sendLiveAction(payload),
        auth.currentUser
          ? saveStudentLiveSubmissionToFirestore(payload.code, mergedParticipant)
          : Promise.resolve(),
      ]);
      if (serverRes.ok || auth.currentUser) {
        setRoomSyncStatus('synced');
      } else {
        setRoomSyncStatus('error');
        setRoomSyncError(serverRes.error || 'No se pudo confirmar la entrega en el servidor.');
      }
    },
    [sendLiveAction]
  );

  const handleFinalizeEvaluation = () => {
    const isConnected =
      report.connectedToOrigin && report.connectedToDestination && report.chainContinuous;
    if (!isConnected && !unconnectedWarnArmed) {
      setUnconnectedWarnArmed(true);
      return;
    }
    setUnconnectedWarnArmed(false);
    setPostEvalMenuOpen(false);
    setGamePhase('evaluated');

    const legsSummary = report.computedLegs
      .map(
        (l) =>
          `${l.fromHub?.city || l.fromHubId} -> ${l.toHub?.city || l.toHubId} [${MODE_SHORT_LABEL[l.mode]}]`
      )
      .join(' | ');
    const budgetOkNow = report.costBreakdown.totalEur <= activeMission.maxBudgetEur;
    const deadlineOkNow = report.totalDays <= activeMission.maxDays;

    if (liveRole === 'student' && liveRoom?.code) {
      const nowIso = new Date().toISOString();
      const cleanName = studentLiveName || currentUser.displayName || 'Alumno';
      const newRound: LiveParticipantRoundResult = {
        caseIndex: activeLiveCaseIndex,
        missionTitle: activeMission.title,
        scoreOutOf10: report.scoreOutOf10,
        totalCostEur: report.costBreakdown.totalEur,
        totalDays: report.totalDays,
        totalDistanceKm: report.totalDistanceKm,
        incoterm: effectiveIncoterm,
        loadUnit: effectiveLoadUnit,
        legsCount: report.computedLegs.length,
        legsSummary: legsSummary || 'Sin tramos definidos',
        justificationText: studentNote.trim(),
        budgetOk: budgetOkNow,
        deadlineOk: deadlineOkNow,
        submittedAt: nowIso,
      };

      const existingServerParticipant = liveRoom.participants.find(
        (p) => p.participantId === participantId
      );
      const nextRounds = deduplicateRoundResults([
        ...(existingServerParticipant?.roundResults || []),
        ...localRoomRounds,
        newRound,
      ]);
      setLocalRoomRounds(nextRounds);
      try {
        window.localStorage.setItem(
          `routgen_live_rounds_${liveRoom.code}_${participantId}`,
          JSON.stringify(nextRounds)
        );
      } catch {}

      const totalCases = Math.max(1, liveRoom.cases?.length || 1);
      const optimisticParticipant = recomputeParticipantFromRounds(
        {
          participantId,
          name: cleanName,
          connected: true,
          step: 4,
          currentCaseIndex: activeLiveCaseIndex,
          completedCount: nextRounds.length,
          totalScorePoints: 0,
          legsCount: newRound.legsCount,
          submitted: nextRounds.length >= totalCases,
          joinedAt: existingServerParticipant?.joinedAt || nowIso,
          submittedAt: nowIso,
          scoreOutOf10: report.scoreOutOf10,
          totalCostEur: newRound.totalCostEur,
          totalDays: newRound.totalDays,
          totalDistanceKm: newRound.totalDistanceKm,
          incoterm: newRound.incoterm,
          loadUnit: newRound.loadUnit,
          legsSummary: newRound.legsSummary,
          justificationText: newRound.justificationText,
          budgetOk: budgetOkNow,
          deadlineOk: deadlineOkNow,
          roundResults: nextRounds,
        },
        totalCases
      );

      setLiveRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: sortLiveParticipants([
            ...prev.participants.filter((p) => p.participantId !== participantId),
            optimisticParticipant,
          ]),
        };
      });

      const payload: Extract<LiveRoomClientMessage, { type: 'student:submit' }> = {
        type: 'student:submit',
        code: liveRoom.code,
        participantId,
        name: cleanName,
        caseIndex: activeLiveCaseIndex,
        scoreOutOf10: report.scoreOutOf10,
        totalCostEur: report.costBreakdown.totalEur,
        totalDays: report.totalDays,
        totalDistanceKm: report.totalDistanceKm,
        incoterm: effectiveIncoterm,
        loadUnit: effectiveLoadUnit,
        legsCount: report.computedLegs.length,
        legsSummary: legsSummary || 'Sin tramos definidos',
        justificationText: studentNote.trim(),
        budgetOk: budgetOkNow,
        deadlineOk: deadlineOkNow,
      };
      lastSubmittedLivePayloadRef.current = payload;
      void syncStudentSubmission(payload, optimisticParticipant);
    } else if (liveRole === 'none') {
      // Individual practice accumulation + automatic submission persistence
      const entry: PracticeSessionRound = {
        missionId: activeMission.id,
        missionTitle: activeMission.title,
        scoreOutOf10: report.scoreOutOf10,
        incoterm: effectiveIncoterm,
        totalCostEur: report.costBreakdown.totalEur,
        totalDays: report.totalDays,
        completedAt: new Date().toISOString(),
      };
      setPracticeRounds((prev) => {
        const next = [...prev.filter((r) => r.missionId !== activeMission.id), entry];
        try {
          window.localStorage.setItem(practiceStorageKey, JSON.stringify(next.slice(-50)));
        } catch {}
        return next;
      });

      if (!autoSavedMissionsRef.current.has(activeMission.id)) {
        autoSavedMissionsRef.current.add(activeMission.id);
        const isGuest = currentUser.uid.startsWith('guest-');
        void saveRa2Submission(
          {
            userId: currentUser.uid,
            studentName: currentUser.displayName,
            studentEmail: currentUser.email,
            missionId: activeMission.id,
            missionTitle: activeMission.title,
            incoterm: effectiveIncoterm,
            totalDistanceKm: report.totalDistanceKm,
            totalDurationHours: report.totalDurationHours,
            estimatedCostEur: report.costBreakdown.totalEur,
            co2Kg: report.totalCo2Kg,
            scoreOutOf10: report.scoreOutOf10,
            passedCriteriaCount: report.passedCriteriaCount,
            justificationText:
              studentNote.trim() || 'Práctica completada mediante juego interactivo de rutas.',
            legsSummary: legsSummary || 'Sin tramos definidos',
          },
          isGuest
        )
          .then(() => {
            setSaveMessage({
              type: 'ok',
              text: isGuest
                ? `Práctica sumada a tu marcador (${report.scoreOutOf10.toFixed(1)} pts) y guardada en este navegador.`
                : `Práctica sumada (${report.scoreOutOf10.toFixed(1)} pts) y registrada automáticamente en el historial del profesor.`,
            });
          })
          .catch(() => {});
      }
    }
  };

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const isGuest = currentUser.uid.startsWith('guest-');
      const rows = await fetchRa2Submissions(
        currentUser.uid,
        currentUser.role === 'admin',
        isGuest
      );
      setSubmissions(rows);
    } catch {
      setSubmissions([]);
    } finally {
      setLoadingHistory(false);
    }
  }, [currentUser]);

  const handleSaveSubmission = async () => {
    setSaving(true);
    setSaveMessage(null);
    try {
      const isGuest = currentUser.uid.startsWith('guest-');
      const legsSummary = report.computedLegs
        .map(
          (l) =>
            `${l.fromHub?.city || l.fromHubId}->${l.toHub?.city || l.toHubId} [${MODE_SHORT_LABEL[l.mode]}]`
        )
        .join(' | ');

      await saveRa2Submission(
        {
          userId: currentUser.uid,
          studentName: currentUser.displayName,
          studentEmail: currentUser.email,
          missionId: activeMission.id,
          missionTitle: activeMission.title,
          incoterm: effectiveIncoterm,
          totalDistanceKm: report.totalDistanceKm,
          totalDurationHours: report.totalDurationHours,
          estimatedCostEur: report.costBreakdown.totalEur,
          co2Kg: report.totalCo2Kg,
          scoreOutOf10: report.scoreOutOf10,
          passedCriteriaCount: report.passedCriteriaCount,
          justificationText:
            studentNote.trim() || 'Práctica completada mediante juego interactivo de rutas.',
          legsSummary: legsSummary || 'Sin tramos definidos',
        },
        isGuest
      );
      setSaveMessage({
        type: 'ok',
        text: isGuest
          ? `Entrega guardada en tu navegador (${report.scoreOutOf10}/10). Inicia sesión con Google para enviársela al profesor.`
          : `Entrega enviada correctamente al profesor (${report.scoreOutOf10}/10).`,
      });
      await loadHistory();
    } catch (err) {
      setSaveMessage({
        type: 'err',
        text:
          err instanceof Error
            ? `No se pudo guardar la entrega: ${err.message}`
            : 'Error al guardar la entrega.',
      });
    } finally {
      setSaving(false);
    }
  };

  const budgetOk = report.costBreakdown.totalEur <= activeMission.maxBudgetEur;
  const deadlineOk = report.totalDays <= activeMission.maxDays;
  const routeComplete =
    report.connectedToOrigin && report.connectedToDestination && report.chainContinuous;

  // Build detailed decision-by-decision audit + "Qué podría haber sido mejor" coaching ONLY revealed at end of game
  const endGameAudit = useMemo(() => {
    const hasSeaOrFluvial = report.computedLegs.some(
      (l) => l.mode === 'sea' || l.mode === 'fluvial'
    );
    const hasAir = report.computedLegs.some((l) => l.mode === 'air');
    const onlyRoad =
      report.computedLegs.length > 0 && report.computedLegs.every((l) => l.mode === 'road');
    const usesNonEur = report.computedLegs.some(
      (l) => l.fromHub?.region !== 'UE' || l.toHub?.region !== 'UE'
    );

    const incotermSeaMismatch = SEA_ONLY_INCOTERMS.includes(effectiveIncoterm) && !hasSeaOrFluvial;
    const exwNonEurWarn = effectiveIncoterm === 'EXW' && usesNonEur;
    const incotermRecommended = activeMission.recommendedIncoterms.includes(effectiveIncoterm);

    const loadRecommended = activeMission.recommendedLoadUnits.includes(effectiveLoadUnit);
    const refrigeratedLclRisk =
      activeMission.cargoType === 'refrigerated' &&
      (effectiveLoadUnit === 'LCL' || effectiveLoadUnit === 'LTL');
    const hazmatAirBan = activeMission.cargoType === 'hazmat' && hasAir;

    const selectedLoadLabel =
      LOAD_UNIT_OPTIONS.find((u) => u.id === effectiveLoadUnit)?.label || effectiveLoadUnit;
    const recommendedLoadLabels = activeMission.recommendedLoadUnits
      .map((id) => LOAD_UNIT_OPTIONS.find((u) => u.id === id)?.label || id)
      .join(' o ');

    const decisions: DecisionAuditItem[] = [
      {
        id: 'incoterm',
        title: '1. Incoterm elegido',
        chosen: effectiveIncoterm,
        status:
          incotermSeaMismatch || exwNonEurWarn
            ? 'wrong'
            : incotermRecommended
              ? 'correct'
              : 'partial',
        feedback: incotermSeaMismatch
          ? `Usaste ${effectiveIncoterm} sin incluir barco ni vía fluvial en tu ruta. FAS, FOB, CFR y CIF son exclusivos de transporte acuático.`
          : exwNonEurWarn
            ? 'Usaste EXW fuera de la UE: obliga al comprador a gestionar la aduana de exportación en origen, algo muy arriesgado.'
            : incotermRecommended
              ? `Buen encaje: ${effectiveIncoterm} reparte bien costes y riesgos para esta operación.`
              : `Válido, aunque para este corredor solía convenir más ${activeMission.recommendedIncoterms.join(' o ')}.`,
      },
      {
        id: 'loadUnit',
        title: '2. Embalaje y unidad de carga',
        chosen: selectedLoadLabel,
        status: refrigeratedLclRisk ? 'wrong' : loadRecommended ? 'correct' : 'partial',
        feedback: refrigeratedLclRisk
          ? 'No debes consolidar carga refrigerada en grupaje (LCL/LTL) porque se rompe la cadena de frío.'
          : loadRecommended
            ? `Correcto: ${selectedLoadLabel} encaja con el volumen (${activeMission.volumeM3} m³) y peso (${activeMission.weightKg.toLocaleString('es-ES')} kg) del envío.`
            : `Has elegido ${selectedLoadLabel}, pero por el formato físico y urgencia encajaba mejor ${recommendedLoadLabels}.`,
      },
      {
        id: 'route',
        title: '3. Ruta, modos y nodos en el mapa',
        chosen: `${report.computedLegs.length} tramo(s) · ${report.totalDistanceKm.toLocaleString('es-ES')} km`,
        status:
          !routeComplete || hazmatAirBan
            ? 'wrong'
            : report.compatibilityAlerts.length > 0
              ? 'partial'
              : 'correct',
        feedback: !routeComplete
          ? 'La cadena no conecta de forma continua desde el Origen hasta el Destino.'
          : hazmatAirBan
            ? 'Infracción de seguridad aérea: incluiste avión para mercancía peligrosa (baterías/químicos ADR/IMDG).'
            : report.compatibilityAlerts.length > 0
              ? report.compatibilityAlerts[0]
              : `Ruta continua bien trazada en ${report.computedLegs.length} tramo(s).`,
      },
      {
        id: 'budgetTime',
        title: '4. Presupuesto y plazo de entrega',
        chosen: `${report.costBreakdown.totalEur.toLocaleString('es-ES')} € · ${report.totalDays} días`,
        status: !routeComplete
          ? 'wrong'
          : budgetOk && deadlineOk
            ? 'correct'
            : budgetOk || deadlineOk
              ? 'partial'
              : 'wrong',
        feedback: !routeComplete
          ? 'No se puede validar el cumplimiento real sin cerrar la ruta hasta el destino.'
          : budgetOk && deadlineOk
            ? `Dentro de objetivo: ahorraste ${(activeMission.maxBudgetEur - report.costBreakdown.totalEur).toLocaleString('es-ES')} € respecto al tope y entregaste a tiempo.`
            : !budgetOk && !deadlineOk
              ? `Superaste tanto el presupuesto máx (${activeMission.maxBudgetEur.toLocaleString('es-ES')} €) como el plazo máx (${activeMission.maxDays} días).`
              : !budgetOk
                ? `Llegaste en plazo, pero superaste el presupuesto máximo por ${(report.costBreakdown.totalEur - activeMission.maxBudgetEur).toLocaleString('es-ES')} €.`
                : `Buen precio, pero tardaste ${Math.round((report.totalDays - activeMission.maxDays) * 10) / 10} días más de lo que pedía el cliente.`,
      },
    ];

    const improvements: string[] = [];
    if (!routeComplete) {
      improvements.push(
        'Asegúrate de enlazar nodo a nodo en el mapa hasta llegar exactamente al punto de Destino.'
      );
    }
    if (hazmatAirBan) {
      improvements.push(
        'Sustituye el tramo aéreo por barco portacontenedores o ferrocarril: las baterías/químicos restringidos no pueden ir en avión carguero estándar.'
      );
    }
    if (incotermSeaMismatch) {
      improvements.push(
        `Cambia ${effectiveIncoterm} por una regla multimodal (FCA, CPT, CIP, DAP, DPU o DDP) si tu ruta no tiene barco, o incluye un tramo marítimo/fluvial.`
      );
    }
    if (exwNonEurWarn) {
      improvements.push(
        'En operaciones fuera de la Unión Europea cambia EXW por FCA para que el exportador despache sin bloqueos en frontera.'
      );
    }
    if (!loadRecommended) {
      improvements.push(
        `Ajusta el formato de carga en el Paso 1 a «${recommendedLoadLabels}» para que cuadre con los kg, m³ y tipo de mercancía.`
      );
    }
    if (!budgetOk && routeComplete) {
      improvements.push(
        `Para bajar de ${activeMission.maxBudgetEur.toLocaleString('es-ES')} €, sustituye tramos caros de camión/avión largo por barco o ferrocarril, o revisa si elegiste un contenedor sobredimensionado.`
      );
    }
    if (!deadlineOk && routeComplete) {
      improvements.push(
        `Para cumplir el plazo de ${activeMission.maxDays} días, reduce transbordos innecesarios o usa un modo más veloz en el tramo principal.`
      );
    }
    if (onlyRoad && report.totalDistanceKm > 700) {
      improvements.push(
        'En distancias largas (>700 km), combinar tren intermodal, vía fluvial o barco Short Sea suele reducir el coste frente al camión completo.'
      );
    }

    // Always include optimal strategic hint for this route
    improvements.push(`Estrategia recomendada para este reto: ${activeMission.keyChallenge}.`);

    return { decisions, improvements };
  }, [
    report,
    effectiveIncoterm,
    effectiveLoadUnit,
    activeMission,
    routeComplete,
    budgetOk,
    deadlineOk,
  ]);

  const visibleMarkers = useMemo(() => {
    const mapById = new Map<string, Ra2Hub>();
    const orig = hubDictionary[activeMission.originHubId];
    const dest = hubDictionary[activeMission.destinationHubId];
    if (orig) mapById.set(orig.id, orig);
    if (dest) mapById.set(dest.id, dest);

    for (const l of legs) {
      const f = hubDictionary[l.fromHubId];
      const t = hubDictionary[l.toHubId];
      if (f) mapById.set(f.id, f);
      if (t) mapById.set(t.id, t);
    }

    for (const ch of connectedHubsToShow) {
      if (!mapById.has(ch.id)) {
        mapById.set(ch.id, ch);
      }
    }

    for (const d of discoveredNodes) {
      if (!mapById.has(d.id)) {
        mapById.set(d.id, d);
      }
    }
    return Array.from(mapById.values());
  }, [discoveredNodes, connectedHubsToShow, hubDictionary, activeMission, legs]);

  const usedHubIds = useMemo(() => {
    const set = new Set<string>([activeMission.originHubId, activeMission.destinationHubId]);
    legs.forEach((l) => {
      set.add(l.fromHubId);
      set.add(l.toHubId);
    });
    return set;
  }, [activeMission, legs]);

  const incotermBreakdown = INCOTERM_BREAKDOWNS[effectiveIncoterm];

  const verdictLabel =
    report.scoreOutOf10 >= 8.5
      ? { title: '¡Operación Excelente!', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' }
      : report.scoreOutOf10 >= 6.5
        ? { title: 'Operación Correcta', color: 'text-[#1A4CE0] bg-blue-50 border-blue-200' }
        : report.scoreOutOf10 >= 5
          ? { title: 'Aprobado Mejorable', color: 'text-amber-700 bg-amber-50 border-amber-200' }
          : { title: 'Necesita Revisión', color: 'text-rose-700 bg-rose-50 border-rose-200' };

  const handleDownloadPdf = () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 15;
    const maxW = pageW - margin * 2;
    let y = 16;

    const clean = (txt: string) =>
      txt
        .replaceAll('→', '->')
        .replaceAll('↔', '<->')
        .replaceAll('€', 'EUR')
        .replaceAll('—', '-')
        .replaceAll('–', '-')
        .replaceAll('«', '"')
        .replaceAll('»', '"')
        .replaceAll('≥', '>=')
        .replaceAll('≤', '<=');

    const ensureSpace = (neededMm: number) => {
      if (y + neededMm > pageH - 16) {
        doc.addPage();
        y = 16;
      }
    };

    // Header band
    doc.setFillColor(26, 76, 224);
    doc.rect(margin, y, maxW, 18, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('RouteGen Freight - Ficha de Caso Practico', margin + 5, y + 7.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(clean(`${verdictLabel.title} · ${new Date().toLocaleDateString('es-ES')}`), margin + 5, y + 13.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(`${report.scoreOutOf10.toFixed(1)} / 10`, pageW - margin - 5, y + 11, { align: 'right' });
    y += 24;

    // Student & Operation details
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    const titleLines = doc.splitTextToSize(clean(activeMission.title), maxW);
    doc.text(titleLines, margin, y);
    y += titleLines.length * 5 + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const metaLines = doc.splitTextToSize(
      clean(
        `Alumno: ${currentUser.displayName} (${currentUser.email})\nMercancia: ${activeMission.cargoLabel}`
      ),
      maxW
    );
    doc.text(metaLines, margin, y);
    y += metaLines.length * 4.5 + 4;

    // Summary metrics grid
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, y, maxW, 18, 2, 2, 'FD');
    const colW = maxW / 4;
    const summaryCells = [
      { label: 'Contrato / Carga', value: `${effectiveIncoterm} - ${effectiveLoadUnit.replace('_', ' ')}` },
      { label: 'Distancia / Plazo', value: `${report.totalDistanceKm.toLocaleString('es-ES')} km - ${report.totalDays} d` },
      { label: 'Coste Estimado', value: `${report.costBreakdown.totalEur.toLocaleString('es-ES')} EUR` },
      { label: 'Tope Cliente', value: `${activeMission.maxBudgetEur.toLocaleString('es-ES')} EUR / ${activeMission.maxDays} d` },
    ];
    summaryCells.forEach((cell, idx) => {
      const cx = margin + idx * colW + 3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(clean(cell.label), cx, y + 6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(clean(cell.value), cx, y + 12.5);
    });
    y += 24;

    // Decision Audit
    ensureSpace(22);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(26, 76, 224);
    doc.text('REVISION DE DECISIONES', margin, y);
    y += 5;

    endGameAudit.decisions.forEach((item) => {
      const tag = item.status === 'correct' ? '[CORRECTO]' : item.status === 'partial' ? '[MEJORABLE]' : '[INCORRECTO]';
      const head = clean(`${item.title} (${item.chosen}) ${tag}`);
      const body = doc.splitTextToSize(clean(item.feedback), maxW - 4);
      ensureSpace(8 + body.length * 4.2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(head, margin, y);
      y += 4.2;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(body, margin + 2, y);
      y += body.length * 4 + 3;
    });

    y += 2;

    // Itinerary
    ensureSpace(20);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(26, 76, 224);
    doc.text('ITINERARIO DISENADO', margin, y);
    y += 5;

    if (report.computedLegs.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text('Sin tramos registrados.', margin, y);
      y += 6;
    } else {
      report.computedLegs.forEach((leg, i) => {
        const carrier = RA2_CARRIERS.find((c) => c.id === leg.carrierId);
        const legTitle = clean(
          `T${i + 1} [${MODE_SHORT_LABEL[leg.mode]}]: ${leg.fromHub?.name || leg.fromHubId} -> ${leg.toHub?.name || leg.toHubId}`
        );
        const legMeta = clean(
          `${carrier?.name || ''} | ${leg.distanceKm.toLocaleString('es-ES')} km | ${Math.round((leg.durationHours / 24) * 10) / 10} d | ${leg.baseFreightEur.toLocaleString('es-ES')} EUR`
        );
        const wrappedTitle = doc.splitTextToSize(legTitle, maxW - 4);
        ensureSpace(wrappedTitle.length * 4.2 + 8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(15, 23, 42);
        doc.text(wrappedTitle, margin, y);
        y += wrappedTitle.length * 4.2;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(100, 116, 139);
        doc.text(legMeta, margin + 2, y);
        y += 5;
      });
    }

    y += 2;

    // Incoterm Cost & Risk Breakdown
    ensureSpace(45);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(26, 76, 224);
    doc.text(clean(`REPARTO DE COSTES Y RIESGOS (${incotermBreakdown.code} - ${incotermBreakdown.fullName})`), margin, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(51, 65, 85);
    const incMetaLines = doc.splitTextToSize(
      clean(
        `Transmision del riesgo: ${incotermBreakdown.riskTransferPoint}\n` +
          `Asuncion de costes: ${incotermBreakdown.costTransferPoint}\n` +
          `Seguro: ${incotermBreakdown.insuranceRule}`
      ),
      maxW
    );
    ensureSpace(incMetaLines.length * 4.2 + 8);
    doc.text(incMetaLines, margin, y);
    y += incMetaLines.length * 4.2 + 3;

    incotermBreakdown.stages.forEach((row) => {
      ensureSpace(5.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.3);
      doc.setTextColor(15, 23, 42);
      doc.text(clean(row.stage), margin + 1, y);
      doc.text(`Coste: ${row.costBy === 'seller' ? 'Vendedor' : 'Comprador'}`, margin + 96, y);
      doc.text(`Riesgo: ${row.riskBy === 'seller' ? 'Vendedor' : 'Comprador'}`, margin + 138, y);
      y += 4.6;
    });

    y += 3;

    // Improvements
    ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(26, 76, 224);
    doc.text('PUNTOS DE MEJORA SUGERIDOS', margin, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    doc.setTextColor(51, 65, 85);
    endGameAudit.improvements.forEach((tip) => {
      const tipLines = doc.splitTextToSize(clean(`- ${tip}`), maxW - 2);
      ensureSpace(tipLines.length * 4.2 + 2);
      doc.text(tipLines, margin + 1, y);
      y += tipLines.length * 4.2 + 1.5;
    });

    if (studentNote.trim()) {
      const noteLines = doc.splitTextToSize(clean(`Conclusion del alumno: ${studentNote.trim()}`), maxW);
      ensureSpace(noteLines.length * 4.5 + 8);
      y += 2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text(noteLines, margin, y);
    }

    const safeName = (currentUser.displayName || 'alumno')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 24);
    doc.save(`Ficha_RouteGen_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <main className="flex-1 flex flex-col bg-[#F4F6FA] lg:overflow-hidden overflow-y-auto relative">
      {/* WELCOME / LAUNCH SCREEN */}
      {gamePhase === 'welcome' && (
        <div className="flex-1 flex items-center justify-center p-6 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white border border-slate-200/90 rounded-3xl shadow-sm p-6 sm:p-10 space-y-6 text-center">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-[#1A4CE0]/10 text-[#1A4CE0] flex items-center justify-center">
              <Compass className="w-8 h-8" />
            </div>

            <div className="space-y-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                Reto Mundial de Rutas Logísticas
              </h1>
              <p className="text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                Gestionas tu propia agencia <strong>Freight Forwarder</strong>. Al iniciar, sortearemos un punto de recogida y uno de entrega entre{' '}
                <strong className="text-slate-900">{WORLD_LOCATIONS_COUNT} ciudades y polos industriales</strong> con corredores ferroviarios, fluviales, aéreos y marítimos. Deberás elegir Incoterm, unidad de carga y enlazar las infraestructuras reales en el mapa sin ver tu nota hasta entregar.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 text-left">
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200/80">
                <div className="text-lg font-black font-mono tabular-nums text-[#1A4CE0]">
                  {WORLD_LOCATIONS_COUNT}+
                </div>
                <div className="text-xs font-semibold text-slate-800 mt-0.5">Zonas del Mundo</div>
                <div className="text-[11px] text-slate-500">Salidas y entregas aleatorias</div>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200/80">
                <div className="text-lg font-black font-mono tabular-nums text-[#1A4CE0]">
                  180+
                </div>
                <div className="text-xs font-semibold text-slate-800 mt-0.5">Tipos de Envío</div>
                <div className="text-[11px] text-slate-500">28 mercancías y 7 formatos</div>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200/80">
                <div className="text-lg font-black font-mono tabular-nums text-[#1A4CE0]">
                  Final
                </div>
                <div className="text-xs font-semibold text-slate-800 mt-0.5">Corrección Real</div>
                <div className="text-[11px] text-slate-500">Nota y consejos al terminar</div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleStartRandomGame}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-2xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-sm font-bold shadow-sm transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Iniciar Juego Individual</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(true);
                  void loadHistory();
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 text-sm font-semibold cursor-pointer"
              >
                <History className="w-4 h-4 text-[#1A4CE0]" />
                <span>Mis Entregas</span>
              </button>
            </div>

            {/* Classroom Real-Time Kahoot Mode Actions */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Modo Clase en Tiempo Real (Tipo Kahoot)
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setJoinModalOpen(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Users className="w-4 h-4" />
                  <span>Unirse con Código (Alumno)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLiveAlert(null);
                    setGamePhase('teacher_create');
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#EFF4FF] hover:bg-[#E0EAFF] border border-[#1A4CE0]/20 text-[#1A4CE0] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Radio className="w-4 h-4" />
                  <span>Crear Sala en Vivo (Profesor)</span>
                </button>
              </div>
              {liveAlert && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {liveAlert}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TEACHER: CREATE LIVE ROOM FORM */}
      {gamePhase === 'teacher_create' && (
        <TeacherCreateRoomPanel
          defaultHostName={currentUser.displayName || 'Profesor'}
          onCancel={() => setGamePhase('welcome')}
          onCreated={({ hostSecret: secret, room }) => {
            setHostSecret(secret);
            setLiveRole('teacher');
            setLiveRoom(room);
            setLiveAlert(null);
            setGamePhase('teacher_live');
            void saveLiveRoomSnapshotToFirestore(room);
          }}
        />
      )}

      {/* TEACHER: LIVE CLASSROOM PROJECTOR DASHBOARD */}
      {gamePhase === 'teacher_live' && liveRoom && (
        <TeacherLiveDashboard
          room={liveRoom}
          wsConnected={wsConnected}
          onStartRoom={() => {
            if (hostSecret) {
              void sendLiveAction({ type: 'host:start', code: liveRoom.code, hostSecret });
            }
          }}
          onFinishRoom={() => {
            if (hostSecret) {
              void sendLiveAction({ type: 'host:finish', code: liveRoom.code, hostSecret });
            }
          }}
          onReopenRoom={() => {
            if (hostSecret) {
              void sendLiveAction({ type: 'host:reopen', code: liveRoom.code, hostSecret });
            }
          }}
          onNextCase={() => {
            if (hostSecret) {
              void sendLiveAction({ type: 'host:next_case', code: liveRoom.code, hostSecret });
            }
          }}
          onSelectCase={(caseIdx) => {
            if (hostSecret) {
              void sendLiveAction({
                type: 'host:set_case',
                code: liveRoom.code,
                hostSecret,
                caseIndex: caseIdx,
              });
            }
          }}
          onExitRoom={handleExitLiveRoom}
        />
      )}

      {/* STUDENT: KAHOOT WAITING LOBBY */}
      {gamePhase === 'student_lobby' && liveRoom && (
        <StudentLobbyScreen
          room={liveRoom}
          studentName={studentLiveName || currentUser.displayName}
          wsConnected={wsConnected}
          onLeave={handleExitLiveRoom}
        />
      )}

      {/* ANIMATED SPAWN / LOCATION SEARCH OVERLAY */}
      {gamePhase === 'spawning' && (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-3xl shadow-md p-8 text-center space-y-6">
            <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
              <span className="absolute inset-0 rounded-full bg-[#1A4CE0]/15 animate-ping" />
              <span className="relative w-16 h-16 rounded-full bg-[#1A4CE0] text-white flex items-center justify-center shadow-sm">
                <Compass className="w-8 h-8 animate-spin" style={{ animationDuration: '2.4s' }} />
              </span>
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-slate-900">
                Buscando tu punto de partida en el mundo...
              </h2>
              <p className="text-xs text-slate-500">
                Sorteando zona de recogida, entrega final y mercancía entre {WORLD_LOCATIONS_COUNT} localizaciones
              </p>
            </div>

            <div className="space-y-2.5 text-left">
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200 flex items-center justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Origen
                </span>
                <span className="text-sm font-bold text-[#1A4CE0] truncate">
                  {spawnTicker.originText}
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200 flex items-center justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Destino
                </span>
                <span className="text-sm font-bold text-slate-900 truncate">
                  {spawnTicker.destText}
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200 flex items-center justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Carga
                </span>
                <span className="text-xs font-semibold text-slate-700 truncate">
                  {spawnTicker.cargoText}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE GAME OR EVALUATED RESULT WORKSPACE */}
      {(gamePhase === 'playing' || gamePhase === 'evaluated') && (
        <>
          {/* Slim Unified Dispatch Workstation Header (Quiet navigation, max map vertical room) */}
          <section className="bg-white border-b border-slate-200/80 px-4 sm:px-5 py-2 shrink-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                {liveRole === 'student' && liveRoom && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[#EFF4FF] border border-[#1A4CE0]/20 text-[11px] font-bold text-[#1A4CE0] shrink-0">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    <span>
                      Sala {liveRoom.code}
                      {(liveRoom.cases?.length || 1) > 1
                        ? ` · Supuesto ${activeLiveCaseIndex + 1}/${liveRoom.cases?.length}`
                        : ''}{' '}
                      · {studentLiveName || currentUser.displayName}
                    </span>
                  </span>
                )}
                {liveRole === 'student' &&
                  liveRoom &&
                  (() => {
                    const myP = liveRoom.participants.find((p) => p.participantId === participantId);
                    const rounds = deduplicateRoundResults([
                      ...(myP?.roundResults || []),
                      ...localRoomRounds,
                    ]);
                    const pts =
                      rounds.length > 0
                        ? Math.round(rounds.reduce((s, r) => s + r.scoreOutOf10, 0) * 10) / 10
                        : (myP?.totalScorePoints ?? 0);
                    if (rounds.length === 0 && pts <= 0) return null;
                    return (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-mono font-extrabold text-emerald-800 shrink-0 tabular-nums">
                        <Award className="w-3 h-3 text-emerald-600" />
                        <span>
                          Acumulado: {pts.toFixed(1)} pts ({rounds.length || myP?.completedCount || 0}/{liveRoom.cases?.length || 1})
                        </span>
                      </span>
                    );
                  })()}
                {liveRole === 'none' && practiceRounds.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-mono font-extrabold text-emerald-800 shrink-0 tabular-nums">
                    <Award className="w-3 h-3 text-emerald-600" />
                    <span>
                      Acumulado: {practiceRounds.reduce((s, r) => s + r.scoreOutOf10, 0).toFixed(1)} pts ({practiceRounds.length} retos)
                    </span>
                  </span>
                )}
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                  {gamePhase === 'playing' && step === 1
                    ? (liveRoom?.cases?.length || 1) > 1
                      ? `Supuesto ${activeLiveCaseIndex + 1} de ${liveRoom?.cases?.length}`
                      : 'Nuevo expediente asignado'
                    : gamePhase === 'evaluated'
                      ? 'Expediente finalizado'
                      : activeMission.title}
                </span>

                {gamePhase === 'playing' && step !== 1 && (
                  <span className="hidden xl:inline-flex items-center gap-1.5 text-xs text-slate-500 truncate">
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[320px]">{activeMission.cargoLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-700 font-semibold">
                      Tope {activeMission.maxBudgetEur.toLocaleString('es-ES')} € / {activeMission.maxDays} d
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Quiet integrated view switcher instead of bulky full-width step bar */}
                {gamePhase === 'playing' && (
                  <div
                    role="tablist"
                    aria-label="Vistas del expediente"
                    className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#F3F5F8] border border-slate-200/80"
                  >
                    {(
                      [
                        { id: 1, title: 'Contrato' },
                        { id: 2, title: 'Mapa' },
                        { id: 3, title: 'Entrega' },
                      ] as const
                    ).map((s) => {
                      const active = step === s.id;
                      const locked = s.id > 1 && !step1Complete;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            if (locked) {
                              setStep1Error(
                                'Primero elige el Incoterm y el tipo de contenedor o grupaje antes de pasar al mapa.'
                              );
                              return;
                            }
                            setStep1Error(null);
                            setStep(s.id);
                            setUnconnectedWarnArmed(false);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white text-[#1A4CE0] shadow-xs'
                              : locked
                                ? 'text-slate-400 cursor-not-allowed'
                                : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                          }`}
                        >
                          {s.title}
                        </button>
                      );
                    })}
                  </div>
                )}

                {relevantCrises.length > 0 && gamePhase === 'playing' && (
                  <button
                    type="button"
                    onClick={() => setCrisisMenuOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeCrises.length > 0
                        ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                        : crisisMenuOpen
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-[#F8FAFC] border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <Flame
                      className={`w-3.5 h-3.5 ${
                        activeCrises.length > 0 ? 'text-rose-600' : 'text-amber-600'
                      }`}
                    />
                    <span>
                      {activeCrises.length > 0
                        ? `Imprevistos (${activeCrises.length})`
                        : 'Imprevistos'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setHistoryOpen(true);
                    void loadHistory();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-[#1A4CE0] text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5 text-[#1A4CE0]" />
                  <span className="hidden sm:inline">Mis Entregas</span>
                </button>

                {liveRole === 'student' && liveRoom && (
                  <button
                    type="button"
                    onClick={handleExitLiveRoom}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-rose-300 text-slate-600 hover:text-rose-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <span>Salir de sala</span>
                  </button>
                )}
              </div>
            </div>

            {crisisMenuOpen && relevantCrises.length > 0 && gamePhase === 'playing' && (
              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-700 leading-snug">
                    <strong className="text-slate-900">Imprevistos aplicables a tu corredor:</strong>{' '}
                    incidencias reales que afectan a puntos concretos entre tu origen y destino. Si los activas, el simulador aplicará sus demoras y recargos cuando tu ruta pase por la zona afectada.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCrisisMenuOpen(false)}
                    className="text-slate-400 hover:text-slate-700 p-1 rounded-lg cursor-pointer shrink-0"
                    aria-label="Cerrar panel de imprevistos"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div
                  className={`grid grid-cols-1 gap-2 ${
                    relevantCrises.length === 1
                      ? 'sm:grid-cols-1 max-w-md'
                      : relevantCrises.length === 2
                        ? 'sm:grid-cols-2'
                        : 'sm:grid-cols-2 lg:grid-cols-3'
                  }`}
                >
                  {relevantCrises.map((c) => {
                    const active = activeCrises.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleCrisis(c.id)}
                        className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                          active
                            ? 'bg-rose-50 border-rose-300 text-rose-950'
                            : 'bg-white border-slate-200 hover:border-slate-300 text-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-bold">{c.shortLabel}</span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                              active
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {active ? 'Activo' : 'Inactivo'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-600 leading-snug">{c.impactSummary}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* STEP 1 WORKSPACE: CONTRACT & CONTAINER SELECTION (NO MAP YET) */}
          {gamePhase === 'playing' && step === 1 && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
              <div className="max-w-4xl mx-auto space-y-6">
                {/* Shipment Briefing Card */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#1A4CE0]">
                        {liveRole === 'student' && liveRoom && (liveRoom.cases?.length || 1) > 1
                          ? `Supuesto ${activeLiveCaseIndex + 1} de ${liveRoom.cases?.length} · Paso 1 de 3 · Encargo Freight Forwarder`
                          : 'Paso 1 de 3 · Encargo Freight Forwarder'}
                      </div>
                      <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                        {activeMission.title}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-2xl">
                        {activeMission.briefing}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <div className="text-[11px] font-medium text-slate-500">Peso Bruto</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {activeMission.weightKg.toLocaleString('es-ES')} kg
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <div className="text-[11px] font-medium text-slate-500">Volumen Real</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {activeMission.volumeM3} m³
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <div className="text-[11px] font-medium text-slate-500">Presupuesto Máx</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {activeMission.maxBudgetEur.toLocaleString('es-ES')} €
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <div className="text-[11px] font-medium text-slate-500">Plazo Máximo</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {activeMission.maxDays} días
                      </div>
                    </div>
                  </div>
                </div>

                {/* All 11 Official Incoterms (ZERO explanations/tips) */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      1. Elige el Incoterm 2020
                    </h3>
                    <span className="text-xs font-mono font-semibold text-[#1A4CE0]">
                      {incoterm ? `Seleccionado: ${incoterm}` : 'Sin seleccionar'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-11 gap-2">
                    {RA2_INCOTERMS.map((inc) => (
                      <button
                        key={inc.code}
                        type="button"
                        onClick={() => {
                          setIncoterm(inc.code);
                          setStep1Error(null);
                        }}
                        className={`py-2.5 px-2 rounded-xl border text-xs font-mono font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          incoterm === inc.code
                            ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white shadow-xs'
                            : 'bg-white border-slate-200 text-slate-800 hover:border-[#1A4CE0]'
                        }`}
                      >
                        {inc.code}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Container / Groupage Selection (Required before Map) */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <Package className="w-4 h-4 text-[#1A4CE0]" />
                        <span>2. Elige el tipo de contenedor, camión o grupaje</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tu elección define la tarifa aplicada (unidad completa reservada vs grupaje por peso/volumen o equipo frío) antes de trazar la ruta.
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#1A4CE0]">
                      {loadUnit
                        ? LOAD_UNIT_OPTIONS.find((u) => u.id === loadUnit)?.label
                        : 'Sin seleccionar'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {LOAD_UNIT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLoadUnit(opt.id);
                          setStep1Error(null);
                        }}
                        className={`text-left p-3.5 rounded-xl border cursor-pointer transition-all ${
                          loadUnit === opt.id
                            ? 'border-[#1A4CE0] bg-[#F8FAFF] ring-2 ring-[#1A4CE0]/15'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900">{opt.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {step1Error && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{step1Error}</span>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (!incoterm || !loadUnit) {
                        setStep1Error(
                          !incoterm && !loadUnit
                            ? 'Selecciona un Incoterm y un tipo de contenedor o grupaje para continuar al mapa.'
                            : !incoterm
                              ? 'Selecciona un Incoterm antes de abrir el mapa.'
                              : 'Selecciona el tipo de contenedor o grupaje antes de abrir el mapa.'
                        );
                        return;
                      }
                      setStep1Error(null);
                      setStep(2);
                    }}
                    className={`w-full sm:w-auto px-6 py-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      step1Complete
                        ? 'bg-[#1A4CE0] hover:bg-[#153DB8] text-white shadow-sm'
                        : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                    }`}
                  >
                    <span>Confirmar y abrir el Mapa (Paso 2)</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2 WORKSPACE: FOCUSED FULL-HEIGHT MAP DISPATCH WORKSTATION (~74% MAP / ~370px SIDEBAR ON DESKTOP) */}
          {gamePhase === 'playing' && step === 2 && (
            <div className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden min-h-0">
              {/* PRIMARY STAGE: FULL-HEIGHT INTERACTIVE MAP */}
              <div className="flex-1 min-w-0 flex flex-col border-b lg:border-b-0 bg-[#E8ECF2] lg:overflow-hidden">
                <div
                  ref={mapContainerRef}
                  className={`relative w-full h-[460px] sm:h-[540px] lg:h-full lg:flex-1 bg-[#E8ECF2] ${preset.containerClass}`}
                >
                  {!isApiLoaded && (
                    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#E8ECF2]/80">
                      <div className="bg-white border border-slate-200 rounded-2xl px-4 py-2.5 text-xs font-medium text-slate-700 flex items-center gap-2">
                        <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />
                        <span>Cargando red mundial de infraestructuras...</span>
                      </div>
                    </div>
                  )}

                  {/* Floating Map Dispatch Toolbar */}
                  <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                    <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-1 shadow-md flex items-center gap-1 overflow-x-auto max-w-full">
                      <span className="px-2 text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                        Modo:
                      </span>
                      {(Object.keys(LAB_MODE_META) as LabMode[]).map((m) => {
                        const active = drawMode === m;
                        const Icon = getLabModeIcon(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setDrawMode(m);
                              setMapFeedback(null);
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                              active ? 'text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'
                            }`}
                            style={active ? { backgroundColor: LAB_MODE_META[m].color } : undefined}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{MODE_SHORT_LABEL[m]}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pointer-events-auto flex items-center gap-1.5">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          setSearchTriggerNonce((n) => n + 1);
                        }}
                        className="relative flex items-center"
                      >
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                        <input
                          type="text"
                          value={mapSearchQuery}
                          onChange={(e) => setMapSearchQuery(e.target.value)}
                          placeholder="Buscar puerto, aeropuerto..."
                          className="h-8 pl-8 pr-6 w-44 sm:w-52 rounded-xl bg-white/95 border border-slate-200/90 shadow-md text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#1A4CE0]"
                        />
                        {mapSearchQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setMapSearchQuery('');
                              setSearchTriggerNonce((n) => n + 1);
                            }}
                            className="absolute right-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </form>

                      <button
                        type="button"
                        onClick={handleUndoLeg}
                        disabled={legs.length === 0}
                        className="inline-flex items-center gap-1 px-2.5 h-8 rounded-xl bg-white/95 border border-slate-200/90 shadow-md text-[11px] font-semibold text-slate-700 hover:text-[#1A4CE0] disabled:opacity-40 cursor-pointer"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Deshacer</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleClearRoute}
                        disabled={legs.length === 0}
                        className="inline-flex items-center gap-1 px-2.5 h-8 rounded-xl bg-white/95 border border-slate-200/90 shadow-md text-[11px] font-semibold text-slate-700 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Vaciar</span>
                      </button>
                    </div>
                  </div>

                  <MapZoomButtons
                    fitPoints={[
                      ...(hubDictionary[activeMission.originHubId]?.location
                        ? [hubDictionary[activeMission.originHubId].location]
                        : []),
                      ...(hubDictionary[activeMission.destinationHubId]?.location
                        ? [hubDictionary[activeMission.destinationHubId].location]
                        : []),
                      ...report.computedLegs.flatMap((l) => [
                        ...(l.fromHub ? [l.fromHub.location] : []),
                        ...(l.toHub ? [l.toHub.location] : []),
                      ]),
                    ]}
                  />

                  <GoogleMap
                    key={`case-lab-${preset.colorScheme}-${preset.useRaster ? 'raster' : 'vector'}`}
                    mapId="DEMO_MAP_ID"
                    defaultCenter={{ lat: 43, lng: 4 }}
                    defaultZoom={4}
                    gestureHandling="greedy"
                    disableDefaultUI={true}
                    mapTypeId={preset.mapTypeId}
                    colorScheme={preset.colorScheme === 'DARK' ? ColorScheme.DARK : ColorScheme.LIGHT}
                    renderingType={preset.useRaster ? RenderingType.RASTER : undefined}
                    internalUsageAttributionIds={ATTRIBUTION_IDS}
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                  >
                    <LabMapController
                      containerRef={mapContainerRef}
                      report={report}
                      mission={activeMission}
                      hubDictionary={hubDictionary}
                      drawMode={drawMode}
                      searchQuery={mapSearchQuery}
                      searchTriggerNonce={searchTriggerNonce}
                      onNodesLoaded={handleNodesLoaded}
                    />

                    {visibleMarkers.map((hub) => {
                      const isOrig = hub.id === activeMission.originHubId;
                      const isDest = hub.id === activeMission.destinationHubId;
                      const isTail = hub.id === currentChainTailHubId;
                      const isUsed = usedHubIds.has(hub.id);
                      const connMeta = connectableMap.get(hub.id);
                      const isConnectable = Boolean(connMeta);
                      const visual = getHubPinVisual(hub.kind);
                      const HubIcon = visual.Icon;
                      const waitDays = connMeta
                        ? Math.round((connMeta.waitHours / 24) * 10) / 10
                        : 0;
                      const dimUnconnected =
                        !isTail && !isOrig && !isDest && !isUsed && !isConnectable;

                      return (
                        <AdvancedMarker
                          key={hub.id}
                          position={hub.location}
                          title={
                            connMeta
                              ? `${hub.name} (${visual.label} · ${connMeta.serviceLabel} · ${connMeta.frequencyLabel} · ~${waitDays} d espera)`
                              : isTail
                                ? `Posición actual: ${hub.name}`
                                : `${hub.name} (${visual.label}) · Sin conexión directa en ${MODE_SHORT_LABEL[drawMode]} desde ${currentChainTailHub?.city || ''}`
                          }
                          zIndex={
                            isTail
                              ? 65
                              : isDest && isConnectable
                                ? 62
                                : isOrig || isDest
                                  ? 55
                                  : isConnectable
                                    ? 42
                                    : isUsed
                                      ? 35
                                      : 10
                          }
                          onClick={() => handleHubPinClick(hub)}
                        >
                          <div
                            className={`flex flex-col items-center group transition-opacity ${
                              dimUnconnected
                                ? 'opacity-25 saturate-0 cursor-not-allowed'
                                : 'opacity-100 cursor-pointer'
                            }`}
                          >
                            {(isOrig || isDest || isTail || isUsed) && (
                              <div
                                className={`mb-1 px-2 py-0.5 rounded-lg border shadow-sm text-[10px] font-semibold whitespace-nowrap transition-transform group-hover:scale-105 ${
                                  isOrig
                                    ? 'bg-[#1A4CE0] text-white border-[#1A4CE0]'
                                    : isDest
                                      ? isConnectable
                                        ? 'bg-emerald-600 text-white border-emerald-700'
                                        : 'bg-slate-900 text-white border-slate-900'
                                      : isTail
                                        ? 'bg-amber-500 text-white border-amber-600'
                                        : 'bg-white/95 text-slate-900 border-slate-300'
                                }`}
                              >
                                {isOrig
                                  ? 'ORIGEN · '
                                  : isDest
                                    ? isConnectable
                                      ? 'DESTINO (CONECTABLE) · '
                                      : 'DESTINO · '
                                    : isTail
                                      ? 'AQUÍ · '
                                      : ''}
                                {hub.city}
                              </div>
                            )}
                            <span
                              className={`rounded-full border-2 border-white shadow-md flex items-center justify-center text-white transition-transform ${
                                dimUnconnected ? 'w-4 h-4' : 'group-hover:scale-125'
                              } ${
                                isOrig || isDest || isTail
                                  ? 'w-7 h-7'
                                  : isConnectable
                                    ? 'w-6 h-6'
                                    : isUsed
                                      ? 'w-6 h-6'
                                      : 'w-4 h-4'
                              } ${isTail ? 'ring-4 ring-amber-400/50' : ''}`}
                              style={{
                                backgroundColor: isOrig
                                  ? '#1A4CE0'
                                  : isDest
                                    ? isConnectable
                                      ? '#059669'
                                      : '#0F172A'
                                    : isTail
                                      ? '#D97706'
                                      : visual.bg,
                                boxShadow:
                                  isConnectable && !isTail && !isOrig
                                    ? `0 0 0 2px #FFFFFF, 0 0 0 5px ${isDest ? '#05966955' : `${visual.bg}55`}, 0 4px 10px rgba(15,23,42,0.22)`
                                    : undefined,
                              }}
                            >
                              <HubIcon
                                className={
                                  isOrig || isDest || isTail
                                    ? 'w-3.5 h-3.5'
                                    : isConnectable
                                      ? 'w-3 h-3'
                                      : 'w-2.5 h-2.5'
                                }
                              />
                            </span>
                          </div>
                        </AdvancedMarker>
                      );
                    })}
                  </GoogleMap>

                  {/* Bottom Map Mode-Guidance Strip + Terminal Color Legend */}
                  <div className="absolute bottom-3 left-3 right-14 z-10 pointer-events-none flex flex-wrap items-center gap-2">
                    <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-3 py-1.5 shadow-md text-[11px] font-medium text-slate-700 flex items-center gap-2">
                      {(loadingNodes || loadingConnections) && (
                        <Loader2 className="w-3.5 h-3.5 text-[#1A4CE0] animate-spin shrink-0" />
                      )}
                      {mapFeedback ? (
                        <span className="text-[#1A4CE0] font-semibold">{mapFeedback}</span>
                      ) : getDepartureRestrictionMsg(currentChainTailHub, drawMode) ? (
                        <span className="text-amber-700 font-semibold">
                          {getDepartureRestrictionMsg(currentChainTailHub, drawMode)}
                        </span>
                      ) : loadingConnections && (drawMode === 'sea' || drawMode === 'air' || drawMode === 'rail') ? (
                        <span>
                          Buscando rutas reales de <strong>{MODE_SHORT_LABEL[drawMode]}</strong> conectadas desde{' '}
                          <strong className="text-slate-900">{currentChainTailHub?.city}</strong>...
                        </span>
                      ) : (
                        <span>
                          Modo <strong>{MODE_SHORT_LABEL[drawMode]}</strong>: iluminados{' '}
                          <strong className="text-slate-900">{connectableMap.size}</strong> destinos desde{' '}
                          <strong className="text-slate-900">{currentChainTailHub?.city}</strong>.
                        </span>
                      )}
                    </div>

                    <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-2.5 py-1.5 shadow-md text-[10px] font-semibold text-slate-700 flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1">
                        <Ship className="w-3 h-3 text-[#0284C7]" /> Puerto
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Plane className="w-3 h-3 text-[#7C3AED]" /> Aeropuerto
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <TrainFront className="w-3 h-3 text-[#0D9488]" /> Rail
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Waves className="w-3 h-3 text-[#0EA5E9]" /> Fluvial
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Warehouse className="w-3 h-3 text-[#EA580C]" /> ZAL / Hub
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* FOCUSED DISPATCH SIDEBAR (~370px on desktop): LIVE TELEMETRY + LEGS TIMELINE + CTA */}
              <aside className="w-full lg:w-[360px] xl:w-[390px] shrink-0 flex flex-col bg-white border-t lg:border-t-0 lg:border-l border-slate-200/90 lg:h-full lg:overflow-hidden">
                {/* Fixed Dispatch Summary Header */}
                <div className="p-3.5 sm:p-4 border-b border-slate-200/80 space-y-3 shrink-0">
                  <div className="grid grid-cols-3 gap-2 text-left">
                    <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 px-2.5 py-2">
                      <div className="text-[10px] font-medium text-slate-500">Coste</div>
                      <div
                        className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                          budgetOk ? 'text-slate-900' : 'text-rose-700'
                        }`}
                      >
                        {report.costBreakdown.totalEur.toLocaleString('es-ES')} €
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500">
                        /{activeMission.maxBudgetEur.toLocaleString('es-ES')} €
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 px-2.5 py-2">
                      <div className="text-[10px] font-medium text-slate-500">Plazo</div>
                      <div
                        className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                          deadlineOk ? 'text-slate-900' : 'text-rose-700'
                        }`}
                      >
                        {report.totalDays} d
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500">
                        máx {activeMission.maxDays} d
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 px-2.5 py-2">
                      <div className="text-[10px] font-medium text-slate-500">Distancia</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {report.totalDistanceKm.toLocaleString('es-ES')}
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500">
                        km ({report.computedLegs.length} tr.)
                      </div>
                    </div>
                  </div>

                  {/* Active Contract + Current Dispatch Cursor */}
                  <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                    <div className="min-w-0 truncate text-slate-700">
                      <span className="font-bold text-slate-900">{effectiveIncoterm}</span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="font-medium">
                        {LOAD_UNIT_OPTIONS.find((u) => u.id === effectiveLoadUnit)?.label}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="text-[11px] font-semibold text-[#1A4CE0] hover:underline whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Cambiar contrato
                    </button>
                  </div>

                  <div
                    className={`px-3 py-2 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                      routeComplete
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-[#F8FAFF] border-[#1A4CE0]/20 text-slate-800'
                    }`}
                  >
                    <span className="truncate">
                      {routeComplete ? (
                        <>
                          <strong>Ruta completa:</strong> origen y destino unidos.
                        </>
                      ) : (
                        <>
                          Posición actual: <strong className="text-[#1A4CE0]">{currentChainTailHub?.city}</strong> →{' '}
                          <strong>{hubDictionary[activeMission.destinationHubId]?.city}</strong>
                        </>
                      )}
                    </span>
                    {routeComplete && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
                  </div>
                </div>

                {/* Scrollable Itinerary List */}
                <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5">
                  {activeMission.idealTemplates.length > 0 && (
                    <div className="space-y-1.5 pb-1">
                      <h2 className="text-xs font-bold text-slate-700">Plantillas de ejemplo</h2>
                      <div className="grid grid-cols-1 gap-1.5">
                        {activeMission.idealTemplates.map((tpl, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => applyTemplate(idx)}
                            className="text-left p-2.5 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:border-[#1A4CE0] hover:bg-[#F8FAFF] transition-colors cursor-pointer"
                          >
                            <div className="text-xs font-bold text-[#1A4CE0]">{tpl.label}</div>
                            <div className="text-[11px] text-slate-600">{tpl.description}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {legs.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] text-xs text-slate-600 space-y-2">
                      <p className="font-semibold text-slate-800">
                        Cómo trazar la expedición en el mapa:
                      </p>
                      <p className="leading-relaxed">
                        1. Selecciona el medio de transporte arriba del mapa (Camión, Tren, Barco, Río o Avión).
                      </p>
                      <p className="leading-relaxed">
                        2. Haz clic en los nodos iluminados para avanzar tramo a tramo desde{' '}
                        <strong>{hubDictionary[activeMission.originHubId]?.city}</strong> hasta{' '}
                        <strong>{hubDictionary[activeMission.destinationHubId]?.city}</strong>.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {legs.map((leg, idx) => {
                        const computed = report.computedLegs[idx];
                        const modeCarriers = RA2_CARRIERS.filter((c) => c.mode === leg.mode);
                        const Icon = getLabModeIcon(leg.mode);
                        return (
                          <div
                            key={leg.id}
                            className="p-2.5 rounded-xl border border-slate-200/90 bg-white space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-6 h-6 rounded-lg text-white flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: LAB_MODE_META[leg.mode].color }}
                                >
                                  <Icon className="w-3.5 h-3.5" />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-900 truncate">
                                    T{idx + 1} · {computed?.fromHub?.city || leg.fromHubId} →{' '}
                                    {computed?.toHub?.city || leg.toHubId}
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {leg.serviceLabel || MODE_SHORT_LABEL[leg.mode]} ·{' '}
                                    {computed?.frequencyLabel || 'Regular'} (+
                                    {Math.round(((computed?.frequencyWaitHours ?? 0) / 24) * 10) / 10} d esp.)
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoveLeg(idx)}
                                aria-label="Quitar tramo"
                                className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <select
                                aria-label="Operador del tramo"
                                value={leg.carrierId}
                                onChange={(e) =>
                                  handleUpdateLeg(idx, { carrierId: e.target.value })
                                }
                                className="h-7 px-2 flex-1 min-w-0 rounded-lg bg-[#F3F5F8] border border-slate-200 text-[11px] font-medium text-slate-800"
                              >
                                {modeCarriers.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
                                {computed?.distanceKm.toLocaleString('es-ES')} km ·{' '}
                                {Math.round(((computed?.durationHours ?? 0) / 24) * 10) / 10} d ·{' '}
                                {computed?.baseFreightEur.toLocaleString('es-ES')} €
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sticky Dispatch Footer */}
                <div className="p-3.5 sm:p-4 border-t border-slate-200/80 bg-[#F8FAFC] space-y-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setUnconnectedWarnArmed(false);
                      setStep(3);
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap ${
                      routeComplete
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-[#1A4CE0] hover:bg-[#153DB8] text-white'
                    }`}
                  >
                    <span>{routeComplete ? 'Revisar y Entregar Operación' : 'Ir a Revisión y Entrega'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </aside>
            </div>
          )}

          {/* STEP 3 WORKSPACE: FINAL REVIEW & BLIND SUBMISSION (NO MAP) */}
          {gamePhase === 'playing' && step === 3 && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
              <div className="max-w-4xl mx-auto space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#1A4CE0]">
                      Paso 3 de 3 · Revisión final de la operación
                    </div>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Comprueba costes, plazos e indicadores antes de entregar
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUnconnectedWarnArmed(false);
                      setStep(2);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#1A4CE0] text-xs font-semibold text-slate-700 hover:text-[#1A4CE0] cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Volver al Mapa (Paso 2)</span>
                  </button>
                </div>

                {/* Telemetry strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Incoterm y Unidad</div>
                    <div className="text-xs font-bold text-slate-900 mt-1 truncate">
                      {effectiveIncoterm} ·{' '}
                      {LOAD_UNIT_OPTIONS.find((u) => u.id === effectiveLoadUnit)?.label}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Distancia y Tramos</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {report.totalDistanceKm.toLocaleString('es-ES')} km · {report.computedLegs.length} tramo(s)
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Tiempo Estimado</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {report.totalDays} días (máx {activeMission.maxDays} d)
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Coste Estimado</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {report.costBreakdown.totalEur.toLocaleString('es-ES')} €
                    </div>
                  </div>
                </div>

                {/* Itinerary Summary + Cost Breakdown */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Itinerario trazado
                    </h3>
                    {report.computedLegs.length === 0 ? (
                      <div className="text-xs text-slate-500 py-4 text-center">
                        No has añadido ningún tramo todavía. Vuelve al Paso 2 para trazar la ruta en el mapa.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {report.computedLegs.map((leg, i) => (
                          <div key={leg.id} className="py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">
                                T{i + 1} [{MODE_SHORT_LABEL[leg.mode]}]: {leg.fromHub?.city || leg.fromHubId} →{' '}
                                {leg.toHub?.city || leg.toHubId}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {leg.frequencyLabel} · {Math.round((leg.durationHours / 24) * 10) / 10} d
                              </div>
                            </div>
                            <span className="font-mono font-semibold tabular-nums shrink-0 text-slate-800">
                              {leg.baseFreightEur.toLocaleString('es-ES')} €
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden text-xs flex flex-col justify-between">
                    <div className="divide-y divide-slate-100">
                      <div className="px-4 py-2.5 flex justify-between">
                        <span className="text-slate-600">Flete base de transporte</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {report.costBreakdown.baseFreightEur.toLocaleString('es-ES')} €
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex justify-between">
                        <span className="text-slate-600">Combustible, terminales y aduanas</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {(
                            report.costBreakdown.bafEur +
                            report.costBreakdown.cafEur +
                            report.costBreakdown.thcCustomsEur
                          ).toLocaleString('es-ES')}{' '}
                          €
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex justify-between">
                        <span className="text-slate-600">Peajes, canales y seguro</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {(
                            report.costBreakdown.canalSurchargeEur +
                            report.costBreakdown.riskInsuranceEur
                          ).toLocaleString('es-ES')}{' '}
                          €
                        </span>
                      </div>
                      <div className="px-4 py-3 bg-[#F8FAFC] flex justify-between font-bold text-slate-900">
                        <span>Total Estimado (máx cliente {activeMission.maxBudgetEur.toLocaleString('es-ES')} €)</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {report.costBreakdown.totalEur.toLocaleString('es-ES')} €
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Student Justification (Optional, no KPIs or AI suggestion) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <label htmlFor="student-note" className="block text-xs font-bold text-slate-800">
                    Justificación breve (opcional)
                  </label>
                  <textarea
                    id="student-note"
                    rows={3}
                    value={studentNote}
                    onChange={(e) => setStudentNote(e.target.value)}
                    placeholder="Explica por qué elegiste este Incoterm, formato de carga y combinación de transportes..."
                    className="w-full p-2.5 rounded-xl bg-[#F3F5F8] border border-slate-200 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-[#1A4CE0]"
                  />
                </div>

                <div className="p-3.5 rounded-xl bg-[#F8FAFF] border border-[#1A4CE0]/20 text-xs text-slate-700 leading-relaxed">
                  Cuando pulses <strong>Finalizar y Evaluar Operación</strong>, corregiremos todas tus decisiones (Incoterm, formato de carga, ruta en el mapa, presupuesto y plazo) y te mostraremos tu nota y qué podría haber sido mejor.
                </div>

                {unconnectedWarnArmed && !routeComplete && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Aún no has unido el Origen con el Destino en el mapa. ¿Seguro que quieres evaluar la operación sin terminar los tramos?
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setUnconnectedWarnArmed(false);
                          setStep(2);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold text-[11px] cursor-pointer"
                      >
                        Volver al Mapa (Paso 2)
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleFinalizeEvaluation}
                  className="w-full py-3 px-4 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  <span>
                    {unconnectedWarnArmed && !routeComplete
                      ? 'Confirmar y Evaluar de todos modos'
                      : 'Finalizar y Evaluar Operación'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* EVALUATED REPORT WORKSPACE (NO MAP) */}
          {gamePhase === 'evaluated' && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
              <div className="max-w-4xl mx-auto space-y-5">
                {/* Final Score Card */}
                {(() => {
                  const myParticipant =
                    liveRole === 'student' && liveRoom
                      ? liveRoom.participants.find((p) => p.participantId === participantId)
                      : undefined;
                  const liveRounds = deduplicateRoundResults([
                    ...(myParticipant?.roundResults || []),
                    ...localRoomRounds,
                  ]);
                  const liveTotalPts =
                    liveRounds.length > 0
                      ? Math.round(liveRounds.reduce((s, r) => s + r.scoreOutOf10, 0) * 10) / 10
                      : Math.max(report.scoreOutOf10, myParticipant?.totalScorePoints || 0);
                  const soloTotalPts =
                    Math.round(practiceRounds.reduce((s, r) => s + r.scoreOutOf10, 0) * 10) / 10;
                  const accumulatedDisplayPts =
                    liveRole === 'student' ? liveTotalPts : Math.max(report.scoreOutOf10, soloTotalPts);
                  const accumulatedCount =
                    liveRole === 'student'
                      ? Math.max(1, liveRounds.length || myParticipant?.completedCount || 1)
                      : Math.max(1, practiceRounds.length);

                  return (
                    <div className={`p-5 rounded-2xl border ${verdictLabel.color} space-y-2`}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                            Resultado de tu Operación
                          </div>
                          <h2 className="text-xl font-extrabold tracking-tight">{verdictLabel.title}</h2>
                          <div className="text-xs opacity-90">{activeMission.title}</div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="px-4 py-2 rounded-2xl bg-white border border-current/20 text-center">
                            <div className="text-2xl font-black font-mono tabular-nums">
                              {report.scoreOutOf10.toFixed(1)}
                            </div>
                            <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                              esta tarea / 10
                            </div>
                          </div>
                          <div className="px-4 py-2 rounded-2xl bg-[#1A4CE0] text-white text-center shadow-xs">
                            <div className="text-2xl font-black font-mono tabular-nums">
                              {accumulatedDisplayPts.toFixed(1)}
                            </div>
                            <div className="text-[10px] font-bold uppercase tracking-wider opacity-90">
                              pts acum. ({accumulatedCount})
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Multi-Case & Single-Case Live Exam Progression Card */}
                {liveRole === 'student' &&
                  liveRoom &&
                  (() => {
                    const totalCases = Math.max(1, liveRoom.cases?.length || 1);
                    const myParticipant = liveRoom.participants.find(
                      (p) => p.participantId === participantId
                    );
                    const mergedRounds = deduplicateRoundResults([
                      ...(myParticipant?.roundResults || []),
                      ...localRoomRounds,
                    ]);
                    const completed = Math.max(1, mergedRounds.length || myParticipant?.completedCount || 1);
                    const totalPts =
                      mergedRounds.length > 0
                        ? Math.round(mergedRounds.reduce((s, r) => s + r.scoreOutOf10, 0) * 10) / 10
                        : Math.max(report.scoreOutOf10, myParticipant?.totalScorePoints || 0);
                    const avgExamScore = Math.round((totalPts / completed) * 100) / 100;
                    const isLastCase = activeLiveCaseIndex + 1 >= totalCases;
                    const isTeacherPaced = liveRoom.examPacing === 'teacher_paced';
                    const teacherAhead =
                      isTeacherPaced && (liveRoom.currentCaseIndex || 0) > activeLiveCaseIndex;

                    return (
                      <div className="bg-white rounded-2xl border border-[#1A4CE0]/30 p-4 sm:p-5 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#1A4CE0]">
                              <span>
                                {liveRoom.examTitle || 'Examen en Vivo'} · Supuesto{' '}
                                {activeLiveCaseIndex + 1} de {totalCases}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                                  roomSyncStatus === 'synced'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : roomSyncStatus === 'error'
                                      ? 'bg-rose-50 text-rose-700'
                                      : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {roomSyncStatus === 'synced'
                                  ? 'Guardado en ranking'
                                  : roomSyncStatus === 'error'
                                    ? 'Error de sincronización'
                                    : 'Sincronizando...'}
                              </span>
                            </div>
                            <div className="text-sm font-extrabold text-slate-900">
                              {isLastCase
                                ? totalCases > 1
                                  ? 'Has completado todos los supuestos del examen'
                                  : 'Entrega registrada en el ranking en directo'
                                : isTeacherPaced && !teacherAhead
                                  ? 'Entrega registrada. Esperando a que el profesor pase al siguiente supuesto'
                                  : 'Entrega registrada. Continúa con el siguiente supuesto'}
                            </div>
                            <div className="text-xs text-slate-600 font-mono tabular-nums">
                              Progreso: {completed}/{totalCases} · Acumulado:{' '}
                              <strong className="text-[#1A4CE0]">{totalPts.toFixed(1)} pts</strong> ·
                              Media: {avgExamScore.toFixed(1)}/10
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {roomSyncStatus === 'error' && lastSubmittedLivePayloadRef.current && (
                              <button
                                type="button"
                                onClick={() => {
                                  const payload = lastSubmittedLivePayloadRef.current;
                                  const p = liveRoom.participants.find(
                                    (x) => x.participantId === participantId
                                  );
                                  if (payload && p) {
                                    void syncStudentSubmission(payload, p);
                                  }
                                }}
                                className="py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                              >
                                {roomSyncError ? 'Reintentar envío' : 'Reintentar'}
                              </button>
                            )}

                            {!isLastCase && (!isTeacherPaced || teacherAhead) ? (
                              <button
                                type="button"
                                onClick={() =>
                                  loadLiveCaseByIndex(
                                    liveRoom,
                                    isTeacherPaced
                                      ? liveRoom.currentCaseIndex || activeLiveCaseIndex + 1
                                      : activeLiveCaseIndex + 1
                                  )
                                }
                                className="py-3 px-5 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer whitespace-nowrap"
                              >
                                <span>
                                  Siguiente Supuesto ({activeLiveCaseIndex + 2}/{totalCases})
                                </span>
                                <ArrowRight className="w-4 h-4" />
                              </button>
                            ) : !isLastCase && isTeacherPaced ? (
                              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EFF4FF] border border-[#1A4CE0]/20 text-xs font-bold text-[#1A4CE0] whitespace-nowrap">
                                <Clock className="w-4 h-4 animate-pulse" />
                                <span>Modo Kahoot · Espera al profesor</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 whitespace-nowrap">
                                <CheckCircle2 className="w-4 h-4" />
                                <span>{totalCases > 1 ? 'Examen completado' : 'Entregado'}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {mergedRounds.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                            {mergedRounds.map((r) => (
                              <span
                                key={r.caseIndex}
                                className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-slate-200 text-[11px] font-mono text-slate-700 tabular-nums"
                              >
                                Sup. {r.caseIndex + 1}:{' '}
                                <strong className="text-[#1A4CE0]">
                                  +{r.scoreOutOf10.toFixed(1)} pts
                                </strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                {/* Individual Practice Accumulated Points Card */}
                {liveRole === 'none' && practiceRounds.length > 0 && (
                  <div className="bg-white rounded-2xl border border-emerald-200 p-4 sm:p-5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-emerald-800">
                          Marcador Acumulado · Práctica Individual
                        </div>
                        <div className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                          Retos completados: <strong>{practiceRounds.length}</strong> · Acumulado:{' '}
                          <strong className="text-emerald-700">
                            {practiceRounds.reduce((s, r) => s + r.scoreOutOf10, 0).toFixed(1)} pts
                          </strong>{' '}
                          · Media:{' '}
                          {(
                            practiceRounds.reduce((s, r) => s + r.scoreOutOf10, 0) /
                            practiceRounds.length
                          ).toFixed(1)}
                          /10
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPracticeRounds([]);
                          try {
                            window.localStorage.removeItem(practiceStorageKey);
                          } catch {}
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:border-slate-300 text-[11px] font-semibold text-slate-600 cursor-pointer"
                      >
                        Reiniciar marcador
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {practiceRounds.slice(-8).map((r, idx) => (
                        <span
                          key={r.missionId}
                          title={r.missionTitle}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] font-mono text-emerald-900 tabular-nums"
                        >
                          #{idx + 1}: +{r.scoreOutOf10.toFixed(1)} pts
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live Classroom Leaderboard when playing inside a teacher room */}
                {liveRole === 'student' && liveRoom && (
                  <LiveClassLeaderboardCard room={liveRoom} myParticipantId={participantId} />
                )}

                {/* Key Outcome Numbers */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Coste Final</div>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5">
                      <span className={`text-base font-bold font-mono tabular-nums ${budgetOk ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {report.costBreakdown.totalEur.toLocaleString('es-ES')} €
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        / {activeMission.maxBudgetEur.toLocaleString('es-ES')} €
                      </span>
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Tiempo Total</div>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5">
                      <span className={`text-base font-bold font-mono tabular-nums ${deadlineOk ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {report.totalDays} días
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        máx {activeMission.maxDays} d
                      </span>
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Distancia</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {report.totalDistanceKm.toLocaleString('es-ES')} km
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Tramos</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {report.computedLegs.length} tramo(s)
                    </div>
                  </div>
                </div>

                {/* Decision-by-decision breakdown */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Revisión de todas tus decisiones
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {endGameAudit.decisions.map((item) => (
                      <div
                        key={item.id}
                        className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                          item.status === 'correct'
                            ? 'border-emerald-200 bg-emerald-50/50'
                            : item.status === 'partial'
                              ? 'border-amber-200 bg-amber-50/60'
                              : 'border-rose-200 bg-rose-50/60'
                        }`}
                      >
                        {item.status === 'correct' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : item.status === 'partial' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2">
                            <span className="font-bold text-slate-900">{item.title}</span>
                            <span className="font-mono text-[11px] font-semibold text-slate-700">
                              ({item.chosen})
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 leading-snug">{item.feedback}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Incoterm Cost & Risk Distribution (Only revealed at end of game) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <Scale className="w-4 h-4 text-[#1A4CE0] shrink-0" />
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Reparto de costes y riesgos según Incoterm {incotermBreakdown.code}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {incotermBreakdown.fullName} · {incotermBreakdown.modeScope}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-[11px] font-semibold">
                      <span className="inline-flex items-center gap-1.5 text-[#1A4CE0]">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#1A4CE0]" />
                        Vendedor (Exportador)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-slate-700">
                        <span className="w-2.5 h-2.5 rounded-sm bg-slate-500" />
                        Comprador (Importador)
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Transmisión del riesgo
                      </div>
                      <p className="text-slate-800 leading-snug">{incotermBreakdown.riskTransferPoint}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Asunción de costes
                      </div>
                      <p className="text-slate-800 leading-snug">{incotermBreakdown.costTransferPoint}</p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Seguro de transporte
                      </div>
                      <p className="text-slate-800 leading-snug">{incotermBreakdown.insuranceRule}</p>
                    </div>
                  </div>

                  {incotermBreakdown.hasCostRiskSplit && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        <strong>Regla del Grupo C ({incotermBreakdown.code}):</strong> el vendedor contrata y paga el transporte principal hasta destino, pero el <strong>riesgo</strong> se transmite al comprador ya en origen.
                      </span>
                    </div>
                  )}

                  <EvaluatedIncotermRouteMap
                    report={report}
                    mission={activeMission}
                    hubDictionary={hubDictionary}
                    chosenIncoterm={effectiveIncoterm}
                  />

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-slate-200 text-[11px] font-bold text-slate-600">
                          <th className="py-2.5 px-3.5">Fase de la cadena logística</th>
                          <th className="py-2.5 px-3.5 w-40">Coste</th>
                          <th className="py-2.5 px-3.5 w-40">Riesgo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {incotermBreakdown.stages.map((row) => {
                          const isSplit = row.costBy !== row.riskBy;
                          return (
                            <tr key={row.stage} className={isSplit ? 'bg-amber-50/40' : 'bg-white'}>
                              <td className="py-2 px-3.5 font-medium text-slate-800">
                                {row.stage}
                              </td>
                              <td className="py-2 px-3.5">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-semibold ${
                                    row.costBy === 'seller' ? 'text-[#1A4CE0]' : 'text-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`w-2 h-2 rounded-xs ${
                                      row.costBy === 'seller' ? 'bg-[#1A4CE0]' : 'bg-slate-400'
                                    }`}
                                  />
                                  {row.costBy === 'seller' ? 'Vendedor' : 'Comprador'}
                                </span>
                              </td>
                              <td className="py-2 px-3.5">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-semibold ${
                                    row.riskBy === 'seller' ? 'text-[#1A4CE0]' : 'text-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`w-2 h-2 rounded-xs ${
                                      row.riskBy === 'seller' ? 'bg-[#1A4CE0]' : 'bg-slate-400'
                                    }`}
                                  />
                                  {row.riskBy === 'seller' ? 'Vendedor' : 'Comprador'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {(() => {
                    const labRouteIncoterm = analyzeLabLegsIncoterm(
                      report.computedLegs,
                      effectiveIncoterm,
                      hubDictionary[activeMission.originHubId],
                      hubDictionary[activeMission.destinationHubId]
                    );
                    if (!labRouteIncoterm) return null;
                    return (
                      <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            Puntos de traspaso en TU ruta ({effectiveIncoterm})
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Aplicado sobre tus {report.computedLegs.length} tramo(s)
                          </span>
                        </div>

                        {labRouteIncoterm.compatibilityWarning && (
                          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                            <span>{labRouteIncoterm.compatibilityWarning}</span>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          {report.computedLegs.map((cLeg, idx) => {
                            const legStatus = labRouteIncoterm.legs[idx];
                            const enterNode = labRouteIncoterm.nodes[idx];
                            const modeInfo = LAB_MODE_META[cLeg.mode];
                            return (
                              <React.Fragment key={cLeg.id}>
                                {enterNode?.badgeLabel && (
                                  <div
                                    className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2 ${
                                      enterNode.riskTransfersHere && !enterNode.costTransfersHere
                                        ? 'bg-amber-50 border-amber-200 text-amber-950'
                                        : enterNode.costTransfersHere && !enterNode.riskTransfersHere
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                          : 'bg-[#EFF4FF] border-[#1A4CE0]/30 text-slate-900'
                                    }`}
                                  >
                                    <span>📍 {enterNode.point.name}</span>
                                    <span>{enterNode.badgeLabel}</span>
                                  </div>
                                )}
                                <div className="px-3 py-2 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="min-w-0">
                                    <span className="font-bold text-slate-900">
                                      {idx + 1}. {modeInfo.label}:
                                    </span>{' '}
                                    <span className="text-slate-600">
                                      {cLeg.fromHub?.city ||
                                        hubDictionary[cLeg.fromHubId]?.city ||
                                        cLeg.fromHubId}{' '}
                                      →{' '}
                                      {cLeg.toHub?.city ||
                                        hubDictionary[cLeg.toHubId]?.city ||
                                        cLeg.toHubId}
                                    </span>
                                  </div>
                                  {legStatus && (
                                    <div className="flex items-center gap-1.5 text-[10px] font-bold shrink-0">
                                      <span
                                        className={`px-2 py-0.5 rounded-md ${
                                          legStatus.costBy === 'seller'
                                            ? 'bg-[#EFF4FF] text-[#1A4CE0]'
                                            : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        Coste: {legStatus.costBy === 'seller' ? 'Vendedor' : 'Comprador'}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-md ${
                                          legStatus.riskBy === 'seller'
                                            ? 'bg-[#EFF4FF] text-[#1A4CE0]'
                                            : 'bg-amber-50 text-amber-800'
                                        }`}
                                      >
                                        Riesgo: {legStatus.riskBy === 'seller' ? 'Vendedor' : 'Comprador'}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </React.Fragment>
                            );
                          })}
                          {(() => {
                            const finalNode = labRouteIncoterm.nodes[report.computedLegs.length];
                            if (!finalNode?.badgeLabel) return null;
                            return (
                              <div
                                className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2 ${
                                  finalNode.costTransfersHere && !finalNode.riskTransfersHere
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                    : 'bg-[#EFF4FF] border-[#1A4CE0]/30 text-slate-900'
                                }`}
                              >
                                <span>📍 {finalNode.point.name}</span>
                                <span>{finalNode.badgeLabel}</span>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })()}

                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    <strong className="text-slate-800">Clave práctica:</strong> {incotermBreakdown.keyNote}
                  </p>
                </div>

                {/* What could have been better */}
                <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Lightbulb className="w-4 h-4 text-[#1A4CE0]" />
                    <span>¿Qué podría haber sido mejor?</span>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed list-disc pl-5">
                    {endGameAudit.improvements.map((tip, i) => (
                      <li key={i}>{tip}</li>
                    ))}
                  </ul>
                </div>

                {saveMessage && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-medium ${
                      saveMessage.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {saveMessage.text}
                  </div>
                )}

                {/* Actions after evaluation: Primary "Jugar Otro Reto" + Dropdown for Guardar Entrega & Ficha PDF */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                  <div ref={postEvalMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setPostEvalMenuOpen((prev) => !prev)}
                      aria-expanded={postEvalMenuOpen}
                      className="w-full sm:w-auto py-2.5 px-4 rounded-xl bg-white border border-slate-300 hover:border-[#1A4CE0] text-slate-800 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Save className="w-4 h-4 text-[#1A4CE0]" />
                      <span>Guardar / Ficha PDF</span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-500 transition-transform ${
                          postEvalMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {postEvalMenuOpen && (
                      <div className="absolute bottom-full mb-2 left-0 w-full sm:w-64 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setPostEvalMenuOpen(false);
                            void handleSaveSubmission();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-[#F8FAFF] hover:text-[#1A4CE0] flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                        >
                          {saving ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#1A4CE0]" />
                          ) : (
                            <Save className="w-4 h-4 text-[#1A4CE0]" />
                          )}
                          <span>Guardar Entrega</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPostEvalMenuOpen(false);
                            handleDownloadPdf();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-[#F8FAFF] hover:text-[#1A4CE0] flex items-center gap-2.5 cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-[#1A4CE0]" />
                          <span>Descargar Ficha PDF</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPostEvalMenuOpen(false);
                            setDossierOpen(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 flex items-center gap-2.5 border-t border-slate-100 cursor-pointer"
                        >
                          <FileText className="w-4 h-4 text-slate-500" />
                          <span>Vista previa / Imprimir Ficha</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {liveRole === 'student' && liveRoom ? (
                    (() => {
                      const totalCases = liveRoom.cases?.length || 1;
                      const isLastCase = activeLiveCaseIndex + 1 >= totalCases;
                      const isTeacherPaced = liveRoom.examPacing === 'teacher_paced';
                      const teacherAhead =
                        isTeacherPaced && (liveRoom.currentCaseIndex || 0) > activeLiveCaseIndex;
                      const canAdvance =
                        totalCases > 1 && !isLastCase && (!isTeacherPaced || teacherAhead);

                      return (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                          <button
                            type="button"
                            onClick={handleExitLiveRoom}
                            className="w-full sm:w-auto py-3 px-5 rounded-xl bg-white border border-slate-300 hover:border-rose-300 text-slate-700 hover:text-rose-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Salir de Sala</span>
                          </button>
                          {canAdvance && (
                            <button
                              type="button"
                              onClick={() =>
                                loadLiveCaseByIndex(
                                  liveRoom,
                                  isTeacherPaced
                                    ? liveRoom.currentCaseIndex || activeLiveCaseIndex + 1
                                    : activeLiveCaseIndex + 1
                                )
                              }
                              className="w-full sm:w-auto py-3 px-6 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                            >
                              <span>
                                Siguiente Supuesto ({activeLiveCaseIndex + 2}/{totalCases})
                              </span>
                              <ArrowRight className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartRandomGame}
                      className="w-full sm:w-auto py-3 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Jugar Otro Reto</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* History Modal */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#1A4CE0]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Mis Prácticas Guardadas</h3>
                  {submissions.length > 0 && (
                    <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                      {submissions.length} entregas · Puntos acumulados:{' '}
                      <strong className="text-[#1A4CE0]">
                        {submissions.reduce((acc, s) => acc + (s.scoreOutOf10 || 0), 0).toFixed(1)} pts
                      </strong>{' '}
                      · Media:{' '}
                      {(
                        submissions.reduce((acc, s) => acc + (s.scoreOutOf10 || 0), 0) /
                        submissions.length
                      ).toFixed(1)}
                      /10
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {loadingHistory ? (
                <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1A4CE0]" />
                  <span>Cargando entregas...</span>
                </div>
              ) : submissions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Aún no has guardado ninguna práctica.
                </div>
              ) : (
                submissions.map((s) => (
                  <div
                    key={s.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-1 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{s.missionTitle}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.studentName} · Incoterm {s.incoterm} ·{' '}
                          {new Date(s.createdAt).toLocaleString('es-ES')}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-sm text-[#1A4CE0] tabular-nums">
                        {s.scoreOutOf10.toFixed(1)}/10
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-700 tabular-nums">
                      {s.totalDistanceKm.toLocaleString('es-ES')} km ·{' '}
                      {Math.round((s.totalDurationHours / 24) * 10) / 10} días ·{' '}
                      {s.estimatedCostEur.toLocaleString('es-ES')} €
                    </div>
                    <div className="text-[11px] text-slate-600">{s.legsSummary}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Printable Summary Sheet (only opens after evaluation) */}
      {dossierOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl my-8 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-[#F8FAFC] print:hidden">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#1A4CE0]" />
                <h3 className="text-sm font-bold text-slate-900">Ficha Resumen de Práctica</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Descargar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDossierOpen(false)}
                  className="w-8 h-8 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-5 bg-white text-slate-900 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
                <div>
                  <div className="inline-flex items-center gap-2 text-base font-black tracking-tight">
                    <RouteIcon className="w-5 h-5 text-[#1A4CE0]" />
                    <span>RouteGen Freight — Caso Práctico de Transporte</span>
                  </div>
                  <div className="text-slate-600 mt-1">
                    Alumno: <strong>{currentUser.displayName}</strong> ({currentUser.email})
                  </div>
                  <div className="text-slate-600">
                    Operación: <strong>{activeMission.title}</strong>
                  </div>
                </div>
                <div className="text-left sm:text-right font-mono bg-[#F8FAFC] p-3 rounded-xl border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-[#1A4CE0]">Resultado</div>
                  <div className="text-lg font-black tabular-nums">
                    {report.scoreOutOf10.toFixed(1)} / 10
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                  <div className="text-[10px] text-slate-500 font-sans">Contrato / Carga</div>
                  <div className="font-bold mt-0.5">
                    {effectiveIncoterm} · {effectiveLoadUnit.replace('_', ' ')}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                  <div className="text-[10px] text-slate-500 font-sans">Distancia / Plazo</div>
                  <div className="font-bold mt-0.5">
                    {report.totalDistanceKm.toLocaleString('es-ES')} km · {report.totalDays} días
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                  <div className="text-[10px] text-slate-500 font-sans">Coste Total</div>
                  <div className="font-bold mt-0.5">
                    {report.costBreakdown.totalEur.toLocaleString('es-ES')} €
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                  <div className="text-[10px] text-slate-500 font-sans">Tramos de Ruta</div>
                  <div className="font-bold mt-0.5 text-slate-900">
                    {report.computedLegs.length} tramo(s)
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Itinerario Diseñado
                </h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {report.computedLegs.map((leg, i) => {
                    const carrier = RA2_CARRIERS.find((c) => c.id === leg.carrierId);
                    return (
                      <div key={leg.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div>
                          <strong>T{i + 1} [{MODE_SHORT_LABEL[leg.mode]}]:</strong>{' '}
                          {leg.fromHub?.name} → {leg.toHub?.name} ·{' '}
                          <span className="text-slate-600">{carrier?.name}</span>
                        </div>
                        <span className="font-mono tabular-nums shrink-0">
                          {leg.distanceKm} km · {leg.baseFreightEur} €
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Reparto Incoterm ({incotermBreakdown.code} · {incotermBreakdown.fullName})
                </h4>
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-1.5 text-[11px]">
                  <div>
                    <strong>Riesgo:</strong> {incotermBreakdown.riskTransferPoint}
                  </div>
                  <div>
                    <strong>Costes:</strong> {incotermBreakdown.costTransferPoint}
                  </div>
                  <div>
                    <strong>Seguro:</strong> {incotermBreakdown.insuranceRule}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Puntos de Mejora Sugeridos
                </h4>
                <ul className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-1 list-disc pl-6">
                  {endGameAudit.improvements.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              </div>

              {studentNote.trim() && (
                <div className="p-3 rounded-xl border border-slate-200 bg-[#F8FAFC] leading-relaxed">
                  <strong>Conclusión del alumno:</strong> {studentNote}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <StudentJoinRoomModal
        open={joinModalOpen}
        initialName={studentLiveName || currentUser.displayName}
        onClose={() => setJoinModalOpen(false)}
        onJoinSuccess={enterStudentLiveRoom}
      />
    </main>
  );
};
