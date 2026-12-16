(() => {
  const key='enz-spin-v1';
  let draw, timer, expired=false;
  function read(){
    try {
      const d=JSON.parse(localStorage.getItem(key));
      if(d&&/^[a-f0-9]{64}$/.test(d.token)&&[5,10,20].includes(d.percent)&&Number.isFinite(d.until)&&d.until>Date.now())return d;
      if(d)localStorage.removeItem(key);
      return null;
    } catch {return draw;}
  }
  function update(d){
    clearTimeout(timer);
    expired=!!draw&&!d;
    draw=d;
    if(d)timer=setTimeout(()=>state.forget(d.token),Math.max(0,d.until-Date.now()));
    window.dispatchEvent(new Event('wheel-change'));
  }
  function restore(){
    const d=read();
    if(draw?.token!==d?.token)update(d);
  }
  const state=window.EnzWheel={
    spinning:false,
    get current(){return draw;},
    get percent(){return draw?.percent||0;},
    get expired(){return expired;},
    quote(n){return Math.round(n*(100-this.percent)/100);},
    save(d){try{localStorage.setItem(key,JSON.stringify(d));}catch{} update(d);},
    forget(token=draw?.token){
      if(!token||draw?.token!==token)return;
      const latest=read();
      if(latest&&latest.token!==token)return update(latest);
      try{localStorage.removeItem(key);}catch{}
      update(null);
    },
    attach(data,total){
      const token=draw?.token;
      restore();
      if(this.spinning||token!==draw?.token)return false;
      if(draw&&draw.until<=Date.now()){this.forget();return false;}
      if(draw)Object.assign(data,{wheelToken:draw.token,quotedTotal:this.quote(total)});
      return true;
    }
  };
  window.addEventListener('storage',e=>{if(!e.key||e.key===key)restore();});
  window.addEventListener('pageshow',restore);
  window.addEventListener('focus',restore);
  restore();
})();