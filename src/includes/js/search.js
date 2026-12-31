// Homepage search, link clicks and the two dialogs. Runs at the end of the
// page, after search-match.js.
(function () {
  function $(selector, root) { return (root || document).querySelector(selector); }
  function $$(selector, root) { return Array.from((root || document).querySelectorAll(selector)); }

  var searchBox = $('#search-form');
  var results = $('#search-results');
  var linkList = $('#link-list');
  var unofficialSection = $('#unofficial');
  var heading = $('#list-heading');
  var headingAll = heading.textContent;
  var headingText = headingAll;
  var noResults = $('#no-results');
  var yourLinks = $('#your-links');
  var views = $('#views');
  var spelling = $('#spelling');
  var exitDialog = $('#exit-modal');
  var detailDialog = $('#detail-modal');

  var searchParams = new URLSearchParams(window.location.search);

  function updateSearchParams(query) {
    var params = '';
    if (query) {
      searchParams.set('q', query);
      searchParams.delete('view');
      params = '?' + searchParams.toString();
    } else {
      searchParams.delete('q');
    }
    if (view !== 'all') params += (params ? '&' : '?') + 'view=' + view;
    var url = window.location.origin + window.location.pathname + params;
    window.history.replaceState({ path: url }, '', url);
  }

  // If search string has a hidden space anywhere inside it, it comes from autocomplete, so automatically go to the first result
  // https://bugzilla.mozilla.org/show_bug.cgi?id=386591#c32
  // Cleared once a row has been followed (or none matched), so later typing
  // in the box searches normally instead of auto-following the first match
  var autocompleted = (searchParams.get('q') || '').includes('\u200b');

  // A suggestion is "<title><hidden space> {CATEGORY}" (see search_worker/src/index.js).
  // Both halves matter: the title becomes the query, and the category picks the
  // right row when several links share a title or contain each other's names —
  // without it, choosing "milSuite" in the address bar can open a different link
  // that merely matched first.
  var picked = { title: null, category: null };
  if (autocompleted) {
    var raw = searchParams.get('q');
    var split = raw.indexOf('\u200b');
    var tail = raw.slice(split).match(/\{(.*)\}\s*$/);
    picked.title = raw.slice(0, split);
    picked.category = tail ? tail[1] : null;
  }

  // Every link row in page order, with its pristine text: search decorates the
  // row, and matching must read the original. While searching, matches move
  // into #search-results in ranked order; clearing puts them back.
  var rows = $$('#link-list .link-container, #unofficial-list .link-container').map(function (el, order) {
    var link = $('.main-link', el);
    var summary = $('.summary-text', el);
    var more = $('.summary-more', el);
    var categoryHeading = $('.category', el.parentNode);
    var category = categoryHeading ? categoryHeading.textContent : AflinkSearch.UNOFFICIAL_CATEGORY;
    var label = categoryHeading ? category : 'Unofficial';
    var tag = document.createElement('span');
    tag.className = categoryHeading ? 'result-cat' : 'result-cat unofficial';
    tag.textContent = label;
    $('.link-title', el).append(tag);
    return {
      el: el,
      order: order,
      link: link,
      summary: summary,
      more: more,
      category: category,
      label: label,
      tag: tag,
      home: el.parentNode,
      title: link.textContent,
      url: link.getAttribute('href'),
      summaryText: summary ? summary.textContent : '',
      description: more ? more.dataset.description || '' : '',
      id: link.dataset.contentId,
      terms: el.dataset.terms || '',
      tags: (el.dataset.tags || '').split(' '),
      open: el.dataset.access === 'open',
      government: el.dataset.access === 'government',
      isNew: el.hasAttribute('data-new'),
      milOnly: !!$('.mil-only', el)
    };
  });

  // The buttons above the list: a view shows some rows and searches only those.
  // An address-bar suggestion always searches every row, as the worker does.
  var view = autocompleted ? 'all' : searchParams.get('view');
  if (!$('[data-view="' + (view || '').replace(/[^a-z-]/g, '') + '"]', views)) view = 'all';
  function countIn(name) {
    return rows.filter(function (row) { return inView(row, name); }).length;
  }
  function inView(row, name) {
    name = name || view;
    return name === 'all' || (name === 'open' ? row.open && !row.milOnly : name === 'new' ? row.isNew : row.tags.indexOf(name) > -1);
  }
  var viewNote = $('#view-note');
  var VIEW_NAMES = { 'dod-wide': 'DoD-wide', 'guard-reserve': 'Guard and Reserve', civilian: 'Civilian', 'space-force': 'Space Force', open: 'No-CAC', 'new': 'New' };
  function markView() {
    viewNote.hidden = view === 'all';
    if (view !== 'all') $('#view-note-text').textContent = 'Only the ' + countIn(view) + ' ' + VIEW_NAMES[view] + ' links are shown and searched.';
    headingText = view === 'all' ? headingAll : VIEW_NAMES[view] + ' Links';
    $$('[data-view]', views).forEach(function (button) {
      var on = button.dataset.view === view;
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', on);
    });
  }
  function setView(chosen) {
    view = chosen;
    markView();
    search();
  }
  $$('[data-view]', views).forEach(function (button) {
    var count = document.createElement('span');
    count.className = 'view-count';
    count.textContent = ' ' + countIn(button.dataset.view);
    button.append(count);
    button.addEventListener('click', function () { setView(button.dataset.view); });
  });
  var viewAll = $('#view-all');
  viewAll.addEventListener('click', function () { setView('all'); });
  markView();
  views.hidden = false;

  // Tells pins.js and feedback.js what happened on the page
  function announce(name, detail) {
    document.dispatchEvent(new CustomEvent('aflink:' + name, { detail: detail }));
  }

  // Anonymous event, so the analytics page can rank resources; gtag delivers
  // via sendBeacon so navigation isn't delayed
  function reportClick(row, url) {
    announce('follow', { row: row, position: Array.from(results.children).indexOf(row.el) + 1 });
    if (typeof gtag === 'function') {
      gtag('event', 'link_click', { link_title: row.title, link_url: url, link_category: row.category });
    }
  }

  // The page behind an open dialog does not scroll, and keeps its width
  // without its scrollbar
  function openDialog(dialog) {
    if (dialog.open) return;
    var scrollbar = window.innerWidth - document.documentElement.clientWidth;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    document.body.style.paddingRight = scrollbar + 'px';
  }

  [exitDialog, detailDialog].forEach(function (dialog) {
    dialog.addEventListener('close', function () {
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
    });
    // The dialog element fills the window around its box; a drag that starts
    // in the box and ends outside does not close it
    var pressed = null;
    dialog.addEventListener('mousedown', function (event) { pressed = event.target; });
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog && pressed === dialog) dialog.close();
    });
  });

  // Show the exit dialog after clicking a link
  rows.forEach(function (row) {
    row.link.addEventListener('click', function (event) {
      reportClick(row, row.link.href);
      // A new tab or window leaves this page as it was
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      $('.title', exitDialog).textContent = row.title;
      // The URL doubles as a working link: the navigation this click starts can
      // hang for a long time on a slow destination, and the dialog is the only
      // thing on screen at that point. title= carries the full URL because the
      // display is truncated with an ellipsis.
      var again = $('.link a', exitDialog);
      again.href = again.title = again.textContent = row.link.href;
      $('.mil-note', exitDialog).hidden = !row.milOnly;
      openDialog(exitDialog);
    });
  });

  // Coming back (Back button, bfcache restore) can hand us the page with the
  // dialog still up
  window.addEventListener('pageshow', function () {
    exitDialog.close();
  });

  // Link details: the "…" after a summary opens a dialog with the full
  // description, filled from the row it sits in
  var detailRow = null;
  rows.forEach(function (row) {
    if (!row.more) return;
    row.more.addEventListener('click', function () {
      detailRow = row;
      $('.modal-title', detailDialog).textContent = row.title;
      $('.meta', detailDialog).textContent = row.more.dataset.meta || '';
      $('.description', detailDialog).textContent = row.description || row.summaryText;
      $('.open-link', detailDialog).href = $('.open-link', detailDialog).title = row.url;
      $('.url', detailDialog).href = $('.url', detailDialog).textContent = row.url;
      $('.edit-link', detailDialog).href = $('.override-edit', row.el).href;
      $('.delete-link', detailDialog).href = $('.override-delete', row.el).href;
      var access = row.milOnly ? '' : row.open ? 'Opens without a CAC, as far as we know. It may still ask for a username.'
        : row.government ? 'Expect to sign in with a CAC or another government login.' : '';
      $('.access-note', detailDialog).textContent = access;
      $('.access-note', detailDialog).hidden = !access;
      announce('details', { row: row, dialog: detailDialog });
      openDialog(detailDialog);
    });
  });
  $('.close-dialog', detailDialog).addEventListener('click', function () { detailDialog.close(); });
  // Safari does not focus a clicked button, so it would not get focus back
  detailDialog.addEventListener('close', function () { detailRow.more.focus({ preventScroll: true }); });
  $('.open-link', detailDialog).addEventListener('click', function () { reportClick(detailRow, this.href); });
  $('.url', detailDialog).addEventListener('click', function () { reportClick(detailRow, this.href); });

  // Escape hides an open .mil tooltip until the pointer or focus leaves its icon
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') $$('.mil-only:hover, .mil-only:focus').forEach(function (el) { el.classList.add('tip-off'); });
  });
  ['mouseleave', 'blur'].forEach(function (type) {
    $$('.mil-only').forEach(function (el) {
      el.addEventListener(type, function () { el.classList.remove('tip-off'); });
    });
  });

  // Matching rules live in search-match.js, which the autocomplete worker
  // imports too — keeping address-bar suggestions and on-page results in
  // agreement. Change matching there, never here.
  var parseQuery = AflinkSearch.parseQuery;
  var matchRanges = AflinkSearch.matchRanges;
  var snippet = AflinkSearch.snippet;

  function sameText(a, b) {
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }

  // Set an element's text with <mark> around the given index ranges, merged
  // and in order. Ranges are [start, end] inclusive.
  function highlight(el, text, ranges) {
    var merged = [];
    ranges.slice().sort(function (x, y) { return x[0] - y[0]; }).forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    });
    var pos = 0;
    el.textContent = '';
    merged.forEach(function (r) {
      var mark = document.createElement('mark');
      mark.textContent = text.slice(r[0], r[1] + 1);
      el.append(text.slice(pos, r[0]), mark);
      pos = r[1] + 1;
    });
    el.append(text.slice(pos));
  }

  // Highlight title matches; a text-only match shows the matched passage in
  // place of the summary
  function decorate(row, result, words) {
    highlight(row.link, row.title, result.matched ? result.ranges : []);
    var excerpt = result.matched && !result.ranges.length && result.inText
      ? (snippet(row.summaryText, words) || snippet(row.description, words))
      : null;
    if (row.summary) highlight(row.summary, excerpt ? excerpt.text : row.summaryText, excerpt ? excerpt.ranges : []);
    highlight(row.tag, row.label, matchRanges(row.label, words));
  }

  // Description-only matches sit behind this button when better ones exist
  var moreResults = document.createElement('button');
  moreResults.type = 'button';
  moreResults.className = 'list-group-item list-group-item-action more-results';
  moreResults.addEventListener('click', function () {
    moreResults.remove();
    Array.from(results.children).forEach(function (el) { el.hidden = false; });
  });

  // Show the matches, or every row back in its category when there is no query
  function show(strong, weak, searching) {
    var found = strong.length > 0;
    heading.textContent = found ? 'Search results' : headingText;
    yourLinks.classList.toggle('searching', searching);
    results.hidden = !found;
    linkList.hidden = searching;
    if (unofficialSection) unofficialSection.hidden = searching;
    noResults.hidden = !searching || found;
    rows.forEach(function (row) {
      row.el.hidden = !searching && !inView(row);
      if (!searching) row.home.append(row.el);
    });
    // A category with nothing to show goes with its heading
    if (!searching) $$('#link-list > .list-group, #unofficial').forEach(function (group) {
      group.hidden = !$('.link-container:not([hidden])', group);
    });
    results.replaceChildren();
    strong.forEach(function (row) { results.append(row.el); });
    if (weak.length) results.append(moreResults);
    weak.forEach(function (row) {
      row.el.hidden = true;
      results.append(row.el);
    });
  }

  // The rows in this view (or everywhere) that match, best first; each row
  // shows what matched
  function match(words, everywhere) {
    var hits = [];
    rows.forEach(function (row) {
      if (!everywhere && !inView(row)) return;
      row.prepared = row.prepared || AflinkSearch.prepareLink({
        title: row.title,
        url: row.url,
        category: row.category,
        summary: row.summaryText,
        description: row.description,
        terms: row.terms,
        milOnly: row.milOnly,
        popular: Number(row.el.dataset.popular) || 0,
        unofficial: row.category === AflinkSearch.UNOFFICIAL_CATEGORY
      });
      var result = AflinkSearch.matchPrepared(row.prepared, words);
      decorate(row, result, words);
      if (result.matched) hits.push({ row: row, score: result.score });
    });
    // Best first; ties keep page order, as the worker's suggestions do
    hits.sort(function (x, y) { return y.score - x.score || x.row.order - y.row.order; });
    return hits;
  }

  // The query in the spelling the links use, for one that finds nothing; one
  // for each view
  var spellers = {};

  // Filter links on the search box's text; returns the matches to its own words,
  // best first
  function search() {
    var query = searchBox.value.trim();
    // Every whitespace-separated word must match; see search-match.js
    var words = parseQuery(searchBox.value.toLowerCase());
    var hits = match(words);
    var fixed = null;
    // Rows that match but are not in this view
    var others = view !== 'all' && words.length ? match(words, true).length - hits.length : 0;
    viewAll.textContent = others ? 'Show ' + others + (hits.length ? ' more' : '') + ' in all links' : 'Show all links';
    if (words.length && !hits.length && !others) {
      var fixSpelling = spellers[view] = spellers[view] || AflinkSearch.speller(rows.filter(function (row) { return inView(row); }).map(function (row) { return row.prepared; }));
      fixed = fixSpelling(query);
      if (fixed) {
        words = parseQuery(fixed);
        hits = match(words);
      }
    }
    spelling.hidden = !fixed;
    $('em', spelling).textContent = query;
    $('strong', spelling).textContent = fixed || '';

    // Text-only matches fold behind a button unless nothing else matched
    var strongMin = AflinkSearch.RANK.strongPerWord * words.length;
    var strong = hits.filter(function (h) { return h.score >= strongMin; });
    var weak = hits.filter(function (h) { return h.score < strongMin; });
    if (!strong.length) { strong = weak; weak = []; }
    moreResults.textContent = weak.length + ' more mention “' + (fixed || query) + '” in ' +
      (weak.length === 1 ? 'its description' : 'their descriptions');
    $('em', noResults).textContent = query.toLowerCase();
    var getRow = function (h) { return h.row; };
    if (words.length) show(strong.map(getRow), weak.map(getRow), true);
    else show([], [], false);

    $('#search-status').textContent = !words.length ? '' : !hits.length ? 'No results for ' + query
      : (fixed ? 'No results for ' + query + '. Showing ' + fixed + ': ' : '') + (strong.length === 1 ? '1 result' : strong.length + ' results');
    updateSearchParams(searchBox.value);
    var suggest = $('#suggest-missing');
    var suggestURL = new URL(suggest.href);
    suggestURL.searchParams.set('title', query);
    suggest.href = suggestURL;
    announce('search', { query: query, count: fixed ? 0 : hits.length + others });
    // A guess is only shown: Enter or a suggestion must not follow it
    return words.length && !fixed ? hits.map(getRow) : [];
  }

  // `input` covers typing, pasting and dictation. Not `change`: it comes as the
  // box loses focus, and moving rows then would swallow the click that took it.
  searchBox.addEventListener('input', search);
  searchBox.addEventListener('search', search);
  // A key still held from the page before (an address-bar search) only repeats
  searchBox.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || event.repeat || event.isComposing) return;
    var top = search()[0];
    if (top) top.link.click();
  });

  announce('ready', { rows: rows });

  // Update search field based on parameters on pageload
  if (searchParams.has('q')) {
    // Search on the suggestion's title alone — the category suffix after the
    // hidden space is for picking the row, not for matching
    searchBox.value = autocompleted ? picked.title : searchParams.get('q');
    var hits = search();

    // Follow the suggestion the user actually chose: the row whose title and
    // category match it, falling back to the top result when the suggestion
    // came from somewhere else (an older worker, a bookmarked ?q= URL)
    if (autocompleted && hits.length) {
      var exact = hits.find(function (row) {
        return sameText(row.title, picked.title) && (!picked.category || sameText(row.category, picked.category));
      });
      (exact || hits[0]).link.click();
    }
  } else if (view !== 'all') {
    search();
  }
})();
