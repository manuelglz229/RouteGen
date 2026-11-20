import { useCallback, useEffect, useState } from 'react';

export type MapPresetId =
  | 'clean_light'
  | 'silver'
  | 'standard'
  | 'terrain'
  | 'hybrid'
  | 'dark';

export interface MapPresetDefinition {
  id: MapPresetId;
  label: string;
  shortLabel: string;
  description: string;
  mapTypeId: 'roadmap' | 'terrain' | 'hybrid';
  colorScheme: 'LIGHT' | 'DARK';
  useRaster: boolean;
  containerClass: string;
  swatchLand: string;
  swatchWater: string;
  swatchAccent: string;
}

export const MAP_PRESETS: MapPresetDefinition[] = [
  {
    id: 'clean_light',
    label: 'Claro Logístico',
    shortLabel: 'Claro',
    description: 'Tonos suaves sin verdes intensos para destacar las rutas',
    mapTypeId: 'roadmap',
    colorScheme: 'LIGHT',
    useRaster: true,
    containerClass: 'rc-map-clean-light',
    swatchLand: '#F4F5F7',
    swatchWater: '#DCE7F3',
    swatchAccent: '#1A4CE0',
  },
  {
    id: 'silver',
    label: 'Minimalista Plata',
    shortLabel: 'Plata',
    description: 'Escala neutra de máximo contraste para líneas multimodales',
    mapTypeId: 'roadmap',
    colorScheme: 'LIGHT',
    useRaster: true,
    containerClass: 'rc-map-silver',
    swatchLand: '#EFEFEF',
    swatchWater: '#D8DDE6',
    swatchAccent: '#EA580C',
  },
  {
    id: 'standard',
    label: 'Google Estándar',
    shortLabel: 'Estándar',
    description: 'Cartografía vial clásica a todo color',
    mapTypeId: 'roadmap',
    colorScheme: 'LIGHT',
    useRaster: true,
    containerClass: '',
    swatchLand: '#DCEFD7',
    swatchWater: '#A5C9F7',
    swatchAccent: '#0D9488',
  },
  {
    id: 'terrain',
    label: 'Relieve / Terreno',
    shortLabel: 'Relieve',
    description: 'Orografía, cordilleras y pasos de montaña',
    mapTypeId: 'terrain',
    colorScheme: 'LIGHT',
    useRaster: true,
    containerClass: 'rc-map-terrain-soft',
    swatchLand: '#E5EAD9',
    swatchWater: '#BDD5EC',
    swatchAccent: '#16A34A',
  },
  {
    id: 'hybrid',
    label: 'Satélite Híbrido',
    shortLabel: 'Satélite',
    description: 'Ortofoto real con puertos, esclusas, vías y etiquetas',
    mapTypeId: 'hybrid',
    colorScheme: 'LIGHT',
    useRaster: false,
    containerClass: '',
    swatchLand: '#3A4A3B',
    swatchWater: '#1B3654',
    swatchAccent: '#38BDF8',
  },
  {
    id: 'dark',
    label: 'Nocturno Oscuro',
    shortLabel: 'Oscuro',
    description: 'Base oscura de alto contraste para proyección en aula',
    mapTypeId: 'roadmap',
    colorScheme: 'DARK',
    useRaster: false,
    containerClass: '',
    swatchLand: '#212732',
    swatchWater: '#141B26',
    swatchAccent: '#60A5FA',
  },
];

const STORAGE_KEY = 'routecore_map_preset_v1';
const SYNC_EVENT = 'routecore-map-preset-changed';

export function getMapPresetDefinition(id: MapPresetId): MapPresetDefinition {
  return MAP_PRESETS.find((p) => p.id === id) || MAP_PRESETS[0];
}

export function loadStoredMapPreset(): MapPresetId {
  if (typeof window === 'undefined') return 'clean_light';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) as MapPresetId | null;
    if (raw && MAP_PRESETS.some((p) => p.id === raw)) {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'clean_light';
}

export function saveMapPreset(id: MapPresetId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
    window.dispatchEvent(new CustomEvent<MapPresetId>(SYNC_EVENT, { detail: id }));
  } catch {
    // Ignore storage access errors
  }
}

export function useMapAppearance() {
  const [presetId, setPresetIdState] = useState<MapPresetId>(() => loadStoredMapPreset());

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<MapPresetId>;
      if (custom.detail && MAP_PRESETS.some((p) => p.id === custom.detail)) {
        setPresetIdState(custom.detail);
      }
    };
    window.addEventListener(SYNC_EVENT, handler);
    return () => window.removeEventListener(SYNC_EVENT, handler);
  }, []);

  const setPresetId = useCallback((next: MapPresetId) => {
    setPresetIdState(next);
    saveMapPreset(next);
  }, []);

  const preset = getMapPresetDefinition(presetId);

  return {
    presetId,
    preset,
    setPresetId,
  };
}
