import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Shirt, Layers, Utensils, Cross, Tent, PawPrint, Package, MapPin } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Art, Progress } from './shared';
import { useRemote, useProfile, useAction, Status } from './live';
import { SaveRequest, requestImage } from './live-ui';
import type { Item, Need, Location, Organisation } from './api';
import './smart-matching.css';

const base = '/ngo/smart-matching';
const icons = {
  Clothes: Shirt,
  Blankets: Layers,
  Food: Utensils,
  Medical: Cross,
  Shelter: Tent,
  'Animal Support': PawPrint,
  Other: Package,
};
type Category = keyof typeof icons;
const categories = Object.keys(icons) as Category[];
const slug = (s: string) => s.toLowerCase().replaceAll(' ', '-');
function group(item: Item): Category {
  if (item.category.startsWith('Animal')) return 'Animal Support';
  if (item.category.startsWith('Medical')) return 'Medical';
  return categories.find((c) => c === item.category) || 'Other';
}
type RequestRow = Need & { createdAt: string };
type Donor = {
  id: string;
  name: string;
  location: Location;
  available: number;
  distance: number | null;
  score: number | null;
  reason: string;
};
const loc = (l: Location) => [l.area, l.city].filter(Boolean).join(', ');
const sum = (items: Item[], key: 'total' | 'delivered' | 'outstanding') =>
  items.reduce((n, i) => n + i[key], 0);
function Stats({ labels, values }: { labels: string[]; values: number[] }) {
  return (
    <div className="sm-stats">
      {labels.map((l, i) => (
        <div key={l}>
          <strong>{values[i]}</strong>
          <span>{l}</span>
        </div>
      ))}
    </div>
  );
}
function Loading({ loading, error }: { loading?: boolean; error?: string }) {
  return loading ? (
    <div className="sm-loading" role="status">
      Loading community records…
    </div>
  ) : (
    <Status error={error} />
  );
}
export default function SmartMatching() {
  const { category, requestId } = useParams();
  const rows = useRemote<RequestRow[]>('/smart-matching');
  const orgId = useProfile().data?.organisationId;
  const orgs = useRemote<(Organisation & { verified?: boolean })[]>('/organisations');
  const org = orgs.data?.find((o) => o.id === orgId);
  const cat = categories.find((c) => slug(c) === category);
  const data = rows.data || [];
  const need = data.find((n) => n.id === requestId);
  const CategoryIcon = cat ? icons[cat] : null;
  const filtered = (c: Category) => data.filter((n) => n.items.some((i) => group(i) === c));
  const pending = data.filter((n) => !n.fulfilled);
  return (
    <section className="sm">
      {category && (
        <nav aria-label="Breadcrumb">
          <Link to={base}>Smart Matching</Link>
          {cat && (
            <>
              {' '}
              / <Link to={base + '/' + slug(cat)}>{cat}</Link>
            </>
          )}
          {requestId && ' / Request'}
        </nav>
      )}
      <h1>
        {CategoryIcon && !requestId && <CategoryIcon className="sm-icon" />}
        {cat && !requestId ? cat : 'Smart Matching'}
        <em aria-hidden="true">.</em>
      </h1>
      <p className="sm-sub">
        {requestId
          ? 'Find the most suitable donors for this community request.'
          : cat
            ? 'All ' + cat.toLowerCase() + ' requests from the community.'
            : 'Connect community needs with nearby donors through intelligent AI-powered matching.'}
      </p>
      <Loading {...rows} />
      {rows.data &&
        (category && !cat ? (
          <p>Category unavailable.</p>
        ) : requestId ? (
          need && cat && need.items.some((i) => group(i) === cat) ? (
            <Detail key={need.id + cat} need={need} cat={cat} />
          ) : (
            <p>This request is unavailable.</p>
          )
        ) : cat ? (
          <Listing key={cat} cat={cat} rows={filtered(cat)} />
        ) : (
          <>
            <Status error={orgs.error} />
            {org && (
              <div className="ngo-hero">
                <div>
                  <small>{org.verified ? 'VERIFIED ORGANISATION' : 'REGISTERED ORGANISATION'}</small>
                  <h2>{org.name}</h2>
                  <p>{org.description || [org.type, org.city].filter(Boolean).join(' · ')}</p>
                </div>
                <Art name="ngo-van" />
              </div>
            )}
            <Stats
              labels={['Community requests', 'Pending requests', 'High priority', 'Fulfilled requests']}
              values={[
                data.length,
                pending.length,
                pending.filter((n) => n.priority === 'high' || n.urgent).length,
                data.length - pending.length,
              ]}
            />
            <div className="sm-categories">
              {categories.map((c) => {
                const list = filtered(c),
                  outstanding = sum(
                    list.flatMap((n) => n.items.filter((i) => group(i) === c)),
                    'outstanding',
                  );
                const demand = list.some(
                  (n) => n.urgent && n.items.some((i) => group(i) === c && i.outstanding),
                )
                  ? 'Urgent'
                  : outstanding >= 25 || list.filter((n) => !n.fulfilled).length >= 10
                    ? 'High Demand'
                    : 'Normal';
                const Icon = icons[c];
                return (
                  <Link key={c} to={base + '/' + slug(c)}>
                    <Icon className="sm-icon" />
                    <div>
                      <h2>{c}</h2>
                      <p>
                        {list.length} requests · {outstanding} items needed
                      </p>
                      <small className={'sm-tag sm-' + slug(demand)}>{demand}</small>
                    </div>
                    <ArrowRight size={18} />
                  </Link>
                );
              })}
            </div>
          </>
        ))}
    </section>
  );
}
function Listing({ cat, rows }: { cat: Category; rows: RequestRow[] }) {
  const [q, search] = useState(''),
    [area, setArea] = useState(''),
    [priority, setPriority] = useState(''),
    [days, setDays] = useState(''),
    [list, setList] = useState(false);
  const items = (n: Need) => n.items.filter((i) => group(i) === cat);
  const fulfilled = rows.filter((n) => items(n).every((i) => i.delivered === i.total)).length;
  const shown = rows.filter(
    (n) =>
      (!area || loc(n.location) === area) &&
      (!priority || n.priority === priority) &&
      (!days || Date.now() - Date.parse(n.createdAt) <= Number(days) * 86400000) &&
      (
        loc(n.location) +
        ' ' +
        n.description +
        ' ' +
        items(n)
          .map((i) => i.name)
          .join(' ')
      )
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  return (
    <>
      <Stats
        labels={['Total requests', 'Quantity needed', 'Pending requests', 'Fulfilled requests']}
        values={[rows.length, sum(rows.flatMap(items), 'outstanding'), rows.length - fulfilled, fulfilled]}
      />
      <div className="sm-tools">
        <input
          aria-label="Search requests"
          placeholder="Search location or keyword"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Location" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">All locations</option>
          {[...new Set(rows.map((n) => loc(n.location)))].map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">All priorities</option>
          {['urgent', 'high', 'normal'].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select aria-label="Date range" value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="">All dates</option>
          {[7, 30, 90].map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </select>
        <button onClick={() => setList(!list)}>{list ? 'Grid view' : 'List view'}</button>
      </div>
      <div className={'sm-requests ' + (list ? 'list' : '')}>
        {shown.map((n) => {
          const lines = items(n),
            total = sum(lines, 'total'),
            done = sum(lines, 'delivered');
          return (
            <article className="need-card" key={n.id}>
              <Link to={base + '/' + slug(cat) + '/' + n.id}>
                <Art name={requestImage(n)} />
                <div>
                  <small>
                    {cat} · {n.priority || 'normal'} priority
                  </small>
                  <h3>
                    {lines.map((i) => i.name).join(', ')} needed in {n.location.area}
                  </h3>
                  <p>{loc(n.location)}</p>
                  <Progress done={done} total={total} />
                  <p>
                    {done}/{total} delivered · {sum(lines, 'outstanding')} open
                  </p>
                  <small>
                    {done === total
                      ? 'Fulfilled'
                      : lines.map((i) => i.status.replaceAll('_', ' ')).join(' · ')}
                  </small>
                </div>
              </Link>
              <SaveRequest id={n.id} className="save" />
            </article>
          );
        })}
      </div>
      {!shown.length && <p className="notice">No requests match these filters.</p>}
    </>
  );
}
function Detail({ need, cat }: { need: Need; cat: Category }) {
  const lines = need.items.filter((i) => group(i) === cat);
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
          {success} <Link to={'/requests/'+need.id}>View request →</Link>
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
                {o.location.area} · {o.name}
              </strong>
              <small>
                {o.available} available ·{' '}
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
