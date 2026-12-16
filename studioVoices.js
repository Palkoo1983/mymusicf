// A and B have stable identities throughout the song, including in the shared refrain.
const voices={
  female:{gender:'f',style:'female lead vocal'},
  male:{gender:'m',style:'male lead vocal'},
  instrumental:{style:''},
  child:{style:'clear natural child singing voice, youthful child solo lead, age-appropriate delivery',direction:'Gyerekhangra írj egyszerű, természetes, életkornak megfelelő, könnyen énekelhető rövid sorokkal.'},
  robot:{style:'robotic lead vocals, articulate synthesized singing with melodic vocoder processing',direction:'Gépi énekre írj jól tagolt, ritmikusan ismételhető sorokat, érthető szavakkal.'},
  choir:{style:'mixed choir as lead throughout, ensemble singing in layered vocal harmonies, no solo lead',direction:'Vegyes kórus énekli a teljes dalt. Írj jól együtt énekelhető, többszólamú előadásra alkalmas sorokat.'},
  'gospel choir':{style:'expressive gospel choir, soulful call and response, uplifting stacked gospel harmonies',direction:'Gospelkórus énekel. A refrénben rövid hívó és felelő sorok váltakozzanak, erős közös lezárással.'},
  duet:{style:'female and male duet, A = distinct female voice, B = distinct male voice, alternating solo verses, A+B = both sing together in two-part harmony on choruses'}
};
export function voiceSpec(key){
  if(typeof key!=='string'||!Object.hasOwn(voices,key))throw Error('field');
  return voices[key];
}

export const duetPrompt=`Női–férfi duettet írj. A mindig a nő, B mindig a férfi, A+B közös kétszólamú ének. A két szereplő feleljen egymásnak a történethez illő nézőpontból. A közös refrén mindkettejük szájából hiteles legyen. A szakaszcímeket a következő sorrendben és pontosan ezzel a jelöléssel írd, mindegyiket külön sorba. Minden jelölés után írd ki az énekelt magyar sorokat. Ne írj a sorok elé neveket vagy szerepjelzést.
[Verse 1A | Female Solo | Warm Emotional Alto]
[Verse 1B | Male Solo | Warm Soulful Baritone]
[Pre-Chorus A | Female Solo | Intimate Emotional Build]
[Chorus A+B | Both Vocals | Rich Soulful Two-Part Harmony]
[Verse 2A | Female Solo | Expressive Alto]
[Verse 2B | Male Solo | Expressive Baritone]
[Pre-Chorus B | Male Solo | Emotional Build]
[Chorus A+B | Both Vocals | Rich Soulful Two-Part Harmony]
[Bridge A+B | Both Vocals | Rising Harmony]
[Final Chorus A+B | Both Vocals | Full Emotional Duet]
[Outro A+B | Both Vocals | Delicate Close Harmony]`;

export function validDuet(text){
  const found=new Set();
  for(const heading of text.matchAll(/^\s*\[([^\]\n]+)\][ \t]*$/gm)){
    const [section,role,tone]=heading[1].split('|').map(v=>v.trim());
    if(/^(Intro|End|Instrumental|Interlude|Solo)\b/i.test(section))continue;
    const part=section.match(/(A\+B|A|B)$/)?.[1];
    if(!part||!tone||({A:'Female Solo',B:'Male Solo','A+B':'Both Vocals'})[part]!==role)return false;
    if(/^(Final )?Chorus\b/i.test(section)&&part!=='A+B')return false;
    if(/^Verse\b/i.test(section)&&part!=='A+B')found.add(part);
    if(/^(Final )?Chorus\b/i.test(section))found.add('A+B');
  }
  return found.size===3;
}
