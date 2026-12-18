import {useEffect,useRef} from 'react';
import {circleMarker,featureGroup,latLng,map,tileLayer,type Map,type LeafletMouseEvent} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './community-map.css';

export type MapPoint = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  kind?: 'need' | 'organisation' | 'offer' | 'activity' | 'group';
};

const jaipur = {latitude: 26.9124, longitude: 75.7873};
const tiles = import.meta.env.VITE_WARMCONNECT_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const colors = {need: '#eec41e', organisation: '#546c3f', offer: '#465b83', activity: '#683b76', group: '#8a4242'};

export default function CommunityMap({points,selected,onSelect,onPick,initial}:{
  points: MapPoint[];
  selected?: string;
  onSelect?: (point:MapPoint)=>void;
  onPick?: (latitude:number,longitude:number)=>void;
  initial?: {latitude:number; longitude:number};
}){
  const element=useRef<HTMLDivElement>(null);
  const instance=useRef<Map|null>(null);
  const layer=useRef<ReturnType<typeof featureGroup>|null>(null);
  const handlers=useRef({onSelect,onPick});
  const fitted=useRef('');
  useEffect(()=>{handlers.current={onSelect,onPick}},[onSelect,onPick]);

  useEffect(()=>{
    if(!element.current)return;
    const start=initial||jaipur;
    const mounted=map(element.current,{scrollWheelZoom:false}).setView([start.latitude,start.longitude],12);
    instance.current=mounted;
    layer.current=featureGroup().addTo(mounted);
    tileLayer(tiles,{attribution,maxZoom:19}).addTo(mounted);
    const click=(event:LeafletMouseEvent)=>handlers.current.onPick?.(event.latlng.lat,event.latlng.lng);
    mounted.on('click',click);
    const observer=new ResizeObserver(()=>mounted.invalidateSize({pan:false}));
    observer.observe(element.current);
    return ()=>{
      observer.disconnect();
      mounted.remove();
      instance.current=null;
      layer.current=null;
      fitted.current='';
    };
  },[initial?.latitude,initial?.longitude]);

  useEffect(()=>{
    const view=instance.current;
    const markers=layer.current;
    if(!view||!markers)return;
    markers.clearLayers();
    for(const point of points){
      const active=selected===point.id;
      const kind=point.kind||'need';
      const marker=circleMarker([point.latitude,point.longitude],{
        radius:active?10:7,color:'#24251f',weight:active?3:1.5,fillColor:colors[kind],fillOpacity:0.9,
      });
      const label=document.createElement('span');
      label.textContent=point.title;
      marker.bindTooltip(label);
      marker.on('click',()=>handlers.current.onSelect?.(point));
      markers.addLayer(marker);
    }
    const signature=points.map(point=>point.id+'-'+point.latitude+'-'+point.longitude).join('/');
    if(!onPick&&points.length&&signature!==fitted.current){
      fitted.current=signature;
      if(points.length===1)view.setView(latLng(points[0].latitude,points[0].longitude),14,{animate:false});
      else view.fitBounds(markers.getBounds(),{padding:[20,20],maxZoom:14,animate:false});
    }
  },[points,selected,Boolean(onPick),initial?.latitude,initial?.longitude]);

  return <div ref={element} className="community-map" aria-label={onPick?'Choose a location on the map':'Map of nearby assistance'}/>;
}
