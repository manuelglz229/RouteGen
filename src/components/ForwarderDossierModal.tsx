import React from 'react';
import { Award, Building2, CheckCircle2, Download, Printer, Route as RouteIcon, X } from 'lucide-react';
import type { PlacePoint, RouteAlternative } from '../types/logistics';
import { getForwarderProfile } from '../utils/freightAuth';

interface ForwarderDossierModalProps {
  open: boolean;
  onClose: () => void;
  route: RouteAlternative | null;
  origin: PlacePoint | null;
  destination: PlacePoint | null;
  cargo: any;
}

export const ForwarderDossierModal: React.FC<ForwarderDossierModalProps> = ({
  open,
  onClose,
  route,
  origin,
  destination,
  cargo,
}) => {
  const profile = getForwarderProfile();

  if (!open || !route) return null;

  const handlePrint = () => {
    window.print();
  };

  const bookingRef = `BK-${Math.floor(100000 + Math.random() * 900000)}`;
  const nowStr = new Date().toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl my-8 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header Actions (hidden during print) */}
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-[#F8FAFC] print:hidden shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-[#1A4CE0] text-white flex items-center justify-center">
              <Award className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Dossier de Expedición y Booking Confirmation</h3>
              <p className="text-[11px] text-slate-500">Documento oficial simulado de operador logístico (Freight Forwarder)</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A4CE0] hover:bg-[#153DB8] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir / Guardar PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="w-8 h-8 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Dossier Sheet */}
        <div className="p-6 sm:p-8 space-y-6 overflow-y-auto bg-white font-sans text-slate-900">
          {/* Header branding */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b-2 border-slate-900">
            <div>
              <div className="inline-flex items-center gap-2 text-base font-black text-slate-900 tracking-tight">
                <span className="w-8 h-8 rounded-xl bg-[#1A4CE0] text-white flex items-center justify-center">
                  <RouteIcon className="w-4 h-4" />
                </span>
                <span>{profile.company}</span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Operador Logístico Internacional & Global Freight Forwarding
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Operador a cargo: <strong className="text-slate-900">{profile.name}</strong> ({profile.role})
              </p>
            </div>

            <div className="text-left sm:text-right font-mono text-xs space-y-0.5 bg-[#F8FAFC] p-3 rounded-xl border border-slate-200/80">
              <div className="text-[10px] uppercase font-bold text-[#1A4CE0]">Referencia de Reserva</div>
              <div className="text-sm font-black text-slate-900">{bookingRef}</div>
              <div className="text-[11px] text-slate-500">Fecha emisión: {nowStr}</div>
            </div>
          </div>

          {/* Route Overview Box */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFC] space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Origen de Carga</div>
              <div className="text-sm font-bold text-slate-900">{origin?.name || 'Origen personalizado'}</div>
              <div className="text-xs text-slate-600">{origin?.formattedAddress}</div>
            </div>

            <div className="p-4 rounded-2xl border border-slate-200 bg-[#F8FAFC] space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Destino Final</div>
              <div className="text-sm font-bold text-slate-900">{destination?.name || 'Destino personalizado'}</div>
              <div className="text-xs text-slate-600">{destination?.formattedAddress}</div>
            </div>
          </div>

          {/* Shipment Specs & Cost Table */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Especificaciones de la Mercancía & Facturación</h4>
            <div className="border border-slate-200 rounded-2xl overflow-hidden text-xs">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100/80 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="p-3">Modo Seleccionado</th>
                    <th className="p-3">Tipo de Carga</th>
                    <th className="p-3">Peso / Volumen</th>
                    <th className="p-3">Distancia y Tránsito</th>
                    <th className="p-3 text-right">Coste Estimado (€)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  <tr>
                    <td className="p-3 font-bold text-[#1A4CE0]">{route.label}</td>
                    <td className="p-3 capitalize">{cargo.cargoType} · {cargo.loadType}</td>
                    <td className="p-3">{cargo.weightKg.toLocaleString('es-ES')} kg / {cargo.volumeM3} m³</td>
                    <td className="p-3">{route.totalDistanceKm.toLocaleString('es-ES')} km ({route.totalDurationHours} h)</td>
                    <td className="p-3 text-right font-black text-slate-900 text-sm">
                      ~{route.estimatedCostEur.toLocaleString('es-ES')} €
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Legs & Itinerary Breakdown */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Desglose de Itinerario y Tramos Multimodales</h4>
            <div className="space-y-2">
              {route.legs.map((leg, idx) => (
                <div key={leg.id || idx} className="p-3 rounded-xl border border-slate-200/90 bg-white flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-slate-900 text-white font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                      T{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{leg.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {leg.from.name} → {leg.to.name}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums font-mono text-[11px] text-slate-700">
                    <div>{leg.distanceKm.toLocaleString('es-ES')} km</div>
                    <div className="text-slate-500">{leg.durationHours} h · ~{leg.costEur} €</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Environmental & Disclaimer Footer */}
          <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200 text-xs space-y-2">
            <div className="flex items-center justify-between font-semibold text-slate-800">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Huella de Carbono Estimada (ESG):</span>
              </span>
              <span className="font-mono text-slate-900 tabular-nums">{route.co2Kg.toLocaleString('es-ES')} kg CO₂ ({route.co2GramsPerTonneKm} g/t·km)</span>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Este documento constituye un dossier de simulación logística de carácter docente y comercial operativo generado por {profile.company}. Los precios de flete y tiempos indicados son estimaciones paramétricas basadas en tarifas medias de mercado para prácticas de Freight Forwarding.
            </p>
          </div>

          {/* Signatures */}
          <div className="grid grid-cols-2 gap-8 pt-6 border-t border-slate-200 text-xs">
            <div className="space-y-8">
              <div className="text-slate-500 font-medium">Firma y Sello del Operador (Forwarder)</div>
              <div className="font-bold text-slate-900">{profile.name} — {profile.company}</div>
            </div>
            <div className="space-y-8">
              <div className="text-slate-500 font-medium">Firma y Conformidad del Cliente / Remitente</div>
              <div className="border-b border-slate-400 pb-1 w-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
