import {OfferSheet} from './OfferSheet';
import SmartMatching from './SmartMatching';
import PlaceSearch from './PlaceSearch';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ArrowRight,MapPin,Check,MessageCircle,List,Map as MapIcon,SlidersHorizontal,Package,ArrowUpRight} from 'lucide-react';
import {BackLink,Art,Heading,CTA,Choices,Count,Progress,Row,PhotoInput} from './shared';
import {api,formatTime,message,uploadMedia,type Allocation,type AssistantReply,type DemandGroup,type Extraction,type Location,type Match,type NearbyOffer,type Need,type Offer,type Opportunity,type Organisation,type RequestInput} from './api';
import {Status,useAction,useAssistantPageContext,useCityCenter,useLive,useNearby,useProfile,useRemote} from './live';
import {blankLocation,formatLocation,helpStatus,LiveNeedCard,localInputTime,LocationFields,NearbyRadiusSelect,noQuantity,requestImage,requestTitle,SaveRequest,toIso,validLocation,type LocationDraft} from './live-ui';
import {stateForCity} from './india-locations';
import type {MapPoint} from './CommunityMap';
import LazyMap from './LazyMap';
import VoiceInput from './VoiceInput';
import {browsingCity,browsingPlace,rememberPlace,searchRadii} from './places';
import './discover.css';
import './ngo-dashboard.css';

function PhotoPanel({image,title,sub,photoUpload}:{image?:string,title:string,sub?:string,photoUpload?:{photo:string;set:(value:string)=>void;description?:string;disabled?:boolean;compactChange?:boolean}}){
  return <aside className="photo-panel">
    {image&&<Art name={image} alt={title}/>}
    <div><h2>{title}</h2>{sub&&<p>{sub}</p>}{photoUpload&&<div className="request-photo-actions">
      <PhotoInput cardDescription={photoUpload.description||'Helps helpers know what to bring'} label={photoUpload.photo?'Change photo':'Take a photo'} set={photoUpload.set} disabled={photoUpload.disabled} compact={Boolean(photoUpload.photo&&photoUpload.compactChange)}/>
      {photoUpload.photo&&<button type="button" className="inline" disabled={photoUpload.disabled} onClick={()=>photoUpload.set('')}>Remove photo</button>}
    </div>}</div>
  </aside>;
}

const beneficiaryTypes=[
  {value:'Myself',label:'Myself'},
  {value:'Someone else',label:'Someone else'},
  {value:'Animal',label:'Animal'},
  {value:'Organisation or community',label:'Organisation'},
];

function requestBeneficiary(value?:string){
  if(value==='My family')return 'Someone else';
  return beneficiaryTypes.find(option=>option.value===value||option.label===value)?.value;
}
const requestCategories=[
  {category:'Blankets',label:'Blanket'},
  {category:'Food',label:'Food'},
  {category:'Clothes',label:'Clothes'},
  {category:'Animal assistance',label:'Animal assistance'},
  {category:'Medical assistance',label:'Medical'},
];
type RequestItem={category:string;quantity:number;name?:string;specifications?:string;touched?:boolean};
const requestResource:RequestItem={category:'Blankets',quantity:0};
const donationCategories=[
  {category:'Clothes',label:'Clothes'},
  {category:'Food',label:'Food'},
  {category:'Blankets',label:'Blankets'},
  {category:'Animal assistance',label:'Animal Assistance'},
  {category:'Medical assistance',label:'Medical'},
];
const donationResource:RequestItem={category:'Clothes',quantity:0};

function validPhone(value:string){
  const phone=value.trim();
  const digits=phone.replace(/\D/g,'').length;
  return /^\+?[0-9][0-9 ().-]*$/.test(phone)&&digits>=7&&digits<=15;
}

function itemsFromDraft(resources:readonly {category:string;quantity:number|null;name?:string;specifications?:string}[], options=requestCategories):RequestItem[]{
  return resources.map(item=>({
    category:options.some(choice=>choice.category===item.category)?item.category:'',
    quantity:item.quantity??0,name:item.name,specifications:item.specifications||undefined,
  }));
}

function mergeSuggestedItems(rows:RequestItem[],suggested:RequestItem[]){
  if(!suggested.length)return rows;
  if(rows.every(row=>!row.touched))return suggested;
  return rows.map(row=>{
    if(row.touched)return row;
    const matches=suggested.filter(other=>other.category===row.category&&(!row.name||row.name===other.name));
    return matches.length===1?matches[0]:row;
  });
}

function useDraftSuggestion(description:string,mode:'request'|'offer',apply:(draft:Extraction)=>boolean){
  const {signedIn}=useLive();
  const initial=useRef(description);
  const trigger=useRef<()=>void>(null);
  const [status,setStatus]=useState<{text:string;pending?:boolean;error?:string;filled?:boolean}>();
  useEffect(()=>{
    if(!signedIn||!description.trim())return;
    const controller=new AbortController();
    let cached:Extraction|undefined;
    let pending=false;
    async function fill(){
      if(pending)return;
      if(cached){
        apply(cached);
        return;
      }
      pending=true;
      setStatus({text:description,pending:true});
      try{
        const result=await api<Extraction>('/ai/extract',{method:'POST',body:{text:description,mode},signal:controller.signal});
        if(controller.signal.aborted)return;
        cached=result;
        const filled=apply(result);
        setStatus({text:description,filled});
      }catch(failure){
        if(!controller.signal.aborted)setStatus({text:description,error:message(failure)});
      }finally{
        pending=false;
      }
    }
    const timer=description!==initial.current&&description.trim().length>=4
      ?window.setTimeout(()=>void fill(),1000):undefined;
    trigger.current=()=>{window.clearTimeout(timer);void fill()};
    return ()=>{window.clearTimeout(timer);controller.abort();trigger.current=null};
  },[description,mode,signedIn,apply]);
  return {fill:()=>trigger.current?.(),...(status?.text===description?status:undefined)};
}

type OptionalRequestDetails={requiredBy:string;beneficiaryCount:string;additionalInfo:string};

function optionalRequestDetails(request?:Pick<RequestInput,'requiredBy'|'beneficiaryCount'|'additionalInfo'>|null):OptionalRequestDetails{
  return {requiredBy:localInputTime(request?.requiredBy),beneficiaryCount:request?.beneficiaryCount?.toString()||'',additionalInfo:request?.additionalInfo||''};
}

function checkedOptionalDetails(details:OptionalRequestDetails){
  const count=details.beneficiaryCount?Number(details.beneficiaryCount):null;
  if(count!==null&&(!Number.isInteger(count)||count<1||count>10000))throw new Error('Enter a valid number of beneficiaries.');
  return {requiredBy:details.requiredBy?toIso(details.requiredBy,'required-by time'):null,beneficiaryCount:count,additionalInfo:details.additionalInfo.trim()};
}

function OptionalRequestFields({value,set}:{value:OptionalRequestDetails;set:(value:OptionalRequestDetails)=>void}){
  const hasDetails=Boolean(value.requiredBy||value.beneficiaryCount||value.additionalInfo);
  const [expanded,setExpanded]=useState(hasDetails);
  useEffect(()=>{if(hasDetails)setExpanded(true)},[hasDetails]);
  return <details className="optional-details" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>Optional details</summary>
    <div className="stack">
      <label>Required by<input type="datetime-local" value={value.requiredBy} onChange={e=>set({...value,requiredBy:e.target.value})}/></label>
      <label>Number of beneficiaries<input type="text" inputMode="numeric" value={value.beneficiaryCount} onChange={e=>set({...value,beneficiaryCount:e.target.value})}/></label>
      <label>Any other information<textarea maxLength={1000} value={value.additionalInfo} onChange={e=>set({...value,additionalInfo:e.target.value})}/></label>
    </div>
  </details>;
}

export function RequestForm(){
  const {draft,setDraft}=useLive();
  const {data:profile}=useProfile();
  const organisation=profile?.organisationId;
  const organisations=useRemote<Organisation[]>(organisation?'/organisations':null);
  const registered=organisations.data?.find(row=>row.id===organisation);
  const organisationCity=profile?.city?.trim()||registered?.location?.city||registered?.city||'';
  const registeredLocation=registered?.location&&registered.location.city.toLowerCase()===organisationCity.toLowerCase()?registered.location:undefined;
  const organisationState=profile?.state||registeredLocation?.state||stateForCity(organisationCity);
  const cityQuery=[organisationCity,organisationState].filter(Boolean).join(', ');
  const organisationCenter=useCityCenter(cityQuery,Boolean(organisation&&organisationCity&&!registeredLocation&&!organisations.loading&&!organisations.error));
  const go=useNavigate();
  const [params]=useSearchParams();
  const {state}=useLocation();
  const assistant=(state?.assistant as AssistantReply|undefined)?.draft;
  const editing=params.has('edit')?draft:null;
  const [who,setWho]=useState(requestBeneficiary(editing?.beneficiary || assistant?.beneficiary)||'Myself');
  const [items,setItems]=useState<RequestItem[]>(()=>{
    const resources=editing?.items || assistant?.items || [];
    return resources.length?itemsFromDraft(resources):[requestResource];
  });
  const [loc,setLoc]=useState<LocationDraft>(editing?{...editing.location,address:editing.location.address||editing.location.area,state:editing.location.state||stateForCity(editing.location.city),latitude:String(editing.location.latitude),longitude:String(editing.location.longitude)}:{...blankLocation,address:assistant?.locationHint||'',city:profile?.city || '',state:profile?.state||stateForCity(profile?.city)});
  const [desc,setDesc]=useState(editing?.description || assistant?.summary || '');
  const [urg,setUrg]=useState(editing?.urgent ?? assistant?.urgent ?? false);
  const [optional,setOptional]=useState(()=>optionalRequestDetails(editing??assistant));
  const [contact,setContact]=useState(editing?.contact || profile?.phone || '');
  const [photo,setPhoto]=useState<string>(editing?state?.photo||'':'');
  const [error,setError]=useState('');
  const extraction=useAction();
  const changed=useRef({beneficiary:Boolean(editing),urgency:Boolean(editing),optional:Boolean(editing)});
  const applyDraft=useCallback((suggestion:Extraction)=>{
    const beneficiary=requestBeneficiary(suggestion.beneficiary);
    if(!organisation&&!changed.current.beneficiary)setWho(beneficiary||'');
    if(!organisation)setLoc(current=>current.latitude||current.longitude
      ?current:{...current,address:suggestion.locationHint});
    if(!changed.current.urgency)setUrg(suggestion.urgent??false);
    if(!changed.current.optional)setOptional(current=>({...current,
      requiredBy:localInputTime(suggestion.requiredBy),
      beneficiaryCount:suggestion.beneficiaryCount?.toString()||'',
    }));
    const suggested=itemsFromDraft(suggestion.items).filter(row=>row.category);
    setItems(rows=>mergeSuggestedItems(rows,suggested));
    return suggested.length>0;
  },[organisation]);
  const suggestion=useDraftSuggestion(desc,'request',applyDraft);

  function updateItem(index:number,changes:Partial<RequestItem>){
    setItems(current=>current.map((item,i)=>i===index?{...item,...changes,touched:true,...(changes.category&&changes.category!==item.category?{name:changes.category,specifications:undefined}:{})}:item));
  }

  function review(){
    try {
      if(!desc.trim())throw new Error('Describe the need before reviewing.');
      if(!organisation&&!who)throw new Error('Choose who needs help before reviewing.');
      if(!validPhone(contact))throw new Error('Enter a valid contact phone number before reviewing.');
      if(items.some(item=>!item.category))throw new Error('Choose what you need for each item.');
      if(items.some(item=>!Number.isInteger(item.quantity)||item.quantity<0||item.quantity>10000))throw new Error('Enter a whole-number quantity from 1 to 10,000 for each item.');
      let location:Location;
      if(organisation){
        if(organisations.error)throw new Error(organisations.error);
        if(!organisationCity)throw new Error('Add your organisation’s city in your profile before publishing a request.');
        if(registeredLocation){
          location={...registeredLocation,state:organisationState};
        }else{
          if(!organisationCenter?.point)throw new Error('Could not find your organisation’s saved city. Check your profile and try again.');
          location={...organisationCenter.point,area:organisationCity,city:organisationCity,state:organisationState};
        }
      }else{
        location=validLocation(loc);
      }
      const body:RequestInput={beneficiary:organisation?'Organisation or community':who,items:items.map(item=>({category:item.category,name:item.name||item.category,quantity:item.quantity,specifications:item.specifications?.trim()})),description:desc,urgent:urg,
        location,contact:contact.trim(),...checkedOptionalDetails(optional)};
      if(!extraction.requireSignIn())return;
      setDraft(body);
      go('/review',{state:{photo}});
    } catch(failure) {
      setError(message(failure));
    }
  }

  const locationLoading=Boolean(organisation&&(organisations.loading||(!organisations.error&&organisationCity&&!registeredLocation&&!organisationCenter)));
  return <><Heading title="Request help" sub={organisation?'Publish a need for your organisation.':'Get help for yourself, someone else, an animal, or an organisation.'} back={organisation?'/ngo/requests':undefined}/>
    <div className="split"><PhotoPanel image={photo||undefined} title="Winter essentials" photoUpload={{photo,set:setPhoto,compactChange:true}}/><section className="panel stack">
      {!organisation&&<><h3>Who needs help?</h3>
      <div className="choices request-categories" role="group" aria-label="Who needs help?">
        {beneficiaryTypes.map(({value,label})=><button key={value} type="button" aria-pressed={who===value} className={who===value?'chosen':''} onClick={()=>{changed.current.beneficiary=true;setWho(value)}}>{label}</button>)}
      </div></>}
      <div className="request-description">
        <label>Describe the need<textarea maxLength={2000} value={desc} placeholder={organisation?'What would help your organisation?':'What would help, and where?'} onChange={e=>setDesc(e.target.value)}/></label>
        <VoiceInput iconOnly onText={value=>setDesc(value.slice(0,2000))}/>
      </div>
      <button className="btn secondary" disabled={!desc.trim()||suggestion.pending} onClick={()=>{if(extraction.requireSignIn())suggestion.fill()}}>{suggestion.pending?'Filling automatically…':'Fill it automatically with AI'}</button>
      <Status error={suggestion.error}/>
      {suggestion.filled!==undefined&&<small role="status">{suggestion.filled
        ?'Review the suggested fields and confirm the location before continuing.'
        :'Choose what you need below.'}</small>}
      {items.map((item,index)=><section className="stack" key={index}>
        <h3>What do you need?</h3>
        <div className="choices request-categories" role="group" aria-label="What do you need?">
          {requestCategories.map(({category,label})=><button key={category} type="button" aria-pressed={category===item.category} className={category===item.category?'chosen':''} onClick={()=>updateItem(index,{category})}>{label}</button>)}
        </div>
        <label className="line quantity-field">{item.name||'Item'} quantity (optional)<input type="text" aria-label="Quantity" inputMode="numeric" placeholder="Unspecified" value={item.quantity||''} onChange={e=>{const raw=e.target.value;if(/^\d{0,5}$/.test(raw)&&(!raw||Number(raw)>0)&&Number(raw)<=10000)updateItem(index,{quantity:Number(raw)})}}/></label>
        {item.specifications!==undefined&&<label>Item details (optional)<input value={item.specifications} maxLength={300}
          onChange={e=>updateItem(index,{specifications:e.target.value})}/></label>}
        {items.length>1&&<button className="inline" onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Remove item</button>}
      </section>)}
      <label>Contact phone number (required)<input type="tel" autoComplete="tel" required maxLength={40} placeholder="Phone number" value={contact} onChange={e=>setContact(e.target.value)}/></label>
      <small>Signed-in users can see this number in your request details.</small>
      <label className="check"><input type="checkbox" checked={urg} onChange={e=>{changed.current.urgency=true;setUrg(e.target.checked)}}/> Urgent request</label>
      {!organisation&&<LocationFields value={loc} set={setLoc}/>}
      <OptionalRequestFields value={optional} set={value=>{changed.current.optional=true;setOptional(value)}}/>
      <Status loading={locationLoading} error={error}/><button className="btn" disabled={locationLoading} onClick={review}>Review request<ArrowRight size={17}/></button>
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
  const beneficiary=requestBeneficiary(d.beneficiary)||d.beneficiary;
  const facts:Record<string,string>={Beneficiary:beneficiaryTypes.find(option=>option.value===beneficiary)?.label||beneficiary,Location:formatLocation(d.location,true),Urgency:d.urgent?'High':'Normal','Contact phone number':d.contact};
  if(d.requiredBy)facts['Required by']=formatTime(d.requiredBy);
  if(d.beneficiaryCount)facts['Number of beneficiaries']=String(d.beneficiaryCount);
  if(d.additionalInfo)facts['Any other information']=d.additionalInfo;
  async function post(){
    setPending(true);
    setError('');
    try{
      const key=photo&&(photoKey||await uploadMedia('/media/photos/upload',await (await fetch(photo)).blob()));
      if(key&&key!==photoKey)setPhotoKey(key);
      const posted=await action.run<Need>('/requests','POST',{...d,items:d.items.map(item=>({...item,quantity:item.quantity||null})),beneficiary,photoKey:key||undefined,photoPublic:Boolean(key)});
      if(posted){setDraft(null);go('/requests/'+posted.id)}
    }catch(failure){setError(message(failure))}
    finally{setPending(false)}
  }
  return <><Heading title="Review request" back={back}/><div className="split"><PhotoPanel image={photo||(d.beneficiary==='Animal'?'dogs':'blankets')} title="Request summary" sub={d.description}/><section className="panel stack">
    <div className="line"><h2>Request summary</h2><Link className="inline" state={{photo}} to={back+'?edit'}>Edit</Link></div>
    {Object.entries(facts).map(([label,value])=><div className="fact" key={label}><b>{label}</b>{value}</div>)}
    {d.items.map((item,index)=><div className="fact" key={index}><b>{item.name}</b>
      <span>{item.quantity||'Unspecified'}{item.specifications&&' · '+item.specifications}</span></div>)}<Status error={error||action.error}/>
    <button className="btn" disabled={pending||action.pending} onClick={()=>void post()}>Post request <ArrowRight size={17}/></button>
  </section></div></>;
}

export function Discover({map=false,volunteer=false}:{map?:boolean,volunteer?:boolean}){
  const {data:profile}=useProfile();
  const [params,setParams]=useSearchParams();
  const suggested=params.get('category')||'';
  const suggestedPriority=params.get('priority')||'';
  const suggestedBeneficiary=params.get('beneficiary')||'';
  const availableCategories=requestCategories.map(({category})=>category);
  const [category,setCategory]=useState(availableCategories.includes(suggested)?suggested:'All categories');
  const [pin,setPin]=useState('');
  const [priority,setPriority]=useState(['urgent','high','normal'].includes(suggestedPriority)?suggestedPriority:'');
  const [beneficiary,setBeneficiary]=useState(!volunteer&&['human','animal'].includes(suggestedBeneficiary)?suggestedBeneficiary:'');
  const [outstanding,setOutstanding]=useState(!volunteer&&params.get('outstanding')==='true');
  const [filtersOpen,setFiltersOpen]=useState(false);
  const {signedIn}=useLive();
  const city=(params.get('city')||browsingCity(profile,signedIn)).trim();
  const saved=browsingPlace(profile);
  const selectedPlace=saved?.city===city?saved:undefined;
  const radiusValue=parseInt(params.get('radius') ?? (selectedPlace?'10':profile?.preferences.radius??''),10);
  const radius=searchRadii.includes(radiusValue)?radiusValue:undefined;
  const cityCenter=useCityCenter(city,(map||radius!==undefined)&&!selectedPlace);
  const origin=selectedPlace||cityCenter?.point;

  function choosePlace(place:Location){
    rememberPlace(place,profile);
    setPin('');
    const next=new URLSearchParams(params);
    next.set('city',place.city);
    if(!next.has('radius')||next.get('radius')==='city')next.set('radius','10');
    setParams(next);
  }

  const nearby=useNearby(city,radius,origin,category==='All categories'?undefined:category,{priority,beneficiary,outstanding});
  const {pathname}=useLocation();
  const assistantFilters=new URLSearchParams({radius:String(origin&&radius!==undefined?radius:'all')});
  if(!origin||radius===undefined)assistantFilters.set('city',city);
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
    coordinates.delete('city');
    coordinates.set('latitude',String(origin.latitude));
    coordinates.set('longitude',String(origin.longitude));
    coordinates.set('radius',String(radius));
  }
  if(category!=='All categories')coordinates.set('category',category);
  const showCityMap=map&&Boolean(city)&&(radius===undefined||Boolean(origin));
  const offers=useRemote<NearbyOffer[]>(showCityMap?'/offers/nearby?'+coordinates:null);
  const organisations=useRemote<Organisation[]>(showCityMap?'/organisations':null);
  const activityFilters=new URLSearchParams(coordinates);
  activityFilters.delete('category');
  const opportunities=useRemote<Opportunity[]>(showCityMap?'/opportunities?'+activityFilters:null);
  const groups=useRemote<DemandGroup[]>(showCityMap&&profile?.organisationId?'/groups?'+new URLSearchParams({city}):null);
  const inCity=(name:string)=>name.trim().toLowerCase()===city.toLowerCase();
  const points:MapPoint[]=[
    ...list.map(need=>({id:need.id,title:requestTitle(need),...need.location,kind:'need' as const})),
    ...(offers.data||[]).map(offer=>({id:offer.id,title:offer.name,...offer.location,kind:'offer' as const})),
    ...(organisations.data||[]).flatMap(org=>org.location&&inCity(org.location.city)?[{id:org.id,title:org.name,...org.location,kind:'organisation' as const}]:[]),
    ...(opportunities.data||[]).map(row=>({id:row.id,title:row.title,...row.location,kind:'activity' as const})),
    ...(groups.data||[]).filter(group=>inCity(group.city)).map(group=>({...group,title:group.category+' · '+group.area,kind:'group' as const})),
  ];
  const viewParams=new URLSearchParams(params);
  for(const [key,value] of Object.entries({category:category==='All categories'?'':category,priority,beneficiary,outstanding:outstanding?'true':''})){
    if(value)viewParams.set(key,value);
    else viewParams.delete(key);
  }
  const query=viewParams.size?'?'+viewParams:'';
  const findingCenter=Boolean(city&&radius!==undefined&&!origin&&!cityCenter?.error);
  const empty=!city?'Search for a location to see nearby requests.':nearby.data&&!list.length?'No requests match these filters in '+city+'.':'';

  const active=points.find(point=>point.id===pin);
  const selected=list.find(need=>need.id===pin)||(!active?list[0]:undefined);
  const locationControl=<PlaceSearch label="Explore location" selected={selectedPlace?.label||city} onSelect={choosePlace}/>;
  const radiusControl=<NearbyRadiusSelect value={radius} set={value=>{const next=new URLSearchParams(params);next.set('radius',String(value??'city'));setParams(next)}}/>;
  const priorityControl=<select aria-label="Priority" value={priority} onChange={e=>setPriority(e.target.value)}><option value="">Any priority</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option></select>;
  const withinRadius=radius!==undefined&&origin&&<p className="meta">Within {radius} km of {selectedPlace?.label||city+' city centre'}.</p>;
  const status=<Status loading={nearby.loading||findingCenter} error={nearby.error||(radius!==undefined&&!selectedPlace?cityCenter?.error:undefined)}/>;
  const cards=list.map(need=><LiveNeedCard need={need} key={need.id}/>);

  if(volunteer)return <><Heading title="Help in person" sub="Bring your own supplies directly to someone nearby."/>
    <div className="toolbar">
      {locationControl}
    </div>
    <div className="toolbar">
      {radiusControl}
      <select aria-label="Category" value={category} onChange={e=>setCategory(e.target.value)}>{['All categories',...availableCategories].map(key=><option key={key}>{key}</option>)}</select>
      {priorityControl}
    </div>
    {status}{withinRadius}<div className="cards">{cards}{empty&&<p>{empty}</p>}</div>
  </>;

  const activeFilters=Number(Boolean(priority))+Number(Boolean(beneficiary))+Number(outstanding);
  return <div className="discover-screen">
    <Heading title="Nearby requests"/>
    <div className="discover-toolbar">
      <div className="discover-location">{locationControl}{radiusControl}</div>
      <div className="discover-controls">
        <nav className="discover-view" aria-label="Request view">
          <Link aria-current={!map?'page':undefined} to={'/nearby'+query}><List size={16} aria-hidden="true"/> List</Link>
          <Link aria-current={map?'page':undefined} to={'/map'+query}><MapIcon size={16} aria-hidden="true"/> Map</Link>
        </nav>
        <button className="discover-filter-toggle" type="button" aria-expanded={filtersOpen} aria-controls="nearby-filters" onClick={()=>setFiltersOpen(open=>!open)}>
          <SlidersHorizontal size={17} aria-hidden="true"/> Filters {activeFilters>0&&<span>{activeFilters}</span>}
        </button>
      </div>
    </div>
    <div className="discover-categories" role="group" aria-label="Category">
      {['All categories',...availableCategories].map(key=><button type="button" key={key} aria-label={key} aria-pressed={category===key} onClick={()=>setCategory(key)}>{key==='All categories'?'All':key}</button>)}
    </div>
    <div className="discover-filters" id="nearby-filters" hidden={!filtersOpen}>
      <label>Beneficiary<select value={beneficiary} onChange={e=>setBeneficiary(e.target.value)}><option value="">People and animals</option><option value="human">People</option><option value="animal">Animals</option></select></label>
      <label>Priority{priorityControl}</label>
      <label className="discover-pledge-filter"><input type="checkbox" checked={outstanding} onChange={e=>setOutstanding(e.target.checked)}/> Items available to pledge</label>
      <button className="discover-clear-filters" type="button" disabled={!activeFilters} onClick={()=>{setPriority('');setBeneficiary('');setOutstanding(false)}}>Clear filters</button>
    </div>
    {status}
    {(nearby.data||withinRadius)&&<div className="discover-results">
      {nearby.data&&<strong>{list.length.toLocaleString()} {list.length===1?'request':'requests'}</strong>}
      {withinRadius}
    </div>}
    {map?<div className="discover-map"><div className="map"><LazyMap points={points} initial={origin} selected={pin||selected?.id} onSelect={point=>setPin(point.id)}/></div>
      {selected?<LiveNeedCard need={selected}/>:active?<section className="panel stack"><h2>{active.title}</h2>
        {active.kind==='activity'?<CTA to={'/opportunities/'+active.id}>View activity</CTA>:active.kind==='organisation'?<p>{organisations.data?.find(org=>org.id===active.id)?.description||'Community organisation'}</p>:
        active.kind==='group'?<p>{groups.data?.find(group=>group.id===active.id)?.outstanding} outstanding items</p>:
        <p>{offers.data?.find(offer=>offer.id===active.id)?.available} available</p>}</section>:empty&&<p className="discover-empty">{empty}</p>}</div>:<>
      {empty&&<p className="discover-empty">{empty}</p>}
      {!!list.length&&<div className="discover-feed">{cards}</div>}
    </>}
  </div>;
}

function requestFulfilmentStatus(need:Need){
  return need.fulfilled?'Fulfilled':need.items.some(item=>item.delivered)?'Partially delivered':
    need.items.every(item=>item.total>0&&!item.outstanding)?'Fully reserved':need.items.some(item=>item.reserved)?'Partially reserved':'Open';
}

function isRequestUrgent(need:Need){
  return need.urgent||need.priority==='urgent';
}

export function Detail(){
  const {id}=useParams();
  const {signedIn}=useLive();
  const result=useRemote<Need>(id?'/requests/'+encodeURIComponent(id):null);
  const {data:profile}=useProfile();
  const [params,setParams]=useSearchParams();
  const editing=params.get('edit')==='true';
  const need=result.data;
  const ngo=profile?.organisationId;
  if (need && ngo) return <NgoRequestDetail key={need.id} need={need} organisationId={ngo}/>;
  return <><Heading title="Request details" back={ngo?'/ngo/requests':'/nearby'}/><Status {...result}/>
    {need&&<div className="split"><PhotoPanel image={requestImage(need)} title={requestTitle(need)} sub={formatLocation(need.location)}/><div className="panel stack">
      <div className="line"><span className="pill">{need.urgent?'Urgent':need.items[0]?.category}</span><SaveRequest id={need.id}/></div>
      <p>{need.description}</p>
      <div className="fact"><b>Contact phone number</b>{need.contactPhone?<a className="inline" href={'tel:'+need.contactPhone.replace(/[^+0-9]/g,'')}>{need.contactPhone}</a>:signedIn?'Unavailable':<Link className="inline" to={'/signin?next='+encodeURIComponent('/requests/'+need.id)}>Sign in to view</Link>}</div>
      {need.requiredBy&&<p>Required by {formatTime(need.requiredBy)}</p>}
      {need.beneficiaryCount!=null&&<div className="fact"><b>Number of beneficiaries</b>{need.beneficiaryCount}</div>}
      {need.additionalInfo&&<div className="stack"><b>Any other information</b><p>{need.additionalInfo}</p></div>}
      {need.items.map(item=><div className="stack" key={item.id}><b>{item.name}</b>
        <Progress done={item.delivered} total={item.total}/>
        <div className="fact">{noQuantity(item)?<>Quantity not specified<b>{helpStatus(item)}</b></>:<>{item.delivered} of {item.total} delivered · {item.reserved} pledged<b>{item.outstanding} available</b></>}</div>
      </div>)}
      {!ngo&&need.items.some(item=>item.outstanding>0)&&<><small>Coordinate with the reporter before you travel.</small><CTA to={'/pledge/'+need.id}>Help</CTA></>}
      {(need.mine||(profile?.organisationId&&profile.organisationId===need.organisationId))&&<Link className="inline" to={'/requests/'+need.id+'/coordination'}>View coordination details</Link>}

      {need.mine&&(!editing?<button className="btn secondary" onClick={()=>setParams({edit:'true'})}>Edit request</button>:
        <EditRequest key={need.id} need={need} close={()=>setParams({})}/>)}

    </div></div>}
  </>;
}

function NgoRequestDetail({need,organisationId}:{need:Need;organisationId:string}){
  const [params,setParams]=useSearchParams();
  const [itemId,setItemId]=useState(need.items.find(i=>i.outstanding)?.id ?? need.items[0]?.id);
  const [findingMore,setFindingMore]=useState(false);
  const [details,setDetails]=useState(false);
  const item=need.items.find(i=>i.id===itemId) ?? need.items[0];
  const canMatch=!need.organisationId || need.organisationId===organisationId;
  const showStatus=params.get('view')==='status' || Boolean(item && (item.reserved || item.delivered || !item.outstanding));
  const editing=need.mine && params.get('edit')==='true';
  const matching=item && canMatch && item.outstanding>0 && !noQuantity(item) && (!showStatus || findingMore);
  const viewDetails=()=>setDetails(true);
  const closeDetails=()=>{setDetails(false); if(editing)setParams({},{replace:true});};
  return <article className="ngo-request-detail stack">
    <div className="ngo-request-bar"><BackLink to="/ngo/requests" useHistory/><SaveRequest id={need.id} className="save"/></div>
    <div className="ngo-request-hero"><Art name={requestImage(need)} alt=""/><div>
      <span className="pill">{isRequestUrgent(need)?'Urgent':requestFulfilmentStatus(need)}</span>
      <h1>{item?.name || 'Request details'}</h1><small><MapPin size={15}/>{formatLocation(need.location)}</small>
    </div></div>
    {need.items.length>1&&<label>Requested item<select value={itemId} onChange={e=>{setItemId(e.target.value);setFindingMore(false);}}>
      {need.items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>}
    {item && (noQuantity(item)?<p>{helpStatus(item)} · Quantity unspecified</p>:<div className="ngo-request-counts">
      {[[item.outstanding,'Still needed'],[item.reserved,'Reserved'],[item.delivered,'Delivered']].map(([n,label])=><div key={label}><b>{n}</b><small>{label}</small></div>)}
    </div>)}
    {matching&&<SmartMatching key={item.id} need={need} item={item} viewDetails={viewDetails} onReserved={()=>{setFindingMore(false);setParams({view:'status'},{replace:true});}}/>}
    <NgoRequestStatus requestId={need.id} item={item} matching={Boolean(matching)} canCoordinate={need.mine || need.organisationId===organisationId}
      buttons={<div className="ngo-request-buttons"><button className="btn secondary" onClick={viewDetails}>View details</button>
        {canMatch && item && !noQuantity(item) && item.outstanding>0 && <button className="btn secondary" onClick={()=>setFindingMore(true)}>Find more offers</button>}</div>}/>
    {(details||editing)&&<OfferSheet title="Request details" close={closeDetails}>
      <p><b>{need.organisationId?'Accepted for coordination':'Awaiting NGO acceptance'}</b></p>
      {canMatch&&!need.organisationId&&!need.fulfilled&&<AcceptRequest requestId={need.id}/>}
      <p>{need.description}</p>
      {need.requiredBy&&<p>Required by {formatTime(need.requiredBy)}</p>}
      {need.additionalInfo&&<p>{need.additionalInfo}</p>}
      {need.beneficiaryCount!=null&&<p>People helped · {need.beneficiaryCount}</p>}
      {need.contactPhone&&<a className="btn secondary" href={'tel:'+need.contactPhone.replace(/[^+0-9]/g,'')}>Call reporter · {need.contactPhone}</a>}
      {item?.specifications&&<p>{item.specifications}</p>}
      {need.mine&&(editing?<EditRequest key={need.id} need={need} close={closeDetails}/>:<button className="btn secondary" onClick={()=>setParams({edit:'true'},{replace:true})}>Edit request</button>)}
    </OfferSheet>}
  </article>;
}

function EditRequest({need,close}:{need:Need;close:()=>void}){
  const [description,setDescription]=useState(need.description);
  const [contact,setContact]=useState(need.contactPhone||'');
  const [optional,setOptional]=useState(()=>optionalRequestDetails(need));
  const [urgent,setUrgent]=useState(need.urgent);
  const [itemId,setItemId]=useState(need.items[0]?.id);
  const [quantities,setQuantities]=useState<Record<string,number>>({});
  const [error,setError]=useState('');
  const action=useAction();
  const item=need.items.find(value=>value.id===itemId);
  const quantity=item?quantities[item.id]??(noQuantity(item)?0:item.total):0;
  return <form className="stack" onSubmit={async e=>{
    e.preventDefault();
    try{
      if((contact.trim()||need.contactPhone)&&!validPhone(contact))throw new Error('Enter a valid contact phone number.');
      const edited=await action.run('/requests/'+need.id,'PATCH',{description,...checkedOptionalDetails(optional),urgent,
        ...(contact.trim()?{contact:contact.trim()}:{}),
        ...(item&&quantity>0&&(noQuantity(item)||quantity!==item.total)?{itemId:item.id,quantity}:{})});
      if(edited)close();
    }catch(failure){setError(message(failure))}
  }}>
    <label>Description<textarea required maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    <label>Contact phone number<input type="tel" autoComplete="tel" maxLength={40} value={contact} onChange={e=>setContact(e.target.value)}/></label>
    <small>Signed-in users can see this number in your request details.</small>
    <OptionalRequestFields value={optional} set={setOptional}/>
    <label className="check"><input type="checkbox" checked={urgent} onChange={e=>setUrgent(e.target.checked)}/> Urgent request</label>
    {item&&<>
      {need.items.length>1&&<label>Resource<select value={item.id} onChange={e=>{setQuantities({});setItemId(e.target.value)}}>
        {need.items.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}
      </select></label>}
      {noQuantity(item)?<label className="line quantity-field">Quantity (optional)<input type="text" aria-label="Quantity" inputMode="numeric" placeholder="Not specified" value={quantity||''}
        onChange={e=>{const raw=e.target.value;if(/^\d{0,5}$/.test(raw)&&Number(raw)<=10000)setQuantities({[item.id]:Number(raw)})}}/></label>:
      <div className="line"><b>Update quantity</b><Count value={quantity} min={Math.max(1,item.reserved+item.delivered)} max={10000}
        onChange={value=>setQuantities({[item.id]:value})}/></div>}
    </>}
    <Status error={error||action.error}/><div className="line"><button className="btn" disabled={action.pending}>Save request</button><button type="button" className="inline" disabled={action.pending} onClick={close}>Cancel</button></div>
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
  return <><Heading title="Offer help" sub="How would you like to help?"/><div className="split">{[['give','Donate supplies','List supplies for people who need them.','/donate'],['deliver','Volunteer','Bring your own supplies directly to someone nearby.','/volunteer']].map(([image,title,description,path])=><Link key={path} to={path} className="offer-card"><Art name={image}/><div><h2>{title} ↗</h2><p>{description}</p></div></Link>)}</div></>;
}

export function Donate(){
  const {state}=useLocation();
  const assistant=(state?.assistant as AssistantReply|undefined)?.draft;
  const {data:profile}=useProfile();
  const go=useNavigate();
  const action=useAction();
  const [items,setItems]=useState<RequestItem[]>(assistant?.items.length?itemsFromDraft(assistant.items,donationCategories):[donationResource]);
  const [photo,setPhoto]=useState('');
  const [loc,setLoc]=useState({...blankLocation,address:assistant?.locationHint||'',city:profile?.city||'',state:profile?.state||stateForCity(profile?.city)});
  const [contact,setContact]=useState(profile?.phone||'');
  const [instructions,setInstructions]=useState(assistant?.summary.slice(0,400)||'');
  const applyDraft=useCallback((draft:Extraction)=>{
    setLoc(current=>current.latitude||current.longitude?current:{...current,address:draft.locationHint});
    const suggested=itemsFromDraft(draft.items,donationCategories).filter(row=>row.category);
    setItems(rows=>mergeSuggestedItems(rows,suggested));
    return suggested.length>0;
  },[]);
  const suggestion=useDraftSuggestion(instructions,'offer',applyDraft);
  const [error,setError]=useState('');
  const [uploading,setUploading]=useState(false);
  const [photoKey,setPhotoKey]=useState('');

  function updateItem(index:number,changes:Partial<RequestItem>){
    setItems(current=>current.map((item,i)=>i===index?{...item,...changes,touched:true,...(changes.category&&changes.category!==item.category?{name:changes.category,specifications:undefined}:{})}:item));
  }

  async function submit(){
    if(!contact.trim()){
      setError('Enter your private contact for coordination.');return;
    }
    if(items.some(item=>!item.category)){
      setError('Choose a resource category for each donation.');return;
    }
    if(items.some(item=>!Number.isInteger(item.quantity)||item.quantity<0||item.quantity>10000)){
      setError('Enter a whole-number quantity from 1 to 10,000 for each donation.');return;
    }
    let location:Location;
    try {
      location=validLocation(loc);
    }catch(failure){setError(message(failure));return}
    if(!action.requireSignIn())return;
    setError('');
    setUploading(true);
    try{
      const key=photo&&(photoKey||await uploadMedia('/media/photos/upload',await (await fetch(photo)).blob()));
      if(key&&key!==photoKey)setPhotoKey(key);
      const saved=await action.run<{offers:Offer[]}>('/offers','POST',{items:items.map(item=>({category:item.category,name:item.name||item.category,quantity:item.quantity||null,specifications:item.specifications?.trim()})),location,contact:contact.trim(),instructions,photoKey:key||undefined});
      if(saved?.offers.length)go('/donations/track?offer='+saved.offers[0].id);
    }catch(failure){setError(message(failure))}
    finally{setUploading(false)}
  }

  return <><Heading title="Donate supplies" sub="List the supplies you can donate." back="/offer"/><div className="split">
    <PhotoPanel image={photo||undefined} title="Donation photo" photoUpload={{photo,set:value=>{setPhoto(value);setPhotoKey('')},description:'Show the supplies you can donate',disabled:uploading||action.pending}}/>
    <section className="panel stack">
      <div className="request-description">
        <label>Describe your donation (optional)<textarea placeholder="For example, two quilts and five jackets in Sitapura, Jaipur" maxLength={400} value={instructions} onChange={e=>setInstructions(e.target.value)}/></label>
        <VoiceInput iconOnly onText={value=>setInstructions(value.slice(0,400))}/>
      </div>
      <button className="btn secondary" disabled={!instructions.trim()||suggestion.pending||uploading||action.pending}
        onClick={()=>{if(action.requireSignIn())suggestion.fill()}}>{suggestion.pending?'Filling automatically…':'Fill it automatically with AI'}</button>
      <Status error={suggestion.error}/>
      {suggestion.filled!==undefined&&<small role="status">{suggestion.filled
        ?'Review your items and confirm the pickup location.'
        :'Choose the supplies you can donate below.'}</small>}
      {items.map((item,index)=><section className="stack" key={index}>
        <h3>Resource category</h3>
        <div className="choices request-categories" role="group" aria-label="Resource category">
          {donationCategories.map(({category,label})=><button key={category} type="button" aria-pressed={category===item.category} className={category===item.category?'chosen':''} onClick={()=>updateItem(index,{category})}>{label}</button>)}
        </div>
        <label className="line quantity-field">{item.name||'Item'} quantity (optional)<input type="text" aria-label="Quantity" inputMode="numeric" placeholder="Unspecified" value={item.quantity||''} onChange={e=>{const raw=e.target.value;if(/^\d{0,5}$/.test(raw)&&(!raw||Number(raw)>0)&&Number(raw)<=10000)updateItem(index,{quantity:Number(raw)})}}/></label>
        {item.specifications!==undefined&&<label>Item details (optional)<input value={item.specifications} maxLength={300}
          onChange={e=>updateItem(index,{specifications:e.target.value})}/></label>}
        {items.length>1&&<button className="inline" onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Remove category</button>}
      </section>)}
      <button className="inline" disabled={items.length>=15} onClick={()=>setItems(current=>[...current,donationResource])}>Add another category</button>
      <LocationFields label="Pickup location" value={loc} set={setLoc}/>
      <label>Private contact for coordination (required)<input required maxLength={250} placeholder="Phone number or email" value={contact} onChange={e=>setContact(e.target.value)}/></label>
      <Status error={error||action.error}/><button className="btn" disabled={uploading||action.pending} onClick={()=>void submit()}>List donation <ArrowRight size={16}/></button>
    </section>
  </div></>;
}

const stages=['Donation listed','Accepted by NGO','Pickup scheduled','Collected','Delivered'];
const stageKeys=['listed','accepted','scheduled','collected','delivered'];

function DonationLifecycle({status}:{status:string}){
  const stage=stageKeys.indexOf(status);
  return <section className="stack" aria-label="Donation lifecycle">
    <h2>Donation lifecycle</h2>
    <ol className="timeline">{stages.map((label,i)=><li className={i<=stage?'complete':''} aria-current={i===stage?'step':undefined} key={label}><Check size={15}/>{label}</li>)}</ol>
  </section>;
}

export function Track(){
  const {signedIn}=useLive();
  const result=useRemote<Offer[]>(signedIn?'/offers?mine=true':null);
  const [params]=useSearchParams();
  const d=result.data?.find(offer=>offer.id===params.get('offer'))||result.data?.[0];
  const photo=useRemote<{url:string}>(d?.hasPhoto?'/offers/'+d.id+'/photo':null);
  return <><Heading title="Track donation" back="/profile"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fdonations%2Ftrack">Sign in to see your donations</CTA>}
    {result.data?.length===0&&<><p className="notice">You haven’t listed a donation yet.</p><CTA to="/donate">List a donation</CTA></>}
    {d&&<div className="split"><PhotoPanel image={photo.data?.url} title={d.total+' '+d.name.toLowerCase()} sub={[d.location.area,formatTime(d.availableFrom)].filter(Boolean).join(' · ')}/>
      <section className="panel stack"><DonationLifecycle status={d.status}/><Status error={photo.error}/>
        <p>{d.available} available of {d.total}</p>
        {d.contact&&<div className="fact"><b>Private contact</b>{d.contact}</div>}
        {d.instructions&&<p>{d.instructions}</p>}
        {['listed','accepted','scheduled'].includes(d.status)&&<EditDonation key={d.id} offer={d}/>}
        {d.organisationId&&<Link className="btn secondary" to={'/chats/offer-'+d.id}><MessageCircle size={17}/>Chat with organisation</Link>}
        {result.data?.filter(offer=>offer.id!==d.id).map(offer=><Row key={offer.id} title={offer.name} detail={offer.status} to={'/donations/track?offer='+offer.id}/>)}
      </section></div>}
  </>;
}

function EditDonation({offer}:{offer:Offer}){
  const [editing,setEditing]=useState(false);
  const [category,setCategory]=useState(offer.category);
  const [quantity,setQuantity]=useState(offer.total);
  const [contact,setContact]=useState(offer.contact||'');
  const [instructions,setInstructions]=useState(offer.instructions||'');
  const [loc,setLoc]=useState<LocationDraft>({...blankLocation,...offer.location,state:offer.location.state||'',address:offer.location.address||'',latitude:String(offer.location.latitude),longitude:String(offer.location.longitude)});
  const [error,setError]=useState('');
  const action=useAction();
  const committed=offer.total-offer.available;
  const canEditQuantity=offer.status==='listed';
  const canEditResource=canEditQuantity&&!committed;
  if(!editing)return <button className="btn secondary" onClick={()=>{
    setCategory(offer.category);setQuantity(offer.total);setContact(offer.contact||'');setInstructions(offer.instructions||'');
    setLoc({...blankLocation,...offer.location,state:offer.location.state||'',address:offer.location.address||'',latitude:String(offer.location.latitude),longitude:String(offer.location.longitude)});
    setError('');action.setError('');setEditing(true);
  }}>Edit donation</button>;
  return <form className="stack" onSubmit={async event=>{
    event.preventDefault();setError('');
    try{
      if(!contact.trim())throw new Error('Enter your private contact for coordination.');
      const changes:Record<string,unknown>={contact:contact.trim(),instructions:instructions.trim()};
      if(canEditQuantity&&quantity>0&&quantity!==offer.total)changes.quantity=quantity;
      if(canEditResource){
        if(category!==offer.category)Object.assign(changes,{category,name:category});
        const locationChanged=loc.latitude!==String(offer.location.latitude)||loc.longitude!==String(offer.location.longitude)||loc.address!==(offer.location.address||'')||loc.city!==offer.location.city||loc.area!==offer.location.area||loc.state!==(offer.location.state||'')||loc.landmark!==(offer.location.landmark||'');
        if(locationChanged)changes.location=validLocation(loc);
      }
      if(await action.run('/offers/'+offer.id,'PATCH',changes))setEditing(false);
    }catch(failure){setError(message(failure))}
  }}>
    <h3>Edit donation</h3>
    {canEditResource&&<label>Resource category<select value={category} onChange={event=>setCategory(event.target.value)}>
      {!donationCategories.some(item=>item.category===offer.category)&&<option>{offer.category}</option>}
      {donationCategories.map(item=><option key={item.category} value={item.category}>{item.label}</option>)}
    </select></label>}
    {canEditQuantity&&<label>Quantity<input type="text" inputMode="numeric" placeholder={String(offer.total||'Unspecified')} value={quantity||''} onChange={event=>{if(/^\d{0,5}$/.test(event.target.value))setQuantity(Number(event.target.value))}}/></label>}
    {canEditResource&&<LocationFields label="Pickup location" value={loc} set={setLoc}/>}
    <label>Private contact for coordination (required)<input required maxLength={250} value={contact} onChange={event=>setContact(event.target.value)}/></label>
    <label>Describe your donation (optional)<textarea placeholder="For example, two quilts and five jackets" maxLength={400} value={instructions} onChange={event=>setInstructions(event.target.value)}/></label>
    <Status error={error||action.error}/>
    <div className="line"><button className="btn" disabled={action.pending}>Save donation</button><button type="button" className="inline" disabled={action.pending} onClick={()=>setEditing(false)}>Cancel</button></div>
  </form>;
}

export function Contribution(){
  const {id}=useParams();
  const {data:profile}=useProfile();
  const result=useRemote<Need>(id?'/requests/'+encodeURIComponent(id):null);
  const n=result.data;
  return n?<PledgeForm key={n.id} need={n}/>:<><Heading title="Your contribution" back={profile?.organisationId?'/ngo/requests':'/nearby'}/><Status {...result}/></>;
}

function PledgeForm({need}:{need:Need}){
  const active=need.items.filter(item=>item.outstanding>0);
  const [chosen,setChosen]=useState('');
  const item=active.find(row=>row.id===chosen)||active[0];
  const [count,setCount]=useState(1);
  const action=useAction();
  const go=useNavigate();
  const organisation=useProfile().data?.organisationId;
  const remaining=item?.outstanding||0;
  const quantity=Math.min(count,remaining);
  async function submit(){
    if(!item)return;
    const saved=await action.run<{allocations:Allocation[]}>('/allocations','POST',{itemId:item.id,quantity});
    if(saved?.allocations.length)go(organisation?'/requests/'+need.id:'/commitment?allocation='+saved.allocations[0].id);
  }
  const unknown=noQuantity(item);
  return <><Heading title="Your contribution" back={'/requests/'+need.id}/><div className="split"><PhotoPanel image={requestImage(need)} title={requestTitle(need)} sub={!item?undefined:unknown?helpStatus(item):item.delivered+' of '+item.total+' delivered'}/><section className="panel stack">
    <h2>{unknown?'Can you help with this?':'How much can you bring?'}</h2>
    {active.length>1&&<label>Resource<select value={item?.id} onChange={e=>{setChosen(e.target.value);setCount(1)}}>{active.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}</select></label>}
    {item?<>{unknown?<p>The reporter didn’t give a quantity. Bring what you can and agree the details with them.</p>:<>
      <Choices items={['Some items','All '+remaining]} value={quantity===remaining?'All '+remaining:'Some items'} set={value=>setCount(value.startsWith('All')?remaining:1)}/>
      <Count value={quantity} max={remaining} onChange={setCount}/><p>{remaining-quantity} still available after this pledge.</p></>}
      <Status error={action.error}/>
      <button className="btn" disabled={action.pending} onClick={()=>void submit()}>{unknown?'I’ll help with '+item.name.toLowerCase():'Pledge '+quantity+' '+item.name.toLowerCase()}</button>
    </>:<p>All items are currently pledged or delivered.</p>}
  </section></div></>;
}

export function Commitment(){
  const {signedIn}=useLive();
  const {data:profile}=useProfile();
  const result=useRemote<Allocation[]>(signedIn?'/allocations':null);
  const [params]=useSearchParams();
  const allocations=result.data?.filter(item=>item.mine||item.coordinator)||[];
  const current=allocations.find(item=>item.id===params.get('allocation'))||allocations[0];
  return <><Heading title="My commitment" back={profile?.organisationId?'/ngo':'/volunteer'}/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fcommitment">Sign in to see your commitments</CTA>}
    {current?<CommitmentPanel key={current.id} allocation={current}/>:result.data&&<p className="notice">You haven’t made a commitment yet.</p>}
    {allocations.filter(item=>item.id!==current?.id).map(item=><Row key={item.id} title={item.deliveryTime?formatTime(item.deliveryTime):pledgeLabel(item)} detail={item.status} to={'/commitment?allocation='+item.id}/>)}
  </>;
}

function pledgeLabel(allocation:Allocation){
  const name=(allocation.item?.name||'items').toLowerCase();
  return noQuantity(allocation.item)?'Helping with '+name:'Pledged '+allocation.quantity+' '+name;
}

function CommitmentPanel({allocation}:{allocation:Allocation}){
  const result=useRemote<Need>('/requests/'+allocation.requestId);
  const item=result.data?.items.find(value=>value.id===allocation.itemId);
  return <><Status {...result}/>{item&&<div className="split"><PhotoPanel image="deliver" title={noQuantity(item)?'You’re helping with '+item.name.toLowerCase():'You pledged '+allocation.quantity+' '+item.name.toLowerCase()} sub={[result.data?.location.area,formatTime(allocation.deliveryTime)].filter(Boolean).join(' · ')}/><div className="panel stack">
    <Row to={'/requests/'+allocation.requestId+'/coordination'} title="Contact reporter"/>
    <ContributionActions allocation={allocation}/>
  </div></div>}</>;
}

function AcceptRequest({requestId}:{requestId:string}){
  const action=useAction();
  return <><button className="btn" disabled={action.pending} onClick={()=>void action.run('/requests/'+requestId+'/adopt','POST',{})}>Accept request</button>
    <Status error={action.error}/></>;
}

const isCollected=(a:Allocation)=>a.collectionStatus==='collected'||a.collectionStatus==='delivered';
const itemCount=(count:number)=>count+(count===1?' item':' items');
const total=(list:Allocation[],value:(a:Allocation)=>number)=>list.reduce((sum,a)=>sum+value(a),0);

// The NGO's view of one requested item: what it reserved, what still has to be collected or delivered, and the next step.
function NgoRequestStatus({requestId,item,matching,buttons,canCoordinate}:{
  requestId:string; item?:Need['items'][number]; matching:boolean; buttons:ReactNode; canCoordinate:boolean;
}){
  const result=useRemote<Allocation[]>('/allocations?requestId='+encodeURIComponent(requestId));
  const allocations=result.data?.filter(a=>(a.coordinator||a.mine) && (!item||a.itemId===item.id)) ?? [];
  const active=allocations.filter(a=>a.status!=='cancelled');
  const pickups=active.filter(a=>a.offerId && a.collectionStatus && !isCollected(a) && a.reserved>0);
  const dropOffs=pickups.filter(a=>a.collectionMethod==='drop_off');
  const dropOff=pickups.length>0 && dropOffs.length===pickups.length;
  const unknown=item?noQuantity(item):false;
  const reserved=total(allocations,a=>a.status==='cancelled'?a.delivered:a.quantity);
  const handedOver=active.length>0 && active.every(a=>a.pending>0 || a.delivered>=a.quantity);
  const confirmed=active.length>0 && active.every(a=>a.delivered>=a.quantity);
  const split=([
    [total(active.filter(isCollected),a=>a.quantity),'collected'],
    [total(pickups.filter(a=>a.collectionMethod!=='drop_off'),a=>a.reserved),'awaiting pickup'],
    [total(dropOffs,a=>a.reserved),'awaiting drop-off'],
    [total(active.filter(a=>!a.collectionStatus),a=>a.quantity),'pledged by donors'],
  ] as [number,string][]).filter(([count])=>count>0);
  const toUpdate=active.some(a=>a.canSubmit||a.canReceive||a.canConfirm);
  const steps:{label:string;sub?:string;done:boolean}[]=[
    {label:unknown?(item?.name||'Items')+' requested':itemCount(item?.total??0)+' requested',done:true},
    reserved>0
      ?{label:unknown?'Help offered':itemCount(reserved)+' reserved',done:true,
        sub:unknown?undefined:split.length===1&&split[0][1]==='collected'?'Already collected by your NGO':split.map(([count,label])=>count+' '+label).join(' · ')}
      :{label:'Reserve items',sub:'Choose an offer to reserve.',done:false},
    pickups.length
      ?{label:dropOff?'Arrange drop-off':'Arrange pickup',done:false,
        sub:pickups.some(a=>a.collectionStatus!=='scheduled')?'Contact the donor to agree on a time.'
          :dropOff?'Drop-off scheduled. Mark it received when it arrives.':'Pickup scheduled. Mark it picked up once collected.'}
      :{label:'Coordinate delivery',done:handedOver,
        sub:handedOver?undefined:toUpdate?'Confirm a time and place with the reporter, then update the delivery under Manage donations.':'Confirm a time and place with the reporter.'},
    {label:'Delivery confirmed',done:confirmed,
      sub:confirmed?'All reserved items delivered.':handedOver?(active.some(a=>a.canConfirm)?'Review and confirm it under Manage donations.':'Waiting for the reporter to confirm.'):undefined},
  ];
  const current=steps.findIndex(step=>!step.done);
  const coordination='/requests/'+requestId+'/coordination';
  const show=allocations.length>0;
  return <>
    <Status loading={result.loading&&!result.data} error={result.error}/>
    {show&&<section className="ngo-status" aria-label="Delivery status">
      <h2>Delivery status</h2>
      <ol className="ngo-timeline">{steps.map((step,i)=><li key={step.label} className={step.done?'done':''} aria-current={i===current?'step':undefined}>
        <span aria-hidden="true">{step.done?<Check size={15} strokeWidth={3}/>:i+1}</span>
        <div><b>{step.label}</b>{step.sub&&<small>{step.sub}</small>}</div></li>)}</ol>
      <details className="ngo-manage">
        <summary>Manage donations<small>{toUpdate?'Update delivery':allocations.length===1?'1 donation':allocations.length+' donations'}</small></summary>
        <div className="stack">
          {allocations.map(a=>allocations.length===1?<AssignmentTimeline key={a.id} allocation={a}/>:
            <details key={a.id}><summary>{noQuantity(a.item)?a.item?.name:a.quantity+' × '+(a.item?.name||'items')} · {a.status==='cancelled'?'Cancelled':a.collectionStatus || a.status}</summary>
              <AssignmentTimeline allocation={a}/></details>)}
          {canCoordinate&&<Link className="inline" to={coordination}>Coordination details</Link>}
        </div>
      </details>
    </section>}
    {!matching&&buttons}
    {!matching&&show&&canCoordinate&&(pickups.length>0||!confirmed)&&<div className="ngo-request-footer">
      {pickups.length
        ?<Link className="btn" to={'/pickup?offer='+encodeURIComponent(pickups[0].offerId!)}>{pickups[0].collectionMethod==='drop_off'?'Arrange drop-off':'Arrange pickup'}<ArrowRight size={18}/></Link>
        :<Link className="btn" to={coordination}>Coordinate delivery<ArrowRight size={18}/></Link>}
    </div>}
  </>;
}

function AssignmentTimeline({allocation:a}:{allocation:Allocation}){
  const action=useAction();
  const collection=a.collectionStatus;
  const dropOff=a.collectionMethod==='drop_off';
  const scheduled=collection==='scheduled';
  const collected=collection==='collected'||collection==='delivered';
  const cancelled=a.status==='cancelled';
  const steps=[
    {label:'Supplies reserved',done:true},
    ...(collection?[{label:dropOff?'Drop-off arranged':'Pickup arranged',done:scheduled||collected},
      {label:dropOff?'Drop-off received':'Picked up',done:collected}]:[]),
    {label:'Delivery submitted',done:a.pending>0||a.delivered===a.quantity},
    {label:'Delivery confirmed',done:a.delivered===a.quantity},
  ];
  const next=steps.findIndex(step=>!step.done);
  return <article className="stack assignment-tracker">
    <h3>{noQuantity(a.item)?a.item?.name:a.quantity+' '+(a.item?.name||'items')}</h3>
    <ol aria-label="Assignment timeline">{steps.map((step,i)=><li key={step.label}
      aria-current={!cancelled&&i===next?'step':undefined} className={step.done?'complete':''}>
      <span aria-hidden="true">{step.done?'✓':i+1}</span>{step.label}</li>)}</ol>
    {cancelled&&<p>Remaining pledge cancelled · {a.delivered} delivered.</p>}
    {!cancelled&&collection&&!collected&&a.coordinator&&a.offerId&&
      <button className="btn" disabled={action.pending} onClick={()=>void action.run('/offers/'+a.offerId,'PATCH',{status:scheduled?'collected':'scheduled'})}>
        {scheduled?(dropOff?'Mark drop-off received':'Mark picked up'):(dropOff?'Arrange drop-off':'Arrange pickup')}</button>}
    {collection&&a.offerId&&<Link className="inline" to={'/pickup?offer='+a.offerId}>Collection details</Link>}
    <Status error={action.error}/>
    {!cancelled&&<ContributionActions allocation={a}/>}
  </article>;
}

function ContributionActions({allocation}:{allocation:Allocation}){
  const action=useAction();
  const remaining=allocation.received>0?Math.min(allocation.reserved,allocation.received):allocation.reserved;
  const [count,setCount]=useState(1);
  const unknown=noQuantity(allocation.item);
  return <>
    <Row to={'/chats/'+allocation.id} title="Message about this contribution"/>
    <h2>Update delivery</h2><p>{unknown?(allocation.delivered?'Delivery confirmed':'Not delivered yet'):allocation.delivered+' confirmed of '+allocation.quantity+' pledged'}</p>
    {allocation.pending>0&&<p className="notice">{unknown?'Waiting for the reporter to confirm.':allocation.pending+' awaiting confirmation.'}</p>}
    {allocation.canConfirm&&<CTA to={'/confirm?allocation='+allocation.id}>Review delivery</CTA>}
    {!unknown&&(allocation.canSubmit||allocation.canReceive)&&<><p>{allocation.canReceive?'How many items were collected or delivered?':'How many did you deliver?'}</p><Count value={Math.min(count,allocation.reserved)} max={allocation.reserved} onChange={setCount}/></>}
    {allocation.canSubmit&&<>
      <button className="btn" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'submit',quantity:Math.min(count,remaining)})}>{unknown?'Mark as delivered':'Submit for confirmation'}</button>
    </>}
    {allocation.canReceive&&<button className="btn secondary" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'receive',quantity:Math.min(count,allocation.reserved-allocation.pending-allocation.received)})}>Mark received</button>}
    {allocation.canCancel&&<button className="inline" disabled={action.pending} onClick={()=>void action.run('/allocations/'+allocation.id,'PATCH',{action:'cancel'})}>Cancel remaining pledge</button>}
    <Status error={action.error}/>
  </>;
}

export function Ngo({section}:{section:'Donations'|'Requests'}){
  const {signedIn}=useLive();
  const profile=useProfile();
  const organisation=profile.data?.organisationId;
  const orgResult=useRemote<{id:string;name:string}[]>(organisation?'/organisations':null);
  const name=orgResult.data?.find(org=>org.id===organisation)?.name||'Organisation';
  useAssistantPageContext(section==='Donations'?'/ngo':'/ngo/requests');
  const offers=useRemote<Offer[]>(organisation&&section==='Donations'?'/offers':null);
  const requests=useRemote<Need[]>(organisation&&section==='Requests'?'/requests?active=true':null);
  const pickups=offers.data?.filter(offer=>offer.delivery!=='personal'&&offer.status!=='collected'&&offer.status!=='delivered');
  const inventory=offers.data?.filter(offer=>offer.organisationId===organisation&&offer.status==='collected');
  const delivered=offers.data?.filter(offer=>offer.organisationId===organisation&&offer.status==='delivered');
  const accessStatus=<><Status {...profile}/>
    {!signedIn&&<CTA to="/signin?next=%2Fngo">Sign in with an organisation account</CTA>}
    {profile.data&&!organisation&&<p className="notice">This dashboard is available to organisation accounts.</p>}</>;

  const isDonations=section==='Donations';

  return <div className="ngo-dashboard-screen">
    <Heading title={section} sub={organisation?name:undefined} back={false}/>
    {accessStatus}
    {organisation&&<>
      <div className="ngo-hero"><div><span className="kicker">VERIFIED ORGANISATION</span><h2>{name}</h2><p>Community collections and deliveries</p></div><Art name="ngo-van"/></div>
      {!isDonations&&<div className="toolbar ngo-requests-tools"><Link className="btn" to="/request">Publish an organisation need</Link><Link className="btn secondary" to="/my-requests">My requests</Link></div>}
      <Status loading={isDonations?offers.loading:requests.loading} error={(isDonations?offers.error:requests.error)||orgResult.error}/>
      {isDonations?<div className="split ngo-donations-grid">
        <section className="ngo-donation-section"><h2>Available for pickup</h2>
          {pickups?.map(offer=><DonationRow key={offer.id} offer={offer} to={'/pickup?offer='+offer.id}/>)}
          {pickups?.length===0&&<p className="ngo-donation-empty">No pickup offers to show.</p>}
        </section>
        <section className="ngo-donation-section"><h2>Collected inventory</h2>
          {inventory?.map(offer=><DonationRow key={offer.id} offer={offer} to={'/distribution?offer='+offer.id}/>)}
          {inventory?.length===0&&<p className="ngo-donation-empty">No collected items to show.</p>}
          {Boolean(delivered?.length)&&<><h2>Delivered donations</h2>{delivered?.map(offer=><DonationRow key={offer.id} offer={offer} to={'/distribution?offer='+offer.id}/>)}</>}
        </section>
      </div>:<div className="cards ngo-requests-list">{requests.data?.map(need=><NgoRequestRow key={need.id} need={need}/>)}
        {requests.data?.length===0&&<p>No open requests.</p>}
      </div>}
    </>}
  </div>;
}

function DonationRow({offer,to}:{offer:Offer;to:string}){
  const photo=useRemote<{url:string}>(offer.hasPhoto?'/offers/'+offer.id+'/photo':null);
  const delivered=offer.status==='delivered';
  const collected=offer.status==='collected';
  const pending=!delivered&&!collected;
  const title=(delivered?offer.total:offer.available).toLocaleString('en-IN')+' '+offer.name.toLowerCase();
  const status=offer.delivery==='drop_off'&&offer.status==='scheduled'?'Drop-off scheduled':stages[stageKeys.indexOf(offer.status)]||offer.status;
  const action=delivered?'View details':collected?'View inventory':offer.delivery==='drop_off'?'Drop-off details':'Pickup details';
  return <article className="ngo-donation-row">
    <div className="ngo-donation-thumb">
      {photo.data?.url?<Art name={photo.data.url} alt={offer.name}/>:<Package size={24} aria-hidden="true"/>}
    </div>
    <div className="ngo-donation-info">
      <h3>{title}</h3>
      <p><MapPin size={14} aria-hidden="true"/>{formatLocation(offer.location)}</p>
      <span className={'ngo-donation-status'+(pending?' pending':'')}>{status}</span>
    </div>
    <Link className={'ngo-donation-action'+(pending?' primary':'')} to={to} aria-label={action+' for '+title}>{action}<ArrowUpRight size={15} aria-hidden="true"/></Link>
    {photo.error&&<div className="ngo-donation-photo-error"><Status error={photo.error}/></div>}
  </article>;
}

function NgoRequestRow({need}:{need:Need}){
  const title=requestTitle(need);
  const path='/requests/'+need.id;
  const priority=isRequestUrgent(need)?'Urgent':need.priority==='high'?'High priority':'Normal priority';
  return <article className="ngo-request-row">
    <Link className="ngo-request-image" to={path}><Art name={requestImage(need)} alt={title}/></Link>
    <div className="ngo-request-info">
      <span className="ngo-request-priority" data-priority={isRequestUrgent(need)?'urgent':need.priority||'normal'}>{priority}</span>
      <h3><Link to={path}>{title}</Link></h3>
      <p><MapPin size={14} aria-hidden="true"/>{formatLocation(need.location)}{need.distance!=null&&' · '+need.distance+' km'}</p>
      <small>{[...new Set(need.items.map(item=>item.category))].join(', ')}</small>
    </div>
    <div className="ngo-request-actions">
      <Link className="ngo-donation-action primary" to={path}>View request <ArrowUpRight size={15} aria-hidden="true"/></Link>
      <Link className="ngo-donation-action" to={path+'?view=status'}>View status</Link>
      {need.mine&&<Link className="ngo-donation-action" to={path+'?edit=true'}>Edit request</Link>}
      <SaveRequest className="ngo-request-save" id={need.id}/>
    </div>
  </article>;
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
  return <><Heading title="Pickup details" back="/ngo" historyBack/><Status {...result}/>{!id&&<CTA to="/ngo">Choose a pickup</CTA>}
    {d&&<div className="split"><div className="stack"><PhotoPanel image={photo.data?.url} title={d.total+' '+d.name.toLowerCase()} sub={d.condition||undefined}/><Status error={photo.error}/></div><div className="panel stack collection-details">
      <h2>Collection details</h2>
      <div className="fact"><b>Status</b><span>{stages[stageKeys.indexOf(d.status)]||d.status}</span></div>
      <div className="fact"><b>Pickup address</b><span>{formatLocation(d.location,true)}</span></div>
      {d.location.landmark&&<div className="fact"><b>Landmark</b><span>{d.location.landmark}</span></div>}
      <div className="fact"><b>Collection time</b><span>{[formatTime(d.availableFrom),formatTime(d.availableUntil)].filter(Boolean).join(' – ')||'To be coordinated'}</span></div>
      <div className="fact"><b>Donor contact</b><span>{d.contact||'No contact provided'}</span></div>
      {d.instructions&&<><h3>Additional information</h3><p>{d.instructions}</p></>}
      {d.organisationId===org&&<Link className="btn secondary" to={'/chats/offer-'+d.id}><MessageCircle size={17}/>Chat with donor</Link>}
      {canAccept&&<button className="btn" disabled={action.pending} onClick={()=>void action.run('/offers/'+d.id,'PATCH',{status:'scheduled'})}>{d.delivery==='drop_off'?'Accept drop-off':'Accept pickup'}</button>}
      {canCollect&&<button className="btn" disabled={action.pending} onClick={()=>void action.run('/offers/'+d.id,'PATCH',{status:'collected'})}>{d.delivery==='drop_off'?'Mark received':'Mark collected'}</button>}
      {d.status==='collected'&&<CTA to={'/distribution?offer='+d.id}>Plan distribution</CTA>}
      <Status error={action.error}/>
      <DonationLifecycle status={d.status}/>
    </div></div>}
  </>;
}

export function Distribution(){
  const {data:profile}=useProfile();
  const [params]=useSearchParams();
  const id=params.get('offer');
  const offer=useRemote<Offer>(id?'/offers/'+encodeURIComponent(id):null);
  const matches=useRemote<Match[]>(id&&profile&&!profile.organisationId?'/offers/'+encodeURIComponent(id)+'/matches':null);
  return <><Heading title={profile?.organisationId?'Donation details':'Plan distribution'} back={profile?.organisationId?'/ngo':'/offer'} sub={offer.data?offer.data.available+' '+offer.data.name+' available for allocation.':undefined}/>
    {!id&&<CTA to={profile?.organisationId?'/ngo':'/donations/track'}>Choose a donation</CTA>}
    <Status loading={offer.loading||matches.loading} error={offer.error||matches.error}/>
    {offer.data&&<div className="stack">
      <DistributionDonation offer={offer.data}/>
      {profile?.organisationId&&<section className="panel stack"><DonationLifecycle status={offer.data.status}/>{offer.data.status==='collected'&&offer.data.available>0&&<CTA to="/ngo/requests">Assign supplies to requests</CTA>}</section>}
      {!profile?.organisationId&&matches.data&&<MatchPlan key={offer.data.id} offer={offer.data} matches={matches.data}/>}
    </div>}
  </>;
}

function DistributionDonation({offer}:{offer:Offer}){
  const photo=useRemote<{url:string}>(offer.hasPhoto?'/offers/'+offer.id+'/photo':null);
  const contact=offer.contact?.trim();
  let contactHref:string|undefined;
  if(contact&&validPhone(contact))contactHref='tel:'+contact.replace(/[^+0-9]/g,'');
  else if(contact&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))contactHref='mailto:'+contact;
  return <div className="split">
    <section className="panel stack"><h2>Donation details</h2>
      <div className="match">{photo.data?.url&&<Art name={photo.data.url} alt={offer.name}/>}<div><h3>{offer.name}</h3><p>{offer.category}</p><p>{offer.available} available of {offer.total} donated</p></div></div>
      <Status error={photo.error}/>
      {offer.condition&&<div className="fact"><b>Condition</b>{offer.condition}</div>}
      {offer.specifications&&<p>{offer.specifications}</p>}
      {offer.instructions&&<><h3>Additional information</h3><p>{offer.instructions}</p></>}
    </section>
    <section className="panel stack"><h2>Donor contact</h2>
      <p className="meta"><MapPin size={15} aria-hidden="true"/> {formatLocation(offer.location,true)}</p>
      <div className="fact"><b>Contact</b>{contactHref?<a className="inline" href={contactHref}>{contact}</a>:<span>{contact||'No contact provided'}</span>}</div>
      {offer.organisationId&&<Link className="btn secondary" to={'/chats/offer-'+offer.id}><MessageCircle size={17}/>{offer.mine?'Chat with organisation':'Chat with donor'}</Link>}
    </section>
  </div>;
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
    <Status error={error||action.error}/>
    <button className="btn" disabled={!sum||sum>offer.available||action.pending} onClick={()=>void submit()}>Save delivery plan</button>
  </section></div>;
}

