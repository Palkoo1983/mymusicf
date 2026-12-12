import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildKnowledge, createChatHandler, wheelAnswer } from '../novaChat.js';

const ask = (q,previous='') => wheelAnswer([{role:'user',content:previous},
  {role:'assistant',content:'A kerék nem változtat az áron.'},{role:'user',content:q}]);

test('both terms and the startup knowledge contain the wheel rules',()=>{
  const text=readFileSync(new URL('../public/aszf.html',import.meta.url),'utf8');
  assert.match(text,/id="discount-wheel"/);
  assert.match(text,/id="szerencsekerek"/);
  assert.match(buildKnowledge(),/5\.1\. Szerencsekerék/);
  assert.match(buildKnowledge(),/20% off MP3 6000\/8400\/11200/);
});
test('NovaBot answers the reported question using the real chat handler',async()=>{
  const handler=createChatHandler({env:{OPENAI_API_KEY:'fake'},knowledge:buildKnowledge(),
    fetchImpl:async()=>{throw Error('should answer locally')}});
  let result;
  await handler({headers:{origin:'https://www.enzenem.hu'},body:{consent:true,
    message:'A szerencsekerék nyereményjáték? Befolyásolja a dalok árát?'}},
    {setHeader(){},json:r=>{result=r}});
  assert.equal(result.ok,true);
  for (const word of ['csökkenti','Viva','független','9 × 5%','2 × 10%','1 × 20%']) assert.ok(result.answer.includes(word));
});
test('discounted prices including expedited delivery and follow-up questions',()=>{
  assert.match(ask('20%-ot pörgettem'),/MP3 6 000 Ft, MP4 12 000 Ft, WAV 20 000 Ft/);
  assert.match(ask('És 24 órával?', '20%-ot pörgettem'),/MP3 8 400 Ft/);
  assert.match(ask('5%-ot pörgettem'),/7 125 Ft/);
  assert.match(ask('10% kedvezmény, 6 órás'),/12 600 Ft/);
  assert.match(ask('I won 20% on the wheel, 24 hours'),/8 400 HUF/);
  assert.match(ask('Meddig érvényes?', 'Mi a szerencsekerék?'),/30 perc/);
  assert.match(ask('Szerencsekerek videoklipre is?'),/videoklipre nem/);
  assert.match(ask('Újra pörgethetek?'),/korábbi eredményt/);
  assert.equal(ask('Mikor sorsoltok a karácsonyi nyereményjátékban?'),null);
  assert.equal(ask('Hogyan rendeljek szülinapi dalt?'),null);
});
