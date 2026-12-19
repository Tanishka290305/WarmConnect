import {api, type Location} from './api';

export type Coordinates = {latitude: number; longitude: number};
export type PlaceSuggestion = {id: string; label: string};

export const searchRadii = [1, 2, 5, 10, 20, 25, 50, 100];
export const wholeCity = 'Whole city';

type BrowseProfile = {id: string; city: string};
export type BrowsePlace = Coordinates & {city: string; label: string};

function browseKey(profile?: BrowseProfile) {
  return 'warmconnect.place.' + (profile?.id || 'guest');
}

export function browsingPlace(profile?: BrowseProfile): BrowsePlace | undefined {
  const saved = sessionStorage.getItem(browseKey(profile));
  return saved ? JSON.parse(saved) as BrowsePlace : undefined;
}

export function rememberPlace(place: Location, profile?: BrowseProfile): BrowsePlace {
  const {latitude, longitude, city, area, state} = place;
  const selected = {latitude, longitude, city, label: [...new Set([area, city, state].filter(Boolean))].join(', ')};
  sessionStorage.setItem(browseKey(profile), JSON.stringify(selected));
  return selected;
}

export function browsingCity(profile?: BrowseProfile, signedIn = false) {
  if (signedIn && !profile) return '';
  return browsingPlace(profile)?.city || profile?.city.trim() ||
    sessionStorage.getItem('warmconnect.city.' + (profile?.id || 'guest')) || '';
}

export function searchPlaces(query: string, signal: AbortSignal) {
  return api<PlaceSuggestion[]>('/places/search?' + new URLSearchParams({q: query}), {signal});
}

export function getPlace(id: string, signal: AbortSignal, preview = false) {
  const params = new URLSearchParams({id});
  if (preview) params.set('preview', 'true');
  return api<Location>('/places/details?' + params, {signal});
}

export function reversePlace(point: Coordinates, signal: AbortSignal) {
  return api<Location>('/places/reverse', {method: 'POST', body: point, signal});
}

export function readCurrentPosition(signal: AbortSignal): Promise<Coordinates> {
  signal.throwIfAborted();
  const gps = navigator.geolocation;
  if (!gps) return Promise.reject(new Error('Location access is unavailable. Search for a place instead.'));
  return new Promise((resolve, reject) => {
    let watch: number | undefined;
    let coarseReading = false;
    const timeout = window.setTimeout(() => {
      stop();
      reject(new Error(coarseReading
        ? 'Your device location is too approximate. Try again or search for a place.'
        : 'Could not get your current location. Try again or search for a place.'));
    }, 12000);
    function stop() {
      window.clearTimeout(timeout);
      if (watch !== undefined) gps.clearWatch(watch);
      signal.removeEventListener('abort', cancel);
    }
    function cancel() {
      stop();
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, {once: true});
    watch = gps.watchPosition(({coords}) => {
      if (!(coords.accuracy <= 100)) {
        coarseReading = true;
        return;
      }
      stop();
      resolve({latitude: coords.latitude, longitude: coords.longitude});
    }, failure => {
      if (failure.code !== 1) return;
      stop();
      reject(new Error('Location permission was denied. Allow it in your browser or search for a place.'));
    }, {enableHighAccuracy: true, maximumAge: 0, timeout: 12000});
  });
}

export async function findCity(city: string, signal: AbortSignal) {
  const results = await searchPlaces(city, signal);
  const name = city.split(',')[0].trim().toLowerCase();
  const candidate = results.find(result => result.label.split(',')[0].trim().toLowerCase() === name);
  if (!candidate) throw new Error('Search for a location to use as your starting point.');
  return getPlace(candidate.id, signal, true);
}
