import {useEffect,useRef,useState} from 'react';
import {LoaderCircle,Mic,Square} from 'lucide-react';
import {api,message} from './api';
import {Status,useAction,useProfile} from './live';
import {audioEvent,transcriptEvent} from './voice-stream';

type VoiceSession={url:string;sampleRate:number;maxSeconds:number};
type Capture={
  cancel:AbortController;
  socket?:WebSocket;
  microphone?:MediaStream;
  context?:AudioContext;
  processor?:AudioWorkletNode;
  timer?:number;
  stopping:boolean;
  results:Map<string,string>;
};

function release(capture:Capture){
  capture.cancel.abort();
  window.clearTimeout(capture.timer);
  capture.microphone?.getTracks().forEach(track=>track.stop());
  capture.processor?.port.close();
  capture.processor?.disconnect();
  if(capture.socket&&capture.socket.readyState<WebSocket.CLOSING)capture.socket.close();
  if(capture.context&&capture.context.state!=='closed')void capture.context.close();
}

export default function VoiceInput({onText,iconOnly=false}:{onText:(text:string)=>void;iconOnly?:boolean}){
  const action=useAction();
  const language=useProfile().data?.preferences.voice||'Hindi + English';
  const active=useRef<Capture|null>(null);
  const [status,setStatus]=useState<'idle'|'connecting'|'listening'|'finishing'>('idle');
  const [preview,setPreview]=useState('');
  const [error,setError]=useState('');

  useEffect(()=>()=>{if(active.current){release(active.current);active.current=null}},[]);

  function finish(capture:Capture,failure?:string){
    if(active.current!==capture)return;
    active.current=null;
    release(capture);
    const spoken=Array.from(capture.results.values()).join(' ').trim().slice(0,3000);
    if(spoken)onText(spoken);
    setPreview('');
    setStatus('idle');
    setError(failure||(!spoken?'No speech was detected. Try again or type your update.':''));
  }

  function stop(capture:Capture){
    if(capture.stopping||active.current!==capture)return;
    capture.stopping=true;
    setStatus('finishing');
    capture.microphone?.getTracks().forEach(track=>track.stop());
    capture.processor?.port.postMessage({stop:true});
    window.clearTimeout(capture.timer);
    capture.timer=window.setTimeout(()=>finish(capture),8000);
  }

  async function start(){
    if(active.current||!action.requireSignIn())return;
    setError('');
    setPreview('');
    const capture:Capture={cancel:new AbortController(),stopping:false,results:new Map()};
    active.current=capture;
    setStatus('connecting');
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof AudioWorkletNode==='undefined')
        throw new Error('This browser does not support microphone dictation.');
      const context=new AudioContext({sampleRate:16000});
      capture.context=context;
      await context.resume();
      const microphone=await navigator.mediaDevices.getUserMedia({audio:true});
      if(active.current!==capture){microphone.getTracks().forEach(track=>track.stop());return}
      capture.microphone=microphone;
      await context.audioWorklet.addModule('/voice-pcm.worklet.js');
      const session=await api<VoiceSession>('/voice/session',{
        method:'POST',body:{language},signal:capture.cancel.signal,
      });
      if(active.current!==capture)return;
      if(context.sampleRate!==session.sampleRate)throw new Error('This browser could not open the required audio format.');

      const socket=new WebSocket(session.url);
      capture.socket=socket;
      socket.binaryType='arraybuffer';
      socket.onmessage=event=>{
        if(active.current!==capture)return;
        try{
          const partial:string[]=[];
          for(const row of transcriptEvent(event.data)){
            const spoken=row.Alternatives[0]?.Transcript?.trim();
            if(!spoken)continue;
            if(row.IsPartial)partial.push(spoken);
            else capture.results.set(row.ResultId,spoken);
          }
          const updated=[...capture.results.values(),...partial].join(' ');
          if(updated)setPreview(updated.slice(-3000));
        }catch(failure){finish(capture,message(failure))}
      };
      socket.onerror=()=>finish(capture,'Could not connect to voice transcription. Try again or type your update.');
      socket.onclose=()=>finish(capture,capture.stopping?undefined:'The microphone connection closed. Review any text received.');
      socket.onopen=()=>{
        if(active.current!==capture)return;
        window.clearTimeout(capture.timer);
        try{
          const processor=new AudioWorkletNode(context,'warmconnect-pcm');
          capture.processor=processor;
          processor.port.onmessage=({data}:{data:{data?:ArrayBuffer;done?:boolean}})=>{
            if(active.current!==capture||socket.readyState!==WebSocket.OPEN)return;
            if(socket.bufferedAmount>64000){finish(capture,'The microphone connection is too slow. Try again.');return}
            if(data.done)socket.send(audioEvent());
            else if(data.data)socket.send(audioEvent(data.data));
          };
          context.createMediaStreamSource(microphone).connect(processor);
          processor.connect(context.destination);
          setStatus('listening');
          capture.timer=window.setTimeout(()=>stop(capture),session.maxSeconds*1000);
        }catch(failure){finish(capture,message(failure))}
      };
      capture.timer=window.setTimeout(()=>finish(capture,'The microphone connection took too long. Try again.'),9000);
    }catch(failure){finish(capture,message(failure))}
  }

  const label={idle:'Dictate with your microphone',connecting:'Connecting microphone…',listening:'Stop dictation',finishing:'Finishing transcript…'}[status];
  const Icon=iconOnly&&status==='listening'?Square:iconOnly&&status!=='idle'?LoaderCircle:Mic;
  return <><button type="button" className={iconOnly?'btn secondary voice-icon':'btn secondary'} aria-label={label} title={iconOnly?label:undefined} disabled={status==='connecting'||status==='finishing'}
    onClick={()=>{if(status==='listening'&&active.current)stop(active.current);else void start()}}>
    <Icon size={iconOnly?22:17}/>{!iconOnly&&label}
  </button>{preview&&<p className="notice" aria-label="Live transcript">{preview}</p>}<Status error={error}/></>;
}
