# Final Web Design SEO Audit

Free and subscription SEO audit tool for finalwebdesign.com.

- `service/`: the audit service (Node.js 22). Crawls a site (up to 25 pages on the free tier), respects robots.txt, runs Google PageSpeed Insights, scores the site and returns a report. Private API used only by the WordPress plugin.
- `wordpress-plugin/fwd-seo-audit/`: WordPress plugin. Shortcode `[fwd_seo_audit]` shows the form and report, stores leads, and emails you and the visitor.

Planned next: WHMCS provisioning module for Pro/Business subscriptions (billed via Authorize.net), Google Search Console rankings, scheduled monthly reports.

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
