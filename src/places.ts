import {citiesByState} from './india-locations';

export type Coordinates = {latitude: number; longitude: number};

export const searchRadii = [1, 2, 5, 10, 20, 25, 50, 100];
export const wholeCity = 'Whole city';

export function browsingCity(profile?: {id: string; city: string}, signedIn = false) {
  if (signedIn && !profile) return '';
  return profile?.city.trim() || sessionStorage.getItem('warmconnect.city.' + (profile?.id || 'guest')) || '';
}

type PhotonFeature = {
  geometry: {coordinates: [number, number]};
  properties: Partial<Record<'name' | 'street' | 'housenumber' | 'district' | 'locality' | 'city' | 'town' | 'village' | 'county' | 'state' | 'postcode' | 'countrycode' | 'type' | 'osm_value', string>>;
};

const geocoder = (import.meta.env.VITE_WARMCONNECT_GEOCODER_URL || 'https://photon.komoot.io').replace(/\/$/, '');

async function lookup(endpoint: string, params: URLSearchParams, signal: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${geocoder}/${endpoint}?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
    } catch (failure) {
      if (signal.aborted) throw failure;
      if (attempt === 0) continue;
      throw new Error('Place lookup could not connect.');
    }
    if (response.status >= 500 && attempt === 0) continue;
    if (!response.ok) throw new Error('Place lookup is unavailable.');
    const {features} = await response.json() as {features: PhotonFeature[]};
    return features.filter(feature => feature.properties.countrycode?.toUpperCase() === 'IN');
  }
  throw new Error('Place lookup is unavailable.');
}

export async function findCity(city: string, signal: AbortSignal) {
  const features = await lookup('api', new URLSearchParams({q: city, countrycode: 'IN', layer: 'city', limit: '15', lang: 'en'}), signal);
  const name = city.split(',')[0].trim().toLowerCase();
  const named = features.filter(({properties}) => properties.name?.toLowerCase() === name);
  const candidates = named.length ? named : features;
  const feature = candidates.find(({properties}) => properties.osm_value === 'city')
    || candidates.find(({properties}) => properties.osm_value === 'town')
    || candidates[0];
  if (!feature) throw new Error('City not found.');
  const [longitude, latitude] = feature.geometry.coordinates;
  return {latitude, longitude};
}

export async function addressAt({latitude, longitude}: Coordinates, signal: AbortSignal) {
  const [feature] = await lookup('reverse', new URLSearchParams({lat: String(latitude), lon: String(longitude), limit: '3', lang: 'en'}), signal);
  if (!feature) throw new Error('No address was found here.');
  const place = feature.properties;
  const state = Object.keys(citiesByState).find(name => name.toLowerCase() === place.state?.trim().toLowerCase()) || place.state || '';
  const cityName = place.city || place.town || place.village || (place.type === 'city' ? place.name : '') || place.county || '';
  const city = citiesByState[state]?.find(name => name.toLowerCase() === cityName.trim().toLowerCase()) || cityName;
  const area = place.locality || place.district || city;
  const street = [place.housenumber, place.street].filter(Boolean).join(' ');
  const address = [...new Set([place.name, street, area, city, state, place.postcode].filter(Boolean))].join(', ');
  return {city: city.slice(0, 150), area: area.slice(0, 150), state, address: address.slice(0, 250)};
}

export function browserLocation(): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location access is unavailable in this browser.'));
    navigator.geolocation.getCurrentPosition(
      ({coords}) => resolve({latitude: coords.latitude, longitude: coords.longitude}),
      () => reject(new Error('Could not access your location. Check your browser permissions.')),
      {timeout: 10000},
    );
  });
}
