import {EventStreamCodec} from '@smithy/eventstream-codec';
import {fromUtf8,toUtf8} from '@smithy/util-utf8';

const codec=new EventStreamCodec(toUtf8,fromUtf8);
const headers={
  ':message-type':{type:'string' as const,value:'event'},
  ':event-type':{type:'string' as const,value:'AudioEvent'},
  ':content-type':{type:'string' as const,value:'application/octet-stream'},
};

type TranscriptResult={ResultId:string;IsPartial:boolean;Alternatives:{Transcript:string}[]};

export function audioEvent(data?:ArrayBuffer){
  return Uint8Array.from(codec.encode({headers,body:new Uint8Array(data||new ArrayBuffer(0))}));
}

export function transcriptEvent(data:ArrayBuffer):TranscriptResult[]{
  const event=codec.decode(new Uint8Array(data));
  if(event.headers[':message-type']?.value==='exception'||event.headers[':message-type']?.value==='error')
    throw new Error('Transcribe could not continue this microphone session.');
  if(event.headers[':event-type']?.value!=='TranscriptEvent')return [];
  const decoded: {Transcript?:{Results?:TranscriptResult[]}}=JSON.parse(toUtf8(event.body));
  return decoded.Transcript?.Results||[];
}
