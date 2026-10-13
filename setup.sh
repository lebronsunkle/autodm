#!/usr/bin/env bash
# One time setup: creates the database, puts the bot online, and sets its secrets.
# Run from this folder:  bash setup.sh
set -e
cd "$(dirname "$0")"

say() { printf "\n\033[1;32m%s\033[0m\n" "$1"; }
setvar() { node -e '
  const fs=require("fs");const [k,v]=process.argv.slice(1);
  let t=fs.readFileSync("wrangler.toml","utf8");
  t=t.replace(new RegExp("^"+k+" = \".*\"","m"),k+" = \""+v+"\"");
  fs.writeFileSync("wrangler.toml",t);' "$1" "$2"; }
secret() { printf '%s' "$2" | npx wrangler secret put "$1" >/dev/null && echo "  saved $1"; }
rand() { node -e 'console.log(require("crypto").randomBytes(18).toString("base64url"))'; }

command -v node >/dev/null || { echo "Node.js is needed. Install it from nodejs.org, then run this again."; exit 1; }

say "1/6 Installing"
npm install --silent

say "2/6 Logging into Cloudflare (a browser window will open)"
npx wrangler whoami >/dev/null 2>&1 || npx wrangler login

say "3/6 Creating the database"
if grep -q 'REPLACE_WITH_YOUR_D1_ID' wrangler.toml; then
  OUT=$(npx wrangler d1 create autodm 2>&1 || true)
  ID=$(echo "$OUT" | grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  if [ -z "$ID" ]; then
    ID=$(npx wrangler d1 list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const x=JSON.parse(s).find(d=>d.name==="autodm");console.log(x?x.uuid:"")})')
  fi
  [ -z "$ID" ] && { echo "$OUT"; echo "Couldn't create the database."; exit 1; }
  node -e 'const fs=require("fs");let t=fs.readFileSync("wrangler.toml","utf8");fs.writeFileSync("wrangler.toml",t.replace("REPLACE_WITH_YOUR_D1_ID",process.argv[1]))' "$ID"
  echo "  database $ID"
fi
npx wrangler d1 execute autodm --remote --file schema.sql -y >/dev/null && echo "  tables ready"

say "4/6 Putting the bot online"
DEPLOY=$(npx wrangler deploy 2>&1 | tee /dev/stderr)
URL=$(echo "$DEPLOY" | grep -Eo 'https://[a-z0-9.-]+\.workers\.dev' | head -1)
[ -z "$URL" ] && { echo "Couldn't find the bot's web address in the output above."; exit 1; }
setvar PUBLIC_URL "$URL"

say "5/6 Secrets (typing is hidden)"
read -r -s -p "  Paste the Instagram app secret from the Meta dashboard: " IG_SECRET; echo
secret IG_APP_SECRET "$IG_SECRET"
read -r -s -p "  Pick a password for the admin page: " ADMIN_PW; echo
secret ADMIN_PASSWORD "$ADMIN_PW"
VERIFY=$(rand); secret VERIFY_TOKEN "$VERIFY"
SALES=$(rand); secret SALES_KEY "$SALES"
read -r -p "  Shotgun organizer ID (press Enter to skip for now): " SG_ORG
if [ -n "$SG_ORG" ]; then
  setvar SHOTGUN_ORGANIZER_ID "$SG_ORG"
  read -r -s -p "  Shotgun API token: " SG_TOKEN; echo
  secret SHOTGUN_TOKEN "$SG_TOKEN"
fi

say "6/6 Final deploy"
npx wrangler deploy >/dev/null && echo "  done"

cat > .setup-info.txt <<EOF
Admin page:            $URL/admin
Meta redirect URL:     $URL/oauth/callback
Meta webhook URL:      $URL/webhook
Meta verify token:     $VERIFY
Privacy policy URL:    $URL/privacy
Data deletion URL:     $URL/data-deletion
Shopify sales webhook: $URL/api/sales?key=$SALES
EOF

say "All set. Paste these into the Meta dashboard (also saved in .setup-info.txt):"
cat .setup-info.txt
