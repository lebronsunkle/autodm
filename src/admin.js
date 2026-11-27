import * as ig from "./ig.js";
import { esc, html, redirect, hmacHex, safeEqual, getCookie, now } from "./util.js";
import { syncShotgun, shotgunEnabled } from "./shotgun.js";
import { ensureSubscribers, siteSettings, setSetting } from "./site.js";
import { handleShopAdmin, shopCard } from "./shop-admin.js";
import { getSignoff, KINDS, parseLinks, composeDm, composeMessage, getLinks, saveLinks, slugify, spotsUsed, ruleMode } from "./bot.js";

const COOKIE = "autodm";

async function sessionValue(env) {
  return hmacHex(env.ADMIN_PASSWORD, "autodm admin session v1");
}

export async function isAuthed(request, env) {
  const c = getCookie(request, COOKIE);
  return !!c && safeEqual(c, await sessionValue(env));
}

const CSS = `
:root{--bg:#0e0e10;--card:#18181b;--line:#2a2a30;--text:#ececf1;--muted:#9a9aa5;--accent:#c8ff4d;--bad:#ff6b6b;--warn:#ffb84d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,Inter,Segoe UI,sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:24px 16px 80px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:0}h3{font-size:13px;margin:22px 0 8px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
a{color:var(--accent)}.muted{color:var(--muted)}.small{font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;margin:14px 0}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.grow{flex:1;min-width:0}
.btn{display:inline-block;background:var(--accent);color:#111;border:0;border-radius:10px;padding:8px 13px;font-weight:600;cursor:pointer;text-decoration:none;font-size:14px;white-space:nowrap}
.btn.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}.btn.danger{background:transparent;color:var(--bad);border:1px solid var(--line)}
.btn.sm{padding:5px 10px;font-size:13px}
input,textarea,select{width:100%;background:#0e0e10;color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit}
input[type=checkbox],input[type=radio]{width:auto}
label{display:block;margin:12px 0 4px;font-size:13px;color:var(--muted)}
.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#333}
.thumb{width:64px;height:64px;border-radius:8px;object-fit:cover;background:#333;flex:none}
.rule{border-top:1px solid var(--line);padding:14px 0}
.pill{font-size:12px;border:1px solid var(--line);border-radius:99px;padding:2px 8px;color:var(--muted)}
.pill.on{color:#111;background:var(--accent);border-color:var(--accent)}.pill.warn{color:#111;background:var(--warn);border-color:var(--warn)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
.grid a{display:block;color:var(--text);text-decoration:none;font-size:12px}.grid img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;background:#333}
.stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}
.stat{background:#0e0e10;border:1px solid var(--line);border-radius:12px;padding:12px}.stat b{display:block;font-size:24px}.stat span{font-size:12px;color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{text-align:left;padding:7px 4px;border-top:1px solid var(--line);vertical-align:top}
.ok{color:var(--accent)}.fail{color:var(--bad)}pre{white-space:pre-wrap;margin:0;font:inherit;background:#0e0e10;border:1px solid var(--line);border-radius:10px;padding:10px}
form.inline{display:inline}.kinds{display:flex;gap:8px;flex-wrap:wrap}.kinds label{margin:0;display:flex;gap:6px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:8px 12px;color:var(--text);cursor:pointer}
.two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}@media(max-width:600px){.two{grid-template-columns:1fr}}
`;

export function page(title, body) {
  return html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">${body}</div></body></html>`);
}

export const fmtTime = (env, ts) => new Date(ts * 1000).toLocaleString("en-US", { timeZone: env.TIMEZONE || "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const money = (n) => `$${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function loginPage(error) {
  return page("Auto DM login", `
    <h1>Auto DM</h1><p class="muted">Comment to DM for Deep Steppe and YOON</p>
    <div class="card" style="max-width:380px">
      <form method="post" action="/admin/login">
        <label>Password</label><input type="password" name="password" autofocus>
        ${error ? `<p class="fail small">${esc(error)}</p>` : ""}
        <p><button class="btn">Log in</button></p>
      </form>
    </div>`);
}

function ruleFields(rule, linksText) {
  const r = rule || { kind: "release" };
  const kindRadios = Object.entries(KINDS).map(([k, label]) =>
    `<label><input type="radio" name="kind" value="${k}" ${r.kind === k ? "checked" : ""}> ${label}</label>`).join("");
  return `
    <label>What is this post for?</label>
    <div class="kinds">${kindRadios}</div>
    <div class="two">
      <div><label>Title</label><input name="title" required placeholder="DS009 Artist Name, Track EP" value="${esc(r.title)}"></div>
      <div><label>Tracking name (used in sales reports)</label><input name="slug" placeholder="made from the title" value="${esc(r.slug)}"></div>
    </div>
    <label>Details (optional)</label>
    <textarea name="details" rows="2" placeholder="12 inch vinyl, out Nov 14&#10;or: Sat Nov 22, Kiku Room SD, 10pm to 4am">${esc(r.details)}</textarea>
    <label>Urgency line (optional, edit any time)</label>
    <input name="note" placeholder="Only 40 copies left / Tier 2 almost gone" value="${esc(r.note)}">
    <div data-show="release tickets link">
      <label>Links, one per line, like: Bandcamp | https://... (the label becomes the button)</label>
      <textarea name="links" rows="3" placeholder="Bandcamp | https://deepsteppe.bandcamp.com/album/ds009&#10;Vinyl | https://shop.deepsteppe.com/ds009">${esc(linksText)}</textarea>
    </div>
    <div data-show="guestlist" class="two">
      <div><label>Spots on the list (empty means no limit; a +1 uses a spot)</label><input name="capacity" type="number" min="1" value="${esc(r.capacity)}"></div>
      <div><label>&nbsp;</label><label style="color:var(--text)"><input type="checkbox" name="plus_ones" value="1" ${r.plus_ones ? "checked" : ""}> Allow a +1</label></div>
    </div>
    <label>Opening line (optional, a default is used if empty)</label>
    <input name="dm_text" placeholder="Thanks for the love! 🖤" value="${esc(r.dm_text)}">
    <label>Sold out message (optional; fans are then asked for their email)</label>
    <input name="sold_out_text" placeholder="DS009 vinyl is sold out 😭" value="${esc(r.sold_out_text)}">
    <label>Public reply under the comment (optional, one variation per line, picked at random)</label>
    <textarea name="public_reply" rows="2" placeholder="Sent you the link 🔥&#10;Check your DMs 👀">${esc(r.public_reply)}</textarea>
    <label>Only reply if the comment contains (optional, comma separated; empty means every comment)</label>
    <input name="keyword" placeholder="link, vinyl, tickets" value="${esc(r.keyword)}">
    <script>
      (function(){const f=document.currentScript.closest('form');function upd(){const k=(f.querySelector('[name=kind]:checked')||{}).value;
      f.querySelectorAll('[data-show]').forEach(el=>{el.style.display=el.dataset.show.split(' ').includes(k)?'':'none'})}
      f.querySelectorAll('[name=kind]').forEach(x=>x.addEventListener('change',upd));upd();})();
    </script>`;
}

async function ruleSummary(env, r) {
  const s = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM sent WHERE rule_id = ?1 AND status = 'sent') AS dms,
      (SELECT COUNT(DISTINCT ref) FROM clicks WHERE rule_id = ?1) AS clickers,
      (SELECT COALESCE(SUM(spots),0) FROM guests WHERE rule_id = ?1 AND status = 'confirmed') AS spots,
      (SELECT COUNT(*) FROM waitlist WHERE rule_id = ?1) AS emails,
      (SELECT COALESCE(SUM(qty),0) FROM sales WHERE rule_id = ?1) AS sold`).bind(r.id).first();
  const parts = [`${s.dms} DMs`];
  if (r.kind === "guestlist") parts.push(`${s.spots}${r.capacity ? `/${r.capacity}` : ""} on list`);
  else parts.push(`${s.clickers} clicked`);
  if (s.emails) parts.push(`${s.emails} emails`);
  if (s.sold) parts.push(`${s.sold} sold`);
  return parts.join(" · ");
}

async function ruleRow(env, r) {
  const target = r.media_id
    ? `<a href="${esc(r.permalink)}" target="_blank"><img class="thumb" src="${esc(r.thumb)}" alt=""></a>`
    : `<div class="thumb" style="display:grid;place-items:center;font-size:12px;text-align:center">Any<br>post</div>`;
  const mode = await ruleMode(env, r);
  return `<div class="rule row">
    ${target}
    <div class="grow">
      <div class="row"><b>${esc(r.title || "(untitled)")}</b>
        <span class="pill">${esc(KINDS[r.kind] || r.kind)}</span>
        <span class="pill ${r.active ? "on" : ""}">${r.active ? "Live" : "Paused"}</span>
        ${mode === "sold_out" ? `<span class="pill warn">Sold out mode</span>` : mode === "full" ? `<span class="pill warn">List full</span>` : ""}
        ${r.keyword ? `<span class="pill">keyword: ${esc(r.keyword)}</span>` : ""}</div>
      <div class="muted small" style="margin-top:4px">${esc(await ruleSummary(env, r))}</div>
    </div>
    <div class="row">
      <a class="btn sm" href="/admin/rules/${r.id}">Stats</a>
      <a class="btn ghost sm" href="/admin/rules/${r.id}/edit">Edit</a>
      <form class="inline" method="post" action="/admin/rules/${r.id}/soldout"><button class="btn ghost sm">${r.sold_out ? "Back on sale" : "Sold out"}</button></form>
      <form class="inline" method="post" action="/admin/rules/${r.id}/toggle"><button class="btn ghost sm">${r.active ? "Pause" : "Resume"}</button></form>
    </div>
  </div>`;
}

async function dashboard(env, flash) {
  const { results: accounts } = await env.DB.prepare("SELECT * FROM accounts ORDER BY connected_at").all();
  const { results: rules } = await env.DB.prepare("SELECT * FROM rules ORDER BY media_id IS NOT NULL, id DESC").all();
  const { results: log } = await env.DB.prepare(
    "SELECT s.*, a.username AS account, r.title FROM sent s LEFT JOIN accounts a ON a.ig_id = s.ig_id LEFT JOIN rules r ON r.id = s.rule_id ORDER BY s.created_at DESC LIMIT 30"
  ).all();

  const cards = [];
  for (const a of accounts) {
    const mine = rules.filter((r) => r.ig_id === a.ig_id);
    const hasDefault = mine.some((r) => r.media_id === null);
    const days = Math.max(0, Math.round((a.token_expires - now()) / 86400));
    const rows = [];
    for (const r of mine) rows.push(await ruleRow(env, r));
    cards.push(`<div class="card">
      <div class="row">
        <img class="avatar" src="${esc(a.picture)}" alt="">
        <div class="grow"><h2>@${esc(a.username)}</h2><div class="muted small">Login renews automatically (${days} days left)</div></div>
        <a class="btn" href="/admin/accounts/${a.ig_id}/posts">Add a post</a>
        ${hasDefault ? "" : `<a class="btn ghost" href="/admin/accounts/${a.ig_id}/any">Reply on any post</a>`}
      </div>
      ${rows.length ? rows.join("") : `<p class="muted small">Nothing set up yet. Pick a post to start.</p>`}
      <form method="post" action="/admin/accounts/${a.ig_id}/signoff" class="row" style="margin-top:12px;gap:8px;align-items:center">
        <label class="small muted" for="so_${a.ig_id}">Sign off under each DM</label>
        <input id="so_${a.ig_id}" name="signoff" value="${esc(await getSignoff(env, a))}" class="grow" maxlength="80">
        <button class="btn ghost sm">Save</button></form>
      <form method="post" action="/admin/accounts/${a.ig_id}/remove" onsubmit="return confirm('Disconnect @${esc(a.username)}? Its rules will be deleted.')" style="margin-top:10px">
        <button class="btn danger sm">Disconnect</button></form>
    </div>`);
  }

  const logRows = log.map((s) => `<tr>
    <td class="muted">${fmtTime(env, s.created_at)}</td><td>@${esc(s.account)}</td><td>${esc(s.title || "")}</td><td>@${esc(s.username || "?")}</td>
    <td>${esc((s.text || "").slice(0, 60))}</td>
    <td class="${s.status === "sent" ? "ok" : s.status === "failed" ? "fail" : "muted"}">${esc(s.status)}${s.error ? `<div class="small muted">${esc(s.error)}</div>` : ""}</td></tr>`).join("");

  return page("Auto DM", `
    <div class="row"><div class="grow"><h1>Auto DM</h1><div class="muted">Comment on a post, get the link in your DMs</div></div>
      <a class="btn" href="/connect">Connect an Instagram account</a>
      <form class="inline" method="post" action="/admin/logout"><button class="btn ghost">Log out</button></form></div>
    ${flash ? `<div class="card small">${esc(flash)}</div>` : ""}
    ${cards.join("") || `<div class="card"><p>No accounts connected yet. Hit <b>Connect an Instagram account</b> and log in as Deep Steppe, then YOON, then your own account.</p></div>`}
    ${await shopCard(env)}${await subscribersCard(env)}
    <h3>Recent comments</h3>
    <div class="card" style="overflow-x:auto">${log.length ? `<table><tr><th>When</th><th>Account</th><th>Post</th><th>Fan</th><th>Comment</th><th>DM</th></tr>${logRows}</table>` : `<p class="muted small">Nothing yet.</p>`}</div>`);
}

async function postsPicker(env, igId) {
  const a = await env.DB.prepare("SELECT * FROM accounts WHERE ig_id = ?").bind(igId).first();
  if (!a) return redirect("/admin");
  let media = [];
  let err = "";
  try { media = (await ig.listMedia(env, a.token, 30)).data || []; } catch (e) { err = e.message; }
  const tiles = media.map((m) => `<a href="/admin/accounts/${igId}/posts/${m.id}">
      <img src="${esc(m.thumbnail_url || m.media_url)}" alt="" loading="lazy">
      <div>${esc((m.caption || "").slice(0, 50) || "(no caption)")}</div></a>`).join("");
  return page("Pick a post", `<p><a href="/admin">Back</a></p><h1>Pick a post from @${esc(a.username)}</h1>
    ${err ? `<p class="fail">${esc(err)}</p>` : ""}<div class="card"><div class="grid">${tiles || `<p class="muted">No posts found.</p>`}</div></div>`);
}

async function ruleForm(env, igId, mediaId, rule) {
  const a = await env.DB.prepare("SELECT * FROM accounts WHERE ig_id = ?").bind(igId).first();
  if (!a) return redirect("/admin");
  let preview = `<div class="thumb" style="display:grid;place-items:center;font-size:12px;text-align:center">Any<br>post</div>`;
  let caption = "";
  let hidden = "";
  if (mediaId) {
    const m = rule ? { thumbnail_url: rule.thumb, permalink: rule.permalink, caption: rule.caption }
      : ((await ig.listMedia(env, a.token, 50)).data || []).find((x) => x.id === mediaId) || {};
    const thumb = m.thumbnail_url || m.media_url || "";
    preview = `<a href="${esc(m.permalink)}" target="_blank"><img class="thumb" src="${esc(thumb)}" alt=""></a>`;
    caption = m.caption || "";
    hidden = `<input type="hidden" name="media_id" value="${esc(mediaId)}"><input type="hidden" name="thumb" value="${esc(thumb)}">
      <input type="hidden" name="permalink" value="${esc(m.permalink)}"><input type="hidden" name="caption" value="${esc(caption.slice(0, 300))}">`;
  }
  const linksText = rule ? (await getLinks(env, rule.id)).map((l) => (l.label ? `${l.label} | ${l.url}` : l.url)).join("\n") : "";
  return page("Set up auto DM", `<p><a href="/admin">Back</a></p>
    <h1>${rule ? "Edit" : "New"} auto DM for @${esc(a.username)}</h1>
    <div class="card">
      <div class="row">${preview}<div class="grow muted small">${mediaId ? esc(caption.slice(0, 160)) : "Used for any post that doesn't have its own setup."}</div></div>
      <form method="post" action="${rule ? `/admin/rules/${rule.id}` : "/admin/rules"}">
        <input type="hidden" name="ig_id" value="${esc(igId)}">${rule ? "" : hidden}
        ${ruleFields(rule, linksText)}
        <p class="row"><button class="btn">Save</button>
        ${rule ? `</p></form><form method="post" action="/admin/rules/${rule.id}/delete" onsubmit="return confirm('Delete this setup? Stats and guestlist go with it.')"><button class="btn danger">Delete</button></form>` : `</p></form>`}
    </div>`);
}

function csv(rows, filename) {
  const body = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"` } });
}

async function statsPage(env, rule, flash) {
  const id = rule.id;
  const s = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM sent WHERE rule_id = ?1) AS comments,
      (SELECT COUNT(*) FROM sent WHERE rule_id = ?1 AND status = 'sent') AS dms,
      (SELECT COUNT(*) FROM sent WHERE rule_id = ?1 AND status = 'failed') AS failed,
      (SELECT COUNT(*) FROM clicks WHERE rule_id = ?1) AS clicks,
      (SELECT COUNT(DISTINCT ref) FROM clicks WHERE rule_id = ?1 AND ref IS NOT NULL) AS clickers,
      (SELECT COALESCE(SUM(spots),0) FROM guests WHERE rule_id = ?1 AND status = 'confirmed') AS spots,
      (SELECT COUNT(*) FROM guests WHERE rule_id = ?1 AND status = 'waitlist') AS guest_wait,
      (SELECT COUNT(*) FROM waitlist WHERE rule_id = ?1) AS emails,
      (SELECT COALESCE(SUM(qty),0) FROM sales WHERE rule_id = ?1) AS sold,
      (SELECT COALESCE(SUM(amount),0) FROM sales WHERE rule_id = ?1) AS revenue`).bind(id).first();
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
  const { results: linkStats } = await env.DB.prepare(
    "SELECT l.label, l.url, l.code, (SELECT COUNT(*) FROM clicks c WHERE c.code = l.code) AS n FROM links l WHERE l.rule_id = ? AND l.position < 1000 ORDER BY l.position"
  ).bind(id).all();
  const { results: guests } = await env.DB.prepare("SELECT * FROM guests WHERE rule_id = ? ORDER BY status, created_at").bind(id).all();
  const { results: emails } = await env.DB.prepare("SELECT * FROM waitlist WHERE rule_id = ? ORDER BY created_at DESC").bind(id).all();
  const { results: sales } = await env.DB.prepare("SELECT * FROM sales WHERE rule_id = ? ORDER BY created_at DESC LIMIT 20").bind(id).all();
  const account = await env.DB.prepare("SELECT * FROM accounts WHERE ig_id = ?").bind(rule.ig_id).first();
  if (account) rule._signoff = await getSignoff(env, account);
  const mode = await ruleMode(env, rule);
  const sampleMsg = composeMessage(env, rule, await getLinks(env, id), "fanref", mode);
  const sample = sampleMsg.text ?? `${sampleMsg.attachment.payload.text}\n\n${sampleMsg.attachment.payload.buttons.map((b) => `[ ${b.title} ]`).join("  ")}`;

  const tiles = [
    [s.comments, "comments"],
    [s.dms, "DMs sent"],
    ...(rule.kind === "guestlist"
      ? [[`${s.spots}${rule.capacity ? `/${rule.capacity}` : ""}`, "spots on the list"], [s.guest_wait, "on guest waitlist"]]
      : [[s.clickers, `fans clicked (${pct(s.clickers, s.dms)})`], [s.clicks, "total clicks"]]),
    [s.emails, "waitlist emails"],
    [s.sold, "sold"],
    [money(s.revenue), "revenue"],
  ].map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");

  const guestRows = guests.map((g) => `<tr>
    <td>${esc(g.name)}${g.plus_one ? ` <span class="muted">+1 ${esc(g.plus_one)}</span>` : ""}</td><td class="muted">${g.username ? `@${esc(g.username)}` : "added by hand"}</td>
    <td>${g.status === "confirmed" ? `<span class="ok">on list</span>` : `<span class="muted">waitlist</span>`}</td>
    <td class="row">
      ${g.status === "waitlist" ? `<form class="inline" method="post" action="/admin/guests/${g.id}/confirm"><button class="btn sm">Add to list</button></form>` : ""}
      <form class="inline" method="post" action="/admin/guests/${g.id}/delete" onsubmit="return confirm('Remove ${esc(g.name)}?')"><button class="btn danger sm">Remove</button></form>
    </td></tr>`).join("");

  return page(rule.title || "Stats", `<p><a href="/admin">Back</a></p>
    <div class="row">
      ${rule.thumb ? `<a href="${esc(rule.permalink)}" target="_blank"><img class="thumb" src="${esc(rule.thumb)}" alt=""></a>` : ""}
      <div class="grow"><h1>${esc(rule.title || "(untitled)")}</h1><div class="muted small">@${esc(account?.username)} · ${esc(KINDS[rule.kind])} · tracking name <b>${esc(rule.slug)}</b></div></div>
      <a class="btn ghost" href="/admin/rules/${id}/edit">Edit</a>
      <form class="inline" method="post" action="/admin/rules/${id}/soldout"><button class="btn ${rule.sold_out ? "" : "ghost"}">${rule.sold_out ? "Back on sale" : "Sold out"}</button></form>
    </div>
    ${flash ? `<div class="card small">${esc(flash)}</div>` : ""}
    <div class="card"><div class="stats">${tiles}</div>
      ${s.failed ? `<p class="fail small">${s.failed} DMs failed. Check Recent comments on the main page for the reason.</p>` : ""}</div>

    <h3>What fans get right now ${mode === "sold_out" ? "(sold out mode)" : mode === "full" ? "(list full)" : ""}</h3>
    <div class="card"><pre>${esc(sample)}</pre></div>

    ${linkStats.length ? `<h3>Clicks per link</h3><div class="card"><table>${linkStats.map((l) => `<tr><td>${esc(l.label || "Link")}</td><td class="muted small">${esc(l.url)}</td><td><b>${l.n}</b></td></tr>`).join("")}</table></div>` : ""}

    ${rule.kind === "guestlist" || guests.length ? `<h3>Guestlist</h3><div class="card">
      <div class="row" style="margin-bottom:8px"><div class="grow muted small">${guests.filter((g) => g.status === "confirmed").length} names, ${s.spots} spots</div>
        <a class="btn ghost sm" href="/admin/rules/${id}/door" target="_blank">Door list</a>
        <a class="btn ghost sm" href="/admin/rules/${id}/guests.csv">Download CSV</a></div>
      ${guests.length ? `<table><tr><th>Name</th><th>Instagram</th><th>Status</th><th></th></tr>${guestRows}</table>` : `<p class="muted small">Nobody yet.</p>`}
      <form method="post" action="/admin/rules/${id}/guests" class="row" style="margin-top:12px">
        <input name="name" placeholder="Add a name by hand" required style="flex:2"><input name="plus_one" placeholder="+1 (optional)" style="flex:1"><button class="btn sm">Add</button>
      </form></div>` : ""}

    <h3>Waitlist emails</h3><div class="card">
      ${emails.length ? `<div class="row" style="margin-bottom:8px"><div class="grow muted small">${emails.length} fans want a heads up if more drop</div><a class="btn ghost sm" href="/admin/rules/${id}/waitlist.csv">Download CSV</a></div>
      <table>${emails.map((e) => `<tr><td>${esc(e.email)}</td><td class="muted">@${esc(e.username || "")}</td><td class="muted">${fmtTime(env, e.created_at)}</td></tr>`).join("")}</table>`
      : `<p class="muted small">None yet. Flip on Sold out and fans who comment get asked for their email.</p>`}</div>

    <h3>Sales from DMs</h3><div class="card">
      <p class="muted small">Links in this post's DMs are tagged <b>${esc(rule.slug)}</b> (Shotgun links show <b>dm_${esc(rule.slug)}</b> in the utm_source column). Shopify orders come in automatically. ${shotgunEnabled(env) ? "Shotgun sales come in on their own." : "For Shotgun, add your API token to sync automatically, or upload the orders CSV from Smartboard here."} For RA or Bandcamp, add the numbers by hand.</p>
      ${shotgunEnabled(env) ? `<form method="post" action="/admin/shotgun/sync?back=${id}" class="row" style="margin-bottom:10px"><div class="grow small">Shotgun is connected and syncs every 15 minutes${await lastSync(env)}.</div><button class="btn sm">Sync Shotgun now</button></form>` : ""}
      <form method="post" action="/admin/rules/${id}/import" enctype="multipart/form-data" class="row" style="margin-bottom:10px">
        <input type="file" name="file" accept=".csv,text/csv" required style="flex:1"><button class="btn sm">Import orders CSV</button>
      </form>
      <form method="post" action="/admin/rules/${id}/sales" class="row">
        <input name="qty" type="number" min="1" value="1" style="width:90px"><input name="amount" type="number" step="0.01" placeholder="Total $" style="width:130px">
        <input name="note" placeholder="Note, e.g. Bandcamp week 1" style="flex:1"><button class="btn sm">Add sale</button>
      </form>
      ${sales.length ? `<table style="margin-top:10px">${sales.map((x) => `<tr><td>${x.qty}</td><td>${money(x.amount)}</td><td class="muted">${esc(x.source || "")} ${esc(x.note || "")}</td><td class="muted">${fmtTime(env, x.created_at)}</td>
        <td><form class="inline" method="post" action="/admin/sales/${x.id}/delete"><button class="btn danger sm">Remove</button></form></td></tr>`).join("")}</table>` : ""}
    </div>`);
}

async function doorList(env, rule) {
  const { results } = await env.DB.prepare("SELECT * FROM guests WHERE rule_id = ? AND status = 'confirmed' ORDER BY name COLLATE NOCASE").bind(rule.id).all();
  const spots = results.reduce((a, g) => a + g.spots, 0);
  return html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Door list</title>
    <style>body{font:16px/1.4 -apple-system,Segoe UI,sans-serif;color:#111;background:#fff;max-width:760px;margin:24px auto;padding:0 16px}
    table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccc;padding:10px 6px;text-align:left}.box{width:22px;height:22px;border:2px solid #111;border-radius:4px}</style></head>
    <body><h1>${esc(rule.title)}</h1><p>${esc(rule.details || "")}</p><p><b>${results.length}</b> names, <b>${spots}</b> people</p>
    <table><tr><th></th><th>Name</th><th>+1</th><th>Instagram</th></tr>
    ${results.map((g) => `<tr><td><div class="box"></div></td><td>${esc(g.name)}</td><td>${esc(g.plus_one || "")}</td><td>${g.username ? `@${esc(g.username)}` : ""}</td></tr>`).join("")}
    </table></body></html>`);
}

function readRule(f) {
  const get = (k) => (String(f.get(k) || "").trim() || null);
  const kind = KINDS[get("kind")] ? get("kind") : "link";
  return {
    kind,
    title: get("title"),
    slug: slugify(get("slug") || get("title")),
    details: get("details"),
    note: get("note"),
    dm_text: get("dm_text"),
    sold_out_text: get("sold_out_text"),
    public_reply: get("public_reply"),
    keyword: get("keyword"),
    capacity: get("capacity") ? Math.max(1, parseInt(get("capacity"), 10) || 0) : null,
    plus_ones: f.get("plus_ones") ? 1 : 0,
    links: get("links"),
  };
}

async function uniqueSlug(env, slug, exceptId = 0) {
  let candidate = slug;
  for (let i = 2; await env.DB.prepare("SELECT 1 FROM rules WHERE slug = ? AND id != ?").bind(candidate, exceptId).first(); i++) candidate = `${slug}_${i}`;
  return candidate;
}

// Minimal CSV parser (quoted fields, commas or semicolons).
export function parseCsv(text) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/)[0] || "";
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const num = (v) => {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.,]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Shotgun (or Shopify, or any) orders export. Counts rows whose utm_source or
 * utm_campaign carries this post's tag. Each order or ticket ID is only
 * counted once, so re-uploading a newer export just adds the new sales.
 */
async function importOrdersCsv(env, rule, text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return "That file looks empty.";
  const head = rows[0].map((h) => h.trim().toLowerCase());
  // Names are checked in priority order, so "ticket id" beats "order id".
  const find = (...names) => {
    for (const n of names) {
      const i = head.findIndex((h) => h === n || h.replace(/[\s_]+/g, " ") === n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const findLike = (re) => head.findIndex((h) => re.test(h));
  const utmCols = [find("utm_source", "utm source", "tracking link", "tracking"), find("utm_campaign", "utm campaign")].filter((i) => i >= 0);
  if (!utmCols.length) return "Couldn't find a utm_source column in that file. Export the orders CSV from Smartboard and try again.";
  let idCol = find("ticket id", "ticket_id", "barcode", "order id", "order_id", "order number", "id");
  if (idCol < 0) idCol = findLike(/(ticket|order).*(id|number)/);
  const qtyCol = find("quantity", "qty", "lineitem quantity", "tickets");
  let amountCol = find("price", "ticket price", "amount", "total", "total paid", "subtotal");
  if (amountCol < 0) amountCol = findLike(/price|amount|total|paid/);

  const tags = new Set([rule.slug, `dm_${rule.slug}`].map((t) => t.toLowerCase()));
  let matched = 0, added = 0, qtySum = 0;
  const stmts = [];
  for (const [i, r] of rows.slice(1).entries()) {
    if (!utmCols.some((c) => tags.has(String(r[c] || "").trim().toLowerCase()))) continue;
    matched++;
    const qty = qtyCol >= 0 ? Math.max(1, Math.round(num(r[qtyCol])) || 1) : 1;
    const amount = amountCol >= 0 ? num(r[amountCol]) : 0;
    const ext = `csv:${rule.id}:${idCol >= 0 && r[idCol] ? r[idCol].trim() : await hmacHex("row", r.join("|"))}`;
    qtySum += qty;
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO sales (rule_id, qty, amount, source, note, external_id, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(rule.id, qty, amount, "csv import", null, ext, now()));
  }
  if (stmts.length) {
    const res = await env.DB.batch(stmts);
    added = res.reduce((a, x) => a + (x.meta.changes || 0), 0);
  }
  if (!matched) return `No orders in that file came through this post's DM (looked for ${[...tags].join(" or ")}).`;
  return `Found ${matched} DM orders; ${added} new, ${matched - added} already counted.`;
}

async function subscribersCard(env) {
  await ensureSubscribers(env);
  const r = await env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS last FROM subscribers").first();
  return `<div class="card row"><div class="grow"><b>Mailing list</b><div class="muted small">${r.n} signup${r.n === 1 ? "" : "s"} from the website${r.last ? `, latest ${fmtTime(env, r.last)}` : ""}</div></div>
    ${r.n ? `<a class="btn ghost sm" href="/admin/subscribers.csv">Download CSV</a>` : ""}<a class="btn ghost sm" href="/" target="_blank">View site</a></div>
  ${await websiteCard(env)}`;
}

async function websiteCard(env) {
  const s = await siteSettings(env);
  return `<form class="card" method="post" action="/admin/site">
    <b>Website</b>
    <label class="small muted" for="site_ticker" style="display:block;margin:8px 0 4px">Ticker across the top (latest drop). Separate items with ✦</label>
    <input id="site_ticker" name="ticker" value="${esc(s.ticker)}" style="width:100%">
    <label class="small muted" for="site_bc" style="display:block;margin:10px 0 4px">Bandcamp link (blank uses deepsteppe.bandcamp.com)</label>
    <input id="site_bc" name="bandcamp" type="url" value="${esc(s.bandcamp)}" style="width:100%">
    <div style="margin-top:14px"><b class="small">Next event</b> <span class="small muted">(clear the lineup to hide it)</span></div>
    <label class="small muted" for="site_ed" style="display:block;margin:6px 0 4px">Date</label>
    <input id="site_ed" name="event_date" value="${esc(s.eventDate)}" style="width:100%">
    <label class="small muted" for="site_el" style="display:block;margin:10px 0 4px">Lineup</label>
    <input id="site_el" name="event_lineup" value="${esc(s.eventLineup)}" style="width:100%">
    <label class="small muted" for="site_ep" style="display:block;margin:10px 0 4px">Where</label>
    <input id="site_ep" name="event_place" value="${esc(s.eventPlace)}" style="width:100%">
    <label class="small muted" for="site_eu" style="display:block;margin:10px 0 4px">Tickets link (RA, Shotgun...)</label>
    <input id="site_eu" name="event_url" type="url" value="${esc(s.eventUrl)}" style="width:100%">
    <label class="small muted" for="site_sc" style="display:block;margin:10px 0 4px">SoundCloud link (blank uses soundcloud.com/adamrose-deepsteppe)</label>
    <input id="site_sc" name="soundcloud" type="url" value="${esc(s.soundcloud)}" style="width:100%">
    <div class="row" style="margin-top:10px;gap:10px;align-items:center">
      <div class="grow"></div><button class="btn sm">Save website</button>
    </div></form>`;
}

async function lastSync(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'shotgun_last_sync'").first();
  return r ? ` (last sync ${fmtTime(env, Number(r.value))})` : "";
}

function linkWarning(r) {
  if (r.kind === "guestlist") return null;
  const n = parseLinks(r.links).length;
  if (n) return `Saved with ${n} link${n > 1 ? "s" : ""}. New comments get the DM.`;
  return r.links ? "Saved, but no link was recognized. Put each link on its own line, like: Bandcamp | https://..." : "Saved, but this post has no links yet. Hit Edit and add one so the DM has something to tap.";
}

export async function handleAdmin(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/admin/login" && method === "POST") {
    const form = await request.formData();
    if (!env.ADMIN_PASSWORD || !safeEqual(String(form.get("password") || ""), env.ADMIN_PASSWORD)) return loginPage("Wrong password");
    return redirect("/admin", { "set-cookie": `${COOKIE}=${await sessionValue(env)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` });
  }
  if (!(await isAuthed(request, env))) return loginPage();

  if (path === "/admin/logout") return redirect("/admin", { "set-cookie": `${COOKIE}=; Path=/; Max-Age=0` });
  if (path === "/admin" || path === "/admin/") return dashboard(env, url.searchParams.get("msg"));

  if (path === "/admin/shop" || path.startsWith("/admin/shop/")) {
    const res = await handleShopAdmin(request, env, url);
    if (res) return res;
  }
  let m;
  const ruleById = (rid) => env.DB.prepare("SELECT * FROM rules WHERE id = ?").bind(rid).first();

  if ((m = path.match(/^\/admin\/accounts\/([^/]+)\/posts$/))) return postsPicker(env, m[1]);
  if ((m = path.match(/^\/admin\/accounts\/([^/]+)\/posts\/([^/]+)$/))) {
    const existing = await env.DB.prepare("SELECT * FROM rules WHERE ig_id = ? AND media_id = ?").bind(m[1], m[2]).first();
    return existing ? redirect(`/admin/rules/${existing.id}/edit`) : ruleForm(env, m[1], m[2], null);
  }
  if ((m = path.match(/^\/admin\/accounts\/([^/]+)\/any$/))) {
    const existing = await env.DB.prepare("SELECT * FROM rules WHERE ig_id = ? AND media_id IS NULL").bind(m[1]).first();
    return existing ? redirect(`/admin/rules/${existing.id}/edit`) : ruleForm(env, m[1], null, null);
  }
  if ((m = path.match(/^\/admin\/accounts\/([^/]+)\/signoff$/)) && method === "POST") {
    const v = String((await request.formData()).get("signoff") || "").trim().slice(0, 80);
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(`signoff_${m[1]}`, v).run();
    return redirect("/admin?msg=" + encodeURIComponent("Sign off saved"));
  }
  if ((m = path.match(/^\/admin\/accounts\/([^/]+)\/remove$/)) && method === "POST") {
    await env.DB.batch([
      env.DB.prepare("UPDATE rules SET active = 0 WHERE ig_id = ?").bind(m[1]),
      env.DB.prepare("DELETE FROM accounts WHERE ig_id = ?").bind(m[1]),
    ]);
    return redirect("/admin?msg=Account disconnected");
  }

  if (path === "/admin/rules" && method === "POST") {
    const f = await request.formData();
    const r = readRule(f);
    r.slug = await uniqueSlug(env, r.slug);
    const get = (k) => (String(f.get(k) || "").trim() || null);
    const res = await env.DB.prepare(
      `INSERT INTO rules (ig_id, media_id, permalink, thumb, caption, kind, slug, title, details, note, dm_text, sold_out_text, public_reply, keyword, capacity, plus_ones, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`
    ).bind(get("ig_id"), get("media_id"), get("permalink"), get("thumb"), get("caption"), r.kind, r.slug, r.title, r.details, r.note, r.dm_text, r.sold_out_text, r.public_reply, r.keyword, r.capacity, r.plus_ones, now()).run();
    const id = res.meta.last_row_id;
    await saveLinks(env, id, r.kind === "guestlist" ? "" : r.links);
    return redirect(`/admin/rules/${id}?msg=${encodeURIComponent(linkWarning(r) || "Saved. New comments get the DM.")}`);
  }

  if ((m = path.match(/^\/admin\/rules\/(\d+)$/))) {
    const rule = await ruleById(m[1]);
    if (!rule) return redirect("/admin");
    if (method !== "POST") return statsPage(env, rule, url.searchParams.get("msg"));
    const r = readRule(await request.formData());
    r.slug = await uniqueSlug(env, r.slug, rule.id);
    await env.DB.prepare(
      "UPDATE rules SET kind=?, slug=?, title=?, details=?, note=?, dm_text=?, sold_out_text=?, public_reply=?, keyword=?, capacity=?, plus_ones=? WHERE id = ?"
    ).bind(r.kind, r.slug, r.title, r.details, r.note, r.dm_text, r.sold_out_text, r.public_reply, r.keyword, r.capacity, r.plus_ones, rule.id).run();
    await saveLinks(env, rule.id, r.kind === "guestlist" ? "" : r.links);
    return redirect(`/admin/rules/${rule.id}?msg=${encodeURIComponent(linkWarning(r) || "Updated")}`);
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/edit$/))) {
    const r = await ruleById(m[1]);
    return r ? ruleForm(env, r.ig_id, r.media_id, r) : redirect("/admin");
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/(toggle|soldout)$/)) && method === "POST") {
    const col = m[2] === "toggle" ? "active" : "sold_out";
    await env.DB.prepare(`UPDATE rules SET ${col} = 1 - ${col} WHERE id = ?`).bind(m[1]).run();
    const back = request.headers.get("referer");
    return redirect(back && new URL(back).pathname.startsWith("/admin") ? new URL(back).pathname : "/admin");
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/delete$/)) && method === "POST") {
    await env.DB.batch(["rules WHERE id", "links WHERE rule_id", "guests WHERE rule_id", "waitlist WHERE rule_id", "sales WHERE rule_id", "convos WHERE rule_id", "clicks WHERE rule_id"]
      .map((t) => env.DB.prepare(`DELETE FROM ${t} = ?`).bind(m[1])));
    return redirect("/admin?msg=Deleted");
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/door$/))) {
    const r = await ruleById(m[1]);
    return r ? doorList(env, r) : redirect("/admin");
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/guests\.csv$/))) {
    const r = await ruleById(m[1]);
    const { results } = await env.DB.prepare("SELECT * FROM guests WHERE rule_id = ? ORDER BY status, name COLLATE NOCASE").bind(m[1]).all();
    return csv([["name", "plus_one", "instagram", "status", "signed_up"], ...results.map((g) => [g.name, g.plus_one, g.username, g.status, new Date(g.created_at * 1000).toISOString()])], `${r?.slug || "guests"}_guestlist.csv`);
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/waitlist\.csv$/))) {
    const r = await ruleById(m[1]);
    const { results } = await env.DB.prepare("SELECT * FROM waitlist WHERE rule_id = ? ORDER BY created_at").bind(m[1]).all();
    return csv([["email", "instagram", "signed_up"], ...results.map((w) => [w.email, w.username, new Date(w.created_at * 1000).toISOString()])], `${r?.slug || "waitlist"}_waitlist.csv`);
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/guests$/)) && method === "POST") {
    const f = await request.formData();
    const name = String(f.get("name") || "").trim().slice(0, 80);
    const plus = String(f.get("plus_one") || "").trim().slice(0, 80) || null;
    if (name) {
      await env.DB.prepare("INSERT INTO guests (rule_id, fan_id, username, name, plus_one, spots, status, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(m[1], `manual_${crypto.randomUUID()}`, null, name, plus, plus ? 2 : 1, "confirmed", now()).run();
    }
    return redirect(`/admin/rules/${m[1]}`);
  }
  if (path === "/admin/subscribers.csv") {
    await ensureSubscribers(env);
    const { results } = await env.DB.prepare("SELECT * FROM subscribers ORDER BY created_at").all();
    return csv([["email", "source", "signed_up"], ...results.map((x) => [x.email, x.source, new Date(x.created_at * 1000).toISOString()])], "deepsteppe_mailing_list.csv");
  }
  if (path === "/admin/site" && method === "POST") {
    const form = await request.formData();
    const ticker = String(form.get("ticker") || "").trim().slice(0, 300);
    await setSetting(env, "site_ticker", ticker);
    for (const k of ["date", "lineup", "place"]) {
      await setSetting(env, `site_event_${k}`, String(form.get(`event_${k}`) ?? "").trim().slice(0, 200));
    }
    const eu = String(form.get("event_url") || "").trim().slice(0, 300);
    await setSetting(env, "site_event_url", /^https:\/\//i.test(eu) ? eu : "");
    for (const k of ["bandcamp", "soundcloud"]) {
      const v = String(form.get(k) || "").trim().slice(0, 300);
      await setSetting(env, `site_${k}`, /^https:\/\//i.test(v) ? v : "");
    }
    return redirect("/admin?msg=" + encodeURIComponent("Website updated"));
  }
  if (path === "/admin/shotgun/sync" && method === "POST") {
    let msg;
    try {
      const r = await syncShotgun(env);
      msg = r.ok ? `Shotgun synced: ${r.seen} tickets checked, ${r.added} new DM sales, ${r.removed} refunds or cancels removed.` : r.reason;
    } catch (e) {
      msg = `Shotgun sync failed: ${e.message}`;
    }
    const back = url.searchParams.get("back");
    return redirect(`${back ? `/admin/rules/${back}` : "/admin"}?msg=${encodeURIComponent(msg)}`);
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/import$/)) && method === "POST") {
    const rule = await ruleById(m[1]);
    if (!rule) return redirect("/admin");
    const file = (await request.formData()).get("file");
    const text = file && typeof file.text === "function" ? await file.text() : "";
    const r = await importOrdersCsv(env, rule, text);
    return redirect(`/admin/rules/${rule.id}?msg=${encodeURIComponent(r)}`);
  }
  if ((m = path.match(/^\/admin\/rules\/(\d+)\/sales$/)) && method === "POST") {
    const f = await request.formData();
    await env.DB.prepare("INSERT INTO sales (rule_id, qty, amount, source, note, created_at) VALUES (?,?,?,?,?,?)")
      .bind(m[1], Math.max(1, parseInt(f.get("qty"), 10) || 1), Number(f.get("amount")) || 0, "manual", String(f.get("note") || "").slice(0, 200) || null, now()).run();
    return redirect(`/admin/rules/${m[1]}`);
  }
  if ((m = path.match(/^\/admin\/guests\/(\d+)\/(confirm|delete)$/)) && method === "POST") {
    const g = await env.DB.prepare("SELECT * FROM guests WHERE id = ?").bind(m[1]).first();
    if (!g) return redirect("/admin");
    if (m[2] === "confirm") await env.DB.prepare("UPDATE guests SET status = 'confirmed' WHERE id = ?").bind(g.id).run();
    else await env.DB.prepare("DELETE FROM guests WHERE id = ?").bind(g.id).run();
    return redirect(`/admin/rules/${g.rule_id}`);
  }
  if ((m = path.match(/^\/admin\/sales\/(\d+)\/delete$/)) && method === "POST") {
    const x = await env.DB.prepare("SELECT rule_id FROM sales WHERE id = ?").bind(m[1]).first();
    await env.DB.prepare("DELETE FROM sales WHERE id = ?").bind(m[1]).run();
    return redirect(x ? `/admin/rules/${x.rule_id}` : "/admin");
  }
  return redirect("/admin");
}
