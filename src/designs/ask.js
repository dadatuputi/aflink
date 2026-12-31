// Asks how the new version is, now and then: when the visitor is back from a
// link, from the third link on. An answer quiets it for 30 days, "Not now" for
// 14, and a third "Not now" for good. It sends what the Feedback form sends.
(function () {
  const box = document.getElementById('ask')
  if (!box) return
  const $ = (selector) => box.querySelector(selector)
  const DAY = 24 * 60 * 60 * 1000
  const said = $('.said')
  const later = $('[data-later]')
  const about = $('.what')
  const more = $('.what a')
  let ref = null

  // Kept in this browser; other tabs change it too
  const read = () => {
    try { return { opens: 0, later: 0, until: 0, ...JSON.parse(localStorage.getItem('aflink-ask')) } } catch { return null }
  }
  const keep = change => {
    const state = { ...read(), ...change }
    try { localStorage.setItem('aflink-ask', JSON.stringify(state)); return state } catch { return null }
  }
  // Where nothing can be kept, "Not now" could not be either: never ask
  if (!keep({})) return

  // A link was opened from this tab and the question has not been put since
  const waiting = on => { try { on === undefined || (on ? sessionStorage.setItem('aflink-asking', '1') : sessionStorage.removeItem('aflink-asking')); return sessionStorage.getItem('aflink-asking') } catch {} }
  document.addEventListener('aflink:follow', () => { keep({ opens: read().opens + 1 }); waiting(true) })
  function back () {
    const state = read()
    if (document.hidden || !box.hidden || !waiting() || state.opens < 3 || state.later >= 3 || Date.now() < state.until) return
    waiting(false)
    box.hidden = false
  }
  addEventListener('pageshow', back)
  document.addEventListener('visibilitychange', back)

  const pressed = selector => [...box.querySelectorAll(selector)].filter(button => button.ariaPressed === 'true')
  // Each press sends by itself and adds to the same comment
  async function send (button, extra) {
    if (button.ariaDisabled === 'true') return false
    button.ariaDisabled = 'true'
    said.textContent = ''
    try {
      const proof = ref ? { ref } : { page: location.pathname, asked: true, ...await aflinkHuman($('.human')) }
      const res = await fetch('/feedback/comment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...proof, ...extra }) })
      const answer = await res.json()
      aflinkHuman.passed(answer)
      if (!answer.ok) throw new Error(answer.error)
      ref = answer.ref
      return true
    } catch (e) {
      said.textContent = e.message || 'That did not go through. Try again.'
      return false
    } finally {
      button.ariaDisabled = 'false'
    }
  }
  // The form carries on the same comment, for a note
  const link = () => { more.href = `/suggest/?${new URLSearchParams({ kind: 'comment', ref, vote: pressed('[data-vote]')[0].dataset.vote, about: pressed('[data-about]').map(b => b.dataset.about).join(',') })}` }

  box.addEventListener('click', async event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button === later) {
      if (!ref) keep({ later: read().later + 1, until: Date.now() + 14 * DAY })
      const focused = document.activeElement === button
      box.hidden = true
      if (focused) document.getElementById('q').focus()
    } else if (button.dataset.vote) {
      if (!await send(button, { vote: button.dataset.vote })) return
      keep({ until: Date.now() + 30 * DAY })
      for (const thumb of box.querySelectorAll('[data-vote]')) thumb.ariaPressed = String(thumb === button)
      // What was wrong is worth asking; what was right can be said in a note
      for (const chip of box.querySelectorAll('[data-about]')) chip.hidden = button.dataset.vote !== 'down'
      about.hidden = false
      later.textContent = 'Close'
      said.textContent = button.dataset.vote === 'down' ? 'Thank you. What about it?' : 'Thank you.'
      link()
    } else if (button.dataset.about) {
      const now = [...box.querySelectorAll('[data-about]')].filter(chip => (chip.ariaPressed === 'true') !== (chip === button))
      if (!await send(button, { categories: now.map(chip => chip.dataset.about) })) return
      button.ariaPressed = String(button.ariaPressed !== 'true')
      said.textContent = 'Thank you. Added.'
      link()
    }
  })
})()
