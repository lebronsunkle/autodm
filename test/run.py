import json, os, re, subprocess, time, hmac, hashlib, urllib.parse
import requests
S = requests.Session(); S.trust_env = False
B = "http://localhost:8787"; M = "http://127.0.0.1:9999"
results = []
def check(name, cond, extra=""):
    results.append(cond); print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra and not cond else ""))
def hook(payload):
    raw = json.dumps(payload)
    sig = hmac.new(b"testsecret", raw.encode(), hashlib.sha256).hexdigest()
    r = S.post(B + "/webhook", data=raw, headers={"x-hub-signature-256": "sha256=" + sig, "content-type": "application/json"})
    time.sleep(0.8); return r.status_code
def comment(cid, media, fan, text="yo"):
    return hook({"object": "instagram", "entry": [{"id": "IG1", "time": int(time.time()), "changes": [{"field": "comments", "value": {"from": {"id": fan, "username": fan}, "media": {"id": media}, "id": cid, "text": text}}]}]})
def dm(fan, text, mid):
    return hook({"object": "instagram", "entry": [{"id": "IG1", "time": int(time.time()), "messaging": [{"sender": {"id": fan}, "recipient": {"id": "IG1"}, "timestamp": int(time.time()*1000), "message": {"mid": mid, "text": text}}]}]})
def sends():
    out = []
    for c in S.get(M + "/__calls").json():
        if c["path"].endswith("/me/messages"):
            b = json.loads(c["body"]); out.append((b["recipient"].get("comment_id") or b["recipient"].get("id"), b["message"]["text"]))
    return out
last = lambda: sends()[-1]
def post_flash(url, **kw):
    r = S.post(url, allow_redirects=False, **kw)
    loc = r.headers.get("location", "")
    return urllib.parse.unquote(loc.split("msg=")[1]) if "msg=" in loc else r.text
def db(sql):
    o = subprocess.run(["npx", "wrangler", "d1", "execute", "autodm", "--local", "--json", "--command", sql], capture_output=True, text=True)
    return json.loads(o.stdout)[0]["results"]

lr = S.post(B + "/admin/login", data={"password": "pw123"}, allow_redirects=False)
S.headers["cookie"] = "autodm=" + lr.cookies.get("autodm")
loc = S.get(B + "/connect", allow_redirects=False).headers["location"]
state = urllib.parse.parse_qs(urllib.parse.urlparse(loc).query)["state"][0]
S.get(B + "/oauth/callback", params={"code": "abc#_", "state": state})
check("connected", "@deepsteppe" in S.get(B + "/admin").text)
check("form has kinds", "Guestlist" in S.get(B + "/admin/accounts/IG1/posts/m1").text)

r = S.post(B + "/admin/rules", data={"ig_id": "IG1", "media_id": "m1", "thumb": "t", "permalink": "p", "kind": "release", "title": "DS009 Test EP",
    "details": "12 inch vinyl, out Nov 14", "note": "Only 40 copies left", "links": "Bandcamp | https://deepsteppe.bandcamp.com/album/ds009\nVinyl | https://shop.deepsteppe.com/ds009",
    "public_reply": "Check your DMs"}, allow_redirects=False)
rel_id = re.search(r"/admin/rules/(\d+)", r.headers["location"]).group(1)
r = S.post(B + "/admin/rules", data={"ig_id": "IG1", "media_id": "m3", "kind": "guestlist", "title": "YOON Night", "details": "Sat Nov 22, 10pm", "capacity": "3", "plus_ones": "1"}, allow_redirects=False)
gl_id = re.search(r"/admin/rules/(\d+)", r.headers["location"]).group(1)
S.post(B + "/admin/rules", data={"ig_id": "IG1", "kind": "tickets", "title": "YOON Fest", "links": "Tickets | https://www.eventbrite.com/e/yoon-123"})
check("dashboard lists rules", all(x in S.get(B + "/admin").text for x in ["DS009 Test EP", "YOON Night", "YOON Fest"]))

# Release DM with tracked links
comment("c1", "m1", "fan1", "sick")
cid, text = last()
check("release DM", cid == "c1" and "Here's DS009 Test EP" in text and "Only 40 copies left" in text and "Bandcamp: http://localhost:8787/go/" in text, text)
go = re.findall(r"http://localhost:8787(/go/\S+)", text)
r = S.get(B + go[0], allow_redirects=False)
check("tracked redirect", r.status_code == 302 and "deepsteppe.bandcamp.com/album/ds009" in r.headers["location"] and "utm_campaign=ds009_test_ep" in r.headers["location"], r.headers.get("location"))
S.get(B + go[0], allow_redirects=False); S.get(B + go[1], allow_redirects=False)

# Tickets default rule on another post, Eventbrite aff
comment("c2", "m2", "fan2", "tickets?")
t = last()[1]; g = re.findall(r"http://localhost:8787(/go/\S+)", t)[0]
loc = S.get(B + g, allow_redirects=False).headers["location"]
check("eventbrite aff", "aff=dmyoonfest" in loc and "Here are tickets for YOON Fest" in t, loc)

# Guestlist
comment("g1", "m3", "fanA")
check("guestlist ask", "Reply here with your full name" in last()[1] and "+1" in last()[1])
dm("fanA", "Anna Smith, Bob Lee", "mA1")
check("guest confirmed w plus one", last()[0] == "fanA" and "You're on the list for YOON Night, Anna Smith +1 Bob Lee" in last()[1], last())
dm("fanA", "thanks!!", "mA2"); check("no reply after done", last()[0] == "fanA" and "thanks" not in last()[1] and len([s for s in sends() if s[0]=="fanA"]) == 1)
comment("g2", "m3", "fanB"); dm("fanB", "Carl Jones and Dee", "mB1")
check("over capacity goes to waitlist", "waitlist" in last()[1], last())
dm("fanB", "carl@example.com", "mB2"); check("waitlist email saved", "Locked in" in last()[1])
comment("g3", "m3", "fanC"); dm("fanC", "Eve", "mC1"); check("last spot confirmed", "You're on the list" in last()[1])
dm("fanC", "Eve", "mC1"); check("dup mid ignored", len([s for s in sends() if s[0]=="fanC"]) == 1)
comment("g4", "m3", "fanD"); check("full mode DM", "guestlist for YOON Night is full" in last()[1], last())
# fanD answers in DMs, picked up by polling conversations instead of webhook
S.post(M + "/__convos", data=json.dumps({"data": [{"id": "conv1", "messages": {"data": [
    {"id": "mD1", "from": {"id": "fanD", "username": "fanD"}, "message": "sure dee@x.co", "created_time": time.strftime("%Y-%m-%dT%H:%M:%S+0000", time.gmtime(time.time()+5))},
    {"id": "mD0", "from": {"id": "IG1", "username": "deepsteppe"}, "message": "full", "created_time": time.strftime("%Y-%m-%dT%H:%M:%S+0000", time.gmtime())}]}}]}))
print("poll:", S.get(B + "/poll").json())
check("poll DM reply handled", last()[0] == "fanD" and "dee@x.co" in last()[1], last())

# Sold out mode on the release
S.post(B + f"/admin/rules/{rel_id}/soldout")
comment("c5", "m1", "fan5"); check("sold out DM", "DS009 Test EP is sold out" in last()[1] and "/go/" not in last()[1], last())
dm("fan5", "nope", "m51"); check("bad email asks again", "doesn't look like an email" in last()[1])
dm("fan5", "Fan5@Mail.com", "m52"); check("sold out email saved", "copies" in last()[1])

# Sales
r = S.post(B + "/api/sales?key=saleskey", json={"id": 999, "landing_site": "/products/ds009?utm_source=instagram&utm_campaign=ds009_test_ep", "total_price": "50.00", "line_items": [{"quantity": 2}]})
S.post(B + "/api/sales?key=saleskey", json={"id": 999, "landing_site": "/x?utm_campaign=ds009_test_ep", "total_price": "50.00"})
check("shopify sale", r.json().get("ok"), r.text)
check("sales key required", S.post(B + "/api/sales?key=nope", json={}).status_code == 403)
S.post(B + f"/admin/rules/{rel_id}/sales", data={"qty": "3", "amount": "75", "note": "Bandcamp week 1"})

st = S.get(B + f"/admin/rules/{rel_id}").text
check("release stats", all(x in st for x in ["<b>5</b><span>sold", "$125", "fans clicked", "Fan5@Mail.com".lower()]), re.findall(r"<b>([^<]*)</b><span>([^<]*)", st))
gst = S.get(B + f"/admin/rules/{gl_id}").text
check("guest stats", "<b>3/3</b><span>spots on the list" in gst and "Anna Smith" in gst and "carl@example.com" in gst, re.findall(r"<b>([^<]*)</b><span>([^<]*)", gst))
door = S.get(B + f"/admin/rules/{gl_id}/door").text
check("door list", "Anna Smith" in door and "Eve" in door and "Carl" not in door)
csvt = S.get(B + f"/admin/rules/{gl_id}/guests.csv").text
check("guest csv", csvt.startswith('"name"') and "Carl Jones" in csvt)
S.post(B + f"/admin/rules/{gl_id}/guests", data={"name": "Door Guy"})
check("manual guest", "Door Guy" in S.get(B + f"/admin/rules/{gl_id}/door").text)
ed = S.get(B + f"/admin/rules/{rel_id}/edit").text
check("edit keeps links", "Bandcamp | https://deepsteppe.bandcamp.com/album/ds009" in ed)
codes_before = db(f"SELECT code FROM links WHERE rule_id={rel_id} ORDER BY position")
S.post(B + f"/admin/rules/{rel_id}", data={"kind": "release", "title": "DS009 Test EP", "slug": "ds009_test_ep", "links": "Bandcamp | https://deepsteppe.bandcamp.com/album/ds009\nVinyl | https://shop.deepsteppe.com/ds009v2"})
check("link codes stable on edit", codes_before == db(f"SELECT code FROM links WHERE rule_id={rel_id} ORDER BY position"))
check("old links redirect", S.get(B + go[1], allow_redirects=False).headers["location"].startswith("https://shop.deepsteppe.com/ds009v2"))
# Shotgun: tracked link tag + orders CSV import
r = S.post(B + "/admin/rules", data={"ig_id": "IG1", "media_id": "m2", "kind": "tickets", "title": "YOON Fest 2027", "links": "Tickets | https://shotgun.live/en/events/yoon-fest-2027"}, allow_redirects=False)
sg_id = re.search(r"/admin/rules/(\d+)", r.headers["location"]).group(1)
comment("s1", "m2", "fanS", "lets go")
g = re.findall(r"http://localhost:8787(/go/\S+)", last()[1])[0]
loc = S.get(B + g, allow_redirects=False).headers["location"]
check("shotgun utm_source tag", "utm_source=dm_yoon_fest_2027" in loc, loc)
csv_text = "Order ID;Ticket ID;Ticket price;utm_source;Buyer\nO1;T1;45,00 €;dm_yoon_fest_2027;A\nO1;T2;45,00 €;dm_yoon_fest_2027;A\nO2;T3;60,00 €;instagram_bio;B\nO3;T4;45,00 €;DM_YOON_FEST_2027;C\n"
f = post_flash(B + f"/admin/rules/{sg_id}/import", files={"file": ("orders.csv", csv_text, "text/csv")})
check("shotgun import", "Found 3 DM orders; 3 new" in f, f)
f = post_flash(B + f"/admin/rules/{sg_id}/import", files={"file": ("orders.csv", csv_text + "O4;T5;45,00 €;dm_yoon_fest_2027;D\n", "text/csv")})
check("shotgun reimport dedupes", "Found 4 DM orders; 1 new, 3 already counted" in f, f)
st = S.get(B + f"/admin/rules/{sg_id}").text
check("shotgun stats", "<b>4</b><span>sold" in st and "$180" in st, re.findall(r"<b>([^<]*)</b><span>([^<]*)", st))
check("bad csv message", "utm_source column" in post_flash(B + f"/admin/rules/{sg_id}/import", files={"file": ("x.csv", "a,b\n1,2\n", "text/csv")}))

# Shotgun API sync
def tk(id, src, status="valid", ts="2026-10-01 10:00:00.000001", price=4500):
    return {"ticket_id": id, "ticket_updated_at": ts, "ticket_status": status, "ticket_canceled_at": None, "utm_source": src, "deal_price": price, "deal_title": "Early Bird"}
S.post(M + "/__sg", data=json.dumps([tk(101, "dm_yoon_fest_2027"), tk(102, "instagram"), tk(103, "dm_yoon_fest_2027", ts="2026-10-01 11:00:00.000001"), tk(104, "dm_ds009_test_ep", price=0), tk(105, None)]))
before = db(f"SELECT COALESCE(SUM(qty),0) AS n FROM sales WHERE rule_id={sg_id}")[0]["n"]
f = post_flash(B + f"/admin/shotgun/sync?back={sg_id}")
check("shotgun sync", "5 tickets checked, 3 new DM sales" in f, f)
after_n = db(f"SELECT COALESCE(SUM(qty),0) AS n FROM sales WHERE rule_id={sg_id}")[0]["n"]
check("shotgun sync counts", after_n - before == 2, (before, after_n))
f = post_flash(B + f"/admin/shotgun/sync?back={sg_id}")
check("shotgun cursor no dupes", "0 tickets checked" in f, f)
S.post(M + "/__sg", data=json.dumps([tk(103, "dm_yoon_fest_2027", status="refunded", ts="2026-10-02 09:00:00.000001"), tk(106, "dm_yoon_fest_2027", ts="2026-10-02 09:30:00.000001", price=6000)]))
f = post_flash(B + f"/admin/shotgun/sync?back={sg_id}")
check("shotgun refund removed", "1 new DM sales, 1 refunds" in f, f)
check("shotgun stats shown", "Shotgun is connected" in S.get(B + f"/admin/rules/{sg_id}").text)

print(f"\n{sum(results)}/{len(results)} passed")
