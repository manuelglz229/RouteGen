import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  ColorScheme,
  InfoWindow,
  Map as GoogleMap,
  RenderingType,
  useApiIsLoaded,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  LocateFixed,
  MousePointerClick,
  Plane,
  Scale,
  Ship,
  TrainFront,
  Truck,
  Warehouse,
  Waves,
} from 'lucide-react';
import {
  INCOTERM_BREAKDOWNS,
  LAB_MODE_META,
  RA2_HUBS,
  RA2_INCOTERMS,
  type LabMode,
  type Ra2EvaluationReport,
  type Ra2Hub,
  type Ra2IncotermCode,
  type Ra2Mission,
} from '../data/ra2Cases';
import { analyzeLabLegsIncoterm } from '../utils/incotermRouteOverlay';
import { useMapAppearance } from '../utils/mapStyleConfig';

interface EvaluatedIncotermRouteMapProps {
  report: Ra2EvaluationReport;
  mission: Ra2Mission;
  hubDictionary: Record<string, Ra2Hub>;
  chosenIncoterm: Ra2IncotermCode;
}

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

const MODE_SHORT_LABEL: Record<LabMode, string> = {
  road: 'Camión',
  rail: 'Tren',
  sea: 'Barco',
  fluvial: 'Río',
  air: 'Avión',
};

function getHubVisual(kind?: Ra2Hub['kind']) {
  switch (kind) {
    case 'airport':
      return { Icon: Plane, bg: '#7C3AED', label: 'Aeropuerto' };
    case 'port':
      return { Icon: Ship, bg: '#0284C7', label: 'Puerto marítimo' };
    case 'rail_terminal':
      return { Icon: TrainFront, bg: '#0D9488', label: 'Terminal ferroviaria' };
    case 'fluvial_port':
      return { Icon: Waves, bg: '#0EA5E9', label: 'Puerto fluvial' };
    case 'logistics_hub':
      return { Icon: Warehouse, bg: '#EA580C', label: 'Centro logístico' };
    default:
      return { Icon: Truck, bg: '#1A4CE0', label: 'Nodo logístico' };
  }
}

const EvaluatedPolylinesLayer: React.FC<{
  containerRef: React.RefObject<HTMLDivElement | null>;
  report: Ra2EvaluationReport;
  mission: Ra2Mission;
  hubDictionary: Record<string, Ra2Hub>;
  focusLocation?: { lat: number; lng: number } | null;
  fitNonce: number;
}> = ({ containerRef, report, mission, hubDictionary, focusLocation, fitNonce }) => {
  const map = useMap();
  const linesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!map || !containerRef.current || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => {
      google.maps.event.trigger(map, 'resize');
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, [map, containerRef]);

  useEffect(() => {
    if (!map) return;
    linesRef.current.forEach((p) => p.setMap(null));
    linesRef.current = [];

    const created: google.maps.Polyline[] = [];
    for (const leg of report.computedLegs) {
      const fromHub = leg.fromHub || hubDictionary[leg.fromHubId];
      const toHub = leg.toHub || hubDictionary[leg.toHubId];
      if (!fromHub || !toHub) continue;
      const path =
        leg.pathCoordinates && leg.pathCoordinates.length >= 2
          ? leg.pathCoordinates
          : [fromHub.location, toHub.location];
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
        strokeOpacity: dashIcon ? 0 : 0.96,
        strokeWeight: 4.5,
        icons: dashIcon ? [dashIcon] : undefined,
        zIndex: 18,
        clickable: false,
        map,
      });
      created.push(line);
    }

    linesRef.current = created;

    const bounds = new google.maps.LatLngBounds();
    let hasCoords = false;
    const orig =
      hubDictionary[mission.originHubId] || RA2_HUBS.find((h) => h.id === mission.originHubId);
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
      const f = l.fromHub || hubDictionary[l.fromHubId];
      const t = l.toHub || hubDictionary[l.toHubId];
      if (f) bounds.extend(f.location);
      if (t) bounds.extend(t.location);
    });
    if (hasCoords) {
      map.fitBounds(bounds, { top: 75, right: 48, bottom: 75, left: 48 });
    }

    return () => {
      created.forEach((p) => p.setMap(null));
    };
  }, [map, report.computedLegs, mission, hubDictionary, fitNonce]);

  useEffect(() => {
    if (!map || !focusLocation) return;
    map.panTo(focusLocation);
  }, [map, focusLocation]);

  return null;
};

export const EvaluatedIncotermRouteMap: React.FC<EvaluatedIncotermRouteMapProps> = ({
  report,
  mission,
  hubDictionary,
  chosenIncoterm,
}) => {
  const isApiLoaded = useApiIsLoaded();
  const { preset } = useMapAppearance();
  const containerRef = useRef<HTMLDivElement>(null);

  const [previewIncoterm, setPreviewIncoterm] = useState<Ra2IncotermCode>(chosenIncoterm);
  const [activeNodeIndex, setActiveNodeIndex] = useState<number | null>(null);
  const [focusLocation, setFocusLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [fitNonce, setFitNonce] = useState(0);

  useEffect(() => {
    setPreviewIncoterm(chosenIncoterm);
    setActiveNodeIndex(null);
  }, [chosenIncoterm, mission.id]);

  const origHub =
    hubDictionary[mission.originHubId] || RA2_HUBS.find((h) => h.id === mission.originHubId);
  const destHub =
    hubDictionary[mission.destinationHubId] ||
    RA2_HUBS.find((h) => h.id === mission.destinationHubId);

  const analysis = useMemo(() => {
    if (report.computedLegs.length === 0) return null;
    return analyzeLabLegsIncoterm(report.computedLegs, previewIncoterm, origHub, destHub);
  }, [report.computedLegs, previewIncoterm, origHub, destHub]);

  // Resolve exact hub object per nodeIndex so we know hub kind, coordinates, and mode transition
  const resolvedHubsPerNode = useMemo(() => {
    if (report.computedLegs.length === 0) return [];
    const list: Array<Ra2Hub | undefined> = [];
    const first = report.computedLegs[0];
    list.push(first.fromHub || hubDictionary[first.fromHubId] || origHub);
    for (let i = 0; i < report.computedLegs.length; i++) {
      const leg = report.computedLegs[i];
      const fallbackDest = i === report.computedLegs.length - 1 ? destHub : undefined;
      list.push(leg.toHub || hubDictionary[leg.toHubId] || fallbackDest);
    }
    return list;
  }, [report.computedLegs, hubDictionary, origHub, destHub]);

  // Auto-open the Risk transfer point once on load so the student immediately sees the handoff on the route
  useEffect(() => {
    if (!analysis || analysis.nodes.length === 0) return;
    setActiveNodeIndex(analysis.riskTransferNodeIndex);
  }, [previewIncoterm, mission.id, analysis?.riskTransferNodeIndex]);

  if (report.computedLegs.length === 0 || !analysis) {
    return (
      <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 text-xs text-slate-600">
        No conectaste tramos en el mapa en este intento, por lo que no se puede situar el punto
        de traspaso sobre el recorrido.
      </div>
    );
  }

  const activeNode =
    activeNodeIndex !== null
      ? analysis.nodes.find((n) => n.nodeIndex === activeNodeIndex) || null
      : null;
  const activeHub =
    activeNodeIndex !== null ? resolvedHubsPerNode[activeNodeIndex] : undefined;

  const jumpToNode = (nodeIdx: number) => {
    setActiveNodeIndex(nodeIdx);
    const hub = resolvedHubsPerNode[nodeIdx];
    const node = analysis.nodes[nodeIdx];
    const loc = hub?.location || node?.point.location;
    if (loc && (loc.lat !== 0 || loc.lng !== 0)) {
      setFocusLocation({ ...loc });
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] overflow-hidden">
      {/* Interactive Incoterm comparison bar */}
      <div className="p-3.5 bg-white border-b border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-[#1A4CE0] shrink-0" />
            <div>
              <h4 className="text-xs font-bold text-slate-900">
                Mapa interactivo del Incoterm sobre TU ruta
              </h4>
              <p className="text-[11px] text-slate-500">
                Pincha en cualquier puerto, aeropuerto o terminal del mapa para ver desde ahí quién
                asume riesgo y coste. Puedes probar otros Incoterms para comparar.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] shrink-0">
            <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] border border-[#1A4CE0]/25 text-[#1A4CE0] font-bold">
              Tu elección: {chosenIncoterm}
            </span>
            {mission.recommendedIncoterms.length > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                Recomendado: {mission.recommendedIncoterms.join(' / ')}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {RA2_INCOTERMS.map((inc) => {
            const isPreview = previewIncoterm === inc.code;
            const isChosen = chosenIncoterm === inc.code;
            const isRec = mission.recommendedIncoterms.includes(inc.code);
            return (
              <button
                key={inc.code}
                type="button"
                onClick={() => setPreviewIncoterm(inc.code)}
                title={
                  isChosen && isRec
                    ? `${inc.code} · Tu elección (Recomendado)`
                    : isChosen
                      ? `${inc.code} · Tu elección en este ejercicio`
                      : isRec
                        ? `${inc.code} · Incoterm recomendado para comparar`
                        : `Probar ${inc.code} en tu ruta`
                }
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  isPreview
                    ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white shadow-xs'
                    : isRec
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:border-emerald-400'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#1A4CE0]'
                }`}
              >
                <span>{inc.code}</span>
                {isChosen && !isPreview && (
                  <span className="text-[9px] font-sans font-semibold text-[#1A4CE0]">
                    (tuyo)
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {analysis.compatibilityWarning && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
            <span>{analysis.compatibilityWarning}</span>
          </div>
        )}
      </div>

      {/* Interactive Google Map showing route + Risk/Cost handoff pins */}
      <div ref={containerRef} className="relative w-full h-[340px] sm:h-[400px] bg-slate-100">
        {!isApiLoaded ? (
          <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
            Cargando mapa interactivo de tu ruta...
          </div>
        ) : (
          <GoogleMap
            key={`eval-incoterm-map-${preset.colorScheme}-${preset.useRaster ? 'raster' : 'vector'}`}
            mapId="DEMO_MAP_ID"
            defaultCenter={origHub?.location || { lat: 40.4, lng: -3.7 }}
            defaultZoom={4}
            gestureHandling="greedy"
            disableDefaultUI={true}
            mapTypeId={preset.mapTypeId}
            colorScheme={preset.colorScheme === 'DARK' ? ColorScheme.DARK : ColorScheme.LIGHT}
            renderingType={preset.useRaster ? RenderingType.RASTER : undefined}
            internalUsageAttributionIds={ATTRIBUTION_IDS}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          >
            <EvaluatedPolylinesLayer
              containerRef={containerRef}
              report={report}
              mission={mission}
              hubDictionary={hubDictionary}
              focusLocation={focusLocation}
              fitNonce={fitNonce}
            />

            {analysis.nodes.map((node) => {
              const hub = resolvedHubsPerNode[node.nodeIndex];
              const pos = hub?.location || node.point.location;
              if (!pos || (pos.lat === 0 && pos.lng === 0)) return null;
              const isOrigin = node.nodeIndex === 0;
              const isDest = node.nodeIndex === analysis.nodes.length - 1;
              const visual = getHubVisual(hub?.kind);
              const HubIcon = visual.Icon;

              return (
                <AdvancedMarker
                  key={`eval-node-${node.nodeIndex}-${hub?.id || node.point.id}`}
                  position={pos}
                  zIndex={node.badgeLabel ? 45 : activeNodeIndex === node.nodeIndex ? 50 : 28}
                  onClick={() => jumpToNode(node.nodeIndex)}
                >
                  <div className="flex flex-col items-center cursor-pointer group">
                    {node.badgeLabel && (
                      <div
                        className={`mb-1 px-2 py-0.5 rounded-md shadow-md text-[10px] font-bold whitespace-nowrap border ${
                          node.riskTransfersHere && node.costTransfersHere
                            ? 'bg-slate-900 text-white border-slate-900'
                            : node.riskTransfersHere
                              ? 'bg-amber-500 text-white border-amber-600'
                              : 'bg-emerald-600 text-white border-emerald-700'
                        }`}
                      >
                        {node.riskTransfersHere && node.costTransfersHere
                          ? `⚡💶 ${previewIncoterm}: ${node.badgeLabel}`
                          : node.riskTransfersHere
                            ? `⚡ ${previewIncoterm}: ${node.badgeLabel}`
                            : `💶 ${previewIncoterm}: ${node.badgeLabel}`}
                      </div>
                    )}

                    <div
                      className={`mb-1 px-2 py-0.5 rounded-lg shadow-sm text-[10px] font-semibold whitespace-nowrap max-w-[165px] truncate border ${
                        activeNodeIndex === node.nodeIndex
                          ? 'bg-[#1A4CE0] text-white border-[#1A4CE0]'
                          : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      {isOrigin ? 'Salida: ' : isDest ? 'Destino: ' : ''}
                      {hub?.city || node.point.name}
                    </div>

                    {isOrigin ? (
                      <span className="w-7 h-7 rounded-full bg-[#1A4CE0]/20 flex items-center justify-center">
                        <span className="w-4 h-4 rounded-full bg-[#1A4CE0] border-2 border-white shadow-md" />
                      </span>
                    ) : isDest ? (
                      <span className="w-7 h-7 rounded-full bg-slate-900/15 flex items-center justify-center">
                        <span className="w-4 h-4 rounded-sm bg-slate-900 border-2 border-white shadow-md" />
                      </span>
                    ) : (
                      <span
                        className="w-7 h-7 rounded-full border-2 border-white shadow-md flex items-center justify-center text-white"
                        style={{ backgroundColor: visual.bg }}
                      >
                        <HubIcon className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </div>
                </AdvancedMarker>
              );
            })}

            {activeNode && (activeHub?.location || activeNode.point.location) && (
              <InfoWindow
                position={activeHub?.location || activeNode.point.location}
                onCloseClick={() => setActiveNodeIndex(null)}
              >
                <div className="max-w-[275px] p-1 space-y-1.5 text-slate-900">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#1A4CE0]">
                    {activeNode.nodeIndex === 0
                      ? 'Origen de la operación'
                      : activeNode.nodeIndex === analysis.nodes.length - 1
                        ? 'Destino final'
                        : getHubVisual(activeHub?.kind).label}
                    {activeNode.nodeIndex > 0 &&
                      activeNode.nodeIndex < analysis.nodes.length - 1 &&
                      (() => {
                        const prevLeg = report.computedLegs[activeNode.nodeIndex - 1];
                        const nextLeg = report.computedLegs[activeNode.nodeIndex];
                        if (!prevLeg || !nextLeg) return '';
                        return ` · ${MODE_SHORT_LABEL[prevLeg.mode]} → ${MODE_SHORT_LABEL[nextLeg.mode]}`;
                      })()}
                  </div>

                  <div className="text-xs font-bold leading-snug">
                    {activeHub ? `${activeHub.name} (${activeHub.city})` : activeNode.point.name}
                  </div>

                  <div
                    className={`rounded-lg p-2 border space-y-1 ${
                      activeNode.riskTransfersHere && !activeNode.costTransfersHere
                        ? 'bg-amber-50 border-amber-200'
                        : activeNode.costTransfersHere && !activeNode.riskTransfersHere
                          ? 'bg-emerald-50 border-emerald-200'
                          : activeNode.badgeLabel
                            ? 'bg-[#EFF4FF] border-[#1A4CE0]/30'
                            : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-900">
                      Incoterm {previewIncoterm} en este punto
                    </div>
                    <div className="text-[11px] font-semibold text-slate-900 leading-snug">
                      {activeNode.headline}
                    </div>
                    <p className="text-[10px] text-slate-700 leading-snug">
                      {activeNode.explanation}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5 text-[10px] font-semibold">
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-800">
                        Coste aquí →{' '}
                        {activeNode.costAfter === 'seller' ? 'Vendedor' : 'Comprador'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-800">
                        Riesgo aquí →{' '}
                        {activeNode.riskAfter === 'seller' ? 'Vendedor' : 'Comprador'}
                      </span>
                    </div>
                  </div>
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        )}

        {/* Bottom-left quick jump pills + fit button */}
        <div className="absolute bottom-3 left-3 right-14 z-20 flex flex-wrap items-center gap-1.5 pointer-events-none">
          <div className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-sm flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => jumpToNode(analysis.riskTransferNodeIndex)}
              className="px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-semibold cursor-pointer transition-colors"
            >
              ⚡ Riesgo → Comprador: {analysis.riskTransferNodeName}
            </button>
            {analysis.hasCostRiskSplit && (
              <button
                type="button"
                onClick={() => jumpToNode(analysis.costTransferNodeIndex)}
                className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 font-semibold cursor-pointer transition-colors"
              >
                💶 Coste → Comprador: {analysis.costTransferNodeName}
              </button>
            )}
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-slate-500 pl-1">
              <MousePointerClick className="w-3 h-3" />
              <span>Pulsa cualquier puerto o nodo</span>
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setFocusLocation(null);
            setFitNonce((n) => n + 1);
          }}
          title="Encuadrar toda la ruta"
          aria-label="Encuadrar toda la ruta"
          className="absolute right-3 bottom-3 z-20 w-8 h-8 rounded-xl bg-white/95 border border-slate-200 shadow-sm flex items-center justify-center text-slate-700 hover:text-[#1A4CE0] cursor-pointer"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
      </div>

      {/* Concise explanation of previewed Incoterm */}
      <div className="px-3.5 py-2.5 bg-white border-t border-slate-200 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-slate-900">
            {previewIncoterm} ({INCOTERM_BREAKDOWNS[previewIncoterm].fullName}):
          </strong>{' '}
          {INCOTERM_BREAKDOWNS[previewIncoterm].keyNote}
        </div>
      </div>
    </div>
  );
};
