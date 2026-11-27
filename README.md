# Auto DM

Comment on a post, get the link in your DMs. Built for Deep Steppe, YOON and Adam Rose, runs free on Cloudflare Workers.

## What it does

Pick a post, say what it's for, and every comment gets a DM:

1. **Release:** title, details, an urgency line ("only 40 copies left") and your links (Bandcamp, vinyl shop, presave).
2. **Tickets:** same thing for a show or YOON Fest, with ticket links.
3. **Guestlist:** the DM asks for their name (and a +1 if you allow it). They reply in DMs and they're on the list. Set a cap and once it's full, new people go to a waitlist. Print a door list or download a CSV.
4. **Sold out mode:** one click. Anyone who comments gets "sold out, reply with your email" and lands on a waitlist you can download when a repress or new tier drops.
5. **Tracking:** every link in a DM goes through a short tracked link, so each post shows how many fans got the DM, how many clicked, and which link. Links are tagged `utm_campaign=<tracking name>` (Eventbrite links also get an `aff` code) so sales show up in your store and ticketing reports. Add sales by hand on the stats page, or let Shopify send them automatically (see Sales below).

Optional extras per post: a public reply under the comment (several variations, picked at random) and keyword filtering.

It finds comments and DM replies two ways:

1. **Webhooks** (instant). Only works once Meta approves the app.
2. **Polling** every minute (backup). Works right away for testing and catches anything a webhook missed.

## Setup

### 1. Instagram accounts

Deep Steppe, YOON and Adam Rose each need to be a **public Professional account** (Business or Creator). In the app: Settings, Account type and tools, Switch to professional account. Then turn on Settings, Messages and story replies, Message controls, Connected tools, **Allow access to messages**.

### 2. Meta app

1. Go to developers.facebook.com, log in, and click **Create app**.
2. Use case: **Manage messaging and content on Instagram**. App type: Business.
3. Open **Instagram, API setup with Instagram login**.
4. Copy the **Instagram app ID** and **Instagram app secret** (not the Facebook app ID).
5. Under **Set up Instagram business login**, add the redirect URL: `https://YOUR_WORKER_URL/oauth/callback`
6. Under **App roles, Roles**, add Deep Steppe, YOON and your personal account as **Instagram testers**, plus one extra account to comment from while testing. Each account accepts the invite in Instagram: Settings, Website permissions, Apps and websites, Tester invites.

### 3. Deploy the Worker

Easiest: run `bash setup.sh` in this folder. It logs into Cloudflare, creates the database, deploys, asks for the secrets, and prints every URL the Meta dashboard needs. The manual steps are below if you prefer.

```
npm install
npx wrangler login
npx wrangler d1 create autodm          # copy the database_id into wrangler.toml
npx wrangler d1 execute autodm --remote --file schema.sql
npx wrangler secret put IG_APP_SECRET
npx wrangler secret put VERIFY_TOKEN    # any random string
npx wrangler secret put ADMIN_PASSWORD
npx wrangler deploy
```

Then fill `PUBLIC_URL` and `IG_APP_ID` in `wrangler.toml` and deploy again.

### 4. Webhooks

In the Meta dashboard under **Configure webhooks**: callback URL `https://YOUR_WORKER_URL/webhook`, verify token is the same string you set as `VERIFY_TOKEN`. Subscribe to the **comments** and **messages** fields.

### 5. Connect accounts

Open `https://YOUR_WORKER_URL/admin`, log in, hit **Connect an Instagram account** and log in as Deep Steppe. Repeat for YOON and your own account (log out of Instagram in the browser between them, or use a private window).

Then **Add a post**, pick the post, write the DM and paste the link. Done.

### 6. Test

Comment from your extra tester account on a post with a rule. Within a minute (polling) you should get the DM. The admin page shows every send and any errors under Recent activity.

## Going live (App Review)

Until Meta approves, only accounts with a role on the app get DMs. To open it to every fan:

1. **App settings, Basic**: add the privacy policy URL `https://YOUR_WORKER_URL/privacy`, the data deletion URL `https://YOUR_WORKER_URL/data-deletion`, an app icon (1024 by 1024), category Business and Pages, and your contact email.
2. **Business verification**: connect the app to a Meta Business portfolio for Deep Steppe or Yoon Productions LLC and verify it if asked (business documents, takes a few days).
3. **App Review, Permissions and features**: request **Advanced Access** for `instagram_business_basic`, `instagram_business_manage_comments` and `instagram_business_manage_messages`.
4. For each permission, explain the use in plain words, for example: "When someone comments on our own posts, we send them one direct message with the release or ticket link, or ask for their name to add them to our event guestlist, and we read their reply to confirm their spot."
5. Record one screen capture (2 or 3 minutes) showing: logging into the admin page, connecting the account through Instagram login, setting up a post, commenting from a test account, the DM arriving, the public reply showing, and a guestlist signup where the test account replies with a name and gets confirmed.
6. Submit. Once approved, switch the app to **Live** at the top of the dashboard. Webhooks start arriving and DMs go out instantly.

If they reject it, the reason is usually a vague description or a recording that doesn't show the full flow. Fix that and resubmit.

## Sales

Every DM link is tagged with the post's **tracking name** (shown on its stats page).

**Shotgun (YOON Fest):** DM links to Shotgun get `utm_source=dm_<tracking name>`, which Shotgun records on every ticket.

To sync automatically: in Smartboard go to Settings, Integrations, Shotgun APIs. Put the **Organizer ID** in `SHOTGUN_ORGANIZER_ID` in `wrangler.toml`, then run `npx wrangler secret put SHOTGUN_TOKEN` and paste the **API token**. Deploy again. From then on the bot checks Shotgun every 15 minutes, only pulling tickets that changed since the last check, counts each DM ticket on the right post with its price, and takes refunded or canceled tickets back out. There's a **Sync Shotgun now** button on each post's stats page.

Without the token you can still export the orders CSV from Smartboard and upload it on the stats page with **Import orders CSV**. Tickets are only ever counted once either way.

Tip: set up the post in the bot before you start sharing it, so the very first DM sales get matched.

**Resident Advisor and Bandcamp:** neither has a sales feed we can plug into, so add the numbers by hand with **Add sale** on the stats page. Click counts per link still work for both.

**Shopify:** set the `SALES_KEY` secret, then in Shopify go to Settings, Notifications, Webhooks, **Create webhook**, event **Order creation**, format JSON, URL `https://YOUR_WORKER_URL/api/sales?key=YOUR_SALES_KEY`. Orders that came through a DM link get matched automatically. Anything else (Zapier, a script) can POST `{"campaign": "<tracking name>", "qty": 1, "amount": 25}` to the same URL.

## Notes and limits

1. Instagram allows **one** private reply per comment, sent within **7 days** of the comment.
2. After that, the bot can only message a fan within **24 hours of their last DM to you**. That's why guestlist confirmations happen right away, and why sold out and full lists collect an **email** instead of promising a DM later.
3. Polling checks the 5 newest posts for "any post" rules, plus every post with its own rule. Change `DEFAULT_RULE_POSTS` to widen that.
4. Polling only replies to comments made after a rule was created, so turning on a rule never blasts old commenters.
5. Login tokens last 60 days and renew automatically before they expire.
6. Set `POLLING = "off"` once webhooks are live if you want to save API calls (it's fine to leave it on).

## Local testing

`test/mock-ig.mjs` fakes the Instagram API and `test/run.py` runs every flow against `wrangler dev`: release and ticket DMs, tracked links, guestlist with +1s and a cap, waitlist emails, sold out mode, DM polling, Shopify sales and the stats pages.

## Shop (deepsteppe.com/shop)

Merch sold straight on the site with Stripe Checkout. Admin: **Open shop** on the dashboard (`/admin/shop`).

1. **Products:** title, price, description, photos (resized in the browser and stored in D1), and sizes with stock, one per line: `M | 10`, or `XXL | 4 | 40` for a different price. Leave the number off for no limit. One size items: `One size | 50`.
2. **Shipping:** flat US and worldwide rates (first item, then each extra), plus the list of countries the worldwide rate covers. The fan picks US or Worldwide in the bag before Stripe.
3. **Stock can't oversell:** units are held while a fan is on the Stripe page and released when the checkout expires (about 30 minutes).
4. **Orders:** `/admin/shop/orders`, with an addresses CSV for labels (Pirate Ship column names), Mark shipped with a tracking number, and refunds done in Stripe flip the order to Refunded on their own.
5. **Auto DM tie-in:** a DM link pointing at a shop page counts the sale on that post's stats.

Setup: in Stripe, Developers, API keys, copy the secret key, then Developers, Webhooks, add endpoint `https://deepsteppe.com/shop/stripe-webhook` with events `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded` and `charge.refunded`, and copy its signing secret. Then:

```
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler deploy
```

To load the two hoodies (Parental Advisory and Lounge, S to XXL, $75, no stock limit) with their photos:

```
npx wrangler d1 execute autodm --remote --file schema.sql
npx wrangler d1 execute autodm --remote --file seed/hoodies.sql
```

Use test keys (`sk_test_...`) first and buy something with card 4242 4242 4242 4242, then swap in the live key and live webhook secret.
