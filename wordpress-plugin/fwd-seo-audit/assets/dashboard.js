/* FWD SEO Audit subscriber dashboard. Uses window.FWDSeoAuditRender from audit.js. */
(function () {
  'use strict';
  var cfg = window.FWDSeoAudit || {};
  var root = document.querySelector('[data-fwd-dashboard]');
  if (!root) return;
  var body = root.querySelector('.fwd-dash__body');
  var state = null;
  var polling = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function api(method, path, data) {
    return fetch(cfg.api + path, {
      method: method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-FWD-Request': '1' },
      body: data ? JSON.stringify(data) : undefined,
    }).then(function (r) {
      return r.json().then(function (b) {
        if (!r.ok) {
          var e = new Error(b.message || b.error || 'Something went wrong.');
          e.status = r.status;
          e.needs = b.needs || (b.data && b.data.needs);
          throw e;
        }
        return b;
      });
    });
  }
  function date(iso) {
    return iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  }
  function cls(n) {
    return n >= 80 ? 'good' : n >= 50 ? 'ok' : 'bad';
  }

  function loggedOut(msg) {
    body.innerHTML = '<div class="fwd-dash__login"><h3>SEO Dashboard</h3><p>' + esc(msg) + '</p>' +
      (cfg.clientArea ? '<a class="fwd-audit__btn" href="' + esc(cfg.clientArea) + '">Go to your client area</a>' : '') +
      (cfg.pricingUrl ? ' <a class="fwd-audit__btn fwd-audit__btn--ghost" href="' + esc(cfg.pricingUrl) + '">See plans</a>' : '') + '</div>';
  }

  function load() {
    return api('GET', '/me').then(function (data) {
      state = data;
      if (!activeSite || !data.sites.some(function (x) { return x.id === activeSite; })) activeSite = data.sites[0] && data.sites[0].id;
      draw();
      drawRank();
      data.audits.filter(function (a) { return a.status === 'queued' || a.status === 'running'; }).forEach(function (a) { watch(a.id); });
    }).catch(function (e) {
      if (e.status === 401 || e.status === 403) loggedOut(e.message);
      else body.innerHTML = '<p class="fwd-audit__error">' + esc(e.message) + '</p>';
    });
  }

  function draw() {
    var a = state.account;
    var p = a.plan;
    var sites = state.sites.map(function (s) {
      var last = state.audits.filter(function (x) { return x.site_id === s.id; })[0];
      var lastHtml = !last ? '<span class="fwd-dash__muted">Not scanned yet</span>' :
        last.status === 'done' ? '<span class="fwd-dash__score ' + cls(last.score) + '">' + esc(last.score) + ' · ' + esc(last.grade) + '</span> <span class="fwd-dash__muted">' + date(last.finished_at) + '</span>' :
        last.status === 'failed' ? '<span class="fwd-dash__muted">Last scan failed</span>' :
        '<span class="fwd-dash__muted">Scanning… ' + (last.progress || 0) + '%</span>';
      return '<li class="fwd-dash__site"><div><b>' + esc(s.url.replace(/^https?:\/\//, '')) + '</b><br>' + lastHtml + '</div>' +
        '<div><button class="fwd-audit__btn" data-scan="' + esc(s.id) + '">Run full scan</button> ' +
        '<button class="fwd-dash__link" data-remove="' + esc(s.id) + '">Remove</button></div></li>';
    }).join('');
    var addForm = state.sites.length < p.sites ?
      '<form class="fwd-dash__add"><input name="url" placeholder="yourwebsite.com" required><button class="fwd-audit__btn fwd-audit__btn--ghost">Add website</button></form>' :
      '<p class="fwd-dash__muted">Your plan includes ' + p.sites + ' website(s).' + (a.plan.key === 'pro' && cfg.pricingUrl ? ' <a href="' + esc(cfg.pricingUrl) + '">Upgrade to Business</a> for more.' : '') + '</p>';
    var history = state.audits.map(function (x) {
      return '<tr><td>' + date(x.created_at) + '</td><td>' + esc(x.site.replace(/^https?:\/\//, '')) + '</td><td>' +
        (x.status === 'done' ? '<b class="fwd-dash__score ' + cls(x.score) + '">' + esc(x.score) + '</b> ' + esc(x.grade) : esc(x.status)) + '</td><td>' +
        (x.status === 'done' ? '<button class="fwd-dash__link" data-view="' + esc(x.id) + '">View report</button>' : '') + '</td></tr>';
    }).join('');

    body.innerHTML =
      '<header class="fwd-dash__head"><div><h3>SEO Dashboard</h3><p class="fwd-dash__muted">' + esc(a.name || a.email) + ' · ' + esc(p.label) + ' plan</p></div>' +
      '<div class="fwd-dash__usage"><b>' + state.usage.scansThisMonth + ' / ' + state.usage.scansPerMonth + '</b><span>scans this month</span></div></header>' +
      '<section class="fwd-audit__section"><h4>Your websites</h4><ul class="fwd-dash__sites">' + (sites || '<li class="fwd-dash__muted">Add your website to start.</li>') + '</ul>' + addForm + '<p class="fwd-audit__error" hidden></p></section>' +
      '<section class="fwd-audit__section"><div class="fwd-dash__rankhead"><h4>Google rankings</h4>' + siteSelect() + '</div><div class="fwd-dash__rank"></div></section>' +
      (history ? '<section class="fwd-audit__section"><h4>Scan history</h4><table class="fwd-dash__table"><thead><tr><th>Date</th><th>Website</th><th>Score</th><th></th></tr></thead><tbody>' + history + '</tbody></table></section>' : '') +
      '<div class="fwd-audit__report fwd-dash__report" hidden></div>' +
      '<p class="fwd-audit__again"><button class="fwd-dash__link" data-logout>Log out</button></p>';
  }

  // ---------- Rankings (Google Search Console) ----------
  var rank = {};
  var activeSite = null;

  function siteSelect() {
    if (state.sites.length < 2) return '';
    return '<select class="fwd-dash__siteselect">' + state.sites.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === activeSite ? ' selected' : '') + '>' + esc(s.url.replace(/^https?:\/\//, '')) + '</option>';
    }).join('') + '</select>';
  }

  function fmt(n) {
    return n == null ? '–' : Number(n).toLocaleString();
  }
  function change(v, opts) {
    if (v == null) return '';
    if (!v) return '<em class="fwd-dash__chg">0</em>';
    return '<em class="fwd-dash__chg ' + (v > 0 ? 'up' : 'down') + '">' + (v > 0 ? '▲ ' : '▼ ') + Math.abs(v) + ((opts && opts.suffix) || '') + '</em>';
  }
  function pct(now, before) {
    if (!before) return null;
    return Math.round(((now - before) / before) * 100);
  }

  function lineChart(points, key, opts) {
    opts = opts || {};
    var vals = points.map(function (p) { return p[key]; });
    var real = vals.filter(function (v) { return v != null; });
    if (real.length < 2) return '';
    var w = opts.w || 640, h = opts.h || 120, pad = opts.pad == null ? 4 : opts.pad;
    var max = Math.max.apply(null, real), min = opts.zero ? 0 : Math.min.apply(null, real);
    if (max === min) max = min + 1;
    var step = (w - pad * 2) / (vals.length - 1);
    var y = function (v) {
      var t = (v - min) / (max - min);
      return opts.invert ? pad + t * (h - pad * 2) : h - pad - t * (h - pad * 2);
    };
    var d = '', started = false;
    vals.forEach(function (v, i) {
      if (v == null) { started = false; return; }
      d += (started ? 'L' : 'M') + (pad + i * step).toFixed(1) + ' ' + y(v).toFixed(1);
      started = true;
    });
    return '<svg class="fwd-dash__chart" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="' + esc(opts.label || '') + '"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + (opts.stroke || 2) + '" vector-effect="non-scaling-stroke"/></svg>';
  }

  function drawRank() {
    var box = body.querySelector('.fwd-dash__rank');
    if (!box) return;
    var site = state.sites.filter(function (s) { return s.id === activeSite; })[0];
    var g = state.google || {};
    if (!site) { box.innerHTML = '<p class="fwd-dash__muted">Add a website to see its rankings.</p>'; return; }
    if (!g.configured) { box.innerHTML = '<p class="fwd-dash__muted">Rankings are coming soon.</p>'; return; }
    if (!g.connected) {
      box.innerHTML = '<div class="fwd-dash__connect"><p>Connect Google Search Console to see the keywords your site ranks for, your clicks from Google and your position for each keyword. We only ask for read-only access.</p>' +
        '<button class="fwd-audit__btn" data-gsc-connect>Connect Google Search Console</button>' +
        '<p class="fwd-dash__muted">No Search Console yet? <a href="https://search.google.com/search-console/welcome" target="_blank" rel="noopener">Set it up free</a>, then connect it here.</p></div>';
      return;
    }
    if (!site.gsc_property) {
      box.innerHTML = '<p>Loading your Search Console properties…</p>';
      api('GET', '/me/google/properties').then(function (r) {
        if (!r.properties.length) {
          box.innerHTML = '<p>Your Google account has no Search Console properties. <a href="https://search.google.com/search-console/welcome" target="_blank" rel="noopener">Add your website to Search Console</a>, then refresh this page.</p>' + disconnectLink();
          return;
        }
        box.innerHTML = '<form class="fwd-dash__add fwd-dash__prop"><select name="property">' + r.properties.map(function (p) {
          return '<option>' + esc(p.property) + '</option>';
        }).join('') + '</select><button class="fwd-audit__btn">Use this property</button></form>' +
          '<p class="fwd-dash__muted">Choose the Search Console property for ' + esc(site.url.replace(/^https?:\/\//, '')) + '.</p>' + disconnectLink();
      }).catch(function (e) { box.innerHTML = '<p class="fwd-audit__error">' + esc(e.message) + '</p>'; });
      return;
    }
    var data = rank[site.id];
    if (!data) {
      box.innerHTML = '<p class="fwd-dash__muted">Loading rankings from Google…</p>';
      loadRank(site.id, false);
      return;
    }
    if (data.error) {
      box.innerHTML = '<p class="fwd-audit__error">' + esc(data.error) + '</p>' + disconnectLink();
      return;
    }
    var c = data.totals.current, pv = data.totals.previous;
    var tile = function (label, val, chg) {
      return '<div class="fwd-audit__tile"><b>' + val + '</b><span>' + label + '</span>' + (chg || '') + '</div>';
    };
    var tiles = '<div class="fwd-audit__tiles">' +
      tile('Clicks', fmt(c.clicks), change(pct(c.clicks, pv.clicks), { suffix: '%' })) +
      tile('Impressions', fmt(c.impressions), change(pct(c.impressions, pv.impressions), { suffix: '%' })) +
      tile('Avg. position', c.position == null ? '–' : c.position, c.position != null && pv.position != null ? change(Math.round((pv.position - c.position) * 10) / 10) : '') +
      tile('Click rate', c.ctr == null ? '–' : c.ctr + '%', '') + '</div>';

    var p = state.account.plan;
    var tracked = data.tracked.map(function (k) {
      return '<tr><td>' + esc(k.keyword) + '</td><td class="num">' + (k.position == null ? '<span class="fwd-dash__muted" title="No impressions in Google in the last 7 days">not ranking</span>' : k.position) + ' ' + change(k.change) + '</td>' +
        '<td class="fwd-dash__spark">' + lineChart(k.history, 'position', { w: 120, h: 28, invert: true, stroke: 1.5, label: 'Position trend' }) + '</td>' +
        '<td class="num">' + fmt(k.clicks) + '</td><td><button class="fwd-dash__link" data-kw-remove="' + esc(k.id) + '" aria-label="Stop tracking">✕</button></td></tr>';
    }).join('');
    var trackedSet = {};
    data.tracked.forEach(function (k) { trackedSet[k.keyword] = 1; });
    var queries = data.topQueries.slice(0, 25).map(function (q) {
      return '<tr><td>' + esc(q.query) + '</td><td class="num">' + q.position + ' ' + change(q.change) + '</td><td class="num">' + fmt(q.clicks) + '</td><td class="num">' + fmt(q.impressions) + '</td>' +
        '<td>' + (trackedSet[q.query] ? '<span class="fwd-dash__muted">tracking</span>' : '<button class="fwd-dash__link" data-kw-add="' + esc(q.query) + '">Track</button>') + '</td></tr>';
    }).join('');
    var pages = data.topPages.map(function (pg) {
      return '<tr><td class="fwd-dash__url">' + esc(pg.page) + '</td><td class="num">' + fmt(pg.clicks) + '</td><td class="num">' + pg.position + '</td></tr>';
    }).join('');

    box.innerHTML =
      '<p class="fwd-dash__muted">Last 28 days compared with the 28 days before (' + esc(data.period.startDate) + ' to ' + esc(data.period.endDate) + '). Source: Google Search Console, ' + esc(data.property) + '.</p>' + tiles +
      '<div class="fwd-dash__clicks"><p class="fwd-audit__sub">Daily clicks, last 90 days</p>' + (lineChart(data.daily, 'clicks', { zero: true, label: 'Daily clicks' }) || '<p class="fwd-dash__muted">Not enough data yet.</p>') + '</div>' +
      '<h4>Tracked keywords <span class="fwd-dash__muted">(' + state.keywordsUsed + ' of ' + p.keywords + ')</span></h4>' +
      (tracked ? '<table class="fwd-dash__table"><thead><tr><th>Keyword</th><th class="num">Position (7 days)</th><th>Trend</th><th class="num">Clicks</th><th></th></tr></thead><tbody>' + tracked + '</tbody></table>' : '<p class="fwd-dash__muted">Add the keywords you want to rank for, or click Track next to a search below.</p>') +
      '<form class="fwd-dash__add fwd-dash__kwform"><input name="keywords" placeholder="Add keywords, separated by commas"><button class="fwd-audit__btn fwd-audit__btn--ghost">Track</button></form>' +
      (queries ? '<h4>Top searches bringing visitors</h4><table class="fwd-dash__table"><thead><tr><th>Search</th><th class="num">Position</th><th class="num">Clicks</th><th class="num">Impressions</th><th></th></tr></thead><tbody>' + queries + '</tbody></table>' : '') +
      (pages ? '<h4>Top pages</h4><table class="fwd-dash__table"><thead><tr><th>Page</th><th class="num">Clicks</th><th class="num">Position</th></tr></thead><tbody>' + pages + '</tbody></table>' : '') +
      '<p class="fwd-dash__muted">Updated ' + esc(new Date(data.updatedAt).toLocaleString()) + ' · <button class="fwd-dash__link" data-rank-refresh>Refresh</button> · <button class="fwd-dash__link" data-gsc-change>Change property</button>' + ' · <button class="fwd-dash__link" data-gsc-disconnect>Disconnect Google</button></p>';
  }

  function disconnectLink() {
    return '<p class="fwd-dash__muted"><button class="fwd-dash__link" data-gsc-disconnect>Disconnect Google</button></p>';
  }

  function loadRank(siteId, fresh) {
    return api('GET', '/me/sites/' + siteId + '/rankings' + (fresh ? '?fresh=1' : '')).then(function (r) {
      rank[siteId] = r;
    }).catch(function (e) {
      if (e.needs === 'connect') state.google.connected = false;
      else if (e.needs === 'property') state.sites.forEach(function (s) { if (s.id === siteId) s.gsc_property = null; });
      else rank[siteId] = { error: e.message };
    }).then(drawRank);
  }

  function showError(msg) {
    var el = body.querySelector('.fwd-audit__error');
    if (el) {
      el.textContent = msg;
      el.hidden = false;
    }
  }

  function watch(id) {
    if (polling[id]) return;
    polling[id] = true;
    (function tick() {
      api('GET', '/me/audits/' + id).then(function (a) {
        if (a.status === 'done' || a.status === 'failed') {
          delete polling[id];
          load();
          if (a.status === 'failed') showError(a.error || 'The scan failed.');
          return;
        }
        var row = state.audits.filter(function (x) { return x.id === id; })[0];
        if (row) {
          row.progress = a.progress;
          row.status = a.status;
          draw();
          drawRank();
        }
        setTimeout(tick, 3000);
      }).catch(function () { delete polling[id]; });
    })();
  }

  body.addEventListener('change', function (ev) {
    if (ev.target.matches('.fwd-dash__siteselect')) {
      activeSite = ev.target.value;
      drawRank();
    }
  });

  function addKeywords(words) {
    return api('POST', '/me/sites/' + activeSite + '/keywords', { keywords: words }).then(function (r) {
      if (r.skipped) showError(r.skipped + ' keyword(s) were not added because your plan limit was reached.');
      delete rank[activeSite];
      return load();
    }).catch(function (e) { showError(e.message); });
  }

  body.addEventListener('submit', function (ev) {
    if (ev.target.matches('.fwd-dash__kwform')) {
      ev.preventDefault();
      return addKeywords(ev.target.keywords.value);
    }
    if (ev.target.matches('.fwd-dash__prop')) {
      ev.preventDefault();
      return api('POST', '/me/sites/' + activeSite + '/property', { property: ev.target.property.value }).then(load).catch(function (e) { showError(e.message); });
    }
    if (!ev.target.matches('.fwd-dash__add')) return;
    ev.preventDefault();
    api('POST', '/me/sites', { url: ev.target.url.value }).then(load).catch(function (e) { showError(e.message); });
  });

  body.addEventListener('click', function (ev) {
    var t = ev.target;
    if (t.dataset.scan) {
      t.disabled = true;
      api('POST', '/me/sites/' + t.dataset.scan + '/audits').then(function (r) {
        return load().then(function () { watch(r.id); });
      }).catch(function (e) { t.disabled = false; showError(e.message); });
    } else if (t.dataset.remove) {
      if (!window.confirm('Remove this website and stop tracking it?')) return;
      api('DELETE', '/me/sites/' + t.dataset.remove).then(load).catch(function (e) { showError(e.message); });
    } else if (t.dataset.view) {
      api('GET', '/me/audits/' + t.dataset.view).then(function (a) {
        var el = body.querySelector('.fwd-dash__report');
        window.FWDSeoAuditRender(el, a.result, { upgrade: false });
        el.scrollIntoView({ behavior: 'smooth' });
      }).catch(function (e) { showError(e.message); });
    } else if (t.hasAttribute('data-gsc-connect')) {
      t.disabled = true;
      var back = location.href.split('?')[0];
      api('POST', '/me/google/connect', { returnUrl: back }).then(function (r) { location.href = r.url; }).catch(function (e) { t.disabled = false; showError(e.message); });
    } else if (t.hasAttribute('data-gsc-disconnect')) {
      if (!window.confirm('Disconnect Google Search Console? Rankings will stop updating.')) return;
      api('DELETE', '/me/google').then(function () { rank = {}; return load(); });
    } else if (t.hasAttribute('data-gsc-change')) {
      state.sites.forEach(function (s) { if (s.id === activeSite) s.gsc_property = null; });
      delete rank[activeSite];
      drawRank();
    } else if (t.hasAttribute('data-rank-refresh')) {
      t.disabled = true;
      loadRank(activeSite, true);
    } else if (t.dataset.kwAdd) {
      addKeywords([t.dataset.kwAdd]);
    } else if (t.dataset.kwRemove) {
      api('DELETE', '/me/sites/' + activeSite + '/keywords/' + t.dataset.kwRemove).then(function () { delete rank[activeSite]; return load(); }).catch(function (e) { showError(e.message); });
    } else if (t.hasAttribute('data-logout')) {
      api('POST', '/me/logout').then(function () { loggedOut('You are logged out.'); });
    }
  });

  var qs = new URLSearchParams(location.search);
  var notice = qs.get('gsc') === 'connected' ? 'Google Search Console is connected.' : qs.get('gsc_error');
  if (qs.has('gsc') || qs.has('gsc_error')) history.replaceState(null, '', location.pathname);

  load().then(function () {
    if (notice) {
      var el = body.querySelector('.fwd-dash__rank');
      if (el) el.insertAdjacentHTML('beforebegin', '<p class="' + (qs.get('gsc') ? 'fwd-dash__ok' : 'fwd-audit__error') + '">' + esc(notice) + '</p>');
    }
  });
})();
