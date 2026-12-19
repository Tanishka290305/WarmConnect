import {useEffect, useId, useRef, useState} from 'react';
import {MapPin} from 'lucide-react';
import {message, type Location} from './api';
import {getPlace, searchPlaces, type PlaceSuggestion} from './places';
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
    if (!open || term.length < 3) return;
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
  }, [open, term]);

  useEffect(() => () => request.current?.abort(), []);

  async function select(suggestion: PlaceSuggestion) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus('Loading location...');
    setError('');
    try {
      const place = await getPlace(suggestion.id, controller.signal);
      if (controller.signal.aborted) return;
      onSelect(place);
      setEditing(false);
      setQuery('');
      setSuggestions([]);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (!controller.signal.aborted) setStatus('');
    }
  }

  return <div className="place-search">
    <label htmlFor={open ? inputId : undefined}>{label}</label>
    {open ? <>
      <input id={inputId} ref={input} value={query} maxLength={150} autoComplete="off"
        placeholder="Search an area, building or landmark" onChange={event => {
          const next = event.target.value;
          if (next.trim() !== term) {
            request.current?.abort();
            setSuggestions([]);
            setError('');
            setStatus('');
          }
          setQuery(next);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (suggestions[0] && !status) void select(suggestions[0]);
          }
        }}/>
      {suggestions.length > 0 && <ul className="place-suggestions" aria-label="Matching locations">
        {suggestions.map(suggestion => <li key={suggestion.id}><button type="button"
          disabled={Boolean(status)} onClick={() => void select(suggestion)}>
          <MapPin size={16} aria-hidden="true"/>{suggestion.label}
        </button></li>)}
      </ul>}
      {suggestions.length > 0 && <small><a className="inline" href="https://docs.aws.amazon.com/location/latest/developerguide/data-attribution.html"
        target="_blank" rel="noreferrer">Location data sources</a></small>}
      {status && <small role="status">{status}</small>}
      {error && <small role="alert">{error}</small>}
      {selected && <button type="button" className="inline" onClick={() => {
        request.current?.abort();
        setEditing(false);
        setQuery('');
        setSuggestions([]);
        setError('');
        setStatus('');
      }}>Keep selected location</button>}
    </> : <div className="place-selected">
      <span><MapPin size={16} aria-hidden="true"/>{selected}</span>
      <button type="button" className="inline" onClick={() => {
        setEditing(true);
        window.requestAnimationFrame(() => input.current?.focus());
      }}>Change</button>
    </div>}
  </div>;
}
