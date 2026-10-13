// Thin wrapper around the Instagram API (Instagram Login flavor).
// Hosts are configurable so local tests can point at a mock server.

export const SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
];

function graph(env, path) {
  return `${env.GRAPH_HOST}/${env.GRAPH_VERSION}${path}`;
}

async function call(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok || data.error) {
    const msg = data.error?.message || data.error_message || text.slice(0, 300);
    throw new Error(`Instagram API ${res.status}: ${msg}`);
  }
  return data;
}

const q = (params) => new URLSearchParams(params).toString();

export function authorizeUrl(env, state) {
  return `${env.IG_AUTH_URL}?${q({
    client_id: env.IG_APP_ID,
    redirect_uri: `${env.PUBLIC_URL}/oauth/callback`,
    response_type: "code",
    scope: SCOPES.join(","),
    state,
    enable_fb_login: "0",
    force_reauth: "true",
  })}`;
}

export async function exchangeCode(env, code) {
  const body = new URLSearchParams({
    client_id: env.IG_APP_ID,
    client_secret: env.IG_APP_SECRET,
    grant_type: "authorization_code",
    redirect_uri: `${env.PUBLIC_URL}/oauth/callback`,
    code: code.replace(/#_$/, ""),
  });
  const short = await call(`${env.IG_OAUTH_HOST}/oauth/access_token`, { method: "POST", body });
  const long = await call(
    `${env.GRAPH_HOST}/access_token?${q({ grant_type: "ig_exchange_token", client_secret: env.IG_APP_SECRET, access_token: short.access_token })}`
  );
  return { token: long.access_token, expiresIn: long.expires_in || 5184000 };
}

export function refreshToken(env, token) {
  return call(`${env.GRAPH_HOST}/refresh_access_token?${q({ grant_type: "ig_refresh_token", access_token: token })}`);
}

export function getMe(env, token) {
  return call(graph(env, `/me?${q({ fields: "user_id,username,name,profile_picture_url", access_token: token })}`));
}

export function subscribe(env, token) {
  return call(graph(env, `/me/subscribed_apps?${q({ subscribed_fields: "comments,messages", access_token: token })}`), { method: "POST" });
}

export function listMedia(env, token, limit = 24) {
  return call(graph(env, `/me/media?${q({
    fields: "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,comments_count",
    limit: String(limit),
    access_token: token,
  })}`));
}

export function getMedia(env, token, mediaId) {
  return call(graph(env, `/${mediaId}?${q({ fields: "id,comments_count,timestamp", access_token: token })}`));
}

export function listComments(env, token, mediaId) {
  return call(graph(env, `/${mediaId}/comments?${q({ fields: "id,text,timestamp,from,username", limit: "50", access_token: token })}`));
}

// One private reply per comment, within 7 days of the comment.
export function privateReply(env, token, commentId, message) {
  if (typeof message === "string") message = { text: message };
  return call(graph(env, `/me/messages`), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ recipient: { comment_id: commentId }, message }),
  });
}

export function publicReply(env, token, commentId, message) {
  return call(graph(env, `/${commentId}/replies?${q({ message, access_token: token })}`), { method: "POST" });
}

// Normal DM. Only allowed within 24 hours of the fan's last message to us.
export function sendMessage(env, token, recipientId, text) {
  return call(graph(env, `/me/messages`), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ recipient: { id: recipientId }, message: { text: text.slice(0, 1000) } }),
  });
}

// Recent DM threads with their latest messages, used when webhooks aren't live yet.
export function listConversations(env, token) {
  return call(graph(env, `/me/conversations?${q({
    platform: "instagram",
    fields: "id,updated_time,messages.limit(5){id,from,message,created_time}",
    limit: "20",
    access_token: token,
  })}`));
}
