// "Your links": links a visitor pinned and the ones they opened last, kept in
// this browser's localStorage and sent nowhere. Runs before search.js, whose
// events it listens for.
(function () {
  function $(selector) { return document.querySelector(selector); }
  var RECENT = 5;
  var rows = {};   // content id: row

  // Storage can be blocked; the pins then last as long as the page
  var kept = {};
  function read(name) {
    try {
      var list = JSON.parse(localStorage.getItem('aflink-' + name) || '[]');
      return Array.isArray(list) ? list.filter(function (id) { return typeof id === 'string'; }) : [];
    } catch (e) { return kept[name] || []; }
  }
  function write(name, list) {
    kept[name] = list;
    try { localStorage.setItem('aflink-' + name, JSON.stringify(list)); } catch (e) {}
  }

  function chip(row, pinned) {
    var link = document.createElement('a');
    link.className = 'your-link' + (pinned ? ' pinned' : '');
    link.href = row.url;
    link.title = row.title;
    link.textContent = (pinned ? '★ ' : '') + row.title;
    // Opens as the row's own link does; a new tab is left to the browser
    link.addEventListener('click', function (event) {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      row.link.click();
    });
    return link;
  }

  function draw() {
    var pins = read('pins').filter(function (id) { return rows[id]; });
    var recent = read('recent').filter(function (id) { return rows[id] && pins.indexOf(id) < 0; });
    $('#your-links').hidden = !pins.length && !recent.length;
    $('#your-links-list').replaceChildren.apply($('#your-links-list'),
      pins.map(function (id) { return chip(rows[id], true); }).concat(recent.map(function (id) { return chip(rows[id], false); })));
    $('#copy-pins').hidden = !pins.length;
    $('#clear-recent').hidden = !recent.length;
    Object.keys(rows).forEach(function (id) { mark(rows[id].pin, pins.indexOf(id) > -1); });
  }

  function mark(button, on) {
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', on);
    button.textContent = on ? '★' : '☆';
  }

  function toggle(id) {
    var pins = read('pins');
    write('pins', pins.indexOf(id) < 0 ? pins.concat(id) : pins.filter(function (pin) { return pin !== id; }));
    draw();
  }

  document.addEventListener('aflink:ready', function (event) {
    event.detail.rows.forEach(function (row) {
      rows[row.id] = row;
      row.pin = row.el.querySelector('.pin-link');
      row.pin.hidden = false;
      row.pin.addEventListener('click', function () { toggle(row.id); });
    });
    draw();
    offerShared();
  });

  document.addEventListener('aflink:follow', function (event) {
    var id = event.detail.row.id;
    write('recent', [id].concat(read('recent').filter(function (other) { return other !== id; })).slice(0, RECENT));
    // Drawn when the visitor comes back: moving it now would shift the page
  });
  window.addEventListener('pageshow', function (event) { if (event.persisted) draw(); });
  // Pinned in another tab
  window.addEventListener('storage', draw);

  var shown = null;
  document.addEventListener('aflink:details', function (event) {
    shown = event.detail.row.id;
    markButton();
  });
  function markButton() {
    var on = read('pins').indexOf(shown) > -1;
    $('.pin-button').textContent = on ? 'Unpin' : 'Pin';
    $('.pin-button').setAttribute('aria-pressed', on);
  }
  $('.pin-button').addEventListener('click', function () { toggle(shown); markButton(); });

  $('#clear-recent').addEventListener('click', function () { write('recent', []); draw(); });

  // A link that carries the pins after its "#", which browsers never send to
  // a server
  $('#copy-pins').addEventListener('click', function () {
    var url = window.location.origin + '/#pins=' + read('pins').filter(function (id) { return rows[id]; }).join(',');
    navigator.clipboard.writeText(url).then(function () {
      $('#pins-status').textContent = 'Link copied. Open it in another browser to add these pins there.';
    }, function () {
      $('#pins-status').textContent = url;
    });
  });

  // Asks before adding pins from such a link
  function offerShared() {
    var sent = window.location.hash.match(/^#pins=(.+)$/);
    if (!sent) return;
    var pins = read('pins');
    var added = sent[1].split(',').filter(function (id, i, all) { return rows[id] && pins.indexOf(id) < 0 && all.indexOf(id) === i; });
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (!added.length) return;
    $('#shared-pins-text').textContent = 'This link carries ' + (added.length === 1 ? '1 pin: ' : added.length + ' pins: ') +
      added.map(function (id) { return rows[id].title; }).join(', ') + '.';
    $('#shared-pins').hidden = false;
    $('#add-pins').onclick = function () { write('pins', read('pins').concat(added)); $('#shared-pins').hidden = true; draw(); };
    $('#skip-pins').onclick = function () { $('#shared-pins').hidden = true; };
  }
  window.addEventListener('hashchange', offerShared);
})();
