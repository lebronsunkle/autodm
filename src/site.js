// deepsteppe.com one pager (Ritual design): release ticker, spinning ring with the
// meditating character, logo wordmark, Bandcamp + SoundCloud, mailing list.
import {
  STICKER_PNG_B64, FAVICON_SVG,
  CHARACTER_WHITE_SVG, CHARACTER_CHROME_SVG, WORDMARK_WHITE_SVG, WORDMARK_CHROME_SVG,
  CHARACTER_CHROME_WEBP_B64, WORDMARK_CHROME_WEBP_B64, OG_PNG_B64,
  CHARACTER_SATIN_WEBP_B64, WORDMARK_SATIN_WEBP_B64, MOTTLE_WEBP_B64, STATIC_WEBP_B64, RING_WEBP_B64, SCENE_WEBP_B64,
} from "./assets.js";
import { esc, html, now } from "./util.js";
import { handleShop, shopStrip, STRIP_CSS } from "./shop.js";

const BANDCAMP_DEFAULT = "https://deepsteppe.bandcamp.com";
const SOUNDCLOUD_DEFAULT = "https://soundcloud.com/adamrose-deepsteppe";
export const TICKER_DEFAULT = "Out Oct 9 ✦ Late Checkout ✦ DSCD002 ✦ Ten track VA compilation ✦ CD limited to 50 + digital on Bandcamp";

export async function ensureSubscribers(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS subscribers (email TEXT PRIMARY KEY, source TEXT, created_at INTEGER NOT NULL)"
  ).run();
}

export async function getSetting(env, key, fallback) {
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
    return r && r.value !== null && r.value !== "" ? r.value : fallback;
  } catch {
    return fallback;
  }
}

// Like getSetting, but a saved empty value stays empty (so clearing a field can hide something).
async function getSettingRaw(env, key, fallback) {
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
    return r ? r.value ?? "" : fallback;
  } catch {
    return fallback;
  }
}

export async function setSetting(env, key, value) {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value).run();
}

// The site always uses the subtle satin silver look.
export function pickLook() {
  return "satin";
}

export async function siteSettings(env) {
  return {
    ticker: await getSetting(env, "site_ticker", TICKER_DEFAULT),
    style: pickLook(await getSetting(env, "site_style", "chrome")),
    soundcloud: await getSetting(env, "site_soundcloud", ""),
    eventDate: await getSetting(env, "site_event_date", "Fri Oct 16"),
    eventLineup: await getSettingRaw(env, "site_event_lineup", "Subb-an + Halo Varga + Babylon Beach"),
    eventPlace: await getSetting(env, "site_event_place", "Downtown LA"),
    eventUrl: await getSetting(env, "site_event_url", "https://ra.co/events/2538217"),
    bandcamp: await getSetting(env, "site_bandcamp", ""),
  };
}

// One continuous path: a long flat run from far left into the mountain at the right edge,
// so the line and the mountain are a single stroke with no seam.
const GROUND = "M-6000 57 H-126.5 Q-122.1 57 -118.8 53.7 L-101.75 36.65 Q-96.8 31.7 -91.85 35.55 Q-86.35 40.5 -80.85 36.65 L-55 10.8 Q-49.5 5.3 -44 10.8 L0 54.8";

// Each name (with the + or ✦ before it) stays on one line, so a long lineup breaks
// between names instead of splitting one, e.g. "Subb-an + Halo Varga" / "+ Babylon Beach".
function lineupHtml(text) {
  const parts = String(text).split(/\s+(?=[+✦]\s)/);
  return parts.map((p) => `<span class="nm">${esc(p.trim())}</span>`).join(" ");
}

function landing(env, state, s, origin, strip = "") {
  const ogImage = `${origin}/og.png?v=${fingerprint(OG_PNG_B64)}`;
  const bandcamp = s.bandcamp || env.BANDCAMP_URL || BANDCAMP_DEFAULT;
  const soundcloud = s.soundcloud || env.SOUNDCLOUD_URL || SOUNDCLOUD_DEFAULT;
  const v = s.style;
  const chrome = v !== "white";
  const tick = esc(s.ticker.trim().replace(/\s*✦\s*$/, "")) + " ✦ ";
  const tickRun = tick.repeat(4);
  const note = state === "joined"
    ? `<p class="note ok" role="status">You're on the list. Talk soon.</p>`
    : state === "bad" ? `<p class="note" role="status">That email didn't look right, try again.</p>` : "";
  return html(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deep Steppe</title>
<meta name="description" content="Deep Steppe. Rooted in ritual, shaped by movement. Los Angeles.">
<meta property="og:title" content="Deep Steppe"><meta property="og:description" content="Rooted in ritual, shaped by movement. Los Angeles.">
<meta property="og:type" content="website"><meta property="og:url" content="${origin}/"><meta property="og:site_name" content="Deep Steppe">
<meta property="og:image" content="${ogImage}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Deep Steppe">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${ogImage}"><meta name="theme-color" content="#050505">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Syncopate:wght@400;700&family=Manrope:wght@400;500;600&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html,body{background:#050505;color:#fff;overflow-x:clip}
body{position:relative}
body{min-height:100vh;min-height:100svh;display:flex;flex-direction:column;overflow-x:hidden;
  font:15px/1.5 Manrope,-apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
a{color:#fff}
.ticker{height:46px;border-bottom:1px solid #1f1f1f;overflow:hidden;display:flex;align-items:center}
.run{display:flex;white-space:nowrap;font:12px Syncopate,sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#a0a0a0;animation:marquee 80s linear infinite}
.run span{padding-right:.32em}
main{flex:1;display:flex;align-items:center;justify-content:center;width:100%;padding:40px 48px;overflow-x:clip}
.inner{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center;gap:24px;width:100%;max-width:1184px}
.inner>.stage,.inner>.copy{position:relative;z-index:1}
.stage{display:flex;justify-content:center}
.ring{position:relative;width:min(560px,100%);aspect-ratio:1}
.ring>*{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.pulse{width:86.7%;height:86.7%;border-radius:50%;border:1px solid rgba(255,255,255,.18);animation:pulse 4.8s ease-in-out infinite}
.words{width:100%;height:100%;animation:spin 60s linear infinite}
.dots{width:76.7%;height:76.7%;animation:spinback 100s linear infinite}
.center{width:56.7%;height:56.7%;border-radius:50%;background:radial-gradient(circle at 50% 40%,#1a1a1a 0%,#000 70%);box-shadow:0 0 120px rgba(255,255,255,.08);display:flex;align-items:center;justify-content:center}
.center .metal{width:51%;animation:fadein 1.6s cubic-bezier(.2,.7,.2,1) .2s both}
.chrome .metal img{filter:drop-shadow(0 0 16px rgba(220,225,235,.12))}
.copy{display:flex;flex-direction:column;gap:34px;max-width:460px}
h1{display:flex;flex-direction:column;gap:14px;font-weight:400}
.mark{width:220px;animation:fadein 1.2s ease .6s both}
.metal{position:relative;display:block}
.metal img{display:block;width:100%;height:auto}
.chrome .metal::after{content:"";position:absolute;inset:0;pointer-events:none;-webkit-mask:var(--art) center/100% 100% no-repeat;mask:var(--art) center/100% 100% no-repeat;background:linear-gradient(110deg,transparent 35%,rgba(255,255,255,.55) 50%,transparent 65%) no-repeat;background-size:300% 100%;background-position:150% 0;mix-blend-mode:screen;animation:glint 9s ease-in-out 2.5s infinite}
@keyframes glint{0%{background-position:150% 0}35%,100%{background-position:-50% 0}}
.event{display:flex;flex-direction:column;gap:8px;font-family:Syncopate,sans-serif;text-transform:uppercase}
.event .when{font-size:15px;font-weight:700;letter-spacing:.32em}
.event .who{font-size:12px;letter-spacing:.3em;color:#d4d4d4;line-height:1.8}
.event .nm{white-space:nowrap}
.world{display:flex;flex-direction:column;gap:12px}
.world .btn{padding:14px 26px}
.event .where{font-size:11px;letter-spacing:.42em;color:#8c8c8c}
.event .btn{align-self:flex-start;margin-top:8px;font-family:Manrope,sans-serif;text-transform:none;padding:14px 26px}
.city{font:13px Syncopate,sans-serif;letter-spacing:.42em;text-transform:uppercase;color:#9a9a9a;animation:fadein 1.2s ease 1s both}
.btns{display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-block;padding:18px 30px;border:1px solid transparent;border-radius:999px;text-decoration:none;font-weight:600;font-size:15px;transition:transform .2s,box-shadow .3s,background .25s,color .25s}
.btn.solid{background:#fff;color:#000}
.chrome .btn.solid{background:radial-gradient(120% 140% at 30% 0%,#ffffff 0%,#e4e7eb 35%,#a9afb7 75%,#cfd3d8 100%);box-shadow:inset 0 1px 1px rgba(255,255,255,.9),inset 0 -2px 6px rgba(0,0,0,.25),0 0 24px rgba(220,225,235,.15)}
.satin .btn.solid{background:radial-gradient(120% 140% at 30% 0%,#ffffff 0%,#f3f4f6 45%,#d9dce0 85%,#e8eaed 100%)}
.satin .metal::after{opacity:.6}
.btn.solid:hover{transform:translateY(-2px);box-shadow:0 0 40px rgba(255,255,255,.35)}
.btn.ghost{border:1px solid #555;color:#fff;font-weight:500}
.btn.ghost:hover{background:#fff;color:#000}
form{display:flex;flex-direction:column;gap:10px}
label,.lbl{font-size:12px;letter-spacing:.32em;text-transform:uppercase;color:#8c8c8c}
.row{display:flex;gap:8px;border:1px solid #333;border-radius:999px;padding:5px;transition:border-color .15s}
.row:focus-within{border-color:#fff}
input[type=email]{flex:1;min-width:0;background:transparent;border:0;color:#fff;font:inherit;padding:10px 16px;outline:none}
input::placeholder{color:#666}
button{background:transparent;color:#fff;border:1px solid #fff;border-radius:999px;padding:10px 22px;font:inherit;font-weight:600;cursor:pointer;min-height:44px;transition:background .25s,color .25s}
button:hover{background:#fff;color:#000}
.hp{position:absolute;left:-9999px}
.note{font-size:13px;color:#a3a3a3}.note.ok{color:#fff}
.contact{font-size:13px;color:#8c8c8c;display:flex;flex-direction:column;gap:6px}
.contact a{text-decoration:none;border-bottom:1px solid #444}.contact a:hover{border-color:#fff}
.legal{font-size:11px;color:#5e5e5e}.legal a{color:#8c8c8c;border:0}
.fade{animation:fadein 1.2s ease both}
.ground{display:block;width:100%;height:60px;margin-bottom:28px}
.ground path{stroke-dasharray:6300;animation:draw 2.8s cubic-bezier(.65,0,.35,1) .3s both}
.scene{position:absolute;left:50%;bottom:-76px;width:127%;transform:translateX(-50%);opacity:.1;pointer-events:none;z-index:0}
.scene img{display:block;width:100%;height:auto}
main,.ticker,.ground{position:relative;z-index:1}
.texwrap{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:5}
.tex{position:absolute;inset:-60px}
.tex.mottle{background:var(--mottle) 0 0/768px 768px repeat;opacity:.4}
.tex.static{background:var(--static) 0 0/256px 256px repeat;opacity:.25;animation:static 1.5s steps(6) infinite}
@keyframes static{0%{transform:translate(0,0)}17%{transform:translate(-37px,21px)}33%{transform:translate(19px,-44px)}50%{transform:translate(-11px,58px)}67%{transform:translate(43px,9px)}83%{transform:translate(-52px,-27px)}}
@keyframes marquee{to{transform:translateX(-50%)}}
@keyframes spin{to{transform:translate(-50%,-50%) rotate(360deg)}}
@keyframes spinback{to{transform:translate(-50%,-50%) rotate(-360deg)}}
@keyframes pulse{0%,100%{transform:translate(-50%,-50%) scale(1);opacity:.5}50%{transform:translate(-50%,-50%) scale(1.06);opacity:.9}}
@keyframes fadein{from{opacity:0;filter:blur(10px);transform:scale(.94)}to{opacity:1;filter:none;transform:none}}
@keyframes draw{from{stroke-dashoffset:6300}to{stroke-dashoffset:0}}
@media (max-width:900px){
  main{padding:28px 16px}
  .inner{grid-template-columns:1fr;gap:8px;justify-items:center}
  .ring{width:min(420px,92vw)}
  .copy{align-items:center;text-align:center;gap:26px}
  h1{align-items:center}
  .mark{width:140px}
  .city{font-size:11px}
  .event{align-items:center}
  .inner{position:static}
  .scene{width:175vw;opacity:.09;bottom:auto;top:calc(100svh - 36px);transform:translate(-50%,-100%)}
  .event .btn{align-self:center}
  .event .who{font-size:11px}
  .event .nm:last-child:not(:nth-child(2)){display:block}
  .world{align-items:center;width:100%}
  .world .btns{flex-direction:row;justify-content:center}
  .world .btns .btn{width:auto;min-width:130px}
  h1{gap:10px}
  .btns{flex-direction:column;align-items:center;gap:10px;width:100%}
  .btns .btn{width:min(250px,100%);text-align:center;padding:14px 20px;font-size:14px}
  form{width:100%}
}
/* Reduce Motion on: keep the slow, gentle motion (ticker, ring) but drop the flicker,
   shine sweeps, pulse and entrance effects. */
@media (prefers-reduced-motion:reduce){
  .tex.static,.metal::after,.pulse,.ground path,.fade,.mark,.city,.center .metal{animation:none!important}
  .words{animation-duration:120s!important}
  .dots{animation-duration:200s!important}
}
${strip ? STRIP_CSS : ""}
</style></head>
<body style="--mottle:url(/mottle.webp?v=${fingerprint(MOTTLE_WEBP_B64)});--static:url(/static.webp?v=${fingerprint(STATIC_WEBP_B64)})" class="${v === "satin" ? "chrome satin" : v}">
<div class="ticker" aria-label="${esc(s.ticker)}"><div class="run" aria-hidden="true"><span>${tickRun}</span><span>${tickRun}</span></div></div>
<main>
<div class="inner">
${s.scene === false ? "" : `<div class="scene" aria-hidden="true"><img src="/scene.webp?v=${fingerprint(SCENE_WEBP_B64)}" alt="" width="1800" height="613"></div>`}
  <div class="stage">
    <div class="ring" aria-hidden="true">
      <div class="pulse"></div>
      <img class="words" src="/ring.webp?v=${fingerprint(RING_WEBP_B64)}" alt="" width="600" height="600">
      <svg class="dots" viewBox="0 0 460 460"><circle cx="230" cy="230" r="220" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1" stroke-dasharray="2 10"/></svg>
      <div class="center"><span class="metal" style="--art:url(${artSrc("character", v)})"><img src="${artSrc("character", v)}" alt="" width="716" height="980"></span></div>
    </div>
  </div>
  <div class="copy">
    <h1><span class="metal mark" style="--art:url(${artSrc("wordmark", v)})"><img src="${artSrc("wordmark", v)}" alt="Deep Steppe" width="900" height="338"></span><span class="city">Los Angeles</span></h1>
    <p class="sr" style="position:absolute;left:-9999px">Rooted in ritual, shaped by movement.</p>
    <div class="btns fade" style="animation-delay:1.4s">
      ${strip ? `<a class="btn solid" href="/shop">Shop merch</a>` : ""}
      <a class="btn ${strip ? "ghost" : "solid"}" href="${esc(bandcamp)}" rel="noopener">Buy on Bandcamp</a>
      <a class="btn ghost" href="${esc(soundcloud)}" rel="noopener">Listen on SoundCloud</a>
    </div>
    ${s.eventLineup ? `<div class="event fade" style="animation-delay:1.5s">
      <span class="lbl">Next event</span>
      <span class="when">${esc(s.eventDate)}</span>
      <span class="who">${lineupHtml(s.eventLineup)}</span>
      <span class="where">${esc(s.eventPlace)}</span>
      ${s.eventUrl ? `<a class="btn ghost" href="${esc(s.eventUrl)}" rel="noopener">Buy tickets</a>` : ""}
    </div>` : ""}
    <div class="world fade" style="animation-delay:1.55s">
      <span class="lbl">Non-US buyers / Worldwide orders</span>
      <div class="btns">
        <a class="btn ghost" href="https://www.deejay.de/Deep_Steppe__L308377" rel="noopener">deejay.de</a>
        <a class="btn ghost" href="https://www.juno.co.uk/labels/Deep+Steppe+US/" rel="noopener">Juno</a>
      </div>
    </div>
    <form method="post" action="/subscribe" class="fade" style="animation-delay:1.6s">
      <label for="email">Join the mailing list</label>
      <div class="row">
        <input id="email" name="email" type="email" required placeholder="you@email.com" autocomplete="email">
        <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button type="submit">Join</button>
      </div>
      ${note}
    </form>
    <div class="contact fade" style="animation-delay:1.8s">
      <span>Distribution / Demos: <a href="mailto:adam@deepsteppe.com">adam@deepsteppe.com</a></span>
    </div>
  </div>
</div>
</main>
<svg class="ground" aria-hidden="true"><svg x="100%" y="0" width="1" height="60" overflow="visible"><path d="${GROUND}" fill="none" stroke="${chrome ? "#c4c8ce" : "#fff"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></svg>
${strip}
${s.grain === false ? "" : `<div class="texwrap" aria-hidden="true"><div class="tex mottle"></div><div class="tex static"></div></div>`}
</body></html>`);
}

// Short fingerprint of each art file, added to its URL so browsers and Cloudflare
// fetch the new version right away whenever the art changes.
function fingerprint(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const WEBPS = {
  "/character-chrome.webp": CHARACTER_CHROME_WEBP_B64,
  "/wordmark-chrome.webp": WORDMARK_CHROME_WEBP_B64,
  "/mottle.webp": MOTTLE_WEBP_B64,
  "/ring.webp": RING_WEBP_B64,
  "/scene.webp": SCENE_WEBP_B64,
  "/static.webp": STATIC_WEBP_B64,
  "/character-satin.webp": CHARACTER_SATIN_WEBP_B64,
  "/wordmark-satin.webp": WORDMARK_SATIN_WEBP_B64,
};

export function artSrc(name, v) {
  const path = v === "white" ? `/${name}-white.svg` : `/${name}-${v}.webp`;
  const data = v === "white" ? SVGS[path] : WEBPS[path];
  return `${path}?v=${fingerprint(data)}`;
}

const SVGS = {
  "/character-white.svg": CHARACTER_WHITE_SVG,
  "/character-chrome.svg": CHARACTER_CHROME_SVG,
  "/wordmark-white.svg": WORDMARK_WHITE_SVG,
  "/wordmark-chrome.svg": WORDMARK_CHROME_SVG,
};

export async function handleSite(request, env, url) {
  const path = url.pathname;
  if (path === "/sticker.png") {
    const bytes = Uint8Array.from(atob(STICKER_PNG_B64), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=604800" } });
  }
  if (path === "/og.png") {
    const bytes = Uint8Array.from(atob(OG_PNG_B64), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  }
  if (path === "/favicon.svg") {
    return new Response(FAVICON_SVG, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=604800" } });
  }
  if (WEBPS[path]) {
    const bytes = Uint8Array.from(atob(WEBPS[path]), (c) => c.charCodeAt(0));
    return new Response(bytes, { headers: { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable" } });
  }
  if (SVGS[path]) {
    return new Response(SVGS[path], { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
  }
  if (path === "/subscribe" && request.method === "POST") {
    const form = await request.formData();
    if (form.get("website")) return Response.redirect(`${url.origin}/?joined=1`, 303); // bot trap
    const email = String(form.get("email") || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) || email.length > 200) return Response.redirect(`${url.origin}/?bad=1#email`, 303);
    await ensureSubscribers(env);
    await env.DB.prepare("INSERT OR IGNORE INTO subscribers (email, source, created_at) VALUES (?,?,?)").bind(email, "website", now()).run();
    return Response.redirect(`${url.origin}/?joined=1#email`, 303);
  }
  if (path === "/shop" || path.startsWith("/shop/")) {
    const res = await handleShop(request, env, url);
    if (res) return res;
  }
  if (path === "/" && request.method === "GET") {
    const state = url.searchParams.has("joined") ? "joined" : url.searchParams.has("bad") ? "bad" : null;
    const settings = await siteSettings(env);
    if (url.searchParams.get("grain") === "off") settings.grain = false;
    if (url.searchParams.get("scene") === "off") settings.scene = false;
    return landing(env, state, settings, url.origin, await shopStrip(env));
  }
  return null;
}
