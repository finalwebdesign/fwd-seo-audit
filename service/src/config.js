// Runtime configuration, read once from the environment.
const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));

export const config = {
  port: int(process.env.PORT, 8080),
  host: process.env.HOST || '0.0.0.0',
  // Shared secret the WordPress plugin sends in the X-API-Key header.
  apiKey: process.env.API_KEY || '',
  // Google PageSpeed Insights API key (free). Optional, but without it Google rate-limits hard.
  // Signs dashboard login links and sessions. Defaults to a value derived from API_KEY.
  sessionSecret: process.env.SESSION_SECRET || '',
  pagespeedKey: process.env.PAGESPEED_API_KEY || '',
  // Cloudflare Turnstile secret. When set, free audits must carry a valid token.
  turnstileSecret: process.env.TURNSTILE_SECRET || '',
  dbPath: process.env.DB_PATH || './data/audits.db',
  freeMaxPages: int(process.env.FREE_MAX_PAGES, 25),
  crawlConcurrency: int(process.env.CRAWL_CONCURRENCY, 4),
  requestTimeoutMs: int(process.env.REQUEST_TIMEOUT_MS, 10000),
  maxConcurrentAudits: int(process.env.MAX_CONCURRENT_AUDITS, 3),
  // Free audits allowed per email and per IP in 24 hours.
  freeDailyLimit: int(process.env.FREE_DAILY_LIMIT, 3),
  // Reuse a finished free audit of the same site for this many hours.
  cacheHours: int(process.env.CACHE_HOURS, 12),
  userAgent:
    process.env.USER_AGENT ||
    'Mozilla/5.0 (compatible; FWDSEOAudit/0.1; +https://finalwebdesign.com/marketing/seo/seo-audit/)',
  // Public base URL of this service, used for the Google OAuth redirect.
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Where subscribers may be sent back to after connecting Google (the WordPress site).
  dashboardOrigin: (process.env.DASHBOARD_ORIGIN || 'https://finalwebdesign.com').replace(/\/$/, ''),
  dashboardUrl: process.env.DASHBOARD_URL || 'https://finalwebdesign.com/seo-audit/dashboard/',
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  googleAuthUrl: process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  googleTokenUrl: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  googleApiBase: process.env.GOOGLE_API_BASE || 'https://www.googleapis.com',
  // Key for encrypting stored Google refresh tokens. Defaults to one derived from SESSION_SECRET/API_KEY.
  encryptionKey: process.env.ENCRYPTION_KEY || '',
  // Outgoing email for monthly reports.
  smtpUrl: process.env.SMTP_URL || '',
  mailFrom: process.env.MAIL_FROM || 'Final Web Design <seo@finalwebdesign.com>',
  monthlyReports: process.env.MONTHLY_REPORTS !== '0',
  // Only for tests and local development: allow crawling localhost/private IPs.
  allowPrivateHosts: process.env.ALLOW_PRIVATE_HOSTS === '1',
};
