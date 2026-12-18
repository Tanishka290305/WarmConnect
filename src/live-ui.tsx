import {useEffect, useRef, useState, type Dispatch, type SetStateAction} from 'react';
import {Link} from 'react-router-dom';
import {Heart, MapPin} from 'lucide-react';
import {Art, Count, Progress} from './shared';
import {categories, message, type Location, type Need, type Resource} from './api';
import {Status, useAction, useProfile} from './live';
import LazyMap from './LazyMap';
import {citiesByState} from './india-locations';
import {addressAt, browserLocation, findCity, searchRadii, wholeCity, type Coordinates} from './places';

export function requestTitle(need: Need) {
  return need.items.map(item => item.name).join(', ') + ' needed in ' + need.location.area;
}

export function requestImage(need: Need) {
  return need.photoUrl || (need.beneficiary === 'Animal' ? 'dogs' : 'blankets');
}

export function SaveRequest({id, className}: {id: string; className?: string}) {
  const {data: profile} = useProfile();
  const action = useAction();
  const saved = profile?.saved.includes(id) ?? false;
  return <><button className={className} aria-label={saved ? 'Unsave request' : 'Save request'} aria-pressed={saved}
    disabled={action.pending} onClick={() => void action.run('/profile', 'PATCH', {savedRequest: id, save: !saved})}>
    <Heart size={19} fill={saved ? 'currentColor' : 'none'}/>
  </button><Status error={action.error}/></>;
}

export function LiveNeedCard({need}: {need: Need}) {
  const title = requestTitle(need);
  const delivered = need.items.reduce((sum, item) => sum + item.delivered, 0);
  const total = need.items.reduce((sum, item) => sum + item.total, 0);
  const outstanding = need.items.reduce((sum, item) => sum + item.outstanding, 0);
  const pledged = need.items.reduce((sum, item) => sum + item.reserved, 0);
  const path = '/requests/' + need.id;
  return <article className="need-card"><div className="picture"><Link to={path}><Art name={requestImage(need)} alt={title}/></Link>
    {need.urgent && <span className="urgent">● Urgent</span>}<SaveRequest className="save" id={need.id}/>
  </div><div className="need-copy"><small className="category">{[...new Set(need.items.map(item => item.category))].join(', ')}</small>
    <h3><Link to={path}>{title}</Link></h3><p className="meta"><MapPin size={15}/>{need.location.area}{need.distance != null && ' · ' + need.distance + ' km'}</p>
    <Progress done={delivered} total={total}/><div className="card-foot"><small>{delivered} of {total} delivered · {pledged} pledged · {outstanding} available</small><Link to={path}>View request ↗</Link></div></div>
  </article>;
}

export type LocationDraft = Omit<Location, 'latitude' | 'longitude' | 'state' | 'address'> & {
  latitude: string;
  longitude: string;
  state: string;
  address: string;
};

export const blankLocation: LocationDraft = {state: '', city: '', area: '', latitude: '', longitude: '', address: '', landmark: ''};

export function validLocation(value: LocationDraft): Location {
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (!value.area.trim() || !value.state.trim() || !value.city.trim() || !value.latitude.trim() || !value.longitude.trim()
    || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('Enter an area, select a state and city, then choose a point on the map or use your current location.');
  }
  return {...value, area: value.area.trim(), city: value.city.trim(), state: value.state.trim(), address: value.address.trim(), latitude, longitude};
}

export function formatLocation(location: Location, includeAddress = false) {
  return [...new Set([includeAddress ? location.address : '', location.area, location.city, location.state].filter(Boolean))].join(', ');
}

export function NearbyRadiusSelect({value, set}: {value?: number; set: (radius?: number) => void}) {
  return <select aria-label="Search radius" value={value ?? 'city'} onChange={e => set(e.target.value === 'city' ? undefined : Number(e.target.value))}>
    <option value="city">{wholeCity}</option>
    {searchRadii.map(radius => <option key={radius} value={radius}>{radius} km</option>)}
  </select>;
}

export function StateCityFields({state, city, set, disabled = false}: {
  state: string;
  city: string;
  set: (state: string, city: string) => void;
  disabled?: boolean;
}) {
  const [other, setOther] = useState(false);
  const cities = citiesByState[state] || [];
  const custom = other || (Boolean(city) && !cities.includes(city));
  return <>
    <label>State<select aria-label="State" disabled={disabled} value={state} onChange={e => {setOther(false); set(e.target.value, '');}}>
      <option value="">Select state or union territory</option>
      {Object.keys(citiesByState).map(name => <option key={name}>{name}</option>)}
    </select></label>
    <label>City<select aria-label="City" disabled={disabled || !state} value={custom ? 'other' : city} onChange={e => {
      setOther(e.target.value === 'other');
      set(state, e.target.value === 'other' ? '' : e.target.value);
    }}>
      <option value="">Select city</option>
      {cities.map(name => <option key={name}>{name}</option>)}
      <option value="other">Other city or town</option>
    </select></label>
    {custom && <label>City or town name<input maxLength={150} disabled={disabled} value={city} onChange={e => set(state, e.target.value)}/></label>}
  </>;
}

export function LocationFields({value, set, addressLabel, areaLabel = 'Area', publicAddress = false}: {
  value: LocationDraft;
  set: Dispatch<SetStateAction<LocationDraft>>;
  addressLabel?: string;
  areaLabel?: string;
  publicAddress?: boolean;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [showMap, setShowMap] = useState(true);
  const [center, setCenter] = useState<Coordinates | undefined>(() => value.latitude && value.longitude
    ? {latitude: Number(value.latitude), longitude: Number(value.longitude)}
    : undefined);
  const lookup = useRef<AbortController>(null);
  useEffect(() => () => lookup.current?.abort(), []);
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  const picked = Boolean(value.latitude && value.longitude && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180);

  function startLookup(label: string) {
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    setError('');
    setBusy(label);
    return controller;
  }

  async function pick(point?: Coordinates) {
    const {signal} = startLookup(point ? 'Finding address…' : 'Finding your location…');
    try {
      const location = point || await browserLocation();
      if (signal.aborted) return;
      set(current => ({...current, state: '', city: '', area: '', address: '',
        latitude: location.latitude.toFixed(6), longitude: location.longitude.toFixed(6)}));
      if (!point) {
        setCenter(location);
        setShowMap(true);
      }
      const address = await addressAt(location, signal);
      if (!signal.aborted) set(current => ({...current, ...address}));
    } catch (failure) {
      if (!signal.aborted) setError(message(failure) + ' Enter the state, city and area manually if needed.');
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  async function centerOnCity() {
    const {signal} = startLookup('Finding city…');
    try {
      const location = await findCity(value.city.trim(), signal);
      if (!signal.aborted) setCenter(location);
    } catch (failure) {
      if (!signal.aborted) setError(message(failure));
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  return <>
    <StateCityFields state={value.state} city={value.city} disabled={Boolean(busy)} set={(state, city) => set({...value, state, city})}/>
    <label>{addressLabel || (publicAddress ? 'Address (optional)' : 'Address (optional, private)')}<input maxLength={250} disabled={Boolean(busy)} value={value.address} onChange={e => set({...value, address: e.target.value})}/></label>
    <label>{areaLabel}<input maxLength={150} disabled={Boolean(busy)} value={value.area} onChange={e => set({...value, area: e.target.value})}/></label>
    <small>{publicAddress ? 'This location will appear on the activity listing.' : 'The state and city are public. The address is shared with authorised participants.'}</small>
    <button className="btn secondary" type="button" disabled={Boolean(busy)} onClick={() => void pick()}><MapPin size={16}/> Use my current location</button>
    <button className="inline" type="button" aria-expanded={showMap} onClick={() => setShowMap(current => !current)}><MapPin size={16}/>{showMap ? 'Hide map' : 'Choose on map'}</button>
    {showMap && <div className="map">
      <LazyMap initial={center} onPick={(latitude, longitude) => void pick({latitude, longitude})}
        points={picked ? [{id: 'location', title: 'Selected location', latitude: Number(value.latitude), longitude: Number(value.longitude)}] : []} selected="location"/>
      <div className="map-pins">
        <span>{picked ? 'Location selected. Pick another point to move it.' : 'Zoom into your locality and tap the location.'}</span>
        {value.city.trim() && <button type="button" disabled={Boolean(busy)} onClick={() => void centerOnCity()}>Find city on map</button>}
      </div>
    </div>}
    {busy && <p role="status">{busy}</p>}
    <Status error={error}/>
    <details open={Boolean(value.latitude || value.longitude) || undefined}>
      <summary>Enter coordinates or landmark</summary>
      <div className="stack">
        <label>Latitude<input type="number" min={-90} max={90} step="any" value={value.latitude} onChange={e => set({...value, latitude: e.target.value})}/></label>
        <label>Longitude<input type="number" min={-180} max={180} step="any" value={value.longitude} onChange={e => set({...value, longitude: e.target.value})}/></label>
      </div>
    </details>
    <label>Landmark (optional, private)<input maxLength={150} disabled={Boolean(busy)} value={value.landmark ?? ''} onChange={e => set({...value, landmark: e.target.value})}/></label>
  </>;
}

export function ResourceFields<T extends Resource>({value, set, label, categoryLabel = 'What do you need?'}: {
  value: T; set: (resource: T) => void; label: string; categoryLabel?: string;
}) {
  const specificationLabels: Record<string, string> = {
    Blankets: 'Blanket specifications', Clothes: 'Clothing type and size', Food: 'Dietary requirements',
    Shelter: 'Occupancy and accessibility needs', 'Animal bedding': 'Species and condition',
    'Animal assistance': 'Species and reported condition', Volunteering: 'Assistance and availability',
    'Medical assistance': 'Reported concern and professional referral needs',
  };
  return <>
    <label>{categoryLabel}<select value={value.category} onChange={e => set({...value, category: e.target.value, name: e.target.value})}>
      {categories.filter(category => categoryLabel !== 'What do you need?' || category !== 'Volunteering').map(category => <option key={category}>{category}</option>)}
    </select></label>
    <label>{label}<input maxLength={150} value={value.name} onChange={e => set({...value, name: e.target.value})}/></label>
    <div className="line"><b>Quantity</b><Count value={value.quantity} max={10000} onChange={quantity => set({...value, quantity})}/></div>
    <label>{specificationLabels[value.category]||'Specifications'} (optional)<input maxLength={300} value={value.specifications || ''} onChange={e => set({...value, specifications: e.target.value})}/></label>
  </>;
}

export function localInputTime(iso?: string | null) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function toIso(value: string, label: string) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new Error('Enter a valid ' + label + '.');
  return date.toISOString();
}
