import {useEffect,useState} from 'react';
import {Link,NavLink,Navigate,Outlet,Route,Routes,useLocation,useNavigate} from 'react-router-dom';
import {ArrowRight,ArrowUpRight,Bell,Compass,Heart,Home,MapPin,Menu,MessageCircle,Sparkles,UserRound,X,Sun,ArrowLeft,LogOut} from 'lucide-react';
import SmartMatching from './SmartMatching';
import {Art,Brand,Store} from './shared';
import {RequestForm,Review,Discover,Detail,Offer,Donate,Track,Contribution,Commitment,Ngo,Pickup,Distribution,Coordination} from './Flows';
import {Assistant,VoiceUpdate,Chats,Conversation,MyRequests,Confirm,Impact,Rewards,Certificate,Profile,Notifications,Settings} from './Community';

import {cognitoEnabled,finishSignIn,localAuth,message,safeReturnPath,signIn,signInLocally,signOut,type ImpactData} from './api';
import {LiveProvider,Status,useCityCenter,useLive,useNearby,useProfile,useRemote} from './live';
import {browsingCity,browsingPlace,rememberPlace,type BrowsePlace} from './places';
import PlaceSearch from './PlaceSearch';
import {LiveNeedCard,NearbyRadiusSelect} from './live-ui';
import {CreateOpportunity,Opportunities,OpportunityDetails} from './Activities';
import {ngoNav,ngoMobileNav,isNgoPage} from './ngo-navigation';

const nav=[['Home','/home',Home],['Nearby','/nearby',Compass],['Assistant','/ai',Sparkles],['Chats','/chats',MessageCircle],['Profile','/profile',UserRound]] as const;
const actions=[['Request help','For yourself or someone else','blanket','/request'],['Offer help','Give winter essentials','offer','/offer']];
function Header({ngo}:{ngo:boolean}){
  const {pathname}=useLocation();
  const {data:profile}=useProfile();
  const {signedIn,syncSession,setDraft}=useLive();
  const go=useNavigate();
  const [menu,setMenu]=useState(false);
  useEffect(()=>setMenu(false),[pathname]);
  const links=[['Nearby requests','/nearby'],['Community impact','/impact']];
  return <><header className={ngo?'ngo-header':undefined}><div className="bar"><Brand to={ngo?'/ngo':'/'}/>
    <nav className="topnav" aria-label="Main navigation">{ngo?ngoNav.map(([label,path])=><NavLink key={path} to={path} end={path==='/ngo'}>{label}</NavLink>):<><NavLink to="/home">Home</NavLink>{links.map(([label,path])=><NavLink key={path} to={path}>{label}</NavLink>)}</>}</nav>
    <div className="bar-tools">
      <Link aria-label="Chats" title="Chats" className="circle header-chats" to="/chats"><MessageCircle size={18}/></Link>
      <Link aria-label="Notifications" className="circle" to="/notifications"><Bell size={18}/></Link>
      <Link className="avatar" to="/profile" aria-label="Profile"><Art name={profile?.photoUrl||'profile'} alt="Profile photo"/></Link>
      {signedIn&&<button className="inline logout" aria-label="Logout" onClick={()=>{signOut();setDraft(null);syncSession();go('/signin',{replace:true})}}><LogOut size={17}/><span>Logout</span></button>}
      <button className="hamb" aria-label="Toggle navigation" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button>
    </div>
  </div></header>{menu&&<nav className="dropdown" aria-label="Menu navigation">{(ngo?ngoNav:[...links,['Settings','/settings']]).map(([label,path])=><Link key={path} to={path}>{label}<ArrowUpRight size={16}/></Link>)}</nav>}</>;
}
function Dashboard({intro=false}:{intro?:boolean}){const {data:profile,loading}=useProfile();const {signedIn}=useLive();const city=browsingCity(profile,signedIn);const [chosen,setChosen]=useState<{account:string;place:BrowsePlace}>();const account=profile?.id||'guest';const selected=chosen?.account===account?chosen.place:browsingPlace(profile);const [range,setRadius]=useState<number|'city'>();const radius=range==='city'?undefined:range??(selected?10:undefined);const center=useCityCenter(city,radius!==undefined&&!selected);const nearby=useNearby(city,radius,selected||center?.point);const impact=useRemote<ImpactData>('/impact');return <><section className="hero"><div className="hero-copy"><span className="kicker"><i/> COMMUNITY WINTER DRIVE <span>/</span> INDIA</span><h1>Share warmth<span className="dot">.</span><br/><em>Spread kindness.</em></h1><p>Find help or lend a hand to people and animals in your neighbourhood this winter.</p><div className="hero-links"><Link className="btn" to={intro?'/signin':'/offer'}>{intro?'Get started':'Offer help'}<ArrowRight size={18}/></Link><Link className="inline" to="/nearby">Explore nearby <ArrowUpRight size={15}/></Link></div></div><figure className="hero-scene"><div className="scene-sun"/><Art name="scene" alt="Neighbours sharing blankets in front of Jaipur’s Hawa Mahal"/><figcaption><span><MapPin size={13}/> JAIPUR, INDIA</span><Heart size={15}/></figcaption></figure></section><section className="ways"><div className="section-title"><h2>Ways to help</h2><Sun size={22}/></div><div className="actions">{actions.map(([title,sub,img,path])=><Link key={title} to={path}><Art name={img}/><span><b>{title}</b><small>{sub}</small></span><ArrowUpRight size={16}/></Link>)}</div></section><section><div className="section-title"><div><span className="kicker"><i/> {city||'IN YOUR AREA'}</span><h2>Nearby requests</h2></div><div className="nearby-tools">{city&&<NearbyRadiusSelect value={radius} set={value=>setRadius(value??'city')}/>}<Link className="inline" to={radius===undefined?'/nearby':'/nearby?radius='+radius}>View all <ArrowRight size={16}/></Link></div></div>{!loading&&<PlaceSearch label="Explore location" selected={selected?.label||city} onSelect={place=>{setChosen({account,place:rememberPlace(place,profile)});setRadius(10)}}/>}<Status loading={nearby.loading||Boolean(city&&radius!==undefined&&!selected&&!center)} error={nearby.error||(radius!==undefined?center?.error:undefined)}/>{nearby.data?.length===0&&<p>No requests in {city} yet.</p>}<div className="near-grid">{nearby.data?.slice(0,2).map(need=><LiveNeedCard key={need.id} need={need}/>)}<aside className="impact-card"><Sun size={32}/><span className="kicker">COMMUNITY IMPACT</span><strong>{impact.data?.peopleHelped.toLocaleString() ?? "?"}</strong><p>people helped this winter</p><Link to="/impact">See community impact <ArrowUpRight size={15}/></Link></aside></div></section></>}
function Signin(){
  const go=useNavigate();
  const {search}=useLocation();
  const {signedIn,syncSession}=useLive();
  const [email,setEmail]=useState('');
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const next=new URLSearchParams(search).get('next');
  const destination=safeReturnPath(next);
  return <div className="login"><section>
    <Link className="back" to="/"><ArrowLeft size={16}/> Back</Link><Art name="heart"/><h1>Welcome</h1><p>Sign in or create an account</p>
    {signedIn?<Link className="btn" to={destination}>Continue <ArrowRight size={16}/></Link>:
      <form onSubmit={async e=>{e.preventDefault();setPending(true);setError('');try{await signIn(email,destination)}catch(failure){setError(message(failure));setPending(false)}}}>
        <label>Email address<input required type="email" autoComplete="email" placeholder="Enter your email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <button className="btn" disabled={pending||!cognitoEnabled}>Continue <ArrowRight size={16}/></button>
      </form>}
    {!cognitoEnabled&&!signedIn&&<p className="notice">Email sign-in will be available after AWS configuration.</p>}
    {localAuth&&<div className="stack"><p className="notice">Local test accounts</p>{(['reporter','donor','donor-two','ngo'] as const).map(role=>
      <button key={role} className="btn secondary" onClick={()=>{signInLocally(role);syncSession();go(destination)}}>Continue as {role}</button>)}</div>}
    <Status error={error}/>
    <button className="inline" onClick={()=>go('/home')}>Explore as guest <ArrowUpRight size={16}/></button>
  </section><Art name="winter" alt="WarmConnect community illustration"/></div>
}

function AuthCallback(){
  const go=useNavigate();
  const {syncSession}=useLive();
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    finishSignIn().then(next=>{if(active){syncSession();go(next,{replace:true})}}).catch(failure=>{if(active)setError(message(failure))});
    return ()=>{active=false};
  },[go,syncSession]);
  return <section className="panel stack"><h1>Signing in</h1><Status loading={!error} error={error}/>{error&&<Link className="btn" to="/signin">Try sign-in again</Link>}</section>
}

function OrganisationOnly(){
  const {signedIn}=useLive();
  const profile=useProfile();
  const {pathname,search}=useLocation();
  if(!signedIn)return <Navigate to={'/signin?next='+encodeURIComponent(pathname+search)} replace/>;
  if(profile.loading)return <Status loading/>;
  if(profile.error)return <section className="panel stack"><h1>Account unavailable</h1><Status error={profile.error}/><Link to="/home">Return home</Link></section>;
  return profile.data?.organisationId?<Outlet/>:<Navigate to="/home" replace/>;
}

function Site(){const {pathname,search,state}=useLocation();const {assistantPage,signedIn,syncSession,setDraft}=useLive();const profile=useProfile();const ngo=Boolean(signedIn&&profile.data?.organisationId);const page=pathname==='/ai'?(state?.page||'/ai'):assistantPage?.path===pathname?assistantPage.context:pathname+search;useEffect(()=>{window.scrollTo(0,0);document.title=(document.querySelector('h1')?.textContent||'Community')+' · WarmConnect'},[pathname]);
  if(signedIn&&!profile.data&&pathname!=='/signin/callback')return <main className="wrap"><section className="panel stack"><h1>{profile.error?'Account unavailable':'Loading your account'}</h1><Status {...profile}/>{profile.error&&<button className="btn secondary" onClick={()=>{signOut();setDraft(null);syncSession()}}>Logout</button>}</section></main>;
  if(ngo&&pathname!=='/signin/callback'&&!isNgoPage(pathname))return <Navigate to="/ngo" replace/>;
  const legacyTab=pathname==='/ngo'?new URLSearchParams(search).get('tab'):null;
  if(ngo&&legacyTab==='Requests')return <Navigate to="/ngo/requests" replace/>;
  if(ngo&&legacyTab?.toLowerCase()==='grouped demand')return <Navigate to="/ngo/grouped-demand" replace/>;
  return <><Header ngo={ngo}/><main className="wrap"><Routes>
<Route path="/" element={<Dashboard intro/>}/><Route path="/home" element={<Dashboard/>}/><Route path="/signin" element={<Signin/>}/><Route path="/signin/callback" element={<AuthCallback/>}/>
<Route path="/request" element={<RequestForm/>}/><Route path="/report" element={<Navigate to="/request" replace/>}/><Route path="/review" element={<Review/>}/>
<Route path="/nearby" element={<Discover/>}/><Route path="/map" element={<Discover map/>}/><Route path="/requests/:id" element={<Detail/>}/><Route path="/requests/:id/coordination" element={<Coordination/>}/>
<Route path="/offer" element={<Offer/>}/><Route path="/donate" element={<Donate/>}/><Route path="/donations/track" element={<Track/>}/>
<Route path="/volunteer" element={<Discover volunteer key="volunteer"/>}/><Route path="/pledge/:id" element={<Contribution/>}/><Route path="/commitment" element={<Commitment/>}/>
<Route element={<OrganisationOnly/>}><Route path="/ngo" element={<Ngo section="Donations"/>}/><Route path="/ngo/requests" element={<Ngo section="Requests"/>}/><Route path="/ngo/smart-matching/:category?/:requestId?" element={<SmartMatching/>}/><Route path="/ngo/grouped-demand" element={<Navigate to="/ngo/smart-matching" replace/>}/><Route path="/pickup" element={<Pickup/>}/><Route path="/opportunities/new" element={<CreateOpportunity/>}/></Route><Route path="/distribution" element={<Distribution/>}/>
<Route path="/ai" element={<Assistant/>}/><Route path="/ai/update" element={<VoiceUpdate/>}/><Route path="/chats/:who" element={<Conversation/>}/>
<Route path="/chats" element={<Chats/>}/><Route path="/my-requests" element={<MyRequests/>}/><Route path="/confirm" element={<Confirm/>}/>
<Route path="/impact" element={<Impact/>}/><Route path="/rewards" element={<Rewards/>}/><Route path="/certificate" element={<Certificate/>}/>
<Route path="/opportunities" element={<Opportunities/>}/><Route path="/opportunities/:id" element={<OpportunityDetails/>}/>
<Route path="/profile" element={<Profile/>}/><Route path="/notifications" element={<Notifications/>}/><Route path="/settings" element={<Settings/>}/>
<Route path="*" element={<Navigate to="/" replace/>}/></Routes></main><footer className={ngo?'ngo-footer':undefined}><Brand to={ngo?'/ngo':'/'}/><span>Community preview · Jaipur</span></footer><NavLink className="assistant-fab" to="/ai" state={{page}} aria-label="AI assistant" title="AI assistant"><Sparkles size={28}/></NavLink><nav className={'mobile-nav'+(ngo?' ngo-mobile-nav':'')} aria-label="Mobile navigation">{(ngo?ngoMobileNav:nav).map(([title,path,Icon])=><NavLink key={path} to={path} end={path==='/ngo'} state={path==='/ai'?{page}:undefined}><Icon size={20}/>{title}</NavLink>)}</nav></>}
export default function App(){
  const [msg,notify]=useState('');
  useEffect(()=>{
    if(!msg)return;
    const timeout=setTimeout(()=>notify(''),3600);
    return ()=>clearTimeout(timeout);
  },[msg]);
  return <Store.Provider value={{notify}}><LiveProvider><Site/></LiveProvider>
    {msg&&<div className="toast" role="status">{msg}</div>}
  </Store.Provider>;
}
