import {useEffect, useRef, useState} from 'react';
import {Check} from 'lucide-react';
import {OfferSheet} from './OfferSheet';
import {Art} from './shared';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './ngo-request.css';
import {useLive, useAction, Status} from './live';
import {api, message, type Item, type Need, type Location} from './api';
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
  listed: 'Pickup needed',
  accepted: 'Pickup accepted',
  scheduled: 'Pickup scheduled',
  collected: 'Already collected',
};
const EMPTY_OFFERS: Donor[] = [];
const LOCAL_DISTANCE_KM = 25;
const MAX_OFFERS = 40;
const kilometres = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 1});

function placeLabel(location: Location) {
  const parts = [location.address, location.area, location.city].filter((part): part is string => Boolean(part));
  return parts.filter((part, index) => parts.findIndex(value => value.trim().toLowerCase() === part.trim().toLowerCase()) === index).join(', ');
}

type Search = {radius:string; mode:Mode; q:string; availability:string};
const initialSearch: Search = {radius:'auto', mode:'ai', q:'', availability:''};

function useOffers(item:Item, search:Search) {
  const {version} = useLive();
  const query = new URLSearchParams({...search});
  const path = '/smart-matching/' + encodeURIComponent(item.id) + '?' + query;
  const key = [path, version, item.outstanding].join('|');
  const [result, setResult] = useState<{key:string; offers:Donor[]; complete:boolean; error?:string}>();
  useEffect(() => {
    if (!item.outstanding || item.quantityUnspecified) return;
    const controller = new AbortController();
    async function load() {
      const found = new Map<string, Donor>();
      try {
        for (let page=1; ; page++) {
          const data = await api<MatchResult>(path+'&page='+page, {signal:controller.signal});
          if (controller.signal.aborted) return;
          for (const offer of data.offers) if (offer.available > 0) found.set(offer.id, offer);
          setResult({key, offers:Array.from(found.values()), complete:!data.more});
          if (!data.more) return;
        }
      } catch (error) {
        if (!controller.signal.aborted) setResult({key, offers:Array.from(found.values()), complete:false, error:message(error)});
      }
    }
    void load();
    return () => controller.abort();
  }, [key,path,item.outstanding,item.quantityUnspecified]);
  return result?.key === key ? result : undefined;
}

function combinedPlan(offers:Donor[], needed:number):Choice[] {
  if (!needed || offers.some(offer => offer.available >= needed)) return [];
  let remaining = needed;
  const choices:Choice[] = [];
  // Prefer fewer collections, then offers already ranked higher by the matching API.
  const sorted = [...offers].sort((a,b) => b.available-a.available || (b.score??0)-(a.score??0));
  for (const offer of sorted.slice(0, MAX_OFFERS)) {
    const quantity = Math.min(offer.available, remaining);
    choices.push({offer, quantity});
    remaining -= quantity;
    if (!remaining) return choices;
  }
  return [];
}
const groupId = (plan:Choice[]) => JSON.stringify(plan.map(({offer,quantity})=>[offer.id,quantity]));
const donor = (offer:Donor) => offer.donorName || 'Community donor';
const items = (count:number) => count+(count===1?' item':' items');
const away = (offer:Donor) => offer.distance === null ? '' : kilometres.format(offer.distance)+' km away';
// Collected stock is already with the NGO, so its distance is not a trip anyone has to make.
const ready = (offer:Donor) => [readiness[offer.status??''] || 'Pickup needed', offer.status !== 'collected' && away(offer)].filter(Boolean).join(' · ');
function pickups(plan:Choice[]) {
  const count = plan.filter(({offer}) => offer.status !== 'collected').length;
  return count ? count+(count===1?' pickup':' pickups') : 'No pickup needed';
}
const Tick = ({on}:{on:boolean}) => <span className="ngo-tick" aria-hidden="true">{on && <Check size={15} strokeWidth={3}/>}</span>;

export default function SmartMatching({need,item,viewDetails,onReserved}:{
  need:Need; item:Item; viewDetails:()=>void; onReserved:()=>void;
}) {
  const [opened,setOpened] = useState(false);
  const [savedSearch,setSavedSearch] = useState(initialSearch);
  const [search,setSearch] = useState(initialSearch);
  const [selected,setSelected] = useState<string>();
  const [draft,setDraft] = useState<string>();
  const [quantity,setQuantity] = useState<number>();
  const [map,setMap] = useState(false);
  const [active,setActive] = useState('');
  const action = useAction();
  const settings = opened ? search : savedSearch;
  const result = useOffers(item,settings);
  const offers = result?.offers ?? EMPTY_OFFERS;
  const group = result?.complete && settings.mode === 'ai' ? combinedPlan(offers,item.outstanding) : [];
  const groupKey = group.length ? groupId(group) : '';
  const defaultId = offers.find(offer => offer.distance !== null && offer.distance <= LOCAL_DISTANCE_KM)?.id;
  const choice = opened ? draft : selected ?? defaultId;
  const grouped = Boolean(groupKey && choice === groupKey);
  const single = offers.find(offer => offer.id === choice);
  const max = single ? Math.min(single.available,item.outstanding) : 0;
  const amount = grouped ? item.outstanding : Math.min(quantity ?? max,max);
  const valid = Boolean(single || grouped);
  function openOffers() {
    setSearch(savedSearch);
    setDraft(selected ?? defaultId);
    setOpened(true);
    setMap(false);
  }
  function changeSearch(update:Partial<Search>) {
    setSearch({...search,...update});
    setDraft(undefined);
  }
  async function reserve() {
    if (!amount || !valid) return;
    const plan = grouped ? group : single ? [{offer:single,quantity:amount}] : [];
    const response = await action.run('/smart-matching/'+item.id,'POST',{
      mode:savedSearch.mode, offers:plan.map(({offer,quantity})=>({id:offer.id,quantity}))
    });
    if (response) onReserved();
  }
  const covers = 'Covers all '+item.outstanding+(item.outstanding===item.total?' requested':' remaining')+' items';
  const left = item.outstanding-amount;
  return <div className="stack">
    <section className="ngo-selected"><h2>{grouped?'Selected donations':'Selected donation'}</h2>
      <div className="stack">
        {!opened && <Status loading={!result} error={result?.error}/>}
        {!opened && single && <><div className="ngo-donation"><Art name="give"/><div>
            <strong>{single.name} from {donor(single)}</strong><small>{single.available} available · {ready(single)}</small></div></div>
          <div className="ngo-request-bar ngo-reserve-count"><b>Items to reserve</b><div className="ngo-stepper">
            <button aria-label="Decrease quantity" disabled={amount<=1 || action.pending} onClick={()=>setQuantity(amount-1)}>−</button>
            <b>{amount}</b><button aria-label="Increase quantity" disabled={amount>=max || action.pending} onClick={()=>setQuantity(amount+1)}>+</button>
          </div></div></>}
        {!opened && grouped && group.map(({offer,quantity})=><div className="ngo-donation" key={offer.id}><Art name="give"/><div>
          <strong>{quantity} {offer.name.toLowerCase()} · {donor(offer)}</strong><small>{ready(offer)}</small></div></div>)}
        {!opened && result && !valid && <p>{selected?'Choose an available offer to continue.':offers.length?'Choose an offer to review its location.':'No suitable donations found with these filters.'}</p>}
      </div>
    </section>
    <div className="ngo-request-buttons"><button className="btn secondary" onClick={viewDetails}>View details</button>
      <button className="btn secondary" disabled={action.pending} onClick={openOffers}>{valid?'Change offer':'Choose an offer'}</button></div>
    <Status error={action.error}/>
    {!opened && valid && <div className="ngo-reserve"><small>{grouped || !left ? covers : <><b>{items(left)}</b> still needed after reserving</>}</small>
      <button className="btn" disabled={action.pending || !amount} onClick={()=>void reserve()}>{action.pending?'Reserving…':'Reserve '+amount+(amount===1?' item':' items')}</button></div>}
    {opened && <OfferSheet title="Choose an offer" close={()=>setOpened(false)}>
      <label>Distance<select value={search.radius} onChange={e=>changeSearch({radius:e.target.value})}>
        {['1','5','10','auto','all'].map(r=><option key={r} value={r}>{r==='all'?'Any distance':'Within '+(r==='auto'?25:r)+' km'}</option>)}</select></label>
      <details><summary>More filters</summary><div className="stack">
        <label>Matching<select value={search.mode} onChange={e=>changeSearch({mode:e.target.value as Mode})}><option value="ai">AI recommendations</option><option value="manual">Manual matching</option></select></label>
        <label>Search item or area<input key={search.q} defaultValue={search.q} onBlur={e=>{if(e.target.value!==search.q)changeSearch({q:e.target.value});}}/></label>
        <label>Availability<select value={search.availability} onChange={e=>changeSearch({availability:e.target.value})}><option value="">All available</option><option value="collected">Already collected</option></select></label>
      </div></details>
      <Status loading={!result || (!result.complete && !result.error)} error={result?.error}/>
      {group.length>0 && <button className="ngo-offer-option" aria-pressed={grouped} onClick={()=>setDraft(groupKey)}><span>
        <b>Suggested plan · {group.length===2?'Both donors':group.length+' donors'}</b>
        <small>{group.map(({offer,quantity})=>quantity+' '+offer.name.toLowerCase()).join(' + ')} · {pickups(group)}</small>
        <strong>{covers}</strong></span><Tick on={grouped}/></button>}
      {offers.map(offer=><button className="ngo-offer-option" aria-pressed={draft===offer.id} key={offer.id} onClick={()=>setDraft(offer.id)}><span>
        <b>{offer.name} · {donor(offer)}</b><small>{[placeLabel(offer.location),away(offer)].filter(Boolean).join(' · ')}</small>
        <small>{offer.available} available · {readiness[offer.status??''] || 'Pickup needed'}</small></span><Tick on={draft===offer.id}/></button>)}
      {result?.complete && !offers.length && <p>No eligible offers. Try another distance or manual matching.</p>}
      {offers.length>0 && <details onToggle={e=>setMap(e.currentTarget.open)}><summary>View pickup map</summary>
        {map && <MatchMap need={need} offers={offers} active={active} highlight={setActive}/>}</details>}
      <button className="btn" disabled={!valid} onClick={()=>{
        if(selected!==draft)setQuantity(undefined);
        setSelected(draft); setSavedSearch(search); setOpened(false); action.setError('');
      }}>{grouped?'Use this plan':'Use this offer'}</button>
    </OfferSheet>}
  </div>;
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
