/* FWD SEO Audit front end. No dependencies. */
(function () {
  'use strict';
  var cfg = window.FWDSeoAudit || {};
  var STEPS = ['Checking robots.txt and sitemap…', 'Crawling your pages…', 'Reviewing titles, headings and content…', 'Running Google PageSpeed…', 'Scoring your site…'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function scoreClass(n) {
    return n >= 80 ? 'good' : n >= 50 ? 'ok' : 'bad';
  }
  function api(path, opts) {
    return fetch(cfg.api + path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts)).then(function (r) {
      return r.json().then(function (body) {
        if (!r.ok) throw new Error(body.message || body.error || 'Something went wrong. Please try again.');
        return body;
      });
    });
  }

  window.FWDSeoAuditRender = function (report, r, opts) {
    opts = opts || {};
    report.hidden = false;
    var s = r.score;
    var cats = Object.keys(s.categories).map(function (k) {
      var c = s.categories[k];
      return '<li><span>' + esc(c.label) + '</span><span class="fwd-audit__meter"><i class="' + scoreClass(c.score) + '" style="width:' + c.score + '%"></i></span><b>' + c.score + '</b></li>';
    }).join('');

    var psi = '';
    if (r.pagespeed && r.pagespeed.ok) {
      var ps = r.pagespeed.scores;
      var f = r.pagespeed.field || {};
      var tile = function (label, v) {
        return '<div class="fwd-audit__tile ' + (v == null ? '' : scoreClass(v)) + '"><b>' + (v == null ? '–' : v) + '</b><span>' + label + '</span></div>';
      };
      var cwv = function (label, m, fmt) {
        if (!m) return '';
        return '<li>' + label + ': <b>' + esc(fmt(m.p75)) + '</b> <em class="r-' + esc(m.rating) + '">' + esc(String(m.rating).toLowerCase()) + '</em></li>';
      };
      var fieldHtml = [
        cwv('Largest Contentful Paint', f.lcp, function (v) { return (v / 1000).toFixed(1) + ' s'; }),
        cwv('Interaction to Next Paint', f.inp, function (v) { return v + ' ms'; }),
        cwv('Cumulative Layout Shift', f.cls, function (v) { return (v / 100).toFixed(2); }),
      ].join('');
      psi = '<section class="fwd-audit__section"><h4>Google PageSpeed (mobile)</h4><div class="fwd-audit__tiles">' +
        tile('Performance', ps.performance) + tile('SEO', ps.seo) + tile('Accessibility', ps.accessibility) + tile('Best practices', ps.bestPractices) +
        '</div>' + (fieldHtml ? '<p class="fwd-audit__sub">Real visitors (Chrome UX Report)</p><ul class="fwd-audit__cwv">' + fieldHtml + '</ul>' : '') +
        (r.pagespeed.opportunities.length ? '<p class="fwd-audit__sub">Biggest speed opportunities</p><ul class="fwd-audit__opps">' + r.pagespeed.opportunities.map(function (o) {
          return '<li>' + esc(o.title) + ' <em>save ~' + (o.savingsMs / 1000).toFixed(1) + ' s</em></li>';
        }).join('') + '</ul>' : '') + '</section>';
    }

    var issues = r.issues.map(function (i) {
      var pages = i.pages && i.pages.length ? '<ul class="fwd-audit__pages">' + i.pages.slice(0, 10).map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + (i.count > 10 ? '<li>…and ' + (i.count - 10) + ' more</li>' : '') + '</ul>' : '';
      return '<details class="fwd-audit__issue sev-' + esc(i.severity) + '"><summary><span class="fwd-audit__badge">' + esc(i.severity) + '</span>' + esc(i.title) + '</summary>' +
        '<div>' + (i.fix ? '<p><b>How to fix:</b> ' + esc(i.fix) + '</p>' : '') + (i.detail ? '<p>' + esc(i.detail) + '</p>' : '') + pages + '</div></details>';
    }).join('');

    var passed = r.passed.map(function (p) { return '<li>' + esc(p.title) + '</li>'; }).join('');

    var cta = '<div class="fwd-audit__cta"><div><h4>Want these issues fixed?</h4><p>Our team can fix every item in this report and grow your rankings.</p></div>' +
      (cfg.ctaUrl ? '<a class="fwd-audit__btn" href="' + esc(cfg.ctaUrl) + '">' + esc(cfg.ctaText || 'Talk to us') + '</a>' : '') + '</div>';
    var upgrade = opts.upgrade && cfg.pricingUrl ? '<div class="fwd-audit__upgrade"><p><b>Track your Google rankings every week.</b> Pro adds full-site scans up to 500 pages, Search Console rankings and monthly reports.</p><a class="fwd-audit__btn fwd-audit__btn--ghost" href="' + esc(cfg.pricingUrl) + '">See plans</a></div>' : '';

    report.innerHTML =
      '<header class="fwd-audit__head"><div class="fwd-audit__ring ' + scoreClass(s.overall) + '" style="--p:' + s.overall + '"><b>' + s.overall + '</b><span>Grade ' + esc(s.grade) + '</span></div>' +
      '<div><h3>SEO audit for ' + esc(r.site.replace(/^https?:\/\//, '')) + '</h3><p>' + r.summary.pagesCrawled + ' pages checked · <span class="c">' + r.summary.critical + ' critical</span> · <span class="w">' + r.summary.warnings + ' warnings</span> · ' + r.summary.notices + ' notices</p>' +
      '<p class="fwd-audit__sub">Checked ' + esc(new Date(r.finishedAt).toLocaleString()) + '</p></div></header>' +
      '<section class="fwd-audit__section"><h4>Scores by area</h4><ul class="fwd-audit__cats">' + cats + '</ul></section>' +
      cta +
      '<section class="fwd-audit__section"><h4>Issues to fix (' + r.issues.length + ')</h4>' + (issues || '<p>No issues found. Nice work.</p>') + '</section>' +
      psi +
      (passed ? '<section class="fwd-audit__section"><h4>What is working</h4><ul class="fwd-audit__passed">' + passed + '</ul></section>' : '') +
      upgrade +
      '<p class="fwd-audit__again">' + (opts.upgrade ? '<a href="' + esc(location.pathname) + '">Audit another website</a> · ' : '') + '<a href="#" data-print>Print or save as PDF</a></p>';
    report.querySelector('[data-print]').addEventListener('click', function (e) { e.preventDefault(); window.print(); });
  };


  function init(root) {
    var form = root.querySelector('.fwd-audit__form');
    var errorEl = root.querySelector('.fwd-audit__error');
    var progress = root.querySelector('.fwd-audit__progress');
    var bar = root.querySelector('.fwd-audit__bar span');
    var statusEl = root.querySelector('.fwd-audit__status');
    var report = root.querySelector('.fwd-audit__report');

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
      form.hidden = false;
      progress.hidden = true;
      if (window.turnstile) window.turnstile.reset();
    }

    function poll(id, tick) {
      api('/audits/' + encodeURIComponent(id))
        .then(function (a) {
          if (a.status === 'done') return render(a.result);
          if (a.status === 'failed') return showError(a.error || 'We could not audit this site.');
          var pct = Math.max(5, Math.min(95, a.progress || tick * 3));
          bar.style.width = pct + '%';
          statusEl.textContent = STEPS[Math.min(STEPS.length - 1, Math.floor(tick / 4))];
          setTimeout(function () { poll(id, tick + 1); }, 2500);
        })
        .catch(function (e) { showError(e.message); });
    }

    function start(id) {
      form.hidden = true;
      errorEl.hidden = true;
      progress.hidden = false;
      report.hidden = true;
      poll(id, 0);
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var data = new FormData(form);
      var tsInput = form.querySelector('[name="cf-turnstile-response"]');
      var btn = form.querySelector('button');
      btn.disabled = true;
      api('/audits', {
        method: 'POST',
        body: JSON.stringify({
          url: data.get('url'),
          email: data.get('email'),
          turnstile: tsInput ? tsInput.value : '',
          page: location.href,
        }),
      })
        .then(function (res) {
          history.replaceState(null, '', res.reportUrl);
          start(res.id);
          if (window.dataLayer) window.dataLayer.push({ event: 'seo_audit_started', audit_site: res.site });
        })
        .catch(function (e) { showError(e.message); })
        .finally(function () { btn.disabled = false; });
    });

    function render(r) {
      progress.hidden = true;
      window.FWDSeoAuditRender(report, r, { upgrade: true });
      report.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (window.dataLayer) window.dataLayer.push({ event: 'seo_audit_completed', audit_score: r.score.overall });
    }

    var existing = new URLSearchParams(location.search).get('audit');
    if (existing && /^[0-9a-f-]{36}$/.test(existing)) start(existing);
  }

  document.querySelectorAll('[data-fwd-audit]').forEach(init);
})();
