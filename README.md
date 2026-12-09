# Final Web Design SEO Audit

Free and subscription SEO audit tool for finalwebdesign.com.

- `service/`: the audit service (Node.js 22). Crawls a site (up to 25 pages on the free tier), respects robots.txt, runs Google PageSpeed Insights, scores the site and returns a report. Private API used only by the WordPress plugin.
- `wordpress-plugin/fwd-seo-audit/`: WordPress plugin. `[fwd_seo_audit]` shows the free form and report, stores leads, and emails you and the visitor. `[fwd_seo_dashboard]` is the subscriber dashboard (websites, full scans, history, reports).
- `whmcs-module/modules/servers/fwdseoaudit/`: WHMCS server module. Creates, suspends, unsuspends, cancels and upgrades subscriber accounts as WHMCS bills them through Authorize.net, and adds an "Open SEO Dashboard" single sign-on button to the client area.

Plans live in `service/src/plans.js` (Pro: 1 site, 500 pages/scan, 8 scans/month. Business: 3 sites, 1,000 pages/scan, 30 scans/month).

Planned next: Google Search Console rankings, scheduled monthly PDF reports.

## Run the service

```bash
cd service
cp .env.example .env   # fill in API_KEY and PAGESPEED_API_KEY
npm ci
node --env-file=.env src/server.js
```

Or with Docker: `docker build -t fwd-seo-audit service && docker run -d --env-file service/.env -p 8080:8080 -v fwd-audit-data:/app/data fwd-seo-audit`

Put it behind HTTPS (for example `audit.finalwebdesign.com` through Cloudflare or Caddy).

Tests: `cd service && npm test`

## Install the plugin

1. Zip `wordpress-plugin/fwd-seo-audit` and upload it under Plugins > Add New > Upload.
2. Settings > SEO Audit: service URL, API key, Turnstile site key, lead email, call-to-action and plans links.
3. Add an Elementor Shortcode widget with `[fwd_seo_audit]` to the SEO audit page.
4. WP Rocket: nothing to exclude. The page stays cached; the form talks to `/wp-json/fwd-seo-audit/v1/` which is not cached.

## API

`POST /v1/audits` `{ url, email, ip, turnstileToken }` → `202 { id, site, status }`
`GET /v1/audits/:id` → `{ status: queued|running|done|failed, progress, error, result }`
Both need header `X-API-Key`.

## Set up subscriptions in WHMCS

1. Upload `whmcs-module/modules/servers/fwdseoaudit` to `<whmcs>/modules/servers/fwdseoaudit`.
2. System Settings > Servers > Add New Server: Module "FWD SEO Audit", Hostname = audit service host (e.g. `audit.finalwebdesign.com`), Password = the service `API_KEY`, tick Secure. Use Test Connection.
3. Create two products (Other / Product type), monthly $29 and $79. Under Module Settings pick "FWD SEO Audit", choose the plan (Pro or Business), set the Dashboard URL, and select "Automatically setup the product as soon as the first payment is received".
4. Optional: require a domain on the order so the client's website is added automatically.
5. In WordPress, create a page (e.g. `/seo-audit/dashboard/`) with `[fwd_seo_dashboard]` and exclude it from WP Rocket caching.

Subscribers click "Open SEO Dashboard" in WHMCS, which sends a one-time login link (10 minutes) to the dashboard page. The plugin swaps it for a 30-day HttpOnly session cookie.
