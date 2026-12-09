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
      draw();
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
      '<section class="fwd-audit__section fwd-dash__soon"><h4>Google rankings</h4><p class="fwd-dash__muted">Coming soon: connect Google Search Console to track your keywords and positions (' + p.keywords + ' keywords, checked ' + esc(p.rankFrequency) + ').</p></section>' +
      (history ? '<section class="fwd-audit__section"><h4>Scan history</h4><table class="fwd-dash__table"><thead><tr><th>Date</th><th>Website</th><th>Score</th><th></th></tr></thead><tbody>' + history + '</tbody></table></section>' : '') +
      '<div class="fwd-audit__report fwd-dash__report" hidden></div>' +
      '<p class="fwd-audit__again"><button class="fwd-dash__link" data-logout>Log out</button></p>';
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
        }
        setTimeout(tick, 3000);
      }).catch(function () { delete polling[id]; });
    })();
  }

  body.addEventListener('submit', function (ev) {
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
    } else if (t.hasAttribute('data-logout')) {
      api('POST', '/me/logout').then(function () { loggedOut('You are logged out.'); });
    }
  });

  load();
})();
