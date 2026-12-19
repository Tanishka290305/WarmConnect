import {createContext,useContext,useRef,useState,type ReactNode} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {ArrowUpRight,ChevronLeft,Heart,Camera} from 'lucide-react';
import {useProfile} from './live';

export const Store=createContext<{notify:(msg:string)=>void}>({notify:()=>{}});
export const useApp=()=>useContext(Store);
export function Art({name,alt='',className=''}:{name:string,alt?:string,className?:string}){const photo=name.startsWith('data:')||name.startsWith('https://')||name.startsWith('/api/media/local/');return <img className={'art '+className} alt={alt} src={photo?name:'/assets/'+name+'.webp'} referrerPolicy="no-referrer"/>}
export function Brand({to='/'}:{to?:string}){return <Link className="brand" to={to}><span><Heart size={22} fill="currentColor"/></span>WarmConnect</Link>}
export function CTA({to,children,secondary=false}:{to:string,children:ReactNode,secondary?:boolean}){return <Link className={'btn '+(secondary?'secondary':'')} to={to}>{children}<ArrowUpRight size={17}/></Link>}
export function BackLink({to,useHistory=false}:{to:string;useHistory?:boolean}){
  const navigate=useNavigate();
  const icon=<ChevronLeft size={24} strokeWidth={2.4} aria-hidden="true"/>;
  if(useHistory&&window.history.state?.idx>0){
    return <button type="button" className="back" onClick={()=>navigate(-1)} aria-label="Back" title="Back">{icon}</button>;
  }
  return <Link className="back" to={to} aria-label="Back" title="Back">{icon}</Link>;
}
export function Heading({title,sub,back,historyBack=false}:{title:string,sub?:string,back?:string|false,historyBack?:boolean}){
  const {data:profile}=useProfile();
  const destination=back??(profile?.organisationId?'/ngo':'/home');
  return <div className="page-heading">
    {destination&&<BackLink to={destination} useHistory={historyBack}/>}
    <div className="page-heading-copy"><h1>{title}</h1>{sub&&<p>{sub}</p>}</div>
  </div>;
}
export function Count({value,max=100,min=1,onChange}:{value:number,max?:number,min?:number,onChange:(n:number)=>void}){
  const [draft,setDraft]=useState<string|null>(null);
  return <input className="quantity-box" type="text" inputMode="numeric" aria-label="Quantity"
    placeholder={String(value)} value={draft??String(value)} onChange={event=>{
      const raw=event.target.value;
      if(!/^\d{0,5}$/.test(raw)||Number(raw)>max)return;
      setDraft(raw);
      if(raw&&Number(raw)>=min)onChange(Number(raw));
    }} onBlur={()=>setDraft(null)}/>;
}
export function Choices({items,value,set}:{items:string[],value:string,set:(v:string)=>void}){return <div className="choices">{items.map(x=><button key={x} aria-pressed={x===value} className={x===value?'chosen':''} onClick={()=>set(x)}>{x}</button>)}</div>}
export function Progress({done,total}:{done:number,total:number}){return <div className="progress"><i style={{width:(total?Math.min(100,100*done/total):0)+'%'}}/></div>}
export function Row({to,title,detail}:{to:string,title:string,detail?:string}){return <Link className="row" to={to}><span><strong>{title}</strong>{detail&&<small>{detail}</small>}</span><ArrowUpRight size={18}/></Link>}
const photoMaxBytes=800000;

async function resizePhoto(file:File):Promise<Blob>{
  const image=await createImageBitmap(file);
  try{
    const scale=Math.min(1,1024/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    const context=canvas.getContext('2d');
    if(!context)throw new Error('Could not resize photo.');
    context.fillStyle='#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const resized=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.75));
    if(!resized||resized.size>photoMaxBytes)throw new Error('Could not resize photo.');
    return resized;
  }finally{image.close()}
}

export function PhotoInput({set,label='Add photo',disabled=false,cardDescription,compact=false}:{set:(v:string)=>void;label?:string;disabled?:boolean;cardDescription?:string;compact?:boolean}){
  const {notify}=useApp();
  const input=useRef<HTMLInputElement>(null);
  const [preparing,setPreparing]=useState(false);
  const fileInput=<input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden={Boolean(cardDescription)} disabled={disabled||preparing} onChange={async e=>{
    const file=e.target.files?.[0];e.target.value='';if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||(!cardDescription&&file.size>photoMaxBytes)){
      notify(cardDescription?'Choose a JPEG, PNG, or WebP image.':'Choose a JPEG, PNG, or WebP image smaller than 800 KB.');return;
    }
    setPreparing(true);
    try{
      const photo=file.size>photoMaxBytes?await resizePhoto(file):file;
      const data=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(photo);
      });
      set(data);
    }catch{notify('Could not read this photo. Choose another file.')}finally{setPreparing(false)}
  }}/>;
  return cardDescription?<><button type="button" className={compact?'btn secondary photo-change-button':'photo-card'} aria-label={preparing?'Preparing photo…':label} disabled={disabled||preparing} onClick={()=>input.current?.click()}>
    {compact?<Camera size={16}/>:<span className="photo-card-icon"><Camera size={24}/></span>}
    <strong>{preparing?'Preparing photo…':label}</strong>{!compact&&<small>{cardDescription}</small>}
  </button>{fileInput}</>:<label className="upload">{label} {fileInput}</label>;
}

