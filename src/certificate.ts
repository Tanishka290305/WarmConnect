const encoder=new TextEncoder();

export function createCertificate(name:string,items:number,date:string){
  const canvas=document.createElement('canvas');
  canvas.width=1400;
  canvas.height=990;
  const draw=canvas.getContext('2d');
  if(!draw)throw new Error('Could not create a certificate in this browser.');
  draw.fillStyle='#fffefa';
  draw.fillRect(0,0,1400,990);
  draw.strokeStyle='#dab638';
  draw.lineWidth=7;
  draw.strokeRect(45,45,1310,900);
  draw.lineWidth=2;
  draw.strokeRect(60,60,1280,870);
  draw.fillStyle='#25251d';
  draw.textAlign='center';
  draw.font='bold 42px Georgia, serif';
  draw.fillText('WarmConnect',700,220);
  draw.font='bold 62px Georgia, serif';
  draw.fillText('Winter service certificate',700,400);
  draw.font='44px Georgia, serif';
  draw.fillText(name,700,565,1100);
  draw.font='29px system-ui, sans-serif';
  draw.fillText('For delivering '+items+' confirmed winter assistance '+(items===1?'item':'items')+'.',700,680,1200);
  draw.fillText(date,700,785);
  return canvas.toDataURL('image/jpeg',.92);
}

export function certificatePdf(image:string):File{
  const bytes=Uint8Array.from(atob(image.split(',')[1]),character=>character.charCodeAt(0));
  const stream='q 842 0 0 595 0 0 cm /Certificate Do Q\n';
  const segments:Uint8Array<ArrayBuffer>[]=[];
  const offsets=[0];
  let byteCount=0;
  function add(value:string|Uint8Array<ArrayBuffer>){
    const data=typeof value==='string'?encoder.encode(value):value;
    segments.push(data);
    byteCount+=data.length;
  }
  function object(id:number,value:string,data?:Uint8Array<ArrayBuffer>){
    offsets[id]=byteCount;
    add(id+' 0 obj\n'+value);
    if(data){add('\nstream\n');add(data);add('\nendstream')}
    add('\nendobj\n');
  }
  add('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Certificate 4 0 R >> >> /Contents 5 0 R >>');
  object(4,'<< /Type /XObject /Subtype /Image /Width 1400 /Height 990 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>',bytes);
  object(5,'<< /Length '+stream.length+' >>',encoder.encode(stream));
  const crossReference=byteCount;
  add('xref\n0 6\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1))add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+crossReference+'\n%%EOF');
  return new File(segments,'warmconnect-winter-service.pdf',{type:'application/pdf'});
}
