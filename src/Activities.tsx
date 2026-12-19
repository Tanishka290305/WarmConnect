import PlaceSearch from './PlaceSearch';
import {useState} from 'react';
import {useNavigate,useParams} from 'react-router-dom';
import {ArrowRight,Clock,MapPin,Users} from 'lucide-react';
import {formatTime,message,type Location,type Opportunity} from './api';
import {Status,useAction,useAssistantPageContext,useLive,useProfile,useRemote} from './live';
import {blankLocation,formatLocation,LocationFields,toIso,validLocation} from './live-ui';
import {Art,CTA,Heading,Row} from './shared';

const categories=['Blanket distribution','Winter clothing collection','Food distribution',
  'Resource sorting and packaging','Community assistance','Animal welfare','Donation collection and transportation'];

export function Opportunities(){
  const {signedIn}=useLive();
  const profile=useProfile();
  const [place,setPlace]=useState<Location>();
  const [category,setCategory]=useState('');
  const [from,setFrom]=useState('');
  const [until,setUntil]=useState('');
  const params = new URLSearchParams();
  if(place){
    params.set('latitude',String(place.latitude));
    params.set('longitude',String(place.longitude));
    params.set('radius','10');
  }
  if(category)params.set('category',category);
  if(from)params.set('from',new Date(from+'T00:00').toISOString());
  if(until)params.set('until',new Date(until+'T23:59').toISOString());
  useAssistantPageContext('/opportunities?'+params);
  const result=useRemote<Opportunity[]>((signedIn?'/profile':'')+'/opportunities?'+params);
  return <><Heading title="Volunteer opportunities" sub="Join a winter assistance activity organised by your community." back="/volunteer"/>
    <div className="toolbar">
      <PlaceSearch label="Explore location" selected={place?formatLocation(place):undefined} onSelect={setPlace}/>
      <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>
        {categories.map(value=><option key={value}>{value}</option>)}</select></label>
      <label>Available from<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Available until<input type="date" value={until} onChange={e=>setUntil(e.target.value)}/></label>
    </div>
    {profile.data?.organisationId&&<CTA to="/opportunities/new">Publish an opportunity</CTA>}
    <Status {...result}/>
    <div className="cards">{result.data?.map(row=><article className="panel stack" key={row.id}>
      <small className="category">{row.category}</small>
      <Row to={'/opportunities/'+row.id} title={row.title} detail={row.organisationName+' · '+row.location.area}/>
      <p className="meta"><Clock size={16}/>{formatTime(row.startsAt)}</p>
      <p>{row.interested?'Interest recorded':row.volunteersRequired?row.volunteersRequired+' volunteers needed':'Volunteers welcome'}</p>
    </article>)}</div>
    {result.data?.length===0&&<p className="notice">No volunteer opportunities match these filters.</p>}
  </>;
}

export function OpportunityDetails(){
  const {id}=useParams();
  const {signedIn}=useLive();
  const result=useRemote<Opportunity>(id?(signedIn?'/profile':'')+'/opportunities/'+encodeURIComponent(id):null);
  const action=useAction();
  const row=result.data;
  return <><Heading title={row?.title||'Volunteer opportunity'} sub={row?.organisationName} back="/opportunities"/>
    <Status {...result}/>
    {row&&<div className="split"><div className="art-intro"><Art name={row.category==='Animal welfare'?'dogs':'volunteer'}/><h2>{row.category}</h2></div>
      <section className="panel stack"><h2>Activity details</h2><p>{row.description}</p>
        <div className="fact"><MapPin size={16}/>{[formatLocation(row.location,true),row.location.landmark].filter(Boolean).join(' · ')}</div>
        <div className="fact"><Clock size={16}/>{formatTime(row.startsAt)} – {formatTime(row.endsAt)}</div>
        <div className="fact"><Users size={16}/>{row.volunteersRequired?row.volunteersRequired+' volunteers needed':'Volunteers welcome'} · {row.interestedCount} interested</div>
        {row.requirements&&<div className="fact"><b>Participation requirements</b>{row.requirements}</div>}
        <div className="fact"><b>Organisation contact</b>{row.contact}</div>
        <Status error={action.error}/>
        {row.status==='open'&&<button className="btn" disabled={action.pending} onClick={()=>void action.run('/opportunities/'+row.id+'/interest','POST',{interested:!row.interested})}>
          {row.interested?'Withdraw interest':'Express interest'} <ArrowRight size={16}/></button>}
      </section></div>}
  </>;
}

export function CreateOpportunity(){
  const profile=useProfile();
  const {signedIn}=useLive();
  const action=useAction();
  const go=useNavigate();
  const [title,setTitle]=useState('');
  const [description,setDescription]=useState('');
  const [category,setCategory]=useState(categories[0]);
  const [location,setLocation]=useState(blankLocation);
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const [count,setCount]=useState('');
  const [requirements,setRequirements]=useState('');
  const [contact,setContact]=useState('');
  const [error,setError]=useState('');
  async function publish(){
    try{
      setError('');
      const startsAt=toIso(start,'activity start time');
      const endsAt=toIso(end,'activity end time');
      if(startsAt>=endsAt)throw new Error('The activity must end after it starts.');
      const saved=await action.run<Opportunity>('/opportunities','POST',{
        title,description,category,location:validLocation(location),startsAt,endsAt,
        volunteersRequired:count?Number(count):null,requirements,contact,
      });
      if(saved)go('/opportunities/'+saved.id);
    }catch(failure){setError(message(failure))}
  }

  return <><Heading title="Publish a volunteer opportunity" back="/ngo"/><Status {...profile}/>
    {!signedIn&&<CTA to="/signin?next=%2Fopportunities%2Fnew">Sign in with an organisation account</CTA>}
    {profile.data&&!profile.data.organisationId&&<p className="notice">Publishing is available to organisation accounts.</p>}
    {profile.data?.organisationId&&<div className="split"><div className="art-intro"><Art name="volunteer"/><h2>Plan a community activity</h2></div>
      <form className="panel stack" onSubmit={event=>{event.preventDefault();void publish()}}>
        <label>Activity title<input required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label>Description<textarea required maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
        <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(value=><option key={value}>{value}</option>)}</select></label>
        <LocationFields value={location} set={setLocation} publicAddress/>
        <label>Starts at<input required type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>Ends at<input required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>
        <label>Volunteers needed (optional)<input type="text" inputMode="numeric" pattern="[1-9][0-9]{0,4}" value={count} onChange={e=>setCount(e.target.value)}/></label>
        <label>Participation requirements (optional)<input maxLength={400} value={requirements} onChange={e=>setRequirements(e.target.value)}/></label>
        <label>Public organisation contact<input required maxLength={250} value={contact} onChange={e=>setContact(e.target.value)}/></label>
        <Status error={error||action.error}/>
        <button className="btn" disabled={action.pending}>Publish activity <ArrowRight size={16}/></button>
      </form></div>}
  </>;
}
