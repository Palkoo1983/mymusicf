import {voiceSpec} from './studioVoices.js';
import {normalizeLyrics} from './public/hungarianLyrics.js';
import {suno,streamAudio} from './studioApi.js';
export {writeLyrics,musicBody} from './studioApi.js';
export function provider(env,request=fetch){
  const api=suno(env,request);
  return {start:api.start,available:url=>streamAudio(url,null),async status(task){
    const result=await api.poll(task);
    if(result.empty)return [];
    if(result.state==='failed'){
      if(!['CREATE_TASK_FAILED','GENERATE_AUDIO_FAILED'].includes(result.reason))return 'review';
      return result.tracks.length?result.tracks.map(t=>t.url):false;
    }
    return result.state==='ready'?result.tracks.map(t=>t.url):null;
  }};
}
function field(value,max){
  if(typeof value!=='string'||!value.trim()||value.length>max) throw Error('field');
  return value.trim();
}
export function normalizeInstant(input){
  voiceSpec(input.vocal);
  if(input.vocal!=='instrumental'&&!String(input.lyrics||'').replace(/\[[^\]\n]*\]/g,'').trim())throw Error('field');
  if(
     input.consent!==true || input.approved!==true ||
     !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.email)) throw Error('order');
  return {
    package:'instant', ui_language:input.ui_language==='en'?'en':'hu',
    ...(input.wheelToken!==undefined?{wheelToken:input.wheelToken}:{}),...(input.quotedTotal!==undefined?{quotedTotal:input.quotedTotal}:{}),buyer:field(input.buyer,100), address:field(input.address,180), email:field(input.email,254), title:field(input.title,80),
    styles:field(input.styles,500),vocal:input.vocal,consent:true,approved:true,
    lyrics:input.vocal==='instrumental'?'':input.ui_language==='en'?field(input.lyrics,5000):field(normalizeLyrics(field(input.lyrics,5000)),5000)
  };
}
