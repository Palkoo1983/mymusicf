const subjects={
  attention:'Fizetett rendelés · Ellenőrzés szükséges',
  retryable:'A dalod díjmentesen újraindítható',
  owner:'Fizetett rendelés · Kézi számlázás szükséges',
  confirmed:'Sikeres fizetés és rendelés',
  ready:'Elkészült a dalod!',
  review:'A dalod elkészítése több időt igényel'
};

export function delivery({send,escape}){
  return async function notify(row,kind){
    if(!/^\d{16}$/.test(row.id)||!row.transactionId||row.state==='waiting'||!row.paidAt)throw Error('unpaid');
    if(!Object.hasOwn(subjects,kind))throw Error('unknown notice');
    const owner=kind==='owner'||kind==='attention';
    const subject=subjects[kind];
    const song=row.song;
    const local=ms=>new Date(ms).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'});
    let html='<h2>'+subject+'</h2><p>'+escape(song.title)+'</p><p>EnZenem Stúdió · 2 dalváltozat MP3 formátumban</p>'+
      '<p>Rendelésszám: '+row.id+'<br>Fizetve: '+row.amount+' Ft<br>Fizetés ellenőrizve (Budapest): '+local(row.paidAt)+'</p>';
    if(owner){
      html+='<p>Számlázási név: '+escape(song.buyer)+'<br>Számlázási cím: '+escape(song.address)+'<br>E-mail: '+escape(song.email)+'</p>';
      html+=kind==='attention'
        ?'<p>A rendelés elakadt. Ellenőrizd a teljesítést és a számlázás állapotát. A vásárló már fizetett.</p>'
        :'<p>Bankkártyás fizetés. A Stúdió nem állított ki számlát. Intézd a számlázást most a NAV Online Számlázóban. A dalokat a Stúdió automatikusan átadja.</p>';
    }else{
      const url='https://www.enzenem.hu/azonnali#'+row.id+'.'+encodeURIComponent(row.token);
      html+=kind==='confirmed'?'<p>Köszönjük a rendelésedet! A fizetésed sikeres. A dalod elkészültéről külön értesítünk. A számládat külön e-mailben küldjük.</p>':
        kind==='ready'?'<p>Mindkét változatot meghallgathatod és letöltheted a daloldaladon. A letöltési határidő magyar idő szerint: '+local((row.downloadStart||row.paidAt)+14*86400000)+'</p>':
        kind==='retryable'?'<p>A rendelésed még nem teljes. A saját daloldaladon újabb fizetés nélkül próbálkozhatsz. Ha a hiba ismétlődik, írj az info@enzenem.hu címre.</p>':
        '<p>Utánanézünk a rendelésednek. Nem kell újra fizetned.</p>';
      html+='<p><a href="'+url+'">Saját daloldalam megnyitása</a></p><p>Ezt a személyes linket ne oszd meg másokkal.</p>';
    }
    const sent=await send({to:owner?'info@enzenem.hu':song.email,subject:'EnZenem Stúdió – '+subject+' · '+row.id,html});
    if(!sent||sent.simulated||sent.skipped)throw Error('mail');
  };
}
