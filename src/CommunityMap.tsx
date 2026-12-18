import {useEffect,useRef} from 'react';
import {Browser,circleMarker,featureGroup,latLng,map,tileLayer,type Map,type LeafletMouseEvent} from 'leaflet';
import {maplibreGL} from '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import 'leaflet/dist/leaflet.css';
import './community-map.css';

export type MapPoint = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  kind?: 'need' | 'organisation' | 'offer' | 'activity' | 'group';
};

const india: [[number, number], [number, number]] = [[6.5, 68], [37.5, 98]];
const tiles = import.meta.env.VITE_WARMCONNECT_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
const colors = {need: '#eec41e', organisation: '#546c3f', offer: '#465b83', activity: '#683b76', group: '#8a4242'};

function addStreetMap(view: Map) {
  function useRaster() {
    view.setMaxZoom(Browser.retina ? 18 : 19);
    tileLayer(tiles,{attribution,detectRetina:true,maxZoom:19}).addTo(view);
  }
  if(import.meta.env.VITE_WARMCONNECT_TILE_URL || !window.WebGL2RenderingContext) {
    useRaster();
    return;
  }
  // Some devices expose WebGL in the browser but cannot create a rendering context.
  const probe=document.createElement('canvas').getContext('webgl2');
  if(!probe) {
    useRaster();
    return;
  }
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  const streets=maplibreGL({style:'https://tiles.openfreemap.org/styles/liberty',interactive:false}).addTo(view);
  const renderer=streets.getMaplibreMap();
  function fallback() {
    streets.remove();
    useRaster();
  }
  renderer.once('error',fallback);
  renderer.once('load',()=>renderer.off('error',fallback));
}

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
    const mounted=map(element.current,{scrollWheelZoom:true,minZoom:3,maxZoom:21}).fitBounds(india);
    instance.current=mounted;
    layer.current=featureGroup().addTo(mounted);
    addStreetMap(mounted);
    const click=(event:LeafletMouseEvent)=>{
      if(!handlers.current.onPick)return;
      if(mounted.getZoom()<12) mounted.setView(event.latlng,13,{animate:false});
      handlers.current.onPick(event.latlng.lat,event.latlng.lng);
    };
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
  },[]);

  useEffect(()=>{
    if(initial)instance.current?.setView([initial.latitude,initial.longitude],onPick?16:12,{animate:false});
    else instance.current?.fitBounds(india,{animate:false});
  },[initial?.latitude,initial?.longitude,Boolean(onPick)]);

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

  return <div className="map-view">
    <div ref={element} className="community-map" aria-label={onPick?'Choose a location on the map':'Map of nearby assistance'}/>
    <button className="map-india" type="button" onClick={()=>instance.current?.fitBounds(india)}>View India</button>
  </div>;
}
