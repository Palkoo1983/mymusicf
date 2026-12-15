// Shared by the order form and the server. Heuristic targets, not post-production cuts.
export function planSong({lyrics='',styles='',vocal}){
  if(vocal==='instrumental')return {seconds:210,crowded:false,solos:0};
  let solos=0,breaks=0,outro=false;
  const text=lyrics.normalize('NFC').replace(/\[([^\]\n]*)\]/gu,(_,label)=>{
    const tag=label.toLowerCase().trim();
    // Vocal role labels such as [Verse 1A | Female Solo] are not instrumental sections.
    const lead=tag.split('|')[0].trim();
    const solo=/\bsolo\b|szóló/u.test(tag)&&
      (!/\b(?:male|female|vocals?|singer|voice)\b|ének/u.test(tag)||/\b(?:guitar|piano|sax|violin|instrumental)\b|gitár|zongora/u.test(tag));
    if(solo)solos++;
    else if(/^(?:instrumental\b|interlude\b|break\b|dance break\b|hangszeres|közjáték)/u.test(lead))breaks++;
    if(/^(?:outro\b|ending\b|lezárás|levezetés)/u.test(lead))outro=true;
    return ' ';
  }).trim();
  const lines=text.split(/\r?\n/).filter(s=>/[\p{L}\d]/u.test(s)).length;
  const words=text.match(/[\p{L}\d]+/gu)?.length||0;
  const vowels=text.match(/[aáeéiíoóöőuúüű]/giu)?.length||0;
  const letters=text.match(/[\p{L}\d]/gu)?.length||0;
  // Approximate vocal load from Hungarian vowels, words, line breaks and unspaced text.
  const vocalTime=Math.max(vowels*.225,words*.48,letters*.095,lines*2.5);
  const pace=/ballad|slow|lassú/i.test(styles)?1.12:/hip[ -]?hop|\brap\b/i.test(styles) ? 0.91 : 1;
  const extra=solos*26+breaks*16+(outro?7:0);
  const target=Math.max(210,30+pace*vocalTime)+extra;
  return {seconds:Math.min(360,Math.ceil(target/5)*5),crowded:target>360,solos};
}
