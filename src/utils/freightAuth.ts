export interface ForwarderProfile {
  name: string;
  company: string;
  role: 'Forwarder / Operador Logístico' | 'Director de Tráfico' | 'Estudiante / Alumno' | 'Gestor de Flota';
  email?: string;
}

export interface SavedRouteItem {
  id: string;
  title: string;
  createdAt: string;
  originName: string;
  destinationName: string;
  mode: string;
  distanceKm: number;
  durationHours: number;
  estimatedCostEur: number;
  cargoSummary: string;
  origin: any;
  destination: any;
  cargo: any;
}

const PROFILE_KEY = 'routecore_forwarder_profile_v1';
const SAVED_ROUTES_KEY = 'routecore_saved_routes_v1';

export function getForwarderProfile(): ForwarderProfile {
  if (typeof window === 'undefined') {
    return { name: 'Alumno / Forwarder', company: 'Iberia Freight Logistics S.L.', role: 'Forwarder / Operador Logístico' };
  }
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return { name: 'Manuel González', company: 'TransGlobal Freight Forwarders', role: 'Forwarder / Operador Logístico' };
}

export function saveForwarderProfile(profile: ForwarderProfile): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    window.dispatchEvent(new CustomEvent('routecore-profile-changed', { detail: profile }));
  } catch {}
}

export function getSavedRoutes(): SavedRouteItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SAVED_ROUTES_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return [];
}

export function saveRouteFavorite(item: Omit<SavedRouteItem, 'id' | 'createdAt'>): SavedRouteItem {
  const current = getSavedRoutes();
  const newItem: SavedRouteItem = {
    ...item,
    id: `fav-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [newItem, ...current].slice(0, 30);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('routecore-saved-routes-changed'));
    } catch {}
  }
  return newItem;
}

export function removeSavedRoute(id: string): void {
  const current = getSavedRoutes();
  const updated = current.filter((r) => r.id !== id);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('routecore-saved-routes-changed'));
    } catch {}
  }
}
