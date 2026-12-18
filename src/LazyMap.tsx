import {lazy,Suspense,type ComponentProps} from 'react';

const CommunityMap=lazy(()=>import('./CommunityMap'));

export default function LazyMap(props:ComponentProps<typeof CommunityMap>){
  return <Suspense fallback={<p className="notice" role="status">Loading map…</p>}><CommunityMap {...props}/></Suspense>;
}
