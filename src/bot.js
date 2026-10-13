import * as ig from "./ig.js";
import { now } from "./util.js";

const SEVEN_DAYS = 7 * 86400;

export const KINDS = {
  release: "Release",
  tickets: "Tickets",
  guestlist: "Guestlist",
  link: "Plain link",
};

export function randomCode(len = 6) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => abc[b % abc.length]).join("");
}

export function slugify(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `rule_${randomCode(4)}`;
}

// "Bandcamp | https://..." per line. A bare URL works too.
// Forgiving: "Bandcamp | https://...", "Bandcamp: https://...", "Bandcamp https://..."
// or just a URL, with or without https:// in front.
export function parseLinks(text) {
  return String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
    let m = line.match(/https?:\/\/\S+/i);
    let url = m ? m[0] : null;
    if (!url) {
      m = line.match(/(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?)/i);
      if (m) url = `https://${m[1]}`;
    }
    if (!url) return null;
    const label = line.replace(m[0], " ").replace(/[|:\s]+$/g, "").replace(/^[|:\s]+/g, "").replace(/\s+/g, " ").trim();
    return { label, url: url.replace(/[),.]+$/, "") };
  }).filter(Boolean);
}

// Keep tracked link codes stable when a rule is edited, so old DMs keep working.
export async function saveLinks(env, ruleId, linksText) {
  const wanted = parseLinks(linksText);
  const { results: existing } = await env.DB.prepare("SELECT * FROM links WHERE rule_id = ? ORDER BY position").bind(ruleId).all();
  const stmts = [];
  wanted.forEach((l, pos) => {
    const old = existing[pos];
    if (old) stmts.push(env.DB.prepare("UPDATE links SET label = ?, url = ?, position = ? WHERE code = ?").bind(l.label, l.url, pos, old.code));
    else stmts.push(env.DB.prepare("INSERT INTO links (code, rule_id, label, url, position) VALUES (?,?,?,?,?)").bind(randomCode(6), ruleId, l.label, l.url, pos));
  });
  // Extra old links are kept (old DMs still redirect) but moved out of the way.
  existing.slice(wanted.length).forEach((old, i) => stmts.push(env.DB.prepare("UPDATE links SET position = ? WHERE code = ?").bind(1000 + i, old.code)));
  if (stmts.length) await env.DB.batch(stmts);
}

export async function getLinks(env, ruleId) {
  const { results } = await env.DB.prepare("SELECT * FROM links WHERE rule_id = ? AND position < 1000 ORDER BY position").bind(ruleId).all();
  return results;
}

async function getAccount(env, igId) {
  return env.DB.prepare("SELECT * FROM accounts WHERE ig_id = ?").bind(igId).first();
}

// Post specific rule wins, otherwise the account's "any post" rule.
async function findRule(env, igId, mediaId) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM rules WHERE ig_id = ? AND active = 1 AND (media_id = ? OR media_id IS NULL) ORDER BY media_id IS NULL, id DESC"
  ).bind(igId, mediaId).all();
  return results[0] || null;
}

export async function spotsUsed(env, ruleId) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(spots),0) AS n FROM guests WHERE rule_id = ? AND status = 'confirmed'").bind(ruleId).first();
  return r.n;
}

export async function ruleMode(env, rule) {
  if (rule.sold_out) return "sold_out";
  if (rule.kind === "guestlist") {
    if (rule.capacity && (await spotsUsed(env, rule.id)) >= rule.capacity) return "full";
    return "guestlist";
  }
  return "links";
}

function keywordMatches(rule, text) {
  const kw = (rule.keyword || "").trim().toLowerCase();
  if (!kw) return true;
  return kw.split(",").map((k) => k.trim()).filter(Boolean).some((k) => (text || "").toLowerCase().includes(k));
}

function pickVariant(text) {
  const lines = (text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[Math.floor(Math.random() * lines.length)] : null;
}

const join = (...parts) => parts.filter((p) => p && String(p).trim()).join("\n\n");

function defaultIntro(rule) {
  const t = rule.title || "this";
  if (rule.kind === "release") return `Here's ${t} 🔥`;
  if (rule.kind === "tickets") return `Here are tickets for ${t} 🎟️`;
  if (rule.kind === "guestlist") return `Want on the guestlist for ${t}?`;
  return "Here's the link 🔗";
}

/** The DM a fan gets after commenting. mode comes from ruleMode(). */
// Links go out as tappable buttons (up to 3) so the fan sees "Bandcamp",
// not our tracking address. composeMessage builds the Instagram message;
// composeDm is the plain text version (fallback, and the admin preview).
// Tracked links go through our own domain (deepsteppe.com/go/...), which looks
// cleaner to fans and to Instagram's spam filters than a workers.dev address.
// LINK_URL can override it; the Instagram login still uses PUBLIC_URL.
export function linkBase(env) {
  return (env.LINK_URL || "https://deepsteppe.com").replace(/\/$/, "");
}

// Meta requires automated chats to say they're automated. Each account gets a
// short sign off line under its first DM, editable in the admin page.
export function defaultSignoff(account) {
  const name = account?.name || (account?.username ? `@${account.username}` : "us");
  return `Sent automatically by ${name}`;
}

export async function getSignoff(env, account) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`signoff_${account.ig_id}`).first();
  return r && r.value ? r.value : defaultSignoff(account);
}

export function composeMessage(env, rule, links, ref, mode) {
  if (mode !== "links" || !links.length) return { text: composeDm(env, rule, links, ref, mode) };
  const intro = rule.dm_text?.trim() || defaultIntro(rule);
  const url = (l) => `${linkBase(env)}/go/${l.code}${ref ? `/${ref}` : ""}`;
  const buttons = links.slice(0, 3).map((l) => ({ type: "web_url", url: url(l), title: (l.label || "Get it here").slice(0, 20) }));
  const extra = links.slice(3).map((l) => (l.label ? `${l.label}: ${url(l)}` : url(l))).join("\n");
  const text = join(join(intro, rule.details, rule.note, extra).slice(0, 600), rule._signoff);
  return { attachment: { type: "template", payload: { template_type: "button", text, buttons } } };
}

export function composeDm(env, rule, links, ref, mode) {
  const title = rule.title || "this";
  if (mode === "sold_out" || mode === "full") {
    const head = rule.sold_out_text?.trim() || (mode === "full" ? `The guestlist for ${title} is full 😭` : `${title} is sold out 😭`);
    return join(join(head, "Reply with your email and we'll hit you first if more drop.").slice(0, 940), rule._signoff);
  }
  const intro = rule.dm_text?.trim() || defaultIntro(rule);
  if (mode === "guestlist") {
    const ask = rule.plus_ones
      ? "Reply here with your full name and you're on. Bringing a +1? Add their name after a comma."
      : "Reply here with your full name and you're on.";
    return join(join(intro, rule.details, rule.note, ask).slice(0, 940), rule._signoff);
  }
  const linkLines = links.map((l) => {
    const url = `${linkBase(env)}/go/${l.code}${ref ? `/${ref}` : ""}`;
    return l.label ? `${l.label}: ${url}` : url;
  }).join("\n");
  return join(join(intro, rule.details, rule.note, linkLines).slice(0, 940), rule._signoff);
}

/**
 * Handle one comment. Safe to call twice for the same comment (webhook retry,
 * webhook plus polling): the sent table claims each comment exactly once.
 */
export async function handleComment(env, { igId, commentId, mediaId, fromId, fromUsername, text, timestamp, parentId }, source) {
  if (!commentId || !mediaId) return "skip:missing";
  if (parentId) return "skip:reply_thread";

  const account = await getAccount(env, igId);
  if (!account) return "skip:unknown_account";
  if (fromId === igId || (fromUsername && fromUsername === account.username)) return "skip:own_comment";
  if (timestamp && now() - timestamp > SEVEN_DAYS) return "skip:too_old";

  const rule = await findRule(env, igId, mediaId);
  if (!rule) return "skip:no_rule";
  if (source === "poll" && timestamp && timestamp < rule.created_at) return "skip:before_rule";
  if (!keywordMatches(rule, text)) return "skip:keyword";

  // One DM per fan per post, even if they comment five times.
  if (fromId) {
    const already = await env.DB.prepare("SELECT 1 FROM sent WHERE rule_id = ? AND fan_id = ? AND status = 'sent' LIMIT 1").bind(rule.id, fromId).first();
    if (already) return "skip:already_sent_to_fan";
  }

  rule._signoff = await getSignoff(env, account);
  const mode = await ruleMode(env, rule);
  const ref = randomCode(6);
  const claim = await env.DB.prepare(
    "INSERT OR IGNORE INTO sent (comment_id, ig_id, media_id, rule_id, fan_id, username, text, ref, mode, source, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(commentId, igId, mediaId, rule.id, fromId || null, fromUsername || null, (text || "").slice(0, 500), ref, mode, source, "pending", now()).run();
  if (!claim.meta.changes) return "skip:duplicate";

  let status = "sent";
  let error = null;
  try {
    const links = mode === "links" ? await getLinks(env, rule.id) : [];
    try {
      await ig.privateReply(env, account.token, commentId, composeMessage(env, rule, links, ref, mode));
    } catch (e) {
      // If Instagram refuses the button version, send plain text instead.
      if (mode !== "links" || !links.length) throw e;
      await ig.privateReply(env, account.token, commentId, { text: composeDm(env, rule, links, ref, mode) });
    }
  } catch (e) {
    status = "failed";
    error = String(e.message || e).slice(0, 500);
  }

  // Remember we're waiting on this fan's reply in DMs.
  if (status === "sent" && mode !== "links" && fromId) {
    await env.DB.prepare(
      `INSERT INTO convos (ig_id, fan_id, username, rule_id, state, tries, created_at, expires_at) VALUES (?,?,?,?,?,0,?,?)
       ON CONFLICT(ig_id, fan_id) DO UPDATE SET username=excluded.username, rule_id=excluded.rule_id, state=excluded.state, tries=0, created_at=excluded.created_at, expires_at=excluded.expires_at`
    ).bind(igId, fromId, fromUsername || null, rule.id, mode === "guestlist" ? "awaiting_name" : "awaiting_email", now(), now() + SEVEN_DAYS).run();
  }

  const reply = pickVariant(rule.public_reply);
  if (reply && status === "sent") {
    try {
      await ig.publicReply(env, account.token, commentId, reply);
    } catch (e) {
      error = `public reply: ${String(e.message || e).slice(0, 400)}`;
    }
  }

  await env.DB.prepare("UPDATE sent SET status = ?, error = ? WHERE comment_id = ?").bind(status, error, commentId).run();
  return status;
}

function parseGuest(text, allowPlusOne) {
  const first = String(text || "").trim().split("\n")[0];
  const clean = (s) => s.replace(/\+\s*1\s*:?/gi, "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!allowPlusOne) return { name: clean(first), plusOne: null };
  const parts = first.split(/,|&|\band\b|\bplus\b|\+\s*1/i).map(clean).filter(Boolean);
  return { name: parts[0] || "", plusOne: parts.slice(1).join(" ") || null };
}

const EMAIL = /[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}/i;

/** A DM from a fan. Only acts if we're waiting on them for a name or an email. */
export async function handleMessage(env, { igId, senderId, username, text, mid, timestamp }, source) {
  if (!senderId || senderId === igId || !text) return "skip:empty";
  const account = await getAccount(env, igId);
  if (!account) return "skip:unknown_account";
  if (username && username === account.username) return "skip:own";

  let convo = await env.DB.prepare("SELECT * FROM convos WHERE ig_id = ? AND fan_id = ? AND expires_at > ?").bind(igId, senderId, now()).first();
  if (!convo && username) {
    convo = await env.DB.prepare("SELECT * FROM convos WHERE ig_id = ? AND username = ? AND expires_at > ?").bind(igId, username, now()).first();
  }
  if (!convo) return "skip:no_convo";
  if (timestamp && timestamp < convo.created_at) return "skip:before_convo";

  if (mid) {
    const seen = await env.DB.prepare("INSERT OR IGNORE INTO seen_messages (mid, created_at) VALUES (?,?)").bind(mid, now()).run();
    if (!seen.meta.changes) return "skip:duplicate";
  }

  const rule = await env.DB.prepare("SELECT * FROM rules WHERE id = ?").bind(convo.rule_id).first();
  const title = rule?.title || "the show";
  const reply = (msg) => ig.sendMessage(env, account.token, senderId, msg);
  const fanId = convo.fan_id;
  const user = username || convo.username;
  const endConvo = () => env.DB.prepare("DELETE FROM convos WHERE ig_id = ? AND fan_id = ?").bind(igId, fanId).run();

  if (!rule) { await endConvo(); return "skip:rule_gone"; }

  if (convo.state === "awaiting_name") {
    const { name, plusOne } = parseGuest(text, !!rule.plus_ones);
    if (name.length < 2) {
      if (convo.tries >= 2) { await endConvo(); return "gave_up"; }
      await env.DB.prepare("UPDATE convos SET tries = tries + 1 WHERE ig_id = ? AND fan_id = ?").bind(igId, fanId).run();
      await reply("Just need your full name to put you on the list 🙏");
      return "asked_again";
    }
    const spots = plusOne ? 2 : 1;
    const used = await spotsUsed(env, rule.id);
    const existing = await env.DB.prepare("SELECT spots FROM guests WHERE rule_id = ? AND fan_id = ? AND status = 'confirmed'").bind(rule.id, fanId).first();
    const room = !rule.capacity || used - (existing?.spots || 0) + spots <= rule.capacity;
    const status = rule.sold_out ? "waitlist" : room ? "confirmed" : "waitlist";
    await env.DB.prepare(
      `INSERT INTO guests (rule_id, fan_id, username, name, plus_one, spots, status, created_at) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(rule_id, fan_id) DO UPDATE SET name=excluded.name, plus_one=excluded.plus_one, spots=excluded.spots, status=excluded.status, username=excluded.username`
    ).bind(rule.id, fanId, user, name, plusOne, spots, status, now()).run();

    if (status === "confirmed") {
      await endConvo();
      await reply(join(`You're on the list for ${title}, ${name}${plusOne ? ` +1 ${plusOne}` : ""} ✅`, rule.details, "See you there!"));
      return "guest_confirmed";
    }
    await env.DB.prepare("UPDATE convos SET state = 'awaiting_email', tries = 0 WHERE ig_id = ? AND fan_id = ?").bind(igId, fanId).run();
    await reply(`The list just filled up 😭 You're on the waitlist for ${title}. Drop your email here and we'll let you know if a spot opens.`);
    return "guest_waitlisted";
  }

  if (convo.state === "awaiting_email") {
    const email = (text.match(EMAIL) || [])[0];
    if (!email) {
      if (convo.tries >= 2) { await endConvo(); return "gave_up"; }
      await env.DB.prepare("UPDATE convos SET tries = tries + 1 WHERE ig_id = ? AND fan_id = ?").bind(igId, fanId).run();
      await reply("Hmm, that doesn't look like an email. Try again?");
      return "asked_again";
    }
    await env.DB.prepare(
      `INSERT INTO waitlist (rule_id, fan_id, username, email, created_at) VALUES (?,?,?,?,?)
       ON CONFLICT(rule_id, fan_id) DO UPDATE SET email=excluded.email`
    ).bind(rule.id, fanId, user, email.toLowerCase(), now()).run();
    await endConvo();
    await reply(`Locked in ✅ We'll email ${email} first if more ${rule.kind === "release" ? "copies" : "spots"} drop for ${title}.`);
    return "waitlist_email";
  }
  return "skip:unknown_state";
}

export async function handleWebhook(env, payload) {
  const out = [];
  for (const entry of payload.entry || []) {
    const igId = String(entry.id);
    for (const change of entry.changes || []) {
      if (change.field !== "comments") continue;
      const v = change.value || {};
      out.push(await handleComment(env, {
        igId,
        commentId: v.id,
        mediaId: v.media?.id,
        fromId: v.from?.id,
        fromUsername: v.from?.username,
        text: v.text,
        parentId: v.parent_id,
        timestamp: entry.time ? Math.floor(Number(entry.time) > 1e12 ? Number(entry.time) / 1000 : Number(entry.time)) : null,
      }, "webhook"));
    }
    for (const m of entry.messaging || []) {
      if (!m.message || m.message.is_echo) continue;
      out.push(await handleMessage(env, {
        igId,
        senderId: m.sender?.id,
        text: m.message.text,
        mid: m.message.mid,
        timestamp: m.timestamp ? Math.floor(Number(m.timestamp) / 1000) : null,
      }, "webhook"));
    }
  }
  return out;
}

/**
 * Polling backup. Works before Meta approves webhooks and catches anything a
 * webhook missed. One API call per account per run, plus one per post whose
 * comment count changed, plus one when we're waiting on DM replies.
 */
export async function pollAll(env) {
  const { results: accounts } = await env.DB.prepare("SELECT * FROM accounts").all();
  const report = [];
  for (const account of accounts) {
    try { report.push(...(await pollComments(env, account))); } catch (e) { report.push(`error:${account.username}:${e.message}`); }
    try { report.push(...(await pollMessages(env, account))); } catch (e) { report.push(`error:${account.username}:dm:${e.message}`); }
  }
  return report;
}

async function pollComments(env, account) {
  const { results: rules } = await env.DB.prepare("SELECT * FROM rules WHERE ig_id = ? AND active = 1").bind(account.ig_id).all();
  if (!rules.length) return [];

  const hasDefault = rules.some((r) => r.media_id === null);
  const recent = (await ig.listMedia(env, account.token, 10)).data || [];
  const targets = new Map();
  recent.slice(0, hasDefault ? Number(env.DEFAULT_RULE_POSTS || 5) : 0).forEach((m) => targets.set(m.id, m.comments_count ?? 0));
  for (const r of rules) {
    if (!r.media_id || targets.has(r.media_id)) continue;
    const found = recent.find((m) => m.id === r.media_id);
    const m = found || (await ig.getMedia(env, account.token, r.media_id));
    targets.set(r.media_id, m.comments_count ?? 0);
  }

  const out = [];
  for (const [mediaId, count] of targets) {
    const prev = await env.DB.prepare("SELECT comments_count FROM media_state WHERE media_id = ?").bind(mediaId).first();
    if (prev && prev.comments_count === count) continue;
    const comments = (await ig.listComments(env, account.token, mediaId)).data || [];
    for (const c of comments) {
      out.push(await handleComment(env, {
        igId: account.ig_id,
        commentId: c.id,
        mediaId,
        fromId: c.from?.id,
        fromUsername: c.from?.username || c.username,
        text: c.text,
        timestamp: c.timestamp ? Math.floor(Date.parse(c.timestamp) / 1000) : null,
      }, "poll"));
    }
    // Instagram can report a count but hide the comments (app not live yet).
    // Don't remember the count then, so we look again on the next run.
    if (!comments.length && count > 0) { out.push(`hidden:${mediaId}:${count}`); continue; }
    await env.DB.prepare(
      "INSERT INTO media_state (media_id, ig_id, comments_count) VALUES (?,?,?) ON CONFLICT(media_id) DO UPDATE SET comments_count = excluded.comments_count"
    ).bind(mediaId, account.ig_id, count).run();
  }
  return out;
}

async function pollMessages(env, account) {
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM convos WHERE ig_id = ? AND expires_at > ?").bind(account.ig_id, now()).first();
  if (!waiting.n) return [];
  const convs = (await ig.listConversations(env, account.token)).data || [];
  const out = [];
  for (const conv of convs) {
    const msgs = [...(conv.messages?.data || [])].reverse(); // oldest first
    for (const m of msgs) {
      if (!m.from || m.from.id === account.ig_id || m.from.username === account.username) continue;
      out.push(await handleMessage(env, {
        igId: account.ig_id,
        senderId: m.from.id,
        username: m.from.username,
        text: m.message,
        mid: m.id,
        timestamp: m.created_time ? Math.floor(Date.parse(m.created_time) / 1000) : null,
      }, "poll"));
    }
  }
  return out.filter((r) => r !== "skip:no_convo" && r !== "skip:before_convo" && r !== "skip:duplicate");
}

// Long lived tokens last 60 days; refresh anything with under 20 days left.
export async function refreshTokens(env) {
  const { results } = await env.DB.prepare("SELECT * FROM accounts WHERE token_expires < ?").bind(now() + 20 * 86400).all();
  for (const a of results) {
    try {
      const r = await ig.refreshToken(env, a.token);
      await env.DB.prepare("UPDATE accounts SET token = ?, token_expires = ? WHERE ig_id = ?")
        .bind(r.access_token, now() + (r.expires_in || 5184000), a.ig_id).run();
    } catch (e) {
      console.log(`token refresh failed for ${a.username}: ${e.message}`);
    }
  }
  await env.DB.prepare("DELETE FROM seen_messages WHERE created_at < ?").bind(now() - 30 * 86400).run();
  await env.DB.prepare("DELETE FROM convos WHERE expires_at < ?").bind(now()).run();
}
