import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ArrowRight,MapPin,Check,Package,Clock} from 'lucide-react';
import {Art,Heading,CTA,Choices,Count,Progress,Row,PhotoInput} from './shared';
import {categories,formatTime,message,uploadMedia,type Allocation,type AssistantReply,type DemandGroup,type Location,type Match,type NearbyOffer,type Need,type Offer,type OfferResource,type Opportunity,type Organisation,type RequestInput,type Resource} from './api';
import {Status,useAction,useAssistantPageContext,useCityCenter,useLive,useNearby,useProfile,useRemote} from './live';
import {blankLocation,formatLocation,LiveNeedCard,localInputTime,LocationFields,NearbyRadiusSelect,requestImage,requestTitle,ResourceFields,SaveRequest,toIso,validLocation,type LocationDraft} from './live-ui';
import {stateForCity} from './india-locations';
import type {MapPoint} from './CommunityMap';
import LazyMap from './LazyMap';
import VoiceInput from './VoiceInput';
import {addressAt,browserLocation,browsingCity,searchRadii,type Coordinates} from './places';

function PhotoPanel({image,title,sub}:{image:string,title:string,sub?:string}){
  return <aside className="photo-panel"><Art name={image} alt={title}/><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div></aside>;
}

type Extraction={summary:string;questions:string[];beneficiary?:string;locationHint?:string;items:(Omit<Resource,'quantity'>&{quantity:number|null})[]};
const beneficiaryTypes=['Myself','My family','Someone else','Animal','Organisation or community'];
const requestResource:Resource={category:'Blankets',name:'Blankets',quantity:1};
const offerResource:OfferResource={category:'Clothes',name:'',quantity:1,condition:'Gently used'};

type OptionalRequestDetails={requiredBy:string;beneficiaryCount:string;additionalInfo:string};

function optionalRequestDetails(request?:RequestInput|Need|null):OptionalRequestDetails{
  return {requiredBy:localInputTime(request?.requiredBy),beneficiaryCount:request?.beneficiaryCount?.toString()||'',additionalInfo:request?.additionalInfo||''};
}

function checkedOptionalDetails(details:OptionalRequestDetails){
  const count=details.beneficiaryCount?Number(details.beneficiaryCount):null;
  if(count!==null&&(!Number.isInteger(count)||count<1||count>10000))throw new Error('Enter a valid number of beneficiaries.');
  return {requiredBy:details.requiredBy?toIso(details.requiredBy,'required-by time'):null,beneficiaryCount:count,additionalInfo:details.additionalInfo.trim()};
}

function OptionalRequestFields({value,set}:{value:OptionalRequestDetails;set:(value:OptionalRequestDetails)=>void}){
  const [expanded,setExpanded]=useState(Boolean(value.requiredBy||value.beneficiaryCount||value.additionalInfo));
  return <details className="optional-details" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>Optional details</summary>
    <div className="stack">
      <label>Required by<input type="datetime-local" value={value.requiredBy} onChange={e=>set({...value,requiredBy:e.target.value})}/></label>
      <label>Number of beneficiaries<input type="number" min={1} max={10000} value={value.beneficiaryCount} onChange={e=>set({...value,beneficiaryCount:e.target.value})}/></label>
      <label>Any other information<textarea maxLength={1000} value={value.additionalInfo} onChange={e=>set({...value,additionalInfo:e.target.value})}/></label>
    </div>
  </details>;
}

export function RequestForm({report=false}:{report?:boolean}){
  const {draft,setDraft}=useLive();
  const {data:profile}=useProfile();
  const go=useNavigate();
  const [params]=useSearchParams();
  const {state}=useLocation();
  const assistant=(state?.assistant as AssistantReply|undefined)?.draft;
  const editing=params.has('edit')?draft:null;
  const [who,setWho]=useState(editing?.beneficiary || assistant?.beneficiary || (report?'Someone else':'My family'));
  const [items,setItems]=useState<Resource[]>(()=>{
    const resources=editing?.items || assistant?.items.map(item=>({...item,quantity:item.quantity??0})) || [];
    const supported=resources.filter(item=>item.category!=='Volunteering');
    return supported.length?supported:[requestResource];
  });
  const [loc,setLoc]=useState<LocationDraft>(editing?{...editing.location,address:editing.location.address||editing.location.area,state:editing.location.state||stateForCity(editing.location.city),latitude:String(editing.location.latitude),longitude:String(editing.location.longitude)}:{...blankLocation,address:assistant?.locationHint||'',city:profile?.city || '',state:profile?.state||stateForCity(profile?.city)});
  const [desc,setDesc]=useState(editing?.description || assistant?.summary || '');
  const [urg,setUrg]=useState(editing?.urgent || false);
  const [optional,setOptional]=useState(()=>optionalRequestDetails(editing));
  const [contact,setContact]=useState(editing?.contact || profile?.phone || '');
  const [photo,setPhoto]=useState<string>(editing?state?.photo||'':'');
  const [ai,setAI]=useState<Extraction|undefined>(assistant||undefined);
  const [error,setError]=useState('');
  const extraction=useAction();

  function review(){
    try {
      if(!desc.trim())throw new Error('Describe the need before reviewing.');
      if(!contact.trim())throw new Error('Enter a private contact for coordination before reviewing.');
      if(items.some(item=>!item.name.trim()||item.quantity<1))throw new Error('Enter a name and positive quantity for each item.');
      const body:RequestInput={beneficiary:who,items,description:desc,urgent:urg,
        location:validLocation(loc),contact,...checkedOptionalDetails(optional)};
      if(!extraction.requireSignIn())return;
      setDraft(body);
      go('/review',{state:{photo}});
    } catch(failure) {
      setError(message(failure));
    }
  }

  async function extract(){
    const result=await extraction.run<Extraction>('/ai/extract','POST',{text:desc,mode:'request'},false);
    if(!result)return;
    setAI(result);
    if(result.beneficiary&&beneficiaryTypes.includes(result.beneficiary))setWho(result.beneficiary);
    if(result.locationHint)setLoc(current=>current.address?current:{...current,address:result.locationHint!});
    const supported=result.items.filter(item=>item.category!=='Volunteering');
    if(supported.length)setItems(supported.map(item=>({...item,quantity:item.quantity??0})));
  }

  return <><Heading title="Request help" sub="Get help for yourself, your family, or someone in your community."/>
    <div className="split"><PhotoPanel image={photo||'family'} title="Winter essentials"/><section className="panel stack">
      <h3>Who needs help?</h3><Choices items={beneficiaryTypes} value={who} set={setWho}/>
      <label>Describe the need<textarea maxLength={2000} value={desc} placeholder="What would help, and where?" onChange={e=>setDesc(e.target.value)}/></label>
      <VoiceInput onText={value=>setDesc(value.slice(0,2000))}/>
      <button className="btn secondary" disabled={!desc.trim()||extraction.pending} onClick={()=>void extract()}>{extraction.pending?'Preparing draft…':'Prepare draft with AI'}</button>
      <Status error={extraction.error}/>
      {ai&&<div className="notice"><p>{ai.summary}</p>{ai.questions.map(question=><p key={question}>{question}</p>)}<p>Review and correct the details before posting.</p></div>}
      {items.map((item,index)=><section className="stack" key={index}>
        <ResourceFields value={item} label="Resource name" set={next=>setItems(current=>current.map((value,i)=>i===index?next:value))}/>
        {items.length>1&&<button className="inline" onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Remove item</button>}
      </section>)}
      <button className="inline" disabled={items.length>=15} onClick={()=>setItems(current=>[...current,requestResource])}>Add another item</button>
      <LocationFields value={loc} set={setLoc}/>
      <OptionalRequestFields value={optional} set={setOptional}/>
      <label>Private contact for coordination (required)<input required maxLength={250} placeholder="Phone number or email" value={contact} onChange={e=>setContact(e.target.value)}/></label>
      <label className="check"><input type="checkbox" checked={urg} onChange={e=>setUrg(e.target.checked)}/> Urgent request</label>
      {items.some(item=>['Medical assistance','Animal assistance'].includes(item.category))&&<p className="notice">Seek appropriate professional care for medical needs or injured animals.</p>}
      <PhotoInput set={setPhoto}/>{photo&&<><Art className="thumb" name={photo}/><button className="inline" onClick={()=>setPhoto('')}>Remove photo</button></>}
      <Status error={error}/><button className="btn" onClick={review}>Review request<ArrowRight size={17}/></button>
    </section></div></>;
}

export function Review(){
  const {draft,setDraft}=useLive();
  const {state}=useLocation();
  const photo:string=state?.photo||'';
  const action=useAction();
  const go=useNavigate();
  const [pending,setPending]=useState(false);
  const [photoKey,setPhotoKey]=useState('');
  const [error,setError]=useState('');
  if(!draft)return <><Heading title="Review request" back="/request"/><p className="notice">Start a request to review it here.</p><CTA to="/request">Request help</CTA></>;
  const d=draft;
  const back='/request';
  const facts:Record<string,string>={Beneficiary:d.beneficiary,Location:formatLocation(d.location,true),Urgency:d.urgent?'High':'Normal','Private contact':d.contact};
  if(d.requiredBy)facts['Required by']=formatTime(d.requiredBy);
  if(d.beneficiaryCount)facts['Number of beneficiaries']=String(d.beneficiaryCount);
  if(d.additionalInfo)facts['Any other information']=d.additionalInfo;
  async function post(){
    setPending(true);
    setError('');
    try{
      const key=photo&&(photoKey||await uploadMedia('/media/photos/upload',await (await fetch(photo)).blob()));
      if(key&&key!==photoKey)setPhotoKey(key);
      const posted=await action.run<Need>('/requests','POST',{...d,photoKey:key||undefined,photoPublic:Boolean(key)});
      if(posted){setDraft(null);go('/requests/'+posted.id)}
    }catch(failure){setError(message(failure))}
    finally{setPending(false)}
  }
  return <><Heading title="Review request" back={back}/><div className="split"><PhotoPanel image={photo||(d.beneficiary==='Animal'?'dogs':'blankets')} title="Request summary" sub={d.description}/><section className="panel stack">
    <div className="line"><h2>Request summary</h2><Link className="inline" state={{photo}} to={back+'?edit'}>Edit</Link></div>
    {Object.entries(facts).map(([label,value])=><div className="fact" key={label}><b>{label}</b>{value}</div>)}
    {d.items.map((item,index)=><div className="fact" key={index}><b>{item.name}</b>{item.quantity}</div>)}
    <p className="notice">The state and city are public. Any uploaded photo appears on the request listing. Addresses and coordination contacts are shared with authorised participants.</p><Status error={error||action.error}/>
    <button className="btn" disabled={pending||action.pending} onClick={()=>void post()}>Post request <ArrowRight size={17}/></button>
  </section></div></>;
}

export function Discover({map=false,volunteer=false}:{map?:boolean,volunteer?:boolean}){
  const {data:profile}=useProfile();
  const [params,setParams]=useSearchParams();
  const suggested=params.get('category')||'';
  const [category,setCategory]=useState(categories.includes(suggested)?suggested:'All categories');
  const [activity,setActivity]=useState('Nearby');
  const [pin,setPin]=useState('');
  const [priority,setPriority]=useState('');
  const [beneficiary,setBeneficiary]=useState('');
  const [outstanding,setOutstanding]=useState(false);
  const {signedIn}=useLive();
  const city=(params.get('city')||browsingCity(profile,signedIn)).trim();
  const radiusValue=parseInt(params.get('radius') ?? profile?.preferences.radius ?? '',10);
  const radius=searchRadii.includes(radiusValue)?radiusValue:undefined;
  const [cityInput,setCityInput]=useState(city);
  const [detected,setDetected]=useState<{city:string; point:Coordinates}>();
  const [locationError,setLocationError]=useState('');
  const [locating,setLocating]=useState(false);
  const locationLookup=useRef<AbortController>(null);
  const currentLocation=detected?.city===city?detected.point:undefined;
  const cityCenter=useCityCenter(city,(map||radius!==undefined)&&!currentLocation);
  const origin=currentLocation||cityCenter?.point;

  useEffect(()=>setCityInput(city),[city]);
  useEffect(()=>()=>locationLookup.current?.abort(),[]);
  function chooseCity(nextCity:string){
    locationLookup.current?.abort();
    setLocating(false);
    setLocationError('');
    setDetected(undefined);
    setPin('');
    const next=new URLSearchParams(params);
    next.set('city',nextCity);
    if(!profile?.city)sessionStorage.setItem('warmconnect.city.'+(profile?.id||'guest'),nextCity);
    setParams(next);
  }

  async function locate(){
    locationLookup.current?.abort();
    const controller=new AbortController();
    locationLookup.current=controller;
    setLocationError('');
    setLocating(true);
    try{
      const point=await browserLocation();
      if(controller.signal.aborted)return;
      const address=await addressAt(point,controller.signal);
      if(controller.signal.aborted)return;
      if(!address.city)throw new Error('Could not identify your city. Enter it above.');
      setDetected({city:address.city,point});
      setPin('');
      const next=new URLSearchParams(params);
      next.set('city',address.city);
      if(!profile?.city)sessionStorage.setItem('warmconnect.city.'+(profile?.id||'guest'),address.city);
      setParams(next);
    }catch(failure){
      if(!controller.signal.aborted)setLocationError(message(failure));
    }finally{
      if(!controller.signal.aborted)setLocating(false);
    }
  }

  const nearby=useNearby(city,radius,origin,category==='All categories'?undefined:category,{priority,beneficiary,outstanding});
  const {pathname}=useLocation();
  const assistantFilters=new URLSearchParams({city,radius:String(origin&&radius!==undefined?radius:'all')});
  if(category!=='All categories')assistantFilters.set('category',category);
  if(priority)assistantFilters.set('priority',priority);
  if(beneficiary)assistantFilters.set('beneficiary',beneficiary);
  if(outstanding)assistantFilters.set('outstanding','true');
  if(origin&&radius!==undefined){assistantFilters.set('latitude',String(origin.latitude));assistantFilters.set('longitude',String(origin.longitude))}
  if(pin)assistantFilters.set('selected',pin);
  useAssistantPageContext(pathname+'?'+assistantFilters);
  const list=nearby.data||[];
  const coordinates=new URLSearchParams({city});
  if(radius!==undefined&&origin){
    coordinates.set('latitude',String(origin.latitude));
    coordinates.set('longitude',String(origin.longitude));
    coordinates.set('radius',String(radius));
  }
  if(category!=='All categories')coordinates.set('category',category);
  const showCityMap=map&&Boolean(city)&&(radius===undefined||Boolean(origin));
  const offers=useRemote<NearbyOffer[]>(showCityMap?'/offers/nearby?'+coordinates:null);
  const organisations=useRemote<Organisation[]>(showCityMap?'/organisations':null);
  const opportunities=useRemote<Opportunity[]>(showCityMap?'/opportunities?'+new URLSearchParams({city}):null);
  const groups=useRemote<DemandGroup[]>(showCityMap&&profile?.organisationId?'/groups?'+new URLSearchParams({city}):null);
  const inCity=(name:string)=>name.trim().toLowerCase()===city.toLowerCase();
  const points:MapPoint[]=[
    ...list.map(need=>({id:need.id,title:requestTitle(need),...need.location,kind:'need' as const})),
    ...(offers.data||[]).filter(offer=>inCity(offer.location.city)).map(offer=>({id:offer.id,title:offer.name,...offer.location,kind:'offer' as const})),
    ...(organisations.data||[]).flatMap(org=>org.location&&inCity(org.location.city)?[{id:org.id,title:org.name,...org.location,kind:'organisation' as const}]:[]),
    ...(opportunities.data||[]).filter(row=>inCity(row.location.city)).map(row=>({id:row.id,title:row.title,...row.location,kind:'activity' as const})),
    ...(groups.data||[]).filter(group=>inCity(group.city)).map(group=>({...group,title:group.category+' · '+group.area,kind:'group' as const})),
  ];
  const query=params.size?'?'+params:'';
  const findingCenter=Boolean(city&&radius!==undefined&&!origin&&!cityCenter?.error);
  const empty=!city?'Choose a city to see nearby requests.':nearby.data&&!list.length?'No requests match these filters in '+city+'.':'';

  const active=points.find(point=>point.id===pin);
  const selected=list.find(need=>need.id===pin)||(!active?list[0]:undefined);
  return <><Heading title={volunteer?'Help in person':'Nearby requests'} sub={volunteer?'Bring your own supplies directly to someone nearby.':'Find people and animals who need winter essentials.'}/>
    <div className="toolbar">
      <form className="city-search" onSubmit={e=>{e.preventDefault();if(cityInput.trim())chooseCity(cityInput.trim())}}>
        <input aria-label="City to explore" placeholder="Enter an Indian city" maxLength={150} value={cityInput} onChange={e=>setCityInput(e.target.value)}/>
        <button className="btn secondary" disabled={!cityInput.trim()}>Explore city</button>
      </form>
      <button className="inline" disabled={locating} onClick={()=>void locate()}><MapPin size={16}/>{locating?'Finding your city…':'Use my location'}</button>
    </div>
    <div className="toolbar">
      {volunteer?<Choices items={['Nearby','My activity']} value={activity} set={setActivity}/>:<div className="choices"><Link className={!map?'chosen':''} to={'/nearby'+query}>List</Link><Link className={map?'chosen':''} to={'/map'+query}>Map</Link></div>}
      <NearbyRadiusSelect value={radius} set={value=>{const next=new URLSearchParams(params);next.set('radius',String(value??'city'));setParams(next)}}/>
      <select aria-label="Category" value={category} onChange={e=>setCategory(e.target.value)}>{['All categories',...categories].map(key=><option key={key}>{key}</option>)}</select>
      <select aria-label="Beneficiary" value={beneficiary} onChange={e=>setBeneficiary(e.target.value)}><option value="">People and animals</option><option value="human">People</option><option value="animal">Animals</option></select>
      <select aria-label="Priority" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">Any priority</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option></select>
      <label className="check"><input type="checkbox" checked={outstanding} onChange={e=>setOutstanding(e.target.checked)}/> Items available to pledge</label>
      {volunteer&&<Link className="inline" to="/opportunities">Organisation activities</Link>}
    </div>
    <Status loading={nearby.loading||findingCenter} error={nearby.error||locationError||(radius!==undefined&&!currentLocation?cityCenter?.error:undefined)}/>
    {radius!==undefined&&origin&&<p className="meta">Within {radius} km of {currentLocation?'your location':city+' city centre'}.</p>}
    {activity==='My activity'?<Row to="/commitment" title="My commitments"/>:map?<div className="split"><div className="map"><LazyMap points={points} initial={origin} selected={pin||selected?.id} onSelect={point=>setPin(point.id)}/></div>
      {selected?<LiveNeedCard need={selected}/>:active?<section className="panel stack"><h2>{active.title}</h2>
        {active.kind==='activity'?<CTA to={'/opportunities/'+active.id}>View activity</CTA>:active.kind==='organisation'?<p>{organisations.data?.find(org=>org.id===active.id)?.description||'Community organisation'}</p>:
        active.kind==='group'?<p>{groups.data?.find(group=>group.id===active.id)?.outstanding} outstanding items</p>:
        <p>{offers.data?.find(offer=>offer.id===active.id)?.available} available</p>}</section>:empty&&<p>{empty}</p>}</div>:<div className="cards">{list.map(need=><LiveNeedCard need={need} key={need.id}/>)}{empty&&<p>{empty}</p>}</div>}
  </>;
}

export function Detail(){
  const {id}=useParams();
  const result=useRemote<Need>(id?'/requests/'+encodeURIComponent(id):null);
  const {data:profile}=useProfile();
  const owned=useRemote<Need[]>(profile?'/profile/requests':null);
  const action=useAction();
  const [editing,setEditing]=useState(false);
  const need=result.data;
  const isReporter=owned.data?.some(request=>request.id===id);
  return <><Heading title="Request details" back="/nearby"/><Status {...result}/>
    {need&&<div className="split"><PhotoPanel image={requestImage(need)} title={requestTitle(need)} sub={formatLocation(need.location)}/><div className="panel stack">
      <div className="line"><span className="pill">{need.urgent?'Urgent':need.items[0]?.category}</span><SaveRequest id={need.id}/></div>
      <h2>{requestTitle(need)}</h2><p>{need.description}</p>
      {need.requiredBy&&<p>Required by {formatTime(need.requiredBy)}</p>}
      {need.beneficiaryCount!=null&&<div className="fact"><b>Number of beneficiaries</b>{need.beneficiaryCount}</div>}
      {need.additionalInfo&&<div className="stack"><b>Any other information</b><p>{need.additionalInfo}</p></div>}
      {need.weather&&<div className="notice">Suggested priority: {need.priority}. Overnight forecast: {need.weather.forecastMinimum}°C. <a href="https://open-meteo.com/">Weather by Open-Meteo</a></div>}
      {need.items.map(item=><div className="stack" key={item.id}><b>{item.name}</b>
        <Progress done={item.delivered} total={item.total}/>
        <div className="fact">{item.delivered} of {item.total} delivered · {item.reserved} pledged<b>{item.outstanding} available</b></div>
      </div>)}
      <p className="notice">Coordinate with the reporter before you travel.</p>
      <CTA secondary to={'/requests/'+need.id+'/coordination'}>View coordination details</CTA>
      {need.items.some(item=>item.outstanding>0)&&<CTA to={'/pledge/'+need.id}>Help personally</CTA>}
      {profile?.organisationId&&!need.organisationId&&<button className="btn secondary" disabled={action.pending} onClick={()=>void action.run('/requests/'+need.id+'/adopt','POST',{})}>Coordinate this request</button>}
      {isReporter&&(!editing?<button className="inline" onClick={()=>setEditing(true)}>Edit request</button>:
        <EditRequest key={need.id} need={need} close={()=>setEditing(false)}/>)}
      <Status error={action.error}/>
    </div></div>}
  </>;
}

function EditRequest({need,close}:{need:Need;close:()=>void}){
  const [description,setDescription]=useState(need.description);
  const [optional,setOptional]=useState(()=>optionalRequestDetails(need));
  const [urgent,setUrgent]=useState(need.urgent);
  const [itemId,setItemId]=useState(need.items[0]?.id);
  const [quantities,setQuantities]=useState<Record<string,number>>({});
  const [error,setError]=useState('');
  const action=useAction();
  const item=need.items.find(value=>value.id===itemId);
  const quantity=item?quantities[item.id]??item.total:0;
  return <form className="stack" onSubmit={async e=>{
    e.preventDefault();
    try{
      const edited=await action.run('/requests/'+need.id,'PATCH',{description,...checkedOptionalDetails(optional),urgent,
        ...(item&&quantity!==item.total?{itemId:item.id,quantity}:{})});
      if(edited)close();
    }catch(failure){setError(message(failure))}
  }}>
    <label>Description<textarea required maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    <OptionalRequestFields value={optional} set={setOptional}/>
    <label className="check"><input type="checkbox" checked={urgent} onChange={e=>setUrgent(e.target.checked)}/> Urgent request</label>
    {item&&<>
      {need.items.length>1&&<label>Resource<select value={item.id} onChange={e=>{setQuantities({});setItemId(e.target.value)}}>
        {need.items.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}
      </select></label>}
      <div className="line"><b>Update quantity</b><Count value={quantity} min={Math.max(1,item.reserved+item.delivered)} max={10000}
        onChange={value=>setQuantities({[item.id]:value})}/></div>
    </>}
    <Status error={error||action.error}/><button className="btn" disabled={action.pending}>Save request</button>
  </form>;
}

export function Coordination(){
  const {id}=useParams();
  const {signedIn}=useLive();
  const result=useRemote<{location:Location;availability:string;contact:string}>(signedIn&&id?'/requests/'+encodeURIComponent(id)+'/coordination':null);
  const details=result.data;
  const request=useRemote<Need>(details&&id?'/requests/'+id:null);
  const photo=useRemote<{url:string}>(details&&request.data?.hasPhoto&&id?'/requests/'+id+'/photo':null);
  return <><Heading title="Coordinate delivery" back={'/requests/'+id}/><section className="panel stack"><Status {...result}/>
    {!signedIn&&<CTA to={'/signin?next='+encodeURIComponent('/requests/'+id+'/coordination')}>Sign in to continue</CTA>}
    {details&&<>
      <div className="fact"><MapPin size={16}/>{formatLocation(details.location)}</div>
      {details.location.landmark&&<div className="fact"><b>Landmark</b>{details.location.landmark}</div>}
      {details.location.address&&<div className="fact"><b>Address</b>{details.location.address}</div>}
      <div className="fact"><b>Contact</b>{details.contact||'No contact details were shared.'}</div>
      {photo.data&&<img className="thumb" src={photo.data.url} alt="Private request attachment" referrerPolicy="no-referrer"/>}
    </>}
  </section></>;
}

export function Offer(){
  return <><Heading title="Offer help" sub="How would you like to help?"/><div className="split">{[['give','Donate supplies','List winter supplies and choose how to get them to people who need them.','/donate'],['deliver','Volunteer','Bring your own supplies directly to someone nearby.','/volunteer']].map(([image,title,description,path])=><Link key={path} to={path} className="offer-card"><Art name={image}/><div><h2>{title} ↗</h2><p>{description}</p></div></Link>)}</div></>;
}

export function Donate(){
  const {state}=useLocation();
  const assistant=(state?.assistant as AssistantReply|undefined)?.draft;
  const {data:profile}=useProfile();
  const go=useNavigate();
  const action=useAction();
  const extraction=useAction();
  const [items,setItems]=useState<OfferResource[]>(assistant?.items.length?assistant.items.map(item=>({...item,quantity:item.quantity??0,condition:'Gently used'})):[offerResource]);
  const [photo,setPhoto]=useState('');
  const [loc,setLoc]=useState({...blankLocation,address:assistant?.locationHint||'',city:profile?.city||'',state:profile?.state||stateForCity(profile?.city)});
  const [start,setStart]=useState('');
  const [until,setUntil]=useState('');
  const [delivery,setDelivery]=useState<Offer['delivery']>('pickup');
  const [organisationId,setOrganisation]=useState('');
  const organisations=useRemote<Organisation[]>(delivery!=='personal'?'/organisations':null);
  const selectedOrganisation=organisations.data?.find(row=>row.id===organisationId);
  const [contact,setContact]=useState('');
  const [instructions,setInstructions]=useState('');
  const [description,setDescription]=useState(assistant?.summary||'');
  const [ai,setAI]=useState<Extraction>();
  const [error,setError]=useState('');
  const [uploading,setUploading]=useState(false);
  const [photoKey,setPhotoKey]=useState('');
  async function submit(){
    let location:Location;
    let availableFrom:string;
    let availableUntil:string;
    try {
      location=validLocation(loc);
      availableFrom=toIso(start,'availability start');
      availableUntil=toIso(until,'availability end');
      if(availableFrom>=availableUntil)throw new Error('Availability must end after it starts.');
      if(items.some(item=>!item.name.trim()||item.quantity<1))throw new Error('Enter an item name and quantity for each donation.');
      if(delivery==='drop_off'&&!organisationId)throw new Error('Choose a participating organisation for drop-off.');
    }catch(failure){setError(message(failure));return}
    if(!action.requireSignIn())return;
    setError('');
    setUploading(true);
    try{
      const key=photo&&(photoKey||await uploadMedia('/media/photos/upload',await (await fetch(photo)).blob()));
      if(key&&key!==photoKey)setPhotoKey(key);
      const saved=await action.run<{offers:Offer[]}>('/offers','POST',{items,location,availableFrom,availableUntil,delivery,contact,instructions,photoKey:key||undefined,organisationId:delivery==='personal'?'':organisationId});
      if(saved?.offers.length)go('/donations/track?offer='+saved.offers[0].id);
    }catch(failure){setError(message(failure))}
    finally{setUploading(false)}
  }

  return <><Heading title="Donate supplies" sub="List your available winter supplies." back="/offer"/><div className="split">
    <PhotoPanel image={photo||'pickup'} title={items[0]?.name||'Winter supplies'} sub={items[0]?.condition}/>
    <section className="panel stack">
      <PhotoInput set={value=>{setPhoto(value);setPhotoKey('')}}/>{photo&&<button className="inline" onClick={()=>{setPhoto('');setPhotoKey('')}}>Remove photo</button>}
      <label>Describe what you can donate<textarea maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <button className="btn secondary" disabled={!description.trim()||extraction.pending} onClick={async()=>{
        const result=await extraction.run<Extraction>('/ai/extract','POST',{text:description,mode:'offer'},false);
        if(!result)return;
        setAI(result);
        if(result.items.length)setItems(result.items.map(item=>({...item,quantity:item.quantity??0,condition:'Gently used'})));
      }}>Prepare draft with AI</button><Status error={extraction.error}/>
      {ai&&<div className="notice"><p>{ai.summary}</p>{ai.questions.map(question=><p key={question}>{question}</p>)}<p>Review the details before listing your donation.</p></div>}
      {items.map((item,index)=><section className="stack" key={index}>
        <ResourceFields value={item} categoryLabel="Resource category" label="Item" set={next=>setItems(current=>current.map((value,i)=>i===index?next:value))}/>
        <h3>Condition</h3><Choices items={['New','Gently used']} value={item.condition} set={condition=>setItems(current=>current.map((value,i)=>i===index?{...value,condition:condition as OfferResource['condition']}:value))}/>
        {items.length>1&&<button className="inline" onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Remove item</button>}
      </section>)}
      <button className="inline" disabled={items.length>=15} onClick={()=>setItems(current=>[...current,offerResource])}>Add another item</button>
      <LocationFields addressLabel="Pickup area / address" value={loc} set={setLoc}/>
      <label>Available from<input type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Available until<input type="datetime-local" value={until} onChange={e=>setUntil(e.target.value)}/></label>
      <label>Delivery preference<select value={delivery} onChange={e=>setDelivery(e.target.value as Offer['delivery'])}><option value="pickup">NGO pickup</option><option value="personal">I can deliver</option><option value="drop_off">I can drop it off</option></select></label>
      {delivery!=='personal'&&<><label>Participating organisation<select value={organisationId} onChange={e=>setOrganisation(e.target.value)}>
        <option value="">{delivery==='pickup'?'Any participating organisation':'Choose an organisation'}</option>
        {organisations.data?.map(row=><option key={row.id} value={row.id}>{row.name} · {row.city||row.location?.city}</option>)}
      </select></label><Status {...organisations}/>
      {selectedOrganisation&&<div className="notice">{[selectedOrganisation.location?.area,selectedOrganisation.collectionHours,
        selectedOrganisation.categories?.join(', '),selectedOrganisation.contact].filter(Boolean).map(value=><p key={value}>{value}</p>)}</div>}</>}
      <label>Private contact for coordination (optional)<input maxLength={250} value={contact} onChange={e=>setContact(e.target.value)}/></label>
      <label>Instructions (optional)<input maxLength={400} value={instructions} onChange={e=>setInstructions(e.target.value)}/></label>
      <Status error={error||action.error}/><button className="btn" disabled={uploading||action.pending} onClick={()=>void submit()}>List donation <ArrowRight size={16}/></button>
    </section>
  </div></>;
}

const stages=['Donation listed','Accepted by NGO','Pickup scheduled','Collected','Delivered'];
const stageKeys=['listed','accepted','scheduled','collected','delivered'];

export function Track(){
  const {signedIn}=useLive();
  const result=useRemote<Offer[]>(signedIn?'/offers?mine=true':null);
  const [params]=useSearchParams();
  const d=result.data?.find(offer=>offer.id===params.get('offer'))||result.data?.[0];
  const photo=useRemote<{url:string}>(d?.hasPhoto?'/offers/'+d.id+'/photo':null);
  const stage=d?stageKeys.indexOf(d.status):-1;
  return <><Heading title="Track donation" back="/profile"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fdonations%2Ftrack">Sign in to see your donations</CTA>}
    {result.data?.length===0&&<><p className="notice">You haven’t listed a donation yet.</p><CTA to="/donate">List a donation</CTA></>}
    {d&&<div className="split"><PhotoPanel image={photo.data?.url||'pickup'} title={d.total+' '+d.name.toLowerCase()} sub={d.location.area+' · '+formatTime(d.availableFrom)}/>
      <section className="panel stack"><h2>{stages[stage]||d.status}</h2><ol className="timeline">{stages.map((label,i)=><li className={i<=stage?'complete':''} key={label}><Check size={15}/>{label}</li>)}</ol>
        <p>{d.available} available of {d.total}</p>
        {d.available>0&&<CTA to={'/distribution?offer='+d.id}>Review matching requests</CTA>}
        {result.data?.filter(offer=>offer.id!==d.id).map(offer=><Row key={offer.id} title={offer.name} detail={offer.status} to={'/donations/track?offer='+offer.id}/>)}
      </section></div>}
  </>;
}

export function Contribution(){
  const {id}=useParams();
  const result=useRemote<Need>(id?'/requests/'+encodeURIComponent(id):null);
  const n=result.data;
  return n?<PledgeForm key={n.id} need={n}/>:<><Heading title="Your contribution" back="/nearby"/><Status {...result}/></>;
}

function PledgeForm({need}:{need:Need}){
  const active=need.items.filter(item=>item.outstanding>0);
  const [chosen,setChosen]=useState('');
  const item=active.find(row=>row.id===chosen)||active[0];
  const [count,setCount]=useState(1);
  const [time,setTime]=useState('');
  const [error,setError]=useState('');
  const action=useAction();
  const go=useNavigate();
  const remaining=item?.outstanding||0;
  const quantity=Math.min(count,remaining);
  async function submit(){
    if(!item)return;
    let deliveryTime:string;
    try{deliveryTime=toIso(time,'delivery time')}catch(failure){setError(message(failure));return}
    setError('');
    const saved=await action.run<{allocations:Allocation[]}>('/allocations','POST',{itemId:item.id,quantity,deliveryTime});
    if(saved?.allocations.length)go('/commitment?allocation='+saved.allocations[0].id);
  }
  return <><Heading title="Your contribution" back={'/requests/'+need.id}/><div className="split"><PhotoPanel image={requestImage(need)} title={requestTitle(need)} sub={item?item.delivered+' of '+item.total+' delivered':undefined}/><section className="panel stack">
    <h2>How much can you bring?</h2>
    {active.length>1&&<label>Resource<select value={item?.id} onChange={e=>{setChosen(e.target.value);setCount(1)}}>{active.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}</select></label>}
    {item?<><Choices items={['Some items','All '+remaining]} value={quantity===remaining?'All '+remaining:'Some items'} set={value=>setCount(value.startsWith('All')?remaining:1)}/>
      <Count value={quantity} max={remaining} onChange={setCount}/><p>{remaining-quantity} still available after this pledge.</p>
      <label>Delivery time<input type="datetime-local" value={time} onChange={e=>setTime(e.target.value)}/></label>
      <p className="notice">Confirm the location with the reporter before you travel.</p><Status error={error||action.error}/>
      <button className="btn" disabled={action.pending} onClick={()=>void submit()}>Pledge {quantity} {item.name.toLowerCase()}</button>
    </>:<p>All items are currently pledged or delivered.</p>}
  </section></div></>;
}

export function Commitment(){
  const {signedIn}=useLive();
  const result=useRemote<Allocation[]>(signedIn?'/allocations':null);
  const [params]=useSearchParams();
  const allocations=result.data?.filter(item=>item.mine||item.coordinator)||[];
  const current=allocations.find(item=>item.id===params.get('allocation'))||allocations[0];
  return <><Heading title="My commitment" back="/volunteer"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fcommitment">Sign in to see your commitments</CTA>}
    {current?<CommitmentPanel key={current.id} allocation={current}/>:result.data&&<p className="notice">You haven’t made a commitment yet.</p>}
    {allocations.filter(item=>item.id!==current?.id).map(item=><Row key={item.id} title={formatTime(item.deliveryTime)} detail={item.status} to={'/commitment?allocation='+item.id}/>)}
  </>;
}

function CommitmentPanel({allocation}:{allocation:Allocation}){
  const result=useRemote<Need>('/requests/'+allocation.requestId);
  const action=useAction();
  const item=result.data?.items.find(value=>value.id===allocation.itemId);
  const remaining=allocation.received>0?Math.min(allocation.reserved,allocation.received):allocation.reserved;
  const [count,setCount]=useState(1);
  return <><Status {...result}/>{item&&<div className="split"><PhotoPanel image="deliver" title={'You pledged '+allocation.quantity+' '+item.name.toLowerCase()} sub={result.data?.location.area+' · '+formatTime(allocation.deliveryTime)}/><div className="panel stack">
    <Row to={'/requests/'+allocation.requestId+'/coordination'} title="Contact reporter"/>
    <Row to={'/chats/'+allocation.id} title="Message about this contribution"/>
    <h2>Update delivery</h2><p>{allocation.delivered} confirmed of {allocation.quantity} pledged</p>
    {allocation.pending>0&&<p className="notice">{allocation.pending} awaiting confirmation.</p>}
    {allocation.canConfirm&&<CTA to={'/confirm?allocation='+allocation.id}>Review delivery</CTA>}
    {(allocation.canSubmit||allocation.canReceive)&&<><p>{allocation.canReceive?'How many items were collected or delivered?':'How many did you deliver?'}</p><Count value={Math.min(count,allocation.reserved)} max={allocation.reserved} onChange={setCount}/></>}
    {allocation.canSubmit&&<>
      <button className="btn" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'submit',quantity:Math.min(count,remaining)})}>Submit for confirmation</button>
    </>}
    {allocation.canReceive&&<button className="btn secondary" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'receive',quantity:Math.min(count,allocation.reserved-allocation.pending-allocation.received)})}>Mark received</button>}
    {allocation.canCancel&&<button className="inline" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'cancel'})}>Cancel remaining pledge</button>}
    <Status error={action.error}/>
  </div></div>}</>;
}

export function Ngo(){
  const {signedIn}=useLive();
  const profile=useProfile();
  const organisation=profile.data?.organisationId;
  const orgResult=useRemote<{id:string;name:string}[]>(organisation?'/organisations':null);
  const name=orgResult.data?.find(org=>org.id===organisation)?.name||'Organisation';
  const [tab,setTab]=useState('Donations');
  useAssistantPageContext('/ngo?tab='+encodeURIComponent(tab));
  const offers=useRemote<Offer[]>(organisation&&['Donations','Stock'].includes(tab)?'/offers':null);
  const requests=useRemote<Need[]>(organisation&&tab==='Requests'?'/requests':null);
  const groups=useRemote<DemandGroup[]>(organisation&&tab==='Grouped demand'?'/groups':null);
  const stock=tab==='Stock';
  const list=offers.data?.filter(offer=>stock?offer.organisationId===organisation&&offer.status==='collected':offer.delivery!=='personal'&&offer.status!=='collected'&&offer.status!=='delivered');
  return <><Heading title="NGO dashboard" sub={organisation?name:undefined}/><Status {...profile}/>
    {!signedIn&&<CTA to="/signin?next=%2Fngo">Sign in with an organisation account</CTA>}
    {profile.data&&!organisation&&<p className="notice">This dashboard is available to organisation accounts.</p>}
    {organisation&&<><div className="ngo-hero"><div><span className="kicker">VERIFIED ORGANISATION</span><h2>{name}</h2><p>Community collections and deliveries</p></div><Art name="org"/></div>
      <div className="toolbar"><Choices items={['Donations','Requests','Stock','Grouped demand']} value={tab} set={setTab}/><Link className="inline" to="/commitment">Active assistance</Link><Link className="inline" to="/opportunities/new">Publish an activity</Link><Link className="inline" to="/request">Publish an organisation need</Link></div>
      <Status loading={offers.loading||requests.loading||groups.loading} error={offers.error||requests.error||groups.error||orgResult.error}/>
      {tab==='Requests'?<div className="cards">{requests.data?.map(need=><LiveNeedCard key={need.id} need={need}/>)}</div>:
        tab==='Grouped demand'?<div className="cards">{groups.data?.map(group=><article key={group.id} className="panel stack">
          <h2>{group.category} · {group.area}</h2><p>{group.outstanding} available to pledge across {group.requestCount} requests within {group.radius} km.</p>
          {group.forecastMinimum!==null&&<p>Overnight forecast: {group.forecastMinimum}°C. <a href="https://open-meteo.com/">Weather by Open-Meteo</a></p>}
          {group.requestIds.map((id,index)=><Row key={id} title={'View request '+(index+1)} to={'/requests/'+id}/>)}
        </article>)}{groups.data?.length===0&&<p>No outstanding demand in this area.</p>}</div>:
        <div className="panel stack"><h2>{stock?'Inventory':'Available for pickup'}</h2>
          {list?.map(offer=><div className="line" key={offer.id}><Art name="pickup" className="thumb"/><Row title={offer.available+' '+offer.name.toLowerCase()} detail={offer.location.area+' · '+offer.status} to={(stock?'/distribution':'/pickup')+'?offer='+offer.id}/></div>)}
          {list?.length===0&&<p>No {stock?'collected items':'pickup offers'} to show.</p>}
        </div>}
    </>}
  </>;
}

export function Pickup(){
  const [params]=useSearchParams();
  const id=params.get('offer');
  const result=useRemote<Offer>(id?'/offers/'+encodeURIComponent(id):null);
  const action=useAction();
  const d=result.data;
  const photo=useRemote<{url:string}>(d?.hasPhoto?'/offers/'+d.id+'/photo':null);
  const org=useProfile().data?.organisationId;
  const canCollect=d?.status==='scheduled'&&d.organisationId===org;
  const canAccept=d&&['accepted','listed'].includes(d.status)&&org;
  return <><Heading title="Pickup details" back="/ngo"/><Status {...result}/>{!id&&<CTA to="/ngo">Choose a pickup</CTA>}
    {d&&<div className="split"><PhotoPanel image={photo.data?.url||'pickup'} title={d.total+' '+d.name.toLowerCase()} sub={d.condition}/><div className="panel stack">
      <h2>Collection details</h2><div className="fact"><Package/>{d.status}</div><div className="fact"><MapPin/>{formatLocation(d.location)}</div><div className="fact"><Clock/>{formatTime(d.availableFrom)} – {formatTime(d.availableUntil)}</div>
      {d.location.address&&<div className="fact">{d.location.address}</div>}{d.contact&&<div className="fact">{d.contact}</div>}
      {d.instructions&&<p className="notice">{d.instructions}</p>}
      {canAccept&&<button className="btn" disabled={action.pending} onClick={()=>void action.run('/offers/'+d.id,'PATCH',{status:'scheduled'})}>{d.delivery==='drop_off'?'Accept drop-off':'Accept pickup'}</button>}
      {canCollect&&<button className="btn" disabled={action.pending} onClick={()=>void action.run('/offers/'+d.id,'PATCH',{status:'collected'})}>{d.delivery==='drop_off'?'Mark received':'Mark collected'}</button>}
      {d.status==='collected'&&<CTA to={'/distribution?offer='+d.id}>Plan distribution</CTA>}
      <Status error={action.error}/>
    </div></div>}
  </>;
}

export function Distribution(){
  const [params]=useSearchParams();
  const id=params.get('offer');
  const offer=useRemote<Offer>(id?'/offers/'+encodeURIComponent(id):null);
  const matches=useRemote<Match[]>(id?'/offers/'+encodeURIComponent(id)+'/matches':null);
  return <><Heading title="Plan distribution" back="/offer" sub={offer.data?offer.data.available+' '+offer.data.name+' available for allocation.':undefined}/>
    {!id&&<CTA to="/donations/track">Choose a donation</CTA>}
    <Status loading={offer.loading||matches.loading} error={offer.error||matches.error}/>
    {offer.data&&matches.data&&<MatchPlan key={offer.data.id} offer={offer.data} matches={matches.data}/>}
  </>;
}

function MatchPlan({offer,matches}:{offer:Offer;matches:Match[]}){
  const [plan,setPlan]=useState<Record<string,number>>({});
  const [time,setTime]=useState('');
  const [error,setError]=useState('');
  const action=useAction();
  const go=useNavigate();
  const quantity=(match:Match)=>plan[match.itemId]??match.quantity;
  const sum=matches.reduce((total,match)=>total+quantity(match),0);
  async function submit(){
    let deliveryTime:string;
    try{deliveryTime=toIso(time,'delivery time')}catch(failure){setError(message(failure));return}
    setError('');
    const saved=await action.run<{allocations:Allocation[]}>('/allocations','POST',{
      offerId:offer.id,deliveryTime,
      allocations:matches.filter(match=>quantity(match)>0).map(match=>({itemId:match.itemId,quantity:quantity(match)})),
    });
    if(saved?.allocations.length)go('/commitment?allocation='+saved.allocations[0].id);
  }
  useEffect(()=>{setPlan({})},[offer.available]);
  return <div className="split"><section className="panel stack"><h2>Matching requests</h2>
    {matches.map(match=><div className="match" key={match.itemId}><Art name={match.category==='Animal bedding'?'dogs':'blankets'}/><div><h3>{match.name}</h3><p>{match.area} · {match.distance} km</p><small>{match.reasons.join(' · ')}</small>
      <Count min={0} max={Math.min(match.outstanding,offer.available-sum+quantity(match))} value={quantity(match)} onChange={value=>setPlan(current=>({...current,[match.itemId]:value}))}/></div></div>)}
    {!matches.length&&<p>No compatible requests with outstanding quantities.</p>}
  </section><section className="panel stack"><h2>{sum} of {offer.available} allocated</h2><Progress done={sum} total={Math.max(offer.available,1)}/>
    <label>Delivery time<input type="datetime-local" value={time} onChange={e=>setTime(e.target.value)}/></label>
    <p className="notice">Review these allocations and confirm locations with reporters.</p><Status error={error||action.error}/>
    <button className="btn" disabled={!sum||sum>offer.available||action.pending} onClick={()=>void submit()}>Save delivery plan</button>
  </section></div>;
}

