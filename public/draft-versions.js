// Generated lyrics only. Keep the two slots independent across tabs.
// The session secret is separate from the server's HttpOnly quota cookie.
window.draftVersions = function(scope){
  const prefix='enz-lyrics-'+scope+'-';
  const name='__Host-EnzText'+scope;
  const encode=bytes=>btoa(String.fromCharCode(...bytes));
  const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  const utf8=new TextEncoder();
  const slot=i=>prefix+i;
  function secret(){
    const get=()=>document.cookie.split('; ').find(x=>x.startsWith(name+'='))?.slice(name.length+1);
    if(!get())document.cookie=name+'='+encode(crypto.getRandomValues(new Uint8Array(32)))+'; Secure; SameSite=Strict; Path=/';
    const value=get();
    if(!value)throw Error('cookies unavailable');
    return value;
  }
  async function key(draft){
    const material=await crypto.subtle.digest('SHA-256',utf8.encode(secret()+':'+draft));
    return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt']);
  }
  function clear(){
    try{for(const i of [0,1])localStorage.removeItem(slot(i));}catch{}
  }
  async function save(draft,i,text){
    try{
      const k=await key(draft);
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(slot(i))},k,utf8.encode(text));
      localStorage.setItem(slot(i),JSON.stringify({iv:encode(iv),data:encode(new Uint8Array(data)),end:Date.now()+14*86400000}));
    }catch{} // sessionStorage in the editor is still available
  }
  async function read(draft,used){
    const result=[];
    for(const i of [0,1]){
      try{
        const raw=localStorage.getItem(slot(i));
        if(!raw)continue;
        const row=JSON.parse(raw);
        if(Date.now()>=row.end){localStorage.removeItem(slot(i));continue;}
        if(i>=used)continue;
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(row.iv),additionalData:utf8.encode(slot(i))},await key(draft),decode(row.data));
        result[i]=new TextDecoder().decode(plain);
      }catch{} // A different session or draft must never load this slot.
    }
    return result;
  }
  return {save,read,clear,prefix};
};
