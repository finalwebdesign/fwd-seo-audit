// Subscription plans. WHMCS products map to these keys.
export const PLANS = {
  pro: { key: 'pro', label: 'Pro', priceMonthly: 29, sites: 1, maxPages: 500, scansPerMonth: 8, keywords: 100, rankFrequency: 'weekly', whiteLabel: false },
  business: { key: 'business', label: 'Business', priceMonthly: 79, sites: 3, maxPages: 1000, scansPerMonth: 30, keywords: 300, rankFrequency: 'daily', whiteLabel: true },
};

export const getPlan = (key) => PLANS[key] || null;
