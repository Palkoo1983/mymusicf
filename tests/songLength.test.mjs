import test from 'node:test';
import assert from 'node:assert/strict';
import {planSong} from '../public/songLength.js';
import {musicBody,suno} from '../studioApi.js';
import {provider} from '../instantApi.js';

const song={vocal:'female',styles:'modern radio pop',title:'Késő este'};
const line='Még egy percet kérek, maradj itt velem.\n';
const seconds=(lyrics,styles=song.styles)=>planSong({...song,lyrics,styles}).seconds;
test('short, medium, long, capped, instrumental and style-sensitive targets',()=>{
  assert.equal(seconds(line.repeat(15)),210);
  const mid=seconds(line.repeat(60));
  assert.ok(mid>=210&&mid<=240);
  assert.ok(seconds(line.repeat(80))>mid);
  assert.ok(seconds(line.repeat(80),'piano ballad')>seconds(line.repeat(80),'hip hop'));
  assert.equal(seconds(line.repeat(125)),360);
  assert.equal(planSong({...song,lyrics:line.repeat(125)}).crowded,true);
  assert.equal(planSong({vocal:'instrumental',lyrics:line.repeat(125)}).seconds,210);
});
test('instrumental breaks and solos get time, vocal roles and labels are not sung',()=>{
  const text=line.repeat(60);
  assert.equal(seconds(text+'[Verse 1A | Female Solo | Soft Voice]'),seconds(text));
  assert.equal(seconds(text+'[Chorus]\n'.repeat(60)),seconds(text));
  assert.ok(seconds(text+'[Guitar Solo]')>=seconds(text)+25);
  assert.ok(seconds(text+'[Gitárszóló]')>seconds(text));
  assert.ok(seconds(text+'[Instrumental Break]\n[Outro]')>seconds(text));
  assert.equal(seconds(text.normalize('NFD')),seconds(text));
});
test('same request for private and paid orders preserves lyrics, leaves space for the ending and uses only one call per order',async()=>{
  const input={...song,lyrics:line.repeat(85)+'[Outro | Guitar Solo]',duration:210};
  const calls=[];
  const request=async(_,options)=>{calls.push(JSON.parse(options.body));return Response.json({code:200,data:{taskId:'test'}})};
  const env={SUNO_API_KEY:'fake'};
  await suno(env,request).start(input);
  await provider(env,request).start(input);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].duration,planSong(input).seconds);
  assert.ok(calls[0].duration>300&&calls[0].duration<=360);
  assert.equal(calls[0].lyrics,input.lyrics);
  assert.match(calls[0].style,/solo resolve fully/);
  assert.ok(musicBody({...input,styles:'x'.repeat(500)},'').style.length<=1000);
});
