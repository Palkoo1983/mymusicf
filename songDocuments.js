import fs from 'node:fs';
import path from 'node:path';
import {save} from './studioDisk.js';

async function document(title,date,draw){
  const {default:PDFDocument}=await import('pdfkit');
  const doc=new PDFDocument({size:[420,660],margin:0,info:{Title:title,Author:'EnZenem',CreationDate:new Date(date)}});
  const chunks=[];
  const file=new Promise((resolve,reject)=>{
    doc.on('data',chunk=>chunks.push(chunk));
    doc.once('error',reject);
    doc.once('end',()=>resolve(Buffer.concat(chunks)));
  });
  doc.font('public/fonts/DejaVuSans.ttf');
  const navy='#102B46',gold='#97651F';
  let page=0,y=0;
  function header(label){
    if(page++)doc.addPage();
    doc.rect(0,0,420,58).fill(navy);
    doc.circle(35,29,14).fill('#EED28A').circle(35,29,6).fill(navy).circle(35,29,1.8).fill('#EED28A');
    doc.fontSize(17).fillColor('#EED28A').text('EnZenem',58,17,{lineBreak:false});
    doc.fontSize(10).fillColor('white').text(label,200,22,{width:192,align:'right'});
    doc.moveTo(26,614).lineTo(394,614).lineWidth(.8).stroke('#DCC8A2');
    doc.fontSize(10).fillColor(navy).text('enzenem.hu',26,626,{lineBreak:false}).text(String(page),370,626,{width:24,align:'right'});
    y=77;
  }
  function line(text,size=14,color=navy,gap=3,keep=0){
    doc.fontSize(size);
    const opts={width:368,lineGap:1};
    const h=doc.heightOfString(text,opts);
    if(y+h+keep>601&&y>77)header('DALSZÖVEG');
    doc.fontSize(size).fillColor(color).text(text,26,y,opts);
    y=doc.y+gap;
  }
  draw({header,line,gold,space:()=>{y+=10;}});
  doc.end();
  return file;
}
export function lyricsPDF(song,start){
  return document(song.title,start,({header,line,gold,space})=>{
    header('DALSZÖVEG');
    line(song.title,21,gold,15,55);
    for(const row of song.lyrics.replace(/\r\n?/g,'\n').split('\n')){
      if(!row.trim()){space();continue;}
      const tag=/^\s*\[.*\]\s*$/.test(row);
      // Bound the height of even a 5000-character paragraph without dropping characters.
      const chars=Array.from(row);
      while(chars.length){
        let n=Math.min(340,chars.length);
        if(n<chars.length){const i=chars.slice(0,n).lastIndexOf(' ');if(i>200)n=i+1;}
        line(chars.splice(0,n).join(''),tag?12:14,tag?gold:undefined,3,tag?35:0);
      }
    }
  });
}
export function samplePDF(job){
  return document('Mintaszámla · '+job.song.title,job.start,({header,line,gold})=>{
    header('PRÓBARENDELÉS');
    line('MINTASZÁMLA',23,gold,4);
    line('Nem adóügyi bizonylat. Fizetés nem történt.',13,undefined,24);
    line('Próbaazonosító',11,gold);
    line(job.id.slice(0,12).toUpperCase(),15,undefined,12);
    line('Próbarendelés ideje',11,gold);
    line(new Date(job.start).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}),14,undefined,15);
    line('Azonnali dalkészítés · MP3',12,gold);
    line(job.song.title,16,undefined,18);
    line('Mintaár     3 500 Ft',14,undefined,8);
    line('Fizetendő összeg     0 Ft',18,gold,19);
    line('Ez a dokumentum a próbaoldal működését mutatja be. Nem igazol vásárlást vagy fizetést.',12);
  });
}
export function trialMail(dir,send,make=samplePDF){
  const pending=new Map();
  const file=j=>path.join(dir,j.id+'.mail');
  function sent(j){return fs.existsSync(file(j));}
  async function deliver(j){
    const attachment=await make(j);
    const title=j.song.title.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
    const result=await send({to:'info@enzenem.hu',subject:'EnZenem – Próbarendelés · '+j.id.slice(0,12).toUpperCase(),
      html:'<h2>Próbarendelés érkezett</h2><p>'+title+'</p><p>Azonosító: '+j.id.slice(0,12).toUpperCase()+'</p><p>Fizetés nem történt. A csatolt mintaszámla nem adóügyi bizonylat.</p>',
      attachments:[{filename:'EnZenem-mintaszamla.pdf',content:attachment}]});
    if(!result?.id&&!result?.messageId)throw Error('mail');
    save(file(j),{at:Date.now()});
  }
  function notify(j){
    if(sent(j))return Promise.resolve();
    if(!pending.has(j.id))pending.set(j.id,deliver(j).finally(()=>pending.delete(j.id)));
    return pending.get(j.id);
  }
  return {sent,notify};
}
