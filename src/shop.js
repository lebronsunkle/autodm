// Deep Steppe shop: merch on deepsteppe.com with Stripe Checkout.
// Products and sizes live in D1, photos too (resized in the browser before upload).
// The bag is a cookie, so the pages work without JavaScript. Stock is held while a
// fan is on the Stripe page and released if the checkout expires, so it can't oversell.
import { esc, html, now, hmacHex, safeEqual, getCookie } from "./util.js";
import { siteSettings, getSetting, artSrc } from "./site.js";

const BAG = "ds_bag";
const CMP = "ds_cmp";
const MAX_QTY = 10;
const HOLD_GRACE = 600; // holds outlive the Stripe session a little, so a payment at the buzzer still counts

// Countries the international rate ships to. Editable in admin (Shop, Shipping).
export const INTL_DEFAULT = "CA MX GB IE FR DE NL BE LU ES PT IT AT CH DK SE NO FI IS PL CZ SK HU SI HR RO BG GR CY MT EE LV LT AU NZ JP KR SG HK TW IL AE BR AR CL CO PE ZA TH MY PH ID IN TR";

export const cents = (n) => `$${(Number(n || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const toCents = (s) => {
  const n = Number(String(s ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

let ready = false;
export async function ensureShop(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT,
      price INTEGER NOT NULL, images TEXT, active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, label TEXT NOT NULL, stock INTEGER, price INTEGER,
      position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)`),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS variants_by_product ON variants (product_id)"),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS shop_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER, mime TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS holds (
      id INTEGER PRIMARY KEY AUTOINCREMENT, checkout TEXT NOT NULL, variant_id INTEGER NOT NULL, qty INTEGER NOT NULL, expires_at INTEGER NOT NULL)`),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS holds_by_variant ON holds (variant_id, expires_at)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS holds_by_checkout ON holds (checkout)"),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS checkouts (
      id TEXT PRIMARY KEY, session_id TEXT, items TEXT NOT NULL, region TEXT, campaign TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT UNIQUE NOT NULL, payment_intent TEXT, checkout TEXT,
      email TEXT, name TEXT, phone TEXT, ship_name TEXT, ship_line1 TEXT, ship_line2 TEXT, ship_city TEXT, ship_state TEXT,
      ship_zip TEXT, ship_country TEXT, items TEXT NOT NULL, subtotal INTEGER, shipping INTEGER, discount INTEGER, total INTEGER,
      campaign TEXT, status TEXT NOT NULL DEFAULT 'paid', tracking TEXT, created_at INTEGER NOT NULL, shipped_at INTEGER)`),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS orders_by_status ON orders (status, created_at)"),
  ]);
  ready = true;
}

export async function shopSettings(env) {
  const n = async (k, d) => { const v = toCents(await getSetting(env, k, "")); return v === null || (await getSetting(env, k, "")) === "" ? d : v; };
  return {
    usFirst: await n("shop_us_first", 600),
    usExtra: await n("shop_us_extra", 200),
    intlFirst: await n("shop_intl_first", 2200),
    intlExtra: await n("shop_intl_extra", 500),
    intlCountries: (await getSetting(env, "shop_intl_countries", INTL_DEFAULT)).toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{2}$/.test(c) && c !== "US"),
    title: await getSetting(env, "shop_title", "Merch"),
    ships: (await getSetting(env, "shop_ships", "")).trim(), // e.g. "December 14"; blank hides it
  };
}

export const shippingFor = (st, region, qty) =>
  region === "intl" ? st.intlFirst + st.intlExtra * Math.max(0, qty - 1) : st.usFirst + st.usExtra * Math.max(0, qty - 1);

// Products with their sizes and what's actually available right now.
export async function loadProducts(env, { onlyLive = true, id = null, slug = null } = {}) {
  await ensureShop(env);
  let sql = "SELECT * FROM products";
  const where = [], binds = [];
  if (onlyLive) where.push("active = 1");
  if (id) { where.push("id = ?"); binds.push(id); }
  if (slug) { where.push("slug = ?"); binds.push(slug); }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += " ORDER BY position, id DESC";
  const products = (await env.DB.prepare(sql).bind(...binds).all()).results;
  if (!products.length) return [];
  const ids = products.map((p) => p.id);
  const vs = (await env.DB.prepare(
    `SELECT v.*, (SELECT COALESCE(SUM(qty),0) FROM holds h WHERE h.variant_id = v.id AND h.expires_at > ?) AS held
     FROM variants v WHERE v.active = 1 AND v.product_id IN (${ids.map(() => "?").join(",")}) ORDER BY v.position, v.id`
  ).bind(now(), ...ids).all()).results;
  for (const p of products) {
    p.variants = vs.filter((v) => v.product_id === p.id).map((v) => ({
      ...v, unit: v.price ?? p.price, available: v.stock === null ? Infinity : Math.max(0, v.stock - v.held),
    }));
    p.imageIds = String(p.images || "").split(",").filter(Boolean).map(Number);
    p.soldOut = p.variants.length > 0 && p.variants.every((v) => v.available <= 0);
    const prices = p.variants.map((v) => v.unit);
    p.fromPrice = prices.length ? Math.min(...prices) : p.price;
    p.priceVaries = prices.length > 1 && Math.max(...prices) !== Math.min(...prices);
  }
  return products;
}

export const imgUrl = (id, w) => `/shop/img/${id}${w ? `?w=${w}` : ""}`;

// ---------- bag cookie: "12x1.15x2" ----------
function readBag(request) {
  const raw = getCookie(request, BAG) || "";
  const out = new Map();
  for (const part of raw.split(".")) {
    const m = part.match(/^(\d+)x(\d+)$/);
    if (m) out.set(Number(m[1]), Math.min(MAX_QTY, (out.get(Number(m[1])) || 0) + Number(m[2])));
    if (out.size >= 20) break;
  }
  return out;
}
const secure = (url) => (url.protocol === "https:" ? "; Secure" : "");
const bagCookie = (bag, url) => {
  const v = [...bag].filter(([, q]) => q > 0).map(([id, q]) => `${id}x${q}`).join(".");
  return v ? `${BAG}=${v}; Path=/${secure(url)}; SameSite=Lax; Max-Age=2592000` : `${BAG}=; Path=/; Max-Age=0`;
};
const bagCount = (bag) => [...bag.values()].reduce((a, b) => a + b, 0);

async function bagLines(env, bag) {
  if (!bag.size) return [];
  const products = await loadProducts(env);
  const lines = [];
  for (const [vid, qty] of bag) {
    for (const p of products) {
      const v = p.variants.find((x) => x.id === vid);
      if (v) lines.push({ p, v, qty: Math.min(qty, v.available === Infinity ? MAX_QTY : v.available) });
    }
  }
  return lines;
}

// ---------- Stripe ----------
function formEncode(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") formEncode(Array.isArray(v) ? Object.fromEntries(v.map((x, i) => [i, x])) : v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.join("&");
}

async function stripe(env, method, path, params) {
  const base = env.STRIPE_API_BASE || "https://api.stripe.com";
  const res = await fetch(`${base}/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: params ? formEncode(params) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Stripe ${res.status}`);
  return data;
}

export const stripeReady = (env) => !!env.STRIPE_SECRET_KEY;
export const stripeMode = (env) => !env.STRIPE_SECRET_KEY ? "off" : env.STRIPE_SECRET_KEY.startsWith("sk_live") || env.STRIPE_SECRET_KEY.startsWith("rk_live") ? "live" : "test";

async function verifyStripe(env, raw, header) {
  if (!env.STRIPE_WEBHOOK_SECRET) return false;
  let t = null; const sigs = [];
  for (const kv of String(header || "").split(",")) {
    const [k, v] = kv.split("=");
    if (k === "t") t = v; else if (k === "v1") sigs.push(v);
  }
  if (!t || !sigs.length || Math.abs(now() - Number(t)) > 300) return false;
  const expected = await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${t}.${raw}`);
  return sigs.some((s) => safeEqual(s, expected));
}

const randomId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function startCheckout(request, env, url) {
  const form = await request.formData();
  const region = form.get("region") === "intl" ? "intl" : "us";
  const bag = readBag(request);
  const all = await bagLines(env, bag);
  const lines = all.filter((l) => l.qty > 0);
  if (!lines.length) return seeOther(`${url.origin}/shop/bag?err=${bag.size ? "stock" : "empty"}`);
  // Less left than they asked for: show them the bag first instead of quietly charging for fewer.
  if (all.some((l) => l.qty < bag.get(l.v.id))) return seeOther(`${url.origin}/shop/bag?err=stock`, { "set-cookie": bagCookie(new Map(all.map((l) => [l.v.id, l.qty])), url) });
  if (!stripeReady(env)) return seeOther(`${url.origin}/shop/bag?err=closed`);
  const st = await shopSettings(env);
  const checkoutId = randomId();
  const t = now();
  const expires = t + 31 * 60;

  // Hold stock. Each insert only happens if enough is left, and D1 runs the batch in one go.
  const limited = lines.filter((l) => l.v.stock !== null);
  if (limited.length) {
    const res = await env.DB.batch(limited.map((l) => env.DB.prepare(
      `INSERT INTO holds (checkout, variant_id, qty, expires_at)
       SELECT ?1, ?2, ?3, ?4 WHERE (SELECT stock FROM variants WHERE id = ?2) - (SELECT COALESCE(SUM(qty),0) FROM holds WHERE variant_id = ?2 AND expires_at > ?5) >= ?3`
    ).bind(checkoutId, l.v.id, l.qty, expires + HOLD_GRACE, t)));
    if (res.some((r) => !r.meta.changes)) {
      await env.DB.prepare("DELETE FROM holds WHERE checkout = ?").bind(checkoutId).run();
      return seeOther(`${url.origin}/shop/bag?err=stock`);
    }
  }

  const qty = lines.reduce((a, l) => a + l.qty, 0);
  const items = lines.map((l) => ({ variant_id: l.v.id, product_id: l.p.id, title: l.p.title, label: l.v.label, qty: l.qty, unit: l.v.unit }));
  const rawCmp = getCookie(request, CMP);
  const campaign = rawCmp && /^[a-z0-9_-]{1,60}$/i.test(rawCmp) ? rawCmp : null;
  const oneSize = (l) => l.p.variants.length <= 1 && /^(one size|os|default)?$/i.test(l.v.label.trim());
  try {
    const session = await stripe(env, "POST", "checkout/sessions", {
      mode: "payment",
      client_reference_id: checkoutId,
      line_items: lines.map((l) => ({
        quantity: l.qty,
        price_data: {
          currency: "usd",
          unit_amount: l.v.unit,
          product_data: {
            name: oneSize(l) ? l.p.title : `${l.p.title} (${l.v.label})`,
            images: l.p.imageIds.length ? [`${url.origin}${imgUrl(l.p.imageIds[0], 800)}`] : undefined,
            metadata: { variant_id: l.v.id, product_id: l.p.id },
          },
        },
      })),
      shipping_address_collection: { allowed_countries: region === "intl" ? st.intlCountries : ["US"] },
      shipping_options: [{ shipping_rate_data: { type: "fixed_amount", display_name: region === "intl" ? "International shipping" : "US shipping", fixed_amount: { amount: shippingFor(st, region, qty), currency: "usd" } } }],
      phone_number_collection: { enabled: "true" },
      allow_promotion_codes: "true",
      custom_text: st.ships ? { submit: { message: `Ships on or around ${st.ships}.` } } : undefined,
      success_url: `${url.origin}/shop/thanks?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${url.origin}/shop/bag`,
      expires_at: expires,
      metadata: { checkout: checkoutId, region, campaign: campaign || "", source: "deepsteppe.com" },
      payment_intent_data: { metadata: { checkout: checkoutId, campaign: campaign || "" } },
    });
    await env.DB.prepare("INSERT INTO checkouts (id, session_id, items, region, campaign, status, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(checkoutId, session.id, JSON.stringify(items), region, campaign, "open", t).run();
    return seeOther(session.url);
  } catch (e) {
    console.log("stripe checkout error", e.message);
    await env.DB.prepare("DELETE FROM holds WHERE checkout = ?").bind(checkoutId).run();
    return seeOther(`${url.origin}/shop/bag?err=stripe`);
  }
}

// Turn a paid Checkout Session into an order. Safe to call more than once (webhook and thanks page both do).
export async function fulfill(env, session) {
  await ensureShop(env);
  if (session.payment_status !== "paid") return { ok: false, reason: "not paid" };
  const checkoutId = session.metadata?.checkout || session.client_reference_id;
  const co = checkoutId ? await env.DB.prepare("SELECT * FROM checkouts WHERE id = ?").bind(checkoutId).first() : null;
  if (!co) return { ok: false, reason: "not a shop checkout" };
  const items = JSON.parse(co.items);
  const cd = session.customer_details || {};
  const ship = session.collected_information?.shipping_details || session.shipping_details || { name: cd.name, address: cd.address || {} };
  const a = ship.address || {};
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO orders (session_id, payment_intent, checkout, email, name, phone, ship_name, ship_line1, ship_line2, ship_city, ship_state, ship_zip, ship_country,
      items, subtotal, shipping, discount, total, campaign, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(session.id, typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || null, checkoutId,
    cd.email || null, cd.name || null, cd.phone || null, ship.name || cd.name || null, a.line1 || null, a.line2 || null, a.city || null, a.state || null,
    a.postal_code || null, a.country || null, co.items, session.amount_subtotal ?? null, session.shipping_cost?.amount_total ?? session.total_details?.amount_shipping ?? null,
    session.total_details?.amount_discount ?? 0, session.amount_total ?? null, co.campaign || null, "paid", now()).run();
  if (!res.meta.changes) return { ok: true, duplicate: true };

  const stmts = items.map((it) => env.DB.prepare("UPDATE variants SET stock = MAX(stock - ?, 0) WHERE id = ? AND stock IS NOT NULL").bind(it.qty, it.variant_id));
  stmts.push(env.DB.prepare("DELETE FROM holds WHERE checkout = ?").bind(checkoutId));
  stmts.push(env.DB.prepare("UPDATE checkouts SET status = 'paid' WHERE id = ?").bind(checkoutId));
  // Auto DM: a fan who came from a DM link gets counted on that post's stats.
  if (co.campaign) {
    const rule = await env.DB.prepare("SELECT id FROM rules WHERE slug = ?").bind(co.campaign).first().catch(() => null);
    if (rule) stmts.push(env.DB.prepare("INSERT OR IGNORE INTO sales (rule_id, qty, amount, source, note, external_id, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(rule.id, items.reduce((x, i) => x + i.qty, 0), (session.amount_total || 0) / 100, "deepsteppe.com", "Stripe", `stripe:${session.id}`, now()));
  }
  await env.DB.batch(stmts);
  return { ok: true };
}

async function stripeWebhook(request, env) {
  const raw = await request.text();
  if (!(await verifyStripe(env, raw, request.headers.get("stripe-signature")))) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(raw);
  const obj = event.data?.object || {};
  await ensureShop(env);
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const r = await fulfill(env, obj);
    console.log("stripe fulfill", obj.id, JSON.stringify(r));
  } else if (event.type === "checkout.session.expired") {
    const id = obj.metadata?.checkout || obj.client_reference_id;
    if (id) await env.DB.batch([
      env.DB.prepare("DELETE FROM holds WHERE checkout = ?").bind(id),
      env.DB.prepare("UPDATE checkouts SET status = 'expired' WHERE id = ? AND status = 'open'").bind(id),
    ]);
  } else if (event.type === "charge.refunded") {
    const pi = typeof obj.payment_intent === "string" ? obj.payment_intent : obj.payment_intent?.id;
    if (pi && obj.amount_refunded >= obj.amount) {
      const o = await env.DB.prepare("SELECT session_id FROM orders WHERE payment_intent = ?").bind(pi).first();
      if (o) await env.DB.batch([
        env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE payment_intent = ?").bind(pi),
        env.DB.prepare("DELETE FROM sales WHERE external_id = ?").bind(`stripe:${o.session_id}`),
      ]);
    }
  }
  return new Response("ok");
}

// Clean up old holds (called from the cron).
export async function sweepHolds(env) {
  await ensureShop(env);
  await env.DB.prepare("DELETE FROM holds WHERE expires_at < ?").bind(now() - 3600).run();
}

// ---------- public pages ----------
const seeOther = (location, headers = {}) => new Response(null, { status: 303, headers: { location, ...headers } });

const CSS = `
*{box-sizing:border-box;margin:0}
html,body{background:#050505;color:#fff}
body{min-height:100vh;display:flex;flex-direction:column;font:15px/1.55 Manrope,-apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:#fff}
.ticker{height:46px;border-bottom:1px solid #1f1f1f;overflow:hidden;display:flex;align-items:center}
.run{display:flex;white-space:nowrap;font:12px Syncopate,sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#a0a0a0;animation:marquee 80s linear infinite}
.run span{padding-right:.32em}
@keyframes marquee{to{transform:translateX(-50%)}}
.nav{display:flex;align-items:center;justify-content:space-between;gap:16px;max-width:1184px;width:100%;margin:0 auto;padding:22px 48px}
.nav .mark img{display:block;width:120px;height:auto}
.nav .links{display:flex;gap:22px;align-items:center}
.lbl,.nav .links a{font:12px Syncopate,sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#a0a0a0;text-decoration:none}
.nav .links a:hover,.nav .links a[aria-current]{color:#fff}
main{flex:1;width:100%;max-width:1184px;margin:0 auto;padding:20px 48px 80px}
h1{font:700 22px/1.35 Syncopate,sans-serif;letter-spacing:.18em;text-transform:uppercase}
h2{font:400 13px Syncopate,sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#a0a0a0;margin-bottom:22px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:28px}
.card{display:flex;flex-direction:column;gap:12px;text-decoration:none}
.card .ph{position:relative;aspect-ratio:1;background:#0d0d0d;border:1px solid #1c1c1c;border-radius:14px;overflow:hidden}
.card .ph img{width:100%;height:100%;object-fit:cover;transition:transform .5s cubic-bezier(.2,.7,.2,1)}
.card:hover .ph img{transform:scale(1.03)}
.card .t{font:12px/1.6 Syncopate,sans-serif;letter-spacing:.22em;text-transform:uppercase}
.card .p{color:#a0a0a0;font-size:14px}
.tag{position:absolute;top:12px;left:12px;font:10px Syncopate,sans-serif;letter-spacing:.28em;text-transform:uppercase;background:#050505cc;border:1px solid #333;border-radius:999px;padding:6px 10px}
.btn{display:inline-block;padding:16px 30px;border:1px solid transparent;border-radius:999px;text-decoration:none;font:600 15px Manrope,sans-serif;cursor:pointer;text-align:center;transition:transform .2s,box-shadow .3s,background .25s,color .25s}
.btn.solid{color:#000;background:radial-gradient(120% 140% at 30% 0%,#ffffff 0%,#f3f4f6 45%,#d9dce0 85%,#e8eaed 100%);box-shadow:inset 0 1px 1px rgba(255,255,255,.9),inset 0 -2px 6px rgba(0,0,0,.25),0 0 24px rgba(220,225,235,.15)}
.btn.solid:hover{transform:translateY(-2px);box-shadow:0 0 40px rgba(255,255,255,.35)}
.btn.ghost{background:transparent;border-color:#555;color:#fff;font-weight:500}
.btn.ghost:hover{background:#fff;color:#000}
.btn[disabled]{opacity:.4;pointer-events:none}
.prod{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:56px;align-items:start}
.gallery{display:flex;flex-direction:column;gap:12px}
.gallery .main{aspect-ratio:1;background:#0d0d0d;border:1px solid #1c1c1c;border-radius:16px;overflow:hidden}
.gallery .main img{width:100%;height:100%;object-fit:cover;display:block}
.thumbs{display:flex;gap:10px;flex-wrap:wrap}
.thumbs label{width:72px;height:72px;border-radius:10px;overflow:hidden;border:1px solid #262626;cursor:pointer}
.thumbs img{width:100%;height:100%;object-fit:cover}
.gallery input{position:absolute;opacity:0;pointer-events:none}
.info{display:flex;flex-direction:column;gap:26px;position:sticky;top:24px}
.price{font-size:20px}
.desc{color:#c8c8c8;white-space:pre-line}
.sizes{display:flex;gap:10px;flex-wrap:wrap;border:0;padding:0}
.sizes legend{margin-bottom:12px}
.sizes input{position:absolute;opacity:0}
.sizes span{display:inline-flex;align-items:center;justify-content:center;min-width:56px;height:46px;padding:0 16px;border:1px solid #3a3a3a;border-radius:999px;cursor:pointer;font-weight:600;transition:background .2s,color .2s,border-color .2s}
.sizes label:hover span{border-color:#fff}
.sizes input:checked+span{background:#fff;color:#000;border-color:#fff}
.sizes input:focus-visible+span{outline:2px solid #fff;outline-offset:3px}
.sizes input:disabled+span{color:#555;border-color:#222;text-decoration:line-through;cursor:not-allowed}
.buy{display:flex;gap:12px;align-items:stretch;flex-wrap:wrap}
select{background:#050505;color:#fff;border:1px solid #3a3a3a;border-radius:999px;padding:0 18px;height:52px;font:inherit}
.muted{color:#8c8c8c}.small{font-size:13px}
.note{border:1px solid #333;border-radius:14px;padding:14px 18px;color:#ddd}
.bag{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:48px;align-items:start}
.line{display:grid;grid-template-columns:88px 1fr auto;gap:18px;align-items:center;padding:18px 0;border-top:1px solid #1f1f1f}
.line img,.line .noimg{width:88px;height:88px;border-radius:12px;object-fit:cover;background:#0d0d0d;border:1px solid #1c1c1c}
.line .t{font:12px/1.6 Syncopate,sans-serif;letter-spacing:.2em;text-transform:uppercase}
.line form{display:flex;gap:8px;align-items:center}
.line select{height:40px;padding:0 12px}
.linkbtn{background:none;border:0;color:#8c8c8c;font:inherit;font-size:13px;cursor:pointer;text-decoration:underline;padding:0}
.summary{border:1px solid #222;border-radius:18px;padding:26px;display:flex;flex-direction:column;gap:18px;position:sticky;top:24px}
.summary .r{display:flex;justify-content:space-between;gap:12px}
.ship{display:flex;flex-direction:column;gap:8px;border:0;padding:0}
.ship label{display:flex;justify-content:space-between;gap:10px;align-items:center;border:1px solid #333;border-radius:14px;padding:14px 16px;cursor:pointer}
.ship label:has(input:checked){border-color:#fff}
.ship input{accent-color:#fff;margin-right:10px}
.strip{width:100%;max-width:1184px;margin:0 auto;padding:10px 48px 90px;position:relative;z-index:1}
.strip .head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:22px}
.strip .head a{font:12px Syncopate,sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#a0a0a0;text-decoration:none}
.strip .head a:hover{color:#fff}
footer{border-top:1px solid #1a1a1a;padding:26px 48px;font-size:13px;color:#6e6e6e;display:flex;gap:18px;justify-content:center;flex-wrap:wrap}
footer a{color:#8c8c8c;text-decoration:none}
@media (max-width:900px){
  .nav{padding:18px 16px}.nav .mark img{width:96px}.nav .links{gap:16px}
  main{padding:12px 16px 64px}
  .prod,.bag{grid-template-columns:1fr;gap:28px}
  .info,.summary{position:static}
  .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
  .card .t{font-size:10px;letter-spacing:.16em}
  .strip{padding:0 16px 64px}
  .buy .btn{flex:1}
  h1{font-size:18px}
  footer{padding:22px 16px}
}
@media (prefers-reduced-motion:reduce){.run{animation-duration:200s}.card .ph img{transition:none}}
`;

// The homepage's product section uses these rules too (pulled from CSS so they stay in sync).
const pick = (sel) => (CSS.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{[^}]*\\}`)) || [""])[0].trim();
export const STRIP_CSS = [".grid", ".card", ".card .ph", ".card .ph img", ".card:hover .ph img", ".card .t", ".card .p", ".tag",
  ".strip", ".strip .head", ".strip .head a", ".strip .head a:hover"].map(pick).join("\n")
  + "\n@media (max-width:900px){.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.card .t{font-size:10px;letter-spacing:.16em}.strip{padding:0 16px 64px}}";

function cardHtml(p) {
  const img = p.imageIds[0];
  return `<a class="card" href="/shop/${esc(p.slug)}">
    <div class="ph">${img ? `<img src="${imgUrl(img, 800)}" alt="${esc(p.title)}" loading="lazy" width="800" height="800">` : ""}${p.soldOut ? `<span class="tag">Sold out</span>` : ""}</div>
    <span class="t">${esc(p.title)}</span><span class="p">${p.priceVaries ? "From " : ""}${cents(p.fromPrice)}</span></a>`;
}

// Homepage section: shows up to 4 products when there are any.
export async function shopStrip(env) {
  try {
    const products = (await loadProducts(env)).slice(0, 4);
    if (!products.length) return "";
    const st = await shopSettings(env);
    return `<section class="strip" aria-labelledby="shop-h"><div class="head"><span class="lbl" id="shop-h">${esc(st.title)}</span><a href="/shop">Shop all</a></div>
      <div class="grid">${products.map(cardHtml).join("")}</div></section>`;
  } catch (e) {
    console.log("shop strip error", e.message);
    return "";
  }
}

async function shell(env, request, title, body, { current = "", desc = "", ogImage = "" } = {}) {
  const s = await siteSettings(env);
  const tick = esc(s.ticker.trim().replace(/\s*✦\s*$/, "")) + " ✦ ";
  const run = tick.repeat(4);
  const n = bagCount(readBag(request));
  const origin = new URL(request.url).origin;
  return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc || "Deep Steppe merch. Los Angeles.")}">
<meta property="og:title" content="${esc(title)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Deep Steppe">
${ogImage ? `<meta property="og:image" content="${origin}${ogImage}"><meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="theme-color" content="#050505"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Syncopate:wght@400;700&family=Manrope:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<div class="ticker" aria-label="${esc(s.ticker)}"><div class="run" aria-hidden="true"><span>${run}</span><span>${run}</span></div></div>
<nav class="nav"><a class="mark" href="/" aria-label="Deep Steppe home"><img src="${artSrc("wordmark", "satin")}" alt="Deep Steppe" width="900" height="338"></a>
<div class="links"><a href="/shop" ${current === "shop" ? 'aria-current="page"' : ""}>Shop</a><a href="/shop/bag" ${current === "bag" ? 'aria-current="page"' : ""}>Bag${n ? ` (${n})` : ""}</a></div></nav>
<main>${body}</main>
<footer><span>Questions about an order: <a href="mailto:${esc(env.CONTACT_EMAIL || "adam@deepsteppe.com")}">${esc(env.CONTACT_EMAIL || "adam@deepsteppe.com")}</a></span><a href="/">deepsteppe.com</a></footer>
</body></html>`);
}

async function shopIndex(request, env) {
  const products = await loadProducts(env);
  const st = await shopSettings(env);
  const body = `<h2>${esc(st.title)}</h2>${products.length ? `<div class="grid">${products.map(cardHtml).join("")}</div>` : `<p class="muted">Nothing here yet. Join the mailing list on the <a href="/">homepage</a> to hear when merch drops.</p>`}`;
  return shell(env, request, `${st.title} | Deep Steppe`, body, { current: "shop" });
}

async function productPage(request, env, slug, url) {
  const [p] = await loadProducts(env, { slug });
  if (!p) return shell(env, request, "Not found | Deep Steppe", `<p class="muted">That item isn't in the shop. <a href="/shop">Back to the shop</a></p>`, { current: "shop" });
  const st = await shopSettings(env);
  const imgs = p.imageIds;
  const sized = !(p.variants.length === 1 && /^(one size|os|default)?$/i.test(p.variants[0].label.trim()));
  const firstAvail = p.variants.find((v) => v.available > 0);
  const added = url.searchParams.has("added");
  const err = url.searchParams.get("err");
  const gallery = imgs.length ? `<div class="gallery">
      ${imgs.map((id, i) => `<input type="radio" name="g" id="g${i}" ${i === 0 ? "checked" : ""} aria-label="Photo ${i + 1}">`).join("")}
      <div class="main">${imgs.map((id, i) => `<img data-i="${i}" src="${imgUrl(id, 1400)}" alt="${esc(p.title)}${i ? `, photo ${i + 1}` : ""}" width="1400" height="1400" ${i ? 'loading="lazy"' : ""}>`).join("")}</div>
      ${imgs.length > 1 ? `<div class="thumbs">${imgs.map((id, i) => `<label for="g${i}"><img src="${imgUrl(id, 200)}" alt="" loading="lazy"></label>`).join("")}</div>` : ""}
      <style>.gallery .main img{display:none}${imgs.map((_, i) => `#g${i}:checked~.main img[data-i="${i}"]{display:block}#g${i}:checked~.thumbs label[for="g${i}"]{border-color:#fff}`).join("")}</style>
    </div>` : `<div class="gallery"><div class="main"></div></div>`;
  const sizes = sized ? `<fieldset class="sizes"><legend class="lbl">Size</legend>${p.variants.map((v) => `<label><input type="radio" name="variant" value="${v.id}" ${v.available <= 0 ? "disabled" : ""} ${v === firstAvail ? "checked" : ""} required><span>${esc(v.label)}${p.priceVaries && v.unit !== p.fromPrice ? ` · ${cents(v.unit)}` : ""}</span></label>`).join("")}</fieldset>`
    : p.variants[0] ? `<input type="hidden" name="variant" value="${p.variants[0].id}">` : "";
  const maxQ = Math.min(MAX_QTY, ...p.variants.map((v) => v.available).filter((x) => x > 0), MAX_QTY);
  const low = p.variants.filter((v) => v.available > 0 && v.available <= 5);
  const body = `<div class="prod">${gallery}
    <form class="info" method="post" action="/shop/bag/add">
      <div style="display:flex;flex-direction:column;gap:12px"><h1>${esc(p.title)}</h1>
      <span class="price">${p.priceVaries ? "From " : ""}${cents(p.fromPrice)}</span></div>
      ${added ? `<p class="note" role="status">Added to your bag. <a href="/shop/bag">Check out</a></p>` : ""}
      ${err === "pick" ? `<p class="note" role="status">Pick a size first.</p>` : ""}
      ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
      ${sizes}
      ${low.length && sized ? `<p class="small muted">Almost gone: ${low.map((v) => `${esc(v.label)} (${v.available} left)`).join(", ")}</p>` : low.length ? `<p class="small muted">Only ${low[0].available} left</p>` : ""}
      <div class="buy">
        <select name="qty" aria-label="Quantity">${Array.from({ length: Math.max(1, maxQ) }, (_, i) => `<option>${i + 1}</option>`).join("")}</select>
        <button class="btn solid" ${p.soldOut ? "disabled" : ""}>${p.soldOut ? "Sold out" : "Add to bag"}</button>
      </div>
      ${st.ships ? `<p class="note">Ships on or around ${esc(st.ships)}</p>` : ""}
      <p class="small muted">Ships from Los Angeles. US shipping ${cents(st.usFirst)}, international ${cents(st.intlFirst)}.</p>
    </form></div>`;
  return shell(env, request, `${p.title} | Deep Steppe`, body, { current: "shop", desc: p.description?.slice(0, 160), ogImage: imgs[0] ? imgUrl(imgs[0], 1200) : "" });
}

async function bagPage(request, env, url) {
  const bag = readBag(request);
  const lines = await bagLines(env, bag);
  const st = await shopSettings(env);
  const err = url.searchParams.get("err");
  const errs = {
    stock: "Someone grabbed the last one while you were checking out. Your bag has been updated.",
    stripe: "Checkout didn't open. Try again in a minute.",
    closed: "Checkout opens soon. Nothing was charged.",
    empty: "Your bag is empty.",
  };
  if (!lines.length) return shell(env, request, "Bag | Deep Steppe", `<h2>Bag</h2>${err && errs[err] ? `<p class="note" role="status" style="margin-bottom:18px">${errs[err]}</p>` : ""}<p class="muted">Nothing in your bag yet. <a href="/shop">Go to the shop</a></p>`, { current: "bag" });
  const qty = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal = lines.reduce((a, l) => a + l.qty * l.v.unit, 0);
  const body = `<h2>Bag</h2>${err && errs[err] ? `<p class="note" role="status" style="margin-bottom:18px">${errs[err]}</p>` : ""}
  <div class="bag"><div>
    ${lines.map((l) => {
      const maxQ = l.v.available === Infinity ? MAX_QTY : Math.min(MAX_QTY, l.v.available);
      const sized = !(l.p.variants.length === 1 && /^(one size|os|default)?$/i.test(l.v.label.trim()));
      return `<div class="line">
        ${l.p.imageIds[0] ? `<img src="${imgUrl(l.p.imageIds[0], 200)}" alt="">` : `<span class="noimg"></span>`}
        <div style="display:flex;flex-direction:column;gap:6px"><a class="t" href="/shop/${esc(l.p.slug)}" style="text-decoration:none">${esc(l.p.title)}</a>
          <span class="small muted">${sized ? `Size ${esc(l.v.label)} · ` : ""}${cents(l.v.unit)}${l.qty === 0 ? " · Sold out" : ""}</span>
          <form method="post" action="/shop/bag/set"><input type="hidden" name="variant" value="${l.v.id}">
            ${l.qty ? `<select name="qty" aria-label="Quantity" onchange="this.form.submit()">${Array.from({ length: Math.max(maxQ, l.qty) }, (_, i) => `<option ${i + 1 === l.qty ? "selected" : ""}>${i + 1}</option>`).join("")}</select><noscript><button class="linkbtn">Update</button></noscript>` : ""}
            <button class="linkbtn" name="qty" value="0">Remove</button></form>
        </div>
        <span>${cents(l.qty * l.v.unit)}</span></div>`;
    }).join("")}
  </div>
  <form class="summary" method="post" action="/shop/checkout">
    <div class="r"><span>Subtotal</span><span>${cents(subtotal)}</span></div>
    <fieldset class="ship"><legend class="lbl" style="margin-bottom:10px">Ship to</legend>
      <label><span><input type="radio" name="region" value="us" checked>United States</span><span>${cents(shippingFor(st, "us", qty))}</span></label>
      <label><span><input type="radio" name="region" value="intl">Worldwide</span><span>${cents(shippingFor(st, "intl", qty))}</span></label>
    </fieldset>
    <button class="btn solid" ${qty ? "" : "disabled"}>Check out</button>
    ${st.ships ? `<p class="small">Ships on or around ${esc(st.ships)}</p>` : ""}
    <p class="small muted">You'll pay on Stripe's secure checkout. Promo codes go there too.</p>
  </form></div>`;
  return shell(env, request, "Bag | Deep Steppe", body, { current: "bag" });
}

async function thanksPage(request, env, url) {
  const id = url.searchParams.get("session_id") || "";
  let ok = false, email = "";
  const { ships } = await shopSettings(env);
  if (/^cs_[A-Za-z0-9_]+$/.test(id) && stripeReady(env)) {
    try {
      const s = await stripe(env, "GET", `checkout/sessions/${id}`);
      if (s.payment_status === "paid") { ok = true; email = s.customer_details?.email || ""; await fulfill(env, s); }
    } catch (e) { console.log("thanks lookup", e.message); }
  }
  const body = ok
    ? `<div style="max-width:560px;display:flex;flex-direction:column;gap:22px"><h1>Thank you</h1><p class="desc">Your order is in. A receipt is on its way${email ? ` to ${esc(email)}` : ""}, and ${ships ? `it ships on or around ${esc(ships)}` : "we'll ship from Los Angeles soon"}.</p><div><a class="btn ghost" href="/">Back to Deep Steppe</a></div></div>`
    : `<div style="max-width:560px;display:flex;flex-direction:column;gap:22px"><h1>Almost there</h1><p class="desc">We couldn't confirm the payment yet. If you were charged, your receipt from Stripe is the confirmation. Questions: ${esc(env.CONTACT_EMAIL || "adam@deepsteppe.com")}</p><div><a class="btn ghost" href="/shop/bag">Back to bag</a></div></div>`;
  const res = await shell(env, request, "Thank you | Deep Steppe", body);
  if (ok) res.headers.append("set-cookie", `${BAG}=; Path=/; Max-Age=0`);
  return res;
}

async function serveImage(env, id, url) {
  await ensureShop(env);
  const r = await env.DB.prepare("SELECT mime, data FROM shop_images WHERE id = ?").bind(id).first();
  if (!r) return new Response("not found", { status: 404 });
  const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
  // ?w= only busts caches; photos are already sized on upload.
  return new Response(bytes, { headers: { "content-type": r.mime, "cache-control": "public, max-age=31536000, immutable" } });
}

export async function handleShop(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;
  if (path === "/shop/stripe-webhook" && method === "POST") return stripeWebhook(request, env);
  let m;
  if ((m = path.match(/^\/shop\/img\/(\d+)$/))) return serveImage(env, Number(m[1]), url);

  // Remember which Auto DM post sent this fan, for the sales count.
  const cmp = url.searchParams.get("utm_campaign");
  const withCmp = async (resP) => {
    const res = await resP;
    if (cmp && /^[a-z0-9_-]{1,60}$/i.test(cmp)) res.headers.append("set-cookie", `${CMP}=${cmp}; Path=/${secure(url)}; SameSite=Lax; Max-Age=604800`);
    return res;
  };

  if (path === "/shop" && method === "GET") return withCmp(shopIndex(request, env));
  if (path === "/shop/bag" && method === "GET") return bagPage(request, env, url);
  if (path === "/shop/thanks" && method === "GET") return thanksPage(request, env, url);
  if (path === "/shop/checkout" && method === "POST") return startCheckout(request, env, url);
  if ((path === "/shop/bag/add" || path === "/shop/bag/set") && method === "POST") {
    const form = await request.formData();
    const vid = Number(form.get("variant"));
    const q = Math.max(0, Math.min(MAX_QTY, Math.round(Number(form.get("qty") ?? 1)) || 0));
    const back = request.headers.get("referer");
    if (!vid) return seeOther(back ? `${new URL(back).pathname}?err=pick` : `${url.origin}/shop`);
    await ensureShop(env);
    const v = await env.DB.prepare("SELECT v.id, p.slug FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ? AND v.active = 1 AND p.active = 1").bind(vid).first();
    if (!v) return seeOther(`${url.origin}/shop`);
    const bag = readBag(request);
    if (path === "/shop/bag/add") bag.set(vid, Math.min(MAX_QTY, (bag.get(vid) || 0) + Math.max(1, q)));
    else if (q) bag.set(vid, q); else bag.delete(vid);
    const to = path === "/shop/bag/add" ? `${url.origin}/shop/${v.slug}?added=1` : `${url.origin}/shop/bag`;
    return seeOther(to, { "set-cookie": bagCookie(bag, url) });
  }
  if ((m = path.match(/^\/shop\/([a-z0-9-]+)$/)) && method === "GET") return withCmp(productPage(request, env, m[1], url));
  return null;
}
