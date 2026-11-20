import type { CargoSpec, PlacePoint, RouteAlternative } from '../types/logistics';
import { attachGeopoliticalAlertsToAlternative } from '../utils/geopoliticalRisk';
import { attachTeuMetaToAlternative } from '../utils/teuMetadata';
import { calculateAirAlternatives } from './airProvider';
import { composeMultimodalAlternatives } from './multimodalProvider';
import { calculateRailAlternatives } from './railProvider';
import { calculateRoadAlternatives } from './roadProvider';
import { calculateSeaAlternatives } from './seaProvider';

/**
 * Modular Freight Provider Interface for plugging in external commercial APIs
 * (e.g., MarineTraffic/SeaRates for Sea, UIC/DB Cargo for Rail, WebCargo/IATA for Air).
 */
export interface FreightProviderAdapter {
  id: string;
  mode: 'road' | 'rail' | 'sea' | 'air';
  compute: (
    origin: PlacePoint,
    destination: PlacePoint,
    cargo: CargoSpec
  ) => Promise<RouteAlternative[]>;
}

const activeAdapters: Record<'road' | 'rail' | 'sea' | 'air', FreightProviderAdapter> = {
  road: {
    id: 'gmaps-road',
    mode: 'road',
    compute: calculateRoadAlternatives,
  },
  rail: {
    id: 'rail-modular-adapter',
    mode: 'rail',
    compute: calculateRailAlternatives,
  },
  sea: {
    id: 'sea-modular-adapter',
    mode: 'sea',
    compute: calculateSeaAlternatives,
  },
  air: {
    id: 'air-modular-adapter',
    mode: 'air',
    compute: calculateAirAlternatives,
  },
};

export function registerExternalProvider(adapter: FreightProviderAdapter): void {
  activeAdapters[adapter.mode] = adapter;
}

export async function calculateAllFreightAlternatives(
  origin: PlacePoint,
  destination: PlacePoint,
  cargo: CargoSpec,
  onStageProgress?: (stage: 'road' | 'hubs' | 'multimodal') => void
): Promise<RouteAlternative[]> {
  const roadPromise = activeAdapters.road.compute(origin, destination, cargo).then((res) => {
    onStageProgress?.('road');
    return res;
  });

  const hubsPromise = Promise.all([
    activeAdapters.rail.compute(origin, destination, cargo),
    activeAdapters.sea.compute(origin, destination, cargo),
    activeAdapters.air.compute(origin, destination, cargo),
  ]).then((res) => {
    onStageProgress?.('hubs');
    return res;
  });

  const [roadResults, [railResults, seaResults, airResults]] = await Promise.all([
    roadPromise,
    hubsPromise,
  ]);

  const multimodalResults = await composeMultimodalAlternatives(
    roadResults,
    railResults,
    seaResults,
    airResults,
    cargo
  );
  onStageProgress?.('multimodal');

  const combined = [
    ...roadResults,
    ...railResults,
    ...seaResults,
    ...airResults,
    ...multimodalResults,
  ];

  return combined.map((alt) =>
    attachTeuMetaToAlternative(attachGeopoliticalAlertsToAlternative(alt, origin, destination), cargo)
  );
}
