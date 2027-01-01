// The redesigned homepage: search, tasks, filters, saved and recent links,
// details and the "opening" dialog. It reads each link from its details
// popover and each task from the list under #browse.
// Matching lives in search-match.js, which the search worker shares.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const $$ = (selector, from = document) => [...from.querySelectorAll(selector)]
  const S = AflinkSearch
  const q = $('#q')
  const root = document.documentElement
  const results = $('#results')
  const hitList = $('#hits')
  const viewForm = $('#views')
  const boxes = $$('input', viewForm)
  const SIGN = { open: 'CAC optional', mil: 'Government network only' }
  const RECENT = 4

  const announce = (name, detail) => document.dispatchEvent(new CustomEvent('aflink:' + name, { detail }))
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

  const links = $$('.details').map((details, order) => {
    const { category, group, terms, access, popular, summary, short, where } = details.dataset
    const link = {
      id: details.id.slice(2), details, order, category, group, terms, access, summary, short, where,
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
  const sorted = [...links].sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }))
  const tasks = $$('#browse .task').map(el => {
    const name = $('h3', el).textContent
    return {
      id: el.id, name, prepared: S.prepareLink({ title: name, terms: el.dataset.words }),
      rows: $$('li[data-id]', el).map(li => ({ link: byId.get(li.dataset.id), name: $('b', li).textContent, about: $('small', li).textContent })),
    }
  })
  // The MCP servers on /mcp, found by what the worker's search_mcp_servers reads
  const servers = $$('#mcp-hits li').map(li => ({ li, prepared: S.prepareLink({ title: $('a', li).textContent, summary: li.dataset.what, description: li.dataset.more }) }))
  const linkOf = el => {
    const at = el.closest('[data-id], .details')
    return at && byId.get(at.dataset.id || at.id.slice(2))
  }

  // Saved and recent links, in this browser only. Storage can be blocked; they
  // then last as long as the page.
  const kept = {}
  let unstored = false
  function read (name) {
    if (unstored && kept[name]) return kept[name]
    try {
      const list = JSON.parse(localStorage.getItem('aflink-' + name) || '[]')
      return Array.isArray(list) ? list.filter(id => byId.has(id)) : []
    } catch { return kept[name] || [] }
  }
  function write (name, list) {
    kept[name] = list
    try { localStorage.setItem('aflink-' + name, JSON.stringify(list)); unstored = false } catch { unstored = true }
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
    redraw()
    say(`${on ? 'Removed' : 'Saved'} ${link.title}${unstored ? ', for this visit only: this browser’s storage is full or blocked' : ''}`, () => { write('pins', before); redraw() })
  }
  // The saved list is one of the things the list can show
  const redraw = () => keepFocus(() => { fillYours(); if (scope === 'saved') search() })

  // The link's sign, for a government network only or for CAC optional
  function signOf (link) {
    const el = document.createElement('span')
    if (!link.official) return Object.assign(el, { className: 'access is-unofficial', textContent: 'Unofficial' })
    if (!SIGN[link.access]) return ''
    el.className = `sign is-${link.access}`
    el.role = 'img'
    el.ariaLabel = el.dataset.tip = SIGN[link.access]
    return el
  }
  // Shown on a link marked down, or once two visitors said this week that it did not work
  function reportsOf (link) {
    const n = window.aflinkReports?.[link.id] || 0
    const mark = window.aflinkMarked?.[link.id]
    if (!mark && n < 2) return ''
    const el = document.createElement('span')
    el.className = 'sign is-reported'
    el.role = 'img'
    el.ariaLabel = el.dataset.tip = mark || `${n} reports that it did not work`
    return el
  }
  function shortRow (id) {
    const link = byId.get(id)
    const li = document.createElement('li')
    li.dataset.id = id
    const peek = $('#peek').content.firstElementChild.cloneNode(true)
    peek.setAttribute('popovertarget', link.details.id)
    peek.setAttribute('aria-label', `Details, ${link.title}`)
    li.append(Object.assign(document.createElement('a'), { href: link.url, textContent: link.short, title: link.short === link.title ? '' : link.title }), signOf(link), reportsOf(link), peek)
    return li
  }
  const drawYours = () => keepFocus(fillYours)
  function fillYours () {
    const pins = read('pins')
    const recent = read('recent').filter(id => !pins.includes(id)).slice(0, RECENT)
    for (const [box, ids] of [[$('#pinned'), pins], [$('#recent'), recent]]) {
      box.hidden = !ids.length
      $('ul', box).replaceChildren(...ids.map(shortRow))
    }
    $('#yours').hidden = !pins.length && !recent.length
    $$('.pin').forEach(markPin)
  }
  function markPin (button) {
    const link = linkOf(button)
    if (!link) return
    const on = read('pins').includes(link.id)
    button.textContent = on ? 'Saved' : 'Save'
    button.setAttribute('aria-pressed', on)
    button.setAttribute('aria-label', `${on ? 'Saved' : 'Save'}: ${link.title}`)
  }

  // Filters. An address-bar suggestion searches everything, as the worker does.
  const params = new URLSearchParams(location.search)
  const suggested = (params.get('q') || '').includes('\u200b')
  const chosen = () => boxes.filter(box => box.checked)
  const inViews = link => chosen().every(box => link.in.includes(box.value))
  const nameOf = box => box.dataset.name ||= box.parentNode.childNodes[1].textContent.trim()
  function setViews (names) { boxes.forEach(box => { box.checked = names.includes(box.value) }) }

  // What the list is narrowed to: a task's id, 'all', 'saved' or nothing
  let scope = ''
  // A narrow box gets the short invitation
  const full = matchMedia('(max-width: 26rem)').matches ? `Search ${links.length} sites` : q.placeholder
  const SCOPES = { all: 'All links', saved: 'Saved' }
  const taskOf = id => tasks.find(task => task.id === id)
  const scopeName = () => SCOPES[scope] || taskOf(scope)?.name
  function setScope (to) {
    scope = Object.hasOwn(SCOPES, to || '') || taskOf(to) ? to : ''
    const chip = $('#scope')
    chip.hidden = !scope
    chip.textContent = scopeName() || ''
    chip.setAttribute('aria-label', `${scopeName()}: show everything instead`)
    q.placeholder = !scope ? full : scope === 'all' ? 'Search' : scope === 'saved' ? 'Search saved links' : 'Search in this task'
  }
  // The scope's links, in the order it lists them
  function scoped () {
    if (scope === 'saved') return read('pins').map(id => ({ link: byId.get(id) }))
    if (taskOf(scope)) return taskOf(scope).rows
    return sorted.map(link => ({ link }))
  }

  // Search
  const NO_CAC = /\b(?:no|without(?: an?)?|w\/o) cac\b/i
  let hits = []
  let speller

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

  function hitRow ({ link, ranges = [], inText, name, about }, words) {
    const li = $('#hit').content.firstElementChild.cloneNode(true)
    li.dataset.id = link.id
    const a = $('a', li)
    a.href = link.url
    highlight(a, name || link.title, name ? [] : ranges)
    // A link found by its description shows the words that matched
    const part = !ranges.length && inText && (S.snippet(link.summary, words) || S.snippet(link.description, words))
    highlight($('.sum', li), part ? part.text : about || link.summary, part ? part.ranges : [])
    // Links with one name say where each goes. A task gives each its own name.
    $('.host', li).textContent = name ? '' : link.where || link.group
    $('.access', li).replaceWith(signOf(link), reportsOf(link))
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
    const asked = words.length > 0
    const on = asked || noCac || !!scope || chosen().length > 0
    const inScope = new Set(scoped().map(row => row.link))
    const base = link => inScope.has(link) && (!noCac || link.access === 'open')
    const within = link => base(link) && inViews(link)
    // Without words, the scope's own list
    const list = filter => asked ? match(words, filter) : scoped().filter(row => filter(row.link))
    let found = on ? list(within) : []
    const elsewhere = asked && !found.length ? match(words, () => true).length : 0
    let fixed = null
    if (asked && !found.length && !elsewhere) {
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
    const strong = asked ? found.filter(hit => hit.score >= enough) : []
    const closest = strong.length ? strong : found
    const weak = strong.length ? found.filter(hit => hit.score < enough) : []
    hitList.replaceChildren(...closest.map(hit => hitRow(hit, words)))
    hitList.classList.toggle('enterable', asked && !fixed && found.length > 0)
    if (weak.length) {
      const more = document.createElement('li')
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-link', textContent: `${weak.length} more only mention it` })
      button.onclick = () => {
        const rows = weak.map(hit => hitRow(hit, words))
        more.replaceWith(...rows)
        $('a', rows[0]).focus()
      }
      more.append(button)
      hitList.append(more)
    }

    // Each filter counts the rows it would leave
    const shown = list => asked && list.some(hit => hit.score >= enough) ? list.filter(hit => hit.score >= enough) : list
    const unfiltered = on && !fixed ? list(base) : []
    for (const box of boxes) {
      const others = chosen().filter(other => other !== box)
      const n = shown(unfiltered.filter(({ link }) => link.in.includes(box.value) && others.every(other => link.in.includes(other.value)))).length
      $('.n', box.parentNode).textContent = n
      box.parentNode.hidden = !n && !box.checked
    }

    const total = scope ? inScope.size : links.length
    $('#found').textContent = !on ? '' :
      fixed ? `Nothing for “${query}”. Showing “${fixed}”.` :
      !found.length ? (asked ? `Nothing for “${query}”` : scope === 'saved' ? 'No saved links yet' : 'Nothing here') :
      asked || found.length < total ? `${closest.length} of ${total}` : plural(found.length, 'link')
    $('#nothing').hidden = !on || found.length > 0 || (scope === 'saved' && !asked)
    // Always on the page, so that the first count is read out too
    $('#said').textContent = $('#found').textContent
    $('#wider').hidden = !elsewhere
    $('#every').hidden = !asked
    const suggest = new URL($('#suggest-missing').href)
    suggest.searchParams.set('title', query)
    $('#suggest-missing').href = suggest

    // The tasks a search matches, above its links
    const near = !asked || scope ? [] : tasks
      .map(task => ({ task, ...S.matchPrepared(task.prepared, words) }))
      .filter(hit => hit.matched && hit.score >= enough)
      .sort((a, b) => b.score - a.score).slice(0, 4)
    $('#task-hits').hidden = !near.length
    $('#task-hits').replaceChildren(...near.map(({ task }) => {
      const li = document.createElement('li')
      const a = Object.assign(document.createElement('a'), { className: 'chip', href: '#' + task.id, textContent: task.name })
      a.dataset.task = task.id
      li.append(a)
      return li
    }))

    // And the MCP servers it matches, which are on a page of their own
    const served = !asked || scope ? [] : servers
      .map(server => ({ server, ...S.matchPrepared(server.prepared, words) }))
      .filter(hit => hit.matched && hit.score >= enough)
      .sort((a, b) => b.score - a.score).slice(0, 4).map(hit => hit.server)
    for (const server of servers) server.li.hidden = !served.includes(server)
    $('#mcp-hits').hidden = !served.length

    const was = !results.hidden
    results.hidden = !on
    root.classList.toggle('listing', on)
    if (on !== was) scrollTo(0, 0)
    announce('search', { query: typed, count: fixed ? 0 : found.length + elsewhere, words, found: fixed || !asked ? [] : closest.map(hit => hit.link), narrowed: !!scope })
    // A guess at the spelling is shown, but Enter must not follow it
    return fixed || !asked ? [] : found
  }

  // The address holds the search, the task and the filters; Back leaves a list
  // before it leaves the site
  // Closing a list returns to the step it was opened from, so that Back never
  // walks through spent ones. `closing` holds the address still until then.
  let closing = false
  function address (push) {
    if (closing) return
    if (results.hidden && history.state?.list) {
      closing = true
      return history.back()
    }
    const next = new URLSearchParams()
    if (q.value.trim()) next.set('q', q.value)
    if (scope) next.set('in', scope)
    if (chosen().length) next.set('view', chosen().map(box => box.value).join(','))
    history[push ? 'pushState' : 'replaceState'](push ? { list: true } : history.state, '', location.pathname + (next.size ? '?' + next : ''))
  }
  function restore () {
    const now = new URLSearchParams(location.search)
    q.value = (now.get('q') || '').split('\u200b')[0]
    setViews(suggested ? [] : (now.get('view') || '').split(','))
    setScope(now.get('in'))
    return search()
  }
  addEventListener('popstate', () => {
    if (!closing) return restore()
    closing = false
    // Typed since: that list gets its own step
    if (!results.hidden) address(true)
  })
  // One step in the history for each list, however it changes after
  function show (change) {
    const starts = results.hidden
    change()
    search()
    address(starts && !results.hidden)
  }

  // Typing puts away the details a followed link left open
  q.addEventListener('input', () => { $('.details:popover-open')?.hidePopover(); show(() => {}) })
  // Old text is replaced by typing
  q.addEventListener('focus', () => q.select())
  $('.search').addEventListener('submit', event => event.preventDefault())
  q.addEventListener('keydown', event => {
    if (event.isComposing) return
    if (event.key === 'Backspace' && !q.value && scope) show(() => setScope(''))
    if (event.key !== 'Enter' || event.repeat) return
    const top = search()[0]
    if (top) $('a', hitList).click()
  })
  $('.search').addEventListener('click', event => { if (event.target === event.currentTarget) q.focus() })
  $('#scope').addEventListener('click', () => { show(() => setScope('')); q.focus() })
  viewForm.addEventListener('change', () => keepFocus(() => show(() => {})))
  $('#wider').addEventListener('click', () => {
    show(() => { setViews([]); setScope(''); q.value = q.value.replace(NO_CAC, ' ').trim() })
    q.focus()
  })
  $('#every').addEventListener('click', () => { show(() => { q.value = '' }); q.focus() })

  // A task, "All links" or "Saved" fills the list
  document.addEventListener('click', event => {
    const a = event.target.closest('a[data-task]')
    if (!a || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    a.closest('[popover]')?.hidePopover()
    show(() => { q.value = ''; setViews([]); setScope(a.dataset.task) })
    q.focus({ preventScroll: true })
  })
  // A link to a place the list is hiding leaves the list first
  document.addEventListener('click', event => {
    const a = event.target.closest('a[href^="#"]')
    if (!a || event.defaultPrevented) return
    a.closest('[popover]')?.hidePopover()
    const place = document.getElementById(a.hash.slice(1))
    if (!place || place.checkVisibility()) return
    // A step of its own, so that Back returns to the list
    event.preventDefault()
    q.value = ''
    setViews([])
    setScope('')
    search()
    history.pushState(null, '', location.pathname)
    location.replace(a.hash)
  })

  // Following a link: a click is counted and remembered. It opens in a new tab,
  // and the link's details wait on this page for how it went
  function followed (event) {
    const a = event.target.closest('a[href]')
    const link = a && !a.closest('.fix') && linkOf(a)
    if (!link) return
    write('recent', [link.id, ...read('recent').filter(id => id !== link.id)].slice(0, 2 * RECENT))
    announce('follow', { row: link, position: hits.findIndex(hit => hit.link === link) + 1 })
    if (typeof gtag === 'function') gtag('event', 'link_click', { link_title: link.title, link_url: link.url, link_category: link.category })
    return link
  }
  // A middle click opens a tab
  document.addEventListener('auxclick', event => { if (event.button === 1) followed(event) })
  document.addEventListener('click', event => {
    const link = followed(event)
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return
    // An address-bar suggestion is followed as the page loads: a new tab would be blocked
    if (navigator.userActivation && !navigator.userActivation.isActive) return
    Object.assign(event.target.closest('a'), { target: '_blank', rel: 'noopener' })
    if (link.details.matches(':popover-open')) return
    // In the middle of the page, not beside a button as when asked for
    link.details.classList.add('followed')
    link.details.showPopover()
  })
  addEventListener('pageshow', event => { if (event.persisted) redraw() })
  addEventListener('storage', redraw)
  // The counts arrive after the page, and change with a visitor's own report
  document.addEventListener('aflink:reports', () => {
    for (const row of $$('.hit[data-id], .dock li[data-id]')) {
      $('.is-reported', row)?.remove()
      const at = $('.sign, .access', row) || $('a', row)
      at.after(reportsOf(byId.get(row.dataset.id)))
    }
  })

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
  const [pinButton, copyButton] = $('#acts').content.children
  $$('.details').forEach(details => {
    details.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return details.classList.remove('followed')
      $('.acts', details).append(pinButton)
      $('.where', details).append(copyButton)
      markPin($('.pin', details))
      announce('details', { row: linkOf(details) })
    })
    // Tabbing out closes them, since they would cover what has the focus
    details.addEventListener('focusout', event => {
      const to = event.relatedTarget
      if (to && !details.contains(to) && !toast.contains(to)) setTimeout(() => details.matches(':popover-open') && details.hidePopover())
    })
  })

  // Keys: arrows walk the links; on a link's row, S saves it and / returns to the
  // box. Single letters work only there (WCAG 2.1.4); Ctrl+K works anywhere.
  const walk = () => $$('#hits .what > a, .dock [data-id] > a').filter(a => a.checkVisibility())
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      q.focus()
      q.select()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || $('.details:popover-open')) return
    const at = $('a', event.target.closest('[data-id]') || $('template'))
    if (event.key === 'Escape' && toast.matches(':popover-open')) {
      hush()
    } else if (event.key === 'Escape' && !results.hidden && (at || event.target === q)) {
      event.preventDefault()
      // The search first, then the task, then the filters
      show(() => { if (q.value) q.value = ''; else if (scope) setScope(''); else setViews([]) })
      q.focus()
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (at || event.target === q)) {
      const all = walk()
      const next = all.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1)
      if (event.target === q && event.key === 'ArrowUp') return
      event.preventDefault()
      ;(next < 0 ? q : all[next])?.focus()
    } else if (at && event.key === '/') {
      event.preventDefault()
      q.focus()
    } else if (event.key.toLowerCase() === 's' && at && linkOf(at)) {
      togglePin(linkOf(at))
    }
  })

  $('#clear-recent').addEventListener('click', () => {
    const before = read('recent')
    write('recent', [])
    drawYours()
    say('Recent cleared', () => { write('recent', before); drawYours() })
  })
  // The saved links travel after the "#", which browsers never send to a server
  $('#copy-pins').addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}#pins=${read('pins').join(',')}`
    navigator.clipboard.writeText(url).then(() => say('Copied. Open it in another browser to save them there.'), () => say(url))
  })
  function offerShared () {
    const sent = location.hash.match(/^#pins=(.+)$/)
    if (!sent) return
    const added = [...new Set(sent[1].split(','))].filter(id => byId.has(id) && !read('pins').includes(id))
    history.replaceState(history.state, '', location.pathname + location.search)
    if (!added.length) return
    const box = $('#shared-pins')
    const [add, skip] = $$('button', box)
    $('p', box).textContent = `${plural(added.length, 'saved link')} from another browser: ${added.map(id => byId.get(id).title).join(', ')}.`
    add.onclick = () => keepFocus(() => { write('pins', [...read('pins'), ...added]); box.hidden = true; fillYours() })
    skip.onclick = () => keepFocus(() => { box.hidden = true })
    box.hidden = false
  }
  addEventListener('hashchange', offerShared)

  fillYours()
  offerShared()
  // What was typed while the page arrived is searched, unless the address asks
  const early = q.value
  let found = restore()
  if (early && !params.has('q')) { q.value = early; show(() => {}) }

  // A suggestion picked in the address bar is "<title><hidden space> {CATEGORY}"
  // (search_worker/src/index.js): search the title, then follow the link with
  // that title and category
  if (suggested && found.length) {
    const [title, tail = ''] = params.get('q').split('\u200b')
    const category = tail.match(/\{(.*)\}\s*$/)?.[1].toLowerCase()
    // Back from the link returns to the search, not to the suggestion
    history.replaceState(null, '', `${location.pathname}?q=${encodeURIComponent(title.trim())}`)
    const same = found.find(({ link }) => link.title.toLowerCase() === title.trim().toLowerCase() && (!category || link.category.toLowerCase() === category))
    $('.open', (same || found[0]).link.details).click()
  }
})()
