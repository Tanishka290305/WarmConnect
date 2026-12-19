import PlaceSearch from './PlaceSearch';
import {useState,useEffect,useRef,type FormEvent} from 'react';
import {Link,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ArrowUpRight,Award,Check,ChevronRight,Flame,HandHeart,Heart,Lock,MapPin,Send,Trophy,Users,PawPrint,Package,Soup,Download,Share2,MessageCircle,Sparkles,X,Plus,Flag} from 'lucide-react';
import {Art,Heading,BackLink,CTA,Choices,Count,Progress,Row,PhotoInput,useApp} from './shared';

import {api,formatTime,message,safeReturnPath,signOut,uploadMedia,type Allocation,type AssistantReply,type ImpactData,type Need,type Profile as ProfileData,type RewardsData} from './api';
import {Status,useAction,useAssistantPageContext,useLive,useProfile,useRemote} from './live';
import {LiveNeedCard,noQuantity,requestTitle} from './live-ui';
import {stateForCity} from './india-locations';
import VoiceInput from './VoiceInput';
import {certificatePdf,createCertificate} from './certificate';
import {isNgoPage} from './ngo-navigation';
import './rewards.css';
import './profile.css';

function Composer({send,label}:{send:(v:string)=>void,label:string}){const [msg,set]=useState('');function submit(e:FormEvent){e.preventDefault();if(msg.trim()){send(msg.trim());set('')}}return <form className="composer" onSubmit={submit}><input aria-label={label} placeholder={label} value={msg} onChange={e=>set(e.target.value)}/><button className="circle" aria-label="Send message" disabled={!msg.trim()}><Send size={18}/></button></form>}
export function Assistant(){
  const {state}=useLocation();
  const {data:profile}=useProfile();
  const page=typeof state?.page==='string'?state.page:'/ai';
  const organisation=Boolean(profile?.organisationId);
  const previous=safeReturnPath(page);
  const back=previous.split(/[?#]/)[0]==='/ai'||(organisation&&!isNgoPage(previous))?organisation?'/ngo':'/home':previous;
  return <AssistantConversation key={profile?.id} accountId={profile?.id} page={page} organisation={organisation} back={back}/>;
}

export function AssistantPopup({page,close}:{page:string;close:()=>void}){
  const {data:profile}=useProfile();
  return <aside className="assistant-popup" role="dialog" aria-label="WarmConnect AI" onKeyDown={event=>{if(event.key==='Escape')close()}}>
    <AssistantConversation key={profile?.id} accountId={profile?.id} page={page} organisation={Boolean(profile?.organisationId)} compact onNavigate={close}/>
  </aside>;
}

type AssistantTurn={question:string;reply?:AssistantReply;failed?:boolean};
const assistantChatLifetime=60*60*1000;

function readAssistantChat(key:string):AssistantTurn[]{
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(saved&&typeof saved.expiresAt==='number'&&saved.expiresAt>Date.now()&&Array.isArray(saved.turns))return saved.turns;
    localStorage.removeItem(key);
  }catch{/* Storage may be unavailable. */}
  return [];
}

function AssistantAvatar(){return <span className="assistant-avatar" aria-hidden="true"><Sparkles size={15}/></span>}

function AssistantConversation({page,organisation,accountId,compact=false,back,onNavigate}:{page:string;organisation:boolean;accountId?:string;compact?:boolean;back?:string;onNavigate?:()=>void}){
  const storageKey=accountId?'warmconnect.assistant.chat.'+accountId:undefined;
  const [turns,setTurns]=useState<AssistantTurn[]>(()=>storageKey?readAssistantChat(storageKey):[]);
  const [question,setQuestion]=useState('');
  const [voiceKey,setVoiceKey]=useState(0);
  const action=useAction();
  const {signedIn}=useLive();
  const historyRef=useRef<HTMLDivElement>(null);
  const inputRef=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(historyRef.current)historyRef.current.scrollTop=historyRef.current.scrollHeight},[turns,action.pending]);
  useEffect(()=>{
    if(!storageKey)return;
    try{
      if(!turns.length){localStorage.removeItem(storageKey);return}
      localStorage.setItem(storageKey,JSON.stringify({expiresAt:Date.now()+assistantChatLifetime,turns}));
    }catch{/* Chat still works when storage is unavailable. */}
    const timer=window.setTimeout(()=>setTurns([]),assistantChatLifetime);
    return ()=>window.clearTimeout(timer);
  },[storageKey,turns]);

  function newChat(){
    setTurns([]);
    setQuestion('');
    setVoiceKey(value=>value+1);
    action.setError('');
    inputRef.current?.focus();
  }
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
    setTurns(previous=>[...previous.filter(turn=>!turn.failed),{question:value}]);
    const result=await action.run<AssistantReply>('/ai/assistant','POST',{text:value,page,history},false);
    setTurns(previous=>previous.map((turn,index)=>index===previous.length-1?(result?{...turn,reply:result}:{...turn,failed:true}):turn));
  }
  // The suggested next step for the reply's intent comes first, then the pages the assistant picked.
  function replyLinks(reply:AssistantReply,question:string){
    const intent=linkFor(reply);
    const links=[...(intent?[{path:intent[0],label:intent[1],state:{assistant:reply,question}}]:[]),...(reply.links||[]).map(item=>({...item,state:undefined}))];
    const seen=new Set<string>();
    return links.filter(item=>{
      const base=item.path.split('?')[0];
      if(seen.has(base)||(organisation&&!isNgoPage(item.path)))return false;
      seen.add(base);return true;
    }).slice(0,4);
  }
  const Title=compact?'h2':'h1';
  return <section className="assistant-chat" aria-label="Assistant conversation">
    <div className="assistant-chat-header">
      {back&&<BackLink to={back}/>}
      <AssistantAvatar/>
      <div className="assistant-chat-title"><Title>WarmConnect AI</Title><p>{organisation?'Organisation assistant':'Personal assistant'}</p></div>
      <button type="button" className="assistant-new-chat" disabled={action.pending} onClick={newChat}><Plus size={16}/>New chat</button>
      {compact&&<button className="assistant-back" aria-label="Close assistant" onClick={onNavigate}><X size={20}/></button>}
    </div>
    <div ref={historyRef} role="log" aria-live="polite" className="assistant-history">
      <div className="assistant-message"><AssistantAvatar/><div className="bubble assistant-answer">Hi! I'm WarmConnect AI. How can I help you today?</div></div>
      {!signedIn&&<CTA to="/signin?next=%2Fai">Sign in to ask about your account</CTA>}
      {turns.length===0&&<div className="assistant-prompts">
      {(organisation?['What stock is available for distribution?','Which requests are assigned to my NGO?','What collections are pending?']:
        ['How many blankets have I donated this month?','What are my active requests?','What volunteering activities are available?']).map(prompt=><button key={prompt} className="assistant-prompt" disabled={action.pending} onClick={()=>void ask(prompt)}>{prompt}</button>)}
      </div>}
      {turns.map((turn,index)=>{
        const reply=turn.reply;
        const last=index===turns.length-1;
        return <div className="assistant-turn" key={index}><div className="bubble out">{turn.question}</div>
          {reply&&<div className="assistant-message"><AssistantAvatar/><div className="assistant-response">
            <div className="bubble assistant-answer">{reply.message}{reply.draft?.questions.map(item=><p key={item}>{item}</p>)}</div>
            {replyLinks(reply,turn.question).map(item=><Link key={item.path} to={item.path} state={item.state} className="assistant-prompt assistant-link" onClick={onNavigate}>{item.label}<ArrowUpRight size={14} aria-hidden="true"/></Link>)}
          </div></div>}
          {turn.failed&&<div className="assistant-message"><AssistantAvatar/><div className="assistant-response">
            <div className="bubble assistant-answer"><span className="error-text">{(last&&action.error)||'I couldn’t answer that just now.'}</span></div>
            {last&&<button type="button" className="assistant-prompt" disabled={action.pending} onClick={()=>void ask(turn.question)}>Try again</button>}
          </div></div>}
        </div>;
      })}
      {action.pending&&<div className="assistant-message" role="status"><AssistantAvatar/><div className="bubble assistant-thinking">Looking up your information…</div></div>}
    </div>
    <div className="assistant-chat-footer">
      <form className="assistant-composer" onSubmit={event=>{event.preventDefault();void ask(question.trim())}}>
        <input ref={inputRef} aria-label="Ask WarmConnect" placeholder="Ask WarmConnect…" value={question} maxLength={1000} onChange={event=>setQuestion(event.target.value)}/>
        <VoiceInput key={voiceKey} iconOnly onText={value=>setQuestion(previous=>[previous.trim(),value].filter(Boolean).join(' ').slice(0,1000))}/>
        <button className="assistant-send" type="submit" aria-label="Send message" disabled={!question.trim()||action.pending}><Send size={19}/></button>
      </form>
    </div>
  </section>;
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
  return <><div className="chats-heading"><Heading title="Chats"/>{signedIn&&<Choices items={['All','Unread']} value={tab} set={setTab}/>}</div><div className="panel narrow stack">
    {!signedIn&&<CTA to="/signin?next=%2Fchats">Sign in to see your conversations</CTA>}
    {signedIn&&<><input aria-label="Search messages" placeholder="Search messages" value={search} onChange={e=>setSearch(e.target.value)}/>
      <Status {...result}/>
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
  return <><Heading title="My requests" back="/profile" historyBack/>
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
    {row&&item&&<div className="split"><div className="art-intro"><Art name="confirm"/><h2>{noQuantity(item)?'Did you receive the '+item.name.toLowerCase()+'?':'Did you receive '+row.pending+' '+item.name.toLowerCase()+'?'}</h2></div>
      <div className="panel stack"><h3>{item.name}</h3><p className="meta"><MapPin size={16}/>{[n.data?.location.area,formatTime(row.deliveryTime)].filter(Boolean).join(' · ')}</p>
        {noQuantity(item)?<p>Confirm only if the help reached you. {item.name} will then be marked as completed.</p>:<>
        <div className="line"><b>Quantity received</b><Count value={quantity} min={0} max={pending} onChange={setQty}/></div>
        <h2>After confirmation</h2><Progress done={item.delivered+quantity} total={item.total}/>
        <p>{item.delivered+quantity} of {item.total} delivered · {item.outstanding} still available to pledge</p></>}
        <Status error={action.error}/>
        <button className="btn" disabled={action.pending||!quantity} onClick={async()=>{if(await action.run('/allocations/'+row.id,'PATCH',{action:'confirm',quantity}))go('/my-requests')}}>{noQuantity(item)?'Yes, I received it':'Confirm '+quantity+' '+item.name.toLowerCase()}</button>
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
const rewardBadges=[
  {name:'First Spark',icon:Flame,description:'Confirm your first donation'},
  {name:'Paw Protector',icon:PawPrint,description:'Donate animal assistance'},
  {name:'Helping Hands',icon:HandHeart,description:'Help 3 different requests'},
  {name:'Blanket Hero',icon:Package,description:'Donate 10 blankets'},
  {name:'Community Reporter',icon:Flag,description:'Report a case for someone else'},
  {name:'Meal Sharer',icon:Soup,description:'Donate 5 food items'},
  {name:'Warmth Champion',icon:Trophy,description:'Donate 25 items'},
];

function ContributionBreakdown({data}:{data:RewardsData}){
  return <div className="reward-breakdown">
    {data.donationsByCategory.length?data.donationsByCategory.map(({category,quantity})=>
      <div key={category}><span>{category}</span><strong>{quantity.toLocaleString('en-IN')}</strong></div>
    ):<p>Your confirmed donations will appear here.</p>}
  </div>;
}

export function Rewards(){
  const {signedIn}=useLive();
  const {data:profile}=useProfile();
  const result=useRemote<RewardsData>(signedIn?'/profile/rewards':null);
  const data=result.data;
  const initials=(data?.name||'WarmConnect').trim().split(/\s+/).slice(0,2).map(part=>part[0]?.toUpperCase()).join('');
  return <div className="rewards-screen"><Heading title="My rewards" back="/profile"/><Status {...result}/>
    {!signedIn&&<CTA to="/signin?next=%2Frewards">Sign in to see your rewards</CTA>}
    {data&&<div className="rewards-page">
      <div className="rewards-identity">
        <div className="rewards-avatar">{profile?.photoUrl?<Art name={profile.photoUrl} alt=""/>:initials}</div>
        <div><h2>{data.name||'WarmConnect member'}</h2><p>{profile?.city||'WarmConnect community'}</p></div>
        <div className="rewards-points"><Flame size={21}/><span><strong>{data.points.toLocaleString('en-IN')}</strong><small>Warmth Points</small></span></div>
      </div>
      <div className="rewards-totals" aria-label="Your contribution totals">
        {([[data.items,'Items donated',Package],[data.requestsHelped,'Requests helped',HandHeart],[data.casesReported,'Cases reported',Flag]] as const).map(([value,label,Icon])=>
          <div key={label}><Icon size={19} aria-hidden="true"/><strong>{value.toLocaleString('en-IN')}</strong><span>{label}</span></div>
        )}
      </div>
      <div className="rewards-layout">
        <section className="rewards-card rewards-badges">
          <div className="rewards-card-heading"><div><h2>Your badges</h2><p>Milestones from your acts of kindness.</p></div><span className="badge-count">{rewardBadges.filter(badge=>data.badges.includes(badge.name)).length} of {rewardBadges.length}</span></div>
          <ul className="reward-badge-grid">{rewardBadges.map(({name,icon:Icon,description})=>{
            const earned=data.badges.includes(name);
            return <li key={name} className={earned?'reward-badge earned':'reward-badge locked'}>
              <div className="badge-medallion"><Icon size={27} aria-hidden="true"/><span className="badge-status">{earned?<Check size={13} aria-hidden="true"/>:<Lock size={12} aria-hidden="true"/>}</span></div>
              <strong>{name}</strong><small>{description}</small><span className="sr-only">{earned?'Earned':'Locked'}</span>
            </li>;
          })}</ul>
          <div className="reward-progress"><span className="reward-progress-icon"><Package size={22}/></span><div><div className="line"><strong>Blanket Hero</strong><small>{Math.min(data.blankets,10)} / 10 blankets</small></div><Progress done={data.blankets} total={10}/><p>{data.blankets>=10?'Milestone reached!':`${10-data.blankets} more blankets to unlock this badge`}</p></div></div>
        </section>
        <div className="rewards-sidebar">
          <section className="rewards-card donation-breakdown"><div className="rewards-card-heading"><div><h2>My contributions</h2><p>Confirmed donations by category</p></div><Package size={20}/></div><ContributionBreakdown data={data}/></section>
          <section className="rewards-certificate-card">
            <div className="rewards-certificate-mark"><Award size={32}/></div>
            <div><h2>Winter service certificate</h2><p>{data.certificateAvailable?'Your personalised record of service and kindness.':'Unlock your certificate after your first confirmed delivery.'}</p></div>
            {data.certificateAvailable?<Link className="rewards-certificate-link" to="/certificate" aria-label="Winter service certificate">View certificate <ArrowUpRight size={17}/></Link>:<span className="rewards-certificate-locked"><Lock size={15}/> Locked</span>}
          </section>
        </div>
      </div>
    </div>}
  </div>;
}

export function Certificate(){
  const {signedIn}=useLive();
  const {notify}=useApp();
  const result=useRemote<RewardsData>(signedIn?'/profile/rewards':null);
  const data=result.data;
  const [preview,setPreview]=useState('');
  useEffect(()=>{
    setPreview(data?.certificateAvailable&&data.name&&data.lastDelivery
      ?createCertificate(data):'');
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
    {preview&&data&&<div className="certificate-layout"><section className="certificate-preview"><Art name={preview} alt="WarmConnect winter service certificate"/></section>
      <section className="rewards-card certificate-details"><div className="certificate-earned"><Award size={18}/> Certificate earned</div><h2>Your winter service</h2><p>Presented to <strong>{data.name}</strong> in recognition of your contributions.</p>
        <dl className="certificate-totals"><div><dt>Items donated</dt><dd>{data.items.toLocaleString('en-IN')}</dd></div><div><dt>Requests helped</dt><dd>{data.requestsHelped.toLocaleString('en-IN')}</dd></div><div><dt>Cases reported</dt><dd>{data.casesReported.toLocaleString('en-IN')}</dd></div></dl>
        <h3>Confirmed donations</h3><ContributionBreakdown data={data}/>
        <button className="btn" onClick={()=>download(certificatePdf(preview))}><Download size={17}/> Download PDF</button>
        <button className="btn secondary" onClick={()=>void share()}><Share2 size={17}/>Share certificate</button>
      </section></div>}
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
  if(signedIn&&profile?.organisationId)return <div className="profile-screen"><Heading title="Profile" back={false}/><Status {...result}/><section className="panel narrow stack">
    <div className="person"><Art name={profile.photoUrl||'profile'} alt="Profile photo"/><div><h2>{profile.name||'Organisation account'}</h2><p>{profile.city||profile.email}</p></div></div>
    <ProfileEditor key={'details-'+profile.id} profile={profile}/>
    <ProfilePhotoEditor key={'photo-'+profile.id} profile={profile}/>
    <label>Language<select value={profile.preferences.language||'English'} disabled={action.pending} onChange={e=>void action.run('/profile','PATCH',{preferences:{language:e.target.value}})}>
      <option>English</option><option>Hindi</option>
    </select></label><Status error={action.error}/>
    <button className="btn secondary" onClick={()=>{signOut();setDraft(null);syncSession();go('/signin',{replace:true})}}>Logout</button>
  </section></div>;
  return <div className="profile-screen"><Heading title="Profile"/><Status {...result}/>
    <div className="split"><div className="panel stack">
      <div className="person"><Art name={profile?.photoUrl||'profile'} alt="Profile photo"/><div><h2>{profile?.name||'Guest'}</h2><p>{profile?.city||profile?.email||''}</p></div></div>
      {!signedIn&&<CTA to="/signin?next=%2Fprofile">Sign in</CTA>}
      <Link className="points" to="/rewards"><Heart/> <b>My rewards</b><ChevronRight size={18}/></Link><Row to="/settings" title="Settings"/>
      {signedIn&&<button className="btn secondary" onClick={()=>{signOut();setDraft(null);syncSession();go('/signin',{replace:true})}}>Logout</button>}
    </div><div className="panel stack">
      {[['My requests','/my-requests'],['My donations','/donations/track'],['My commitments','/commitment']].map(([title,path])=><Row key={path} to={path} title={title}/>)}
      <button className="inline" onClick={()=>setShowSaved(value=>!value)}>Saved requests ({profile?.saved.length||0})</button>
      {showSaved&&(!signedIn?<CTA to="/signin?next=%2Fprofile">Sign in to see saved requests</CTA>:
        profile?.saved.length?profile.saved.map(id=><Row key={id} to={'/requests/'+id} title={requests.data?.find(need=>need.id===id)?requestTitle(requests.data.find(need=>need.id===id)!):'View saved request'}/>):
        <p>You haven?t saved a request yet.</p>)}
    </div></div>
  </div>;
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
