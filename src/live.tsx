import {createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren} from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {api, ApiError, hasSession, message, type Need, type Profile, type RequestInput} from './api';

import {findCity, type Coordinates} from './places';

const Live = createContext<{
  signedIn: boolean;
  syncSession: () => void;
  refresh: () => void;
  version: number;
  draft: RequestInput | null;
  setDraft: (draft: RequestInput | null) => void;
  assistantPage: {path:string; context:string} | null;
  setAssistantPage: (page:{path:string; context:string} | null) => void;
}>({signedIn: false, syncSession: () => {}, refresh: () => {}, version: 0, draft: null, setDraft: () => {},
  assistantPage:null, setAssistantPage:()=>{}});
const CurrentProfile = createContext<{data?: Profile; error?: string; loading: boolean}>({loading: false});

export function LiveProvider({children}: PropsWithChildren) {
  const [signedIn, setSignedIn] = useState(hasSession);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState<RequestInput | null>(null);
  const [assistantPage,setAssistantPage]=useState<{path:string;context:string}|null>(null);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const syncSession = useCallback(() => {
    setSignedIn(hasSession());
    setSessionVersion(value => value + 1);
    refresh();
  }, [refresh]);
  return <Live.Provider value={{signedIn, syncSession, refresh, version, draft, setDraft, assistantPage, setAssistantPage}}><ProfileProvider key={sessionVersion}>{children}</ProfileProvider></Live.Provider>;
}

export const useLive = () => useContext(Live);

export function useAssistantPageContext(context:string) {
  const {pathname}=useLocation();
  const {setAssistantPage}=useLive();
  useEffect(()=>{
    setAssistantPage({path:pathname,context});
    return ()=>setAssistantPage(null);
  },[pathname,context,setAssistantPage]);
}

export function useRemote<T>(path: string | null, pollMs?: number) {
  const {version, signedIn, syncSession} = useLive();
  const [state, setState] = useState<{path: string; signedIn: boolean; data?: T; error?: string}>();
  const [poll,setPoll]=useState(0);
  useEffect(()=>{
    if(!path||!pollMs)return;
    const timer=window.setInterval(()=>{if(!document.hidden)setPoll(value=>value+1)},pollMs);
    return ()=>window.clearInterval(timer);
  },[path,pollMs]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, {signal: controller.signal}).then(data => {
      if (!controller.signal.aborted) setState({path, signedIn, data});
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401 && signedIn && !hasSession()) syncSession();
      setState({path, signedIn, error: message(error)});
    });
    return () => controller.abort();
  }, [path, version, signedIn, syncSession,poll]);
  const visible = state?.path === path && state.signedIn === signedIn ? state : undefined;
  return {...visible, loading: Boolean(path && !visible)};
}

function ProfileProvider({children}: PropsWithChildren) {
  const {signedIn} = useLive();
  const profile = useRemote<Profile>(signedIn ? '/profile' : null);
  return <CurrentProfile.Provider value={profile}>{children}</CurrentProfile.Provider>;
}

export const useProfile = () => useContext(CurrentProfile);

export function useAction() {
  const {refresh, signedIn, syncSession} = useLive();
  const navigate = useNavigate();
  const {pathname, search} = useLocation();
  const inProgress = useRef(false);
  const operation = useRef<{signature: string; key: string} | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const requireSignIn = () => {
    if (!signedIn) navigate('/signin?next=' + encodeURIComponent(pathname + search));
    return signedIn;
  };
  async function run<T>(path: string, method: 'POST' | 'PATCH', body: unknown, reload = true) {
    if (inProgress.current || !requireSignIn()) return;
    inProgress.current = true;
    setPending(true);
    setError('');
    const signature = JSON.stringify({path, method, body});
    if (operation.current?.signature !== signature) operation.current = {signature, key: crypto.randomUUID()};
    try {
      const data = await api<T>(path, {method, body, key: operation.current.key});
      operation.current = null;
      if (reload) refresh();
      return data;
    } catch (failure) {
      let description = message(failure);
      if (failure instanceof ApiError) {
        if (failure.status === 401) syncSession();
        if (failure.status === 409) {
          refresh();
          const available = failure.payload.outstanding ?? failure.payload.offerAvailable;
          if (typeof available === 'number') description += ' ' + available + ' available now.';
        }
      }
      setError(description);
    } finally {
      inProgress.current = false;
      setPending(false);
    }
  }
  return {pending, error, setError, run, requireSignIn};
}

// Errors show as short red text where they happen and take no space otherwise.
export function ErrorText({error}: {error?: string}) {
  return error ? <p className="error-text" role="alert">{error}</p> : null;
}

export function Status({loading, error}: {loading?: boolean; error?: string}) {
  if (error) return <ErrorText error={error}/>;
  return loading ? <p className="notice" role="status">Loading…</p> : null;
}

export function useCityCenter(city: string, enabled: boolean) {
  const [result, setResult] = useState<{city: string; point?: Coordinates; error?: string}>();
  useEffect(() => {
    if (!city || !enabled) return;
    const controller = new AbortController();
    findCity(city, controller.signal).then(point => {
      if (!controller.signal.aborted) setResult({city, point});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({city, error: 'Could not find the city centre. Use your location or choose Whole city.'});
    });
    return () => controller.abort();
  }, [city, enabled]);
  return result?.city === city ? result : undefined;
}

export function useNearby(city: string, radius?: number, origin?: Coordinates, category?: string,
  filters?: {priority: string; beneficiary: string; outstanding: boolean}) {
  const params = new URLSearchParams({city});
  if (radius !== undefined && origin) {
    params.delete('city');
    params.set('radius', String(radius));
    params.set('latitude', String(origin.latitude));
    params.set('longitude', String(origin.longitude));
  }
  if (category) params.set('category', category);
  if (filters?.priority) params.set('priority', filters.priority);
  if (filters?.beneficiary) params.set('beneficiary', filters.beneficiary);
  if (filters?.outstanding) params.set('outstanding', 'true');
  return useRemote<Need[]>(city && (radius === undefined || origin) ? '/requests/nearby?' + params : null);
}
