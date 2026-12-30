// "Did it work?" in a link's details: how the link went for this visitor, and
// how many said the same (votes.js in the worker). Links with reports from
// this week get a sign, which home.js draws. Runs after home.js and human.js.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const block = $('#works').content.firstElementChild
  const buttons = [...block.querySelectorAll('.vote[data-kind]')]
  const said = $('.said', block)
  const where = $('.where', block)
  const SPAN = { home: 'in a year', mil: 'in a year', down: 'this week', cac: 'this week', moved: 'this month' }
  const BROKEN = ['down', 'cac', 'moved']
  const NAME = Object.fromEntries(buttons.map(button => [button.dataset.kind, button.dataset.tip]))
  const today = () => new Date().toISOString().slice(0, 10)

  let counts = {}
  let link = null
  // What this browser said today, so a second press takes it back
  let mine = {}
  try { mine = JSON.parse(localStorage.getItem('aflink-link-votes')) || {} } catch {}
  const keep = () => { try { localStorage.setItem('aflink-link-votes', JSON.stringify(mine)) } catch {} }
  const cast = (id, kind) => mine[id]?.[kind] === today()

  function publish () {
    window.aflinkReports = Object.fromEntries(Object.entries(counts)
      .map(([id, of]) => [id, BROKEN.reduce((sum, kind) => sum + (of[kind] || 0), 0)]))
    document.dispatchEvent(new CustomEvent('aflink:reports'))
  }

  function show () {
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
    where.hidden = true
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

  const down = buttons.find(button => button.dataset.kind === 'down')
  block.addEventListener('click', async event => {
    const button = event.target.closest('.vote')
    const place = event.target.closest('.where button')?.dataset.place
    if (place) {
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
    } else if (button) send(button, button.dataset.kind)
  })

  fetch('/feedback/votes').then(res => res.ok ? res.json() : Promise.reject(new Error())).then(all => {
    counts = all.links || {}
    publish()
    if (link) show()
  }).catch(() => {})
})()
