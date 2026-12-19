import type {RewardsData} from './api';

const encoder=new TextEncoder();

export function createCertificate(data:RewardsData){
  const canvas=document.createElement('canvas');
  canvas.width=1400;
  canvas.height=990;
  const draw=canvas.getContext('2d');
  if(!draw)throw new Error('Could not create a certificate in this browser.');
  const ink='#29382d';
  const gold='#a17c32';
  const muted='#635e4d';
  const sans='"Segoe UI", Arial, sans-serif';
  const serif='Georgia, serif';

  draw.fillStyle='#fdfaf0';
  draw.fillRect(0,0,1400,990);

  // A fine double frame and solid corners give the printed page a formal border.
  draw.strokeStyle=ink;
  draw.lineWidth=3;
  draw.strokeRect(39,39,1322,912);
  draw.strokeStyle=gold;
  draw.lineWidth=1.5;
  draw.strokeRect(51,51,1298,888);
  for(const [x,y,dx,dy] of [[39,39,1,1],[1361,39,-1,1],[39,951,1,-1],[1361,951,-1,-1]]){
    draw.save();
    draw.translate(x,y);
    draw.scale(dx,dy);
    draw.fillStyle=ink;
    draw.beginPath();
    draw.moveTo(0,0);draw.lineTo(84,0);draw.lineTo(0,84);draw.closePath();draw.fill();
    draw.strokeStyle=gold;
    draw.lineWidth=2;
    draw.beginPath();draw.moveTo(0,96);draw.lineTo(96,0);draw.stroke();
    draw.restore();
  }

  draw.textAlign='center';
  function text(value:string,x:number,y:number,font:string,color=ink,maxWidth?:number){
    draw!.font=font;
    draw!.fillStyle=color;
    if(maxWidth)draw!.fillText(value,x,y,maxWidth);
    else draw!.fillText(value,x,y);
  }
  function line(x1:number,y1:number,x2:number,y2:number,color=gold){
    draw!.strokeStyle=color;
    draw!.lineWidth=1.5;
    draw!.beginPath();draw!.moveTo(x1,y1);draw!.lineTo(x2,y2);draw!.stroke();
  }

  // WarmConnect's heart, framed as a simple award seal.
  draw.fillStyle=ink;
  draw.beginPath();draw.arc(700,109,34,0,2*Math.PI);draw.fill();
  draw.strokeStyle=gold;
  draw.lineWidth=1.5;
  draw.beginPath();draw.arc(700,109,40,0,2*Math.PI);draw.stroke();
  draw.fillStyle='#f5d77a';
  draw.beginPath();
  draw.moveTo(700,124);
  draw.bezierCurveTo(664,101,687,83,700,101);
  draw.bezierCurveTo(713,83,736,101,700,124);
  draw.fill();
  text('WarmConnect',700,179,`bold 30px ${serif}`);
  text('CERTIFICATE OF APPRECIATION',700,218,`600 18px ${sans}`,gold);
  text('Winter Service',700,288,`bold 60px ${serif}`);
  text('Proudly presented to',700,337,`22px ${sans}`,muted);
  let nameSize=68;
  draw.font=`italic ${nameSize}px ${serif}`;
  while(nameSize>24&&draw.measureText(data.name).width>1060){
    nameSize-=2;
    draw.font=`italic ${nameSize}px ${serif}`;
  }
  text(data.name,700,414,`italic ${nameSize}px ${serif}`,ink,1060);
  line(455,435,945,435);
  text('In recognition of your generosity and service to people and animals in need.',700,471,`23px ${sans}`,muted,1120);

  draw.fillStyle=ink;
  draw.fillRect(125,508,1150,132);
  const metrics=[
    [data.items,'Items donated'],
    [data.requestsHelped,'Requests helped'],
    [data.casesReported,'Cases reported'],
  ] as const;
  metrics.forEach(([value,label],index)=>{
    const center=125+(index+.5)*1150/metrics.length;
    if(index)line(125+index*1150/metrics.length,534,125+index*1150/metrics.length,614,'#637260');
    text(value.toLocaleString('en-IN'),center,570,`bold 48px ${serif}`,'#f5d77a',330);
    text(label,center,610,`600 19px ${sans}`,'#fdfaf0');
  });

  text('CONFIRMED DONATION BREAKDOWN',700,690,`600 18px ${sans}`,gold);
  const categories=data.donationsByCategory;
  const columns=Math.min(4,categories.length);
  const cellWidth=1120/Math.max(columns,1);
  categories.forEach(({category,quantity},index)=>{
    const row=Math.floor(index/columns);
    const inRow=Math.min(columns,categories.length-row*columns);
    const x=700+(index%columns-(inRow-1)/2)*cellWidth;
    const y=738+row*68;
    text(quantity.toLocaleString('en-IN'),x,y,`bold 31px ${serif}`);
    text(category,x,y+26,`18px ${sans}`,muted,cellWidth-22);
  });

  line(125,855,1275,855);
  const date=data.lastDelivery&&new Date(data.lastDelivery).toLocaleDateString('en-IN',{
    day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata',
  });
  draw.textAlign='left';
  text(date||'',125,899,`bold 23px ${serif}`);
  text('Last confirmed delivery',125,923,`16px ${sans}`,muted);
  draw.textAlign='right';
  text('WarmConnect',1275,899,`bold 25px ${serif}`);
  text('Community winter assistance',1275,923,`16px ${sans}`,muted);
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
