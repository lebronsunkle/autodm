// Admin pages for the shop: products, sizes and stock, photos, shipping, orders.
import { esc, now } from "./util.js";
import { page, fmtTime } from "./admin.js";
import { setSetting } from "./site.js";
import { ensureShop, loadProducts, shopSettings, cents, toCents, INTL_DEFAULT, stripeMode, imgUrl } from "./shop.js";

const MAX_IMG = 1_400_000; // base64 chars; D1 rows top out at 2MB

const slugify = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60);

// "S | 10", "XL | 4 | 32", "One size" (no stock = unlimited)
function parseSizes(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const [label, stock, price] = line.split("|").map((x) => x.trim());
    if (!label) continue;
    out.push({
      label: label.slice(0, 40),
      stock: stock === undefined || stock === "" ? null : Math.max(0, Math.round(Number(stock)) || 0),
      price: price ? toCents(price) : null,
    });
  }
  return out;
}

const sizesText = (variants) => variants.map((v) => [v.label, v.stock ?? "", v.price != null ? (v.price / 100).toString() : ""].join(" | ").replace(/( \| )+$/, "")).join("\n");

async function b64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function stripeBanner(env) {
  const mode = stripeMode(env);
  if (mode === "live") return `<span class="pill on">Stripe live</span>`;
  if (mode === "test") return `<span class="pill warn">Stripe test mode</span>`;
  return `<span class="pill warn">Stripe not connected</span>`;
}

async function shopHome(env, msg) {
  await ensureShop(env);
  const products = await loadProducts(env, { onlyLive: false });
  const st = await shopSettings(env);
  const toShip = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'").first();
  const rows = products.map((p) => {
    const stock = p.variants.map((v) => `${esc(v.label)}: ${v.stock === null ? "∞" : v.stock}${v.held ? ` (${v.held} at checkout)` : ""}`).join(" · ");
    return `<div class="rule row">
      ${p.imageIds[0] ? `<img class="thumb" src="${imgUrl(p.imageIds[0], 200)}" alt="">` : `<div class="thumb"></div>`}
      <div class="grow"><div class="row"><b>${esc(p.title)}</b> <span class="pill ${p.active ? "on" : ""}">${p.active ? "Live" : "Hidden"}</span>${p.soldOut ? `<span class="pill warn">Sold out</span>` : ""}</div>
        <div class="muted small">${p.priceVaries ? "from " : ""}${cents(p.fromPrice)} · ${stock || "no sizes yet"}</div></div>
      <div class="row"><a class="btn ghost sm" href="/shop/${esc(p.slug)}" target="_blank">View</a><a class="btn sm" href="/admin/shop/${p.id}">Edit</a>
      <form class="inline" method="post" action="/admin/shop/${p.id}/toggle"><button class="btn ghost sm">${p.active ? "Hide" : "Show"}</button></form></div></div>`;
  }).join("");
  return page("Shop", `
    <p><a href="/admin">← Auto DM</a></p>
    <div class="row"><h1 class="grow">Shop</h1>${stripeBanner(env)}<a class="btn ghost sm" href="/shop" target="_blank">View shop</a></div>
    ${msg ? `<div class="card ok">${esc(msg)}</div>` : ""}
    ${stripeMode(env) === "off" ? `<div class="card"><b>Connect Stripe to take payments</b><p class="small muted">Products show on the site, but checkout stays closed until the STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET secrets are set. Webhook URL: <code>https://deepsteppe.com/shop/stripe-webhook</code></p></div>` : ""}
    <div class="card row"><div class="grow"><b>Orders</b><div class="muted small">${toShip.n} to ship</div></div><a class="btn sm" href="/admin/shop/orders">Open orders</a></div>
    <div class="card"><div class="row"><h2 class="grow">Products</h2><a class="btn sm" href="/admin/shop/new">Add product</a></div>
      ${rows || `<p class="muted">No products yet.</p>`}</div>
    <form class="card" method="post" action="/admin/shop/settings">
      <h2>Shipping</h2><p class="small muted">Flat rates in dollars: the first item, then each extra item in the same order.</p>
      <div class="two"><div><label>US, first item</label><input name="us_first" value="${st.usFirst / 100}"></div><div><label>US, each extra item</label><input name="us_extra" value="${st.usExtra / 100}"></div></div>
      <div class="two"><div><label>Worldwide, first item</label><input name="intl_first" value="${st.intlFirst / 100}"></div><div><label>Worldwide, each extra item</label><input name="intl_extra" value="${st.intlExtra / 100}"></div></div>
      <label>Countries the worldwide rate ships to (2 letter codes; blank resets to the default list)</label>
      <textarea name="intl_countries" rows="3">${esc(st.intlCountries.join(" "))}</textarea>
      <label>Ships on or around (shows on product pages, the bag, Stripe checkout and the thank you page; blank hides it)</label><input name="ships" value="${esc(st.ships)}" placeholder="December 14">
      <label>Section title on the site</label><input name="title" value="${esc(st.title)}">
      <p><button class="btn sm">Save shipping</button></p>
    </form>`);
}

async function productForm(env, p) {
  const isNew = !p;
  p = p || { title: "", slug: "", description: "", price: null, active: 1, position: 0, variants: [], imageIds: [] };
  const sizes = isNew ? "S | 10\nM | 10\nL | 10\nXL | 10" : sizesText(p.variants);
  return page(isNew ? "Add product" : `Edit ${p.title}`, `
    <p><a href="/admin/shop">← Shop</a></p><h1>${isNew ? "Add product" : esc(p.title)}</h1>
    <form class="card" method="post" action="/admin/shop/save" enctype="multipart/form-data" id="pf">
      ${isNew ? "" : `<input type="hidden" name="id" value="${p.id}">`}
      <div class="two"><div><label>Title</label><input name="title" required value="${esc(p.title)}" placeholder="Deep Steppe Ritual Tee"></div>
      <div><label>Price (dollars)</label><input name="price" required inputmode="decimal" value="${p.price != null ? p.price / 100 : ""}" placeholder="35"></div></div>
      <label>Link name (deepsteppe.com/shop/<b>this</b>; made from the title if blank)</label><input name="slug" value="${esc(p.slug)}" placeholder="ritual-tee">
      <label>Description</label><textarea name="description" rows="4" placeholder="Heavyweight black tee, satin silver print front and back. Printed in LA.">${esc(p.description)}</textarea>
      <label>Sizes and stock, one per line: Size | how many | price if different. Leave the number off for no limit. One size items: just write One size | 50</label>
      <textarea name="sizes" rows="5">${esc(sizes)}</textarea>
      <label>Photos (first one is the cover)</label>
      ${p.imageIds.length ? `<div class="grid" style="margin-bottom:10px">${p.imageIds.map((id, i) => `<div><img src="${imgUrl(id, 200)}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px">
        <label style="color:var(--text);margin:6px 0 0"><input type="radio" name="cover" value="${id}" ${i === 0 ? "checked" : ""}> Cover</label>
        <label style="color:var(--text);margin:4px 0 0"><input type="checkbox" name="remove_img" value="${id}"> Remove</label></div>`).join("")}</div>` : ""}
      <input type="file" name="photos" accept="image/*" multiple id="photos">
      <p class="small muted" id="photo-note">Photos are resized to 1600px before upload.</p>
      <div class="two"><div><label>Order on the site (lower shows first)</label><input name="position" type="number" value="${p.position || 0}"></div>
      <div><label>&nbsp;</label><label style="color:var(--text)"><input type="checkbox" name="active" value="1" ${p.active ? "checked" : ""}> Live on the site</label></div></div>
      <p class="row" style="margin-top:16px"><button class="btn">${isNew ? "Add product" : "Save"}</button></p>
    </form>
    ${isNew ? "" : `<form method="post" action="/admin/shop/${p.id}/delete" onsubmit="return confirm('Delete this product? Past orders keep their details.')"><button class="btn danger sm">Delete product</button></form>`}
    <script>
    (function(){
      const input=document.getElementById('photos'),note=document.getElementById('photo-note'),form=document.getElementById('pf');
      let busy=false;
      function shrink(file){return new Promise((ok)=>{const img=new Image();img.onload=()=>{const max=1600,sc=Math.min(1,max/Math.max(img.width,img.height));
        const c=document.createElement('canvas');c.width=Math.round(img.width*sc);c.height=Math.round(img.height*sc);c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        c.toBlob((b)=>{URL.revokeObjectURL(img.src);ok(b?new File([b],file.name.replace(/\\.\\w+$/,'')+'.jpg',{type:'image/jpeg'}):file)},'image/jpeg',.86)};
        img.onerror=()=>ok(file);img.src=URL.createObjectURL(file)})}
      input.addEventListener('change',async()=>{if(!input.files.length||typeof DataTransfer==='undefined')return;busy=true;note.textContent='Resizing photos...';
        const dt=new DataTransfer();for(const f of input.files)dt.items.add(await shrink(f));input.files=dt.files;busy=false;note.textContent=dt.files.length+' photo(s) ready';});
      form.addEventListener('submit',(e)=>{if(busy){e.preventDefault();note.textContent='Still resizing, one sec...'}});
    })();
    </script>`);
}

async function saveProduct(env, form) {
  await ensureShop(env);
  const id = form.get("id") ? Number(form.get("id")) : null;
  const title = String(form.get("title") || "").trim().slice(0, 120);
  const price = toCents(form.get("price"));
  if (!title || price === null) return { error: "A title and a price are needed." };
  let slug = slugify(form.get("slug") || title) || `item-${now()}`;
  const clash = await env.DB.prepare("SELECT id FROM products WHERE slug = ? AND id != ?").bind(slug, id || 0).first();
  if (clash) slug = `${slug}-${now().toString(36).slice(-4)}`;
  const description = String(form.get("description") || "").trim().slice(0, 4000);
  const active = form.get("active") ? 1 : 0;
  const position = Math.round(Number(form.get("position")) || 0);
  const sizes = parseSizes(form.get("sizes"));
  if (!sizes.length) sizes.push({ label: "One size", stock: null, price: null });

  let pid = id;
  if (id) {
    await env.DB.prepare("UPDATE products SET slug=?, title=?, description=?, price=?, active=?, position=? WHERE id=?").bind(slug, title, description, price, active, position, id).run();
  } else {
    const r = await env.DB.prepare("INSERT INTO products (slug, title, description, price, images, active, position, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(slug, title, description, price, "", active, position, now()).run();
    pid = r.meta.last_row_id;
  }

  // Sizes: match by label so a size keeps its id (bags and open checkouts point at it).
  const existing = (await env.DB.prepare("SELECT * FROM variants WHERE product_id = ?").bind(pid).all()).results;
  const stmts = [];
  const keep = new Set();
  sizes.forEach((s, i) => {
    const old = existing.find((v) => v.label.toLowerCase() === s.label.toLowerCase());
    if (old) { keep.add(old.id); stmts.push(env.DB.prepare("UPDATE variants SET label=?, stock=?, price=?, position=?, active=1 WHERE id=?").bind(s.label, s.stock, s.price, i, old.id)); }
    else stmts.push(env.DB.prepare("INSERT INTO variants (product_id, label, stock, price, position, active) VALUES (?,?,?,?,?,1)").bind(pid, s.label, s.stock, s.price, i));
  });
  for (const v of existing) if (!keep.has(v.id)) stmts.push(env.DB.prepare("UPDATE variants SET active = 0 WHERE id = ?").bind(v.id));

  // Photos
  const cur = await env.DB.prepare("SELECT images FROM products WHERE id = ?").bind(pid).first();
  let imgs = String(cur?.images || "").split(",").filter(Boolean).map(Number);
  const remove = new Set(form.getAll("remove_img").map(Number));
  imgs = imgs.filter((x) => !remove.has(x));
  for (const x of remove) stmts.push(env.DB.prepare("DELETE FROM shop_images WHERE id = ? AND product_id = ?").bind(x, pid));
  const cover = Number(form.get("cover"));
  if (cover && imgs.includes(cover)) imgs = [cover, ...imgs.filter((x) => x !== cover)];
  let skipped = 0;
  for (const f of form.getAll("photos")) {
    if (!f || typeof f === "string" || !f.size) continue;
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(f.type)) { skipped++; continue; }
    const data = await b64(f);
    if (data.length > MAX_IMG) { skipped++; continue; }
    const r = await env.DB.prepare("INSERT INTO shop_images (product_id, mime, data, created_at) VALUES (?,?,?,?)").bind(pid, f.type, data, now()).run();
    imgs.push(r.meta.last_row_id);
  }
  stmts.push(env.DB.prepare("UPDATE products SET images = ? WHERE id = ?").bind(imgs.join(","), pid));
  await env.DB.batch(stmts);
  return { id: pid, msg: `Saved ${title}.${skipped ? ` ${skipped} photo(s) were skipped (too big or not an image).` : ""}` };
}

const addr = (o) => [o.ship_line1, o.ship_line2, [o.ship_city, o.ship_state, o.ship_zip].filter(Boolean).join(" "), o.ship_country].filter(Boolean).map(esc).join("<br>");
const itemsText = (o) => JSON.parse(o.items || "[]").map((i) => `${i.qty} x ${i.title}${/^(one size|os|default)?$/i.test(i.label) ? "" : ` (${i.label})`}`).join(", ");

async function ordersPage(env, url) {
  await ensureShop(env);
  const status = ["paid", "shipped", "refunded", "all"].includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "paid";
  const rows = (await env.DB.prepare(`SELECT * FROM orders ${status === "all" ? "" : "WHERE status = ?"} ORDER BY created_at ${status === "paid" ? "ASC" : "DESC"} LIMIT 300`)
    .bind(...(status === "all" ? [] : [status])).all()).results;
  const tabs = [["paid", "To ship"], ["shipped", "Shipped"], ["refunded", "Refunded"], ["all", "All"]]
    .map(([k, l]) => `<a class="btn ${k === status ? "" : "ghost"} sm" href="/admin/shop/orders?status=${k}">${l}</a>`).join(" ");
  const list = rows.map((o) => `<tr>
      <td>${fmtTime(env, o.created_at)}<div class="muted small">#${o.id}${o.campaign ? ` · DM: ${esc(o.campaign)}` : ""}</div></td>
      <td><b>${esc(o.ship_name || o.name)}</b><div class="small">${addr(o)}</div><div class="muted small">${esc(o.email)}${o.phone ? ` · ${esc(o.phone)}` : ""}</div></td>
      <td>${esc(itemsText(o))}<div class="muted small">${cents(o.total)} paid${o.shipping ? `, ${cents(o.shipping)} shipping` : ""}${o.discount ? `, ${cents(o.discount)} off` : ""}</div></td>
      <td>${o.status === "paid" ? `<form method="post" action="/admin/shop/orders/${o.id}/ship"><input name="tracking" placeholder="Tracking (optional)" style="margin-bottom:6px"><button class="btn sm">Mark shipped</button></form>`
        : o.status === "shipped" ? `<span class="ok">Shipped</span>${o.tracking ? `<div class="small">${esc(o.tracking)}</div>` : ""}<form method="post" action="/admin/shop/orders/${o.id}/unship"><button class="btn ghost sm" style="margin-top:6px">Undo</button></form>`
        : `<span class="fail">Refunded</span>`}</td></tr>`).join("");
  return page("Orders", `
    <p><a href="/admin/shop">← Shop</a></p>
    <div class="row"><h1 class="grow">Orders</h1>${rows.length && status === "paid" ? `<a class="btn ghost sm" href="/admin/shop/orders.csv?status=paid">Addresses CSV for labels</a>` : ""}</div>
    <p class="row">${tabs}</p>
    <div class="card">${rows.length ? `<table><tr><th>When</th><th>Ship to</th><th>Items</th><th></th></tr>${list}</table>` : `<p class="muted">Nothing here.</p>`}</div>
    <p class="small muted">Refunds: do them in the Stripe dashboard; the order flips to Refunded here on its own.</p>`);
}

async function ordersCsv(env, url) {
  await ensureShop(env);
  const status = url.searchParams.get("status") || "paid";
  const rows = (await env.DB.prepare("SELECT * FROM orders WHERE status = ? ORDER BY created_at").bind(status).all()).results;
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  // Column names Pirate Ship and most label tools pick up on their own.
  const head = ["Order ID", "Name", "Address", "Address Line 2", "City", "State", "Zipcode", "Country", "Email", "Phone", "Items", "Total"];
  const lines = rows.map((o) => [o.id, o.ship_name || o.name, o.ship_line1, o.ship_line2, o.ship_city, o.ship_state, o.ship_zip, o.ship_country, o.email, o.phone, itemsText(o), (o.total || 0) / 100].map(q).join(","));
  return new Response([head.map(q).join(","), ...lines].join("\n"), { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename="deep-steppe-orders-${status}.csv"` } });
}

export async function shopCard(env) {
  try {
    await ensureShop(env);
    const p = await env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE active = 1").first();
    const o = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'").first();
    return `<div class="card row"><div class="grow"><b>Shop</b> ${stripeBanner(env)}<div class="muted small">${p.n} product${p.n === 1 ? "" : "s"} live · ${o.n} order${o.n === 1 ? "" : "s"} to ship</div></div>
      <a class="btn sm" href="/admin/shop">Open shop</a></div>`;
  } catch (e) {
    return "";
  }
}

export async function handleShopAdmin(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  const go = (to, msg) => new Response(null, { status: 303, headers: { location: `${to}${msg ? `?msg=${encodeURIComponent(msg)}` : ""}` } });
  let m;
  if (path === "/admin/shop" && method === "GET") return shopHome(env, url.searchParams.get("msg"));
  if (path === "/admin/shop/new" && method === "GET") return productForm(env, null);
  if (path === "/admin/shop/orders" && method === "GET") return ordersPage(env, url);
  if (path === "/admin/shop/orders.csv" && method === "GET") return ordersCsv(env, url);
  if (path === "/admin/shop/save" && method === "POST") {
    const r = await saveProduct(env, await request.formData());
    if (r.error) return go("/admin/shop", r.error);
    return go("/admin/shop", r.msg);
  }
  if (path === "/admin/shop/settings" && method === "POST") {
    const f = await request.formData();
    for (const [field, key] of [["us_first", "shop_us_first"], ["us_extra", "shop_us_extra"], ["intl_first", "shop_intl_first"], ["intl_extra", "shop_intl_extra"]]) {
      const c = toCents(f.get(field));
      if (c !== null) await setSetting(env, key, String(c / 100));
    }
    const countries = String(f.get("intl_countries") || "").toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{2}$/.test(c) && c !== "US");
    await setSetting(env, "shop_intl_countries", countries.length ? countries.join(" ") : INTL_DEFAULT);
    await setSetting(env, "shop_title", String(f.get("title") || "").trim().slice(0, 40));
    await setSetting(env, "shop_ships", String(f.get("ships") || "").trim().slice(0, 60));
    return go("/admin/shop", "Shipping saved");
  }
  if ((m = path.match(/^\/admin\/shop\/(\d+)$/)) && method === "GET") {
    const [p] = await loadProducts(env, { onlyLive: false, id: Number(m[1]) });
    return p ? productForm(env, p) : go("/admin/shop", "That product is gone");
  }
  if ((m = path.match(/^\/admin\/shop\/(\d+)\/toggle$/)) && method === "POST") {
    await ensureShop(env);
    await env.DB.prepare("UPDATE products SET active = 1 - active WHERE id = ?").bind(m[1]).run();
    return go("/admin/shop");
  }
  if ((m = path.match(/^\/admin\/shop\/(\d+)\/delete$/)) && method === "POST") {
    await ensureShop(env);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM products WHERE id = ?").bind(m[1]),
      env.DB.prepare("UPDATE variants SET active = 0 WHERE product_id = ?").bind(m[1]),
      env.DB.prepare("DELETE FROM shop_images WHERE product_id = ?").bind(m[1]),
    ]);
    return go("/admin/shop", "Deleted");
  }
  if ((m = path.match(/^\/admin\/shop\/orders\/(\d+)\/(ship|unship)$/)) && method === "POST") {
    await ensureShop(env);
    if (m[2] === "ship") {
      const f = await request.formData();
      await env.DB.prepare("UPDATE orders SET status = 'shipped', tracking = ?, shipped_at = ? WHERE id = ? AND status = 'paid'").bind(String(f.get("tracking") || "").trim().slice(0, 80) || null, now(), m[1]).run();
    } else {
      await env.DB.prepare("UPDATE orders SET status = 'paid', shipped_at = NULL WHERE id = ? AND status = 'shipped'").bind(m[1]).run();
    }
    return go(`/admin/shop/orders${m[2] === "unship" ? "?status=shipped" : ""}`);
  }
  return null;
}
