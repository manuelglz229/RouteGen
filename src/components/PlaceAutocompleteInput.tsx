import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import type { PlacePoint } from '../types/logistics';
import { resolveAddressText } from '../providers/mapsClient';

interface PlaceAutocompleteInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: PlacePoint | null;
  textValue: string;
  onTextChange: (text: string) => void;
  onSelect: (place: PlacePoint | null) => void;
  dotColor?: string;
}

interface UnifiedSuggestion {
  id: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  sdkSuggestion?: google.maps.places.AutocompleteSuggestion;
}

export async function resolvePlaceByTextQuery(
  placesLib: google.maps.PlacesLibrary | null,
  textQuery: string,
  hubKind: 'origin' | 'destination'
): Promise<PlacePoint | null> {
  if (placesLib) {
    try {
      const { places } = await placesLib.Place.searchByText({
        textQuery,
        fields: ['id', 'displayName', 'formattedAddress', 'location'],
        maxResultCount: 1,
        language: 'es',
      });

      const p = places?.[0];
      if (p && p.location) {
        return {
          id: p.id || `${hubKind}-${Date.now()}`,
          name: p.displayName || textQuery,
          formattedAddress: p.formattedAddress || textQuery,
          location: {
            lat: p.location.lat(),
            lng: p.location.lng(),
          },
          placeSource: 'GOOGLE_PLACES',
          hubKind,
        };
      }
    } catch (err) {
      const msg = String(err);
      if (
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('OVER_QUERY_LIMIT') ||
        msg.includes('429')
      ) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      // Fall through to server proxy fallback
    }
  }

  return resolveAddressText(textQuery, hubKind);
}

export const PlaceAutocompleteInput: React.FC<PlaceAutocompleteInputProps> = ({
  id,
  label,
  placeholder,
  value,
  textValue,
  onTextChange,
  onSelect,
  dotColor = '#1A4CE0',
}) => {
  const placesLib = useMapsLibrary('places');
  const [suggestions, setSuggestions] = useState<UnifiedSuggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const suppressNextFetchRef = useRef(false);

  // Sync when a PlacePoint is set externally (e.g. preset or auto-resolution)
  useEffect(() => {
    if (value) {
      suppressNextFetchRef.current = true;
      if (textValue !== value.name) {
        onTextChange(value.name);
      }
      setSuggestions([]);
      setIsOpen(false);
    }
  }, [value]);

  // Close dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (suppressNextFetchRef.current) {
      suppressNextFetchRef.current = false;
      return;
    }
    if (value && textValue === value.name) {
      return;
    }

    const trimmed = textValue.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      setSearchError(null);

      try {
        // Primary: Official Google Maps Places JS SDK AutocompleteSuggestion
        if (placesLib) {
          const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
          if (!sessionTokenRef.current) {
            sessionTokenRef.current = new AutocompleteSessionToken();
          }

          const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: trimmed,
            sessionToken: sessionTokenRef.current,
            language: 'es',
          });

          const mapped: UnifiedSuggestion[] = (res.suggestions || [])
            .filter((s) => Boolean(s.placePrediction))
            .map((s, idx) => ({
              id: s.placePrediction?.placeId || `sdk-${idx}`,
              mainText:
                s.placePrediction?.mainText?.text || s.placePrediction?.text.text || trimmed,
              secondaryText: s.placePrediction?.secondaryText?.text || '',
              fullText: s.placePrediction?.text.text || trimmed,
              sdkSuggestion: s,
            }));

          setSuggestions(mapped);
          setIsOpen(mapped.length > 0);
          setIsLoading(false);
          return;
        }
      } catch (err) {
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }

      // Fallback: Server-side Places API (New) Autocomplete proxy
      try {
        const resp = await fetch('/api/maps/places-autocomplete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: trimmed, languageCode: 'es' }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          if (resp.status === 429 || data?.error?.status === 'RESOURCE_EXHAUSTED') {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setSuggestions([]);
        } else {
          const list = Array.isArray(data?.suggestions) ? data.suggestions : [];
          const mapped: UnifiedSuggestion[] = list
            .filter((s: any) => Boolean(s?.placePrediction))
            .map((s: any, idx: number) => ({
              id: s.placePrediction?.placeId || `rest-${idx}`,
              mainText:
                s.placePrediction?.structuredFormat?.mainText?.text ||
                s.placePrediction?.text?.text ||
                trimmed,
              secondaryText:
                s.placePrediction?.structuredFormat?.secondaryText?.text || '',
              fullText: s.placePrediction?.text?.text || trimmed,
            }));
          setSuggestions(mapped);
          setIsOpen(mapped.length > 0);
        }
      } catch {
        setSearchError('No se pudieron cargar sugerencias.');
        setSuggestions([]);
      } finally {
        setIsLoading(false);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [placesLib, textValue, value]);

  const handleSelectSuggestion = useCallback(
    async (item: UnifiedSuggestion) => {
      try {
        setIsLoading(true);
        setSearchError(null);

        if (item.sdkSuggestion?.placePrediction) {
          const place = item.sdkSuggestion.placePrediction.toPlace();
          await place.fetchFields({
            fields: ['id', 'displayName', 'formattedAddress', 'location'],
          });

          if (place.location) {
            const selected: PlacePoint = {
              id: place.id || item.id,
              name: place.displayName || item.mainText,
              formattedAddress: place.formattedAddress || item.fullText,
              location: {
                lat: place.location.lat(),
                lng: place.location.lng(),
              },
              placeSource: 'GOOGLE_PLACES',
            };

            suppressNextFetchRef.current = true;
            onTextChange(selected.name);
            setSuggestions([]);
            setIsOpen(false);
            sessionTokenRef.current = null;
            onSelect(selected);
            return;
          }
        }

        // Resolve via server Places Text Search if SDK fetchFields wasn't used
        const resolved = await resolveAddressText(
          item.fullText,
          id.includes('origin') ? 'origin' : 'destination'
        );
        if (resolved) {
          suppressNextFetchRef.current = true;
          onTextChange(resolved.name);
          setSuggestions([]);
          setIsOpen(false);
          sessionTokenRef.current = null;
          onSelect(resolved);
        } else {
          setSearchError('Ubicación sin coordenadas válidas.');
        }
      } catch (err) {
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setSearchError('Error al obtener detalles del lugar.');
      } finally {
        setIsLoading(false);
      }
    },
    [id, onSelect, onTextChange]
  );

  const handleClear = () => {
    onTextChange('');
    setSuggestions([]);
    setIsOpen(false);
    sessionTokenRef.current = null;
    onSelect(null);
  };

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className="block text-xs font-medium text-slate-500 mb-1.5">
        {label}
      </label>
      <div className="relative flex items-center">
        <span
          aria-hidden="true"
          className="absolute left-3.5 w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
        />
        <input
          id={id}
          type="text"
          value={textValue}
          onChange={(e) => {
            onTextChange(e.target.value);
            if (value) {
              onSelect(null);
            }
          }}
          onFocus={() => {
            if (suggestions.length > 0) setIsOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isOpen && suggestions.length > 0) {
              e.preventDefault();
              void handleSelectSuggestion(suggestions[0]);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          className="w-full bg-[#F3F5F8] text-slate-900 placeholder:text-slate-400 text-sm font-medium rounded-xl pl-9 pr-9 py-2.5 border border-transparent focus:border-[#1A4CE0] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1A4CE0]/12 transition-all"
        />
        <div className="absolute right-3 flex items-center gap-1">
          {isLoading ? (
            <Loader2 className="w-4 h-4 text-[#1A4CE0] animate-spin" />
          ) : textValue ? (
            <button
              type="button"
              onClick={handleClear}
              aria-label={`Limpiar ${label}`}
              className="p-0.5 text-slate-400 hover:text-slate-700 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <Search className="w-4 h-4 text-slate-400 pointer-events-none" />
          )}
        </div>
      </div>

      {value ? (
        <p className="mt-1 text-[11px] text-slate-500 truncate pl-1">
          {value.formattedAddress}
        </p>
      ) : textValue.trim().length >= 2 ? (
        <p className="mt-1 text-[11px] text-[#1A4CE0] pl-1">
          Se geocodificará automáticamente al pulsar CALCULAR RUTAS
        </p>
      ) : null}

      {searchError && (
        <p className="mt-1 text-[11px] text-red-600 pl-1">{searchError}</p>
      )}

      {isOpen && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-40 left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-60 overflow-y-auto"
        >
          {suggestions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => void handleSelectSuggestion(s)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-[#F3F5F8] flex items-start gap-2.5 transition-colors border-b border-slate-100 last:border-b-0 cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-[#1A4CE0] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {s.mainText}
                  </div>
                  {s.secondaryText && (
                    <div className="text-xs text-slate-500 truncate">
                      {s.secondaryText}
                    </div>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
