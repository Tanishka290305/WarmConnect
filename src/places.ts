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

export async function findCity(city: string, signal: AbortSignal) {
  const results = await searchPlaces(city, signal);
  const name = city.split(',')[0].trim().toLowerCase();
  const candidate = results.find(result => result.label.split(',')[0].trim().toLowerCase() === name);
  if (!candidate) throw new Error('Search for a location to use as your starting point.');
  return getPlace(candidate.id, signal, true);
}
