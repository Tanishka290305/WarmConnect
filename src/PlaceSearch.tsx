import {useEffect, useId, useRef, useState} from 'react';
import {LocateFixed, MapPin} from 'lucide-react';
import {message, type Location} from './api';
import {getPlace, readCurrentPosition, reversePlace, searchPlaces, type PlaceSuggestion} from './places';
import './place-search.css';

export default function PlaceSearch({label = 'Location', selected, initialQuery = '', onSelect}: {
  label?: string;
  selected?: string;
  initialQuery?: string;
  onSelect: (place: Location) => void;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>(null);
  const previousInitialQuery = useRef(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [editing, setEditing] = useState(false);
  const [focused, setFocused] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const open = editing || !selected;
  const term = query.trim();

  useEffect(() => {
    const previous = previousInitialQuery.current;
    previousInitialQuery.current = initialQuery;
    if (!selected && initialQuery !== previous && query === previous) {
      setQuery(initialQuery);
      setSuggestions([]);
      setStatus('');
      setError('');
    }
  }, [initialQuery, query, selected]);

  useEffect(() => {
    if (!open || selecting || term.length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus('Searching locations...');
      try {
        const results = await searchPlaces(term, controller.signal);
        if (controller.signal.aborted) return;
        setSuggestions(results);
        setStatus(results.length ? '' : 'No locations found. Try adding the city or state.');
      } catch (error) {
        if (!controller.signal.aborted) {
          setError(message(error));
          setStatus('');
        }
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, selecting, term]);

  useEffect(() => () => request.current?.abort(), []);

  async function select(load: (signal: AbortSignal) => Promise<Location>, loading: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSelecting(true);
    setStatus(loading);
    setError('');
    try {
      const place = await load(controller.signal);
      if (controller.signal.aborted) return;
      onSelect(place);
      setEditing(false);
      setFocused(false);
      setQuery('');
      setSuggestions([]);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (!controller.signal.aborted) {
        setStatus('');
        setSelecting(false);
      }
    }
  }

  function selectSuggestion(suggestion: PlaceSuggestion) {
    return select(signal => getPlace(suggestion.id, signal), 'Loading location...');
  }

  function useCurrentLocation() {
    void select(async signal => {
      const point = await readCurrentPosition(signal);
      signal.throwIfAborted();
      return reversePlace(point, signal);
    }, 'Finding your current location...');
  }

  function closeEditor() {
    request.current?.abort();
    setSelecting(false);
    setFocused(false);
    setEditing(false);
    setQuery('');
    setSuggestions([]);
    setError('');
    setStatus('');
  }

  return <div className="place-search" onBlur={event => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    if (selected && editing && !selecting) closeEditor();
    else setFocused(false);
  }}>
    <label htmlFor={open ? inputId : undefined}>{label}</label>
    {open ? <>
      <input id={inputId} ref={input} value={query} maxLength={150} autoComplete="off" onFocus={() => setFocused(true)}
        placeholder="Search an area, building or landmark" onChange={event => {
          const next = event.target.value;
          if (next.trim() !== term) {
            request.current?.abort();
            setSelecting(false);
            setSuggestions([]);
            setError('');
            setStatus('');
          }
          setQuery(next);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (suggestions[0] && !status) void selectSuggestion(suggestions[0]);
          }
          if (event.key === 'Escape' && selected) closeEditor();
        }}/>
      {(focused || suggestions.length > 0) && <ul className="place-suggestions" aria-label="Matching locations">
        {focused && <li><button type="button" disabled={selecting} onPointerDown={event => event.preventDefault()} onClick={useCurrentLocation}>
          <LocateFixed size={16} aria-hidden="true"/>Use my current location
        </button></li>}
        {suggestions.map(suggestion => <li key={suggestion.id}><button type="button"
          disabled={Boolean(status)} onPointerDown={event => event.preventDefault()} onClick={() => void selectSuggestion(suggestion)}>
          <MapPin size={16} aria-hidden="true"/>{suggestion.label}
        </button></li>)}
      </ul>}
      {status && <small role="status">{status}</small>}
      {error && <small role="alert">{error}</small>}
    </> : <div className="place-selected">
      <span><MapPin size={16} aria-hidden="true"/>{selected}</span>
      <button type="button" className="inline" onClick={() => {
        setEditing(true);
        window.requestAnimationFrame(() => input.current?.focus());
      }}>Change</button>
    </div>}
  </div>;
}
