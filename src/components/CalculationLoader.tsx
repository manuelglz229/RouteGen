import React from 'react';
import { Check, Loader2, MapPin, Route as RouteIcon } from 'lucide-react';
import type { CargoSpec } from '../types/logistics';

export type LoaderStageStatus = 'pending' | 'active' | 'done';

export interface CalculationProgressState {
  places: LoaderStageStatus;
  road: LoaderStageStatus;
  hubs: LoaderStageStatus;
  multimodal: LoaderStageStatus;
}

interface CalculationLoaderProps {
  originLabel: string;
  destinationLabel: string;
  cargo: CargoSpec;
  progress: CalculationProgressState;
}

export const CalculationLoader: React.FC<CalculationLoaderProps> = ({
  originLabel,
  destinationLabel,
  cargo,
  progress,
}) => {
  const steps: Array<{
    key: keyof CalculationProgressState;
    title: string;
    detail: string;
  }> = [
    {
      key: 'places',
      title: 'Ubicando puntos de salida y llegada',
      detail: 'Geocodificación internacional',
    },
    {
      key: 'road',
      title: 'Calculando rutas por carretera y tiempos HGV',
      detail: 'Conducción de camión y descansos Reg. CE 561/2006',
    },
    {
      key: 'hubs',
      title: 'Localizando puertos, terminales ferroviarias y aeropuertos',
      detail: 'Corredores marítimos, ferroviarios y red aérea',
    },
    {
      key: 'multimodal',
      title: 'Consolidando alternativas, tiempos y emisiones CO₂',
      detail: 'Cadenas multimodales y comparativa',
    },
  ];

  return (
    <main className="flex-1 bg-[#F4F6FA] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200/80 rounded-3xl shadow-sm p-7 sm:p-8 space-y-6">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-[#EFF4FF] text-[#1A4CE0] flex items-center justify-center shrink-0 relative">
            <RouteIcon className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Calculando rutas e itinerarios reales
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 truncate max-w-[180px]">
                <MapPin className="w-3.5 h-3.5 text-[#1A4CE0] shrink-0" />
                {originLabel || 'Origen'}
              </span>
              <span aria-hidden="true">→</span>
              <span className="font-medium text-slate-700 truncate max-w-[180px]">
                {destinationLabel || 'Destino'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {cargo.weightKg.toLocaleString('es-ES')} kg
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          {steps.map((step) => {
            const status = progress[step.key];
            return (
              <div
                key={step.key}
                className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-colors ${
                  status === 'active'
                    ? 'bg-[#F8FAFF] border-[#1A4CE0]/30'
                    : status === 'done'
                      ? 'bg-[#F8FAFC] border-slate-200/80'
                      : 'bg-white border-slate-100 opacity-60'
                }`}
              >
                <div className="pt-0.5 shrink-0">
                  {status === 'done' ? (
                    <span className="w-5 h-5 rounded-full bg-[#1A4CE0] text-white flex items-center justify-center">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  ) : status === 'active' ? (
                    <Loader2 className="w-5 h-5 text-[#1A4CE0] animate-spin" />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#F3F5F8] border border-slate-300 block" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">{step.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{step.detail}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
};
