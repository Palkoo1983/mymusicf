// Hungarian pronunciation for sung lines. Do not edit the title or arrangement cues.
const units='nulla egy kettő három négy öt hat hét nyolc kilenc'.split(' ');
const tens=['','tíz','húsz','harminc','negyven','ötven','hatvan','hetven','nyolcvan','kilencven'];
const compound=n=>n===2?'két':units[n];
function group(n,prefix=false){
  const h=Math.floor(n/100),t=Math.floor(n/10)%10,u=n%10;
  return (h?(h===1?'':compound(h))+'száz':'')+
    (u&&t===1?'tizen':u&&t===2?'huszon':tens[t])+
    (u?(prefix?compound(u):units[u]):'');
}
function number(n){
  if(n<1000)return n?group(n):units[0];
  const parts=[];
  for(const [factor,label] of [[1e9,'milliárd'],[1e6,'millió'],[1000,'ezer'],[1,'']]){
    const v=Math.floor(n/factor)%1000;
    if(v)parts.push((v===1&&factor===1000&&n<1e6?'':group(v,factor>1))+label);
  }
  return parts.join(n>2000?'-':'');
}
const endings={nulla:'nulladik',egy:'egyedik',kettő:'kettedik',három:'harmadik',négy:'negyedik',öt:'ötödik',hat:'hatodik',hét:'hetedik',nyolc:'nyolcadik',kilenc:'kilencedik',tíz:'tizedik',húsz:'huszadik',harminc:'harmincadik',hatvan:'hatvanadik',nyolcvan:'nyolcvanadik',száz:'századik',ezer:'ezredik',millió:'milliomodik',milliárd:'milliárdodik'};
function ordinal(n){
  if(n===1)return 'első';
  if(n===2)return 'második';
  const base=number(n);
  for(const [end,word] of Object.entries(endings)){
    if(base.endsWith(end))return base.slice(0,-end.length)+word;
  }
  return base+'edik';
}
const months='január február március április május június július augusztus szeptember október november december'.split(' ');
const days='elseje másodika harmadika negyedike ötödike hatodika hetedike nyolcadika kilencedike tizedike tizenegyedike tizenkettedike tizenharmadika tizennegyedike tizenötödike tizenhatodika tizenhetedike tizennyolcadika tizenkilencedike huszadika huszonegyedike huszonkettedike huszonharmadika huszonnegyedike huszonötödike huszonhatodika huszonhetedike huszonnyolcadika huszonkilencedike harmincadika harmincegyedike'.split(' ');
function day(n,suffix){
  if(!suffix)return days[n-1];
  if(n===1)return suffix.endsWith('n')?'elsején':'elseje';
  return days[n-1].slice(0,-1)+suffix;
}
const digitWords=raw=>Array.from(raw,d=>units[Number(d)]).join(' ');
function sung(text){
  // Dates before ordinals, so a year or day is not treated as an anniversary.
  text=text.replace(/\b(\d{4})[.\/-] *(\d{1,2})[.\/-] *(\d{1,2})\b\.?(?:-(án|én|jén|ján))?/gu,(all,y,m,d,s)=>{
    if(!months[m-1]||!days[d-1])return all;
    return number(+y)+' '+months[m-1]+' '+day(+d,s);
  });
  text=text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(-kor)?/gu,(_,h,m,s)=>
    number(+h)+(Number(m)?' óra '+number(+m)+' perc':s?'':' óra')+(s?'kor':''));
  return text.replace(/\d+(?:,\d+)?(?:[-‑](?:\p{L}+)|\.|%)?/gu,(token,index,line)=>{
    const [,raw,fraction,tail]=token.match(/^(\d+)(?:,(\d+))?(.*)$/u);
    const n=Number(raw),after=line.slice(index+token.length),before=line.slice(0,index);
    const following=after.trimStart().toLowerCase();
    const previous=before.trimEnd().toLowerCase().split(/\s+/).pop();
    const suffix=tail.slice(1).toLowerCase();
    if(raw.length>12)return digitWords(raw)+(fraction?' vessző '+digitWords(fraction):'')+(tail==='%'?' százalék':tail);
    let base=number(n);
    if(fraction)base+=' vessző '+digitWords(fraction);
    if(tail==='%')return base+' százalék';
    if(!fraction&&days[n-1]&&/^(án|én|jén|ján|ja|je|a|e)$/.test(suffix)){
      if(suffix.endsWith('n')||months.includes(previous))return day(n,suffix.replace(/^j/,''));
    }
    if(tail==='.'&&!fraction){
      if(months.includes(previous)&&days[n-1])return day(n);
      if(raw.length===4&&months.some(m=>following.startsWith(m)))return base;
      if(/^(?:éves|esztendős|éve(?:\s|$))/.test(following))return base;
      if((following&&/^\p{L}/u.test(following)&&!/^\s*[A-ZÁÉÍÓÖŐÚÜŰ]/u.test(after))||
          /^(születésnap|szülinap|évfordul|házassági|ballagás)/.test(following)||
          /^(boldog|a|az)$/.test(previous))return ordinal(n);
      return base+'.';
    }
    if(!tail&&/^(születésnap|szülinap|évforduló)/u.test(following))return ordinal(n);
    if(suffix){
      if(/^(?:dik|adik|edik|odik|ödik|ik)$/.test(suffix))return ordinal(n);
      if(/^(?:szor|szer|ször)/.test(suffix))return base.replace(/kettő$/,'két')+suffix;
      if(['at','et','ot','öt','as','es','os','ös','an','en'].includes(suffix)){
        if(base.endsWith('kettő'))return base.slice(0,-5)+(suffix==='en'?'ketten':suffix==='es'?'kettes':'kettőt');
        const stem=base.replace(/három$/,'hárm').replace(/hét$/,'het').replace(/húsz$/,'husz');
        return stem+suffix;
      }
      return base+tail.slice(1);
    }
    if(raw.length>1&&raw.startsWith('0'))return digitWords(raw);
    return base+tail;
  });
}
export function normalizeLyrics(text){
  return text.normalize('NFC').replace(/\[[^\]\r\n]*\]|[^\[\r\n]+/gu,part=>
    part.startsWith('[')||!/\d/.test(part)?part:sung(part));
}
