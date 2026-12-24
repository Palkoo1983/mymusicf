import fs from 'node:fs';
import path from 'node:path';
import {save,dataRoot} from './orders.js';
export const studioListPrice=7000;
export const legacyStudioPrice=3500;
export const priceVersion='2026-12-24';
export const legacyPriceVersion='legacy';
import { randomBytes, randomInt } from 'node:crypto';
import { computeOrderTotal, PACKAGE_PRICES, LEGACY_PACKAGE_PRICES, SALE_RATE } from './paymentSecurity.js';
export const studioPrice=Math.round(studioListPrice*(100-SALE_RATE)/100);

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

export function checkoutAmount(order, percent = 0, version = priceVersion) {
  if (percent !== 0 && !sectors.includes(percent)) throw new Error('Invalid discount');
  if (version !== priceVersion && version !== legacyPriceVersion) throw Error('Invalid price version');
  const legacy=version===legacyPriceVersion;
  const amount=order.package==='instant' ? (legacy?legacyStudioPrice:studioPrice)
    : computeOrderTotal(order,legacy?LEGACY_PACKAGE_PRICES:PACKAGE_PRICES);
  return Math.round(amount * (100 - percent) / 100);
}

// Only use with server-stored orders; records before the rollout have no version.
export function storedCheckoutAmount(order, percent, version) {
  return checkoutAmount(order,percent,version??legacyPriceVersion);
}

// Every new checkout must confirm the currently displayed, server-calculated total.
export function quoteError(order) {
  const hasToken=order.wheelToken!==undefined;
  const draw=hasToken?draws.get(order.wheelToken):undefined;
  if(hasToken&&(!draw||draw.busy||draw.expires<=Date.now()))return 'DRAW_INVALID';
  if(!Number.isSafeInteger(order.quotedTotal)||order.quotedTotal!==checkoutAmount(order,draw?.percent??0))return 'PRICE_CHANGED';
  return null;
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
  if ((draw || order.quotedTotal !== undefined) && order.quotedTotal !== total) return null;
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
