// "Did it work?" in a link's details: how the link went for this visitor, and
// how many said the same (votes.js in the worker). Links with reports from
// this week get a sign, which home.js draws. A link the worker has marked down
// (status.js) says so, and asks whether it opened. Runs after home.js and human.js.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const block = $('#works').content.firstElementChild
  const buttons = [...block.querySelectorAll('.vote[data-kind]')]
  const said = $('.said', block)
  const where = $('.where', block)
  const mark = $('.seems', block)
  const moved = $('.moved', block)
  const SPAN = { home: 'in a year', mil: 'in a year', down: 'this week', cac: 'this week', moved: 'this month' }
  const BROKEN = ['down', 'cac', 'moved']
  const NAME = Object.fromEntries(buttons.map(button => [button.dataset.kind, button.dataset.tip]))
  const today = () => new Date().toISOString().slice(0, 10)

  let counts = {}
  // Links marked down: { state, since }
  let marked = {}
  let link = null
  // What this browser said today, so a second press takes it back
  let mine = {}
  try { mine = JSON.parse(localStorage.getItem('aflink-link-votes')) || {} } catch {}
  const keep = () => { try { localStorage.setItem('aflink-link-votes', JSON.stringify(mine)) } catch {} }
  const cast = (id, kind) => mine[id]?.[kind] === today()

  // "Tue 2:10 PM", or the date once that weekday could be last week's
  const when = since => new Date(since).toLocaleString([], Date.now() - since < 6 * 864e5 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' })
  const markOf = id => !marked[id] ? '' : marked[id].state === 'down' ? `Seems down since ${when(marked[id].since)}` : 'Reported down by people on government networks'

  function publish () {
    window.aflinkMarked = Object.fromEntries(Object.keys(marked).map(id => [id, markOf(id)]))
    window.aflinkReports = Object.fromEntries(Object.entries(counts)
      .map(([id, of]) => [id, BROKEN.reduce((sum, kind) => sum + (of[kind] || 0), 0)]))
    document.dispatchEvent(new CustomEvent('aflink:reports'))
  }

  function show () {
    mark.hidden = !marked[link.id]
    $('.state', mark).textContent = marked[link.id] ? `${markOf(link.id)}. You can still try it.` : ''
    $('.opened', mark).hidden = cast(link.id, 'opened')
    for (const button of buttons) {
      const kind = button.dataset.kind
      const n = counts[link.id]?.[kind] || 0
      button.setAttribute('aria-pressed', cast(link.id, kind))
      $('.n', button).textContent = n || ''
      // "Down" says from where, when its reports did
      const from = kind === 'down' && counts[link.id]?.from
      const where = from ? [[from.gov, 'from a government network'], [from.home, 'from home']].filter(([n]) => n).map(part => part.join(' ')).join(', ') : ''
      button.dataset.tip = where ? `${NAME[kind]} reports: ${where}` : NAME[kind]
      button.setAttribute('aria-label', n ? `${NAME[kind]}, ${n} ${SPAN[kind]}${where ? `: ${where}` : ''}` : NAME[kind])
    }
  }

  document.addEventListener('aflink:details', event => {
    link = event.detail.row
    said.textContent = ''
    where.hidden = moved.hidden = true
    moved.reset()
    $('.human', block).replaceChildren()
    $('.fix', link.details).before(block)
    show()
  })

  async function send (button, kind, place) {
    const { id } = link
    const undo = cast(id, kind)
    // Not the disabled attribute, which would drop the keyboard focus
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    said.textContent = ''
    try {
      const proof = await aflinkHuman($('.human', block))
      const res = await fetch('/feedback/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: `link:${id}`, kind, undo, place, ...proof }) })
      const answer = await res.json()
      aflinkHuman.passed(answer)
      if (!answer.ok) throw new Error(answer.error)
      mine[id] = { ...mine[id], [kind]: undo ? '' : today() }
      keep()
      counts[id] = { ...counts[id], [kind]: answer.count }
      if (kind === 'down' && place) counts[id].from = { ...counts[id].from, [place]: Math.max(0, (counts[id].from?.[place] || 0) + (undo ? -1 : 1)) }
      publish()
      if (link.id === id) said.textContent = undo ? 'Taken back.' : 'Thank you. Counted.'
    } catch (e) {
      if (link.id === id) said.textContent = e.message || 'That did not go through. Try again.'
    }
    button.ariaDisabled = 'false'
    if (link.id === id) show()
    return link.id === id
  }

  // On a marked link: whether it opened, which is worth more than a report
  async function opened (button, yes) {
    const { id } = link
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    said.textContent = ''
    try {
      const proof = await aflinkHuman($('.human', block))
      const res = await fetch('/feedback/opened', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link: id, yes, ...proof }) })
      const answer = await res.json()
      aflinkHuman.passed(answer)
      if (!answer.ok) throw new Error(answer.error)
      mine[id] = { ...mine[id], opened: today() }
      keep()
      if (link.id === id) said.textContent = yes && marked[id]?.state === 'down' ? 'Thank you. Checking it again.' : 'Thank you. Noted.'
    } catch (e) {
      if (link.id === id) said.textContent = e.message || 'That did not go through. Try again.'
    }
    button.ariaDisabled = 'false'
    if (link.id === id) show()
  }

  const down = buttons.find(button => button.dataset.kind === 'down')
  block.addEventListener('click', async event => {
    const button = event.target.closest('.vote')
    const place = event.target.closest('.where button')?.dataset.place
    if (button?.type === 'submit') return
    if (button?.dataset.opened) {
      const focus = document.activeElement === button
      await opened(button, button.dataset.opened === 'yes')
      // The question goes away once answered
      if (focus && $('.opened', mark).hidden) down.focus()
    } else if (place) {
      where.hidden = true
      // A site that keeps to government networks looks down from anywhere else
      const fenced = place === 'home' && link.access === 'mil'
      const shown = await send(fenced ? buttons.find(b => b.dataset.kind === 'mil') : down, fenced ? 'mil' : 'down', place)
      if (shown && fenced && said.textContent.startsWith('Thank')) said.textContent = 'This site opens only on a government network, so that is expected. Counted as “Only on .mil”.'
      down.focus()
    } else if (button === down && !cast(link.id, 'down')) {
      // Down from where? A site can be up and still not open from home
      where.hidden = false
      said.textContent = ''
      $('button', where).focus()
    } else if (button) {
      const kind = button.dataset.kind
      const counted = await send(button, kind)
      // A page that moved went somewhere: ask where, for a person to check
      moved.hidden = !(counted && kind === 'moved' && cast(link.id, 'moved'))
    }
  })

  // The new address goes in with the suggestions (the worker's /feedback/suggest)
  moved.addEventListener('submit', async event => {
    event.preventDefault()
    const { id } = link
    const url = moved.elements['moved-to'].value.trim()
    const button = $('button', moved)
    if (!url) { moved.hidden = true; return }
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    said.textContent = ''
    try {
      const proof = await aflinkHuman($('.human', block))
      const res = await fetch('/feedback/suggest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'correct', match: id, url, note: 'Page moved', ...proof }) })
      const answer = await res.json()
      aflinkHuman.passed(answer)
      if (!answer.ok) throw new Error(answer.error)
      if (link.id === id) {
        moved.hidden = true
        said.textContent = 'Thank you. A person checks the new address before the link changes.'
        buttons.find(b => b.dataset.kind === 'moved').focus()
      }
    } catch (e) {
      if (link.id === id) said.textContent = e.message || 'That did not go through. Try again.'
    }
    button.ariaDisabled = 'false'
  })

  fetch('/feedback/votes').then(res => res.ok ? res.json() : Promise.reject(new Error())).then(all => {
    counts = all.links || {}
    marked = all.marked || {}
    publish()
    if (link) show()
  }).catch(() => {})
})()
