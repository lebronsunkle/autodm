import * as ig from "./ig.js";
import { handleWebhook, pollAll, refreshTokens } from "./bot.js";
import { handleAdmin, isAuthed } from "./admin.js";
import { syncShotgun, shotgunEnabled } from "./shotgun.js";
import { handleSite } from "./site.js";
import { sweepHolds } from "./shop.js";
import { hmacHex, safeEqual, html, redirect, esc, now } from "./util.js";

function legalPage(title, body) {
  return html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
  <style>body{font:16px/1.6 -apple-system,Segoe UI,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;color:#222;background:#fff}</style></head><body>${body}</body></html>`);
}

const privacy = (env) => legalPage("Privacy Policy", `
<h1>Privacy Policy</h1>
<p>This app is operated by ${esc(env.OPERATOR_NAME)} to reply to comments on our own Instagram accounts.</p>
<p><b>What we receive:</b> when you comment on one of our posts, Instagram shares the comment ID, the comment text, and your Instagram username and ID with this app.</p>
<p><b>What we do with it:</b> we send you one direct message with the link related to the post you commented on, and keep a short log (comment, username, time, delivery status) so the same comment never gets two messages.</p>
<p><b>What we don't do:</b> we don't sell or share your data, we don't use it for advertising, and we don't message you again unless you reply.</p>
<p><b>Mailing list:</b> if you join our mailing list on this site, we keep your email address only to send you news about our releases and events. Every email includes a way to unsubscribe.</p>
<p><b>Deleting your data:</b> email <a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a> with your Instagram username and we will delete every record about you within 30 days. See also <a href="/data-deletion">data deletion</a>.</p>
<p>Last updated ${new Date().getFullYear()}.</p>`);

const deletionInfo = (env) => legalPage("Data Deletion", `
<h1>Data Deletion Instructions</h1>
<p>To delete any data this app holds about you, email <a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a> with your Instagram username. We will remove all records within 30 days and confirm by email.</p>`);

function b64urlToBytes(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Meta's data deletion / deauthorize callbacks send a signed_request.
async function parseSignedRequest(env, signed) {
  const [sig, payload] = String(signed || "").split(".");
  if (!sig || !payload) return null;
  const expected = await hmacHex(env.IG_APP_SECRET, payload);
  const got = [...b64urlToBytes(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!safeEqual(expected, got)) return null;
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
}

async function deleteUserData(env, userId) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rules WHERE ig_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM accounts WHERE ig_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sent WHERE ig_id = ?").bind(userId),
  ]);
}

async function makeState(env) {
  const ts = String(now());
  return `${ts}.${(await hmacHex(env.IG_APP_SECRET, `oauth ${ts}`)).slice(0, 32)}`;
}

async function checkState(env, state) {
  const [ts, sig] = String(state || "").split(".");
  if (!ts || !sig || now() - Number(ts) > 900) return false;
  return safeEqual(sig, (await hmacHex(env.IG_APP_SECRET, `oauth ${ts}`)).slice(0, 32));
}

async function oauthCallback(request, env, url) {
  if (url.searchParams.get("error")) return redirect(`/admin?msg=${encodeURIComponent("Instagram login cancelled: " + url.searchParams.get("error_description"))}`);
  if (!(await checkState(env, url.searchParams.get("state")))) return new Response("Login link expired, try again from /admin", { status: 400 });
  try {
    const { token, expiresIn } = await ig.exchangeCode(env, url.searchParams.get("code") || "");
    const me = await ig.getMe(env, token);
    const igId = String(me.user_id || me.id);
    await env.DB.prepare(
      `INSERT INTO accounts (ig_id, username, name, picture, token, token_expires, connected_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(ig_id) DO UPDATE SET username=excluded.username, name=excluded.name, picture=excluded.picture, token=excluded.token, token_expires=excluded.token_expires`
    ).bind(igId, me.username, me.name || null, me.profile_picture_url || null, token, now() + expiresIn, now()).run();
    let note = "";
    try { await ig.subscribe(env, token); } catch (e) { note = ` (webhook subscribe failed: ${e.message}; polling will still work)`; }
    return redirect(`/admin?msg=${encodeURIComponent(`Connected @${me.username}${note}`)}`);
  } catch (e) {
    return redirect(`/admin?msg=${encodeURIComponent("Connect failed: " + e.message)}`);
  }
}

// Tag every DM link so sales can be traced back to the post.
// Shotgun only reports utm_source (it shows up in the orders export), so for
// Shotgun links the post's tracking tag goes in utm_source. A Shotgun tracking
// link made in Smartboard already has its own utm_source and is left alone.
// Eventbrite reports on its own "aff" code, so that gets set too.
export const dmTag = (slug) => `dm_${slug}`;

function trackUrl(raw, slug) {
  try {
    const u = new URL(raw);
    if (!u.searchParams.has("utm_source")) {
      const shotgun = /(^|\.)shotgun\.live$/i.test(u.hostname);
      u.searchParams.set("utm_source", shotgun ? dmTag(slug) : "instagram");
      u.searchParams.set("utm_medium", "dm");
      u.searchParams.set("utm_campaign", slug);
    }
    if (/eventbrite\./i.test(u.hostname) && !u.searchParams.has("aff")) u.searchParams.set("aff", `dm${slug.replace(/_/g, "")}`.slice(0, 30));
    return u.toString();
  } catch {
    return raw;
  }
}

async function recordSale(env, body) {
  let campaign = body.campaign || body.utm_campaign;
  for (const field of [body.landing_site, body.landing_site_ref, body.referring_site]) {
    if (campaign || !field) continue;
    try { campaign = new URL(field, "https://x.invalid").searchParams.get("utm_campaign"); } catch {}
  }
  if (!campaign) return { ok: false, reason: "no campaign" };
  const rule = await env.DB.prepare("SELECT id FROM rules WHERE slug = ?").bind(campaign).first();
  if (!rule) return { ok: false, reason: "unknown campaign" };
  const qty = Number(body.qty ?? (Array.isArray(body.line_items) ? body.line_items.reduce((a, li) => a + (li.quantity || 1), 0) : 1)) || 1;
  const amount = Number(body.amount ?? body.total_price ?? 0) || 0;
  const externalId = body.id ? String(body.id) : null;
  await env.DB.prepare("INSERT OR IGNORE INTO sales (rule_id, qty, amount, source, note, external_id, created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(rule.id, qty, amount, body.source || (body.line_items ? "shopify" : "api"), body.note || null, externalId, now()).run();
  return { ok: true, rule_id: rule.id };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/webhook" && request.method === "GET") {
      const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === env.VERIFY_TOKEN;
      return ok ? new Response(url.searchParams.get("hub.challenge")) : new Response("forbidden", { status: 403 });
    }

    if (path === "/webhook" && request.method === "POST") {
      const raw = await request.text();
      const header = request.headers.get("x-hub-signature-256") || "";
      const expected = "sha256=" + (await hmacHex(env.IG_APP_SECRET, raw));
      if (!safeEqual(header, expected)) return new Response("bad signature", { status: 401 });
      let payload;
      try { payload = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
      // Answer Meta right away; do the sending in the background.
      ctx.waitUntil(handleWebhook(env, payload).then((r) => console.log("webhook", JSON.stringify(r))).catch((e) => console.log("webhook error", e.message)));
      return new Response("ok");
    }

    if (path === "/connect") {
      if (!(await isAuthed(request, env))) return redirect("/admin");
      return redirect(ig.authorizeUrl(env, await makeState(env)));
    }
    if (path === "/oauth/callback") {
      if (!(await isAuthed(request, env))) return redirect("/admin");
      return oauthCallback(request, env, url);
    }

    const site = await handleSite(request, env, url);
    if (site) return site;

    if (path === "/privacy") return privacy(env);
    if (path === "/data-deletion" && request.method === "GET") return deletionInfo(env);
    if ((path === "/data-deletion" || path === "/deauthorize") && request.method === "POST") {
      const form = await request.formData();
      const data = await parseSignedRequest(env, form.get("signed_request"));
      if (!data) return new Response("bad request", { status: 400 });
      await deleteUserData(env, String(data.user_id));
      const code = `del${now()}`;
      return Response.json({ url: `${env.PUBLIC_URL}/data-deletion`, confirmation_code: code });
    }

    // Tracked links in DMs: /go/<link code>/<fan ref>
    let m;
    if ((m = path.match(/^\/go\/([a-z0-9]+)(?:\/([a-z0-9]+))?$/))) {
      const link = await env.DB.prepare("SELECT l.*, r.slug FROM links l JOIN rules r ON r.id = l.rule_id WHERE l.code = ?").bind(m[1]).first();
      if (!link) return new Response("Link not found", { status: 404 });
      ctx.waitUntil(env.DB.prepare("INSERT INTO clicks (code, rule_id, ref, created_at) VALUES (?,?,?,?)").bind(link.code, link.rule_id, m[2] || null, now()).run());
      return redirect(trackUrl(link.url, link.slug), { "cache-control": "no-store" });
    }

    // Sales feed: Shopify order webhook (matched by utm_campaign) or any JSON {campaign, qty, amount}.
    if (path === "/api/sales" && request.method === "POST") {
      if (!env.SALES_KEY || url.searchParams.get("key") !== env.SALES_KEY) return new Response("forbidden", { status: 403 });
      return Response.json(await recordSale(env, await request.json().catch(() => ({}))));
    }

    if (path === "/admin" || path.startsWith("/admin/")) return handleAdmin(request, env, url);

    // Manual trigger for testing, admin only.
    if (path === "/poll" && (await isAuthed(request, env))) return Response.json(await pollAll(env));

    // Debug view: what Instagram actually returns for each post that has a rule.
    if (path === "/debug" && (await isAuthed(request, env))) {
      const out = [];
      const { results: accounts } = await env.DB.prepare("SELECT * FROM accounts").all();
      for (const a of accounts) {
        const acc = { account: a.username, ig_id: a.ig_id, rules: [], error: null };
        try {
          const me = await ig.getMe(env, a.token);
          acc.me = me;
          const media = (await ig.listMedia(env, a.token, 10)).data || [];
          acc.recent_media = media.map((m) => ({ id: m.id, comments_count: m.comments_count, caption: (m.caption || "").slice(0, 40) }));
          const { results: rules } = await env.DB.prepare("SELECT id, media_id, title, active, created_at FROM rules WHERE ig_id = ?").bind(a.ig_id).all();
          for (const r of rules) {
            const row = { ...r, created_at_iso: new Date(r.created_at * 1000).toISOString() };
            const st = r.media_id ? await env.DB.prepare("SELECT comments_count FROM media_state WHERE media_id = ?").bind(r.media_id).first() : null;
            row.stored_count = st ? st.comments_count : null;
            if (r.media_id) {
              try {
                row.comments = ((await ig.listComments(env, a.token, r.media_id)).data || []).map((c) => ({ id: c.id, at: c.timestamp, from: c.from, username: c.username, text: (c.text || "").slice(0, 40) }));
              } catch (e) { row.comments_error = e.message; }
            }
            acc.rules.push(row);
          }
        } catch (e) { acc.error = e.message; }
        out.push(acc);
      }
      const { results: sent } = await env.DB.prepare("SELECT comment_id, username, status, error, mode, source FROM sent ORDER BY created_at DESC LIMIT 10").all();
      return Response.json({ now: new Date().toISOString(), accounts: out, recent_sent: sent }, { headers: { "cache-control": "no-store" } });
    }


    return new Response("not found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    if (env.POLLING !== "off") ctx.waitUntil(pollAll(env).then((r) => r.length && console.log("poll", JSON.stringify(r))));
    // Shotgun ticket sync every 15 minutes.
    const minute = new Date(event.scheduledTime).getUTCMinutes();
    if (shotgunEnabled(env) && minute % 15 === 3) ctx.waitUntil(syncShotgun(env).then((r) => console.log("shotgun", JSON.stringify(r))).catch((e) => console.log("shotgun error", e.message)));
    // Hourly check is plenty; it only refreshes tokens close to expiring.
    if (new Date(event.scheduledTime).getUTCMinutes() === 7) ctx.waitUntil(refreshTokens(env));
    // Shop: clear out old stock holds once an hour.
    if (minute === 11) ctx.waitUntil(sweepHolds(env).catch((e) => console.log("sweep error", e.message)));
  },
};
