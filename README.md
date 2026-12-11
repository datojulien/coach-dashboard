# Training Room

Training Room is a public, read-only training log with optional workout alerts. This repository contains the static interface, public icons and synthetic test fixtures. The Supabase `coach-portal` and `training-room-push` functions live in `datojulien/health-dashboard`, branch `coach-portal-backend`.

## Development

Serve `docs` on localhost and use the synthetic browser test when developing without a live account.

```sh
python3 -m http.server 8080 --directory docs
node --test tests/*.test.mjs
python3 -m pip install 'playwright==1.52.0'
python3 -m playwright install chromium webkit
python3 tests/browser.py
```

The browser suite uses controlled synthetic data. Screenshots are optional with `--screenshots /path/to/folder`. The actual service worker precaches an explicit public asset list. Increment its cache version whenever that list or the shell changes.

## Publishing and rollback

1. Run the frontend and backend checks. Apply database migrations and deploy the compatible Edge Function. Consult the backend runbook before deploying to the shared health project.
2. Publish GitHub Pages from branch `coach-portal` and folder `/docs`. The public address is `https://coach.julienpierre.com/`.
3. Verify the custom domain from account **Settings → Pages** using GitHub’s generated TXT record if the parent domain has yet to be verified. In Cloudflare, add `coach` as a DNS-only CNAME to `datojulien.github.io` with Auto TTL. Set the Pages custom domain, then enable **Enforce HTTPS** after GitHub approves its certificate.
4. In Supabase Auth **URL Configuration**, add the exact custom URL (including the trailing slash) to **Redirect URLs**. Keep the Site URL and existing redirects. Training Room delivers its own passwordless email through the existing Raspberry Pi mail account. Its preview callbacks are restricted in the API and do not require adding the preview to the shared Supabase Auth settings.
5. Verify the public log and notification setup with no account, confirm editing requires the owner account, and check the Pi's `training-room-push.timer`. The service worker caches the public site shell.

Use a new revert commit to roll back the frontend release. If the new release includes an API contract change, roll back frontend and Edge Function together to known versions. Keep data-bearing database tables and review history in place. Changing or removing the published hostname is a separate operation involving both GitHub Pages and authoritative DNS.

## Public and owner access

Open the main URL to read workouts and coach feedback without an account. To receive notifications, choose **Enable workout alerts**. On iPhone, use **Share → Add to Home Screen** with **Open as Web App** enabled, then open the icon to opt in.

Open `/#account` and sign in with the owner username and password to manage the portal and edit reviews. **Set up or reset the owner password** uses the verified owner email for recovery. If Mail opens that link in a separate browser, copy it there and paste it where you requested it. Approved coaches use **Coach email sign-in**.

Tracker includes the months in the synced workout history and keeps the current month available. It groups workouts Monday through Sunday in Malaysia time. Tap a lime tile to show that day’s workouts or select **Show full month** to clear the day filter. The WhatsApp summary uses the selected month or day and category. A week that crosses months appears in both with the relevant days.

## Private view links

Existing coach links still open in read-only mode. The owner can manage those links under **Manage → Private view links**.

Open a cardio or strength workout to see its recorded Apple Health metrics. A matched strength workout combines its Hevy sets with Apple Health heart rate and active energy on one entry. The chart uses dashed lines to connect recorded readings across gaps of up to five minutes. Longer gaps and gaps at the start or end stay open. Zone times and recorded coverage use the original data.
