import {createContext,useContext,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {ArrowUpRight,ArrowLeft,Heart,Plus,Minus} from 'lucide-react';

export const Store=createContext<{notify:(msg:string)=>void}>({notify:()=>{}});
export const useApp=()=>useContext(Store);
export function Art({name,alt='',className=''}:{name:string,alt?:string,className?:string}){const photo=name.startsWith('data:')||name.startsWith('https://')||name.startsWith('/api/media/local/');return <img className={'art '+className} alt={alt} src={photo?name:'/assets/'+name+'.webp'} referrerPolicy="no-referrer"/>}
export function Brand(){return <Link className="brand" to="/"><span><Heart size={22} fill="currentColor"/></span>WarmConnect</Link>}
export function CTA({to,children,secondary=false}:{to:string,children:ReactNode,secondary?:boolean}){return <Link className={'btn '+(secondary?'secondary':'')} to={to}>{children}<ArrowUpRight size={17}/></Link>}
export function Heading({title,sub,back='/home'}:{title:string,sub?:string,back?:string}){return <div className="page-heading"><Link className="back" to={back}><ArrowLeft size={16}/> Back</Link><h1>{title}</h1>{sub&&<p>{sub}</p>}</div>}
export function Count({value,max=100,min=1,onChange}:{value:number,max?:number,min?:number,onChange:(n:number)=>void}){return <div className="counter"><button aria-label="Decrease quantity" disabled={value<=min} onClick={()=>onChange(value-1)}><Minus size={16}/></button><output>{value}</output><button aria-label="Increase quantity" disabled={value>=max} onClick={()=>onChange(value+1)}><Plus size={16}/></button></div>}
export function Choices({items,value,set}:{items:string[],value:string,set:(v:string)=>void}){return <div className="choices">{items.map(x=><button key={x} aria-pressed={x===value} className={x===value?'chosen':''} onClick={()=>set(x)}>{x}</button>)}</div>}
export function Progress({done,total}:{done:number,total:number}){return <div className="progress"><i style={{width:Math.min(100,100*done/total)+'%'}}/></div>}
export function Row({to,title,detail}:{to:string,title:string,detail?:string}){return <Link className="row" to={to}><span><strong>{title}</strong>{detail&&<small>{detail}</small>}</span><ArrowUpRight size={18}/></Link>}
export function PhotoInput({set,label='Add photo',disabled=false}:{set:(v:string)=>void;label?:string;disabled?:boolean}){const {notify}=useApp();return <label className="upload">{label} <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>800000){notify('Choose a JPEG, PNG, or WebP image smaller than 800 KB.');return}const reader=new FileReader();reader.onload=()=>set(String(reader.result));reader.onerror=()=>notify('Could not read this photo. Choose another file.');reader.readAsDataURL(file)}}/></label>}

