import {cognito} from './cognito';

export type Location = {
  latitude: number;
  longitude: number;
  area: string;
  city: string;
  state?: string;
  address?: string;
  landmark?: string;
};

export type Item = {
  id: string;
  category: string;
  name: string;
  specifications?: string;
  total: number;
  outstanding: number;
  reserved: number;
  received: number;
  delivered: number;
  status: string;
  quantityUnspecified?: boolean;
};

export type Need = {
  hasPhoto?: boolean;
  photoUrl?: string;
  id: string;
  description: string;
  beneficiary: string;
  beneficiaryCount?: number | null;
  requiredBy?: string | null;
  additionalInfo?: string;
  contactPhone?: string;
  location: Location;
  urgent: boolean;
  priority?: 'urgent' | 'high' | 'normal';
  weather?: Forecast | null;
  organisationId: string | null;
  mine: boolean;
  fulfilled: boolean;
  distance?: number | null;
  items: Item[];
};

export type Forecast = {
  temperature: number;
  forecastMinimum: number;
  windSpeed: number;
  rainfall: number;
  stale: boolean;
};

export type DemandGroup = {
  id: string;
  category: string;
  area: string;
  city: string;
  latitude: number;
  longitude: number;
  requestCount: number;
  requestIds: string[];
  outstanding: number;
  radius: number;
  forecastMinimum: number | null;
};

export type Organisation = {id:string;name:string;type?:string;description?:string;contact?:string;
  location?:Location;city?:string;collectionHours?:string;categories?:string[]};
export type NearbyOffer = {id: string; name: string; category: string; location: Location; available: number};

export type Opportunity = {
  id: string;
  organisationId: string;
  organisationName: string;
  title: string;
  description: string;
  category: string;
  location: Location;
  startsAt: string;
  endsAt: string;
  volunteersRequired: number | null;
  interestedCount: number;
  requirements: string;
  contact: string;
  status: string;
  interested?: boolean;
};

export type ImpactData = {
  requestsSubmitted: number;
  requestsFulfilled: number;
  resourcesDistributed: number;
  outstanding: number;
  organisationActivities: number;
  animalCasesCompleted: number;
  contributors: number;
  peopleHelped: number;
  animalsHelped: number;
  blanketsGiven: number;
  mealsShared: number;
  series: {label: string; value: number}[];
};

export type Extraction = {
  summary:string; questions:string[]; beneficiary:string; locationHint:string;
  urgent?:boolean; beneficiaryCount?:number; requiredBy?:string;
  items:{category:string; name:string; quantity:number|null; specifications?:string}[];
};
// The assistant only chats: a reply and buttons to pages the backend found. draft is never sent any more;
// it stays optional for forms that still read an older reply from navigation state.
export type AssistantReply = {
  message:string;
  links?: {label:string; path:string}[];
  dataAsOf?:string;
  draft?:Extraction|null;
};

export type Resource = {category: string; name: string; quantity: number; specifications?: string};
export type OfferResource = Resource & {condition: 'New' | 'Gently used'};
export type RequestInput = {
  photoKey?: string;
  photoPublic?: boolean;
  beneficiary: string;
  description: string;
  requiredBy?: string | null;
  availability?: string;
  urgent: boolean;
  location: Location;
  contact: string;
  additionalInfo?: string;
  beneficiaryCount?: number | null;
  items: Resource[];
};

export type Offer = {
  hasPhoto?: boolean;
  mine?: boolean;
  id: string;
  name: string;
  category: string;
  specifications?: string;
  total: number;
  available: number;
  condition: OfferResource['condition'] | null;
  location: Location;
  availableFrom: string | null;
  availableUntil: string | null;
  delivery: 'personal' | 'drop_off' | 'pickup';
  organisationId: string | null;
  instructions?: string;
  contact?: string;
  status: string;
};

export type Match = {
  itemId: string;
  requestId: string;
  name: string;
  category: string;
  area: string;
  outstanding: number;
  quantity: number;
  distance: number;
  reasons: string[];
};

export type Allocation = {
  matchType?: string;
  collectionStatus?: string | null;
  collectionMethod?: string | null;
  item?: {id:string; name:string; category:string; total:number; delivered:number; outstanding:number; quantityUnspecified?:boolean};
  location?: Location;
  id: string;
  itemId: string;
  requestId: string;
  offerId?: string | null;
  quantity: number;
  reserved: number;
  delivered: number;
  pending: number;
  received: number;
  status: string;
  deliveryTime: string | null;
  mine: boolean;
  coordinator: boolean;
  canSubmit: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  canReceive: boolean;
};

export type Preferences = {language: string; radius: string; voice: string; nearby: boolean; messages: boolean; rewards: boolean};
export type Profile = {id: string; name: string; email: string; phone: string; city: string; state?: string; photoUrl?: string; preferences: Partial<Preferences>; saved: string[]; organisationId: string | null};
export type RewardsData = {
  points: number;
  items: number;
  blankets: number;
  requestsHelped: number;
  casesReported: number;
  donationsByCategory: {category: string; quantity: number}[];
  badges: string[];
  name: string;
  lastDelivery: string | null;
  certificateAvailable: boolean;
};

const apiOrigin = (import.meta.env.VITE_WARMCONNECT_API_URL || '/api').replace(/\/$/, '');
const cognitoDomain = (import.meta.env.VITE_COGNITO_DOMAIN || '').replace(/\/$/, '');
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID || '';
const sessionKey = 'warmconnect.session';
const flowKey = 'warmconnect.sign-in';
const callback = () => location.origin + '/signin/callback';

type TokenResult = {access_token: string; refresh_token?: string; expires_in: number};
type Session = {access: string; refresh?: string; expires: number; local?: boolean; native?: boolean; guest?: boolean};
type Flow = {state: string; verifier: string; returnTo: string};

export const cognitoEnabled = Boolean(clientId);
export const localAuth = import.meta.env.DEV && import.meta.env.VITE_WARMCONNECT_LOCAL_AUTH === 'true'
  && ['localhost', '127.0.0.1'].includes(location.hostname);
export const guestAuth = import.meta.env.DEV ? import.meta.env.VITE_WARMCONNECT_GUEST_AUTH === 'true'
  : import.meta.env.VITE_WARMCONNECT_GUEST_AUTH !== 'false';

export class ApiError extends Error {
  status: number;
  payload: Record<string, unknown>;

  constructor(status: number, payload: Record<string, unknown>) {
    super(typeof payload.message === 'string' ? payload.message : 'WarmConnect could not complete the request.');
    this.status = status;
    this.payload = payload;
  }
}

export const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';

function getSession(): Session | null {
  try {
    const saved: Session | null = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
    return (saved?.local && !localAuth) || (saved?.guest && !guestAuth) ? null : saved;
  } catch {
    return null;
  }
}

export function hasSession() {
  return getSession() !== null;
}

export function isGuestSession() {
  return Boolean(getSession()?.guest);
}

function setSession(value: Session | null) {
  if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
  else sessionStorage.removeItem(sessionKey);
}

export function signInLocally(role: 'reporter' | 'donor' | 'donor-two' | 'ngo') {
  if (!localAuth) throw new Error('Local accounts are unavailable.');
  setSession({access: 'local-' + role, expires: Number.MAX_SAFE_INTEGER, local: true});
}

export async function signInAsGuest(role: 'user' | 'ngo') {
  if (!guestAuth) throw new Error('Guest demo access is unavailable.');
  const demo = await api<{accessToken: string; expiresAt: number}>('/guest/session', {method: 'POST', body: {role}});
  setSession({access: demo.accessToken, expires: demo.expiresAt, guest: true});
}

export function safeReturnPath(value:string|null){
  if(!value?.startsWith('/'))return '/home';
  try{
    const target=new URL(value,location.origin);
    return target.origin===location.origin?target.pathname+target.search+target.hash:'/home';
  }catch{return '/home'}
}

export type PasswordChallenge = {username: string; session: string};

export async function signIn(email: string, password: string, challenge?: PasswordChallenge) {
  const result = challenge
    ? await cognito('RespondToAuthChallenge', {ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: challenge.session,
      ChallengeResponses: {USERNAME: challenge.username, NEW_PASSWORD: password}})
    : await cognito('InitiateAuth', {AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: {USERNAME: email, PASSWORD: password}});
  if (result.ChallengeName === 'NEW_PASSWORD_REQUIRED' && result.Session) {
    return {username: result.ChallengeParameters?.USER_ID_FOR_SRP || result.ChallengeParameters?.USERNAME || email, session: result.Session};
  }
  const tokens = result.AuthenticationResult;
  if (!tokens?.AccessToken) throw new Error('Cognito requested an additional sign-in step. Contact the WarmConnect team.');
  setSession({access: tokens.AccessToken, refresh: tokens.RefreshToken, expires: Date.now() + tokens.ExpiresIn * 1000, native: true});
}

async function exchange(params: URLSearchParams) {
  params.set('client_id', clientId);
  const result = await fetch(cognitoDomain + '/oauth2/token', {method: 'POST', body: params});
  if (!result.ok) throw new Error('Your sign-in session expired. Please sign in again.');
  const tokens: TokenResult = await result.json();
  return tokens;
}

let callbackPromise: Promise<string> | undefined;
export function finishSignIn() {
  if (callbackPromise) return callbackPromise;
  callbackPromise = (async () => {
    const search = new URLSearchParams(location.search);
    const flow: Flow | null = JSON.parse(sessionStorage.getItem(flowKey) || 'null');
    sessionStorage.removeItem(flowKey);
    const code = search.get('code');
    if (!flow || !code || search.get('state') !== flow.state) {
      throw new Error('This sign-in link expired. Please sign in again.');
    }
    const token = await exchange(new URLSearchParams({grant_type: 'authorization_code', code,
      redirect_uri: callback(), code_verifier: flow.verifier}));
    setSession({access: token.access_token, refresh: token.refresh_token, expires: Date.now() + token.expires_in * 1000});
    return safeReturnPath(flow.returnTo);
  })();
  return callbackPromise;
}

export function signOut() {
  const session = getSession();
  setSession(null);
  if (session?.native && session.refresh) {
    void cognito('RevokeToken', {Token: session.refresh}).catch(() => {});
  } else if (session && !session.local && !session.native && !session.guest && cognitoDomain) {
    location.assign(cognitoDomain + '/logout?' + new URLSearchParams({client_id: clientId, logout_uri: location.origin + '/signin'}));
  }
}

let refreshPromise: Promise<string> | undefined;
async function accessToken() {
  const session = getSession();
  if (!session) return null;
  if (Date.now() < session.expires - 15000) return session.access;
  if (!session.refresh) {
    setSession(null);
    throw new ApiError(401, {message: 'Your session expired. Please sign in again.'});
  }
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        let token: TokenResult;
        if (session.native) {
          const {AuthenticationResult: result} = await cognito('InitiateAuth', {AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: {REFRESH_TOKEN: session.refresh}});
          if (!result?.AccessToken) throw new Error('Your session expired. Please sign in again.');
          token = {access_token: result.AccessToken, refresh_token: result.RefreshToken, expires_in: result.ExpiresIn};
        } else {
          token = await exchange(new URLSearchParams({grant_type: 'refresh_token', refresh_token: session.refresh!}));
        }
        if (getSession()?.access !== session.access) throw new Error('The sign-in session changed.');
        setSession({...session, access: token.access_token, refresh: token.refresh_token || session.refresh,
          expires: Date.now() + token.expires_in * 1000});
        return token.access_token;
      } catch (error) {
        if (getSession()?.access === session.access) setSession(null);
        throw error;
      } finally {
        refreshPromise = undefined;
      }
    })();
  }
  return refreshPromise;
}

type Options = {method?: 'POST' | 'PATCH'; body?: unknown; key?: string; signal?: AbortSignal};

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const guest = isGuestSession();
  const token = await accessToken();
  const headers: Record<string, string> = {Accept: 'application/json'};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (options.method) {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = options.key || crypto.randomUUID();
  }
  let response: Response;
  try {
    response = await fetch(apiOrigin + (guest ? '/guest' : '') + path, {method: options.method, headers, cache: 'no-store',
      body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: options.signal});
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error('Could not reach WarmConnect. Check your connection and try again.');
  }
  const data = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || data === null) {
    if (guest && response.status === 401 && getSession()?.access === token) setSession(null);
    throw new ApiError(response.status, data || {message: 'WarmConnect is temporarily unavailable.'});
  }
  return data;
}

export async function uploadMedia(path:string, file:Blob) {
  const contentType=file.type.split(';',1)[0];
  const upload=await api<{url:string;key:string;method?:'PUT';headers?:Record<string,string>;fields?:Record<string,string>}>(path,{
    method:'POST',body:{contentType,size:file.size},
  });
  if(upload.method==='PUT'){
    let result:Response;
    try {
      result=await fetch(upload.url,{method:'PUT',headers:upload.headers,body:file,redirect:'error'});
    } catch {
      throw new Error('Could not reach private image storage. Try again or remove the attachment.');
    }
    if(!result.ok)throw new Error('Could not upload this file. Try again or remove the attachment.');
    return upload.key;
  }
  if(!upload.fields)throw new Error('WarmConnect did not return an upload form.');
  const form=new FormData();
  for(const [key,value] of Object.entries(upload.fields))form.append(key,value);
  form.append('file',file,'warmconnect-upload');
  const result=await fetch(upload.url,{method:'POST',body:form});
  if(!result.ok)throw new Error('Could not upload this file. Try again or remove the attachment.');
  return upload.key;
}

export const categories = ['Blankets', 'Food', 'Clothes', 'Shelter', 'Animal bedding', 'Animal assistance', 'Volunteering', 'Medical assistance'];
export const formatTime = (value: string | null) => value ? new Date(value).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : '';
