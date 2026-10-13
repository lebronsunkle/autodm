import http from "node:http";
const calls = [];
let convos = { data: [] };
let sgTickets = [];
const iso = (offsetSec) => new Date(Date.now() + offsetSec * 1000).toISOString().replace(/\.\d+Z$/, "+0000");
const media = [
  { id: "m1", caption: "DS009 preorder", permalink: "https://instagram.com/p/m1", thumbnail_url: "https://x/1.jpg", comments_count: 1, timestamp: iso(-3600) },
  { id: "m3", caption: "Guestlist night", permalink: "https://instagram.com/p/m3", media_url: "https://x/3.jpg", comments_count: 0, timestamp: iso(-9000) },
  { id: "m2", caption: "YOON tickets", permalink: "https://instagram.com/p/m2", media_url: "https://x/2.jpg", comments_count: 3, timestamp: iso(-7200) },
];
const comments = {
  m1: [{ id: "c_m1_poll", text: "fire", timestamp: iso(60), from: { id: "fan9", username: "fan9" } }],
  m2: [
    { id: "c_new", text: "need TICKETS", timestamp: iso(60), from: { id: "fan2", username: "fan2" } },
    { id: "c_new_nokw", text: "nice", timestamp: iso(60), from: { id: "fan3", username: "fan3" } },
    { id: "c_old", text: "tickets old", timestamp: iso(-86400), from: { id: "fan4", username: "fan4" } },
  ],
};
http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const u = new URL(req.url, "http://x");
  calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
  const send = (o, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  const p = u.pathname;
  if (p === "/__calls") return send(calls);
  if (p === "/__convos") { convos = JSON.parse(body); return send({ ok: true }); }
  if (p === "/v25.0/me/conversations") return send(convos);
  if (p === "/__sg") { sgTickets = JSON.parse(body); return send({ ok: true }); }
  if (p === "/tickets") {
    if (req.headers.authorization !== "Bearer sgtoken") return send({ error: "unauthorized" }, 401);
    if (u.searchParams.get("organizer_id") !== "173027") return send({ error: "bad organizer" }, 403);
    const key = (t) => `${t.ticket_updated_at}_${t.ticket_id}`;
    const after = u.searchParams.get("after");
    const list = sgTickets.slice().sort((a, b) => key(a).localeCompare(key(b))).filter((t) => !after || key(t) > after);
    const page = list.slice(0, 2);
    const next = list.length > 2 ? `http://127.0.0.1:9999/tickets?organizer_id=173027&after=${encodeURIComponent(key(page[1]))}` : null;
    return send({ params: {}, pagination: next ? { next } : {}, data: page });
  }
  if (p === "/oauth/access_token") return send({ access_token: "short", user_id: 123 });
  if (p === "/access_token") return send({ access_token: "LONG", token_type: "bearer", expires_in: 5184000 });
  if (p === "/refresh_access_token") return send({ access_token: "LONG2", expires_in: 5184000 });
  if (p === "/v25.0/me") return send({ user_id: "IG1", id: "appscoped", username: "deepsteppe", name: "Deep Steppe", profile_picture_url: "https://x/p.jpg" });
  if (p === "/v25.0/me/subscribed_apps") return send({ success: true });
  if (p === "/v25.0/me/media") return send({ data: media });
  if (p === "/v25.0/me/messages") {
    const b = JSON.parse(body);
    if (b.recipient.comment_id === "c_fail") return send({ error: { message: "(#10) outside window" } }, 400);
    return send({ recipient_id: "x", message_id: "mid" });
  }
  let m;
  if ((m = p.match(/^\/v25\.0\/([^/]+)\/comments$/))) return send({ data: comments[m[1]] || [] });
  if ((m = p.match(/^\/v25\.0\/([^/]+)\/replies$/))) return send({ id: "reply1" });
  if ((m = p.match(/^\/v25\.0\/([^/]+)$/))) return send(media.find((x) => x.id === m[1]) || {});
  send({ error: { message: "unknown " + p } }, 404);
}).listen(9999, () => console.log("mock on 9999"));
