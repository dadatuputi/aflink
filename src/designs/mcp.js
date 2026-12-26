// /mcp-servers: each server's last check, its stars and its "not working"
// reports, from the worker (votes.js there). Without this the cards show none.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const cards = [...document.querySelectorAll('.server[data-server]')]
  const said = $('#mcp-said')
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const date = day => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`

  // What this browser voted for, so a second press takes the vote back
  let mine = {}
  try { mine = JSON.parse(localStorage.getItem('aflink-mcp-votes')) || {} } catch {}
  const keep = () => { try { localStorage.setItem('aflink-mcp-votes', JSON.stringify(mine)) } catch {} }
  const cast = (name, kind) => !!mine[name]?.[kind]

  function show (card, kind, count) {
    const button = $(`.vote[data-kind="${kind}"]`, card)
    const on = cast(card.dataset.server, kind)
    button.setAttribute('aria-pressed', on)
    $('.n', button).textContent = kind === 'star' || count ? count : ''
    if (kind === 'down') $('.label', button).textContent = on ? ' Reported' : count ? ' reported this week' : ' Not working?'
  }

  function fill ({ servers }) {
    for (const card of cards) {
      const known = servers[card.dataset.server] || {}
      const check = known.check
      const row = $('.checked', card)
      if (row && check) {
        row.classList.toggle('is-ok', check.ok)
        row.classList.toggle('is-off', !check.ok && !check.signIn)
        $('dd', row).textContent = check.ok ? `Answered ${date(check.day)}, ${check.tools} ${check.tools === 1 ? 'tool' : 'tools'}`
          : check.signIn ? `Asked for a sign-in ${date(check.day)}` : `No answer ${date(check.day)}`
        row.hidden = false
      }
      show(card, 'star', known.star || 0)
      show(card, 'down', known.down || 0)
      $('.votes', card).hidden = false
    }
  }

  // One spam check a vote: the widget shows itself only if it has a question
  let widget = null
  let waiting = null
  const human = () => new Promise((resolve, reject) => {
    if (!window.turnstile) return reject(new Error('The spam check did not load. Reload the page and try again.'))
    waiting = { resolve, reject: () => reject(new Error('The spam check did not pass. Reload the page and try again.')) }
    if (widget === null) {
      widget = turnstile.render('#mcp-human', { sitekey: turnstileKey, appearance: 'interaction-only', theme: document.documentElement.dataset.bsTheme || 'auto', callback: token => waiting?.resolve(token), 'error-callback': () => waiting?.reject() })
    } else turnstile.reset(widget)
  })

  async function vote (card, kind) {
    const name = card.dataset.server
    const button = $(`.vote[data-kind="${kind}"]`, card)
    const undo = cast(name, kind)
    button.disabled = true
    try {
      const token = await human()
      const res = await fetch('/feedback/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: `mcp:${name}`, kind, undo, token }) })
      const answer = await res.json()
      if (!answer.ok) throw new Error(answer.error)
      mine[name] = { ...mine[name], [kind]: !undo }
      keep()
      show(card, kind, answer.count)
      said.textContent = undo ? 'Taken back' : kind === 'star' ? `Starred ${name}` : `Reported ${name} as not working`
    } catch (e) {
      said.textContent = e.message || 'That did not go through. Try again.'
      said.classList.remove('visually-hidden')
    }
    button.disabled = false
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('.vote')
    if (button) vote(button.closest('.server'), button.dataset.kind)
  })

  fetch('/feedback/votes').then(res => res.ok ? res.json() : Promise.reject(new Error())).then(fill).catch(() => {})
})()
