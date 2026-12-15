import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {normalizeLyrics as say} from '../public/hungarianLyrics.js';
import {normalizeInstant} from '../instantApi.js';
import {songInput,musicBody,writeLyrics} from '../studioApi.js';
import {planSong} from '../public/songLength.js';

const input='[Verse 1A | Female Solo]\nBoldog 18. születésnapot!\nMa 32 éves lettél.\n[Chorus A+B | 2 voices]';
const output='[Verse 1A | Female Solo]\nBoldog tizennyolcadik születésnapot!\nMa harminckettő éves lettél.\n[Chorus A+B | 2 voices]';
const order={approved:true,consent:true,title:'18. születésnap',buyer:'Minta',address:'Minta utca 18.',email:'a@example.org',vocal:'female',styles:'pop',lyrics:input};
test('numbers in sung lines, but never in arrangement cues',()=>{
 assert.equal(say(input),output);
 assert.equal(say(output),output);
 assert.equal(say('Az 1. és a 2. dal, a 21. évforduló, a 80. szülinap'), 'Az első és a második dal, a huszonegyedik évforduló, a nyolcvanadik szülinap');
 assert.equal(say('Ma lettem 32.'),'Ma lettem harminckettő.');
 assert.equal(say('32. születésnap'),'harminckettedik születésnap');
 assert.equal(say('3-an a 7-es buszon 2-szer'),'hárman a hetes buszon kétszer');
 assert.equal(say('1994-ben, 2026. december 15-én, 18:30-kor'),'ezerkilencszázkilencvennégyben, kétezer-huszonhat december tizenötödikén, tizennyolc óra harminc perckor');
});
test('both order routes, PDF source, duration and final request use the same normalized words',()=>{
 for(const data of [songInput(order),normalizeInstant(order)]){
  assert.equal(data.lyrics,output);
  assert.equal(data.title,order.title);
  assert.equal(musicBody(data,'').lyrics,output);
 }
 assert.equal(normalizeInstant(order).address,order.address);
 const long={...order,lyrics:'32 éves lettél, 18 éve ismerlek.\n'.repeat(65)};
 assert.equal(musicBody(long,'').duration,planSong(songInput(long)).seconds);
 assert.throws(()=>songInput({...order,lyrics:'18. születésnap '.repeat(200)}));
 assert.throws(()=>normalizeInstant({...order,lyrics:'18. születésnap '.repeat(200)}));
 assert.equal(songInput({...order,vocal:'instrumental'}).lyrics,'');
});
test('assisted lyric fallback normalizes model output without another request',async()=>{
 let count=0;
 const lyric=await writeLyrics({...order,brief:'32 éves lettél'}, {},async(_,options)=>{
  count++;
  assert.match(JSON.parse(options.body).messages[0].content,/harminckettő éves/);
  return Response.json({choices:[{finish_reason:'stop',message:{content:input+'\n'+'ő'.repeat(2120)}}]});
 });
 assert.equal(lyric,output+'\n'+'ő'.repeat(2120));assert.equal(count,1);
});
for(const name of ['studio','instant'])test(name+' editor shows converted paste before approval and converts typed text on blur',()=>{
 const script=fs.readFileSync(new URL('../'+name+'.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0];
 const nodes={},context={document:{getElementById:id=>nodes[id]??={value:'',setSelectionRange(){},setCustomValidity(v){this.error=v}}},window:{planSong,normalizeLyrics:say,addEventListener(){}}};
 vm.runInNewContext(script,context);
 vm.runInContext("step=5;choices=[1,1,1,1,0];$('approved').checked=true",context);
 nodes.lyrics.value=input;nodes.lyrics.selectionStart=input.length;
 nodes.lyrics.oninput({inputType:'insertFromPaste'});
 assert.equal(nodes.lyrics.value,output);
 assert.equal(nodes.approved.checked,false);
 nodes.lyrics.value='Ma 32 éves vagy';nodes.lyrics.onblur();
 assert.equal(nodes.lyrics.value,'Ma harminckettő éves vagy');
 nodes.lyrics.value='18. születésnap '.repeat(200);nodes.lyrics.onblur();
 assert.match(nodes.lyrics.error,/5000/);
});
