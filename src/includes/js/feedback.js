// Broken-link reports, and one summary of how a visit's searching went, sent
// when the visitor leaves or stops for a while. The summary says what is hard
// to find; it holds nothing about who was looking. Runs before search.js,
// whose events it listens for, and after scrub.js.
(function () {
  function send(what, body) {
    return fetch('/feedback/' + what, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true });
  }

  // One report per link and visit. The button is looked up when details open,
  // since one layout only adds it then.
  var button, status;
  var reported = {};
  var shown = null;
  document.addEventListener('aflink:details', function (event) {
    button = document.querySelector('.report-button');
    status = document.querySelector('.report-status');
    shown = event.detail.row.id;
    // The redesign asks "Did it work?" instead (designs/works.js)
    if (!button) return;
    // Not the disabled attribute, which would drop the keyboard focus
    button.setAttribute('aria-disabled', !!reported[shown]);
    status.textContent = '';
  });
  document.addEventListener('click', function (event) {
    if (!button || event.target !== button) return;
    var id = shown;
    if (reported[id]) return;
    reported[id] = true;
    button.setAttribute('aria-disabled', true);
    send('report', { match: id }).then(function (res) {
      if (!res.ok) throw new Error(res.status);
      if (shown === id) status.textContent = 'Thank you. We will check this link.';
    }).catch(function () {
      reported[id] = false;
      if (shown !== id) return;
      button.setAttribute('aria-disabled', false);
      status.textContent = 'The report did not go through. Try again.';
    });
  });

  if (navigator.globalPrivacyControl) return;

  var SETTLED = 1200;            // typing has stopped
  var IDLE = 5 * 60 * 1000;
  var visit, typing, idle;

  function start() {
    visit = { searches: [], count: 0, clicked: false, scrolled: 0, categories: [] };
  }
  start();

  function active() {
    visit.since = visit.since || Date.now();
    clearTimeout(idle);
    idle = setTimeout(finish, IDLE);
  }

  // The search as it stood when typing stopped
  var pending = null;
  function settle() {
    clearTimeout(typing);
    if (!pending) return;
    var last = visit.searches[visit.searches.length - 1];
    var query = aflinkScrub(pending.query);
    if (!last || last.raw !== pending.query) {
      visit.count++;
      // The first words tried matter most, then where the visitor ended up
      if (visit.searches.length === 10) visit.searches.pop();
      visit.searches.push({ q: query, n: pending.count, raw: pending.query });
    }
    pending = null;
  }

  document.addEventListener('aflink:search', function (event) {
    active();
    clearTimeout(typing);
    pending = event.detail.query ? event.detail : null;
    if (pending) typing = setTimeout(settle, SETTLED);
  });

  document.addEventListener('aflink:follow', function (event) {
    active();
    settle();
    visit.clicked = true;
    visit.link = event.detail.row.id;
    visit.position = event.detail.position || null;
    visit.seconds = Math.round((Date.now() - visit.since) / 1000);
  });

  // How far down the list, and the last categories passed
  var headings = Array.from(document.querySelectorAll('h3.category, .group header :is(h2, h3)'));
  var list = document.querySelector('#link-list, #hits');
  var waiting = false;
  window.addEventListener('scroll', function () {
    if (waiting || list.hidden) return;
    waiting = true;
    setTimeout(function () {
      waiting = false;
      if (list.hidden) return;
      active();
      var box = list.getBoundingClientRect();
      if (!box.height) return;
      var far = Math.round(100 * (window.innerHeight - box.top) / box.height);
      visit.scrolled = Math.max(visit.scrolled, Math.min(100, Math.max(0, far)));
      var passed = headings.filter(function (h) { return h.offsetParent && h.getBoundingClientRect().top < window.innerHeight / 2; }).pop();
      var name = passed && passed.firstChild.textContent.trim();
      if (name && visit.categories.indexOf(name) < 0) visit.categories = visit.categories.concat(name).slice(-10);
    }, 250);
  }, { passive: true });

  function finish() {
    clearTimeout(idle);
    settle();
    if (visit.count || visit.clicked || visit.scrolled) {
      navigator.sendBeacon('/feedback/signals', JSON.stringify({
        searches: visit.searches.map(function (s) { return { q: s.q, n: s.n }; }),
        count: visit.count,
        clicked: visit.clicked,
        link: visit.link,
        position: visit.position,
        seconds: visit.seconds,
        scrolled: visit.scrolled,
        categories: visit.categories
      }));
    }
    start();
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') finish(); });
})();
