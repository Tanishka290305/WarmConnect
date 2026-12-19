import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {MapPin, PackageCheck, SlidersHorizontal} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {Progress} from './shared';
import {useRemote, useAction, ErrorText, Status} from './live';
import {formatTime, type Item, type Need, type Location} from './api';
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
  status?: string;
};
type MatchResult = {
  offers: Donor[];
  more: boolean;
  search?: {radiusKm: number | null; screened: number; outsideRadius: number; missingLocation: number};
};
type Choice = {offer: Donor; quantity: number};
type Mode = 'ai' | 'manual';

const readiness: Record<string, string> = {
  listed: 'Pickup to arrange',
  accepted: 'Accepted for collection',
  scheduled: 'Collection scheduled',
  collected: 'Collected stock',
};
const EMPTY_OFFERS: Donor[] = [];
const LOCAL_DISTANCE_KM = 25;
const MAX_OFFERS = 40;
const kilometres = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 1});

function placeLabel(location: Location) {
  const parts = [location.address, location.area, location.city].filter((part): part is string => Boolean(part));
  return parts.filter((part, index) => parts.findIndex(value => value.trim().toLowerCase() === part.trim().toLowerCase()) === index).join(', ');
}

function automaticPlan(offers: Donor[], needed: number) {
  const plan: Choice[] = [];
  let remaining = needed;
  for (const offer of offers) {
    if (!remaining) break;
    if (offer.distance === null || offer.distance > LOCAL_DISTANCE_KM) continue;
    const quantity = Math.min(remaining, offer.available);
    if (quantity > 0) plan.push({offer, quantity});
    remaining -= quantity;
  }
  return plan;
}

export default function SmartMatching({need}: {need: Need}) {
  const lines = need.items;
  const [id, setId] = useState(lines.find(item => item.outstanding)?.id || lines[0]?.id);
  const item = lines.find(line => line.id === id) ?? lines[0];
  if (!item) return null;
  return <>
    {lines.length > 1 && <label>
      Requested item
      <select value={item.id} onChange={event => setId(event.target.value)}>
        {lines.map(line => <option key={line.id} value={line.id}>{line.name} · {line.quantityUnspecified ? 'quantity not specified' : line.outstanding + ' needed'}</option>)}
      </select>
    </label>}
    <Matcher key={item.id} need={need} item={item}/>
  </>;
}

function Matcher({need, item}: {need: Need; item: Item}) {
  const [mode, setMode] = useState<Mode>('ai');
  const [radius, setRadius] = useState('auto');
  const [searchText, setSearchText] = useState('');
  const [availability, setAvailability] = useState('');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Choice[]>();
  const [success, setSuccess] = useState('');
  const [mapOpen, setMapOpen] = useState(false);
  const [active, setActive] = useState('');
  const [mapOffer, setMapOffer] = useState<Donor>();
  const mapSection = useRef<HTMLDivElement>(null);
  const planHeading = useRef<HTMLHeadingElement>(null);
  const action = useAction();

  const path = '/smart-matching/' + item.id;
  const query = new URLSearchParams({mode, radius, q: searchText, availability, page: String(page)});
  const result = useRemote<MatchResult>(item.outstanding ? path + '?' + query : null);
  const offers = result.data?.offers ?? EMPTY_OFFERS;
  const recommended = mode === 'ai' ? automaticPlan(offers, item.outstanding) : [];
  let capacity = item.outstanding;
  const plan = (draft ?? recommended).flatMap(choice => {
    const offer = offers.find(row => row.id === choice.offer.id) ?? choice.offer;
    const quantity = Math.min(choice.quantity, offer.available, capacity);
    capacity -= quantity;
    return quantity > 0 ? [{offer, quantity}] : [];
  });
  const total = item.outstanding - capacity;
  const alternatives = offers.filter(offer => !plan.some(choice => choice.offer.id === offer.id));
  const mapOffers = useMemo(() =>
    mapOffer && !offers.some(offer => offer.id === mapOffer.id) ? [...offers, mapOffer] : offers,
  [offers, mapOffer]);

  function keepPlan() {
    if (draft === undefined && plan.length) setDraft(plan);
  }

  function changeMode(next: Mode) {
    if (next === mode) return;
    setDraft(undefined);
    setMode(next);
    setPage(1);
    action.setError('');
  }

  function changeRadius(next: string) {
    keepPlan();
    setRadius(next);
    setPage(1);
  }

  function editQuantity(offer: Donor, value: number) {
    const previous = plan.find(choice => choice.offer.id === offer.id)?.quantity ?? 0;
    const quantity = Math.max(0, Math.min(value, offer.available, capacity + previous));
    setDraft(plan.flatMap(choice => choice.offer.id !== offer.id ? [choice] : quantity ? [{offer, quantity}] : []));
  }

  function useOffer(offer: Donor, quantity: number) {
    let replace = Math.max(0, quantity - capacity);
    const updated = [...plan];
    // Keep earlier choices when the new offer only replaces part of the plan.
    for (let index = updated.length - 1; index >= 0 && replace > 0; index--) {
      const choice = updated[index];
      const removed = Math.min(replace, choice.quantity);
      updated[index] = {...choice, quantity: choice.quantity - removed};
      replace -= removed;
    }
    setDraft([...updated.filter(choice => choice.quantity > 0), {offer, quantity}]);
    action.setError('');
    if (!capacity) planHeading.current?.focus();
  }

  function showOnMap(offer: Donor) {
    setMapOffer(offer);
    setActive(offer.id);
    setMapOpen(true);
    mapSection.current?.scrollIntoView({block: 'nearest'});
  }

  async function reserve() {
    const response = await action.run(path, 'POST', {
      mode,
      offers: plan.map(({offer, quantity}) => ({id: offer.id, quantity})),
    });
    if (response) {
      setDraft([]);
      setSuccess(total + (total === 1 ? ' unit reserved for delivery.' : ' units reserved for delivery.'));
    }
  }

  const search = result.data?.search;
  const radiusLabel = radius === 'all' ? 'Any distance' : 'Within ' + (radius === 'auto' ? LOCAL_DISTANCE_KM : radius) + ' km';
  const emptyMessage = search?.screened && mode === 'ai'
    ? 'AI found no suitable offers on this page.'
    : search?.outsideRadius
      ? 'No eligible offers within ' + search.radiusKm + ' km. ' + search.outsideRadius + ' farther away.'
      : search?.missingLocation
        ? 'Some eligible offers have no map location. Choose Any distance to review them.'
        : 'No available donations meet the current filters and NGO collection rules.';
  const widenTo = radius === 'auto' || !search?.outsideRadius ? 'all' : 'auto';

  return <>
    <div className="sm-summary">
      <MapPin size={20} aria-hidden="true"/>
      <div>
        <h3>{item.outstanding && !item.quantityUnspecified ? item.outstanding + ' needed · ' + item.name : item.name}</h3>
        <small>{placeLabel(need.location)}{need.requiredBy && ' · Needed by ' + formatTime(need.requiredBy)}</small>
      </div>
    </div>
    {success && <p role="status" className="notice">{success}</p>}
    {item.outstanding === 0 || item.quantityUnspecified ? <p className="notice">
      {item.total && !item.quantityUnspecified ? 'All requested units are covered.' : 'Set the requested quantity before reserving donations.'}
    </p> : <>
      <div className="sm-controls">
        <div className="sm-switch" role="group" aria-label="Matching method">
          <button type="button" aria-pressed={mode === 'ai'} disabled={action.pending} onClick={() => changeMode('ai')}>AI recommendations</button>
          <button type="button" aria-pressed={mode === 'manual'} disabled={action.pending} onClick={() => changeMode('manual')}>Manual matching</button>
        </div>
        <details className="sm-filter">
          <summary><SlidersHorizontal size={16} aria-hidden="true"/> Filters <span>{radiusLabel}</span></summary>
          <div className="sm-tools">
            <label>Search by location or item
              <input aria-label="Search donor locations or items" placeholder="Search offers" value={searchText} disabled={action.pending}
                onChange={event => {keepPlan(); setSearchText(event.target.value); setPage(1);}}/>
            </label>
            <label>Maximum distance
              <select value={radius} disabled={action.pending} onChange={event => changeRadius(event.target.value)}>
                <option value="auto">Within 25 km</option>
                <option value="1">Within 1 km</option>
                <option value="5">Within 5 km</option>
                <option value="10">Within 10 km</option>
                <option value="all">Any distance</option>
              </select>
            </label>
            <label>Availability
              <select value={availability} disabled={action.pending}
                onChange={event => {keepPlan(); setAvailability(event.target.value); setPage(1);}}>
                <option value="">All available</option>
                <option value="collected">Collected stock</option>
              </select>
            </label>
          </div>
        </details>
      </div>
      <div className="sm-decision">
        <section className="sm-panel sm-plan" aria-label="Reservation plan">
          <div className="sm-plan-head">
            <h3 ref={planHeading} tabIndex={-1}><PackageCheck size={20} aria-hidden="true"/> Reservation plan</h3>
            {plan.length > 0 && <button type="button" className="sm-link" onClick={() => setDraft([])} disabled={action.pending}>Clear selection</button>}
          </div>
          <div className="sm-totals" aria-live="polite">
            <strong>{total} of {item.outstanding} units selected</strong>
            <span>{capacity ? capacity + ' still needed' : 'Request covered'}</span>
          </div>
          <Progress done={total} total={item.outstanding}/>
          {mode === 'ai' && draft === undefined && plan.length > 0 &&
            <small className="sm-hint">AI selected these offers. Adjust the quantities or switch to another offer below.</small>}
          {plan.length > 0 && alternatives.length > 0 &&
            <a className="sm-link sm-compare" href="#smart-matching-offers">Compare {alternatives.length} other {alternatives.length === 1 ? 'offer' : 'offers'}</a>}
          {mode === 'ai' && draft !== undefined && recommended.length > 0 &&
            <button type="button" className="sm-link sm-reset" onClick={() => setDraft(undefined)} disabled={action.pending}>Use AI recommendation</button>}
          {plan.map(({offer, quantity}) => (
            <OfferCard key={offer.id} offer={offer} showOnMap={showOnMap} active={active === offer.id}>
              <div className="sm-quantity-actions">
                <Quantity offer={offer} quantity={quantity} maximum={Math.min(offer.available, capacity + quantity)}
                  disabled={action.pending} onChange={value => editQuantity(offer, value)}/>
                <button type="button" className="sm-link" disabled={action.pending} onClick={() => editQuantity(offer, 0)}>Remove</button>
              </div>
            </OfferCard>
          ))}
          {plan.length === 0 && <p className="sm-hint">Choose an offer below to start a reservation.</p>}
          <Status error={action.error}/>
          <ErrorText error={plan.length > MAX_OFFERS ? 'Choose up to ' + MAX_OFFERS + ' offers per reservation.' : undefined}/>
          {plan.length > 0 && <div className="sm-reserve">
            <small>Reserved units are held for this request. Arrange collection and delivery after reserving.</small>
            <button type="button" className="btn" disabled={action.pending || plan.length > MAX_OFFERS} onClick={() => void reserve()}>
              {action.pending ? 'Reserving…' : 'Reserve ' + total + (total === 1 ? ' unit' : ' units')}
            </button>
          </div>}
        </section>
        <section id="smart-matching-offers" className="sm-panel sm-alternatives" aria-label="Eligible offers">
          <h3>{plan.length ? 'Other eligible offers' : 'Eligible offers'}</h3>
          <Status loading={result.loading} error={result.error}/>
          {mode === 'ai' && result.error &&
            <button type="button" className="btn secondary" onClick={() => changeMode('manual')}>Review donations manually</button>}
          {result.data && offers.length === 0 && <div className="sm-empty">
            <p className="notice">{emptyMessage}</p>
            {search?.screened && mode === 'ai'
              ? <button type="button" className="btn secondary" onClick={() => changeMode('manual')}>Review donations manually</button>
              : (Boolean(search?.outsideRadius || search?.missingLocation) && radius !== 'all') &&
                <button type="button" className="btn secondary" onClick={() => changeRadius(widenTo)}>
                  {widenTo === 'all' ? 'Show offers at any distance' : 'Expand search to 25 km'}
                </button>}
          </div>}
          {result.data && offers.length > 0 && alternatives.length === 0 && <p className="sm-hint">All offers on this page are in the plan.</p>}
          {alternatives.map(offer => {
            const switching = capacity === 0;
            const quantity = Math.min(offer.available, switching ? item.outstanding : capacity);
            return <OfferCard key={offer.id} offer={offer} showOnMap={showOnMap} active={active === offer.id}>
              <div className="sm-use-offer">
                {switching && <small>Moves {quantity} {quantity === 1 ? 'unit' : 'units'} from the current selection.</small>}
                <button type="button" className="btn secondary" disabled={action.pending || !quantity} onClick={() => useOffer(offer, quantity)}>
                  {switching ? 'Switch ' : 'Add '}{quantity}{quantity === 1 ? ' unit' : ' units'}
                </button>
              </div>
            </OfferCard>;
          })}
          {(page > 1 || result.data?.more) && <div className="sm-pagination">
            <button type="button" className="btn secondary" disabled={action.pending || page === 1}
              onClick={() => {keepPlan(); setPage(page - 1);}}>Previous</button>
            <span>Page {page}</span>
            <button type="button" className="btn secondary" disabled={action.pending || !result.data?.more}
              onClick={() => {keepPlan(); setPage(page + 1);}}>Next offers</button>
          </div>}
        </section>
      </div>
      <div ref={mapSection} className="sm-map-section">
        <button type="button" className="sm-link" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)}>
          <MapPin size={16} aria-hidden="true"/> {mapOpen ? 'Hide pickup map' : 'View pickup map'}
        </button>
        {mapOpen && <MatchMap need={need} offers={mapOffers} active={active} highlight={setActive}/>}
      </div>
    </>}
  </>;
}

function OfferCard({offer, active, showOnMap, children}: {
  offer: Donor; active: boolean; showOnMap: (offer: Donor) => void; children: ReactNode;
}) {
  return <article className={'sm-donor' + (active ? ' active' : '')}>
    <div className="sm-offer-details">
      <h4>{offer.name}</h4>
      <small>{offer.donorName || 'Community donor'} · {offer.available} available</small>
      <small>{placeLabel(offer.location)} · {offer.distance === null ? 'Distance unavailable' : kilometres.format(offer.distance) + ' km away'}</small>
      {offer.status && readiness[offer.status] && <small className="sm-readiness">{readiness[offer.status]}</small>}
      {offer.distance !== null && offer.distance > LOCAL_DISTANCE_KM && <small className="sm-distance-note">Distant pickup · Check travel feasibility</small>}
      {offer.score !== null && <small className="sm-score">Match score {offer.score}/100</small>}
      {offer.reason && <p>{offer.reason}</p>}
      {offer.distance !== null &&
        <button type="button" className="sm-link sm-map-link" onClick={() => showOnMap(offer)}>Show on map</button>}
    </div>
    {children}
  </article>;
}

function Quantity({offer, quantity, maximum, disabled, onChange}: {
  offer: Donor; quantity: number; maximum: number; disabled: boolean; onChange: (quantity: number) => void;
}) {
  const [value, setValue] = useState<string>();
  return <label className="sm-quantity">Units to reserve
    <input type="number" inputMode="numeric" min={1} max={maximum} step={1} disabled={disabled}
      aria-label={'Units to reserve for ' + offer.name + ' (' + offer.available + ' available)'}
      value={value ?? quantity}
      onChange={event => setValue(event.target.value)}
      onBlur={() => {
        if (value && /^\d+$/.test(value)) onChange(Math.min(maximum, Number(value)));
        setValue(undefined);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setValue(undefined);
      }}/>
  </label>;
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
