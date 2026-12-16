import fs from 'node:fs';
import path from 'node:path';
import {save,dataRoot} from './orders.js';
export const studioPrice=3500;
import { randomBytes, randomInt } from 'node:crypto';
import { computeOrderTotal } from './paymentSecurity.js';

export const sectors = Object.freeze([20,5,5,5,10,5,5,5,10,5,5,5]);
const ttl = 30 * 60_000;
const draws = new Map();
// Restore unspent results on the single persistent Render disk after a deploy.
const dir=process.env.RENDER==='true'?path.join(dataRoot(),'wheel'):null;
if(dir){
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  for(const key of fs.readdirSync(dir)){
    if(!/^[a-f0-9]{64}$/.test(key))continue;
    const d=JSON.parse(fs.readFileSync(path.join(dir,key),'utf8'));
    if(d.expires>Date.now()&&sectors[d.index]===d.percent)draws.set(key,d);
    else revoke(key);
  }
}
const sweep = setInterval(() => {
  for (const [id, draw] of draws) if (draw.expires <= Date.now()) revoke(id);
}, 60_000);
sweep.unref();

export function spin() {
  const token = randomBytes(32).toString('hex');
  const index = randomInt(sectors.length);
  const draw = { index, percent: sectors[index], expires: Date.now()+ttl, busy: false };
  if(dir)save(path.join(dir,token),draw);
  draws.set(token, draw);
  return { token, index, percent: draw.percent, ttl };
}
export function revoke(token) {
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return;
  if(dir)fs.rmSync(path.join(dir,token),{force:true});
  draws.delete(token);
}

export function checkoutAmount(order, percent = 0) {
  if (percent !== 0 && !sectors.includes(percent)) throw new Error('Invalid discount');
  return Math.round((order.package==='instant'?studioPrice:computeOrderTotal(order)) * (100 - percent) / 100);
}

// Lock before the first await. Only the server record supplies the percentage.
export function reserve(order) {
  const token = order.wheelToken;
  delete order.wheelToken;
  delete order.__wheel;
  const draw = draws.get(token);
  if (token !== undefined && (!draw || draw.busy || draw.expires <= Date.now())) return null;
  const percent = draw?.percent ?? 0;
  const total = checkoutAmount(order, percent);
  if (draw && order.quotedTotal !== total) return null;
  delete order.quotedTotal;
  if (draw) draw.busy = true;
  return { total, percent, commit() { if (draw) revoke(token); },
    release() { if (draw) draw.busy = false; } };
}

export function registerWheel(app, limit, ip) {
  app.post('/api/wheel/spin', (req,res) => {
    res.set('Cache-Control','no-store');
    if (!req.is('application/json')) return res.sendStatus(415);
    if (draws.size >= 10000 || !limit('wheel:'+ip(req), 600000, 6)) return res.sendStatus(429);
    res.json(spin());
  });
  app.post('/api/wheel/leave', (req,res) => {
    revoke(req.body?.token);
    res.sendStatus(204);
  });
}
