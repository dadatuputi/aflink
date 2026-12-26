// "Did it work?" in a link's details: how the link went for this visitor, and
// how many said the same (votes.js in the worker). Links with reports from
// this week get a sign, which home.js draws. Runs after home.js and human.js.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const block = $('#works').content.firstElementChild
  const buttons = [...block.querySelectorAll('.vote')]
  const said = $('.said', block)
  const SPAN = { home: 'in a year', mil: 'in a year', down: 'this week', cac: 'this week', moved: 'this month' }
  const BROKEN = ['down', 'cac', 'moved']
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
      const label = $('.label', button).textContent
      if (n) button.setAttribute('aria-label', `${label}, ${n} ${SPAN[kind]}`)
      else button.removeAttribute('aria-label')
    }
  }

  document.addEventListener('aflink:details', event => {
    link = event.detail.row
    said.textContent = ''
    $('.human', block).replaceChildren()
    $('.fix', link.details).before(block)
    show()
  })

  async function vote (button) {
    const { id } = link
    const kind = button.dataset.kind
    const undo = cast(id, kind)
    // Not the disabled attribute, which would drop the keyboard focus
    if (button.ariaDisabled === 'true') return
    button.ariaDisabled = 'true'
    said.textContent = ''
    try {
      const token = await aflinkHuman($('.human', block))
      const res = await fetch('/feedback/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: `link:${id}`, kind, undo, token }) })
      const answer = await res.json()
      if (!answer.ok) throw new Error(answer.error)
      mine[id] = { ...mine[id], [kind]: undo ? '' : today() }
      keep()
      counts[id] = { ...counts[id], [kind]: answer.count }
      publish()
      if (link.id === id) said.textContent = undo ? 'Taken back.' : 'Thank you. Counted.'
    } catch (e) {
      if (link.id === id) said.textContent = e.message || 'That did not go through. Try again.'
    }
    button.ariaDisabled = 'false'
    if (link.id === id) show()
  }
  block.addEventListener('click', event => {
    const button = event.target.closest('.vote')
    if (button) vote(button)
  })

  fetch('/feedback/votes').then(res => res.ok ? res.json() : Promise.reject(new Error())).then(all => {
    counts = all.links || {}
    publish()
    if (link) show()
  }).catch(() => {})
})()
