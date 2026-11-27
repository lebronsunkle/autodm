#!/bin/bash
# One step deploy for the deepsteppe.com shop. Run from this folder: bash deploy-shop.sh
set -e
cd "$(dirname "$0")"
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$1"; }

say "Checking your Cloudflare login (use aflores8@yahoo.com if it asks)"
npx --yes wrangler whoami >/dev/null 2>&1 || npx --yes wrangler login

say "Adding the shop tables to the database"
npx --yes wrangler d1 execute autodm --remote --file schema.sql

say "Adding the two hoodies"
npx --yes wrangler d1 execute autodm --remote --file seed/hoodies.sql

say "Paste the Stripe SECRET KEY (starts with rk_live_) and press Enter. Nothing shows while you paste, that's normal."
npx --yes wrangler secret put STRIPE_SECRET_KEY

say "Paste the Stripe WEBHOOK SIGNING SECRET (starts with whsec_) and press Enter."
npx --yes wrangler secret put STRIPE_WEBHOOK_SECRET

say "Publishing the site"
npx --yes wrangler deploy

say "Done. Open https://deepsteppe.com/shop"
