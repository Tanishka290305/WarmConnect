import PlaceSearch from './PlaceSearch';
import {useState,useEffect,useRef,type FormEvent} from 'react';
import {Link,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {Heart,MapPin,Send,Trophy,Users,PawPrint,Package,Soup,Download,Share2,MessageCircle,Sparkles,X} from 'lucide-react';
import {Art,Heading,CTA,Choices,Count,Progress,Row,PhotoInput,useApp} from './shared';

import {api,formatTime,message,signOut,uploadMedia,type Allocation,type AssistantReply,type ImpactData,type Need,type Profile as ProfileData} from './api';
import {Status,useAction,useAssistantPageContext,useLive,useProfile,useRemote} from './live';
import {LiveNeedCard,requestTitle} from './live-ui';
import {stateForCity} from './india-locations';
import VoiceInput from './VoiceInput';
import {certificatePdf,createCertificate} from './certificate';
import {isNgoPage} from './ngo-navigation';

function Composer({send,label}:{send:(v:string)=>void,label:string}){const [msg,set]=useState('');function submit(e:FormEvent){e.preventDefault();if(msg.trim()){send(msg.trim());set('')}}return <form className="composer" onSubmit={submit}><input aria-label={label} placeholder={label} value={msg} onChange={e=>set(e.target.value)}/><button className="circle" aria-label="Send message" disabled={!msg.trim()}><Send size={18}/></button></form>}
export function Assistant(){
  const {state}=useLocation();
  const {data:profile}=useProfile();
  const {signedIn}=useLive();
  const page=typeof state?.page==='string'?state.page:'/ai';
  return <AssistantConversation key={(signedIn?profile?.id||'signed-in':'guest')+page} page={page} organisation={Boolean(profile?.organisationId)}/>;
}

export function AssistantPopup({page,close}:{page:string;close:()=>void}){
  const {data:profile}=useProfile();
  return <aside className="assistant-popup" role="dialog" aria-label="WarmConnect AI" onKeyDown={event=>{if(event.key==='Escape')close()}}>
    <div className="assistant-popup-header"><Sparkles size={21}/><h2>WarmConnect AI</h2><button className="circle" aria-label="Close assistant" onClick={close}><X size={20}/></button></div>
    <AssistantConversation page={page} organisation={Boolean(profile?.organisationId)} compact onNavigate={close}/>
  </aside>;
}

function AssistantConversation({page,organisation,compact=false,onNavigate}:{page:string;organisation:boolean;compact?:boolean;onNavigate?:()=>void}){
  const [turns,setTurns]=useState<{question:string;reply?:AssistantReply}[]>([]);
  const [question,setQuestion]=useState('');
  const action=useAction();
  const {signedIn}=useLive();
  const historyRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(historyRef.current)historyRef.current.scrollTop=historyRef.current.scrollHeight},[turns,action.pending]);
  const linkFor=(reply:AssistantReply)=>({
    request:['/request','Review request draft'],offer:['/donate','Review donation draft'],
    nearby:organisation?['/ngo/requests','Browse requests']:['/nearby?category='+encodeURIComponent(reply.category),'Browse nearby needs'],
    volunteer:['/opportunities','Find volunteer opportunities'],delivery:['/ai/update','Review delivery update'],
    answer:undefined,
  }[reply.intent]);
  async function ask(value:string){
    if(action.pending||!action.requireSignIn()||!value.trim())return;
    setQuestion('');
    const history=turns.flatMap(turn=>turn.reply?[{question:turn.question.slice(0,1000),answer:turn.reply.message.slice(0,1200)}]:[]).slice(-6);
    setTurns(previous=>[...previous,{question:value}]);
    const result=await action.run<AssistantReply>('/ai/assistant','POST',{text:value,page,history},false);
    if(result)setTurns(previous=>previous.map((turn,index)=>index===previous.length-1?{...turn,reply:result}:turn));
  }
  const conversation=<section className={compact?'assistant-popup-body stack':'panel stack'}>
    {!signedIn&&<CTA to="/signin?next=%2Fai">Sign in to ask about your account</CTA>}
    <div className="line"><p className="meta">{organisation?'Organisation assistant':'Personal assistant'}</p>
      {turns.length>0&&<button className="inline" disabled={action.pending} onClick={()=>{setTurns([]);action.setError('')}}>New chat</button>}</div>
    {!compact&&page!=='/ai'&&<p className="meta">Using context from {page.split('?')[0]}</p>}
    <div ref={historyRef} role="log" aria-live="polite" className="stack assistant-history">
    {turns.length===0&&<div className="stack">
      {(organisation?['What stock is available for distribution?','Which requests are assigned to my NGO?','What collections are pending?']:
        ['How many blankets have I donated this month?','What are my active requests?','What volunteering activities are available?']).map(prompt=><button key={prompt} className="btn secondary" disabled={action.pending} onClick={()=>void ask(prompt)}>{prompt}</button>)}
    </div>}
      {turns.map((turn,index)=>{
        const reply=turn.reply;
        const suggestedLink=reply&&linkFor(reply);
        const link=suggestedLink&&(!organisation||isNgoPage(suggestedLink[0]))?suggestedLink:undefined;
        const sources=reply?.sources?.filter(source=>!organisation||isNgoPage(source.path));
        return <div className="stack" key={index}><div className="bubble out">{turn.question}</div>
          {reply&&<><div className="bubble assistant-answer">{reply.message}{reply.draft?.questions.map(item=><p key={item}>{item}</p>)}</div>
          {sources&&sources.length>0&&<div className="assistant-sources"><small>Sources</small>
            {sources.map(source=><Link key={source.id} className="inline" to={source.path} onClick={onNavigate}>{source.title} ↗</Link>)}</div>}
          {link&&<Link to={link[0]} state={{assistant:reply,question:turn.question}} className="btn secondary" onClick={onNavigate}>{link[1]}</Link>}</>}
        </div>;
      })}
    </div>
    {action.pending&&<p className="notice" role="status">Looking up your information…</p>}
    <Status error={action.error}/>
    <form className="composer" onSubmit={event=>{event.preventDefault();void ask(question.trim())}}>
      <input autoFocus={compact} aria-label="Ask WarmConnect" placeholder={compact?'Ask WarmConnect…':'Ask about your account or WarmConnect…'} value={question} maxLength={1000} onChange={event=>setQuestion(event.target.value)}/>
      <button className="circle" aria-label="Send message" disabled={!question.trim()||action.pending}><Send size={18}/></button>
    </form>
  </section>;
  return compact?conversation:<><Heading title="WarmConnect AI"/><div className="split"><div className="art-intro"><Art name="chat"/><h2>How can I help?</h2></div>{conversation}</div></>;
}

export function VoiceUpdate(){
  const {signedIn}=useLive();
  const organisation=useProfile().data?.organisationId;
  const {state}=useLocation();
  const incoming=state?.assistant as AssistantReply|undefined;
  const [phrase,setPhrase]=useState<string>(state?.question||'');
  const [selected,setSelected]=useState('');
  const [quantity,setQuantity]=useState<number|undefined>(incoming?.quantity||undefined);
  const go=useNavigate();
  const action=useAction();
  const analysis=useAction();
  const result=useRemote<Allocation[]>(signedIn?'/allocations':null);
  const allocations=result.data?.filter(item=>item.canSubmit)||[];
  const current=allocations.find(item=>item.id===selected)||allocations[0];
  const maximum=current?Math.min(current.reserved,current.received||current.reserved):0;
  const count=Math.min(quantity||1,maximum);
  return <><Heading title="Do it with AI" back="/ai"/><div className="split"><div className="art-intro"><Art name="mic"/>
    <h2>Prepare a delivery update</h2></div>
    <section className="panel stack"><Status {...result}/><Status error={action.error||analysis.error}/>
      {!signedIn&&<CTA to="/signin?next=%2Fai%2Fupdate">Sign in to review delivery</CTA>}
      {result.data&&!current&&<p>No contribution is ready for a delivery update.</p>}
      {current&&<><label>Contribution<select value={current.id} onChange={e=>setSelected(e.target.value)}>
        {allocations.map(item=><option key={item.id} value={item.id}>{item.item?.name} ? {item.location?.area}</option>)}
      </select></label><label>Delivery update<textarea maxLength={400} value={phrase} onChange={e=>setPhrase(e.target.value)}/></label>
      <VoiceInput onText={value=>setPhrase(value.slice(0,400))}/>
      <button className="btn secondary" disabled={analysis.pending||!phrase.trim()} onClick={async()=>{
        const reply=await analysis.run<AssistantReply>('/ai/assistant','POST',{text:phrase},false);
        if(reply?.intent==='delivery'&&reply.quantity)setQuantity(reply.quantity);
        else if(reply)analysis.setError('Choose the number you delivered below.');
      }}>Prepare with AI</button><h2>Review update</h2>
      <div className="line">Delivered now<Count value={count} max={maximum} onChange={setQuantity}/></div>
      <button className="btn" disabled={action.pending||!count} onClick={async()=>{
        if(await action.run('/allocations/'+current.id,'PATCH',{action:'submit',quantity:count,note:phrase}))
          go(organisation?'/requests/'+current.requestId:'/commitment?allocation='+current.id);
      }}>Submit for confirmation <Send size={16}/></button></>}
    </section></div></>;
}
type ConversationSummary={id:string;requestId?:string;offerId?:string;title:string;topic:string;lastMessage?:string;unread:boolean};
type ConversationData={id:string;requestId?:string;offerId?:string;title:string;topic:string;canSend:boolean;messages:{id:string;mine:boolean;text:string;senderName:string}[]};

export function Chats(){
  const {signedIn}=useLive();
  const [search,setSearch]=useState('');
  const [tab,setTab]=useState('All');
  const result=useRemote<ConversationSummary[]>(signedIn?'/conversations':null,8000);
  const rows=result.data?.filter(row=>[row.title,row.topic,row.lastMessage].filter(Boolean).join(' ').toLowerCase().includes(search.trim().toLowerCase())
    &&(tab==='All'||row.unread));
  return <><Heading title="Chats"/><div className="panel narrow stack">
    {!signedIn&&<CTA to="/signin?next=%2Fchats">Sign in to see your conversations</CTA>}
    {signedIn&&<><input aria-label="Search messages" placeholder="Search messages" value={search} onChange={e=>setSearch(e.target.value)}/>
      <Choices items={['All','Unread']} value={tab} set={setTab}/><Status {...result}/>
      {rows?.map(row=><Link className="person conversation-row" key={row.id} to={'/chats/'+row.id}><Art name="chat"/>
        <span><b>{row.title}</b><small>{row.topic}</small>{row.lastMessage&&<small>{row.lastMessage}</small>}</span>
        {row.unread&&<i className="unread"/>}<MessageCircle size={18}/></Link>)}
      {rows?.length===0&&<p>No conversations match.</p>}</>}
  </div></>;
}

export function Conversation(){
  const {who}=useParams();
  const {signedIn}=useLive();
  const {data:profile}=useProfile();
  const path=signedIn&&who?'/conversations/'+encodeURIComponent(who):null;
  const result=useRemote<ConversationData>(path,4000);
  const action=useAction();
  const row=result.data;
  const last=row?.messages.at(-1);
  useEffect(()=>{
    if(path&&last&&!last.mine)void api(path+'/read',{method:'POST',body:{}}).catch(()=>{});
  },[path,last?.id,last?.mine]);
  return <><Heading title={row?.title||'Conversation'} sub={row?.topic} back="/chats"/><div className="panel narrow stack">
    {!signedIn&&<CTA to={'/signin?next='+encodeURIComponent('/chats/'+(who||''))}>Sign in to see this conversation</CTA>}
    <Status {...result}/>{row&&<>
      {row.offerId?<Row to={(profile?.organisationId?'/distribution':'/donations/track')+'?offer='+row.offerId} title="View donation"/>:row.requestId&&<Row to={'/requests/'+row.requestId} title="View request"/>}
      {row.messages.map(item=><div className={'bubble'+(item.mine?' out':'')} key={item.id}>{(item.mine?profile?.name||item.senderName:item.senderName)&&<small className="message-sender">{item.mine?profile?.name||item.senderName:item.senderName}</small>}<span>{item.text}</span></div>)}
      {row.messages.length===0&&<p>Start a conversation about this {row.offerId?'donation':'contribution'}.</p>}
      <Status error={action.error}/>
      {row.canSend&&<Composer label="Message" send={value=>void action.run(path!,'POST',{text:value})}/>}
    </>}
  </div></>;
}
export function MyRequests(){
  const {signedIn}=useLive();
  const [tab,set]=useState('Active');
  const requests=useRemote<Need[]>(signedIn?'/profile/requests':null);
  const allocations=useRemote<Allocation[]>(signedIn?'/allocations':null);
  const list=requests.data?.filter(need=>need.fulfilled===(tab==='Closed'))||[];
  const pending=allocations.data?.filter(item=>item.canConfirm&&item.pending>0)||[];
  return <><Heading title="My requests" back="/profile"/>
    {!signedIn&&<CTA to="/signin?next=%2Fmy-requests">Sign in to see your requests</CTA>}
    {signedIn&&<div className="toolbar"><Choices items={['Active','Closed']} value={tab} set={set}/></div>}
    <Status loading={requests.loading||allocations.loading} error={requests.error||allocations.error}/>
    {tab==='Active'&&pending.map(item=><Row key={item.id} title={item.pending+' awaiting confirmation'} detail="Review delivery ?" to={'/confirm?allocation='+item.id}/>)}
    <div className="cards">{list.map(need=><LiveNeedCard need={need} key={need.id}/>)}{requests.data&&!list.length&&<p>No {tab.toLowerCase()} requests.</p>}</div>
  </>;
}

export function Confirm(){
  const {signedIn}=useLive();
  const [params]=useSearchParams();
  const rows=useRemote<Allocation[]>(signedIn?'/allocations':null);
  const action=useAction();
  const go=useNavigate();
  const id=params.get('allocation');
  const row=rows.data?.find(item=>item.canConfirm&&(!id||id===item.id));
  const n=useRemote<Need>(row?'/requests/'+row.requestId:null);
  const item=n.data?.items.find(value=>value.id===row?.itemId);
  const [qty,setQty]=useState<number>();
  const pending=row?.pending||0;
  const quantity=Math.min(qty??pending,pending);
  return <><Heading title="Confirm delivery" back="/my-requests"/>
    {!signedIn&&<CTA to={'/signin?next='+encodeURIComponent('/confirm'+(id?'?allocation='+id:''))}>Sign in to review delivery</CTA>}
    <Status loading={rows.loading||n.loading} error={rows.error||n.error}/>
    {rows.data&&!row&&<p className="notice">No delivery is awaiting your confirmation.</p>}
    {row&&item&&<div className="split"><div className="art-intro"><Art name="confirm"/><h2>Did you receive {row.pending} {item.name.toLowerCase()}?</h2></div>
      <div className="panel stack"><h3>{item.name}</h3><p className="meta"><MapPin size={16}/>{[n.data?.location.area,formatTime(row.deliveryTime)].filter(Boolean).join(' · ')}</p>
        <div className="line"><b>Quantity received</b><Count value={quantity} min={0} max={pending} onChange={setQty}/></div>
        <h2>After confirmation</h2><Progress done={item.delivered+quantity} total={item.total}/>
        <p>{item.delivered+quantity} of {item.total} delivered ? {item.outstanding} still available to pledge</p>
        <Status error={action.error}/>
        <button className="btn" disabled={action.pending||!quantity} onClick={async()=>{if(await action.run('/allocations/'+row.id,'PATCH',{action:'confirm',quantity}))go('/my-requests')}}>Confirm {quantity} {item.name.toLowerCase()}</button>
        <button className="btn secondary" disabled={action.pending} onClick={async()=>{if(await action.run('/allocations/'+row.id,'PATCH',{action:'return'}))go('/my-requests')}}>Return delivery for correction</button>
        <CTA secondary to={'/requests/'+row.requestId+'/coordination'}>View coordination details</CTA>
      </div></div>}
  </>;
}
export function Impact(){
  const [period,set]=useState('This winter');
  const profile=useProfile();
  const city=profile.data?.city;
  const params=new URLSearchParams({period:period==='This week'?'week':'winter'});
  if(city)params.set('city',city);
  useAssistantPageContext('/impact?'+params);
  const result=useRemote<ImpactData>('/impact?'+params);
  const data=result.data;
  const maximum=Math.max(1,...(data?.series||[]).map(point=>point.value));
  const metrics=data?[
    [Users,data.peopleHelped,'People helped'],[PawPrint,data.animalsHelped,'Animals helped'],
    [Package,data.blanketsGiven,'Blankets given'],[Soup,data.mealsShared,'Meals shared'],
  ] as const:[];
  return <><Heading title="Community impact"/><div className="toolbar"><span className="pill"><MapPin size={14}/> {city||'All areas'}</span>
    <Choices items={['This winter','This week']} value={period} set={set}/></div><Status {...result}/>
    {data&&<><div className="split"><div className="feature-image"><Art name="scene"/></div><div className="metrics">
      {metrics.map(([Icon,value,label])=><div key={label}><Icon/><strong>{value.toLocaleString()}</strong><small>{label}</small></div>)}
    </div></div><section className="panel chart-panel"><h2>Requests fulfilled</h2><div className="chart">
      {data.series.map(point=><div key={point.label}><b>{point.value}</b><i style={{height:point.value*120/maximum+'px'}}/><small>{point.label}</small></div>)}
    </div></section><section className="panel stack">
      <div className="fact"><b>Requests submitted</b>{data.requestsSubmitted}</div>
      <div className="fact"><b>Requests fulfilled</b>{data.requestsFulfilled}</div>
      <div className="fact"><b>Resources distributed</b>{data.resourcesDistributed}</div>
      <div className="fact"><b>Outstanding items</b>{data.outstanding}</div>
      <div className="fact"><b>Organisation activities</b>{data.organisationActivities}</div>
      <div className="fact"><b>Completed animal cases</b>{data.animalCasesCompleted}</div>
      <div className="fact"><b>Contributors</b>{data.contributors}</div>
    </section></>}
  </>;
}
type RewardsData={points:number;items:number;blankets:number;badges:string[];name:string;lastDelivery:string|null;certificateAvailable:boolean};

export function Rewards(){
  const {signedIn}=useLive();
  const result=useRemote<RewardsData>(signedIn?'/profile/rewards':null);
  const data=result.data;
  return <><Heading title="My rewards" back="/profile"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Frewards">Sign in to see your rewards</CTA>}
    {data&&<div className="split"><div className="reward"><Art name="trophy"/><h2>{data.points} Warmth Points</h2></div>
      <div className="panel stack"><h2>My badges</h2>{data.badges.length?<ul>{data.badges.map(badge=><li key={badge}>{badge}</li>)}</ul>:<p>Confirm a delivery to earn your first badge.</p>}
        <h3>Blanket Hero</h3><Progress done={data.blankets} total={10}/><p>{Math.min(10,data.blankets)} of 10 blankets</p>
        {data.certificateAvailable&&<Row to="/certificate" title="Winter service certificate" detail={data.items+' confirmed items'}/>}
      </div></div>}
  </>;
}

export function Certificate(){
  const {signedIn}=useLive();
  const {notify}=useApp();
  const result=useRemote<RewardsData>(signedIn?'/profile/rewards':null);
  const data=result.data;
  const [preview,setPreview]=useState('');
  useEffect(()=>{
    setPreview(data?.certificateAvailable&&data.name&&data.lastDelivery
      ?createCertificate(data.name,data.items,new Date(data.lastDelivery).toLocaleDateString()):'');
  },[data]);
  function download(file:File){
    const url=URL.createObjectURL(file);
    const link=document.createElement('a');
    link.href=url;link.download=file.name;
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function share(){
    const file=certificatePdf(preview);
    try{
      if(navigator.canShare?.({files:[file]}))await navigator.share({title:'WarmConnect certificate',files:[file]});
      else download(file);
    }catch{notify('Sharing was cancelled or unavailable.')}
  }
  return <><Heading title="Certificate" back="/rewards"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fcertificate">Sign in to see your certificate</CTA>}
    {data&&!data.certificateAvailable&&<p className="notice">A service certificate is available after your first confirmed delivery.</p>}
    {data?.certificateAvailable&&!data.name&&<CTA to="/settings">Add your name to your profile</CTA>}
    {preview&&<div className="split"><Art name={preview} className="cert" alt="WarmConnect winter service certificate"/>
      <div className="panel stack"><Trophy/><h2>Winter service</h2><p>{data?.items} confirmed winter assistance items</p>
        <button className="btn" onClick={()=>download(certificatePdf(preview))}><Download size={17}/> Download PDF</button>
        <button className="btn secondary" onClick={()=>void share()}><Share2 size={17}/>Share certificate</button>
      </div></div>}
  </>;
}
export function Profile(){
  const {signedIn,syncSession,setDraft}=useLive();
  const go=useNavigate();
  const result=useProfile();
  const profile=result.data;
  const action=useAction();
  const requests=useRemote<Need[]>(signedIn&&!profile?.organisationId?'/requests':null);
  const [showSaved,setShowSaved]=useState(false);
  if(signedIn&&profile?.organisationId)return <><Heading title="Profile" back={false}/><Status {...result}/><section className="panel narrow stack">
    <div className="person"><Art name={profile.photoUrl||'profile'} alt="Profile photo"/><div><h2>{profile.name||'Organisation account'}</h2><p>{profile.city||profile.email}</p></div></div>
    <ProfileEditor key={'details-'+profile.id} profile={profile}/>
    <ProfilePhotoEditor key={'photo-'+profile.id} profile={profile}/>
    <label>Language<select value={profile.preferences.language||'English'} disabled={action.pending} onChange={e=>void action.run('/profile','PATCH',{preferences:{language:e.target.value}})}>
      <option>English</option><option>Hindi</option>
    </select></label><Status error={action.error}/>
    <button className="btn secondary" onClick={()=>{signOut();setDraft(null);syncSession();go('/signin',{replace:true})}}>Logout</button>
  </section></>;
  return <><Heading title="Profile"/><Status {...result}/>
    <div className="split"><div className="panel stack">
      <div className="person"><Art name={profile?.photoUrl||'profile'} alt="Profile photo"/><div><h2>{profile?.name||'Guest'}</h2><p>{profile?.city||profile?.email||''}</p></div></div>
      {!signedIn&&<CTA to="/signin?next=%2Fprofile">Sign in</CTA>}
      <Link className="points" to="/rewards"><Heart/> <b>My rewards</b> ?</Link><Row to="/settings" title="Settings"/>
      {signedIn&&<button className="btn secondary" onClick={()=>{signOut();setDraft(null);syncSession();go('/signin',{replace:true})}}>Logout</button>}
    </div><div className="panel stack">
      {[['My requests','/my-requests'],['My donations','/donations/track'],['My commitments','/commitment']].map(([title,path])=><Row key={path} to={path} title={title}/>)}
      <button className="inline" onClick={()=>setShowSaved(value=>!value)}>Saved requests ({profile?.saved.length||0})</button>
      {showSaved&&(!signedIn?<CTA to="/signin?next=%2Fprofile">Sign in to see saved requests</CTA>:
        profile?.saved.length?profile.saved.map(id=><Row key={id} to={'/requests/'+id} title={requests.data?.find(need=>need.id===id)?requestTitle(requests.data.find(need=>need.id===id)!):'View saved request'}/>):
        <p>You haven?t saved a request yet.</p>)}
    </div></div>
  </>;
}

function ProfilePhotoEditor({profile}:{profile:ProfileData}){
  const action=useAction();
  const [preview,setPreview]=useState('');
  const [photoKey,setPhotoKey]=useState('');
  const [uploading,setUploading]=useState(false);
  const [error,setError]=useState('');
  const pending=uploading||action.pending;

  async function save(){
    setUploading(true);
    setError('');
    try{
      const key=photoKey||await uploadMedia('/media/photos/upload',await (await fetch(preview)).blob());
      setPhotoKey(key);
      if(await action.run('/profile','PATCH',{photoKey:key})){
        setPreview('');
        setPhotoKey('');
      }
    }catch(failure){setError(message(failure))}
    finally{setUploading(false)}
  }

  return <div className="stack">
    <PhotoInput label="Change profile photo" disabled={pending} set={value=>{setPreview(value);setPhotoKey('');setError('');action.setError('')}}/>
    {preview&&<><Art name={preview} className="profile-photo-preview" alt="New profile photo preview"/>
      <div className="line"><button className="btn secondary" disabled={pending} onClick={()=>void save()}>{pending?'Saving photo…':'Save photo'}</button>
        <button className="inline" disabled={pending} onClick={()=>{setPreview('');setPhotoKey('');setError('');action.setError('')}}>Cancel</button></div></>}
    {!preview&&profile.photoUrl&&<button className="inline" disabled={pending} onClick={()=>void action.run('/profile','PATCH',{photoKey:''})}>Remove profile photo</button>}
    <Status error={error||action.error}/>
  </div>;
}

function ProfileEditor({profile}:{profile:ProfileData}){
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState(profile.name);
  const [city,setCity]=useState(profile.city);
  const [state,setState]=useState(profile.state||stateForCity(profile.city));
  const [phone,setPhone]=useState(profile.phone);
  const action=useAction();
  if(!editing)return <button className="inline" onClick={()=>setEditing(true)}>Edit profile</button>;
  return <form className="stack" onSubmit={async e=>{
    e.preventDefault();
    if(await action.run('/profile','PATCH',{name,state,city,phone}))setEditing(false);
  }}>
    <label>Name<input value={name} onChange={e=>setName(e.target.value)} required maxLength={100}/></label>
    <PlaceSearch label="Profile location" selected={[city,state].filter(Boolean).join(', ')}
      onSelect={place=>{setState(place.state||'');setCity(place.city)}}/>
    <label>Contact number (optional)<input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} maxLength={100}/></label>
    <Status error={action.error}/><button className="btn" disabled={action.pending}>Save profile</button>
  </form>;
}
export function Notifications(){
  const {signedIn,refresh}=useLive();
  const profile=useProfile();
  const allocations=useRemote<Allocation[]>(signedIn?'/allocations':null,8000);
  const conversations=useRemote<ConversationSummary[]>(signedIn&&profile.data?.preferences.messages!==false?'/conversations':null,8000);
  const rewards=useRemote<RewardsData>(signedIn&&!profile.data?.organisationId&&profile.data?.preferences.rewards?'/profile/rewards':null);
  const [error,setError]=useState('');
  const [read,setRead]=useState(false);
  const unread=conversations.data?.filter(row=>row.unread)||[];
  const matches=allocations.data?.filter(row=>row.matchType && row.status==='reserved' && (row.mine||row.coordinator))||[];
  const deliveries=allocations.data?.filter(row=>row.canConfirm&&row.pending>0)||[];
  async function markRead(){
    setError('');
    try{
      await Promise.all(unread.map(row=>api('/conversations/'+row.id+'/read',{method:'POST',body:{}})));
      setRead(true);
      refresh();
    }catch(failure){setError(failure instanceof Error?failure.message:'Could not mark messages read.')}
  }
  return <><Heading title="Notifications" back="/profile"/><section className="panel narrow stack">
    {!signedIn&&<CTA to="/signin?next=%2Fnotifications">Sign in to see your notifications</CTA>}
    {signedIn&&<><div className="line"><h2>Activity</h2>
      <button className="inline" disabled={unread.length===0} onClick={()=>void markRead()}>{read&&!unread.length?'Messages read':'Mark messages read'}</button></div>
      <Status loading={allocations.loading||conversations.loading} error={error||allocations.error||conversations.error}/>
      {matches.map(row=><Row key={row.id} to={profile.data?.organisationId?'/requests/'+row.requestId:'/commitment?allocation='+row.id} title={row.quantity+' '+row.item?.name+' reserved'} detail="Smart Matching assignment"/>)}
      {deliveries.map(row=><Row key={row.id} to={'/confirm?allocation='+row.id} title={row.pending+' items awaiting confirmation'} detail={row.item?.name}/>)}
      {unread.map(row=><Row key={row.id} to={'/chats/'+row.id} title={'New message in chat with '+row.title} detail={row.lastMessage}/>)}
      {Boolean(rewards.data?.badges.length)&&<Row to="/rewards" title="View your earned badges"/>}
      {!matches.length&&!deliveries.length&&!unread.length&&!rewards.data?.badges.length&&<p>No new activity.</p>}</>}
  </section></>;
}
export function Settings(){
  const {signedIn}=useLive();
  const result=useProfile();
  const profile=result.data;
  const action=useAction();
  return <><Heading title="Settings" back="/profile"/><section className="panel narrow stack">
    <h2>Account</h2><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Fsettings">Sign in to edit your account</CTA>}
    {profile&&<>
      <div className="person"><Art name={profile.photoUrl||'profile'} alt="Profile photo"/><div><h3>{profile.name||'Your profile'}</h3><p>{profile.email}</p></div></div>
      <ProfileEditor key={'details-'+profile.id} profile={profile}/>
      <ProfilePhotoEditor key={'photo-'+profile.id} profile={profile}/>
      <label>Language<select value={profile.preferences.language||'English'} disabled={action.pending} onChange={e=>void action.run('/profile','PATCH',{preferences:{language:e.target.value}})}>
        <option>English</option><option>Hindi</option>
      </select></label>
      <Status error={action.error}/>
    </>}
  </section></>;
}
