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

