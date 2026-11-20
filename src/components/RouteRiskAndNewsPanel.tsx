import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Info,
  Loader2,
  Newspaper,
  ShieldAlert,
} from 'lucide-react';
import type { LiveNewsCheckResult, RouteRiskAlert } from '../types/logistics';

export const RiskAlertBadges: React.FC<{ alerts?: RouteRiskAlert[]; compact?: boolean }> = ({
  alerts,
  compact = false,
}) => {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {alerts.slice(0, compact ? 2 : 4).map((alert) => {
        const isHigh = alert.severity === 'high';
        const isMedium = alert.severity === 'medium';
        const styleClass = isHigh
          ? 'bg-rose-50 text-rose-800 border-rose-200'
          : isMedium
          ? 'bg-amber-50 text-amber-800 border-amber-200'
          : 'bg-sky-50 text-sky-800 border-sky-200';
        const Icon = isHigh ? ShieldAlert : isMedium ? AlertTriangle : Info;

        return (
          <span
            key={alert.id}
            title={alert.description}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold leading-tight ${styleClass}`}
          >
            <Icon className="w-3 h-3 shrink-0" />
            <span className="truncate max-w-[230px]">{alert.title}</span>
          </span>
        );
      })}
    </div>
  );
};

export const RiskAlertList: React.FC<{ alerts?: RouteRiskAlert[] }> = ({ alerts }) => {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div className="space-y-2">
      {alerts.map((alert) => {
        const isHigh = alert.severity === 'high';
        const isMedium = alert.severity === 'medium';
        const boxClass = isHigh
          ? 'bg-rose-50/90 border-rose-200 text-rose-950'
          : isMedium
          ? 'bg-amber-50/90 border-amber-200 text-amber-950'
          : 'bg-sky-50/90 border-sky-200 text-sky-950';
        const iconClass = isHigh
          ? 'text-rose-600'
          : isMedium
          ? 'text-amber-600'
          : 'text-sky-600';
        const Icon = isHigh ? ShieldAlert : isMedium ? AlertTriangle : Info;

        return (
          <div key={alert.id} className={`rounded-2xl border p-3 flex items-start gap-2.5 ${boxClass}`}>
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconClass}`} />
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-bold leading-snug">{alert.title}</div>
              <p className="text-[11px] opacity-90 leading-relaxed">{alert.description}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface LiveNewsCheckCardProps {
  originLabel: string;
  destinationLabel: string;
  mode?: string;
  waypoints?: string[];
  resetKey: string;
  compact?: boolean;
}

const STATUS_BADGE: Record<
  LiveNewsCheckResult['status'],
  { label: string; badgeClass: string; borderClass: string }
> = {
  NORMAL: {
    label: 'Operación normal',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    borderClass: 'border-emerald-200 bg-emerald-50/40',
  },
  PRECAUCION: {
    label: 'Precaución',
    badgeClass: 'bg-amber-100 text-amber-800',
    borderClass: 'border-amber-200 bg-amber-50/40',
  },
  RESTRINGIDA: {
    label: 'Ruta restringida',
    badgeClass: 'bg-orange-100 text-orange-900',
    borderClass: 'border-orange-200 bg-orange-50/50',
  },
  CERRADA: {
    label: 'Cerrada / Sancionada',
    badgeClass: 'bg-rose-100 text-rose-800',
    borderClass: 'border-rose-200 bg-rose-50/50',
  },
};

export const LiveNewsCheckCard: React.FC<LiveNewsCheckCardProps> = ({
  originLabel,
  destinationLabel,
  mode = 'multimodal',
  waypoints = [],
  resetKey,
  compact = false,
}) => {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LiveNewsCheckResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setResult(null);
    setErrorMsg(null);
    setLoading(false);
  }, [resetKey]);

  const handleCheck = async () => {
    if (!originLabel || !destinationLabel || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/route-news-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originLabel,
          destinationLabel,
          mode,
          waypoints,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error?.message || 'No se pudo consultar el estado actual del corredor.'
        );
      }
      setResult(data as LiveNewsCheckResult);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error al verificar noticias recientes de la ruta.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (!result && !errorMsg) {
    return (
      <button
        type="button"
        onClick={() => void handleCheck()}
        disabled={loading}
        className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-[#EFF4FF] hover:border-[#1A4CE0]/40 text-slate-800 hover:text-[#1A4CE0] font-semibold transition-all cursor-pointer disabled:opacity-60 ${
          compact ? 'px-3 py-1.5 text-[11px]' : 'px-3.5 py-2.5 text-xs'
        }`}
      >
        {loading ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1A4CE0]" />
            <span>Buscando noticias, sanciones y estado del corredor...</span>
          </>
        ) : (
          <>
            <Newspaper className="w-3.5 h-3.5 text-[#1A4CE0]" />
            <span>Verificar noticias y estado actual (IA)</span>
          </>
        )}
      </button>
    );
  }

  if (errorMsg) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
        <div className="flex items-start gap-2 text-[11px] text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <span>{errorMsg}</span>
        </div>
        <button
          type="button"
          onClick={() => void handleCheck()}
          className="text-[11px] font-semibold text-[#1A4CE0] hover:underline cursor-pointer"
        >
          Reintentar comprobación
        </button>
      </div>
    );
  }

  if (!result) return null;

  const badge = STATUS_BADGE[result.status] || STATUS_BADGE.PRECAUCION;

  return (
    <div className={`rounded-2xl border p-3.5 space-y-2.5 ${badge.borderClass}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
          <Newspaper className="w-3.5 h-3.5 text-[#1A4CE0]" />
          <span>Verificación actual del corredor</span>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.badgeClass}`}
        >
          {result.status === 'NORMAL' && <CheckCircle2 className="w-3 h-3" />}
          {badge.label}
        </span>
      </div>

      <div className="space-y-1">
        <div className="text-xs font-bold text-slate-900 leading-snug">{result.headline}</div>
        <p className="text-[11px] text-slate-700 leading-relaxed">{result.summary}</p>
      </div>

      {result.bullets && result.bullets.length > 0 && (
        <ul className="space-y-1 text-[11px] text-slate-700 list-disc pl-4">
          {result.bullets.map((b, i) => (
            <li key={i} className="leading-snug">
              {b}
            </li>
          ))}
        </ul>
      )}

      {result.sources && result.sources.length > 0 && (
        <div className="pt-2 border-t border-slate-200/70 space-y-1">
          <span className="block text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
            Fuentes consultadas
          </span>
          <div className="flex flex-wrap gap-1.5">
            {result.sources.map((src, idx) => (
              <a
                key={idx}
                href={src.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-medium text-[#1A4CE0] hover:border-[#1A4CE0]/50 max-w-[210px]"
              >
                <span className="truncate">{src.title}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
