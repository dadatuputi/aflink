// The redesigned homepages: search, views, pins, recent links, details and the
// "opening" dialog. One script for every layout. It reads each link from its
// details popover, and copies a list's own rows for the pins.
// Matching lives in search-match.js, which the search worker shares.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const $$ = (selector, from = document) => [...from.querySelectorAll(selector)]
  const S = AflinkSearch
  const q = $('#q')
  const browse = $('#browse')
  const results = $('#results')
  const hitList = $('#hits')
  const leaving = $('#leaving')
  const viewForm = $('#views')
  const boxes = $$('input', viewForm)
  const WORD = { open: 'No CAC', cac: 'CAC', mil: '.mil only' }
  const RECENT = 5

  const announce = (name, detail) => document.dispatchEvent(new CustomEvent('aflink:' + name, { detail }))
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

  const links = $$('.details').map((details, order) => {
    const { category, group, terms, access, popular, summary } = details.dataset
    const link = {
      id: details.id.slice(2), details, order, category, group, terms, access, summary,
      in: details.dataset.in.split(' '),
      dropped: 'dropped' in details.dataset,
      official: details.dataset.official === 'true',
      title: $('h2', details).textContent,
      url: $('.url', details).getAttribute('href'),
      description: $('.about', details).textContent,
    }
    link.host = new URL(link.url).host.replace(/^www\./, '')
    link.prepared = S.prepareLink({ ...link, milOnly: access === 'mil', popular: Number(popular) || 0, unofficial: !link.official })
    return link
  })
  const byId = new Map(links.map(link => [link.id, link]))
  const linkOf = el => {
    const at = el.closest('[data-id], .details')
    return at && byId.get(at.dataset.id || at.id.slice(2))
  }

  // Pins and recent links, in this browser only. Storage can be blocked; they
  // then last as long as the page.
  const kept = {}
  function read (name) {
    try {
      const list = JSON.parse(localStorage.getItem('aflink-' + name) || '[]')
      return Array.isArray(list) ? list.filter(id => byId.has(id)) : []
    } catch { return kept[name] || [] }
  }
  function write (name, list) {
    kept[name] = list
    try { localStorage.setItem('aflink-' + name, JSON.stringify(list)) } catch {}
  }

  // Runs a change that can remove the focused button, then keeps the focus on
  // the page: on the same link's row, the given fallback or the search box
  function keepFocus (change, fallback, at = document.activeElement) {
    const id = at.closest('[data-id]')?.dataset.id
    change()
    if (at === document.body || (at.isConnected && at.checkVisibility())) return
    const same = id && $$(`[data-id="${CSS.escape(id)}"] > a, .hit[data-id="${CSS.escape(id)}"] a`)
    const next = [...(same || []), fallback].find(el => el?.checkVisibility()) || q
    next.focus()
  }

  // Toast. One with Undo stays until it is dismissed or something else is clicked
  const toast = $('#toast')
  let hiding
  const hush = () => keepFocus(() => toast.hidePopover(), focusBefore)
  let focusBefore = null
  function say (text, undo) {
    const [undoButton, dismiss] = $$('button', toast)
    undoButton.hidden = dismiss.hidden = !undo
    undoButton.onclick = () => { undo(); hush() }
    dismiss.onclick = hush
    if (!toast.contains(document.activeElement)) focusBefore = document.activeElement
    toast.showPopover()
    // Set once it shows, so that it is read out
    $('span', toast).textContent = text
    clearTimeout(hiding)
    if (!undo) hiding = setTimeout(hush, 6000)
  }
  document.addEventListener('click', event => {
    if (toast.matches(':popover-open') && !toast.contains(event.target)) toast.hidePopover()
  }, true)

  function togglePin (link) {
    const before = read('pins')
    const on = before.includes(link.id)
    write('pins', on ? before.filter(id => id !== link.id) : [...before, link.id])
    drawYours()
    say(`${on ? 'Unpinned' : 'Pinned'} ${link.title}`, () => { write('pins', before); drawYours() })
  }

  // A copy of the link's row in the list
  function rowOf (id) {
    const row = $(`#browse .links [data-id="${CSS.escape(id)}"]`).cloneNode(true)
    row.hidden = false
    return row
  }
  const drawYours = () => keepFocus(fillYours)
  function fillYours () {
    const pins = read('pins')
    const recent = read('recent').filter(id => !pins.includes(id)).slice(0, RECENT)
    for (const [box, ids] of [[$('#pinned'), pins], [$('#recent'), recent]]) {
      box.hidden = !ids.length
      $('ul', box).replaceChildren(...ids.map(rowOf))
    }
    $('#yours').hidden = !pins.length && !recent.length
    $$('.pin').forEach(markPin)
    announce('yours', { pins })
  }
  function markPin (button) {
    const link = linkOf(button)
    if (!link) return
    const on = read('pins').includes(link.id)
    button.textContent = on ? 'Unpin' : 'Pin'
    button.setAttribute('aria-label', `${on ? 'Unpin' : 'Pin'} ${link.title}`)
  }

  // Views: the page's CSS hides rows; this counts them and filters the search.
  // An address-bar suggestion searches everything, as the worker does.
  const params = new URLSearchParams(location.search)
  const suggested = (params.get('q') || '').includes('\u200b')
  const chosen = () => boxes.filter(box => box.checked)
  const inViews = link => chosen().every(box => link.in.includes(box.value))
  const nameOf = box => box.dataset.name ||= box.parentNode.childNodes[1].textContent.trim()
  const viewNames = () => chosen().map(nameOf).join(' + ')
  function setViews (names) { boxes.forEach(box => { box.checked = names.includes(box.value) }) }

  function drawViews () {
    const shown = links.filter(inViews)
    $('#view-note').textContent = `${viewNames()} only: ${plural(shown.length, 'link')}.`
    $('.views-open').textContent = chosen().length ? `Filter (${chosen().length})` : 'Filter'
    for (const group of $$('.group, .task, .part', browse)) {
      const n = $$('li[data-id]', group).filter(li => inViews(byId.get(li.dataset.id))).length
      group.hidden = !n
      const count = $('.n', group)
      if (count) count.textContent = n
      const listed = $(`.contents a[href="#${group.id}"] + .n`)
      if (listed) listed.textContent = n
    }
    announce('views', { shown, on: chosen().length > 0 })
    return shown.length
  }
  function changeViews (at) {
    let n
    keepFocus(() => { n = drawViews(); search(); address() }, boxes[0].checkVisibility() ? boxes[0] : $('.views-open'), at)
    if (results.hidden) $('#said').textContent = chosen().length ? $('#view-note').textContent : `All ${plural(n, 'link')}.`
  }

  // Search
  const NO_CAC = /\b(?:no|without(?: an?)?|w\/o) cac\b/i
  let hits = []
  let speller
  let only = null   // a group the results are narrowed to (tabs.js)

  function match (words, within) {
    return links.filter(within)
      .map(link => ({ link, ...S.matchPrepared(link.prepared, words) }))
      .filter(hit => hit.matched)
      .sort((a, b) => b.score - a.score || a.link.order - b.link.order)
  }

  // Sets text with <mark> around the ranges, [from, to] with both ends in
  function highlight (el, text, ranges) {
    const on = i => ranges.some(([from, to]) => i >= from && i <= to)
    el.textContent = ''
    for (let i = 0; i < text.length;) {
      let end = i + 1
      while (end < text.length && on(end) === on(i)) end++
      const piece = text.slice(i, end)
      el.append(on(i) ? Object.assign(document.createElement('mark'), { textContent: piece }) : piece)
      i = end
    }
  }

  function hitRow ({ link, ranges, inText }, words) {
    const li = $('#hit').content.firstElementChild.cloneNode(true)
    li.dataset.id = link.id
    li.style.setProperty('--h', link.details.dataset.hue)
    const a = $('a', li)
    a.href = link.url
    highlight(a, link.title, ranges)
    // A link found by its description shows the words that matched
    const part = !ranges.length && inText && (S.snippet(link.summary, words) || S.snippet(link.description, words))
    highlight($('.sum', li), part ? part.text : link.summary, part ? part.ranges : [])
    $('.host', li).textContent = link.host + (link.dropped ? ', dropped by the portal' : '')
    const access = $('.access', li)
    access.textContent = link.official ? WORD[link.access] || '' : 'Unofficial'
    access.classList.add(link.official ? `is-${link.access || 'unknown'}` : 'is-unofficial')
    const more = $('.more', li)
    more.setAttribute('popovertarget', link.details.id)
    more.setAttribute('aria-label', `Details, ${link.title}`)
    markPin($('.pin', li))
    return li
  }

  function search () {
    const typed = q.value.trim()
    const noCac = NO_CAC.test(typed)
    let query = noCac ? typed.replace(NO_CAC, ' ').trim() : typed
    let words = S.parseQuery(query.toLowerCase())
    const on = words.length > 0 || noCac
    const within = link => inViews(link) && (!noCac || link.access === 'open')
    const all = on ? match(words, within) : []

    let found = all.filter(hit => !only || hit.link.group === only)
    const elsewhere = on && !found.length ? match(words, () => true).length : 0
    let fixed = null
    if (on && !found.length && !elsewhere) {
      speller ||= S.speller(links.map(link => link.prepared))
      fixed = speller(query)
      if (fixed) {
        words = S.parseQuery(fixed)
        found = match(words, within)
      }
    }
    hits = found

    // Links that only mention the words fold away under the rest
    const enough = S.RANK.strongPerWord * words.length
    const strong = found.filter(hit => hit.score >= enough)
    // What the tabs count: the same links that show before "more"
    const closest = list => list.some(hit => hit.score >= enough) ? list.filter(hit => hit.score >= enough) : list
    const weak = strong.length ? found.filter(hit => hit.score < enough) : []
    hitList.replaceChildren(...(strong.length ? strong : found).map(hit => hitRow(hit, words)))
    if (weak.length) {
      const more = document.createElement('li')
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-link', textContent: `Show ${weak.length} more that mention it` })
      button.onclick = () => {
        const rows = weak.map(hit => hitRow(hit, words))
        more.replaceWith(...rows)
        $('a', rows[0]).focus()
      }
      more.append(button)
      hitList.append(more)
    }

    const where = [...(only ? [only] : []), ...(noCac ? ['No CAC'] : []), ...chosen().map(nameOf)].join(' + ')
    const first = found[0]?.link.title
    $('#found').textContent = !on ? '' :
      (fixed ? `Nothing for “${query}”. Showing “${fixed}”: ` : '') +
      (found.length ? `${plural(strong.length || found.length, 'link')}${where ? ` in ${where}` : ''}${weak.length ? `, and ${weak.length} more that mention it` : ''}.`
        : `Nothing for “${query}”${where ? ` in ${where}` : ''}.`)
    if (found.length && !fixed) $('#found').append(Object.assign(document.createElement('span'), { className: 'enter', textContent: ` Enter opens ${first}.` }))
    $('#nothing').hidden = !on || found.length > 0
    $('#wider').hidden = !elsewhere
    $('#wider').textContent = `Show ${plural(elsewhere, 'link')} from the full list`
    const suggest = new URL($('#suggest-missing').href)
    suggest.searchParams.set('title', query)
    $('#suggest-missing').href = suggest

    const was = !results.hidden
    results.hidden = !on
    browse.hidden = on
    document.documentElement.classList.toggle('searching', on)
    if (on !== was) scrollTo(0, 0)
    announce('search', { query: typed, count: fixed ? 0 : found.length + elsewhere, words, found: closest(fixed ? found : all).map(hit => hit.link), narrowed: !!only })
    // A guess at the spelling is shown, but Enter must not follow it
    return fixed ? [] : found
  }

  // The address holds the search and the views; Back leaves a search before it
  // leaves the site
  function address (push) {
    const next = new URLSearchParams()
    if (q.value.trim()) next.set('q', q.value)
    if (chosen().length) next.set('view', chosen().map(box => box.value).join(','))
    const url = location.pathname + (next.size ? '?' + next : '') + (q.value.trim() && !only ? '' : location.hash)
    history[push ? 'pushState' : 'replaceState']({ searching: !!q.value.trim() }, '', url)
  }
  addEventListener('popstate', () => {
    const now = new URLSearchParams(location.search)
    q.value = now.get('q') || ''
    setViews((now.get('view') || '').split(','))
    only = null
    drawViews()
    search()
    announce('back')
  })

  q.addEventListener('input', () => {
    const starts = results.hidden && q.value.trim()
    only = null
    search()
    address(starts)
  })
  // Old text is replaced by typing
  q.addEventListener('focus', () => q.select())
  $('.search').addEventListener('submit', event => event.preventDefault())
  q.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.repeat || event.isComposing) return
    const top = search()[0]
    if (top) $('a', hitList).click()
  })
  viewForm.addEventListener('change', () => changeViews())
  // The reset happens after its event, and hides the button that was pressed
  viewForm.addEventListener('reset', () => setTimeout(changeViews, 0, document.activeElement))
  $('#wider').addEventListener('click', () => {
    setViews([])
    q.value = q.value.replace(NO_CAC, ' ').trim()
    drawViews(); search(); address(); q.focus()
  })

  function clear () {
    q.value = ''
    only = null
    search()
  }
  $('#every').addEventListener('click', () => { setViews([]); drawViews(); clear(); address(); $('#said').textContent = ''; q.focus() })
  // A link to a place in the list the search is hiding leaves the search first
  document.addEventListener('click', event => {
    const a = event.target.closest('a[href^="#"]')
    if (!a || event.defaultPrevented) return
    a.closest('[popover]')?.hidePopover()
    const place = document.getElementById(a.hash.slice(1))
    if (!place || place.checkVisibility()) return
    // A step of its own, so that Back returns to the search
    event.preventDefault()
    const next = new URLSearchParams(location.search)
    next.delete('q')
    history.pushState(null, '', location.pathname + (next.size ? '?' + next : ''))
    clear()
    location.replace(a.hash)
  })
  // From the tabs: narrow the search to one group
  document.addEventListener('aflink:narrow', event => { only = event.detail.group; search(); scrollTo(0, 0) })

  // Following a link: a click is counted, remembered, and answered at once,
  // since many .mil sites take a long time to appear
  document.addEventListener('click', event => {
    const a = event.target.closest('a[href]')
    const link = a && !a.closest('.fix') && linkOf(a)
    if (!link) return
    write('recent', [link.id, ...read('recent').filter(id => id !== link.id)].slice(0, 2 * RECENT))
    announce('follow', { row: link, position: hits.findIndex(hit => hit.link === link) + 1 })
    if (typeof gtag === 'function') gtag('event', 'link_click', { link_title: link.title, link_url: link.url, link_category: link.category })
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    $('#leaving-title span').textContent = link.title
    $('.url', leaving).href = $('.url', leaving).textContent = link.url
    $('.mil-note', leaving).hidden = link.access !== 'mil'
    if (!leaving.open) leaving.showModal()
  })
  $('button', leaving).addEventListener('click', () => { window.stop(); leaving.close() })
  leaving.addEventListener('click', event => { if (event.target === leaving) leaving.close() })
  // Back can restore the page with the dialog still open
  addEventListener('pageshow', event => { leaving.close(); if (event.persisted) drawYours() })
  addEventListener('storage', drawYours)

  document.addEventListener('click', event => {
    const pin = event.target.closest('.pin')
    if (pin) togglePin(linkOf(pin))
    const copy = event.target.closest('.copy')
    if (copy) {
      const { url } = linkOf(copy)
      navigator.clipboard.writeText(url).then(() => say('Address copied'), () => say(url))
    }
  })

  // The buttons that need this script move to whichever details are open
  const acts = [...$('#acts').content.children]
  $$('.details').forEach(details => {
    details.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return
      $('.acts', details).append(...acts)
      markPin($('.pin', details))
      announce('details', { row: linkOf(details) })
    })
    // Tabbing out closes them, since they would cover what has the focus
    details.addEventListener('focusout', event => {
      const to = event.relatedTarget
      if (to && !details.contains(to) && !toast.contains(to)) setTimeout(() => details.matches(':popover-open') && details.hidePopover())
    })
  })

  // Keys: arrows walk the links; on a link's row, P pins it and / returns to the
  // box. Single letters work only there (WCAG 2.1.4); Ctrl+K works anywhere.
  const walk = () => $$('#yours [data-id] > a, #browse [data-id] > a, #hits a').filter(a => a.checkVisibility())
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !leaving.open) {
      event.preventDefault()
      q.focus()
      q.select()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || $('.details:popover-open') || leaving.open) return
    const at = $('a', event.target.closest('[data-id]') || $('template'))
    if (event.key === 'Escape' && toast.matches(':popover-open')) {
      hush()
    } else if (event.key === 'Escape' && q.value && (at || event.target === q)) {
      event.preventDefault()
      q.value = ''
      search(); address(); q.focus()
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (at || event.target === q)) {
      const all = walk()
      const next = all.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1)
      if (event.target === q && event.key === 'ArrowUp') return
      event.preventDefault()
      ;(next < 0 ? q : all[next])?.focus()
    } else if (at && event.key === '/') {
      event.preventDefault()
      q.focus()
    } else if (event.key.toLowerCase() === 'p' && at && linkOf(at)) {
      togglePin(linkOf(at))
    }
  })

  $('#clear-recent').addEventListener('click', () => {
    const before = read('recent')
    write('recent', [])
    drawYours()
    say('Recent links cleared', () => { write('recent', before); drawYours() })
  })
  // The pins travel after the "#", which browsers never send to a server
  $('#copy-pins').addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}#pins=${read('pins').join(',')}`
    navigator.clipboard.writeText(url).then(() => say('Copied. Open it in another browser to add these pins there.'), () => say(url))
  })
  function offerShared () {
    const sent = location.hash.match(/^#pins=(.+)$/)
    if (!sent) return
    const added = [...new Set(sent[1].split(','))].filter(id => byId.has(id) && !read('pins').includes(id))
    history.replaceState(history.state, '', location.pathname + location.search)
    if (!added.length) return
    const box = $('#shared-pins')
    const [add, skip] = $$('button', box)
    $('p', box).textContent = `This link carries ${plural(added.length, 'pin')}: ${added.map(id => byId.get(id).title).join(', ')}.`
    add.onclick = () => keepFocus(() => { write('pins', [...read('pins'), ...added]); box.hidden = true; fillYours() })
    skip.onclick = () => keepFocus(() => { box.hidden = true })
    box.hidden = false
  }
  addEventListener('hashchange', offerShared)

  // The switch between designs keeps the search
  $$('[data-switch]').forEach(a => a.addEventListener('click', () => { a.search = location.search }))

  $('.search').hidden = false
  document.documentElement.classList.add('ready')
  setViews(suggested ? [] : (params.get('view') || '').split(','))
  announce('ready', { rows: links })
  drawYours()
  drawViews()
  offerShared()

  // A suggestion picked in the address bar is "<title><hidden space> {CATEGORY}"
  // (search_worker/src/index.js): search the title, then follow the link with
  // that title and category
  if (params.has('q')) {
    const [title, tail = ''] = params.get('q').split('\u200b')
    q.value = title
    const found = search()
    if (suggested && found.length) {
      const category = tail.match(/\{(.*)\}\s*$/)?.[1].toLowerCase()
      const same = found.find(({ link }) => link.title.toLowerCase() === title.trim().toLowerCase() && (!category || link.category.toLowerCase() === category))
      $('.open', (same || found[0]).link.details).click()
    }
  }
  // A reload keeps the tab a search was narrowed to
  announce('back')
  if (matchMedia('(pointer: fine)').matches && !location.hash) q.focus({ preventScroll: true })
})()
