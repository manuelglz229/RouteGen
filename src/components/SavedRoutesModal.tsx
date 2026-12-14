import React, { useEffect, useState } from 'react';
import { ArrowRight, Bookmark, Trash2, X } from 'lucide-react';
import { getSavedRoutes, removeSavedRoute, type SavedRouteItem } from '../utils/freightAuth';
import type { PlacePoint } from '../types/logistics';

interface SavedRoutesModalProps {
  open: boolean;
  onClose: () => void;
  onLoadRoute: (origin: PlacePoint, destination: PlacePoint, cargo: any) => void;
}

export const SavedRoutesModal: React.FC<SavedRoutesModalProps> = ({ open, onClose, onLoadRoute }) => {
  const [routes, setRoutes] = useState<SavedRouteItem[]>([]);

  useEffect(() => {
    if (!open) return;
    setRoutes(getSavedRoutes());
    const onChange = () => setRoutes(getSavedRoutes());
    window.addEventListener('routecore-saved-routes-changed', onChange);
    return () => window.removeEventListener('routecore-saved-routes-changed', onChange);
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 border-b border-slate-200/80 flex items-center justify-between bg-[#F8FAFC] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#1A4CE0] text-white flex items-center justify-center">
              <Bookmark className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Rutas favoritas y guardadas</h3>
              <p className="text-[11px] text-slate-500">
                Reutiliza tus itinerarios y configuraciones de transporte guardadas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-8 h-8 rounded-lg hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {routes.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Bookmark className="w-5 h-5" />
              </div>
              <p className="text-xs font-semibold text-slate-800">No tienes rutas guardadas todavía</p>
              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                En el comparador de rutas, pulsa el botón «Guardar ruta» para reutilizarlas en cualquier momento.
              </p>
            </div>
          ) : (
            routes.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-[#1A4CE0]/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">{item.title}</span>
                    <span className="text-[11px] font-medium text-[#1A4CE0] shrink-0">
                      · {item.mode}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-700 flex items-center gap-1 truncate">
                    <span>{item.originName}</span>
                    <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>{item.destinationName}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2 font-mono tabular-nums">
                    <span>{item.distanceKm.toLocaleString('es-ES')} km</span>
                    <span>·</span>
                    <span>{item.durationHours} h</span>
                    <span>·</span>
                    <span className="text-slate-900 font-semibold">
                      ~{item.estimatedCostEur.toLocaleString('es-ES')} €
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onLoadRoute(item.origin, item.destination, item.cargo);
                      onClose();
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Cargar en simulador
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSavedRoute(item.id)}
                    title="Eliminar ruta guardada"
                    aria-label="Eliminar ruta guardada"
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
