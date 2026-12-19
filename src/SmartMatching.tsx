import { useEffect, useRef, useState } from 'react';

import { MapPin } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Progress } from './shared';
import { useRemote, useAction, Status } from './live';

import type { Item, Need, Location } from './api';
import './smart-matching.css';

type Donor = {
  id: string;
  name: string;
  location: Location;
  available: number;
  donorName?: string;
  distance: number | null;
  score: number | null;
  reason: string;
};
const loc = (l: Location) => [l.area, l.city].filter(Boolean).join(', ');
function Loading({ loading, error }: { loading?: boolean; error?: string }) {
  return loading ? (
    <div className="sm-loading" role="status">
      Loading community records…
    </div>
  ) : (
    <Status error={error} />
  );
}
export default function SmartMatching({ need }: { need: Need }) {
  const lines = need.items;
  const [id, setId] = useState(lines.find((i) => i.outstanding)?.id || lines[0].id);
  const item = lines.find((i) => i.id === id)!;
  return (
    <>
      {lines.length > 1 && (
        <label>
          Requested item{' '}
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {lines.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Matcher key={id} need={need} item={item} />
    </>
  );
}
function Matcher({ need, item }: { need: Need; item: Item }) {
  const [mode, setMode] = useState('ai'),
    [radius, setRadius] = useState('5'),
    [q, setQ] = useState(''),
    [availability, setAvailability] = useState(''),
    [page, setPage] = useState(1),
    [category, setCategory] = useState(item.category);
  const [success, setSuccess] = useState('');
  const path = '/smart-matching/' + item.id;
  const query = new URLSearchParams({ mode, radius, q, availability, page: String(page) });
  const result = useRemote<{ offers: Donor[]; more: boolean }>(
    item.outstanding && category === item.category ? path + '?' + query : null,
  );
  return (
    <>
      <div className="sm-tools">
        <div className="sm-switch">
          {['ai', 'manual'].map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setPage(1);
              }}
            >
              {m === 'ai' ? 'AI recommendations' : 'Manual matching'}
            </button>
          ))}
        </div>
        <input
          aria-label="Search donor locations or items"
          placeholder="Search locality or offer"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <select aria-label="Donation category" value={category} onChange={(e) => setCategory(e.target.value)}>
          {[
            ...new Set([
              item.category,
              'Blankets',
              'Food',
              'Clothes',
              'Shelter',
              'Medical assistance',
              'Animal assistance',
              'Animal bedding',
              'Volunteering',
            ]),
          ].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select
          aria-label="Maximum distance"
          value={radius}
          onChange={(e) => {
            setRadius(e.target.value);
            setPage(1);
          }}
        >
          {['1', '5', '10', '25', 'all'].map((r) => (
            <option key={r} value={r}>
              {r === 'all' ? 'Any distance' : 'Within ' + r + ' km'}
            </option>
          ))}
        </select>
        <select
          aria-label="Availability"
          value={availability}
          onChange={(e) => {
            setAvailability(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All available</option>
          <option value="collected">Collected stock</option>
        </select>
      </div>
      {success && (
        <p role="status" className="notice">
          {success}
        </p>
      )}
      <Loading {...result} />
      <Selection
        key={query.toString() + category + item.outstanding + JSON.stringify(result.data)}
        need={need}
        item={item}
        offers={result.data?.offers || []}
        mode={mode}
        ready={!result.error && !result.loading}
        onSuccess={setSuccess}
      />
      {(page > 1 || result.data?.more) && (
        <div className="sm-tools">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>Page {page}</span>
          <button disabled={!result.data?.more} onClick={() => setPage(page + 1)}>
            Next offers
          </button>
        </div>
      )}
    </>
  );
}
function Selection({
  need,
  item,
  offers,
  mode,
  ready,
  onSuccess,
}: {
  need: Need;
  item: Item;
  offers: Donor[];
  mode: string;
  ready: boolean;
  onSuccess: (s: string) => void;
}) {
  const action = useAction(),
    [active, highlight] = useState('');
  const [amount, setAmount] = useState<Record<string, number>>(() => {
    let left = item.outstanding;
    return Object.fromEntries(
      offers.map((o) => {
        const v = mode === 'ai' ? Math.min(left, o.available) : 0;
        left -= v;
        return [o.id, v];
      }),
    );
  });
  const selected = offers.filter((o) => amount[o.id] > 0),
    total = selected.reduce((n, o) => n + amount[o.id], 0);
  function adjust(o: Donor, n: number) {
    setAmount({
      ...amount,
      [o.id]: Math.max(0, Math.min(n, o.available, item.outstanding - total + amount[o.id])),
    });
  }
  async function confirm() {
    const response = await action.run('/smart-matching/' + item.id, 'POST', {
      mode,
      offers: selected.map((o) => ({ id: o.id, quantity: amount[o.id] })),
    });
    if (response) onSuccess(total + ' items reserved for delivery.');
  }
  return (
    <div className="sm-work">
      <MatchMap need={need} offers={offers} active={active} highlight={highlight} />
      <div className="sm-panel">
        <h2>Find donors for this request</h2>
        <div className="sm-summary">
          <MapPin />
          <div>
            <h3>
              {item.outstanding} {item.name} needed
            </h3>
            {loc(need.location)}
          </div>
        </div>
        <p>{need.description}</p>
        <small>
          {item.total} requested · {item.delivered} delivered · {need.priority} priority ·{' '}
          {item.status.replaceAll('_', ' ')}
        </small>
        <h3>{mode === 'ai' ? 'Nearby donor matches' : 'Available donations'}</h3>
        <p>
          {mode === 'ai'
            ? 'Ranked by suitability, distance and available quantity.'
            : 'Check the item and specifications before reserving.'}
        </p>
        {ready && !offers.length && (
          <p className="notice">
            {item.outstanding
              ? 'No eligible donations on this page.'
              : 'All requested items have been assigned.'}
          </p>
        )}
        {offers.map((o) => (
          <div className={'sm-donor ' + (active === o.id ? 'active' : '')} key={o.id}>
            <input
              type="checkbox"
              aria-label={'Select ' + o.name}
              checked={!!amount[o.id]}
              onChange={(e) => adjust(o, e.target.checked ? o.available : 0)}
            />
            <button className="sm-info" onClick={() => highlight(o.id)}>
              <strong>
                {o.donorName || 'Donor'} · {o.name}
              </strong>
              <small>
                {[o.location.address, loc(o.location)].filter(Boolean).join(', ')} · {o.available} available ·{' '}
                {o.distance === null ? 'Location unavailable' : o.distance + ' km away'}
              </small>
              {o.score !== null && <b>AI match {o.score}%</b>}
              <small>{o.reason}</small>
            </button>
            <div className="sm-step">
              <button
                disabled={!amount[o.id]}
                aria-label="Decrease quantity"
                onClick={() => adjust(o, amount[o.id] - 1)}
              >
                −
              </button>
              {amount[o.id]}
              <button
                aria-label="Increase quantity"
                disabled={amount[o.id] >= o.available || total === item.outstanding}
                onClick={() => adjust(o, amount[o.id] + 1)}
              >
                +
              </button>
            </div>
          </div>
        ))}
        <h3>
          {total} of {item.outstanding} matched
        </h3>
        <small>
          {selected.length} offers ·{' '}
          {total === item.outstanding ? 'No shortage' : item.outstanding - total + ' still needed'}
        </small>
        <Progress done={total} total={item.outstanding || 1} />
        <Status error={action.error} />
        <button className="btn" disabled={!total || action.pending} onClick={() => void confirm()}>
          {action.pending ? 'Reserving…' : 'Confirm ' + selected.length + ' matches'}
        </button>
      </div>
    </div>
  );
}
function MatchMap({
  need,
  offers,
  active,
  highlight,
}: {
  need: Need;
  offers: Donor[];
  active: string;
  highlight: (s: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    markers = useRef(new Map<string, L.CircleMarker>());
  useEffect(() => {
    if (!host.current) return;
    const point = (l: Location): L.LatLngTuple => [l.latitude, l.longitude];
    const map = L.map(host.current, { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    const origin = point(need.location),
      bounds = L.latLngBounds([origin]);
    function label(s: string) {
      const el = document.createElement('span');
      el.textContent = s;
      return el;
    }
    L.circleMarker(origin, { radius: 12, color: '#c94814', fillOpacity: 1 })
      .addTo(map)
      .bindTooltip(label(need.location.area), { permanent: true, direction: 'top' });
    offers
      .filter((o) => o.distance !== null)
      .forEach((o) => {
        const p = point(o.location);
        bounds.extend(p);
        L.polyline([origin, p], { dashArray: '5 6', color: '#2674cc', weight: 2 }).addTo(map);
        const marker = L.circleMarker(p, { radius: 8, color: '#1767cc', fillOpacity: 1 })
          .addTo(map)
          .bindTooltip(label(o.name + ' · ' + o.available + ' available · ' + o.distance + ' km'));
        marker.on('click', () => highlight(o.id));
        markers.current.set(o.id, marker);
      });
    map.fitBounds(bounds.pad(0.15), { maxZoom: 15, padding: [25, 25] });
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      markers.current.clear();
      map.remove();
    };
  }, [need, offers, highlight]);
  useEffect(() => {
    markers.current.forEach((m, id) => {
      m.setRadius(id === active ? 12 : 8);
      if (id === active) m.openTooltip();
      else m.closeTooltip();
    });
  }, [active, offers]);
  return (
    <div className="sm-map">
      <div ref={host} />
      <small>🟠 Request　🔵 Donations　┄ Suggested connections · Approximate locations</small>
    </div>
  );
}
