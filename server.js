import {registerInstant,checkout} from './instant.js';
import {normalizeInstant} from './instantApi.js';
import {delivery} from './instantDelivery.js';
import { registerStudio } from './studioApi.js';
import { registerClipRoutes } from './clipQuotes.js';
import { registerNovaChat } from './novaChat.js';
import { registerWheel, reserve, checkoutAmount } from './wheel.js';
import express from 'express';
import cors from 'cors';
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';
import {manualOrderEmails} from './manualOrderEmails.js';
import { safeAppendOrderRow } from './sheetsLogger.js';
import fs from 'fs';
import crypto from 'crypto';
import {
  normalizeOrderForPayment, invoiceBuyer,
  responseJsonPreservingOrderCode,
  validateVivaTransaction
} from './paymentSecurity.js';


// === DUPLA RENDELÉSFELDOLGOZÁS / DUPLA FIZETÉS ELLENI VÉDELEM ===
// (Nem globál bool: orderCode/transactionId alapján deduplikálunk rövid TTL-lel.)
const processedPayments = new Map(); // key -> ts
const PAYMENT_TTL_MS = 6 * 60 * 60 * 1000; // 6 óra

// === RENDELÉS ADATOK BIZTONSÁGOS TÁROLÁSA (global.lastOrderData kiváltása) ===
// Viva orderCode alapján tároljuk a rendelés payloadot rövid TTL-lel,
// hogy párhuzamos fizetéseknél se csússzanak össze az adatok.
const pendingOrders = new Map(); // orderCode -> { ts, order }
const ORDER_TTL_MS = 6 * 60 * 60 * 1000; // 6 óra
const PENDING_ORDERS_FILE = './data/pending-orders.json';

function ensureDataDir() {
  const dir = './data';
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function persistPendingOrders() {
  try {
    ensureDataDir();
    // csak a szükséges minimális adatot mentjük
    const out = {};
    for (const [oc, rec] of pendingOrders) {
      if (oc && rec && rec.ts && rec.order) out[oc] = rec;
    }
    fs.writeFileSync(PENDING_ORDERS_FILE, JSON.stringify(out, null, 2), 'utf8');
  } catch (e) {
    console.warn('[PENDING_ORDERS] persist failed:', e?.message || e);
  }
}

function restorePendingOrders() {
  try {
    ensureDataDir();
    if (!fs.existsSync(PENDING_ORDERS_FILE)) return;
    const raw = fs.readFileSync(PENDING_ORDERS_FILE, 'utf8');
    const json = JSON.parse(raw || '{}');
    if (!json || typeof json !== 'object') return;
    const now = Date.now();
    for (const [oc, rec] of Object.entries(json)) {
      if (!oc || !rec || !rec.ts || !rec.order) continue;
      if ((now - rec.ts) > ORDER_TTL_MS) continue;
      pendingOrders.set(String(oc), rec);
    }
  } catch (e) {
    console.warn('[PENDING_ORDERS] restore failed:', e?.message || e);
  }
}

// Induláskor visszatöltjük a még élő (TTL-en belüli) pending order rekordokat.
restorePendingOrders();

function cleanupPendingOrders(now) {
  for (const [oc, rec] of pendingOrders) {
    if (!rec || !rec.ts || (now - rec.ts) > ORDER_TTL_MS) pendingOrders.delete(oc);
  }
}

function storePendingOrder(orderCode, order) {
  const oc = (orderCode || '').toString().trim();
  if (!oc) return;
  cleanupPendingOrders(Date.now());
  pendingOrders.set(oc, { ts: Date.now(), order: order || {} });
  persistPendingOrders();
}

function loadPendingOrder(orderCode) {
  const oc = (orderCode || '').toString().trim();
  if (!oc) return null;
  cleanupPendingOrders(Date.now());
  const rec = pendingOrders.get(oc);
  return rec && rec.order ? rec.order : null;
}

function deletePendingOrder(orderCode) {
  const oc = (orderCode || '').toString().trim();
  if (!oc) return;
  pendingOrders.delete(oc);
  persistPendingOrders();
}

// === INTERNAL CLIENT REF (enz_ref) ===
// We add our own reference to success/fail URLs so the redirect ALWAYS contains a key,
// even if Viva does not append orderCode/transactionId.
function makeEnzRef() {
  return 'enz_' + Date.now().toString(36) + '_' + crypto.randomBytes(16).toString('hex');
}

function extractEnzRef(req) {
  const q = (req && req.query) ? req.query : {};
  const v = q.enz_ref || q.enzRef || q.enzref || q.enzenem_ref || q.enzenemRef || q.ref || q.reference;
  return (v !== undefined && v !== null) ? String(v).trim() : '';
}

function paymentKey(orderCode, transactionId) {
  const oc = (orderCode || '').toString().trim();
  const tx = (transactionId || '').toString().trim();
  if (oc && tx) return `oc:${oc}|tx:${tx}`;
  if (tx) return `tx:${tx}`;
  if (oc) return `oc:${oc}`;
  return '';
}


// --- Extract Viva redirect params robustly ---
// Viva Smart Checkout redirect may not use 'orderCode'/'transactionId' keys consistently.
// We try common keys + any 16-digit token in query values / URL.
function extractOrderCode(req) {
  const q = (req && req.query) ? req.query : {};
  const candidates = [
    q.orderCode, q.ordercode, q.OrderCode, q.order_code,
    q.ref, q.reference, q.s, q.oc, q.order
  ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
  if (candidates.length) return String(candidates[0]).trim();

  // Any 16-digit value in query?
  for (const v of Object.values(q)) {
    const sv = (v !== undefined && v !== null) ? String(v).trim() : '';
    if (/^\d{16}$/.test(sv)) return sv;
  }

  // Fallback: search 16-digit token in URL
  const url = (req && (req.originalUrl || req.url)) ? String(req.originalUrl || req.url) : '';
  const m = url.match(/\b\d{16}\b/);
  return m ? m[0] : '';
}

function extractTransactionId(req) {
  const q = (req && req.query) ? req.query : {};
  const candidates = [
    q.transactionId, q.transactionid, q.transaction_id,
    q.t, q.tx, q.trx, q.trxId, q.transaction
  ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
  if (candidates.length) return String(candidates[0]).trim();

  // If any value looks like a UUID, take it
  for (const v of Object.values(q)) {
    const sv = (v !== undefined && v !== null) ? String(v).trim() : '';
    if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(sv)) return sv;
  }
  return '';
}

function cleanupProcessedPayments(now) {
  // ritka, olcsó takarítás
  for (const [k, ts] of processedPayments) {
    if (now - ts > PAYMENT_TTL_MS) processedPayments.delete(k);
  }
}

function isPaymentProcessed(key) {
  if (!key) return false;
  const now = Date.now();
  cleanupProcessedPayments(now);
  const ts = processedPayments.get(key);
  return !!ts && (now - ts) <= PAYMENT_TTL_MS;
}

function markPaymentProcessed(key) {
  if (!key) return;
  processedPayments.set(key, Date.now());
}

dotenv.config();

const app = express();
const PORT = process.env.PORT || 8000;
/* ================== ENV / Mail settings =================== */
const ENV = {
  SMTP_HOST: process.env.SMTP_HOST,
  SMTP_PORT: process.env.SMTP_PORT,
  SMTP_USER: process.env.SMTP_USER,
  SMTP_PASS: process.env.SMTP_PASS,
  MAIL_FROM: process.env.MAIL_FROM || process.env.SMTP_FROM,
  TO_EMAIL:  process.env.TO_EMAIL  || process.env.NOTIFY_TO,
  SMTP_SECURE: (process.env.SMTP_SECURE || '').toString().toLowerCase() === 'true',
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_ONLY: (process.env.RESEND_ONLY || '').toString().toLowerCase() === 'true'
};

/* ================== Middleware / static ================= */
const allowedOrigins = new Set([
  'https://enzenem.hu',
  'https://www.enzenem.hu'
]);
try {
  if (process.env.PUBLIC_URL) allowedOrigins.add(new URL(process.env.PUBLIC_URL).origin);
} catch (_e) {
  console.warn('[CORS] A PUBLIC_URL nem érvényes URL, csak az enzenem.hu domainek engedélyezettek.');
}

app.use(cors({
  origin(origin, callback) {
    // A böngészőn kívüli szerverhívásoknak nincs Origin fejléce.
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  }
}));
app.use(express.json({ limit: '64kb', verify(req,_res,buf) {
  if(req.path==='/api/instant/viva')req.vivaCode=buf.toString().match(/"OrderCode"\s*:\s*"?(\d{16})\b/)?.[1];
} }));
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true, limit: '64kb' }));
registerStudio(app,process.env,sendMailFast);
registerNovaChat(app);
registerClipRoutes(app);
registerWheel(app, rateLimit, requestIp);

/* ----------------- Simple rate-limit -------------------- */
const hitMap = new Map();
function rateLimit(key, windowMs=10000, max=5){
  const now = Date.now();
  const rec = hitMap.get(key) || [];
  const recent = rec.filter(ts => now - ts < windowMs);
  if(recent.length >= max) return false;
  recent.push(now);
  hitMap.set(key, recent);
  return true;
}

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket?.remoteAddress || 'ip';
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/* =================== Healthcheck ========================== */
app.get('/', (req, res) => res.status(200).send('OK'));
app.get('/healthz', (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

/* =================== Mail helpers ========================= */
function buildTransport() {
  if (ENV.RESEND_ONLY) return null;
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = ENV;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: ENV.SMTP_SECURE || Number(SMTP_PORT) === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 5000,
    tls: { ciphers: 'TLSv1.2', rejectUnauthorized: true }
  });
}

async function sendViaSMTP({ to, subject, html, replyTo, attachments }) {
  const transport = buildTransport();
  if (!transport) return { skipped: true, reason: 'SMTP not configured/disabled' };
  const from = ENV.MAIL_FROM || ENV.SMTP_USER;
  const info = await transport.sendMail({
    from,
    to,
    subject,
    html,
    replyTo,
    attachments: attachments && attachments.length ? attachments : undefined
  });
  console.log('[MAIL:SENT:SMTP]', { to, subject, id: info.messageId });
  return { messageId: info.messageId };
}

async function sendViaResend({ to, subject, html, replyTo, attachments }) {
  if (!ENV.RESEND_API_KEY) return { skipped: true, reason: 'RESEND_API_KEY not set' };

  const from = ENV.MAIL_FROM || 'onboarding@resend.dev';

  const payload = {
    from,
    to,
    subject,
    html,
    reply_to: replyTo || undefined
  };

  // 🔥 Mellékletek támogatása
  if (attachments && attachments.length) {
    payload.attachments = attachments.map(a => ({
      filename: a.filename,
      // Resend base64-ben várja a PDF tartalmat
      content: a.content instanceof Buffer
        ? a.content.toString('base64')
        : a.content
    }));
  }

  const res = await fetch('https://api.resend.com/emails', {
    signal:AbortSignal.timeout(20000),
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${ENV.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error('Resend error: ' + res.status + ' ' + text);
  }

  const json = await res.json();
  console.log('[MAIL:SENT:RESEND]', { to, subject, id: json.id });
  return { id: json.id };
}

// First try Resend, then SMTP; finally simulated
async function sendMailFast(args) {
  try {
    const r = await sendViaResend(args);
    if (!r.skipped) return r;
  } catch (e) {
    console.warn('[MAIL:RESEND_FAIL]', e?.message || e);
  }
  try {
    const s = await sendViaSMTP(args);
    if (!s.skipped) return s;
  } catch (e) {
    console.warn('[MAIL:SMTP_FAIL]', e?.message || e);
  }
  console.log('[MAIL:SIMULATED]', { to: args.to, subject: args.subject });
  return { simulated: true };
}

function queueEmails(tasks) {
  setImmediate(async () => {
    await Promise.allSettled(tasks.map(t => sendMailFast(t)));
  });
}

/* =================== Order / Contact ====================== */
// === /api/order – csak mentünk, NEM küldünk e-mailt többé ===
app.post('/api/order', (req, res) => {
  const o = req.body || {};

  // ❗ NINCS több admin email itt!
  // Megrendeléskor NINCS e-mail küldve.

  res.json({
    ok: true,
    message: 'A fizetés ellenőrzése után személyesen dolgozzuk fel a rendelésedet.'
  });
});

app.post('/api/contact', (req, res) => {
  const c = req.body || {};
  const owner = ENV.TO_EMAIL || ENV.SMTP_USER;

  if (!rateLimit('contact:' + requestIp(req), 10 * 60 * 1000, 5)) {
    return res.status(429).json({ ok: false, message: 'Túl sok üzenet. Kérjük, próbáld meg később.' });
  }

  // Rejtett mező: a robotok jellemzően kitöltik, valódi látogató nem látja.
  if (String(c._hp || '').trim()) {
    return res.json({ ok: true, message: 'Üzeneted elküldve. Köszönjük a megkeresést!' });
  }

  const name = String(c.name || '').trim();
  const email = String(c.email || '').trim();
  const message = String(c.message || '').trim();
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!name || name.length > 120 || !emailOk || email.length > 254 || !message || message.length > 5000) {
    return res.status(400).json({ ok: false, message: 'Kérjük, ellenőrizd a megadott adatokat.' });
  }

  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(email);
  const safeMessage = escapeHtml(message).replace(/\n/g, '<br/>');

  // Email, amit TE kapsz (belső)
  const html = `
    <h2>Új üzenet érkezett az EnZenem.hu oldalról</h2>
    <ul>
      <li><b>Név:</b> ${safeName}</li>
      <li><b>E-mail:</b> ${safeEmail}</li>
    </ul>
    <p>${safeMessage}</p>

    <hr style="margin-top:32px;">
    <p style="font-size:12px; color:#777;">
      Ez az üzenet automatikusan generált értesítés az EnZenem.hu rendszeréből.
    </p>
  `;

  // Email, amit az ÜGYFÉL kap (külső)
  const customerHtml = `
    <p>Kedves ${safeName || 'Érdeklődő'}!</p>

    <p>Köszönjük, hogy üzenetet küldtél az EnZenem.hu oldalán keresztül.  
    A megkeresésed beérkezett hozzánk, és 24 órán belül válaszolunk rá.</p>

    <p><b>Az üzenet tartalma:</b></p>
    <p>${safeMessage}</p>

    <p>Üdvözlettel,<br>
    <b>EnZenem.hu ügyfélszolgálat</b></p>

    <hr style="margin-top:32px;">
    <p style="font-size:12px; color:#777;">
      Ez egy automatikusan generált e-mail. Kérjük, erre az üzenetre ne válaszolj!<br>
      Ha szeretnél kapcsolatba lépni velünk, írj az <b>info@enzenem.hu</b> címre.
      <br><br>
      <b>Környezetvédelmi figyelmeztetés:</b> kérjük, csak akkor nyomtasd ki ezt az e-mailt, ha feltétlenül szükséges.
    </p>
  `;

  const jobs = [
    { to: owner, subject: 'EnZenem – Új üzenet érkezett', html, replyTo: email }
  ];

  if (email) {
    jobs.push({
      to: email,
      subject: 'EnZenem – Üzenetedet fogadtuk',
      html: customerHtml
    });
  }

  queueEmails(jobs);
  res.json({ ok: true, message: 'Üzeneted elküldve. Köszönjük a megkeresést!' });
});


/* ========== VIVA WALLET AUTH TOKEN ========== */
async function vivaGetToken() {
  const id = process.env.VIVA_CLIENT_ID;
  const secret = process.env.VIVA_CLIENT_SECRET;

  const res = await fetch(process.env.VIVA_TOKEN_URL, {
    method: "POST",signal:AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: id,
      client_secret: secret,
    }),
  });

  if (!res.ok) throw new Error("Viva token hiba");
  return res.json();
}

async function retrieveVivaTransaction(transactionId) {
  const tokenData = await vivaGetToken();
  const accessToken = tokenData.access_token;
  const response = await fetch(
    process.env.VIVA_API_URL + '/checkout/v2/transactions/' + encodeURIComponent(transactionId),
    { signal:AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const transaction = await responseJsonPreservingOrderCode(response);
  if (!response.ok) {
    throw new Error(`Viva tranzakció-lekérdezési hiba (${response.status}).`);
  }
  return transaction;
}

async function verifyVivaPayment({ transactionId, orderCode, expectedAmount }) {
  const tx = await retrieveVivaTransaction(transactionId);
  return validateVivaTransaction(tx, { transactionId, orderCode, expectedAmount });
}

/* ==========================================================
   VIVA SMART CHECKOUT – FIZETÉS INDÍTÁSA (CREATE)
========================================================== */
const notifyInstant=delivery({send:sendMailFast,escape:escapeHtml});
const instant=registerInstant(app,{verify:verifyVivaPayment,notify:notifyInstant,limit:rateLimit,ip:requestIp});
// Mounted after registerStudio: same owner cookie, JSON and Origin checks.
if(instant.live){
  app.get('/dalproba/ellenorzes',(req,res)=>res.type('html').send(`<!doctype html><html lang="hu"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Stúdió · Banki ellenőrzés</title><style>body{background:#122031;color:white;font:18px/1.6 system-ui;max-width:38rem;margin:10vh auto;padding:1rem}input,button{box-sizing:border-box;width:100%;padding:12px;margin:8px 0;font:inherit}</style>
  <h1>Stúdió · Banki ellenőrzés</h1><p>Csak a Vivában sikeresként megjelölt fizetés azonosítóját add meg. Egyezés esetén elindul a hiányzó rendelés.</p>
  <form><label>Viva rendeléskód<input id="code" required pattern="[0-9]{16}"></label><label>Tranzakcióazonosító<input id="tx" required maxlength="36"></label><button>Ellenőrzés a Vivánál</button></form><p role="status"></p>
  <script>const code=document.querySelector('#code'),out=document.querySelector('p[role]');code.value=new URLSearchParams(location.search).get('id')||'';
  document.querySelector('form').onsubmit=async e=>{e.preventDefault();out.textContent='Ellenőrzés…';try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:code.value.trim(),tx:document.querySelector('#tx').value.trim()})});out.textContent=r.ok?'Igazolt fizetés. A rendelést a rendszer kezeli.':'Nem igazolt fizetés vagy lejárt belépés. Ellenőrizd az adatokat.'}catch{out.textContent='Kapcsolati hiba, ismételd meg az ellenőrzést.'}}</script></html>`));
  app.post('/dalproba/ellenorzes',async(req,res)=>{
    try{
      const {id,tx}=req.body;
      if(typeof id!=='string'||typeof tx!=='string'||!rateLimit('owner-verify',60000,12))return res.sendStatus(400);
      res.sendStatus(await instant.accept(id,tx)?200:409);
    }catch{res.sendStatus(503);}
  });
}

app.post("/api/payment/create", async (req, res) => {
  let reservation;
  try {
    if (!rateLimit('payment-create:' + requestIp(req), 10 * 60 * 1000, 10)) {
      return res.status(429).json({ ok: false, message: 'Túl sok fizetési próbálkozás. Kérjük, próbáld meg később.' });
    }

    let data;
    try {
      data = req.body?.package==='instant' ? normalizeInstant(req.body) : normalizeOrderForPayment(req.body || {});
      if(data.package==='instant'){
        if(req.body.immediate!==true||req.body.terms!=='2026-12-16')return res.sendStatus(400);
        data.terms={version:req.body.terms,immediate:true,acknowledged:true,acceptedAt:Date.now()};
      }
      invoiceBuyer(data);
    } catch (validationError) {
      return res.status(400).json({ ok: false, message: validationError.message || 'Érvénytelen rendelési adatok.' });
    }

    const enzRef = makeEnzRef();

    // ------ Ár kiszámítása (a saját szabályod szerint) ------
    const automatic=data.package==='instant';
    if(automatic&&!instant.live)return res.sendStatus(404);
    reservation = automatic ? checkout(data,instant.live) : reserve(data);
    if (!reservation) return res.status(409).json({ code:'DRAW_INVALID', message:'A kedvezmény nem érvényes. Fizetés nem indult.' });
    const { total } = reservation;

    console.log(
      `[VIVA CREATE] Fizetés indítva: ${total} Ft | Csomag: ${data.package}`
    );
    // ------ 1) Viva access token ------
    const tokenData = await vivaGetToken();
    const accessToken = tokenData.access_token;

    // ------ 2) Fizetési order létrehozása ------
    const orderRes = await fetch(
      process.env.VIVA_API_URL + "/checkout/v2/orders",
      {
        signal:AbortSignal.timeout(20000),
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: total * 100, // fillérben
          customerTrns: "EnZenem.hu rendelés",
          customer: { email: data.email },
          sourceCode: process.env.VIVA_SOURCE_CODE,
          ...(automatic?{paymentTimeout:3600,merchantTrns:'EnZenem Studio '+enzRef}:{}),
          tags: automatic?["enzenem","studio"]:["enzenem"],
          // A redirect URL-eket a payment source-ban is beállítottad,
          // itt opcionálisak – de ugyanazokra mutatnak:
          successUrl:
            (process.env.PUBLIC_URL || "https://www.enzenem.hu") +
            `/api/payment/success?enz_ref=${encodeURIComponent(enzRef)}`,
          failureUrl:
            (process.env.PUBLIC_URL || "https://www.enzenem.hu") +
            `/api/payment/fail?enz_ref=${encodeURIComponent(enzRef)}`,
        }),
      }
    );

    const orderJson = await responseJsonPreservingOrderCode(orderRes);
    console.log("[VIVA ORDER RESPONSE]", orderJson);

    const orderCode = String(orderJson?.orderCode || '').trim();
    if (!orderRes.ok || !/^\d{16}$/.test(orderCode)) {
      reservation.release();
      console.error("VIVA ORDER ERROR:", orderJson);
      return res.status(502).json({
        ok: false,
        message: "Nem jött létre a Viva rendelés.",
      });
    }



    const securedOrder = {
      ...data,
      __payment_order_code: orderCode,
      __wheel: reservation.percent,
      __payment_amount: total
    };

    // Rendelés adat elmentése (enz_ref + orderCode)
    let ticket;
    if(automatic)ticket=instant.create(orderCode,data,req,reservation.percent);
    else {
      storePendingOrder(enzRef, securedOrder);
      storePendingOrder(orderCode, securedOrder);
    }

    reservation.commit();
    const payUrl = `https://www.vivapayments.com/web/checkout?ref=${orderCode}`;

    console.log("[VIVA PAY URL]", payUrl);

    if(automatic)res.set('Cache-Control','private, no-store');
    res.json({
      ok: true,
      payUrl, ticket,
      total,
    });
  } catch (err) {
    reservation?.release();
    console.error("[VIVA CREATE ERROR]", err);
    res
      .status(500)
      .json({ ok: false, message: "Nem sikerült a fizetés indítása." });
  }
});

/* ==========================================================
   SIKERES FIZETÉS – REDIRECT HANDLER (NEM WEBHOOK!)
========================================================== */
app.get("/api/payment/success", async (req, res) => {
  const orderCode = extractOrderCode(req);
  const transactionId = extractTransactionId(req);
  const enzRef = extractEnzRef(req);

  console.log("[VIVA SUCCESS REDIRECT]", { orderCode, transactionId, enzRef, queryKeys: Object.keys(req.query || {}) });

  // A redirect önmagában nem fizetési bizonyíték: kötelező az orderCode és a transactionId.
  if (!/^\d{16}$/.test(orderCode) ||
      !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(transactionId)) {
    console.warn('[PAYMENT VERIFY] Hiányzó vagy érvénytelen Viva-azonosító.');
    return res.status(400).send(`
      <html><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
        <h2>⚠️ A fizetés nem ellenőrizhető</h2>
        <p>A rendelést nem továbbítottuk. Kérjük, írj az <b>info@enzenem.hu</b> címre.</p>
        <a href="/" style="color:#21a353;text-decoration:none">Vissza a főoldalra</a>
      </body></html>
    `);
  }

  try{
    if(instant.has?.(orderCode)){
      try{
        if(!await instant.accept(orderCode,transactionId))throw Error();
      }catch{
        return res.status(503).type('html').send('<meta charset="utf-8"><h2>A fizetés ellenőrzése még nem sikerült.</h2><p>Ne fizess újra. Frissítsd ezt az oldalt egy perc múlva. Ha nem kapsz visszaigazolást, írj az info@enzenem.hu címre. Rendelésszám: '+orderCode+'</p>');
      }
      return res.redirect('/azonnali?paid='+orderCode+'&lang='+instant.language(orderCode));
    }
  }catch{return res.status(503).send('Az ellenőrzés átmenetileg nem elérhető.');}

  // === DUPLA FUTÁS ELLENI VÉDELEM (orderCode/transactionId alapján) ===
  const pkey = paymentKey(orderCode || enzRef, transactionId);
  if (pkey && isPaymentProcessed(pkey)) {
    console.log('[SUCCESS] Már feldolgozott fizetés (dedupe) → főoldal', pkey);
    return res.redirect('/?paid=success');
  }

  // Rendelés payload betöltése orderCode alapján (biztonságos párhuzamos fizetésekhez)
  let o = (enzRef ? loadPendingOrder(enzRef) : null) || (orderCode ? loadPendingOrder(orderCode) : null) || {};

  // Rendelési adat nélkül nem állítható össze és nem igazolható az elvárt összeg.
  if (!o || !Object.keys(o).length) {
    console.warn('[SUCCESS] Missing order payload (no pending order found) → skipping fulfillment/invoice/email.');
    return res.status(409).send(`
      <html><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
        <h2>⚠️ A rendelés ellenőrzése szükséges</h2>
        <p>A rendelés adatai nem találhatók a szerveren, ezért sem feldolgozást, sem számlázást nem indítottunk.</p>
        <p>Kérjük, írj az <b>info@enzenem.hu</b> címre a tranzakció adataival, és azonnal intézzük.</p>
        <a href="/" style="color:#21a353;text-decoration:none">Vissza a főoldalra</a>
      </body></html>
    `);
  }

  let expectedAmount;
  try {
    expectedAmount = checkoutAmount(o, o.__wheel);
  } catch (error) {
    console.warn('[PAYMENT VERIFY] Érvénytelen tárolt árparaméter:', error?.message || error);
    return res.status(400).send('A rendelés áradatai nem ellenőrizhetők. A rendelést nem továbbítottuk.');
  }

  if (String(o.__payment_order_code || '') !== orderCode || Number(o.__payment_amount) !== expectedAmount) {
    console.warn('[PAYMENT VERIFY] A tárolt rendelés és a redirect azonosító/összeg nem egyezik.');
    return res.status(400).send('A fizetési adatok nem egyeznek. A rendelést nem továbbítottuk.');
  }

  let verification;
  try {
    verification = await verifyVivaPayment({ transactionId, orderCode, expectedAmount });
  } catch (error) {
    console.error('[PAYMENT VERIFY ERROR]', error?.message || error);
    return res.status(503).send(`
      <html><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
        <h2>⏳ A fizetés ellenőrzése folyamatban</h2>
        <p>A rendelést még nem továbbítottuk. Kérjük, frissítsd az oldalt néhány perc múlva, vagy írj az <b>info@enzenem.hu</b> címre.</p>
        <a href="/" style="color:#21a353;text-decoration:none">Vissza a főoldalra</a>
      </body></html>
    `);
  }

  if (!verification.ok) {
    console.warn('[PAYMENT VERIFY REJECTED]', {
      orderCode,
      transactionId,
      reason: verification.reason
    });
    return res.status(400).send(`
      <html><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
        <h2>❌ A fizetés nem igazolható</h2>
        <p>A rendelést nem továbbítottuk, számlát és visszaigazolást nem készítettünk.</p>
        <a href="/" style="color:#b33;text-decoration:none">Vissza a főoldalra</a>
      </body></html>
    `);
  }

  // A Viva-lekérdezés alatt érkező párhuzamos callback ellen újra ellenőrzünk.
  if (isPaymentProcessed(pkey)) return res.redirect('/?paid=success');
  markPaymentProcessed(pkey);
  console.log('[PAYMENT VERIFIED]', { orderCode, transactionId, amount: expectedAmount, currency: 'HUF' });

  // A belső ellenőrzési metaadatok nem kerülnek át a feldolgozásba és az e-mailekbe.
  o = { ...o };
  delete o.__payment_order_code;
  delete o.__payment_amount;

  // Human-led fulfillment: log the paid brief without any AI request.
  // Sheet logging remains independent from confirmation and invoice emails.
  setImmediate(() => safeAppendOrderRow({
    email: o.email || '', styles: o.styles || '', vocal: o.vocal || '',
    language: o.language || '', brief: o.brief || '', lyrics: '',
    link1: '', link2: '',
    format: o.package === 'video' ? 'mp4' : o.package === 'premium' ? 'wav' : 'mp3',
    delivery: o.delivery_label || ''
  }).catch(error => console.warn('[MANUAL ORDER LOG]', error?.message || error)));

  // Sikeres flow után töröljük a pending order-t (a dedupe már védi az ismétlődést)
  if (enzRef) deletePendingOrder(enzRef);
  if (orderCode) deletePendingOrder(orderCode);

  // Paid manual orders only. Invoices are issued separately in NAV Online Számlázó.
  try {
    const jobs=manualOrderEmails({o,orderCode,expectedAmount,adminEmail:ENV.TO_EMAIL || ENV.SMTP_USER,escapeHtml});
    queueEmails(jobs);
    console.log("[MAIL:QUEUED] Customer + Admin email sent after success");
  } catch (e) {
    console.warn(
      "[SUCCESS EMAIL] Email sending error after success:",
      e?.message || e
    );
  }

  // ====== HTML VISSZAJELZÉS ======
res.send(`
  <html lang="${o.ui_language === 'en' ? 'en' : 'hu'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
    <h2>${o.ui_language === 'en' ? '✅ Payment successful!' : '✅ Fizetés sikeres!'}</h2>
    <p>${o.ui_language === 'en'
      ? 'We will personally review your order. You will receive two song versions and PDF lyrics by email within your selected delivery time. We’ll email your invoice no later than when we deliver your song.'
      : 'A rendelésedet személyesen dolgozzuk fel. Két dalváltozatot és PDF-dalszöveget kapsz e-mailben, a választott kézbesítési időn belül. A számlát legkésőbb a daloddal együtt küldjük e-mailben.'}</p>
    <a href="/" style="color:#21a353;text-decoration:none">
      ${o.ui_language === 'en' ? 'Back to home' : 'Vissza a főoldalra'}
    </a>
  </body></html>
`);
});

/* ==========================================================
   SIKERTELEN FIZETÉS – REDIRECT HANDLER
========================================================== */
app.get("/api/payment/fail", (req, res) => {
  const code=String(req.query.s||req.query.orderCode||'');
  if(instant.has?.(code))return res.type('html').send('<meta charset="utf-8"><h2>A fizetés nem fejeződött be.</h2><p>Terhelés esetén ne fizess újra. Írj az info@enzenem.hu címre a rendeléskóddal: '+code+'</p><a href="/azonnali">Vissza a Stúdióba</a>');

res.send(`
  <html><body style="background:#0d1b2a;color:white;text-align:center;padding:50px">
    <h2>❌ A fizetés sikertelen!</h2>
    <p>Kérjük, próbáld meg újra.</p>
    <a href="/" style="color:#b33;text-decoration:none">
      Vissza a főoldalra
    </a>
  </body></html>
`);
});

/* ================== Start server ========================== */
app.listen(PORT, () => console.log('Server running on http://localhost:' + PORT));

