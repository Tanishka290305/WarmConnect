import {useEffect,useRef,useState} from 'react';
import {Mic} from 'lucide-react';
import {api,message,uploadMedia} from './api';
import {Status,useAction,useProfile} from './live';

export default function VoiceInput({onText}:{onText:(text:string)=>void}){
  const action=useAction();
  const language=useProfile().data?.preferences.voice||'Hindi + English';
  const recorder=useRef<MediaRecorder|undefined>(undefined);
  const stream=useRef<MediaStream|undefined>(undefined);
  const recordingTimeout=useRef<number|undefined>(undefined);
  const polling=useRef<AbortController|undefined>(undefined);
  const mounted=useRef(false);
  const [status,setStatus]=useState<'idle'|'recording'|'transcribing'>('idle');
  const [error,setError]=useState('');
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      stream.current?.getTracks().forEach(track=>track.stop());
      window.clearTimeout(recordingTimeout.current);
      polling.current?.abort();
    };
  },[]);

  async function transcribe(audio:Blob){
    const controller=new AbortController();
    polling.current=controller;
    setStatus('transcribing');
    setError('');
    try{
      const key=await uploadMedia('/ai/audio/upload',audio);
      if(controller.signal.aborted)return;
      const {job}=await api<{job:string}>('/ai/audio/transcribe',{method:'POST',body:{key,language},signal:controller.signal});
      for(let attempt=0;attempt<40;attempt++){
        if(controller.signal.aborted)return;
        const result=await api<{status:string;text?:string}>('/ai/audio/jobs/'+job,{signal:controller.signal});
        if(result.status==='COMPLETED'){
          if(!result.text)throw new Error('No speech was detected. Try another recording or type your update.');
          onText(result.text);
          return;
        }
        if(result.status==='FAILED')throw new Error('The recording could not be transcribed. Try again or enter text.');
        await new Promise(resolve=>window.setTimeout(resolve,3000));
      }
      throw new Error('Transcription is still processing. You can enter text to continue.');
    }catch(failure){if(!controller.signal.aborted)setError(message(failure))}
    finally{if(!controller.signal.aborted)setStatus('idle')}
  }

  async function begin(){
    if(status==='recording'){recorder.current?.stop();return}
    if(status==='transcribing'||!action.requireSignIn())return;
    setError('');
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')throw new Error('This browser does not support microphone recording.');
      const capture=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!mounted.current){capture.getTracks().forEach(track=>track.stop());return}
      stream.current=capture;
      const mimeType=['audio/webm','audio/mp4'].find(value=>MediaRecorder.isTypeSupported(value));
      if(!mimeType)throw new Error('This browser cannot record a supported audio format.');
      const active=new MediaRecorder(capture,{mimeType});
      recorder.current=active;
      const chunks:Blob[]=[];
      active.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
      active.onstop=()=>{
        window.clearTimeout(recordingTimeout.current);
        capture.getTracks().forEach(track=>track.stop());
        if(!mounted.current)return;
        if(active===recorder.current&&chunks.length)void transcribe(new Blob(chunks,{type:mimeType}));
        else setStatus('idle');
      };
      active.start();
      setStatus('recording');
      recordingTimeout.current=window.setTimeout(()=>{if(active.state==='recording')active.stop()},60000);
    }catch(failure){
      stream.current?.getTracks().forEach(track=>track.stop());
      setError(message(failure));
      setStatus('idle');
    }
  }

  return <><button type="button" className="btn secondary" disabled={status==='transcribing'} onClick={()=>void begin()}>
    <Mic size={17}/>{status==='recording'?'Stop recording':status==='transcribing'?'Transcribing…':'Dictate with your microphone'}
  </button><Status error={error}/></>;
}
