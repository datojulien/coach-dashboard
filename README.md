# Training Room

Training Room is a mobile training log and coach review app. This repository contains the static interface, public icons and synthetic test fixtures. The production data source is the private Supabase `coach-portal` function from `datojulien/health-dashboard`, branch `coach-portal-backend`.

## Development

Serve `docs` on localhost and use the synthetic browser test when developing without a live account.

```sh
python3 -m http.server 8080 --directory docs
node --test tests/model.test.mjs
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
5. Check a live email sign-in and mobile launch. Confirm on the production origin that the signed-out shell loads, the API returns no private data without an authorised session, and the service worker caches public assets only.

Use a new revert commit to roll back the frontend release. If the new release includes an API contract change, roll back frontend and Edge Function together to known versions. Keep data-bearing database tables and review history in place. Changing or removing the published hostname is a separate operation involving both GitHub Pages and authoritative DNS.

## Coach access

1. Sign in using the approved owner email.
2. Open **Manage → Coach access**, enter the coach’s exact verified email address, then click **Grant access**.
3. Share the Training Room URL with your coach. In Training Room they request a sign-in link using the same email. Delivery can take a minute or two. They should open the latest email on the device that requested it.
4. Use **Revoke** to stop access on the coach’s next request and **Restore** to re-enable the same membership.

On iPhone, open the custom address in Safari and choose **Share → Add to Home Screen**. To remember the session in the installed app, start sign-in there. If Mail opens the link in Safari, tap **Copy sign-in link**, reopen Training Room from the home screen, paste the link in the open form and choose **Finish signing in**. Training Room then returns directly to Tracker in the same browser or installed app. Signing out, revoked access or clearing site storage requires sign-in again.

Tracker includes the months in the synced workout history and keeps the current month available. It groups workouts Monday through Sunday in Malaysia time. Tap a lime tile to show that day’s workouts or select **Show full month** to clear the day filter. The WhatsApp summary uses the selected month or day and category. A week that crosses months appears in both with the relevant days.

## Private view links

As the owner, open **Manage → Private view links**, enter a label, choose access and select **Create private link**. Copy the URL when it appears and share it privately. The recipient can bookmark it and open Tracker, Progress and Review directly in any browser. A **View and edit reviews** link also gives its holder permission to read, write and edit coach feedback. Use a separate link for each person. To stop access on the next request, select **Revoke** next to that label. Managing access and classifying workouts require the signed-in owner.

Open a cardio or strength workout to see its recorded Apple Health metrics. A matched strength workout combines its Hevy sets with Apple Health heart rate and active energy on one entry. The chart uses dashed lines to connect recorded readings across gaps of up to five minutes. Longer gaps and gaps at the start or end stay open. Zone times and recorded coverage use the original data.
