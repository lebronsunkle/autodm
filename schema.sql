CREATE TABLE IF NOT EXISTS accounts (
  ig_id TEXT PRIMARY KEY,
  username TEXT,
  name TEXT,
  picture TEXT,
  token TEXT NOT NULL,
  token_expires INTEGER NOT NULL,
  connected_at INTEGER NOT NULL
);

-- One rule per post (or one "any post" rule per account when media_id is NULL).
-- kind: release | tickets | guestlist | link
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ig_id TEXT NOT NULL,
  media_id TEXT,
  permalink TEXT,
  thumb TEXT,
  caption TEXT,
  kind TEXT NOT NULL DEFAULT 'link',
  slug TEXT NOT NULL,
  title TEXT,
  details TEXT,
  links TEXT,                 -- one per line: "Label | https://url"
  note TEXT,                  -- urgency line, e.g. "Tier 2 almost gone"
  dm_text TEXT,               -- optional intro line
  public_reply TEXT,          -- optional; one variation per line
  keyword TEXT,               -- optional; comma separated
  capacity INTEGER,           -- guestlist spots (a +1 uses a spot)
  plus_ones INTEGER NOT NULL DEFAULT 0,
  sold_out INTEGER NOT NULL DEFAULT 0,
  sold_out_text TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rules_by_account ON rules (ig_id, media_id);

CREATE TABLE IF NOT EXISTS links (
  code TEXT PRIMARY KEY,
  rule_id INTEGER NOT NULL,
  label TEXT,
  url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS links_by_rule ON links (rule_id);

CREATE TABLE IF NOT EXISTS media_state (
  media_id TEXT PRIMARY KEY,
  ig_id TEXT NOT NULL,
  comments_count INTEGER NOT NULL DEFAULT 0
);

-- Every comment we acted on. ref is a short code baked into tracked links.
CREATE TABLE IF NOT EXISTS sent (
  comment_id TEXT PRIMARY KEY,
  ig_id TEXT NOT NULL,
  media_id TEXT,
  rule_id INTEGER,
  fan_id TEXT,
  username TEXT,
  text TEXT,
  ref TEXT,
  mode TEXT,
  source TEXT,
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sent_by_time ON sent (created_at);
CREATE INDEX IF NOT EXISTS sent_by_rule ON sent (rule_id);
CREATE INDEX IF NOT EXISTS sent_by_ref ON sent (ref);

CREATE TABLE IF NOT EXISTS clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  rule_id INTEGER NOT NULL,
  ref TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS clicks_by_rule ON clicks (rule_id);

-- A fan we are waiting on in DMs (their name for the guestlist, or an email).
CREATE TABLE IF NOT EXISTS convos (
  ig_id TEXT NOT NULL,
  fan_id TEXT NOT NULL,
  username TEXT,
  rule_id INTEGER NOT NULL,
  state TEXT NOT NULL,        -- awaiting_name | awaiting_email
  tries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (ig_id, fan_id)
);

CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER NOT NULL,
  fan_id TEXT,
  username TEXT,
  name TEXT NOT NULL,
  plus_one TEXT,
  spots INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,       -- confirmed | waitlist
  checked_in INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (rule_id, fan_id)
);

CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER NOT NULL,
  fan_id TEXT,
  username TEXT,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (rule_id, fan_id)
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  amount REAL NOT NULL DEFAULT 0,
  source TEXT,
  note TEXT,
  external_id TEXT UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seen_messages (
  mid TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- Shop (also created on first use by ensureShop in src/shop.js)
CREATE TABLE IF NOT EXISTS products ( id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT, price INTEGER NOT NULL, images TEXT, active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS variants ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, label TEXT NOT NULL, stock INTEGER, price INTEGER, position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS variants_by_product ON variants (product_id);
CREATE TABLE IF NOT EXISTS shop_images ( id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER, mime TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS holds ( id INTEGER PRIMARY KEY AUTOINCREMENT, checkout TEXT NOT NULL, variant_id INTEGER NOT NULL, qty INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS holds_by_variant ON holds (variant_id, expires_at);
CREATE INDEX IF NOT EXISTS holds_by_checkout ON holds (checkout);
CREATE TABLE IF NOT EXISTS checkouts ( id TEXT PRIMARY KEY, session_id TEXT, items TEXT NOT NULL, region TEXT, campaign TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders ( id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT UNIQUE NOT NULL, payment_intent TEXT, checkout TEXT, email TEXT, name TEXT, phone TEXT, ship_name TEXT, ship_line1 TEXT, ship_line2 TEXT, ship_city TEXT, ship_state TEXT, ship_zip TEXT, ship_country TEXT, items TEXT NOT NULL, subtotal INTEGER, shipping INTEGER, discount INTEGER, total INTEGER, campaign TEXT, status TEXT NOT NULL DEFAULT 'paid', tracking TEXT, created_at INTEGER NOT NULL, shipped_at INTEGER);
CREATE INDEX IF NOT EXISTS orders_by_status ON orders (status, created_at);
