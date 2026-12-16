import test from 'node:test';
import assert from 'node:assert/strict';
import {musicBody,songInput,writeLyrics} from '../studioApi.js';
import {normalizeInstant} from '../instantApi.js';
import {validDuet} from '../studioVoices.js';
import fs from 'node:fs';
const song={buyer:'Minta Éva',address:'Budapest Minta utca 1',email:'p@example.org',title:'Fény',styles:'pop',brief:'Ketten a parton',lyrics:'Együtt',approved:true,consent:true};
for(const [vocal,pattern,gender] of [['male',/male lead vocal/,'m'],['female',/female lead vocal/,'f'],['child',/child singing/],['robot',/vocoder/],['choir',/mixed choir/],['gospel choir',/gospel choir/],['duet',/female and male duet/],['instrumental',/pop/]]){
 test('studio and checkout: '+vocal,()=>{
  for(const normalize of [songInput,normalizeInstant]){
   const input=normalize({...song,vocal,styles:'a'.repeat(500)});
   const body=musicBody(input,'');
   if(vocal!=='instrumental')assert.match(body.style,pattern);
   assert.ok(body.style.length<=1000);
   assert.equal(body.vocalGender,gender);
   assert.equal(body.instrumental,vocal==='instrumental');
   assert.equal(body.lyrics,vocal==='instrumental'?undefined:'Együtt');
  }
 });
}
test('duet role tags reach the generator, swapped roles fail',async()=>{
 const raw=['[Verse 1A | Female Solo | Warm Emotional Alto]','[Verse 1B | Male Solo | Warm Soulful Baritone]','[Chorus A+B | Both Vocals | Rich Soulful Two-Part Harmony]'].map(t=>t+'\n'+'Fényben járunk.\n'.repeat(44)).join('\n').trim();
 assert.ok(validDuet(raw));
 assert.ok(!validDuet(raw.replace('Male Solo','Female Solo')));
 const lyrics=await writeLyrics({...song,vocal:'duet'},{},async(url,o)=>{
  const prompt=JSON.parse(o.body).messages[0].content;
  for(const tag of raw.split('\n').filter(l=>l.startsWith('[')))assert.ok(prompt.includes(tag));
  return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]});
 },1);
 assert.equal(musicBody(normalizeInstant({...song,vocal:'duet',lyrics}),'').lyrics,raw);
});
for(const p of ['studio','instant'])test(p+' hand edited lyrics and part controls',()=>{
 const source=fs.readFileSync(new URL('../'+p+'.html',import.meta.url),'utf8');
 const area={value:'Eső\nFény\nNap',selectionStart:0,setRangeText(t,start,end){this.value=this.value.slice(0,start)+t+this.value.slice(end)},focus(){},dispatchEvent(){}};
 const mark=new Function('$',source.slice(source.indexOf('function insertPart'),source.indexOf('for(const role of'))+';return insertPart')(()=>area);
 for(const [role,line] of [['A','Eső'],['B','Fény'],['AB','Nap']]){area.selectionStart=area.value.indexOf(line);mark(role)}
 assert.ok(validDuet(area.value));assert.equal(area.value.replace(/^\[.*\]\n/gm,''),'Eső\nFény\nNap');
});

test('duet headings alone cannot start a paid or private song',()=>{for(const normalize of [songInput,normalizeInstant])assert.throws(()=>normalize({...song,vocal:'duet',lyrics:'[Chorus A+B | Both Vocals | Harmony]'}))});
