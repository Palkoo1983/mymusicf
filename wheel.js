import { randomBytes, randomInt } from 'node:crypto';
import { computeOrderTotal } from './paymentSecurity.js';

export const sectors = Object.freeze([20,5,5,5,10,5,5,5,10,5,5,5]);
const ttl = 30 * 60_000;
const draws = new Map();
const sweep = setInterval(() => {
  for (const [id, draw] of draws) if (draw.expires <= Date.now()) draws.delete(id);
}, 60_000);
sweep.unref();

export function spin() {
  const token = randomBytes(32).toString('hex');
  const index = randomInt(sectors.length);
  const draw = { index, percent: sectors[index], expires: Date.now()+ttl, busy: false };
  draws.set(token, draw);
  return { token, index, percent: draw.percent, ttl };
}
export function revoke(token) { draws.delete(token); }

export function checkoutAmount(order, percent = 0) {
  if (percent !== 0 && !sectors.includes(percent)) throw new Error('Invalid discount');
  return Math.round(computeOrderTotal(order) * (100 - percent) / 100);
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
