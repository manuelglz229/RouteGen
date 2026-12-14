import React, { useCallback, useEffect, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  Bookmark,
  Building2,
  Compass,
  Download,
  GraduationCap,
  Loader2,
  LogOut,
  Menu,
  PanelLeftOpen,
  Route as RouteIcon,
  Shield,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  CalculationLoader,
  type CalculationProgressState,
} from './components/CalculationLoader';
import { DirectoryView } from './components/DirectoryView';
import { FreightMap } from './components/FreightMap';
import { MajorCorridorsView } from './components/MajorCorridorsView';
import { AdminDashboard } from './components/AdminDashboard';
import { Ra2LabView } from './components/Ra2LabView';
import { resolvePlaceByTextQuery } from './components/PlaceAutocompleteInput';
import { RouteComparator } from './components/RouteComparator';
import { RouteFormScreen } from './components/RouteFormScreen';
import { SavedRoutesModal } from './components/SavedRoutesModal';
import { ForwarderDossierModal } from './components/ForwarderDossierModal';
import {
  auth,
  consumeGoogleRedirectResult,
  FirebaseAuthUiError,
  loginWithGoogle,
  loginWithGoogleRedirect,
  logoutUser,
  syncUserProfile,
  type RouteGenUser,
} from './utils/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { calculateAllFreightAlternatives } from './providers/registry';
import {
  applyIncotermFilterToAlternatives,
  evaluateSimulatorIncotermEligibility,
} from './utils/incotermRouteOverlay';
import type {
  CargoSpec,
  LatLng,
  PlacePoint,
  RouteAlternative,
  TransportMode,
} from './types/logistics';
import type { LiveRoomSnapshot } from './types/liveRoom';
import { SEA_ONLY_INCOTERMS, type Ra2IncotermCode } from './data/ra2Cases';

type ActiveTab = 'simulator' | 'lab' | 'directory' | 'corridors' | 'admin';
type SimulatorStep = 'form' | 'loading' | 'results';

interface SimulatorWorkspaceProps {
  activeTab: ActiveTab;
  setActiveTab: (t: ActiveTab) => void;
  alternatives: RouteAlternative[];
  setAlternatives: (alts: RouteAlternative[]) => void;
  origin: PlacePoint | null;
  setOrigin: (p: PlacePoint | null) => void;
  destination: PlacePoint | null;
  setDestination: (p: PlacePoint | null) => void;
  cargo: CargoSpec;
  setCargo: (c: CargoSpec) => void;
  pendingHubSelection: { origin: PlacePoint; destination?: PlacePoint } | null;
  setPendingHubSelection: (p: { origin: PlacePoint; destination?: PlacePoint } | null) => void;
  onOpenDossier: (route: RouteAlternative) => void;
  currentUser: RouteGenUser | null;
  pendingLiveJoin: { code: string; name: string } | null;
  onConsumePendingLiveJoin: () => void;
  pendingTeacherRoom: { code: string; hostSecret: string; room: LiveRoomSnapshot } | null;
  onConsumePendingTeacherRoom: () => void;
  onLaunchLiveRoom: (payload: { code: string; hostSecret: string; room: LiveRoomSnapshot }) => void;
}

const INITIAL_PROGRESS: CalculationProgressState = {
  places: 'pending',
  road: 'pending',
  hubs: 'pending',
  multimodal: 'pending',
};

const SimulatorWorkspace: React.FC<SimulatorWorkspaceProps> = ({
  activeTab,
  setActiveTab,
  alternatives,
  setAlternatives,
  origin,
  setOrigin,
  destination,
  setDestination,
  cargo,
  setCargo,
  pendingHubSelection,
  setPendingHubSelection,
  onOpenDossier,
  currentUser,
  pendingLiveJoin,
  onConsumePendingLiveJoin,
  pendingTeacherRoom,
  onConsumePendingTeacherRoom,
  onLaunchLiveRoom,
}) => {
  const placesLib = useMapsLibrary('places');

  const [simulatorStep, setSimulatorStep] = useState<SimulatorStep>('form');
  const [originText, setOriginText] = useState<string>('');
  const [destinationText, setDestinationText] = useState<string>('');
  const [focusMode, setFocusMode] = useState<TransportMode | 'all'>('all');
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [highlightedLegId, setHighlightedLegId] = useState<string | null>(null);
  const [transferFocusNonce, setTransferFocusNonce] = useState<number>(0);
  const [mapRouteSelectNonce, setMapRouteSelectNonce] = useState<number>(0);
  const [isCalculating, setIsCalculating] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [comparatorOpen, setComparatorOpen] = useState<boolean>(true);
  const [selectedIncoterm, setSelectedIncoterm] = useState<Ra2IncotermCode | null>(null);
  const [incotermNotice, setIncotermNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<CalculationProgressState>(INITIAL_PROGRESS);

  const isAdmin = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com')
  );

  const incotermFilteredAlternatives = React.useMemo(
    () => applyIncotermFilterToAlternatives(alternatives, selectedIncoterm),
    [alternatives, selectedIncoterm]
  );

  const activeSimulatorRoute = React.useMemo(
    () =>
      incotermFilteredAlternatives.find((a) => a.id === selectedRouteId && a.feasible) ||
      incotermFilteredAlternatives.find(
        (a) => a.feasible && (focusMode === 'all' || a.mode === focusMode)
      ) ||
      null,
    [incotermFilteredAlternatives, selectedRouteId, focusMode]
  );

  const simulatorIncotermEligibility = React.useMemo(
    () =>
      evaluateSimulatorIncotermEligibility({
        origin,
        destination,
        loadType: cargo.loadType,
        focusMode,
        routes: simulatorStep === 'results' ? alternatives : undefined,
        selectedIncoterm,
      }),
    [origin, destination, cargo.loadType, focusMode, simulatorStep, alternatives, selectedIncoterm]
  );

  useEffect(() => {
    if (!selectedIncoterm) return;
    const item = simulatorIncotermEligibility.byCode[selectedIncoterm];
    if (item && !item.allowed) {
      setIncotermNotice(
        `Incoterm ${selectedIncoterm} desactivado automáticamente: ${item.reason || 'no aplica en esta operación.'}`
      );
      setSelectedIncoterm(null);
    }
  }, [selectedIncoterm, simulatorIncotermEligibility]);

  // Keep selectedRouteId and focusMode synchronized with Incoterm-compatible feasible routes
  useEffect(() => {
    if (simulatorStep !== 'results' || incotermFilteredAlternatives.length === 0) return;

    const currentStillFeasible = incotermFilteredAlternatives.some(
      (a) => a.id === selectedRouteId && a.feasible
    );
    if (!currentStillFeasible) {
      const modeMatches = incotermFilteredAlternatives.find(
        (a) => a.feasible && (focusMode === 'all' || a.mode === focusMode)
      );
      const anyFeasible = modeMatches || incotermFilteredAlternatives.find((a) => a.feasible);
      if (anyFeasible) {
        setSelectedRouteId(anyFeasible.id);
        setHighlightedLegId(null);
        if (focusMode !== 'all' && anyFeasible.mode !== focusMode) {
          setFocusMode('all');
        }
      }
    }
  }, [simulatorStep, incotermFilteredAlternatives, selectedRouteId, focusMode]);

  const handleSelectSimulatorIncoterm = useCallback(
    (code: Ra2IncotermCode | null) => {
      setIncotermNotice(null);
      setSelectedIncoterm(code);
      if (code && SEA_ONLY_INCOTERMS.includes(code)) {
        if (focusMode === 'road' || focusMode === 'rail' || focusMode === 'air') {
          setFocusMode('all');
        }
      } else if (code === 'EXW') {
        if (focusMode === 'sea' || focusMode === 'rail' || focusMode === 'air') {
          setFocusMode('road');
        }
      }
    },
    [focusMode]
  );

  useEffect(() => {
    if (pendingHubSelection) {
      if (isAdmin) {
        setOrigin(pendingHubSelection.origin);
        setOriginText(pendingHubSelection.origin.name);
        if (pendingHubSelection.destination) {
          setDestination(pendingHubSelection.destination);
          setDestinationText(pendingHubSelection.destination.name);
        }
        setSimulatorStep('form');
      }
      setActiveTab('simulator');
      setPendingHubSelection(null);
    }
  }, [pendingHubSelection, isAdmin, setOrigin, setDestination, setActiveTab, setPendingHubSelection]);

  const handleCalculateRoutes = useCallback(async () => {
    if (cargo.weightKg <= 0 || cargo.volumeM3 <= 0) {
      setValidationError('El peso y volumen de la mercancía deben ser mayores que cero.');
      return;
    }

    setValidationError(null);
    setIsCalculating(true);
    setSimulatorStep('loading');
    setComparatorOpen(true);
    setHighlightedLegId(null);
    setProgress({
      places: 'active',
      road: 'pending',
      hubs: 'pending',
      multimodal: 'pending',
    });

    try {
      let resolvedOrigin = origin;
      let resolvedDestination = destination;

      if (!resolvedOrigin && originText.trim().length >= 2) {
        resolvedOrigin = await resolvePlaceByTextQuery(placesLib, originText.trim(), 'origin');
        if (resolvedOrigin) {
          setOrigin(resolvedOrigin);
          setOriginText(resolvedOrigin.name);
        }
      }

      if (!resolvedDestination && destinationText.trim().length >= 2) {
        resolvedDestination = await resolvePlaceByTextQuery(
          placesLib,
          destinationText.trim(),
          'destination'
        );
        if (resolvedDestination) {
          setDestination(resolvedDestination);
          setDestinationText(resolvedDestination.name);
        }
      }

      if (!resolvedOrigin || !resolvedDestination) {
        setValidationError(
          'No se pudo ubicar el origen o el destino. Selecciona una sugerencia de la lista o escribe ciudad y país.'
        );
        setSimulatorStep('form');
        setIsCalculating(false);
        return;
      }

      setProgress({
        places: 'done',
        road: 'active',
        hubs: 'active',
        multimodal: 'pending',
      });

      const computed = await calculateAllFreightAlternatives(
        resolvedOrigin,
        resolvedDestination,
        cargo,
        (stage) => {
          setProgress((prev) => {
            if (stage === 'road') {
              return { ...prev, road: 'done' };
            }
            if (stage === 'hubs') {
              return { ...prev, hubs: 'done', multimodal: 'active' };
            }
            if (stage === 'multimodal') {
              return { places: 'done', road: 'done', hubs: 'done', multimodal: 'done' };
            }
            return prev;
          });
        }
      );

      setAlternatives(computed);

      const filteredAfterCalc = applyIncotermFilterToAlternatives(computed, selectedIncoterm);
      const matching =
        focusMode !== 'all'
          ? filteredAfterCalc.find((a) => a.feasible && a.mode === focusMode)
          : undefined;
      const firstFeasible =
        matching || filteredAfterCalc.find((a) => a.feasible) || filteredAfterCalc[0];
      setSelectedRouteId(firstFeasible ? firstFeasible.id : null);
      setSimulatorStep('results');
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Error al calcular las rutas multimodales.'
      );
      setSimulatorStep('form');
    } finally {
      setIsCalculating(false);
    }
  }, [
    origin,
    destination,
    originText,
    destinationText,
    placesLib,
    cargo,
    focusMode,
    selectedIncoterm,
    setOrigin,
    setDestination,
    setAlternatives,
  ]);

  const handleFocusModeChange = (mode: TransportMode | 'all') => {
    setFocusMode(mode);
    if (mode !== 'all') {
      const match = incotermFilteredAlternatives.find((a) => a.mode === mode && a.feasible);
      if (match) {
        setSelectedRouteId(match.id);
        setHighlightedLegId(null);
      }
    }
  };

  const handleRoadLegHydrated = useCallback(
    (
      legId: string,
      update: { distanceKm: number; durationHours: number; pathCoordinates: LatLng[] }
    ) => {
      setAlternatives(
        alternatives.map((alt) => {
          const hasLeg = alt.legs.some((l) => l.id === legId);
          if (!hasLeg) return alt;
          const nextLegs = alt.legs.map((l) =>
            l.id === legId
              ? {
                  ...l,
                  distanceKm: update.distanceKm > 0 ? update.distanceKm : l.distanceKm,
                  durationHours: update.durationHours > 0 ? update.durationHours : l.durationHours,
                  pathCoordinates: update.pathCoordinates,
                  provenance: 'REAL_API' as const,
                }
              : l
          );
          const totalDistanceKm = Math.round(nextLegs.reduce((s, l) => s + l.distanceKm, 0) * 10) / 10;
          const totalDurationHours = Math.round(nextLegs.reduce((s, l) => s + l.durationHours, 0) * 10) / 10;
          return {
            ...alt,
            legs: nextLegs,
            totalDistanceKm,
            totalDurationHours,
          };
        })
      );
    },
    [alternatives, setAlternatives]
  );

  return (
    <>
      {activeTab === 'simulator' && !isAdmin && (
        <main className="flex-1 flex items-center justify-center bg-[#F4F6FA] p-6">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xs p-7 sm:p-10 text-center space-y-5">
            <div className="mx-auto w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
              <Wrench className="w-6 h-6" />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Simulador de Rutas · En desarrollo
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Este módulo se encuentra actualmente en desarrollo y solo está habilitado para
                administración docente. Puedes resolver tus casos, retos individuales o exámenes
                en vivo desde el módulo de <strong>Práctica</strong>.
              </p>
            </div>

            <div className="pt-1 flex flex-col sm:flex-row items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab('lab')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" />
                <span>Ir a Práctica</span>
              </button>
            </div>
          </div>
        </main>
      )}

      {activeTab === 'simulator' && isAdmin && simulatorStep === 'form' && (
        <RouteFormScreen
          origin={origin}
          destination={destination}
          originText={originText}
          destinationText={destinationText}
          onOriginTextChange={setOriginText}
          onDestinationTextChange={setDestinationText}
          onOriginChange={setOrigin}
          onDestinationChange={setDestination}
          cargo={cargo}
          onCargoChange={setCargo}
          focusMode={focusMode}
          onFocusModeChange={handleFocusModeChange}
          onCalculate={() => void handleCalculateRoutes()}
          validationError={validationError}
          hasExistingResults={alternatives.length > 0}
          onViewExistingResults={() => setSimulatorStep('results')}
          selectedIncoterm={selectedIncoterm}
          onSelectIncoterm={handleSelectSimulatorIncoterm}
          incotermEligibility={simulatorIncotermEligibility}
          incotermNotice={incotermNotice}
        />
      )}

      {activeTab === 'simulator' && isAdmin && simulatorStep === 'loading' && (
        <CalculationLoader
          originLabel={origin?.name || originText}
          destinationLabel={destination?.name || destinationText}
          cargo={cargo}
          progress={progress}
        />
      )}

      {activeTab === 'simulator' && isAdmin && simulatorStep === 'results' && (
        <main className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden overflow-y-auto relative">
          <div className="order-1 lg:order-2 relative w-full min-w-0 flex-none h-[440px] sm:h-[520px] lg:flex-1 lg:h-full">
            <FreightMap
              origin={origin}
              destination={destination}
              alternatives={incotermFilteredAlternatives}
              selectedRouteId={selectedRouteId}
              highlightedLegId={highlightedLegId}
              transferFocusNonce={transferFocusNonce}
              focusMode={focusMode}
              selectedIncoterm={selectedIncoterm}
              onSelectIncoterm={handleSelectSimulatorIncoterm}
              incotermEligibility={simulatorIncotermEligibility}
              incotermNotice={incotermNotice}
              onSelectRoute={(id) => {
                setSelectedRouteId(id);
                setHighlightedLegId(null);
                setComparatorOpen(true);
                setMapRouteSelectNonce((n) => n + 1);
              }}
              onHighlightLeg={setHighlightedLegId}
              onFocusModeChange={handleFocusModeChange}
              onEditRoute={() => setSimulatorStep('form')}
              onRoadLegHydrated={handleRoadLegHydrated}
            />

            {!comparatorOpen && (
              <button
                type="button"
                onClick={() => setComparatorOpen(true)}
                className="absolute bottom-4 right-4 lg:top-4 lg:bottom-auto z-20 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-semibold text-slate-800 hover:text-[#1A4CE0] cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
                Ver itinerario y rutas (
                {
                  incotermFilteredAlternatives.filter(
                    (a) => a.feasible && (focusMode === 'all' || a.mode === focusMode)
                  ).length
                }
                )
              </button>
            )}
          </div>

          {comparatorOpen && (
            <div className="order-2 lg:order-1 w-full lg:w-[420px] xl:w-[450px] lg:h-full shrink-0 border-t lg:border-t-0 lg:border-r border-slate-200/80 lg:overflow-hidden flex flex-col bg-white">
              <RouteComparator
                origin={origin}
                destination={destination}
                cargo={cargo}
                alternatives={incotermFilteredAlternatives}
                focusMode={focusMode}
                onFocusModeChange={handleFocusModeChange}
                selectedRouteId={selectedRouteId}
                highlightedLegId={highlightedLegId}
                mapRouteSelectNonce={mapRouteSelectNonce}
                onSelectRoute={setSelectedRouteId}
                onHighlightLeg={setHighlightedLegId}
                onSelectTransferStop={(routeId, legId) => {
                  setSelectedRouteId(routeId);
                  setHighlightedLegId(legId);
                  setTransferFocusNonce((n) => n + 1);
                }}
                selectedIncoterm={selectedIncoterm}
                onSelectIncoterm={handleSelectSimulatorIncoterm}
                incotermEligibility={simulatorIncotermEligibility}
                incotermNotice={incotermNotice}
                isCalculating={isCalculating}
                onCloseDrawer={() => setComparatorOpen(false)}
                onEditRoute={() => setSimulatorStep('form')}
                onOpenDossier={onOpenDossier}
              />
            </div>
          )}
        </main>
      )}

      {activeTab === 'lab' && currentUser && (
        <Ra2LabView
          currentUser={currentUser}
          pendingLiveJoin={pendingLiveJoin}
          onConsumePendingLiveJoin={onConsumePendingLiveJoin}
          pendingTeacherRoom={pendingTeacherRoom}
          onConsumePendingTeacherRoom={onConsumePendingTeacherRoom}
        />
      )}

      {activeTab === 'directory' && (
        <DirectoryView
          onSelectRouteFromStructure={(orig, dest) =>
            setPendingHubSelection({ origin: orig, destination: dest })
          }
        />
      )}

      {activeTab === 'corridors' && (
        <MajorCorridorsView
          onSimulateCorridor={(orig, dest) =>
            setPendingHubSelection({ origin: orig, destination: dest })
          }
        />
      )}

      {activeTab === 'admin' && currentUser && (
        <AdminDashboard currentUser={currentUser} onLaunchLiveRoom={onLaunchLiveRoom} />
      )}
    </>
  );
};

export default function App() {
  const [apiKey, setApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || ''
  );
  const [bootstrapping, setBootstrapping] = useState<boolean>(!apiKey);
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(false);

  const [currentUser, setCurrentUser] = useState<RouteGenUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);

  const [initialRoomParam] = useState<string>(() => {
    try {
      return (new URLSearchParams(window.location.search).get('room') || '')
        .trim()
        .toUpperCase();
    } catch {
      return '';
    }
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    initialRoomParam ? 'lab' : 'corridors'
  );
  const [origin, setOrigin] = useState<PlacePoint | null>(null);
  const [destination, setDestination] = useState<PlacePoint | null>(null);
  const [pendingHubSelection, setPendingHubSelection] = useState<{
    origin: PlacePoint;
    destination?: PlacePoint;
  } | null>(null);
  const [pendingLiveJoin, setPendingLiveJoin] = useState<{
    code: string;
    name: string;
  } | null>(null);
  const [pendingTeacherRoom, setPendingTeacherRoom] = useState<{
    code: string;
    hostSecret: string;
    room: LiveRoomSnapshot;
  } | null>(null);
  const [kahootOpen, setKahootOpen] = useState<boolean>(() => Boolean(initialRoomParam));
  const [kahootCode, setKahootCode] = useState<string>(() => initialRoomParam);
  const [kahootName, setKahootName] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [googleSigningIn, setGoogleSigningIn] = useState<boolean>(false);
  const [showRedirectFallback, setShowRedirectFallback] = useState<boolean>(false);
  const [alternatives, setAlternatives] = useState<RouteAlternative[]>([]);
  const [cargo, setCargo] = useState<CargoSpec>({
    routeName: 'Corredor Internacional',
    departureDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    cargoType: 'general',
    loadType: 'auto',
    weightKg: 14500,
    volumeM3: 32,
    avoidTolls: false,
    avoidHighways: false,
    allowFerries: true,
    truckProfile: true,
  });

  const [savedRoutesModalOpen, setSavedRoutesModalOpen] = useState<boolean>(false);
  const [dossierModalOpen, setDossierModalOpen] = useState<boolean>(false);
  const [activeDossierRoute, setActiveDossierRoute] = useState<RouteAlternative | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    let active = true;
    consumeGoogleRedirectResult()
      .then((user) => {
        if (!active || !user) return;
        setCurrentUser(user);
        if (initialRoomParam) {
          setPendingLiveJoin({
            code: initialRoomParam,
            name: user.displayName || 'Alumno',
          });
          setActiveTab('lab');
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoginError(
          err instanceof Error ? err.message : 'No se pudo completar el acceso con Google.'
        );
      });

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser) {
        const profile = await syncUserProfile(fbUser);
        if (!active) return;
        setCurrentUser(profile);
        if (initialRoomParam) {
          setPendingLiveJoin((prev) =>
            prev ?? {
              code: initialRoomParam,
              name: profile.displayName || 'Alumno',
            }
          );
          setActiveTab('lab');
        }
      }
      setAuthLoading(false);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [initialRoomParam]);

  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    if (apiKey) {
      setBootstrapping(false);
      return;
    }
    fetch('/api/maps/bootstrap')
      .then((res) => res.json())
      .then((data) => {
        if (data?.apiKey) {
          setApiKey(String(data.apiKey));
        }
      })
      .catch(() => {})
      .finally(() => setBootstrapping(false));
  }, [apiKey]);

  const handleGoogleLogin = async () => {
    if (googleSigningIn) return;
    setLoginError(null);
    setShowRedirectFallback(false);
    setGoogleSigningIn(true);
    try {
      const user = await loginWithGoogle();
      setCurrentUser(user);
      if (initialRoomParam) {
        setPendingLiveJoin({
          code: initialRoomParam,
          name: user.displayName || 'Alumno',
        });
        setActiveTab('lab');
      }
    } catch (err) {
      const code = err instanceof FirebaseAuthUiError ? err.code : '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        setShowRedirectFallback(true);
      }
      setLoginError(
        err instanceof Error ? err.message : 'Error al iniciar sesión con Google.'
      );
    } finally {
      setGoogleSigningIn(false);
    }
  };

  const handleGoogleRedirectFallback = async () => {
    setLoginError(null);
    setGoogleSigningIn(true);
    try {
      await loginWithGoogleRedirect();
    } catch (err) {
      setGoogleSigningIn(false);
      setLoginError(
        err instanceof Error ? err.message : 'No se pudo iniciar la redirección de Google.'
      );
    }
  };

  const handleGuestLogin = () => {
    setLoginError(null);
    const guest: RouteGenUser = {
      uid: `guest-${Date.now()}`,
      email: 'invitado@routgen.local',
      displayName: 'Invitado Temporal',
      company: 'Operador Logístico Temporal',
      role: 'forwarder',
    };
    setCurrentUser(guest);
  };

  const handleKahootGateJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = kahootCode.trim().toUpperCase();
    const cleanName = kahootName.trim();
    if (cleanCode.length < 4) {
      setLoginError('Introduce el código de sala que te ha dado el profesor.');
      return;
    }
    if (cleanName.length < 2) {
      setLoginError('Escribe tu nombre para aparecer en la clasificación de la clase.');
      return;
    }
    setLoginError(null);
    const guest: RouteGenUser = {
      uid: `guest-${Date.now()}`,
      email: 'clase@routgen.local',
      displayName: cleanName,
      company: `Sala ${cleanCode}`,
      role: 'forwarder',
    };
    setPendingLiveJoin({ code: cleanCode, name: cleanName });
    setActiveTab('lab');
    setCurrentUser(guest);
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch {}
    setPendingLiveJoin(null);
    setCurrentUser(null);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      user: currentUser,
      origin,
      destination,
      cargo,
      alternatives,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `routgen-expedicion-${cargo.departureDate || 'freight'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadSavedRoute = (loadedOrigin: PlacePoint, loadedDestination: PlacePoint, loadedCargo: CargoSpec) => {
    const isAdmin =
      currentUser?.role === 'admin' ||
      currentUser?.email?.toLowerCase() === 'manuelglz229@gmail.com';
    if (isAdmin) {
      setOrigin(loadedOrigin);
      setDestination(loadedDestination);
      if (loadedCargo) setCargo(loadedCargo);
    }
    setActiveTab('simulator');
  };

  const handleOpenDossier = (route: RouteAlternative) => {
    setActiveDossierRoute(route);
    setDossierModalOpen(true);
  };

  if (authLoading) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-[#F4F6FA] text-slate-700">
        <div className="flex items-center gap-3 text-sm font-semibold">
          <Loader2 className="w-6 h-6 text-[#1A4CE0] animate-spin" />
          <span>Verificando credenciales de RouteGen...</span>
        </div>
      </div>
    );
  }

  // Login Gate: Google Auth, Kahoot Room Code + Name, or Temporary Guest
  if (!currentUser) {
    return (
      <div
        className="min-h-screen w-full flex items-center justify-center bg-[#F4F6FA] p-4 text-slate-900"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(15, 23, 42, 0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(15, 23, 42, 0.03) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
        }}
      >
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-7 sm:p-8 max-w-md w-full space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#1A4CE0] text-white flex items-center justify-center shrink-0">
              <RouteIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900">RouteGen Freight</h1>
              <p className="text-xs text-slate-500">
                Inteligencia geoespacial y simulación de transporte
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-3">
            {kahootOpen ? (
              <form
                onSubmit={handleKahootGateJoin}
                className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Acceso a sala en vivo
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setKahootOpen(false);
                      setLoginError(null);
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Volver
                  </button>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Código de sala
                  </label>
                  <input
                    type="text"
                    value={kahootCode}
                    onChange={(e) => setKahootCode(e.target.value.toUpperCase())}
                    maxLength={8}
                    placeholder="EJ. K7M4P2"
                    className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-center text-sm font-bold font-mono tracking-[0.2em] uppercase text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nombre completo
                  </label>
                  <input
                    type="text"
                    value={kahootName}
                    onChange={(e) => setKahootName(e.target.value)}
                    maxLength={48}
                    placeholder="Ej. Carlos Pérez"
                    className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:border-[#1A4CE0]"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Entrar a la sala
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setKahootOpen(true);
                  setLoginError(null);
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <GraduationCap className="w-4 h-4" />
                <span>Entrar con código de clase</span>
              </button>
            )}

            <button
              type="button"
              disabled={googleSigningIn}
              onClick={() => void handleGoogleLogin()}
              className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-60 text-slate-800 text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:cursor-wait"
            >
              {googleSigningIn ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#1A4CE0]" />
              ) : (
                <svg className="w-4 h-4 fill-current text-slate-700" viewBox="0 0 24 24">
                  <path d="M12.24 10.28V14h5.45c-.24 1.46-1.65 4.28-5.45 4.28-3.28 0-5.96-2.72-5.96-6s2.68-6 5.96-6c1.87 0 3.12.79 3.84 1.47l2.64-2.54C17.15 3.99 14.88 3 12.24 3 7.02 3 2.78 7.24 2.78 12.46s4.24 9.46 9.46 9.46c5.46 0 9.08-3.84 9.08-9.24 0-.64-.07-1.12-.18-1.64h-8.9z" />
                </svg>
              )}
              <span>
                {googleSigningIn
                  ? 'Conectando con Google...'
                  : 'Continuar con Google'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleGuestLogin}
              className="w-full py-2.5 px-4 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200/80 text-slate-600 text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Users className="w-3.5 h-3.5 text-slate-500" />
              <span>Acceso libre temporal</span>
            </button>
          </div>

          {loginError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800 text-left space-y-2">
              <p>{loginError}</p>
              {showRedirectFallback && (
                <button
                  type="button"
                  onClick={() => void handleGoogleRedirectFallback()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <span>Reintentar con redirección de Google</span>
                </button>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-400 border-t border-slate-100 pt-4 text-center">
            Administración del sistema: <code className="font-mono text-slate-600">manuelglz229@gmail.com</code>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen lg:h-screen w-full flex flex-col bg-[#F4F6FA] text-slate-900 lg:overflow-hidden">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. Visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold"
            >
              maps developer site
            </a>{' '}
            for instructions.
          </span>
        </div>
      )}

      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-6 z-30">
        {/* Zone 1: Brand lockup + navigation drawer trigger */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menú de navegación"
            aria-expanded={sidebarOpen}
            className="w-9 h-9 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('corridors');
            }}
            className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-[#1A4CE0] text-white flex items-center justify-center shrink-0">
              <RouteIcon className="w-4 h-4" />
            </span>
            <span className="hidden sm:inline">RouteGen</span>
          </a>
        </div>

        {/* Zone 2: Primary Geospatial Navigation + Secondary Dev/Practice Links */}
        <nav
          aria-label="Navegación principal"
          className="flex items-center gap-4 sm:gap-6 h-full min-w-0"
        >
          {(
            [
              { id: 'corridors' as const, label: 'Rutas logísticas' },
              { id: 'directory' as const, label: 'Infraestructuras' },
            ]
          ).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`h-full inline-flex items-center px-0.5 sm:px-1 border-b-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#1A4CE0] text-[#1A4CE0]'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          <span className="hidden lg:block h-4 w-px bg-slate-200 shrink-0" aria-hidden="true" />

          <div className="hidden lg:flex items-center gap-4 h-full shrink-0">
            {(
              [
                { id: 'lab' as const, label: 'Práctica' },
                { id: 'simulator' as const, label: 'Simulador · Dev' },
                ...(currentUser.role === 'admin' ||
                currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com'
                  ? [{ id: 'admin' as const, label: 'Admin' }]
                  : []),
              ]
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`h-full inline-flex items-center px-0.5 border-b-2 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-slate-700 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-700'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Zone 3: Account & Primary Tools */}
        <div className="flex items-center gap-2 shrink-0">
          {(currentUser.role === 'admin' ||
            currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com') && (
            <>
              <button
                type="button"
                onClick={() => setSavedRoutesModalOpen(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                title="Ver rutas guardadas"
              >
                <Bookmark className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden lg:inline">Favoritas</span>
              </button>

              {alternatives.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exportar</span>
                </button>
              )}
            </>
          )}

          <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-slate-200">
            <div className="text-right hidden lg:block leading-tight">
              <div className="text-xs font-semibold text-slate-900">{currentUser.displayName}</div>
              <div className="text-[11px] text-slate-500">{currentUser.company}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              title="Cerrar sesión"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Collapsible Mobile/Utility Navigation Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Menú de navegación">
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] transition-opacity"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-white border-r border-slate-200 shadow-xl flex flex-col">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 whitespace-nowrap">
                <span className="w-7 h-7 rounded-lg bg-[#1A4CE0] text-white flex items-center justify-center">
                  <RouteIcon className="w-4 h-4" />
                </span>
                <span>RouteGen</span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Cerrar menú"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-5">
              <div className="space-y-1">
                <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
                  Módulos principales
                </div>
                {(
                  [
                    { id: 'corridors' as const, label: 'Rutas Logísticas', Icon: Compass },
                    { id: 'directory' as const, label: 'Infraestructuras Logísticas', Icon: Building2 },
                  ]
                ).map(({ id, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setActiveTab(id);
                        setSidebarOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#EFF4FF] text-[#1A4CE0] font-semibold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
                  Secundario y en desarrollo
                </div>
                {(
                  [
                    { id: 'lab' as const, label: 'Práctica (Casos)', Icon: GraduationCap },
                    {
                      id: 'simulator' as const,
                      label:
                        currentUser.role === 'admin' ||
                        currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com'
                          ? 'Simulador de Rutas'
                          : 'Simulador (En desarrollo)',
                      Icon: RouteIcon,
                    },
                    ...(currentUser.role === 'admin' ||
                    currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com'
                      ? [{ id: 'admin' as const, label: 'Panel Admin', Icon: Shield }]
                      : []),
                  ]
                ).map(({ id, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setActiveTab(id);
                        setSidebarOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#EFF4FF] text-[#1A4CE0] font-semibold'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>

              {(currentUser.role === 'admin' ||
                currentUser.email?.toLowerCase() === 'manuelglz229@gmail.com') && (
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <div className="px-3 py-1 text-[11px] font-medium text-slate-400">
                    Herramientas
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarOpen(false);
                      setSavedRoutesModalOpen(true);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Bookmark className="w-4 h-4 text-[#1A4CE0] shrink-0" />
                    <span>Rutas Favoritas</span>
                  </button>
                  <button
                    type="button"
                    disabled={alternatives.length === 0}
                    onClick={() => {
                      setSidebarOpen(false);
                      handleExportJson();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <Download className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Exportar JSON</span>
                  </button>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-[#F8FAFC] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 leading-tight">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {currentUser.displayName}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{currentUser.company}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(false);
                  void handleLogout();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Salir</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {bootstrapping ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
            <Loader2 className="w-5 h-5 text-[#1A4CE0] animate-spin" />
            <span>Inicializando Google Maps Platform...</span>
          </div>
        </div>
      ) : !apiKey ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md text-center space-y-2">
            <h2 className="text-base font-semibold text-slate-900">
              Clave de Google Maps Platform no detectada
            </h2>
            <p className="text-xs text-slate-600">
              Configura la clave de API desde el panel de Google Maps en AI Studio o define{' '}
              <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code> en el entorno del servidor.
            </p>
          </div>
        </div>
      ) : (
        <APIProvider apiKey={apiKey} libraries={['places', 'routes']} language="es" region="ES">
          <SimulatorWorkspace
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            alternatives={alternatives}
            setAlternatives={setAlternatives}
            origin={origin}
            setOrigin={setOrigin}
            destination={destination}
            setDestination={setDestination}
            cargo={cargo}
            setCargo={setCargo}
            pendingHubSelection={pendingHubSelection}
            setPendingHubSelection={setPendingHubSelection}
            onOpenDossier={handleOpenDossier}
            currentUser={currentUser}
            pendingLiveJoin={pendingLiveJoin}
            onConsumePendingLiveJoin={() => setPendingLiveJoin(null)}
            pendingTeacherRoom={pendingTeacherRoom}
            onConsumePendingTeacherRoom={() => setPendingTeacherRoom(null)}
            onLaunchLiveRoom={(payload) => {
              setPendingTeacherRoom(payload);
              setActiveTab('lab');
            }}
          />
        </APIProvider>
      )}

      <SavedRoutesModal
        open={savedRoutesModalOpen}
        onClose={() => setSavedRoutesModalOpen(false)}
        onLoadRoute={handleLoadSavedRoute}
      />
      <ForwarderDossierModal
        open={dossierModalOpen}
        onClose={() => setDossierModalOpen(false)}
        route={activeDossierRoute}
        origin={origin}
        destination={destination}
        cargo={cargo}
      />
    </div>
  );
}
