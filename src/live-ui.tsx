import {type Dispatch, type SetStateAction} from 'react';
import {Link} from 'react-router-dom';
import {Heart, MapPin} from 'lucide-react';
import {Art, Count, Progress} from './shared';
import {categories, type Item, type Location, type Need, type Resource} from './api';
import {Status, useAction, useProfile} from './live';
import PlaceSearch from './PlaceSearch';
import {searchRadii, wholeCity} from './places';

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

// An item without a quantity is a single piece of help: it is only ever needed, under way, or done.
export function noQuantity(item?: {quantityUnspecified?: boolean; total: number}) {
  return Boolean(item && (item.quantityUnspecified || !item.total));
}

export function helpStatus(item: Item) {
  if (item.status === 'fulfilled') return 'Completed';
  return item.reserved || item.received || item.delivered ? 'Help on the way' : 'Still needed';
}

export function progressText(need: Need) {
  const counted = need.items.filter(item => !noQuantity(item));
  const sum = (key: 'delivered' | 'total' | 'outstanding' | 'reserved') => counted.reduce((total, item) => total + item[key], 0);
  const unknown = need.items.filter(item => noQuantity(item));
  return [
    counted.length ? sum('delivered') + ' of ' + sum('total') + ' delivered · ' + sum('reserved') + ' pledged · ' + sum('outstanding') + ' available' : '',
    ...unknown.map(item => need.items.length > 1 ? item.name + ': ' + helpStatus(item).toLowerCase() : helpStatus(item)),
  ].filter(Boolean).join(' · ');
}

export function LiveNeedCard({need,showStatus=false}: {need: Need;showStatus?:boolean}) {
  const title = requestTitle(need);
  const delivered = need.items.reduce((sum, item) => sum + item.delivered, 0);
  const total = need.items.reduce((sum, item) => sum + item.total, 0);
  const path = '/requests/' + need.id;
  return <article className="need-card"><div className="picture"><Link to={path}><Art name={requestImage(need)} alt={title}/></Link>
    {need.urgent && <span className="urgent">● Urgent</span>}<SaveRequest className="save" id={need.id}/>
  </div><div className="need-copy"><small className="category">{[...new Set(need.items.map(item => item.category))].join(', ')}</small>
    <h3><Link to={path}>{title}</Link></h3><p className="meta"><MapPin size={15}/>{need.location.area}{need.distance != null && ' · ' + need.distance + ' km'}</p>
    <Progress done={delivered} total={total}/><div className="card-foot"><small>{progressText(need)}</small><Link to={path}>View request ↗</Link>{showStatus&&<Link to={path+'?view=status'}>View status</Link>}</div>{need.mine&&<Link className="inline edit-request-link" to={path+'?edit=true'}>Edit request</Link>}</div>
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
  if (!value.address.trim() || !value.city.trim() || !value.latitude.trim() || !value.longitude.trim()
    || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('Search for a location and choose a result.');
  }
  const city = value.city.trim();
  return {...value, area: value.area?.trim() || city, city, state: value.state.trim(), address: value.address.trim(), latitude, longitude};
}

export function formatLocation(location: Pick<Location, 'area' | 'city' | 'state' | 'address'>, includeAddress = false) {
  const address = includeAddress ? location.address?.trim() : '';
  const addressParts = new Set(address?.split(',').map(part => part.trim().toLowerCase()));
  const areas = [location.area, location.city, location.state].filter(part => part && !addressParts.has(part.toLowerCase()));
  return [...new Set([address, ...areas].filter(Boolean))].join(', ');
}

export function NearbyRadiusSelect({value, set}: {value?: number; set: (radius?: number) => void}) {
  return <select aria-label="Search radius" value={value ?? 'city'} onChange={e => set(e.target.value === 'city' ? undefined : Number(e.target.value))}>
    <option value="city">{wholeCity}</option>
    {searchRadii.map(radius => <option key={radius} value={radius}>{radius} km</option>)}
  </select>;
}

export function LocationFields({value, set, label = 'Location', publicAddress = false}: {
  value: LocationDraft;
  set: Dispatch<SetStateAction<LocationDraft>>;
  label?: string;
  publicAddress?: boolean;
}) {
  const selected = value.latitude && value.longitude ? formatLocation(value, true) : '';
  return <>
    <PlaceSearch label={label} selected={selected} initialQuery={value.address} onSelect={place => set({
      ...place, state: place.state || '', address: place.address || place.area,
      latitude: String(place.latitude), longitude: String(place.longitude),
    })}/>
    <small>{publicAddress ? 'The meeting location appears on the activity listing.'
      : 'The area and city are public. The address is shared with authorised participants.'}</small>
  </>;
}

export function ResourceFields<T extends Resource>({value, set, label, categoryLabel}: {
  value: T; set: (resource: T) => void; label: string; categoryLabel: string;
}) {
  const specificationLabels: Record<string, string> = {
    Blankets: 'Blanket specifications', Clothes: 'Clothing type and size', Food: 'Dietary requirements',
    Shelter: 'Occupancy and accessibility needs', 'Animal bedding': 'Species and condition',
    'Animal assistance': 'Species and reported condition', Volunteering: 'Assistance and availability',
    'Medical assistance': 'Reported concern and professional referral needs',
  };
  return <>
    <label>{categoryLabel}<select value={value.category} onChange={e => set({...value, category: e.target.value, name: e.target.value})}>
      {categories.map(category => <option key={category}>{category}</option>)}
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
