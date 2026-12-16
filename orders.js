import fs from 'node:fs';
import path from 'node:path';

export function dataRoot(env=process.env) {
  return path.resolve(env.RENDER==='true' ? '/var/data' : env.ORDER_DATA_DIR || 'data');
}

// One Render process on one persistent disk. Rename only after a complete flush.
export function save(file, value) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const tmp=file+'.tmp';
  const fd=fs.openSync(tmp,'w',0o600);
  try {
    fs.writeFileSync(fd,JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp,file);
}

export function records(root,folder='instant') {
  const dir=path.join(root,folder);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const valid=id=>/^\d{16}$/.test(id);
  function file(id){
    if(!valid(id)) throw Error('order');
    return path.join(dir,id+'.json');
  }
  return {
    list:()=>fs.readdirSync(dir).filter(n=>/^\d{16}\.json$/.test(n)).map(n=>n.slice(0,-5)),
    read(id){
      if(!valid(id)) return null;
      try { return JSON.parse(fs.readFileSync(file(id),'utf8')); }
      catch(e){ if(e.code==='ENOENT') return null; throw e; }
    },
    put(row){ save(file(row.id),row); return row; },
    remove(id){fs.unlinkSync(file(id));}
  };
}

