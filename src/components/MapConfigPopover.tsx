import React, { useEffect, useRef, useState } from 'react';
import { Check, Layers, X } from 'lucide-react';
import { MAP_PRESETS, type MapPresetId } from '../utils/mapStyleConfig';

interface MapConfigPopoverProps {
  presetId: MapPresetId;
  onSelectPreset: (id: MapPresetId) => void;
  buttonTitle?: string;
}

export const MapConfigPopover: React.FC<MapConfigPopoverProps> = ({
  presetId,
  onSelectPreset,
  buttonTitle = 'Configurar estilo y tipo de mapa',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={buttonTitle}
        aria-label={buttonTitle}
        aria-expanded={open}
        className={`w-10 h-10 rounded-2xl border shadow-sm flex items-center justify-center transition-colors cursor-pointer ${
          open
            ? 'bg-[#1A4CE0] border-[#1A4CE0] text-white'
            : 'bg-white border-slate-200/90 text-slate-700 hover:bg-[#F3F5F8] hover:text-[#1A4CE0]'
        }`}
      >
        <Layers className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Configuración del mapa"
          className="absolute right-12 top-1/2 -translate-y-1/2 w-[272px] sm:w-[296px] bg-white/98 backdrop-blur-md border border-slate-200/90 rounded-2xl shadow-xl p-3.5 z-40 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <div className="text-xs font-bold text-slate-900">Apariencia del mapa</div>
              <div className="text-[10px] text-slate-500">
                Elige contraste y capa cartográfica base
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar configuración del mapa"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {MAP_PRESETS.map((p) => {
              const active = presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectPreset(p.id);
                    setOpen(false);
                  }}
                  className={`text-left p-2 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                    active
                      ? 'border-[#1A4CE0] bg-[#F5F8FF] ring-2 ring-[#1A4CE0]/15'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div
                      className="w-8 h-5 rounded-md border border-black/10 overflow-hidden relative shrink-0"
                      style={{ backgroundColor: p.swatchLand }}
                    >
                      <span
                        className="absolute inset-y-0 right-0 w-3.5"
                        style={{ backgroundColor: p.swatchWater }}
                      />
                      <span
                        className="absolute left-1 top-2 right-1 h-0.5 rounded-full"
                        style={{ backgroundColor: p.swatchAccent }}
                      />
                    </div>
                    {active && <Check className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />}
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold text-slate-900 leading-tight">
                      {p.label}
                    </div>
                    <div className="text-[9.5px] text-slate-500 leading-tight mt-0.5 line-clamp-2">
                      {p.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
