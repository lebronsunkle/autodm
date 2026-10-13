// Shotgun Tickets API sync (organizer token).
// Docs: https://shotguntheapp.notion.site/Tickets-API-2a2655f4cc2a80bfa811f3b93a889666
//
// Every ticket carries the utm_source the buyer arrived with. DM links to
// Shotgun are tagged utm_source=dm_<tracking name>, so each ticket with that
// tag is counted as a sale for that post. Refunded or canceled tickets are
// taken back out. A cursor ("after") means each run only fetches tickets that
// changed since the last one.

import { now } from "./util.js";

const COUNTED = new Set(["valid", "payment_plan_pending"]);

export function shotgunEnabled(env) {
  return !!(env.SHOTGUN_TOKEN && env.SHOTGUN_ORGANIZER_ID);
}

async function getSetting(env, key) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return r?.value ?? null;
}

async function setSetting(env, key, value) {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}

function firstUrl(env, after) {
  const u = new URL(`${env.SHOTGUN_API || "https://api.shotgun.live"}/tickets`);
  u.searchParams.set("organizer_id", env.SHOTGUN_ORGANIZER_ID);
  u.searchParams.set("include_cohosted_events", "1");
  if (after) u.searchParams.set("after", after);
  return u.toString();
}

export async function syncShotgun(env, { maxPages = 20 } = {}) {
  if (!shotgunEnabled(env)) return { ok: false, reason: "Shotgun not set up" };

  // Map every tag we might see to its post.
  const { results: rules } = await env.DB.prepare("SELECT id, slug FROM rules").all();
  const bySlug = new Map();
  for (const r of rules) {
    bySlug.set(r.slug.toLowerCase(), r.id);
    bySlug.set(`dm_${r.slug}`.toLowerCase(), r.id);
  }

  let url = firstUrl(env, await getSetting(env, "shotgun_after"));
  let pages = 0, seen = 0, added = 0, removed = 0, cursor = null;

  while (url && pages < maxPages) {
    const res = await fetch(url, { headers: { authorization: `Bearer ${env.SHOTGUN_TOKEN}` } });
    if (!res.ok) throw new Error(`Shotgun API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    const tickets = body.data || [];
    pages++;
    seen += tickets.length;

    const stmts = [];
    const kinds = [];
    for (const t of tickets) {
      cursor = `${t.ticket_updated_at}_${t.ticket_id}`;
      const ruleId = bySlug.get(String(t.utm_source || "").trim().toLowerCase());
      if (!ruleId) continue;
      const ext = `shotgun:${t.ticket_id}`;
      if (COUNTED.has(t.ticket_status) && !t.ticket_canceled_at) {
        stmts.push(env.DB.prepare(
          "INSERT OR IGNORE INTO sales (rule_id, qty, amount, source, note, external_id, created_at) VALUES (?,?,?,?,?,?,?)"
        ).bind(ruleId, 1, (Number(t.deal_price) || 0) / 100, "shotgun", t.deal_title || null, ext, now()));
        kinds.push("add");
      } else {
        stmts.push(env.DB.prepare("DELETE FROM sales WHERE external_id = ?").bind(ext));
        kinds.push("remove");
      }
    }
    if (stmts.length) {
      const out = await env.DB.batch(stmts);
      out.forEach((o, i) => {
        if (!o.meta.changes) return;
        if (kinds[i] === "add") added++;
        else removed++;
      });
    }
    if (cursor) await setSetting(env, "shotgun_after", cursor);
    url = body.pagination?.next || null;
  }

  await setSetting(env, "shotgun_last_sync", String(now()));
  return { ok: true, pages, seen, added, removed };
}
